import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { j, one, q, tx } from './db.js';
import { open, openBytes, same, seal, sealBytes, sha, sign } from './crypto.js';
import * as R from './rules.js';

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const deny = m => { throw new HttpError(403, m || 'Your role cannot do that.'); };
export const bad = (m, x) => { throw new HttpError(422, m, x); };

export const nowOf = ws => Date.now() + Number(ws.clock_offset);
export const loadWs = id => one('SELECT * FROM workspaces WHERE id=?', [id]);

export const event = (ws, code, actor, text, agent = 0, c) => q('INSERT INTO events (ws, app_code, actor, is_agent, text, at) VALUES (?,?,?,?,?,?)', [ws.id, code, actor, agent, text.slice(0, 600), nowOf(ws)], c);
export const email = (ws, code, to, cc, subject, body, c) => q('INSERT INTO emails (ws, app_code, to_addr, cc_addr, subject, body, at) VALUES (?,?,?,?,?,?,?)', [ws.id, code, to, cc, subject, body, nowOf(ws)], c);

/** Short text messages. Simulated: a provider account is needed before any of them can leave the platform. */
export async function ping(ws, a, text) {
  const u = await one('SELECT u.notify_sms, u.notify_wa, a.travellers_enc FROM users u JOIN applications a ON a.owner_id=u.id WHERE a.id=?', [a.id]), mobile = u ? open(u.travellers_enc).contact.mobile : '';
  for (const [on, channel] of [[u?.notify_sms, 'sms'], [u?.notify_wa, 'whatsapp']]) if (on) await q('INSERT INTO emails (ws, app_code, to_addr, subject, body, at, channel) VALUES (?,?,?,?,?,?,?)', [ws.id, a.code, mobile, `${a.code}: ${channel === 'sms' ? 'text message' : 'WhatsApp message'}`, `Visavara: ${text}`, nowOf(ws), channel]);
}
const teamEmail = async (ws, c) => (await one("SELECT email FROM users WHERE ws=? AND role='admin' ORDER BY id LIMIT 1", [ws.id], c))?.email || null;

const JOIN = `SELECT a.*, u.name AS owner, u.role AS owner_role, u.email AS owner_email, u.company, u.dept, u.bu, u.cost_centre, u.cost_code, u.title, u.emp_no, u.manager_id, m.name AS manager, m.email AS manager_email
  FROM applications a JOIN users u ON u.id=a.owner_id LEFT JOIN users m ON m.id=u.manager_id`;

const memberIds = a => j(a.members) || [];
/** Row-level access. Personal trips are private to the traveller and the visa team. */
export function canSee(me, a) {
  if (a.owner_id === me.id || a.created_by === me.id || me.role === 'admin') return true;
  if (a.type !== 'Official') return false;
  return memberIds(a).includes(me.id) || me.role === 'coordinator' || (me.role === 'manager' && a.manager_id === me.id);
}
/** Who may see identity numbers and files: the applicant, the person who applied for them, and the visa team. */
const handles = (me, a) => a.owner_id === me.id || a.created_by === me.id || me.role === 'admin';
function shape(r, me) {
  const p = open(r.travellers_enc);
  const { travellers_enc, ws, ...a } = r;
  const full = handles(me, r), travellers = p.travellers.map(t => (full || t.user === me.id ? t : { kind: t.kind, name: t.name, passport: `••••${t.passport.slice(-4)}`, expiry: t.expiry, dob: t.dob, work: t.work, marital: t.marital, user: t.user }));
  const x = { ...a, slot: j(r.slot), answers: j(r.answers) || {}, addons: j(r.addons) || {}, members: memberIds(r), courier: j(r.courier) || {}, refund: j(r.refund), travellers, contact: full ? p.contact : { mobile: '' } };
  return r.owner_role === 'agent' ? { ...x, agent: r.owner, owner: p.travellers[0].name } : x;
}
/** The full record, for our own checks. It never goes to a browser. */
const whole = r => shape(r, { id: r.owner_id, role: 'admin' });
/** In the shared demo a file that a visitor adds stays with the device that added it. Everyone else sees only that it is there. */
const HIDDEN = 'Something in this document does not match. Only the device that added it can see the details.';
async function docsOf(apps, me) {
  if (!apps.length) return {};
  const rows = await q('SELECT d.*, f.dev FROM documents d LEFT JOIN files f ON f.id=d.file_id WHERE d.app_id IN (?)', [apps.map(a => a.id)]);
  for (const r of rows) if (r.dev && r.dev !== me.dev && !me.whole) Object.assign(r, { file_id: null, fields_enc: null, findings: j(r.findings)?.length ? [{ message: HIDDEN }] : [] });
  const by = {};
  for (const r of rows) (by[r.app_id] ||= {})[r.doc_key] = r;
  return Object.fromEntries(apps.map(a => [a.id, R.documentsFor(a).map(d => {
    const r = by[a.id]?.[d.key] || {}, ours = d.by === 'us' && !r.supplied;
    return { ...d, supplied: ours || Boolean(r.supplied), verified: Boolean(r.verified), source: ours ? (d.base === 'insurance' ? 'Ordered from us' : 'Prepared for you') : r.source || null, has_file: Boolean(r.file_id), findings: j(r.findings) || [], checked_by: r.checked_by || null, updated_at: r.updated_at || null, fields: open(r.fields_enc) };
  })]));
}
function decorate(me, ws, a, docs) {
  const today = R.iso(nowOf(ws)), full = handles(me, a);
  const ready = R.readiness(a, docs, today), mine = a.travellers.findIndex(t => t.user && t.user === me.id);
  const shown = full || mine < 0 ? docs : docs.filter(d => d.traveller === null || d.traveller === mine);
  return { ...a, mine, handles: full, pickup_address: full && a.courier.pickup ? open(a.courier.pickup.address) : null, documents: shown.map(d => (full || d.traveller === mine ? d : { ...d, fields: null })), readiness: ready, fees: R.fees(a), words: R.inWords(R.fees(a).total), refundable: R.refundFor(a), country_name: R.COUNTRIES[a.country].name, notices: R.notices(a), next: R.nextStatuses(a.visa_status).map(s => ({ status: s, blocked: R.statusBlock(a, docs, s) })) };
}
export async function listApps(me, ws) {
  const rows = (await q(`${JOIN} WHERE a.ws=? ORDER BY a.created_at DESC`, [ws.id])).filter(a => canSee(me, a)).map(r => shape(r, me));
  const d = await docsOf(rows, me);
  return rows.map(a => decorate(me, ws, a, d[a.id]));
}
export async function getApp(me, ws, code) {
  const r = await one(`${JOIN} WHERE a.ws=? AND a.code=?`, [ws.id, String(code)]);
  if (!r || !canSee(me, r)) throw new HttpError(404, 'No application with that number that you can open.');
  const a = shape(r, me);
  return decorate(me, ws, a, (await docsOf([a], me))[a.id]);
}

