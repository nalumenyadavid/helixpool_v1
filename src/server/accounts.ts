/** Lab accounts: sign up, sign in, confirm contact details, reset a password, edit the lab profile. */
import crypto from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { db } from '../db/index.ts';
import { merchantUsers, userCodes, weeklyPoolMembers, weeklyPools } from '../db/schema.ts';
import {
  hashPassword, loadUserForClaims, loadUserRecordByEmail, SESSION_DAYS, signJwtToken, toPublicUser, verifyJwtToken, type PublicUserDto,
} from '../lib/jwtAuth.ts';
import { passwordProblem } from '../lib/passwords.ts';
import { deliverCode } from '../notifications/service.ts';
import { bodyOf, clearLimit, emailFrom, ipOf, limit, optionalNumber, PoolError, requiredText, sendError, setCookie, sha256, text, tokenFrom, type Body } from './http.ts';
import { checkPassword } from './staff.ts';

export interface AuthedRequest extends Request { authUser?: PublicUserDto }

const COOKIE = 'hp_session';
const INSTITUTIONS = ['research_lab', 'diagnostic_clinic', 'university', 'school', 'company'];
const CODE_MINUTES = 30;

type UserRow = typeof merchantUsers.$inferSelect;
function startSession(req: Request, res: Response, user: UserRow) {
  setCookie(req, res, COOKIE, signJwtToken(user), SESSION_DAYS * 86_400);
  return { user: toPublicUser(user) };
}

