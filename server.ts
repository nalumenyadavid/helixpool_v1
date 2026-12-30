import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureWeeklyPoolTables } from './src/db/ensureWeeklyPoolTables.ts';
import { seedPooledPayData } from './src/db/seedPooledPay.ts';
import { seedDistributors } from './src/db/seedDistributors.ts';
import { loadSigningSecret } from './src/lib/jwtAuth.ts';
import { createAccountRouter } from './src/server/accounts.ts';
import { bodyOf, sameOriginOnly, securityHeaders, sendError } from './src/server/http.ts';
import { createIntakeRouter } from './src/server/intakeRoutes.ts';
import { parseOrder } from './src/server/orderParser.ts';
import { createMarketRouters, market } from './src/server/marketRoutes.ts';
import { createStaffRouter } from './src/server/staff.ts';
import { createWeeklyPoolRouters } from './src/server/weeklyPoolRoutes.ts';
import { remindUnpaid, rollPools } from './src/server/weeklyPools.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

let setup: Promise<void> | null = null;
/** Create missing tables and load what the app needs, once. A failure is tried again on the next request. */
function ready(): Promise<void> {
  setup ??= ensureWeeklyPoolTables()
    .then(seedPooledPayData)
    .then(seedDistributors)
    .then(loadSigningSecret)
    .catch((err) => {
      setup = null;
      throw err;
    });
  return setup;
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  // One proxy stands in front of the app, so the visitor's address and https come from its headers.
  app.set('trust proxy', 1);
  app.use(securityHeaders(isProduction));
  app.use('/api', sameOriginOnly, express.json({ limit: '10mb' }));

  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      await ready();
      res.json({ status: 'ok' });
    } catch (err) {
      console.error('Health check failed:', err);
      res.status(503).json({ status: 'database unavailable' });
    }
  });

  const staff = createStaffRouter(ready);
  const pools = createWeeklyPoolRouters(ready, staff.guard);
  app.use('/api/auth', createAccountRouter(ready));
  app.use('/api/weekly-pools', pools.customer);
  app.use('/api/admin/pooling', pools.admin);
  const quotes = createMarketRouters(ready, staff.guard);
  app.use('/api/market', quotes.open);
  app.use('/api/admin/market', quotes.staff);
  app.use('/api/admin/intake', createIntakeRouter(staff.guard));
  app.post('/api/admin/parse-order', staff.guard, (req: Request, res: Response) => {
    parseOrder(bodyOf(req)).then((result) => res.json(result), (err) => sendError(req, res, err));
  });
  app.use('/api/admin', staff.router);
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found.' });
  });

  if (isProduction) {
    const dist = path.join(here, 'dist');
    app.use(express.static(dist));
    app.get('*', (_req: Request, res: Response) => res.sendFile(path.join(dist, 'index.html')));
  } else {
    const { createServer: createViteServer } = await import('vite');
    app.use((await createViteServer({ server: { middlewareMode: true }, appType: 'spa' })).middlewares);
  }

  // Bad JSON and oversized bodies land here.
  app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: express.NextFunction) => {
    if (!err.status || err.status >= 500) console.error('Request failed:', err);
    res.status(err.status ?? 500).json({ error: err.status === 413 ? 'That file is too large.' : 'We could not read that request.' });
  });

  // Close pools on time while the server is awake. Requests also check, in case it was asleep.
  const every = (ms: number, what: string, job: () => Promise<unknown>) =>
    setInterval(() => ready().then(job).catch((err) => console.error(`${what} failed:`, err)), ms);
  every(60_000, 'Weekly pool check', rollPools);
  every(5 * 60_000, 'Quote requests', market.tick);
  every(60 * 60_000, 'Payment reminders', remindUnpaid);

  app.listen(PORT, '0.0.0.0', () => console.log(`HelixPool is listening on port ${PORT}`));
}

createServer().catch((err) => {
  console.error('Failed to start HelixPool:', err);
  process.exit(1);
});