export async function state(me, ws) {
  await escalate(ws);
  const apps = await listApps(me, ws);
  const codes = new Set(apps.map(a => a.code));
  const mine = r => !r.app_code || codes.has(r.app_code);
  const events = (await q('SELECT id, app_code, actor, is_agent, text, at FROM events WHERE ws=? ORDER BY at DESC, id DESC LIMIT 400', [ws.id])).filter(e => (e.app_code ? codes.has(e.app_code) : me.role === 'admin'));
  const own = new Set(apps.filter(a => a.owner_id === me.id).map(a => a.code));
  const emails = await Promise.all((await q('SELECT id, ws, app_code, to_addr, cc_addr, subject, body, at, channel, sent_at FROM emails WHERE ws=? ORDER BY id DESC LIMIT 200', [ws.id])).filter(m => mine(m) && (me.role === 'admin' || (m.channel === 'email' ? m.to_addr === me.email || m.cc_addr === me.email : own.has(m.app_code)))).map(async m => ({ ...m, ws: undefined, to_addr: m.channel === 'email' ? m.to_addr : `mobile ending ${m.to_addr.slice(-4)}`, body: await decideLink(m, m.to_addr === me.email) })));
  const proposals = ['admin', 'coordinator'].includes(me.role) ? (await q('SELECT * FROM proposals WHERE ws=? ORDER BY id DESC LIMIT 100', [ws.id])).filter(mine).map(p => ({ ...p, payload: j(p.payload) })) : [];
  const runs = me.role === 'admin' ? (await q('SELECT id, agent, app_code, mode, state, at FROM runs WHERE ws=? ORDER BY at DESC LIMIT 30', [ws.id])) : [];
  const people = ['admin', 'coordinator'].includes(me.role) ? await q("SELECT id, name, dept FROM users WHERE ws=? AND active=1 AND role NOT IN ('admin','agent') ORDER BY name", [ws.id]) : [];
  const desk = (await q(`SELECT r.*, u.name AS person FROM requests r JOIN users u ON u.id=r.user_id WHERE r.ws=? ${me.role === 'admin' ? '' : 'AND r.user_id=?'} ORDER BY r.id DESC LIMIT 60`, [ws.id, me.id])).map(({ text_enc, ws: _w, ...r }) => ({ ...r, text: open(text_enc) }));
  const live = ws.shared ? await feed(me, ws, codes) : null;
  return { rev: Number(ws.rev), live, online: ws.shared ? await online(ws) : [], now: nowOf(ws), today: R.iso(nowOf(ws)), clock_moved: Number(ws.clock_offset) > 0, demo: ws.kind === 'demo', settings: j(ws.settings), apps, events, emails, proposals, runs, people, requests: desk };
}

/** What everybody in the shared demo has just done. Private trips stay private: others see that one moved, not whose it was. */
async function feed(me, ws, codes) {
  const l = await q('SELECT e.id, e.app_code, e.actor, e.is_agent, e.text, e.at, a.type, a.country FROM events e LEFT JOIN applications a ON a.ws=e.ws AND a.code=e.app_code WHERE e.ws=? ORDER BY e.id DESC LIMIT 12', [ws.id]);
  return l.map(({ type, country, ...e }) => {
    const mine = e.app_code && codes.has(e.app_code);
    if (mine || type === 'Official') return { ...e, open: Boolean(mine), country };
    if (type === 'Personal') return { ...e, app_code: null, open: false, country, text: 'Worked on a private trip' };
    return { ...e, open: false };
  });
}
/** Devices that are in the shared demo right now. */
export async function online(ws) {
  return q('SELECT u.name, u.role, s.device, COUNT(*) AS n FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.ws=? AND s.seen_at>? GROUP BY u.id, u.name, u.role, s.device ORDER BY u.id', [ws.id, Date.now() - 45e3]);
}
/** Tells every open device that something changed. */
export const changed = wsId => q('UPDATE workspaces SET rev=rev+1 WHERE id=?', [wsId]);

export async function profile(me, ws, userId) {
  const id = Number(userId) || me.id;
  if (id !== me.id && !['coordinator', 'admin'].includes(me.role)) deny();
  if (me.role === 'agent') return { id: me.id, name: me.name, email: me.email };
  const u = await one('SELECT u.*, m.name AS manager, m.email AS manager_email, m.title AS manager_title FROM users u LEFT JOIN users m ON m.id=u.manager_id WHERE u.ws=? AND u.id=?', [ws.id, id]);
  if (!u) throw new HttpError(404, 'No such person.');
  const c = await one("SELECT name, email, emp_no FROM users WHERE ws=? AND role='coordinator' LIMIT 1", [ws.id]);
  return { id: u.id, name: u.name, email: u.email, title: u.title, emp_no: u.emp_no, dept: u.dept, bu: u.bu, cost_centre: u.cost_centre, cost_code: u.cost_code, notify_sms: Boolean(u.notify_sms), notify_wa: Boolean(u.notify_wa), manager: u.manager, manager_email: u.manager_email, manager_title: u.manager_title, company: u.company, coordinator: c, ...open(u.identity_enc) };
}

