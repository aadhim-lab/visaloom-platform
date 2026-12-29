// Real messages in the demo. A visitor proves that a mailbox is theirs, and then gets the emails of the person they are playing.
import { config } from './config.js';
import { open, otp, seal, sha } from './crypto.js';
import { one, q } from './db.js';
import { send } from './mail.js';
import { bad, decideLink, HttpError } from './service.js';

const LIMIT = 30, DAY = 864e5;
/** Codes in the last hour, so nobody can use the demo to fill mailboxes. */
const recent = [];

export async function following(me) {
  const f = me.dev && await one('SELECT email_enc, sent FROM followers WHERE dev=? AND ok=1 AND expires_at>?', [me.dev, Date.now()]);
  return f ? { email: open(f.email_enc), left: Math.max(0, LIMIT - f.sent) } : null;
}
export async function follow(me, ws, b) {
  if (!config.hasMail()) throw new HttpError(503, 'Email is not connected yet.');
  if (!ws.shared || !me.dev) throw new HttpError(403, 'Only the shared demo needs this. Company accounts get real email by themselves.');
  const mail = String(b.email || '').trim().toLowerCase();
  if (mail.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) bad('Enter your email address.', { email: 'Enter your email address.' });
  while (recent[0] < Date.now() - 36e5) recent.shift();
  if (recent.length >= 40) throw new HttpError(429, 'Many people are trying this now. Try again in an hour.');
  recent.push(Date.now());
  const code = otp();
  await q('REPLACE INTO followers (dev, ws, user_id, email_enc, code_hash, expires_at) VALUES (?,?,?,?,?,?)', [me.dev, ws.id, me.id, seal(mail), sha(mail + code), Date.now() + 10 * 6e4]);
  try { await send(mail, null, 'Your Visavara demo code', `Your code is ${code}. It works for 10 minutes.\n\nAfter you enter it, the demo sends its emails to you for one day. If you did not ask for this, ignore this email and nothing more will come.`); } catch (e) { console.error('Email failed:', e.message); throw new HttpError(503, 'We could not send the code. Check the address, or try again in a few minutes.'); }
  return { sent: true };
}
export async function confirm(me, ws, b) {
  const r = await q('UPDATE followers SET tries=tries+1 WHERE dev=? AND ok=0 AND tries<5 AND expires_at>?', [me.dev, Date.now()]);
  const f = r.affectedRows && await one('SELECT * FROM followers WHERE dev=?', [me.dev]);
  if (!f || f.code_hash !== sha(open(f.email_enc) + String(b.code || '').trim())) bad('That code is wrong or has expired.', { code: 'That code is wrong or has expired.' });
  const last = (await one('SELECT COALESCE(MAX(id),0) AS n FROM emails WHERE ws=?', [ws.id])).n;
  await q('UPDATE followers SET ok=1, user_id=?, last_id=?, expires_at=? WHERE dev=?', [me.id, last, Date.now() + DAY, me.dev]);
}
export const stop = me => q('DELETE FROM followers WHERE dev=?', [me.dev]);

/** Sends new demo emails to the visitors who play the person they are for. */
export async function deliver() {
  if (!config.hasMail()) return;
  await q('DELETE FROM followers WHERE expires_at<?', [Date.now()]);
  for (const f of await q('SELECT f.*, u.email AS persona FROM followers f JOIN users u ON u.id=f.user_id WHERE f.ok=1 AND f.sent<?', [LIMIT])) {
    const l = await q("SELECT * FROM emails WHERE ws=? AND id>? AND channel='email' AND to_addr=? ORDER BY id LIMIT 5", [f.ws, f.last_id, f.persona]);
    for (const m of l) {
      // The place in the list moves first, so a slow mail server never causes the same email twice.
      const mine = await q('UPDATE followers SET last_id=?, sent=sent+1 WHERE dev=? AND last_id<? AND sent<?', [m.id, f.dev, m.id, LIMIT]);
      if (!mine.affectedRows) break;
      try {
        await send(open(f.email_enc), null, `[Demo] ${m.subject}`, `${await decideLink(m, true)}\n\n--\nThis is a message from the Visavara demo with sample data, sent because you asked for it. To stop, open Messages in the demo and choose Stop. It also stops by itself after one day.`);
        await q('UPDATE emails SET sent_at=? WHERE id=?', [Date.now(), m.id]);
      } catch (e) { console.error('Email failed:', e.message); }
    }
  }
}
