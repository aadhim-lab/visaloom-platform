// Real email, switched on by SMTP_URL and MAIL_FROM. Demo workspaces never send anything: their people are fictional.
import nodemailer from 'nodemailer';
import { config } from './config.js';
import { q } from './db.js';
import { decideLink } from './service.js';

let box;
export const send = (to, cc, subject, text) => (box ||= nodemailer.createTransport(config.mail.url)).sendMail({ from: config.mail.from, to, cc: cc || undefined, subject, text });

export async function sendWaiting() {
  if (!config.hasMail()) return;
  const l = await q("SELECT e.* FROM emails e JOIN workspaces w ON w.id=e.ws WHERE w.kind='company' AND e.channel='email' AND e.sent_at IS NULL AND e.tries<5 ORDER BY e.id LIMIT 30");
  for (const m of l) {
    await q('UPDATE emails SET tries=tries+1 WHERE id=?', [m.id]);
    try {
      await send(m.to_addr, m.cc_addr, m.subject, await decideLink(m, true));
      await q('UPDATE emails SET sent_at=? WHERE id=?', [Date.now(), m.id]);
    } catch (e) { console.error('Email failed:', e.message); }
  }
}