export async function createApp(me, ws, body) {
  const agent = me.role === 'agent';
  if (agent) body = { ...body, type: 'Personal', for_user: '' };
  const owner = Number(body.for_user) || me.id, staff = ['coordinator', 'admin'].includes(me.role);
  if (owner !== me.id && !staff) deny('You can only apply for yourself.');
  if (owner === me.id && me.role === 'admin') bad('Choose the person this application is for.', { for_user: 'Choose a person.' });
  const u = await one('SELECT * FROM users WHERE ws=? AND id=? AND active=1', [ws.id, owner]);
  if (!u) bad('Choose the person this application is for.', { for_user: 'Choose a person.' });
  if (owner !== me.id && me.role === 'coordinator' && body.type !== 'Official') deny('Travel coordinators can apply for others on official trips only.');
  let members = null;
  if (body.type === 'Official' && Array.isArray(body.travellers) && body.travellers[0]) {
    // Every traveller on an official trip is a named employee, so names come from the company record.
    if (body.travellers.length > 1 && !staff) deny('The travel coordinator or the visa team applies for a group.');
    const ids = body.travellers.map((t, i) => (i ? Number(t?.user) || 0 : owner));
    if (new Set(ids).size !== ids.length) bad('Some fields need attention.', { travellers: 'Choose a different person for each traveller.' });
    const l = await q("SELECT id, name FROM users WHERE ws=? AND active=1 AND role NOT IN ('admin','agent') AND id IN (?)", [ws.id, ids]);
    if (l.length !== ids.length) bad('Some fields need attention.', { travellers: 'Choose an employee for every traveller.' });
    body = { ...body, travellers: body.travellers.map((t, i) => ({ ...t, user: ids[i], name: l.find(x => x.id === ids[i]).name, kind: 'Adult' })) };
    members = ids;
  }
  const { errors, value: v } = R.validateApplication(body, R.iso(nowOf(ws)));
  if (errors) bad('Some fields need attention.', errors);
  const official = v.type === 'Official', live = config.hasPay() && ws.kind === 'company';
  const needs = official && u.role === 'employee' && me.role !== 'coordinator';
  const code = await tx(async c => {
    const w = await one('SELECT next_no FROM workspaces WHERE id=? FOR UPDATE', [ws.id], c);
    await q('UPDATE workspaces SET next_no=next_no+1 WHERE id=?', [ws.id], c);
    const code = `VV-${w.next_no}`, now = nowOf(ws), online = !official && v.pay_mode === 'Online';
    const r = await q(`INSERT INTO applications (ws, code, owner_id, created_by, type, country, visa_type, entry, state, from_date, to_date, purpose, travellers_enc, traveller_count, approval, approver_role, pay_mode, pay_ref, paid_at, consent_at, created_at, answers, addons, members) VALUES (?)`,
      [[ws.id, code, owner, me.id, v.type, v.country, v.visa_type, v.entry, v.state, v.from_date, v.to_date, v.purpose, seal({ travellers: v.travellers, contact: v.contact }), v.travellers.length,
        needs ? 'Pending' : 'Not required', needs ? (u.manager_id ? 'manager' : 'coordinator') : null, official ? null : v.pay_mode, official ? null : online ? (live ? null : `SIM-${now.toString(36).toUpperCase()}`) : v.pay_ref, online && !live ? now : null, now, now,
        JSON.stringify(v.answers), JSON.stringify(v.addons), members && JSON.stringify(members)]], c);
    const again = await reuse(me, ws, owner, r.insertId, v, now, c);
    if (official && !ws.shared) for (const t of v.travellers) { // the sample people in the shared demo keep their sample details
      const old = open((await one('SELECT identity_enc FROM users WHERE id=?', [t.user], c)).identity_enc) || {};
      const { passport, issue, expiry, pan, dob } = t;
      await q('UPDATE users SET identity_enc=? WHERE id=?', [seal({ ...old, passport, issue, expiry, pan, dob, ...(t.user === owner ? { mobile: v.contact.mobile } : {}) }), t.user], c);
    }
    await event(ws, code, me.name, `Applied for a ${v.visa_type} visa to ${R.COUNTRIES[v.country].name}${agent ? ` for ${v.travellers[0].name}` : owner === me.id ? '' : ` for ${u.name}`}${v.travellers.length > 1 ? ` and ${v.travellers.length - 1} more` : ''}. Consent to process passport data recorded, notice version ${NOTICE_VERSION}.`, 0, c);
    if (again) await event(ws, code, 'Document checker', `Used ${again} document${again > 1 ? 's' : ''} again from an earlier trip`, 1, c);
    const m = u.manager_id && await one('SELECT name, email FROM users WHERE id=?', [u.manager_id], c);
    await email(ws, code, u.email, needs && m ? m.email : null, `${code}: application received`, `Hello ${u.name},\n\nYour ${R.COUNTRIES[v.country].name} visa application is ${code}. Quote this number whenever you write to us.\n\n${needs ? 'We have asked for approval. Your checklist opens as soon as the trip is approved.' : 'Your document checklist is open now.'}`, c);
    if (needs) {
      const to = m || await one("SELECT name, email FROM users WHERE ws=? AND role='coordinator' LIMIT 1", [ws.id], c);
      if (to) await email(ws, code, to.email, null, `${code}: please approve ${u.name}'s trip`, `Hello ${to.name},\n\n${u.name} asks to travel to ${R.COUNTRIES[v.country].name} from ${v.from_date} to ${v.to_date}. Reason: ${v.purpose || 'not given'}.\n\n{{decide}}\n\nIf there is no answer in 24 hours the request goes to the travel coordinator.`, c);
    }
    return code;
  });
  return getApp(me, ws, code);
}
export const NOTICE_VERSION = '2026-12';

