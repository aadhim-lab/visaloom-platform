// Accounts, companies, people, privacy requests and API keys.
import { config } from './config.js';
import { checkPassword, hashPassword, open, otp, seal, sha, shortCode, token } from './crypto.js';
import { j, one, q, tx } from './db.js';
import { send } from './mail.js';
import { createWorkspace, ROLES } from './seed.js';
import { bad, deny, email, event, HttpError, listApps, loadWs, nowOf } from './service.js';

const clean = (x, n = 80) => String(x ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const mailOf = x => { const e = clean(x, 160).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) bad('Enter a work email address.', { email: 'Enter a work email address.' }); return e; };
const FREE = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|icloud|me|aol|proton(mail)?|rediffmail|zoho|gmx|mail|yandex)\./;
const domains = x => [...new Set(String(x || '').toLowerCase().split(/[\s,;]+/).map(d => d.replace(/^@/, '')).filter(Boolean))];
const okDomain = d => /^(?=.{4,80}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(d);
const weak = p => (typeof p !== 'string' || p.length < 10 ? 'Use at least 10 characters.' : p.length > 200 ? 'Use at most 200 characters.' : /^(.)\1+$|^(password|qwerty|123456)/i.test(p) ? 'That password is too easy to guess.' : '');

/** Step one of registration. Only people a company knows get in: by its code and email domain, or by a personal invitation. */
export async function register(b) {
  const kind = b.kind === 'company' ? 'company' : 'join', mail = mailOf(b.email), name = clean(b.name), e = {};
  if (name.length < 2) e.name = 'Enter your name.';
  if (weak(b.password)) e.password = weak(b.password);
  if (b.agree !== true) e.agree = 'Please read and accept the privacy notice.';
  if (await one('SELECT ws FROM accounts WHERE email_hash=?', [sha(mail)])) e.email = 'This email already has an account. Sign in instead.';
  const data = { kind, email: mail, name, domain: mail.split('@')[1] };
  if (kind === 'company') {
    data.company = clean(b.company);
    if (data.company.length < 2) e.company = 'Enter the company name.';
    if (FREE.test(data.domain)) e.email ||= 'Use your company email. Personal mailboxes cannot open a company account.';
  } else {
    const code = clean(b.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const inv = code && await one('SELECT id, ws, email FROM users WHERE invite_hash=? AND active=1', [sha(code)]);
    const c = code && !inv && await one('SELECT * FROM companies WHERE join_code=?', [code]);
    if (inv) { if (inv.email !== mail) e.email ||= 'This invitation is for a different email address.'; data.user = inv.id; data.ws = inv.ws; } else if (c) {
      if (!domains(c.domains).includes(data.domain)) e.email ||= `Use your ${c.name} email address.`;
      else if (await one('SELECT id FROM users WHERE ws=? AND email=?', [c.ws, mail])) e.email ||= 'You are already on the company list. Ask your travel coordinator for your personal invitation code.';
      data.ws = c.ws; data.company = c.name;
    } else e.code = 'That code is not valid. Ask your travel coordinator for the current one.';
  }
  if (Object.keys(e).length) bad(Object.values(e)[0], e);
  data.pass = await hashPassword(b.password);
  const code = otp();
  await q('REPLACE INTO signups VALUES (?,?,?,0,?)', [sha(mail), seal(data), sha(mail + code), Date.now() + 10 * 6e4]);
  if (!config.hasMail()) return { demo_code: code };
  try { await send(mail, null, 'Your Visavara code', `Your code is ${code}. It works for 10 minutes. If you did not ask for it, ignore this email.`); } catch (x) { console.error('Email failed:', x.message); throw new HttpError(503, 'We could not send the code. Try again in a few minutes.'); }
  return { sent: true };
}
/** Step two. The code proves the mailbox, then the account is made. */
export async function verify(b) {
  const mail = String(b.email || '').trim().toLowerCase(), h = sha(mail);
  const r = await q('UPDATE signups SET tries=tries+1 WHERE email_hash=? AND tries<5 AND expires_at>?', [h, Date.now()]);
  const o = r.affectedRows && await one('SELECT * FROM signups WHERE email_hash=?', [h]);
  if (!o || o.code_hash !== sha(mail + String(b.code || '').trim())) bad('That code is wrong or has expired.');
  const gone = await q('DELETE FROM signups WHERE email_hash=? AND code_hash=?', [h, o.code_hash]);
  if (!gone.affectedRows) bad('That code is wrong or has expired.');
  const d = open(o.data_enc);
  if (d.kind === 'company') return createWorkspace({ company: d.company, domain: d.domain, name: d.name, email: mail, pass: d.pass });
  return tx(async c => {
    let id = d.user;
    if (id) { const x = await q('UPDATE users SET invite_hash=NULL, name=? WHERE id=? AND active=1 AND invite_hash IS NOT NULL', [d.name, id], c); if (!x.affectedRows) bad('This invitation was already used.'); } else {
      if (await one('SELECT id FROM users WHERE ws=? AND email=?', [d.ws, mail], c)) bad('You are already on the company list.');
      const m = await one("SELECT id FROM users WHERE ws=? AND role='manager' AND active=1 ORDER BY id LIMIT 1", [d.ws], c);
      id = (await q("INSERT INTO users (ws, role, name, email, company, title, manager_id) VALUES (?,'employee',?,?,?,'Employee',?)", [d.ws, d.name, mail, d.company, m?.id || null], c)).insertId;
    }
    await q('INSERT INTO accounts (email_hash, ws, user_id, pass_hash, created_at) VALUES (?,?,?,?,?)', [h, d.ws, id, d.pass, Date.now()], c);
    await event({ id: d.ws, clock_offset: 0 }, null, d.name, 'Joined the workspace', 0, c);
    return { ws: d.ws, user: id };
  });
}
export async function login(b) {
  const mail = String(b.email || '').trim().toLowerCase(), h = sha(mail), a = await one('SELECT a.*, u.active FROM accounts a JOIN users u ON u.id=a.user_id WHERE a.email_hash=?', [h]);
  if (a && Number(a.locked_until) > Date.now()) throw new HttpError(429, 'Too many wrong passwords. Try again in 15 minutes.');
  const good = await checkPassword(String(b.password || '').slice(0, 200), a?.pass_hash);
  if (!a || !good || !a.active) {
    if (a) await q('UPDATE accounts SET locked_until=IF(fails>=7, ?, 0), fails=IF(fails>=7, 0, fails+1) WHERE email_hash=?', [Date.now() + 15 * 6e4, h]);
    throw new HttpError(422, 'That email and password do not match an account.');
  }
  await q('UPDATE accounts SET fails=0, locked_until=0 WHERE email_hash=?', [h]);
  return { ws: a.ws, user: a.user_id };
}

// Companies and people
const staff = me => { if (!['coordinator', 'admin'].includes(me.role)) deny('Only the travel coordinator and the visa team manage people.'); };
/** In the shared demo the sample people belong to everyone, so nobody can change them for the others. */
const sample = (ws, u) => { if (ws.shared && Object.values(ROLES).includes(u?.email)) bad('The sample people stay as they are, because everyone in the demo shares them. Add a person of your own to try this.'); };
/** Travel agents belong to the visa team, not to a company. */
const reach = (me, role) => role !== 'agent' || me.role === 'admin';
export async function directory(me, ws) {
  staff(me);
  const people = await q(`SELECT u.id, u.role, u.name, u.email, u.title, u.emp_no, u.company, u.dept, u.bu, u.cost_centre, u.cost_code, u.manager_id, u.active, u.invite_hash IS NOT NULL AS invited, a.user_id IS NOT NULL AS joined
    FROM users u LEFT JOIN accounts a ON a.user_id=u.id WHERE u.ws=? ORDER BY u.active DESC, u.name`, [ws.id]);
  const companies = await q('SELECT id, name, domains, join_code FROM companies WHERE ws=? ORDER BY name', [ws.id]);
  return { companies: companies.map(c => ({ ...c, people: people.filter(p => p.company === c.name && p.active).length })), people: people.filter(p => me.role === 'admin' || !['admin', 'agent'].includes(p.role)).map(p => ({ ...p, active: Boolean(p.active), invited: Boolean(p.invited), joined: Boolean(p.joined) })) };
}
export async function saveCompany(me, ws, b) {
  staff(me);
  const id = Number(b.id) || 0, name = clean(b.name), d = domains(b.domains), e = {};
  if (name.length < 2) e.name = 'Enter the company name.';
  if (!d.length || !d.every(okDomain) || d.join(',').length > 300) e.domains = 'Enter email domains like example.com, separated by commas.';
  else if (d.some(x => FREE.test(x))) e.domains = 'Public mailboxes such as gmail.com would let anyone in.';
  if (await one('SELECT id FROM companies WHERE ws=? AND name=? AND id<>?', [ws.id, name, id])) e.name = 'This company is already on the list.';
  if (Object.keys(e).length) bad(Object.values(e)[0], e);
  if (!id) { await q('INSERT INTO companies (ws, name, domains, join_code, created_at) VALUES (?,?,?,?,?)', [ws.id, name, d.join(','), shortCode(), Date.now()]); await event(ws, null, me.name, `Added the company ${name}`); return; }
  const old = await one('SELECT name FROM companies WHERE ws=? AND id=?', [ws.id, id]);
  if (!old) throw new HttpError(404, 'No such company.');
  await tx(async c => { await q('UPDATE companies SET name=?, domains=? WHERE id=?', [name, d.join(','), id], c); await q('UPDATE users SET company=? WHERE ws=? AND company=?', [name, ws.id, old.name], c); });
  await event(ws, null, me.name, `Changed the company ${name}`);
}
export async function newJoinCode(me, ws, id) {
  staff(me);
  const r = await q('UPDATE companies SET join_code=? WHERE ws=? AND id=?', [shortCode(), ws.id, Number(id) || 0]);
  if (!r.affectedRows) throw new HttpError(404, 'No such company.');
  await event(ws, null, me.name, 'Replaced a company join code');
}
export async function savePerson(me, ws, b) {
  staff(me);
  const id = Number(b.id) || 0, old = id ? await one('SELECT * FROM users WHERE ws=? AND id=?', [ws.id, id]) : null;
  if (id && (!old || old.role === 'admin' || !reach(me, old.role))) throw new HttpError(404, 'No such person.');
  sample(ws, old);
  const mail = mailOf(b.email), v = { name: clean(b.name), title: clean(b.title), emp_no: clean(b.emp_no, 20), dept: clean(b.dept, 60), bu: clean(b.bu, 60), cost_centre: clean(b.cost_centre, 20), cost_code: clean(b.cost_code, 20) }, role = ['employee', 'manager', 'coordinator', 'agent'].includes(b.role) ? b.role : 'employee', e = {};
  if (!reach(me, role)) e.role = 'Only the visa team adds travel agents.';
  if (v.name.length < 2) e.name = 'Enter the name.';
  const co = await one('SELECT * FROM companies WHERE ws=? AND name=?', [ws.id, clean(b.company)]);
  if (role !== 'agent' && !co) e.company = 'Choose a company.';
  else if (role !== 'agent' && !domains(co.domains).includes(mail.split('@')[1])) e.email = `Use an address at ${co.domains.replaceAll(',', ' or ')}.`;
  if (await one('SELECT id FROM users WHERE ws=? AND email=? AND id<>?', [ws.id, mail, id])) e.email = 'This email is already on the list.';
  if (old && old.email !== mail && await one('SELECT user_id FROM accounts WHERE user_id=?', [id])) e.email = 'This person already signs in with the old address.';
  const mgr = Number(b.manager_id) || null;
  if (mgr && (mgr === id || !await one("SELECT id FROM users WHERE ws=? AND id=? AND active=1 AND role IN ('manager','coordinator')", [ws.id, mgr]))) e.manager_id = 'Choose a manager from the list.';
  if (id === me.id && role !== me.role) e.role = 'You cannot change your own role.';
  if (old?.role === 'coordinator' && role !== 'coordinator') await lastCoordinator(ws, id);
  if (Object.keys(e).length) bad(Object.values(e)[0], e);
  const row = { ...v, email: mail, role, company: role === 'agent' ? clean(b.company) || 'Travel agent' : co.name, manager_id: role === 'agent' ? null : mgr };
  if (id) { await q('UPDATE users SET ? WHERE id=?', [row, id]); await event(ws, null, me.name, `Changed the record of ${v.name}`); return { id }; }
  const n = (await one('SELECT COUNT(*) AS n FROM users WHERE ws=?', [ws.id])).n;
  if (n >= 500) bad('This workspace holds up to 500 people.');
  const i = await q('INSERT INTO users SET ?', [{ ...row, ws: ws.id }]);
  await event(ws, null, me.name, `Added ${v.name}`);
  return { id: i.insertId, ...(await invite(me, ws, i.insertId)) };
}
const lastCoordinator = async (ws, id) => { if (!await one("SELECT id FROM users WHERE ws=? AND role='coordinator' AND active=1 AND id<>?", [ws.id, id])) bad('Every workspace needs a travel coordinator. Add another one first.'); };
/** A personal code to join, or to set a new password. It replaces the old account, so the old password stops working. */
export async function invite(me, ws, id) {
  staff(me);
  const u = await one("SELECT * FROM users WHERE ws=? AND id=? AND active=1 AND role<>'admin'", [ws.id, Number(id) || 0]);
  if (!u || !reach(me, u.role)) throw new HttpError(404, 'No such person.');
  if (u.id === ws.owner_id && me.id !== u.id) deny('Only the account owner can reset this account.');
  const code = shortCode(10);
  await q('DELETE FROM accounts WHERE user_id=?', [u.id]);
  await q('UPDATE users SET invite_hash=? WHERE id=?', [sha(code), u.id]);
  await event(ws, null, me.name, `Made a personal invitation for ${u.name}`);
  if (config.hasMail() && ws.kind === 'company') await email(ws, null, u.email, null, 'You are invited to Visavara', `Hello ${u.name},\n\n${me.name} has added you to ${u.company} on Visavara.\n\nOpen ${config.siteUrl} , choose "Join your company" and use this code: ${code}`);
  return { invite: code };
}
export async function setActive(me, ws, id, active) {
  staff(me);
  const u = await one("SELECT * FROM users WHERE ws=? AND id=? AND role<>'admin'", [ws.id, Number(id) || 0]);
  if (!u || !reach(me, u.role)) throw new HttpError(404, 'No such person.');
  sample(ws, u);
  if (u.id === me.id || u.id === ws.owner_id) bad('This account cannot be switched off here.');
  if (!active && u.role === 'coordinator') await lastCoordinator(ws, u.id);
  await tx(async c => {
    await q('UPDATE users SET active=? WHERE id=?', [active ? 1 : 0, u.id], c);
    if (active) return;
    await q('DELETE FROM sessions WHERE user_id=? OR acct=?', [u.id, u.id], c);
    await q('DELETE FROM api_keys WHERE user_id=?', [u.id], c);
    await q('UPDATE users SET manager_id=NULL WHERE ws=? AND manager_id=?', [ws.id, u.id], c);
    // Requests waiting for someone who has left go straight to the coordinator.
    await q("UPDATE applications a JOIN users o ON o.id=a.owner_id SET a.approver_role='coordinator' WHERE a.ws=? AND a.approval='Pending' AND a.approver_role='manager' AND o.manager_id IS NULL", [ws.id], c);
  });
  await event(ws, null, me.name, `${active ? 'Switched on' : 'Switched off'} the account of ${u.name}`);
}
export async function savePrefs(me, b) {
  await q('UPDATE users SET notify_sms=?, notify_wa=? WHERE id=?', [b.sms === true ? 1 : 0, b.wa === true ? 1 : 0, me.id]);
}

// Privacy and complaints
export async function ask(me, ws, b) {
  const kind = ['deletion', 'correction', 'grievance'].includes(b.kind) ? b.kind : bad('Choose what you need.'), text = String(b.text || '').trim().slice(0, 1500);
  if (kind !== 'deletion' && text.length < 10) bad('Tell us what happened, in a sentence or two.', { text: 'Tell us what happened, in a sentence or two.' });
  if (kind === 'deletion' && await one("SELECT id FROM requests WHERE ws=? AND user_id=? AND kind='deletion' AND state='open'", [ws.id, me.id])) bad('Your deletion request is already open.');
  if ((await one("SELECT COUNT(*) AS n FROM requests WHERE ws=? AND user_id=? AND state='open'", [ws.id, me.id])).n >= 10) bad('You have 10 open requests. We answer those first.');
  const r = await q('INSERT INTO requests (ws, user_id, kind, text_enc, at) VALUES (?,?,?,?,?)', [ws.id, me.id, kind, seal(text), nowOf(ws)]);
  const word = { deletion: 'deletion request', correction: 'correction request', grievance: 'complaint' }[kind];
  await email(ws, null, me.email, null, `Your ${word}, number ${r.insertId}`, `Hello ${me.name},\n\nWe have your ${word}. Its number is ${r.insertId}. We answer within 30 days, and never later than 90.`);
  return { id: r.insertId };
}
/** Everything we hold about the person who asks. */
export async function myData(me, ws) {
  const u = await one('SELECT name, email, title, emp_no, company, dept, bu, cost_centre, cost_code, identity_enc FROM users WHERE id=?', [me.id]), { identity_enc, ...record } = u;
  const apps = (await listApps(me, ws)).filter(a => a.owner_id === me.id).map(({ code, type, country_name, visa_type, entry, from_date, to_date, purpose, travellers, contact, approval, visa_status, created_at, documents }) => ({ code, type, country_name, visa_type, entry, from_date, to_date, purpose, travellers, contact, approval, visa_status, applied: new Date(Number(created_at)).toISOString(), documents: documents.filter(d => d.supplied).map(d => ({ name: d.name, source: d.source, read: d.fields, file_kept: d.has_file })) }));
  return { made_at: new Date(nowOf(ws)).toISOString(), record, identity: open(identity_enc), applications: apps };
}
export async function answer(me, ws, id, b) {
  if (me.role !== 'admin') deny();
  const r = await one("SELECT r.*, u.name, u.email FROM requests r JOIN users u ON u.id=r.user_id WHERE r.ws=? AND r.id=? AND r.state='open'", [ws.id, Number(id) || 0]);
  if (!r) throw new HttpError(404, 'No open request with that number.');
  const reply = String(b.reply || '').trim().slice(0, 600);
  if (reply.length < 5) bad('Write an answer.', { reply: 'Write an answer.' });
  if (b.erase === true) sample(ws, r);
  if (b.erase === true && r.kind === 'deletion') await erase(ws, r.user_id);
  await q("UPDATE requests SET state='closed', reply=?, closed_at=? WHERE id=?", [reply, nowOf(ws), r.id]);
  await event(ws, null, me.name, `Answered request ${r.id}${b.erase === true && r.kind === 'deletion' ? ' and deleted the personal data' : ''}`);
  await email(ws, null, r.email, null, `Our answer to request ${r.id}`, `Hello ${r.name},\n\n${reply}\n\nIf you are not satisfied you can complain to the Data Protection Board of India once it accepts complaints.`);
}
/** Removes identity details, finished applications and their files. Trips still in progress must be cancelled first. */
async function erase(ws, userId) {
  const seen = await q('SELECT id, code, owner_id, members, travellers_enc, visa_status, cancelled_at, approval FROM applications WHERE ws=? AND (owner_id=? OR members IS NOT NULL)', [ws.id, userId]);
  const l = seen.filter(a => a.owner_id === userId), shared = seen.filter(a => a.owner_id !== userId && (j(a.members) || []).includes(userId));
  const busy = [...l, ...shared].filter(a => !a.cancelled_at && a.visa_status !== 'Passport delivered' && a.approval !== 'Rejected');
  if (busy.length) bad(`${busy.map(a => a.code).join(', ')} ${busy.length > 1 ? 'are' : 'is'} still in progress. Finish or cancel first.`);
  await tx(async c => {
    if (l.length) {
      const codes = l.map(a => a.code);
      await q('DELETE FROM applications WHERE id IN (?)', [l.map(a => a.id)], c);
      for (const t of ['events', 'emails', 'proposals', 'runs']) await q(`DELETE FROM ${t} WHERE ws=? AND app_code IN (?)`, [ws.id, codes], c);
    }
    for (const a of shared) { // a group trip belongs to someone else, so only this person's part goes
      const p = open(a.travellers_enc), i = p.travellers.findIndex(t => t.user === userId), mine = `%.${i}`;
      p.travellers[i] = { ...p.travellers[i], passport: 'Removed', issue: '', expiry: p.travellers[i].expiry, pan: '', dob: '' };
      await q('UPDATE applications SET travellers_enc=? WHERE id=?', [seal(p), a.id], c);
      await q('DELETE FROM documents WHERE app_id=? AND doc_key LIKE ?', [a.id, mine], c);
      await q('DELETE FROM files WHERE app_id=? AND doc_key LIKE ?', [a.id, mine], c);
    }
    await q("DELETE FROM runs WHERE ws=? AND user_id=?", [ws.id, userId], c);
    await q('UPDATE users SET identity_enc=NULL WHERE id=?', [userId], c);
  });
}

// Keys for other systems
export const keyRoles = ['agent', 'coordinator'];
export async function keys(me, ws) { return keyRoles.includes(me.role) ? q('SELECT id, name, tail, created_at, used_at FROM api_keys WHERE ws=? AND user_id=? ORDER BY id DESC', [ws.id, me.id]) : deny(); }
export async function newKey(me, ws, b) {
  if (!keyRoles.includes(me.role)) deny();
  const name = clean(b.name, 60);
  if (name.length < 2) bad('Name the system that will use this key.', { name: 'Name the system.' });
  if ((await keys(me, ws)).length >= 5) bad('You can have 5 keys. Remove one first.');
  const key = `vvk_${token()}`;
  await q('INSERT INTO api_keys (ws, user_id, name, tail, key_hash, created_at) VALUES (?,?,?,?,?,?)', [ws.id, me.id, name, key.slice(-4), sha(key), Date.now()]);
  await event(ws, null, me.name, `Made an API key: ${name}`);
  return { key };
}
export async function dropKey(me, ws, id) { await q('DELETE FROM api_keys WHERE ws=? AND user_id=? AND id=?', [ws.id, me.id, Number(id) || 0]); await event(ws, null, me.name, 'Removed an API key'); }
export async function byKey(header) {
  const key = /^Bearer (v[lv]k_[\w-]{43})$/.exec(header || '')?.[1], k = key && await one('SELECT k.id, k.ws, u.id AS uid, u.role, u.name, u.email FROM api_keys k JOIN users u ON u.id=k.user_id WHERE k.key_hash=? AND u.active=1', [sha(key)]);
  if (!k) throw new HttpError(401, 'Send a valid key: Authorization: Bearer vvk_...');
  await q('UPDATE api_keys SET used_at=? WHERE id=?', [Date.now(), k.id]);
  return { me: { id: k.uid, role: k.role, name: k.name, email: k.email }, ws: await loadWs(k.ws) };
}
