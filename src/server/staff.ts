/** Staff accounts, second login step, record of changes, and approved payment details. */
import crypto from 'node:crypto';
import { and, asc, desc, eq, ne } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { db } from '../db/index.ts';
import { auditLog, merchantUsers, paymentAccounts, staffSessions, staffUsers, suppliers } from '../db/schema.ts';
import { hashPassword, verifyPassword } from '../lib/jwtAuth.ts';
import { passwordProblem } from '../lib/passwords.ts';
import { newTotpSecret, totpMatches } from '../lib/totp.ts';
import {
  bodyOf, clearLimit, emailFrom, idFrom, ipOf, limit, PoolError, requiredText, sendError, setCookie, sha256, text, tokenFrom, type Body,
} from './http.ts';
import { copyToOpenOrders, makeResetCode } from './accounts.ts';

type Staff = typeof staffUsers.$inferSelect;
export interface StaffRequest extends Request { staff?: Staff }

const COOKIE = 'hp_staff';
const SESSION_HOURS = 12;
const publicStaff = (s: Staff) => ({
  id: s.id, name: s.name, email: s.email, role: s.role, active: s.active,
  secondStep: s.totpEnabled, mustChangePassword: s.mustChangePassword,
});
export type StaffDto = ReturnType<typeof publicStaff>;

const setupCode = () => (process.env.ADMIN_PASSCODE || '').trim();
const MIN_SETUP_CODE = 12;
const sameText = (a: string, b: string) => crypto.timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

async function startSession(req: Request, res: Response, staff: Staff) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.insert(staffSessions).values({
    tokenHash: sha256(token), staffId: staff.id, expiresAt: new Date(Date.now() + SESSION_HOURS * 3_600_000),
  });
  setCookie(req, res, COOKIE, token, SESSION_HOURS * 3600);
  return { staff: publicStaff(staff) };
}

async function staffFrom(req: Request): Promise<Staff | null> {
  const token = tokenFrom(req, COOKIE);
  if (!token) return null;
  const [row] = await db
    .select({ staff: staffUsers, expiresAt: staffSessions.expiresAt })
    .from(staffSessions)
    .innerJoin(staffUsers, eq(staffSessions.staffId, staffUsers.id))
    .where(eq(staffSessions.tokenHash, sha256(token)));
  return row && row.expiresAt > new Date() && row.staff.active ? row.staff : null;
}

export function requireStaff(ready: () => Promise<void>): RequestHandler {
  return async (req: StaffRequest, res: Response, next: NextFunction) => {
    try {
      await ready();
      const staff = await staffFrom(req);
      if (!staff) {
        res.status(401).json({ error: 'Please sign in again.' });
        return;
      }
      if (staff.mustChangePassword && !/\/(password|me|logout)$/.test(req.path)) {
        res.status(403).json({ error: 'Choose your own password first.' });
        return;
      }
      req.staff = staff;
      if (req.method !== 'GET') recordWhenDone(req, res, staff);
      next();
    } catch (err) {
      sendError(req, res, err);
    }
  };
}

const HIDDEN = /password|code|secret|content|token/i;
/** Every successful change by staff is written down: who, what and when. */
function recordWhenDone(req: Request, res: Response, staff: Staff) {
  const detail = JSON.stringify(bodyOf(req), (key, value) => (key && HIDDEN.test(key) ? '(hidden)' : value)).slice(0, 1500);
  const action = `${req.method} ${req.originalUrl.split('?')[0].replace('/api/admin/', '')}`;
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    db.insert(auditLog).values({ staffName: staff.name, action, detail }).catch((err) => console.error('Could not write the staff log:', err));
  });
}

// ---------------------------------------------------------------- payment details

export type Payee = 'importer' | 'helixpool' | `supplier:${number}`;