/** Nobody hands over the same paper twice: a verified file that is still fresh moves to the new trip and is compared again. */
async function reuse(me, ws, owner, appId, v, now, c) {
  const past = (await q(`${JOIN} WHERE a.ws=? AND (a.owner_id=? OR a.type='Official') AND a.id<>? ORDER BY a.id DESC LIMIT 60`, [ws.id, owner, appId], c)).map(whole), app = { ...v, traveller_count: v.travellers.length };
  let n = 0;
  for (const d of R.documentsFor(app)) {
    const keep = R.keepFor(d.base, v.country), t = d.traveller === null ? null : v.travellers[d.traveller];
    if (!keep || !t) continue;
    for (const p of past) {
      // Matched by person, never by a typed passport number alone. Papers from private trips move only when their owner applies.
      const i = p.travellers.findIndex(x => x.passport === t.passport && (p.type === 'Official' ? (t.user ? x.user === t.user : x.user === owner && owner === me.id) : p.owner_id === owner && owner === me.id)); if (i < 0) continue;
      const o = await one('SELECT * FROM documents WHERE app_id=? AND doc_key=? AND supplied=1 AND verified=1 AND updated_at>?', [p.id, i ? `${d.base}.${i}` : d.base, now - keep * R.DAY], c);
      if (!o || (d.base === 'photo' && !samePhoto(p.country, v.country))) continue;
      const f = open(o.fields_enc), findings = f ? R.compare(d.key, f, app) : [];
      if (findings.length) continue; // a paper that no longer fits this trip is asked for again
      let file = null;
      if (o.file_id) { file = randomUUID(); await q('INSERT INTO files (id, app_id, doc_key, media, size, data, at, dev) SELECT ?, ?, ?, media, size, data, ?, dev FROM files WHERE id=?', [file, appId, d.key, now, o.file_id], c); }
      await q('INSERT INTO documents (app_id, doc_key, supplied, source, fields_enc, findings, checked_by, updated_at, file_id) VALUES (?,?,1,?,?,?,?,?,?)', [appId, d.key, `From ${p.code}`, o.fields_enc, '[]', o.checked_by, o.updated_at, file], c);
      n++; break;
    }
  }
  return n;
}
const samePhoto = (a, b) => String(R.COUNTRIES[a].photo || [35, 45]) === String(R.COUNTRIES[b].photo || [35, 45]);

export async function decide(me, ws, code, ok, note) {
  await escalate(ws); // an overdue request belongs to the coordinator even if the timer has not run yet
  const a = await getApp(me, ws, code);
  if (a.approval !== 'Pending') bad('This request is already decided.');
  const mine = a.owner_id !== me.id && ((me.role === 'manager' && a.approver_role === 'manager') || (me.role === 'coordinator' && a.approver_role === 'coordinator'));
  if (!mine) deny(a.approver_role === 'coordinator' ? 'This request has moved to the travel coordinator.' : 'This request is with the reporting manager.');
  note = String(note || '').trim().slice(0, 400);
  if (!ok && note.length < 3) bad('Give the applicant a reason.', { note: 'Give the applicant a reason.' });
  const r = await q("UPDATE applications SET approval=?, decided_by=?, decision_note=? WHERE id=? AND approval='Pending' AND approver_role=?", [ok ? 'Approved' : 'Rejected', me.name, note || null, a.id, me.role]);
  if (!r.affectedRows) bad('Someone else has just decided this request.');
  await event(ws, code, me.name, ok ? 'Approved the trip' : `Rejected the trip: ${note}`);
  await email(ws, code, a.owner_email, await teamEmail(ws), `${code}: trip ${ok ? 'approved' : 'rejected'}`, ok ? `Hello ${a.owner},\n\nYour trip is approved. Your document checklist is now open.` : `Hello ${a.owner},\n\nYour trip was not approved. Reason: ${note}`);
  await ping(ws, a, ok ? `trip ${code} is approved. Your document checklist is open.` : `trip ${code} was not approved. See your email.`);
}

/** A signed link in the approver's own email. It works without signing in, for this one request, until it is decided. */
const linkFor = async m => {
  const u = await one('SELECT id FROM users WHERE ws=? AND email=?', [m.ws, m.to_addr]);
  if (!u) return '';
  const t = `${m.ws}.${m.app_code}.${u.id}`;
  return `${config.siteUrl}/#decide-${t}.${sign(`decide|${t}`)}`;
};
export const decideLink = async (m, own) => (m.body.includes('{{decide}}') ? m.body.replace('{{decide}}', own ? `Approve or reject here, without signing in:\n${await linkFor(m)}` : 'The approver has a private link to answer from this email.') : m.body);
export async function openLink(token) {
  const [w, code, uid, sig] = String(token || '').split('.');
  if (!sig || !same(sig, sign(`decide|${w}.${code}.${uid}`))) throw new HttpError(404, 'This link is not valid.');
  const ws = await loadWs(w), u = ws && await one('SELECT id, role, name, email FROM users WHERE ws=? AND id=? AND active=1', [w, uid]);
  if (!u) throw new HttpError(404, 'This link is no longer valid.');
  await escalate(ws);
  const a = await getApp(u, ws, code);
  return { me: u, ws, a };
}

/** Moves unanswered requests to the travel coordinator after 24 hours. */
export async function escalate(ws) {
  const rows = await q(`${JOIN} WHERE a.ws=? AND a.approval='Pending' AND a.approver_role='manager' AND a.created_at<=?`, [ws.id, nowOf(ws) - R.DAY]);
  for (const a of rows) {
    const r = await q("UPDATE applications SET approver_role='coordinator' WHERE id=? AND approval='Pending' AND approver_role='manager'", [a.id]);
    if (!r.affectedRows) continue;
    const c = await one("SELECT name, email FROM users WHERE ws=? AND role='coordinator' AND active=1 LIMIT 1", [ws.id]);
    if (!c) continue;
    await changed(ws.id);
    await event(ws, a.code, 'Escalation timer', `No answer from ${a.manager} in 24 hours. Sent to ${c.name}.`, 1);
    await email(ws, a.code, c.email, null, `${a.code}: approval needed`, `Hello ${c.name},\n\n${a.manager} has not answered ${a.owner}'s request in 24 hours. Please approve or reject it.\n\n{{decide}}`);
  }
}

