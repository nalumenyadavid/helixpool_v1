import { eq } from 'drizzle-orm';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { db } from '../db/index.ts';
import { merchantUsers, suppliers } from '../db/schema.ts';
import { signText } from '../lib/jwtAuth.ts';
import { createMarket } from '../lib/marketService.ts';
import { sendMessage } from '../notifications/service.ts';
import { requireJwtUser, type AuthedRequest } from './accounts.ts';
import { bodyOf, idFrom, ipOf, limit, PoolError, sendError, text, type Body } from './http.ts';
import { pgStore } from './marketStore.ts';
import { getSettings } from './weeklyPools.ts';

export const market = createMarket({
  store: pgStore,
  fail: (status, message) => { throw new PoolError(status, message); },
  sign: signText,
  send: sendMessage,
  verified: async (userId) => {
    const [u] = await db.select({ at: merchantUsers.contactVerifiedAt }).from(merchantUsers).where(eq(merchantUsers.id, userId));
    return Boolean(u?.at);
  },
  suppliers: () => db.select({ id: suppliers.id, name: suppliers.name, contactEmail: suppliers.contactEmail }).from(suppliers).where(eq(suppliers.approved, true)),
  config: async () => (await getSettings()).config,
  // Never taken from the request, so a forged address cannot end up in an email.
  appUrl: (process.env.APP_URL || 'https://helixpool.ai.studio').replace(/\/+$/, ''),
});

