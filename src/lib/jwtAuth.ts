import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { appSecrets, merchantUsers } from '../db/schema.ts';

export const SESSION_DAYS = 14;
const JWT_TTL_SECONDS = SESSION_DAYS * 24 * 60 * 60;

let signingSecret = '';

/** JWT_SECRET if set, otherwise one made once and kept in the database so restarts sign nobody out. */
export async function loadSigningSecret(): Promise<void> {
  const fromEnv = (process.env.JWT_SECRET || '').trim();
  if (fromEnv.length >= 32) {
    signingSecret = fromEnv;
    return;
  }
  await db.insert(appSecrets).values({ name: 'jwt', value: crypto.randomBytes(32).toString('hex') }).onConflictDoNothing();
  const [row] = await db.select().from(appSecrets).where(eq(appSecrets.name, 'jwt'));
  signingSecret = row.value;
}

function getJwtSecret(): string {
  if (!signingSecret) throw new Error('The signing secret has not been loaded.');
  return signingSecret;
}

/** Signs the text in a private link, so links need no table and cannot be made up. */
export const signText = (value: string) => crypto.createHmac('sha256', getJwtSecret()).update(`link:${value}`).digest('base64url').slice(0, 32);

export interface JwtClaims {
  sub: number;
  ver: number;
  iat: number;
  exp: number;
}

export interface PublicUserDto {
  id: number;
  email: string;
  fullName: string;
  businessName: string;
  institutionType: string;
  phone: string;
  role: string;
  tin: string;
  withholdingExempt: boolean;
  deliveryCity: string;
  maxFreightUsd: number | null;
  contactVerified: boolean;
  createdAt: string;
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(input: string): string {
  let normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  normalized += '='.repeat(padLen);
  return Buffer.from(normalized, 'base64').toString('utf8');
}

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, storedHashHex: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(storedHashHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

export function signJwtToken(user: { id: number; sessionVersion: number }): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims: JwtClaims = {
    sub: user.id,
    ver: user.sessionVersion,
    iat: nowSec,
    exp: nowSec + JWT_TTL_SECONDS,
  };
  const body = base64UrlEncode(JSON.stringify(claims));
  const signingInput = `${header}.${body}`;
  const sig = crypto
    .createHmac('sha256', getJwtSecret())
    .update(signingInput)
    .digest();
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

export function verifyJwtToken(token: string): JwtClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, bodyPart, sigPart] = parts;
  if (!headerPart || !bodyPart || !sigPart) return null;

  try {
    const header = JSON.parse(base64UrlDecode(headerPart)) as { alg?: string };
    if (header.alg !== 'HS256') return null;

    const signingInput = `${headerPart}.${bodyPart}`;
    const expectedSig = base64UrlEncode(
      crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest()
    );

    const a = Buffer.from(sigPart, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const claims = JSON.parse(base64UrlDecode(bodyPart)) as JwtClaims;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!claims || typeof claims.sub !== 'number' || typeof claims.exp !== 'number') {
      return null;
    }
    if (claims.exp <= nowSec) return null;
    return claims;
  } catch {
    return null;
  }
}

export function toPublicUser(row: typeof merchantUsers.$inferSelect): PublicUserDto {
  return {
    id: row.id,
    email: row.email,
    fullName: row.fullName,
    businessName: row.businessName,
    institutionType: row.institutionType,
    phone: row.phone,
    role: row.role,
    tin: row.tin,
    withholdingExempt: row.withholdingExempt,
    deliveryCity: row.deliveryCity,
    maxFreightUsd: row.maxFreightUsd,
    contactVerified: row.contactVerifiedAt !== null,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The signed-in user, or null when the account is gone or its password changed since. */
export async function loadUserForClaims(claims: JwtClaims): Promise<PublicUserDto | null> {
  const [row] = await db.select().from(merchantUsers).where(eq(merchantUsers.id, claims.sub)).limit(1);
  return row && row.sessionVersion === claims.ver ? toPublicUser(row) : null;
}

export async function loadUserRecordByEmail(
  email: string
): Promise<typeof merchantUsers.$inferSelect | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return null;
  const [row] = await db
    .select()
    .from(merchantUsers)
    .where(eq(merchantUsers.email, cleanEmail))
    .limit(1);
  return row || null;
}