/** Looks for people who stopped partway. After a day without progress they get one message that says exactly what is left. */
export async function nudge(ws) {
  if (j(ws.settings).nudge === 'off') return;
  const now = nowOf(ws), rows = await q(`${JOIN} WHERE a.ws=? AND a.approval IN ('Approved','Not required') AND a.checklist_at IS NULL AND a.cancelled_at IS NULL AND a.visa_status IN ('Pending','Data mismatch') AND a.created_at<=?`, [ws.id, now - R.DAY]);
  for (const r of rows) {
    const last = await one("SELECT MAX(at) AS at, MAX(IF(text LIKE '%reminder%', at, 0)) AS told FROM events WHERE ws=? AND app_code=?", [ws.id, r.code]);
    if (Number(last.at) > now - R.DAY || Number(last.told) > now - 3 * R.DAY) continue;
    const a = await getApp({ id: 0, role: 'admin', whole: true }, ws, r.code), fix = a.documents.filter(d => d.findings.length).map(d => R.label(d, a)), miss = a.readiness.missing;
    const left = [...fix.map(x => `Fix: ${x}`), ...miss.map(x => `Add: ${x}`)];
    await remind(ws, a, `Hello ${a.owner.split(' ')[0]},\n\nYour ${a.country_name} application has not moved for a day, so we checked what is left.\n\n${left.length ? left.map(x => `- ${x}`).join('\n') : '- Everything is there. Open the case and submit the checklist.'}\n\nFile by ${a.readiness.latest}. Open the case and choose "Do the rest for me", or tell the trip copilot "finish ${a.code}".`, 'Follow-up assistant', true);
    await ping(ws, a, left.length ? `${a.code} is waiting for ${left.length} thing${left.length > 1 ? 's' : ''}. Open the case and we help you finish.` : `${a.code} is complete. Submit the checklist to go on.`);
    await changed(ws.id);
  }
}

export const checklistOpen = a => ['Approved', 'Not required'].includes(a.approval);
const early = a => R.VISA_STATUSES.indexOf(a.visa_status) < 3;

function mustEditDocs(me, a, d) {
  if (!a.handles && !(d && a.mine >= 0 && d.traveller === a.mine)) deny('Only the applicant or the visa team can change documents.');
  if (a.cancelled_at) bad('This trip is cancelled.');
  if (!checklistOpen(a)) bad('The checklist opens once the trip is approved.');
  if (!early(a)) bad('This case is already prepared, so its documents are locked.');
}
const docOf = (a, key) => a.documents.find(d => d.key === key) || bad('No such document on this checklist.');