export function createMarketRouters(ready: () => Promise<void>, requireStaff: RequestHandler) {
  const handle = (fn: (req: AuthedRequest, body: Body) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await ready();
      res.json((await fn(req, bodyOf(req))) ?? { ok: true });
    } catch (err) {
      sendError(req, res, err);
    }
  };
  const token = (body: Body) => text(body, 'token', 200);

  // ----- Labs and visitors
  const open = Router();
  open.post('/plan', handle(async (req, body) => { await limit(`plan:${ipOf(req)}`, 1200, 60); return market.plan(body); }));
  open.post('/shelf', handle(async (req, body) => { await limit(`shelf:${ipOf(req)}`, 600, 60); return market.shelf(body); }));
  open.post('/prices/search', handle(async (req, body) => { await limit(`search:${ipOf(req)}`, 600, 60); return market.searchPrices(body); }));
  open.get('/requests', requireJwtUser, handle((req) => market.listMine(req.authUser!)));
  open.post('/requests', requireJwtUser, handle((req, body) => market.createRequest(req.authUser!, body)));
  open.post('/requests/:id/ask', requireJwtUser, handle((req, body) => market.askMore(req.authUser!, idFrom(req), body)));
  open.post('/requests/:id/close', requireJwtUser, handle((req) => market.closeRequest(req.authUser!, idFrom(req))));
  open.post('/requests/:id/sequences', requireJwtUser, handle((req, body) => market.showSequences(req.authUser!, idFrom(req), body)));
  open.post('/requests/:id/orders', requireJwtUser, handle((req, body) => market.placeOrder(req.authUser!, idFrom(req), body)));
  open.post('/invites/:id/quote', requireJwtUser, handle((req, body) => market.labQuote(req.authUser!, idFrom(req), body.quote)));
  open.post('/orders/:id/again', requireJwtUser, handle((req, body) => market.reorder(req.authUser!, idFrom(req), body)));
  open.post('/orders/:id/reminder', requireJwtUser, handle((req, body) => market.setReminder(req.authUser!, idFrom(req), body)));
  open.get('/files/:id', requireJwtUser, handle((req) => market.labFile(req.authUser!, idFrom(req))));
  open.get('/approvals', requireJwtUser, handle((req) => market.myApprovals(req.authUser!)));
  open.post('/approvals', requireJwtUser, handle((req, body) => market.applyApproval(req.authUser!, body)));
  open.get('/terms', handle(() => market.terms()));
  open.post('/orders/:id', requireJwtUser, handle((req, body) => market.labOrder(req.authUser!, idFrom(req), body)));

  // ----- Sellers. Tokens travel in the body, so they stay out of server and proxy logs.
  const seller = (fn: (body: Body) => Promise<unknown>) => handle(async (req, body) => { await limit(`seller:${ipOf(req)}`, 300, 15); return fn(body); });
  open.post('/seller/open', seller((b) => market.openInvite(token(b))));
  open.post('/seller/quote', seller((b) => market.answerInvite(token(b), b.quote)));
  open.post('/seller/decline', seller((b) => market.declineInvite(token(b), b)));
  open.post('/seller/order', seller((b) => market.sellerOrder(token(b), Number(b.orderId) || 0, b)));
  open.post('/seller/file', seller((b) => market.sellerFile(token(b), Number(b.fileId) || 0)));
  open.post('/partner/file', seller((b) => market.partnerFile(token(b), Number(b.fileId) || 0)));
  open.post('/partner/promise', seller((b) => market.acceptPromise(token(b), b)));
  open.post('/partner/open', seller((b) => market.portal(token(b))));
  open.post('/partner/save', seller((b) => market.savePartner(token(b), b)));
  open.post('/partner/approvals', seller((b) => market.partnerApprovals(token(b))));
  open.post('/partner/approval', seller((b) => market.claimApproval(token(b), b)));
  open.post('/partner/brand', seller((b) => market.claimBrand(token(b), b)));
  open.post('/partner/prices', seller((b) => market.savePrices(token(b), b)));
  open.post('/partner/join', handle(async (req, body) => { await limit(`join:${ipOf(req)}`, 10, 60); return market.join(body); }));
  open.post('/partner/link', handle(async (req, body) => {
    const email = text(body, 'email', 160).toLowerCase();
    await limit(`partner-link:${ipOf(req)}`, 10, 60);
    await limit(`partner-link-to:${email}`, 3, 60);
    // Not awaited, so the time taken does not show whether the address is known.
    void market.sendPortalLink(email).catch((err) => console.error('Portal link failed:', err));
  }));

  // ----- Staff
  const staff = Router();
  staff.use(requireStaff);
  staff.get('/', handle(() => market.overview()));
  staff.get('/shelf', handle(() => market.staffShelf()));
  staff.post('/shelf', handle((_req, body) => market.addShelfItem(body)));
  staff.post('/shelf/hide', handle((_req, body) => market.hideShelfItem(body)));
  staff.post('/shelf/:id/show', handle((req) => market.showShelfItem(idFrom(req))));
  staff.post('/tick', handle(() => market.tick()));
  staff.post('/requests/:id/plan', handle((req) => market.staffPlan(idFrom(req))));
  staff.post('/requests/:id/ask', handle((req, body) => market.staffAddSellers(idFrom(req), body)));
  staff.post('/invites/:id/quote', handle((req, body) => market.staffQuote(idFrom(req), body.quote)));
  staff.post('/invites/:id', handle((req, body) => market.staffInvite(idFrom(req), body)));
  staff.post('/distributors', handle((_req, body) => market.saveDistributor(null, body)));
  staff.patch('/distributors/:id', handle((req, body) => market.saveDistributor(idFrom(req), body)));
  staff.post('/distributors/:id/status', handle((req, body) => market.setStatus(idFrom(req), body.status)));
  staff.post('/distributors/:id/brands', handle((req, body) => market.staffBrand(idFrom(req), body)));
  staff.post('/distributors/:id/link', handle((req, body) => market.portalLink(idFrom(req), body.renew === true)));
  staff.post('/distributors/:id/plan', handle((req) => market.recordPlan(idFrom(req))));
  staff.get('/files/:id', handle((req) => market.staffFile(idFrom(req))));
  staff.post('/approvals/:id', handle((req, body) => market.checkApproval(idFrom(req), body)));
  staff.post('/requests/:id/clear', handle((req, body) => market.clearRequest(idFrom(req), body)));
  staff.post('/brands/:id', handle((req, body) => market.checkBrand(idFrom(req), body)));
  return { open, staff };
}
