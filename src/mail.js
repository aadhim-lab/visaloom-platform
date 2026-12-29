// Real email, through a mail server (SMTP_URL and MAIL_FROM) or a Hostinger mailbox key (MAIL_API_KEY).
// The people in the demo are fictional, so demo email goes only to visitors who asked for it (follow.js).
import nodemailer from 'nodemailer';
import { config } from './config.js';
import { q } from './db.js';
import { decideLink } from './service.js';

let box;
const API = 'https://api.mail.hostinger.com/api/v1';
let mailbox;
async function call(path, body) {
  const r = await fetch(`${config.mail.api || API}${path}`, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${config.mail.key}`, 'content-type': 'application/json', accept: 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`The mail service answered ${r.status}`);
  return r.json().catch(() => ({}));
}
/** The key opens one mailbox. Its id is looked up once. This site only ever sends with it. */
async function sendByKey(to, cc, subject, text) {
  mailbox ||= config.mail.box || (await call('/me')).data?.mailboxes?.[0]?.resourceId;
  if (!mailbox) throw new Error('The mail key opens no mailbox');
  return call(`/mailboxes/${encodeURIComponent(mailbox)}/send`, { to: [to], ...(cc ? { cc: [cc] } : {}), displayName: 'Visavara', subject, text });
}
export const send = (to, cc, subject, text) => config.mail.key ? sendByKey(to, cc, subject, text) : (box ||= nodemailer.createTransport(config.mail.url)).sendMail({ from: config.mail.from, to, cc: cc || undefined, subject, text });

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