export async function assertDoc(me, ws, code, key) {
  const a = await getApp(me, ws, code), d = docOf(a, key);
  mustEditDocs(me, a, d);
  return { a, d };
}
const putDoc = (id, key, v) => q(`INSERT INTO documents (app_id, doc_key, supplied, verified, source, fields_enc, findings, checked_by, updated_at, file_id) VALUES (?,?,?,0,?,?,?,?,?,?)
  ON DUPLICATE KEY UPDATE supplied=VALUES(supplied), verified=0, source=VALUES(source), fields_enc=VALUES(fields_enc), findings=VALUES(findings), checked_by=VALUES(checked_by), updated_at=VALUES(updated_at), file_id=VALUES(file_id)`,
[id, key, v.supplied, v.source, v.fields, JSON.stringify(v.findings || []), v.checked || null, v.at, v.file || null]);
export async function tickDoc(me, ws, code, key, on) {
  const { a, d } = await assertDoc(me, ws, code, key);
  await q('DELETE FROM files WHERE app_id=? AND doc_key=?', [a.id, key]);
  await putDoc(a.id, key, { supplied: on ? 1 : 0, source: on ? 'Paper copy' : null, fields: null, at: nowOf(ws) });
  await event(ws, code, me.name, `${on ? 'Added' : 'Removed'}: ${R.label(d, a)}`);
  await recalc(me, ws, code);
}
/** Keeps the file itself, encrypted, so the visa team can open it. Samples are not kept: they can be drawn again. */
export async function keepFile(me, ws, a, key, buf, media) {
  const used = (await one('SELECT COALESCE(SUM(f.size),0) AS n FROM files f JOIN applications a ON a.id=f.app_id WHERE a.ws=?', [ws.id])).n;
  if (Number(used) + buf.length > config.maxFiles) bad('This workspace has no room for more files. Remove one first, or hand this document over on paper.');
  await q('DELETE FROM files WHERE app_id=? AND doc_key=?', [a.id, key]);
  const id = randomUUID();
  await q('INSERT INTO files (id, app_id, doc_key, media, size, data, at, dev) VALUES (?,?,?,?,?,?,?,?)', [id, a.id, key, media, buf.length, sealBytes(buf), ws.shared ? Date.now() : nowOf(ws), ws.shared ? me.dev : null]);
  return id;
}
export async function openFile(me, ws, code, key) {
  const a = await getApp(me, ws, code), d = docOf(a, key);
  if (!a.handles && d.traveller !== a.mine) deny('Only the applicant and the visa team can open files.');
  const f = await one('SELECT media, data, dev FROM files WHERE app_id=? AND doc_key=?', [a.id, key]);
  if (!f || (f.dev && f.dev !== me.dev)) throw new HttpError(404, 'No file is kept for this document.');
  if (a.owner_id !== me.id) await event(ws, code, me.name, `Opened the file: ${R.label(d, a)}`);
  return { media: f.media, data: openBytes(f.data) };
}
export async function saveDoc(me, ws, code, key, { source, fields, checkedBy, file }) {
  const { a, d } = await assertDoc(me, ws, code, key);
  const findings = fields ? R.compare(key, fields, a) : [], name = R.label(d, a);
  await putDoc(a.id, key, { supplied: 1, source, fields: fields ? seal(fields) : null, findings, checked: checkedBy, at: nowOf(ws), file });
  await event(ws, code, me.name, `Added: ${name} (${source.toLowerCase()})`);
  if (checkedBy) await event(ws, code, 'Document checker', findings.length ? `${name}: ${findings.map(f => f.message).join(' ')}` : `${name}: matches the application`, 1);
  await recalc(me, ws, code);
  return findings;
}
async function recalc(me, ws, code) {
  // A member of a group sees only their own papers, so the status is worked out from the whole file.
  const a = await getApp({ id: 0, role: 'admin', whole: true }, ws, code), open = a.readiness.findings;
  const to = open && ['Pending', 'Documents in order'].includes(a.visa_status) ? 'Data mismatch' : !open && a.visa_status === 'Data mismatch' ? 'Pending'
    : a.visa_status === 'Documents in order' && a.documents.some(d => d.required && !d.verified) ? 'Pending' : null;
  const reopen = a.checklist_at && a.readiness.missing.length;
  if (reopen) await q('UPDATE applications SET checklist_at=NULL WHERE id=?', [a.id]);
  if (!to) return;
  await q('UPDATE applications SET visa_status=? WHERE id=?', [to, a.id]);
  await event(ws, code, 'Document checker', `Status set to ${to}`, 1);
}
export async function verifyDoc(me, ws, code, key, on, note) {
  if (me.role !== 'admin') deny('Only the visa team verifies documents.');
  const a = await getApp(me, ws, code), d = docOf(a, key);
  if (!checklistOpen(a)) bad('The trip is not approved yet.');
  if (!early(a)) bad('This case is already prepared, so its documents are locked.');
  if (on && !d.supplied) bad('The applicant has not supplied this document.');
  note = String(note || '').trim().slice(0, 300);
  if (on && d.findings.length && note.length < 5) bad('This document has open mismatches. Replace it, or give a reason to accept it.', { note: 'Give a reason to accept it.' });
  if (d.by === 'us') await q('INSERT IGNORE INTO documents (app_id, doc_key, supplied, source, findings, updated_at) VALUES (?,?,1,?,?,?)', [a.id, key, d.source, '[]', nowOf(ws)]);
  await q('UPDATE documents SET supplied=1, verified=?, findings=IF(?, \'[]\', findings) WHERE app_id=? AND doc_key=?', [on ? 1 : 0, on ? 1 : 0, a.id, key]);
  await event(ws, code, me.name, `${on ? 'Verified' : 'Unverified'}: ${R.label(d, a)}${on && d.findings.length ? `. Mismatch accepted: ${note}` : ''}`);
  await recalc(me, ws, code);
}
export async function submitChecklist(me, ws, code) {
  const a = await getApp(me, ws, code);
  mustEditDocs(me, a);
  if (a.checklist_at) bad('The checklist is already submitted.');
  if (a.readiness.missing.length) bad(`Still missing: ${a.readiness.missing.join(', ')}.`);
  if (a.readiness.findings) bad('Fix the open mismatches first.');
  await q('UPDATE applications SET checklist_at=? WHERE id=?', [nowOf(ws), a.id]);
  await event(ws, code, me.name, 'Submitted the document checklist');
  const to = a.type === 'Official' && a.manager_email ? a.manager_email : a.owner_email;
  await email(ws, code, to, a.owner_email, `${code}: invoice`, `Invoice INV-${code.slice(3)} for ${a.owner}'s ${a.country_name} visa.\n\nTotal INR ${a.fees.total.toLocaleString('en-IN')} including GST of INR ${a.fees.gst}.\n${R.inWords(a.fees.total)}.`);
  const got = a.documents.filter(d => d.supplied && d.required);
  await email(ws, code, a.owner_email, await teamEmail(ws), `${code}: we have received your documents`, `Hello ${a.owner},\n\nWe have received ${got.length} documents for your ${a.country_name} visa:\n${got.map(d => `- ${R.label(d, a)}${d.source === 'Paper copy' ? ', on paper: please hand it over' : ''}`).join('\n')}\n\nThe visa team checks each one next. You do not need to do anything until we write to you.`);
  await ping(ws, a, `we have received ${got.length} documents for ${code}. The visa team is checking them.`);
}
export async function confirmPayment(me, ws, code) {
  if (me.role !== 'admin') deny();
  const a = await getApp(me, ws, code);
  if (a.type !== 'Personal' || a.paid_at) bad('There is no payment waiting on this case.');
  await q('UPDATE applications SET paid_at=? WHERE id=?', [nowOf(ws), a.id]);
  await event(ws, code, me.name, `Confirmed offline payment, reference ${a.pay_ref}`);
}
export async function setStatus(me, ws, code, to, agent, refusal) {
  if (me.role !== 'admin') deny('Only the visa team changes the case status.');
  const a = await getApp(me, ws, code);
  const why = R.statusBlock(a, a.documents, to);
  if (why) bad(why);
  if (to === 'Visa rejected' && !Object.hasOwn(R.REFUSALS, refusal)) bad('Choose the reason in the refusal letter.', { refusal: 'Choose a reason.' });
  const outcome = to === 'Visa approved' ? 'Approved' : to === 'Visa rejected' ? 'Rejected' : a.outcome;
  const r = await q('UPDATE applications SET visa_status=?, outcome=?, refusal=?, closed_at=? WHERE id=? AND visa_status=?', [to, outcome, to === 'Visa rejected' ? refusal : a.refusal, to === 'Passport delivered' ? nowOf(ws) : null, a.id, a.visa_status]);
  if (!r.affectedRows) bad('Someone else has just changed this case. Reload and try again.');
  await event(ws, code, me.name, `Status set to ${to}${agent ? ', as the case agent suggested' : ''}`);
  await email(ws, code, a.owner_email, null, `${code}: ${to}`, `Hello ${a.owner},\n\nYour ${a.country_name} case has a new status: ${to}.${to === 'Visa rejected' ? ` ${R.REFUSALS[refusal][0]}. Open the case to see what you can do next.` : ''}`);
  await ping(ws, a, `${code} is now "${to}".`);
}
export async function holdSlot(me, ws, code, id, by) {
  if (!by && me.role !== 'admin') deny();
  const a = await getApp(me, ws, code);
  if (a.cancelled_at || !checklistOpen(a) || !early(a)) bad('This case cannot take an appointment now.');
  const s = R.slots(a, R.iso(nowOf(ws))).find(x => x.id === id);
  if (!s) bad('That appointment is no longer open.');
  await q('UPDATE applications SET slot=? WHERE id=?', [JSON.stringify({ date: s.date, time: s.time }), a.id]);
  await event(ws, code, by || me.name, `Held the ${s.date} ${s.time} appointment (simulated calendar)`, by ? 1 : 0);
  await ping(ws, a, `your appointment for ${code} is on ${s.date} at ${s.time}.`);
}
export async function remind(ws, a, text, by, agent) {
  await email(ws, a.code, a.owner_email, null, `${a.code}: a reminder about your visa file`, text);
  await event(ws, a.code, by, 'Sent the applicant a reminder', agent ? 1 : 0);
}
export async function deleteApp(me, ws, code) {
  if (me.role !== 'coordinator') deny('Only the travel coordinator can delete applications.');
  const a = await getApp(me, ws, code);
  if (a.approval === 'Approved') bad('Approved applications cannot be deleted. Cancel the trip instead.');
  await q('DELETE FROM applications WHERE id=?', [a.id]);
  await q('DELETE FROM proposals WHERE ws=? AND app_code=?', [ws.id, code]);
  await event(ws, null, me.name, `Deleted ${code} (${a.owner}, ${a.country_name})`);
}