export async function approvedPaymentDetails(payee: Payee, tx: Pick<typeof db, 'select'> = db): Promise<string> {
  const [row] = await tx.select().from(paymentAccounts)
    .where(and(eq(paymentAccounts.payee, payee), eq(paymentAccounts.status, 'approved')))
    .orderBy(desc(paymentAccounts.id)).limit(1);
  return row?.details ?? '';
}

async function activeStaffCount() {
  return (await db.select({ id: staffUsers.id }).from(staffUsers).where(eq(staffUsers.active, true))).length;
}

export function createStaffRouter(ready: () => Promise<void>) {
  const router = Router();
  const guard = requireStaff(ready);
  const handle = (fn: (req: StaffRequest, body: Body, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await ready();
      res.json((await fn(req, bodyOf(req), res)) ?? { ok: true });
    } catch (err) {
      sendError(req, res, err);
    }
  };
  const ownerOnly = (req: StaffRequest) => {
    if (req.staff!.role !== 'owner') throw new PoolError(403, 'Only the owner can do this.');
  };

  router.get('/status', handle(async () => {
    const [anyone] = await db.select({ id: staffUsers.id }).from(staffUsers).limit(1);
    return { needsSetup: !anyone, setupCodeReady: setupCode().length >= MIN_SETUP_CODE };
  }));

  /** The first owner proves they run the app by typing the ADMIN_PASSCODE secret. It works once. */
  router.post('/setup', handle(async (req, body, res) => {
    await limit(`setup:${ipOf(req)}`, 5, 15);
    await limit('setup', 30, 60);
    if (setupCode().length < MIN_SETUP_CODE) {
      throw new PoolError(412, `Add a secret named ADMIN_PASSCODE with at least ${MIN_SETUP_CODE} characters, then restart the app.`);
    }
    if (!sameText(text(body, 'setupCode', 300), setupCode())) throw new PoolError(401, 'That setup code is not right.');
    const email = emailFrom(body);
    const name = requiredText(body, 'name', 120, 'Enter your name.');
    const password = String(body.password ?? '');
    const problem = passwordProblem(password, [email, name], 12);
    if (problem) throw new PoolError(400, problem);
    const { salt, hash } = hashPassword(password);
    const owner = await db.transaction(async (tx) => {
      await tx.execute('lock table staff_users in exclusive mode');
      const [existing] = await tx.select({ id: staffUsers.id }).from(staffUsers).limit(1);
      if (existing) throw new PoolError(409, 'The first account already exists. Sign in instead.');
      const [created] = await tx.insert(staffUsers).values({ name, email, passwordSalt: salt, passwordHash: hash, role: 'owner' }).returning();
      return created;
    });
    return startSession(req, res, owner);
  }));

  router.post('/login', handle(async (req, body, res) => {
    const email = emailFrom(body);
    const key = `staff:${email}:${ipOf(req)}`;
    await limit(`staff-ip:${ipOf(req)}`, 30, 15);
    await limit(`staff-all:${email}`, 50, 60);
    await limit(key, 5, 15);
    const [staff] = await db.select().from(staffUsers).where(eq(staffUsers.email, email));
    const ok = checkPassword(staff, String(body.password ?? ''));
    if (!staff || !ok || !staff.active) throw new PoolError(401, 'Wrong email or password.');
    if (staff.totpEnabled) {
      const code = text(body, 'code', 12);
      if (!code) return { needsCode: true };
      if (!totpMatches(staff.totpSecret, code)) throw new PoolError(401, 'That code is not right. Use the newest one in your app.');
    }
    await clearLimit(key);
    return startSession(req, res, staff);
  }));

  router.post('/logout', handle(async (req, _body, res) => {
    const token = tokenFrom(req, COOKIE);
    if (token) await db.delete(staffSessions).where(eq(staffSessions.tokenHash, sha256(token)));
    setCookie(req, res, COOKIE, '', 0);
  }));

  router.get('/me', guard, handle(async (req) => ({ staff: publicStaff(req.staff!) })));

  router.post('/password', guard, handle(async (req, body, res) => {
    const me = req.staff!;
    await limit(`staff-pw:${me.id}`, 5, 15);
    if (!checkPassword(me, String(body.current ?? ''))) throw new PoolError(401, 'Your current password is not right.');
    const password = String(body.password ?? '');
    const problem = passwordProblem(password, [me.email, me.name], 12);
    if (problem) throw new PoolError(400, problem);
    const { salt, hash } = hashPassword(password);
    const [updated] = await db.update(staffUsers)
      .set({ passwordSalt: salt, passwordHash: hash, mustChangePassword: false }).where(eq(staffUsers.id, me.id)).returning();
    await db.delete(staffSessions).where(eq(staffSessions.staffId, me.id));
    return startSession(req, res, updated);
  }));

  router.post('/second-step/start', guard, handle(async (req) => {
    if (req.staff!.totpEnabled) throw new PoolError(409, 'The second step is already on.');
    const secret = newTotpSecret();
    await db.update(staffUsers).set({ totpSecret: secret }).where(eq(staffUsers.id, req.staff!.id));
    return { secret, link: `otpauth://totp/HelixPool:${encodeURIComponent(req.staff!.email)}?secret=${secret}&issuer=HelixPool` };
  }));
  router.post('/second-step/confirm', guard, handle(async (req, body) => {
    await limit(`staff-totp:${req.staff!.id}`, 10, 15);
    if (!req.staff!.totpSecret || !totpMatches(req.staff!.totpSecret, text(body, 'code', 12))) {
      throw new PoolError(400, 'That code is not right. Use the newest one in your app.');
    }
    await db.update(staffUsers).set({ totpEnabled: true }).where(eq(staffUsers.id, req.staff!.id));
  }));

  // ----- Team
  router.get('/team', guard, handle(async () => ({
    staff: (await db.select().from(staffUsers).orderBy(asc(staffUsers.id))).map(publicStaff),
    log: await db.select().from(auditLog).orderBy(desc(auditLog.id)).limit(200),
  })));
  router.post('/team', guard, handle(async (req, body) => {
    ownerOnly(req);
    const email = emailFrom(body);
    const name = requiredText(body, 'name', 120, "Enter the person's name.");
    const temporary = crypto.randomBytes(9).toString('base64url');
    const { salt, hash } = hashPassword(temporary);
    const [created] = await db.insert(staffUsers)
      .values({ name, email, passwordSalt: salt, passwordHash: hash, mustChangePassword: true }).onConflictDoNothing().returning();
    if (!created) throw new PoolError(409, 'Someone already has an account with that email.');
    return { temporaryPassword: temporary };
  }));
  /** Lost phone or password, or someone who left. */
  router.post('/team/:id/:action', guard, handle(async (req, _body) => {
    ownerOnly(req);
    const id = idFrom(req);
    const { action } = req.params;
    if (id === req.staff!.id) throw new PoolError(400, 'Ask another owner to change your own account.');
    let temporary = '';
    if (action === 'reset') {
      temporary = crypto.randomBytes(9).toString('base64url');
      const { salt, hash } = hashPassword(temporary);
      await db.update(staffUsers).set({ passwordSalt: salt, passwordHash: hash, mustChangePassword: true, totpEnabled: false, totpSecret: '' }).where(eq(staffUsers.id, id));
    } else if (action === 'off' || action === 'on') {
      await db.update(staffUsers).set({ active: action === 'on' }).where(eq(staffUsers.id, id));
    } else if (action === 'owner') {
      await db.update(staffUsers).set({ role: 'owner' }).where(eq(staffUsers.id, id));
    } else throw new PoolError(400, 'Choose a valid action.');
    if (action !== 'on') await db.delete(staffSessions).where(eq(staffSessions.staffId, id));
    return { temporaryPassword: temporary };
  }));

  // ----- Payment details
  router.get('/payment-details', guard, handle(async (req) => {
    const rows = await db.select().from(paymentAccounts).where(ne(paymentAccounts.status, 'retired')).orderBy(desc(paymentAccounts.id));
    const alone = (await activeStaffCount()) === 1;
    return { alone, accounts: rows.map((r) => ({ ...r, mine: r.createdBy === req.staff!.id })) };
  }));
  router.post('/payment-details', guard, handle(async (req, body) => {
    const payee = text(body, 'payee', 40);
    if (!/^(importer|helixpool|supplier:\d+)$/.test(payee)) throw new PoolError(400, 'Choose who is being paid.');
    if (payee.startsWith('supplier:')) {
      const [s] = await db.select().from(suppliers).where(eq(suppliers.id, Number(payee.slice(9))));
      if (!s) throw new PoolError(404, 'Supplier not found.');
    }
    const details = requiredText(body, 'details', 2000, 'Enter the bank details.');
    await db.update(paymentAccounts).set({ status: 'retired' })
      .where(and(eq(paymentAccounts.payee, payee), eq(paymentAccounts.status, 'pending')));
    await db.insert(paymentAccounts).values({ payee, details, createdBy: req.staff!.id, createdByName: req.staff!.name });
  }));
  router.post('/payment-details/:id/:decision', guard, handle(async (req, body) => {
    const id = idFrom(req);
    const me = req.staff!;
    const [row] = await db.select().from(paymentAccounts).where(eq(paymentAccounts.id, id));
    if (!row || row.status !== 'pending') throw new PoolError(409, 'These details are no longer waiting for approval.');
    if (req.params.decision === 'discard') {
      await db.update(paymentAccounts).set({ status: 'retired' }).where(eq(paymentAccounts.id, id));
      return;
    }
    if (req.params.decision !== 'approve') throw new PoolError(400, 'Choose a valid action.');
    await limit(`staff-pay:${me.id}`, 10, 15);
    if (!checkPassword(me, String(body.password ?? ''))) throw new PoolError(401, 'Type your password to approve bank details.');
    if (row.createdBy === me.id && (await activeStaffCount()) > 1) {
      throw new PoolError(403, 'Someone else must approve details that you entered.');
    }
    await db.transaction(async (tx) => {
      await tx.update(paymentAccounts).set({ status: 'retired' })
        .where(and(eq(paymentAccounts.payee, row.payee), eq(paymentAccounts.status, 'approved')));
      await tx.update(paymentAccounts).set({ status: 'approved', approvedByName: me.name }).where(eq(paymentAccounts.id, id));
    });
  }));

  // ----- Labs
  router.get('/labs', guard, handle(async () => ({
    labs: (await db.select().from(merchantUsers).orderBy(desc(merchantUsers.id)).limit(500)).map((u) => ({
      id: u.id, name: u.fullName, institution: u.businessName, email: u.email, phone: u.phone, city: u.deliveryCity,
      tin: u.tin, verified: u.contactVerifiedAt !== null, joined: u.createdAt,
    })),
  })));
  router.post('/labs/:id/confirm', guard, handle(async (req) => {
    const [user] = await db.update(merchantUsers).set({ contactVerifiedAt: new Date() }).where(eq(merchantUsers.id, idFrom(req))).returning();
    if (!user) throw new PoolError(404, 'Lab not found.');
    await copyToOpenOrders(user);
  }));
  /** For a lab that cannot receive messages: staff call the number on file and read this out. */
  router.post('/labs/:id/reset-code', guard, handle(async (req) => ({ code: await makeResetCode(idFrom(req)) })));

  return { router, guard };
}

const DUMMY = hashPassword(crypto.randomBytes(16).toString('hex'));
/** Takes the same time whether or not the account exists. */
export function checkPassword(user: { passwordSalt: string; passwordHash: string } | undefined | null, password: string): boolean {
  if (password.length > 200) return false;
  const ok = verifyPassword(password, user?.passwordSalt ?? DUMMY.salt, user?.passwordHash ?? DUMMY.hash);
  return Boolean(user) && ok;
}
