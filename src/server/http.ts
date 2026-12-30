import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db/index.ts';
import { rateLimits } from '../db/schema.ts';

/** A problem the person can act on; its message is shown as is. */
export class PoolError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Body = Record<string, unknown>;
export const bodyOf = (req: Request): Body =>
  req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Body) : {};

export function text(body: Body, key: string, max: number): string {
  return typeof body[key] === 'string' ? (body[key] as string).trim().slice(0, max) : '';
}
export function requiredText(body: Body, key: string, max: number, message: string): string {
  const value = text(body, key, max);
  if (!value) throw new PoolError(400, message);
  return value;
}
/** A number inside a range, or null when the field was left empty. */
export function optionalNumber(body: Body, key: string, min: number, max: number, message: string): number | null {
  const raw = body[key];
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  if (typeof raw === 'object' || !Number.isFinite(value) || value < min || value > max) throw new PoolError(400, message);
  return value;
}
export function emailFrom(body: Body): string {
  const email = text(body, 'email', 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PoolError(400, 'Enter a valid email address.');
  return email;
}
export function idFrom(req: Request, key = 'id'): number {
  const id = Number(req.params[key]);
  if (!Number.isInteger(id) || id <= 0) throw new PoolError(400, 'That link is not valid.');
  return id;
}

export function sendError(req: Request, res: Response, err: unknown) {
  if (err instanceof PoolError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(`${req.method} ${req.path} failed:`, err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
}

export const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

// ---------------------------------------------------------------- limits

/**
 * Count one try against `key`. Kept in the database, so it holds across restarts and several servers.
 * Throws once more than `max` tries land within `minutes`.
 */
export async function limit(key: string, max: number, minutes: number): Promise<void> {
  const resetAt = new Date(Date.now() + minutes * 60_000);
  const [row] = await db
    .insert(rateLimits)
    .values({ key: sha256(key), count: 1, resetAt })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        count: sql`case when ${rateLimits.resetAt} < now() then 1 else ${rateLimits.count} + 1 end`,
        resetAt: sql`case when ${rateLimits.resetAt} < now() then ${resetAt.toISOString()}::timestamptz else ${rateLimits.resetAt} end`,
      },
    })
    .returning();
  if (row.count > max) {
    const wait = Math.max(1, Math.ceil((row.resetAt.getTime() - Date.now()) / 60_000));
    throw new PoolError(429, `Too many tries. Please wait ${wait} minute${wait === 1 ? '' : 's'} and try again.`);
  }
}
export const clearLimit = (key: string) => db.delete(rateLimits).where(eq(rateLimits.key, sha256(key)));
export const ipOf = (req: Request) => req.ip ?? 'unknown';

// ---------------------------------------------------------------- cookies and headers

export function readCookie(req: Request, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}

/** Scripts cannot read it, and other sites cannot send it with a change. */
export function setCookie(req: Request, res: Response, name: string, value: string, maxAgeSeconds: number) {
  res.append('Set-Cookie', `${name}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${req.secure ? '; Secure' : ''}`);
}

/** A bearer token wins; otherwise the cookie. */
export function tokenFrom(req: Request, cookie: string): string | null {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() || null : readCookie(req, cookie);
}

export function securityHeaders(production: boolean) {
  return (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    if (production) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
      res.setHeader('Content-Security-Policy', [
        "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com", "img-src 'self' data: blob:", "connect-src 'self'",
        "object-src 'none'", "base-uri 'self'", "form-action 'self'",
        // AI Studio shows a preview of the app inside its own page.
        "frame-ancestors 'self' https://aistudio.google.com https://ai.studio",
      ].join('; '));
    }
    next();
  };
}

/** Changes must come from this site's own pages. */
export function sameOriginOnly(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* treated as foreign */ }
    const mine = [req.headers.host, String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim()];
    if (!host || !mine.includes(host)) {
      res.status(403).json({ error: 'This request came from another site.' });
      return;
    }
  }
  next();
}
