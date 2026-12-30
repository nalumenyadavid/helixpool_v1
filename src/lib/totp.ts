/** Six-digit codes from an authenticator app (RFC 6238, SHA-1, 30 seconds). */
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newTotpSecret(): string {
  return Array.from(crypto.randomBytes(32), (b) => ALPHABET[b & 31]).join('');
}

function decode(secret: string): Buffer {
  let bits = '';
  for (const c of secret) bits += ALPHABET.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}

export function totpCode(secret: string, time = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30_000)));
  const mac = crypto.createHmac('sha1', decode(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Accepts the neighbouring codes too, because phone clocks drift. */
export function totpMatches(secret: string, code: string, time = Date.now()): boolean {
  const typed = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(typed)) return false;
  return [-1, 0, 1].some((step) =>
    crypto.timingSafeEqual(Buffer.from(totpCode(secret, time + step * 30_000)), Buffer.from(typed)));
}