export async function requireJwtUser(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const token = tokenFrom(req, COOKIE);
    const claims = token ? verifyJwtToken(token) : null;
    const user = claims ? await loadUserForClaims(claims) : null;
    if (!user) {
      res.status(401).json({ error: 'Please sign in.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    sendError(req, res, err);
  }
}

async function makeCode(userId: number, kind: 'verify' | 'reset'): Promise<string> {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await db.delete(userCodes).where(and(eq(userCodes.userId, userId), eq(userCodes.kind, kind)));
  await db.insert(userCodes).values({ userId, kind, codeHash: sha256(`${userId}:${code}`), expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) });
  return code;
}
export const makeResetCode = (userId: number) => makeCode(userId, 'reset');

async function useCode(userId: number, kind: 'verify' | 'reset', code: string): Promise<boolean> {
  // Count the try first, so guesses sent at the same moment cannot share one.
  const [row] = await db.update(userCodes).set({ attempts: sql`${userCodes.attempts} + 1` })
    .where(and(eq(userCodes.userId, userId), eq(userCodes.kind, kind))).returning();
  if (!row || row.expiresAt < new Date() || row.attempts > 5) return false;
  if (row.codeHash !== sha256(`${userId}:${code.replace(/\s/g, '')}`)) return false;
  const used = await db.delete(userCodes).where(eq(userCodes.id, row.id)).returning({ id: userCodes.id });
  return used.length === 1;
}

/** Orders in pools whose prices are not fixed yet follow the lab's current details. */
export async function copyToOpenOrders(user: UserRow) {
  const pools = db.select({ id: weeklyPools.id }).from(weeklyPools).where(inArray(weeklyPools.stage, ['open', 'closed']));
  await db.update(weeklyPoolMembers).set({
    name: user.fullName, institution: user.businessName, phone: user.phone, tin: user.tin,
    withholdingExempt: user.withholdingExempt, maxFreightUsd: user.maxFreightUsd, contactVerified: user.contactVerifiedAt !== null,
  }).where(and(eq(weeklyPoolMembers.userId, user.id), inArray(weeklyPoolMembers.poolId, pools)));
}

function profileFrom(body: Body) {
  const tin = text(body, 'tin', 20).replace(/\s/g, '');
  if (tin && !/^\d{10}$/.test(tin)) throw new PoolError(400, 'A Ugandan TIN has 10 digits.');
  return {
    fullName: requiredText(body, 'fullName', 120, 'Enter your name.'),
    businessName: requiredText(body, 'businessName', 160, 'Enter your lab or institution.'),
    institutionType: INSTITUTIONS.includes(String(body.institutionType)) ? String(body.institutionType) : 'research_lab',
    phone: requiredText(body, 'phone', 40, 'Enter a WhatsApp or phone number.'),
    tin,
  };
}

export function createAccountRouter(ready: () => Promise<void>) {
  const router = Router();
  const handle = (fn: (req: AuthedRequest, body: Body, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      await ready();
      res.json((await fn(req, bodyOf(req), res)) ?? { ok: true });
    } catch (err) {
      sendError(req, res, err);
    }
  };

  router.post('/register', handle(async (req, body, res) => {
    await limit(`register:${ipOf(req)}`, 10, 60);
    const email = emailFrom(body);
    const profile = profileFrom(body);
    const password = String(body.password ?? '');
    const problem = passwordProblem(password, [email, profile.fullName, profile.businessName]);
    if (problem) throw new PoolError(400, problem);
    if (body.acceptTerms !== true) throw new PoolError(400, 'Please read and accept the terms and privacy notice.');
    const { salt, hash } = hashPassword(password);
    const [created] = await db.insert(merchantUsers).values({
      ...profile, email, passwordSalt: salt, passwordHash: hash, role: 'buyer', acceptedTermsAt: new Date(),
    }).onConflictDoNothing().returning();
    if (!created) throw new PoolError(409, 'An account with that email already exists. Sign in, or reset the password.');
    const sent = await deliverCode(created, await makeCode(created.id, 'verify'), 'confirm your account');
    return { ...startSession(req, res, created), codeSent: sent };
  }));

  router.post('/login', handle(async (req, body, res) => {
    const email = emailFrom(body);
    const key = `login:${email}:${ipOf(req)}`;
    await limit(`login-ip:${ipOf(req)}`, 60, 15);
    await limit(`login-all:${email}`, 50, 60);
    await limit(key, 8, 15);
    const user = await loadUserRecordByEmail(email);
    if (!checkPassword(user, String(body.password ?? ''))) throw new PoolError(401, 'Wrong email or password.');
    await clearLimit(key);
    return startSession(req, res, user!);
  }));

  router.post('/logout', handle(async (req, _body, res) => setCookie(req, res, COOKIE, '', 0)));

  /** Who is signed in. Answers "nobody" instead of an error, because the page asks on every visit. */
  router.get('/me', handle(async (req) => {
    const token = tokenFrom(req, COOKIE);
    const claims = token ? verifyJwtToken(token) : null;
    return { user: claims ? await loadUserForClaims(claims) : null };
  }));

  router.post('/send-code', requireJwtUser, handle(async (req) => {
    const user = req.authUser!;
    if (user.contactVerified) return { sent: true };
    await limit(`code:${user.id}`, 5, 60);
    return { sent: await deliverCode(user, await makeCode(user.id, 'verify'), 'confirm your account') };
  }));
  router.post('/confirm', requireJwtUser, handle(async (req, body) => {
    await limit(`confirm:${req.authUser!.id}`, 20, 60);
    if (!(await useCode(req.authUser!.id, 'verify', text(body, 'code', 12)))) {
      throw new PoolError(400, 'That code is wrong or too old. Ask for a new one.');
    }
    const [user] = await db.update(merchantUsers).set({ contactVerifiedAt: new Date() }).where(eq(merchantUsers.id, req.authUser!.id)).returning();
    await copyToOpenOrders(user);
    return { user: toPublicUser(user) };
  }));

  router.post('/forgot', handle(async (req, body) => {
    const email = emailFrom(body);
    await limit(`forgot:${ipOf(req)}`, 10, 60);
    await limit(`forgot:${email}`, 4, 60);
    const user = await loadUserRecordByEmail(email);
    if (user) {
      // Not awaited, so the answer takes the same time for unknown emails.
      void makeCode(user.id, 'reset').then((code) => deliverCode(user, code, 'choose a new password')).catch((err) => console.error('Reset code failed:', err));
    }
  }));
  router.post('/reset', handle(async (req, body, res) => {
    const email = emailFrom(body);
    await limit(`reset:${ipOf(req)}`, 20, 60);
    await limit(`reset:${email}`, 10, 60);
    const user = await loadUserRecordByEmail(email);
    const password = String(body.password ?? '');
    const problem = passwordProblem(password, [email, user?.fullName ?? '', user?.businessName ?? '']);
    if (problem) throw new PoolError(400, problem);
    if (!user || !(await useCode(user.id, 'reset', text(body, 'code', 12)))) {
      throw new PoolError(400, 'That code is wrong or too old. Ask for a new one.');
    }
    const { salt, hash } = hashPassword(password);
    const [updated] = await db.update(merchantUsers).set({
      passwordSalt: salt, passwordHash: hash, sessionVersion: user.sessionVersion + 1,
      contactVerifiedAt: user.contactVerifiedAt ?? new Date(),
    }).where(eq(merchantUsers.id, user.id)).returning();
    return startSession(req, res, updated);
  }));

  router.patch('/profile', requireJwtUser, handle(async (req, body) => {
    const profile = profileFrom(body);
    const before = req.authUser!;
    const changes = {
      ...profile,
      withholdingExempt: body.withholdingExempt === true,
      deliveryCity: text(body, 'deliveryCity', 80),
      maxFreightUsd: optionalNumber(body, 'maxFreightUsd', 1, 100_000, 'Enter a valid transport limit in USD.'),
      // A new number has to be confirmed again.
      ...(profile.phone !== before.phone ? { contactVerifiedAt: null } : {}),
    };
    const [user] = await db.update(merchantUsers).set(changes).where(eq(merchantUsers.id, before.id)).returning();
    await copyToOpenOrders(user);
    return { user: toPublicUser(user) };
  }));

  return router;
}