// Courier. Simulated: tracking numbers start with SIM until a courier account is connected.
const PICKUP = ['Booked', 'Collected from you', 'Received by the visa team'], DELIVERY = ['Sent', 'Out for delivery', 'Delivered'];
export async function bookPickup(me, ws, code, b) {
  const a = await getApp(me, ws, code);
  if (!a.handles) deny();
  if (a.cancelled_at || !checklistOpen(a) || !early(a)) bad('A pickup can be booked while documents are being collected.');
  if (a.courier.pickup && a.courier.pickup.status !== 'Booked') bad('The documents are already on their way.');
  const today = R.iso(nowOf(ws)), date = String(b.date || ''), window = ['9 to 12', '12 to 3', '3 to 6'].includes(b.window) ? b.window : null, address = String(b.address || '').trim().slice(0, 300), e = {};
  if (!R.isDate(date) || date <= today || date > R.addDays(today, 21) || new Date(`${date}T00:00:00Z`).getUTCDay() === 0) e.date = 'Choose a day in the next 3 weeks, not a Sunday.';
  if (!window) e.window = 'Choose a time.';
  if (address.length < 8) e.address = 'Enter the address to collect from.';
  if (Object.keys(e).length) bad(Object.values(e)[0], e);
  const pickup = { status: 'Booked', date, window, address: seal(address), ref: `SIM-P${a.id}${nowOf(ws).toString(36).slice(-4).toUpperCase()}`, log: [['Booked', nowOf(ws)]] };
  await q('UPDATE applications SET courier=? WHERE id=?', [JSON.stringify({ ...a.courier, pickup }), a.id]);
  await event(ws, code, me.name, `Booked a document pickup for ${date}, ${window} (simulated courier)`);
  await ping(ws, a, `a courier collects the documents for ${code} on ${date}, ${window}.`);
}
export async function moveCourier(me, ws, code, leg) {
  if (me.role !== 'admin') deny();
  const a = await getApp(me, ws, code), c = { ...a.courier }, now = nowOf(ws);
  if (a.cancelled_at) bad('This trip is cancelled.');
  if (leg === 'pickup') {
    const i = PICKUP.indexOf(c.pickup?.status);
    if (i < 0 || i > 1) bad('There is no pickup to update.');
    c.pickup = { ...c.pickup, status: PICKUP[i + 1], log: [...c.pickup.log, [PICKUP[i + 1], now]] };
    if (i === 1) await email(ws, code, a.owner_email, await teamEmail(ws), `${code}: your documents have arrived`, `Hello ${a.owner},\n\nThe visa team has received your papers for ${a.country_name}. We check them against your application and write to you if anything is missing.`);
  } else {
    if (!['Visa approved', 'Visa rejected'].includes(a.visa_status)) bad('The passport can be sent back once the consulate has decided.');
    const i = DELIVERY.indexOf(c.delivery?.status);
    if (i > 1) bad('The passport is already delivered.');
    c.delivery = { ref: `SIM-D${a.id}`, ...c.delivery, status: DELIVERY[i + 1], log: [...(c.delivery?.log || []), [DELIVERY[i + 1], now]] };
  }
  await q('UPDATE applications SET courier=? WHERE id=?', [JSON.stringify(c), a.id]);
  const s = c[leg === 'pickup' ? 'pickup' : 'delivery'].status;
  await event(ws, code, me.name, `Courier: ${leg === 'pickup' ? 'documents' : 'passport'} ${s.toLowerCase()} (simulated)`);
  await ping(ws, a, `${leg === 'pickup' ? 'documents' : 'passport'} for ${code}: ${s.toLowerCase()}.`);
  if (s === 'Delivered') await setStatus(me, ws, code, 'Passport delivered');
}

