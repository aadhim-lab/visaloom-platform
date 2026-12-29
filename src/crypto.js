import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scrypt, timingSafeEqual, createHmac } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.js';

const key = Buffer.from(config.appKey, 'hex');

/** AES-256-GCM. Used for passport, PAN and document fields. */
export function seal(value) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function open(text) {
  if (!text) return null;
  const b = Buffer.from(text, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}
export const sha = s => createHash('sha256').update(s).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const otp = () => String(randomInt(100000, 1000000));

/** Files are kept encrypted too: the same cipher, over raw bytes. */
export function sealBytes(buf) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv), body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function openBytes(b) {
  const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
const derive = promisify(scrypt);
export async function hashPassword(p) { const salt = randomBytes(16); return `${salt.toString('base64')}:${(await derive(p.normalize('NFKC'), salt, 32)).toString('base64')}`; }
export async function checkPassword(p, stored) {
  const [salt, hash] = String(stored || 'AAAA:AAAA').split(':').map(x => Buffer.from(x, 'base64'));
  const got = await derive(String(p).normalize('NFKC'), salt, 32);
  return hash.length === 32 && timingSafeEqual(got, hash);
}
/** Codes people type by hand: no letters or digits that look alike. */
export const shortCode = (n = 8) => Array.from({ length: n }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[randomInt(31)]).join('');
export const sign = text => createHmac('sha256', key).update(text).digest('base64url');
export const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