/** Cancelling is always allowed until the consulate has the file. A refund waits for a person. */
export async function cancelApp(me, ws, code, reason) {
  const a = await getApp(me, ws, code);
  if (!a.handles) deny('Only the applicant or the visa team can cancel a trip.');
  if (a.cancelled_at) bad('This trip is already cancelled.');
  if (R.VISA_STATUSES.indexOf(a.visa_status) >= 5) bad('This case is finished, so there is nothing to cancel.');
  reason = String(reason || '').trim().slice(0, 300);
  if (reason.length < 3) bad('Give a short reason.', { reason: 'Give a short reason.' });
  const r = a.refundable, refund = a.type === 'Personal' && r.amount ? { amount: r.amount, state: 'waiting', at: nowOf(ws) } : null;
  await q("UPDATE applications SET cancelled_at=?, closed_at=?, refund=?, approval=IF(approval='Pending','Not required',approval) WHERE id=? AND cancelled_at IS NULL", [nowOf(ws), nowOf(ws), refund && JSON.stringify(refund), a.id]);
  await q("DELETE FROM proposals WHERE ws=? AND app_code=? AND state='waiting'", [ws.id, code]);
  await event(ws, code, me.name, `Cancelled the trip: ${reason}`);
  await email(ws, code, a.owner_email, a.type === 'Official' ? a.manager_email : null, `${code}: trip cancelled`, `Hello ${a.owner},\n\nYour ${a.country_name} trip is cancelled. ${refund ? `The visa team checks a refund of INR ${refund.amount.toLocaleString('en-IN')} next. ${r.why}` : a.type === 'Official' ? 'Your company pays by invoice, so there is no refund to you.' : r.why}`);
}
export async function decideRefund(me, ws, code, ok, ref) {
  if (me.role !== 'admin') deny();
  const a = await getApp(me, ws, code);
  if (a.refund?.state !== 'waiting') bad('No refund is waiting on this case.');
  ref = String(ref || '').trim().slice(0, 200);
  if (ref.length < 3) bad(ok ? 'Enter the bank reference.' : 'Give a reason.', { ref: ok ? 'Enter the bank reference.' : 'Give a reason.' });
  await q('UPDATE applications SET refund=? WHERE id=?', [JSON.stringify({ ...a.refund, state: ok ? 'paid' : 'declined', ref, by: me.name, done_at: nowOf(ws) }), a.id]);
  await event(ws, code, me.name, ok ? `Recorded the refund of INR ${a.refund.amount}, reference ${ref}` : `Declined the refund: ${ref}`);
  await email(ws, code, a.owner_email, null, `${code}: refund ${ok ? 'sent' : 'declined'}`, `Hello ${a.owner},\n\n${ok ? `We have sent INR ${a.refund.amount.toLocaleString('en-IN')} back to you. Reference: ${ref}. Banks usually take 5 to 7 working days.` : `We could not make this refund. Reason: ${ref}. You can raise a complaint from Privacy and complaints.`}`);
}
/** Marks a payment that the provider has confirmed with its signature. */
export async function paidOnline(link, payment) {
  const r = await one(`${JOIN} WHERE a.pay_link=?`, [link]);
  if (!r) throw new HttpError(404, 'No such payment.');
  const ws = await loadWs(r.ws), done = await q('UPDATE applications SET paid_at=?, pay_ref=? WHERE id=? AND paid_at IS NULL', [nowOf(ws), String(payment).slice(0, 60), r.id]);
  if (done.affectedRows) await event(ws, r.code, 'Payments', `Online payment received, reference ${payment}`);
  return r.code;
}

const KIND = { remind: 'remind', slot: 'slot', status: 'status' };
/** An agent asks to act. Depending on the setting it waits for a person or runs at once. */
export async function propose(me, ws, a, kind, title, detail, payload) {
  if (!KIND[kind]) throw new Error('Unknown action');
  const same = await one("SELECT id FROM proposals WHERE ws=? AND app_code=? AND kind=? AND state='waiting'", [ws.id, a.code, kind]);
  if (same) return 'Already waiting for a person to decide.';
  const auto = kind !== 'status' && j(ws.settings)[kind] === 'auto';
  const r = await q('INSERT INTO proposals (ws, app_code, kind, title, detail, payload, state, decided_by, at) VALUES (?,?,?,?,?,?,?,?,?)', [ws.id, a.code, kind, title.slice(0, 200), detail.slice(0, 900), JSON.stringify(payload), auto ? 'done' : 'waiting', auto ? 'Automatic' : null, nowOf(ws)]);
  if (!auto) { await event(ws, a.code, 'Case assistant', `Suggested: ${title}`, 1); return 'Waiting for a person to approve.'; }
  try {
    if (kind === 'slot') await holdSlot(me, ws, a.code, payload.id, 'Case assistant');
    else await remind(ws, a, payload.text, 'Case assistant', true);
  } catch (e) { await q('DELETE FROM proposals WHERE id=?', [r.insertId]); throw e; }
  return 'Done. This action is set to run automatically.';
}
export async function decideProposal(me, ws, id, accept) {
  const p = await one('SELECT * FROM proposals WHERE ws=? AND id=?', [ws.id, Number(id) || 0]);
  if (!p) throw new HttpError(404, 'No such suggestion.');
  if (me.role !== 'admin') deny('Only the visa team decides agent suggestions.');
  if (p.state !== 'waiting') bad('This suggestion is already decided.');
  if (accept) {
    const a = await getApp(me, ws, p.app_code), x = j(p.payload);
    if (p.kind === 'status') await setStatus(me, ws, p.app_code, x.status, true);
    else if (p.kind === 'slot') await holdSlot(me, ws, p.app_code, x.id);
    else await remind(ws, a, x.text, me.name);
  } else await event(ws, p.app_code, me.name, `Declined the agent's suggestion: ${p.title}`);
  await q('UPDATE proposals SET state=?, decided_by=? WHERE id=?', [accept ? 'done' : 'declined', me.name, p.id]);
}
export async function saveSettings(me, ws, s) {
  if (me.role !== 'admin') deny();
  const pick = v => (v === 'auto' ? 'auto' : 'ask');
  const next = { remind: pick(s.remind), slot: pick(s.slot), status: 'ask', nudge: s.nudge === 'off' ? 'off' : 'auto' };
  await q('UPDATE workspaces SET settings=? WHERE id=?', [JSON.stringify(next), ws.id]);
  await event(ws, null, me.name, `Agent settings: reminders ${next.remind}, appointments ${next.slot}`);
}
