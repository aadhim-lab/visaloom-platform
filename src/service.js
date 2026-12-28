import { j, one, q, tx } from './db.js';
import { open, seal } from './crypto.js';
import * as R from './rules.js';

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const deny = m => { throw new HttpError(403, m || 'Your role cannot do that.'); };
const bad = (m, x) => { throw new HttpError(422, m, x); };

export const nowOf = ws => Date.now() + Number(ws.clock_offset);
export const loadWs = id => one('SELECT * FROM workspaces WHERE id=?', [id]);

const event = (ws, code, actor, text, agent = 0, c) => q('INSERT INTO events (ws, app_code, actor, is_agent, text, at) VALUES (?,?,?,?,?,?)', [ws.id, code, actor, agent, text.slice(0, 600), nowOf(ws)], c);
const email = (ws, code, to, cc, subject, body, c) => q('INSERT INTO emails (ws, app_code, to_addr, cc_addr, subject, body, at) VALUES (?,?,?,?,?,?,?)', [ws.id, code, to, cc, subject, body, nowOf(ws)], c);

const JOIN = `SELECT a.*, u.name AS owner, u.email AS owner_email, u.company, u.dept, u.bu, u.cost_centre, u.title, u.emp_no, u.manager_id, m.name AS manager, m.email AS manager_email
  FROM applications a JOIN users u ON u.id=a.owner_id LEFT JOIN users m ON m.id=u.manager_id`;

/** Row-level access. Personal trips are private to the traveller and the visa team. */
export function canSee(me, a) {
  if (a.owner_id === me.id || me.role === 'admin') return true;
  if (a.type !== 'Official') return false;
  return me.role === 'coordinator' || (me.role === 'manager' && a.manager_id === me.id);
}
function shape(r) {
  const p = open(r.travellers_enc);
  const { travellers_enc, ws, ...a } = r;
  return { ...a, slot: j(r.slot), travellers: p.travellers, contact: p.contact };
}
async function docsOf(apps) {
  if (!apps.length) return {};
  const rows = await q('SELECT * FROM documents WHERE app_id IN (?)', [apps.map(a => a.id)]);
  const by = {};
  for (const r of rows) (by[r.app_id] ||= {})[r.doc_key] = r;
  return Object.fromEntries(apps.map(a => [a.id, R.documentsFor(a).map(d => {
    const r = by[a.id]?.[d.key] || {};
    return { ...d, supplied: Boolean(r.supplied), verified: Boolean(r.verified), source: r.source || null, findings: j(r.findings) || [], checked_by: r.checked_by || null, fields: open(r.fields_enc) };
  })]));
}
function decorate(ws, a, docs) {
  const today = R.iso(nowOf(ws));
  return { ...a, documents: docs, readiness: R.readiness(a, docs, today), fees: R.fees(a), words: R.inWords(R.fees(a).total), country_name: R.COUNTRIES[a.country].name, next: R.nextStatuses(a.visa_status).map(s => ({ status: s, blocked: R.statusBlock(a, docs, s) })) };
}
export async function listApps(me, ws) {
  const rows = (await q(`${JOIN} WHERE a.ws=? ORDER BY a.created_at DESC`, [ws.id])).filter(a => canSee(me, a)).map(shape);
  const d = await docsOf(rows);
  return rows.map(a => decorate(ws, a, d[a.id]));
}
export async function getApp(me, ws, code) {
  const r = await one(`${JOIN} WHERE a.ws=? AND a.code=?`, [ws.id, String(code)]);
  if (!r || !canSee(me, r)) throw new HttpError(404, 'No application with that number that you can open.');
  const a = shape(r);
  return decorate(ws, a, (await docsOf([a]))[a.id]);
}

export async function state(me, ws) {
  await escalate(ws);
  const apps = await listApps(me, ws);
  const codes = new Set(apps.map(a => a.code));
  const mine = r => !r.app_code || codes.has(r.app_code);
  const events = (await q('SELECT app_code, actor, is_agent, text, at FROM events WHERE ws=? ORDER BY at DESC, id DESC LIMIT 400', [ws.id])).filter(e => (e.app_code ? codes.has(e.app_code) : me.role === 'admin'));
  const emails = (await q('SELECT id, app_code, to_addr, cc_addr, subject, body, at FROM emails WHERE ws=? ORDER BY id DESC LIMIT 200', [ws.id])).filter(m => mine(m) && (me.role === 'admin' || m.to_addr === me.email || m.cc_addr === me.email));
  const proposals = ['admin', 'coordinator'].includes(me.role) ? (await q('SELECT * FROM proposals WHERE ws=? ORDER BY id DESC LIMIT 100', [ws.id])).filter(mine).map(p => ({ ...p, payload: j(p.payload) })) : [];
  const runs = me.role === 'admin' ? (await q('SELECT id, agent, app_code, mode, state, at FROM runs WHERE ws=? ORDER BY at DESC LIMIT 30', [ws.id])) : [];
  const people = ['admin', 'coordinator'].includes(me.role) ? await q("SELECT id, name, dept FROM users WHERE ws=? AND role<>'admin' ORDER BY name", [ws.id]) : [];
  return { now: nowOf(ws), today: R.iso(nowOf(ws)), clock_moved: Number(ws.clock_offset) > 0, settings: j(ws.settings), apps, events, emails, proposals, runs, people };
}

export async function profile(me, ws, userId) {
  const id = Number(userId) || me.id;
  if (id !== me.id && !['coordinator', 'admin'].includes(me.role)) deny();
  const u = await one('SELECT u.*, m.name AS manager, m.email AS manager_email, m.title AS manager_title FROM users u LEFT JOIN users m ON m.id=u.manager_id WHERE u.ws=? AND u.id=?', [ws.id, id]);
  if (!u) throw new HttpError(404, 'No such person.');
  const c = await one("SELECT name, email, emp_no FROM users WHERE ws=? AND role='coordinator' LIMIT 1", [ws.id]);
  return { id: u.id, name: u.name, email: u.email, title: u.title, emp_no: u.emp_no, dept: u.dept, bu: u.bu, cost_centre: u.cost_centre, manager: u.manager, manager_email: u.manager_email, manager_title: u.manager_title, company: u.company, coordinator: c, ...open(u.identity_enc) };
}

export async function createApp(me, ws, body) {
  const owner = Number(body.for_user) || me.id;
  if (owner !== me.id && !['coordinator', 'admin'].includes(me.role)) deny('You can only apply for yourself.');
  if (owner === me.id && me.role === 'admin') bad('Choose the person this application is for.', { for_user: 'Choose a person.' });
  const u = await one('SELECT * FROM users WHERE ws=? AND id=?', [ws.id, owner]);
  if (!u) bad('Choose the person this application is for.', { for_user: 'Choose a person.' });
  if (owner !== me.id && me.role === 'coordinator' && body.type !== 'Official') deny('Travel coordinators can apply for others on official trips only.');
  if (body.type === 'Official' && Array.isArray(body.travellers) && body.travellers[0]) body.travellers[0] = { ...body.travellers[0], name: u.name, kind: 'Adult' };
  const { errors, value: v } = R.validateApplication(body, R.iso(nowOf(ws)));
  if (errors) bad('Some fields need attention.', errors);
  const official = v.type === 'Official';
  const needs = official && u.role === 'employee' && me.role !== 'coordinator';
  const code = await tx(async c => {
    const w = await one('SELECT next_no FROM workspaces WHERE id=? FOR UPDATE', [ws.id], c);
    await q('UPDATE workspaces SET next_no=next_no+1 WHERE id=?', [ws.id], c);
    const code = `VL-${w.next_no}`, now = nowOf(ws);
    const r = await q(`INSERT INTO applications (ws, code, owner_id, created_by, type, country, visa_type, entry, state, from_date, to_date, purpose, travellers_enc, traveller_count, approval, approver_role, pay_mode, pay_ref, paid_at, consent_at, created_at) VALUES (?)`,
      [[ws.id, code, owner, me.id, v.type, v.country, v.visa_type, v.entry, v.state, v.from_date, v.to_date, v.purpose, seal({ travellers: v.travellers, contact: v.contact }), v.travellers.length,
        needs ? 'Pending' : 'Not required', needs ? (u.manager_id ? 'manager' : 'coordinator') : null, official ? null : v.pay_mode, official ? null : v.pay_mode === 'Online' ? `SIM-${now.toString(36).toUpperCase()}` : v.pay_ref, !official && v.pay_mode === 'Online' ? now : null, now, now]], c);
    await q('INSERT INTO documents (app_id, doc_key, findings) VALUES ?', [R.documentsFor({ ...v }).map(d => [r.insertId, d.key, '[]'])], c);
    const { passport, issue, expiry, pan } = v.travellers[0];
    if (official) await q('UPDATE users SET identity_enc=? WHERE id=?', [seal({ passport, issue, expiry, pan, mobile: v.contact.mobile }), owner], c);
    await event(ws, code, me.name, `Applied for a ${v.visa_type} visa to ${R.COUNTRIES[v.country].name}${owner === me.id ? '' : ` for ${u.name}`}. Consent to process passport data recorded.`, 0, c);
    const m = u.manager_id && await one('SELECT name, email FROM users WHERE id=?', [u.manager_id], c);
    await email(ws, code, u.email, needs && m ? m.email : null, `${code}: application received`, `Hello ${u.name},\n\nYour ${R.COUNTRIES[v.country].name} visa application is ${code}. Quote this number whenever you write to us.\n\n${needs ? 'We have asked for approval. Your checklist opens as soon as the trip is approved.' : 'Your document checklist is open now.'}`, c);
    if (needs) {
      const to = m || await one("SELECT name, email FROM users WHERE ws=? AND role='coordinator' LIMIT 1", [ws.id], c);
      await email(ws, code, to.email, u.email, `${code}: please approve ${u.name}'s trip`, `Hello ${to.name},\n\n${u.name} asks to travel to ${R.COUNTRIES[v.country].name} from ${v.from_date} to ${v.to_date}. Reason: ${v.purpose || 'not given'}.\n\nIf there is no answer in 24 hours the request goes to the travel coordinator.`, c);
    }
    return code;
  });
  return getApp(me, ws, code);
}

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
  await email(ws, code, a.owner_email, 'arjun.das@example.com', `${code}: trip ${ok ? 'approved' : 'rejected'}`, ok ? `Hello ${a.owner},\n\nYour trip is approved. Your document checklist is now open.` : `Hello ${a.owner},\n\nYour trip was not approved. Reason: ${note}`);
}

/** Moves unanswered requests to the travel coordinator after 24 hours. */
export async function escalate(ws) {
  const rows = await q(`${JOIN} WHERE a.ws=? AND a.approval='Pending' AND a.approver_role='manager' AND a.created_at<=?`, [ws.id, nowOf(ws) - R.DAY]);
  for (const a of rows) {
    const r = await q("UPDATE applications SET approver_role='coordinator' WHERE id=? AND approval='Pending' AND approver_role='manager'", [a.id]);
    if (!r.affectedRows) continue;
    const c = await one("SELECT name, email FROM users WHERE ws=? AND role='coordinator' LIMIT 1", [ws.id]);
    await event(ws, a.code, 'Escalation agent', `No answer from ${a.manager} in 24 hours. Sent to ${c.name}.`, 1);
    await email(ws, a.code, c.email, a.owner_email, `${a.code}: approval needed`, `Hello ${c.name},\n\n${a.manager} has not answered ${a.owner}'s request in 24 hours. Please approve or reject it.`);
  }
}

export const checklistOpen = a => ['Approved', 'Not required'].includes(a.approval);
const early = a => R.VISA_STATUSES.indexOf(a.visa_status) < 3;

function mustEditDocs(me, a) {
  if (a.owner_id !== me.id && me.role !== 'admin') deny('Only the applicant or the visa team can change documents.');
  if (!checklistOpen(a)) bad('The checklist opens once the trip is approved.');
  if (!early(a)) bad('This case is already prepared, so its documents are locked.');
}
const docOf = (a, key) => a.documents.find(d => d.key === key) || bad('No such document on this checklist.');

export async function assertDoc(me, ws, code, key) {
  const a = await getApp(me, ws, code);
  mustEditDocs(me, a);
  return { a, d: docOf(a, key) };
}
export async function tickDoc(me, ws, code, key, on) {
  const { a, d } = await assertDoc(me, ws, code, key);
  await q('UPDATE documents SET supplied=?, verified=0, source=?, fields_enc=NULL, findings=\'[]\', checked_by=NULL, updated_at=? WHERE app_id=? AND doc_key=?', [on ? 1 : 0, on ? 'Paper copy' : null, nowOf(ws), a.id, key]);
  await event(ws, code, me.name, `${on ? 'Added' : 'Removed'}: ${d.name}`);
  await recalc(me, ws, code);
}
export async function saveDoc(me, ws, code, key, { source, fields, checkedBy }) {
  const { a, d } = await assertDoc(me, ws, code, key);
  const findings = fields ? R.compare(key, fields, a, a.travellers[0]) : [];
  await q('UPDATE documents SET supplied=1, verified=0, source=?, fields_enc=?, findings=?, checked_by=?, updated_at=? WHERE app_id=? AND doc_key=?', [source, fields ? seal(fields) : null, JSON.stringify(findings), checkedBy || null, nowOf(ws), a.id, key]);
  await event(ws, code, me.name, `Added: ${d.name} (${source.toLowerCase()})`);
  if (checkedBy) await event(ws, code, 'Document checker', findings.length ? `${d.name}: ${findings.map(f => f.message).join(' ')}` : `${d.name}: matches the application`, 1);
  await recalc(me, ws, code);
  return findings;
}
async function recalc(me, ws, code) {
  const a = await getApp(me, ws, code), open = a.readiness.findings;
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
  await q('UPDATE documents SET verified=?, findings=IF(?, \'[]\', findings) WHERE app_id=? AND doc_key=?', [on ? 1 : 0, on ? 1 : 0, a.id, key]);
  await event(ws, code, me.name, `${on ? 'Verified' : 'Unverified'}: ${d.name}${on && d.findings.length ? `. Mismatch accepted: ${note}` : ''}`);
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
}
export async function confirmPayment(me, ws, code) {
  if (me.role !== 'admin') deny();
  const a = await getApp(me, ws, code);
  if (a.type !== 'Personal' || a.paid_at) bad('There is no payment waiting on this case.');
  await q('UPDATE applications SET paid_at=? WHERE id=?', [nowOf(ws), a.id]);
  await event(ws, code, me.name, `Confirmed offline payment, reference ${a.pay_ref}`);
}
export async function setStatus(me, ws, code, to, agent) {
  if (me.role !== 'admin') deny('Only the visa team changes the case status.');
  const a = await getApp(me, ws, code);
  const why = R.statusBlock(a, a.documents, to);
  if (why) bad(why);
  const outcome = to === 'Visa approved' ? 'Approved' : to === 'Visa rejected' ? 'Rejected' : a.outcome;
  const r = await q('UPDATE applications SET visa_status=?, outcome=? WHERE id=? AND visa_status=?', [to, outcome, a.id, a.visa_status]);
  if (!r.affectedRows) bad('Someone else has just changed this case. Reload and try again.');
  await event(ws, code, me.name, `Status set to ${to}${agent ? ', as the case agent suggested' : ''}`);
  await email(ws, code, a.owner_email, null, `${code}: ${to}`, `Hello ${a.owner},\n\nYour ${a.country_name} case has a new status: ${to}.`);
}
export async function holdSlot(me, ws, code, id, by) {
  if (!by && me.role !== 'admin') deny();
  const a = await getApp(me, ws, code);
  if (!checklistOpen(a) || !early(a)) bad('This case cannot take an appointment now.');
  const s = R.slots(a, R.iso(nowOf(ws))).find(x => x.id === id);
  if (!s) bad('That appointment is no longer open.');
  await q('UPDATE applications SET slot=? WHERE id=?', [JSON.stringify({ date: s.date, time: s.time }), a.id]);
  await event(ws, code, by || me.name, `Held the ${s.date} ${s.time} appointment (simulated calendar)`, by ? 1 : 0);
}
export async function remind(ws, a, text, by, agent) {
  await email(ws, a.code, a.owner_email, null, `${a.code}: a reminder about your visa file`, text);
  await event(ws, a.code, by, 'Sent the applicant a reminder', agent ? 1 : 0);
}
export async function deleteApp(me, ws, code) {
  if (me.role !== 'coordinator') deny('Only the travel coordinator can delete applications.');
  const a = await getApp(me, ws, code);
  if (a.approval === 'Approved') bad('Approved applications cannot be deleted.');
  await q('DELETE FROM applications WHERE id=?', [a.id]);
  await q('DELETE FROM proposals WHERE ws=? AND app_code=?', [ws.id, code]);
  await event(ws, null, me.name, `Deleted ${code} (${a.owner}, ${a.country_name})`);
}

const KIND = { remind: 'remind', slot: 'slot', status: 'status' };
/** An agent asks to act. Depending on the setting it waits for a person or runs at once. */
export async function propose(me, ws, a, kind, title, detail, payload) {
  if (!KIND[kind]) throw new Error('Unknown action');
  const same = await one("SELECT id FROM proposals WHERE ws=? AND app_code=? AND kind=? AND state='waiting'", [ws.id, a.code, kind]);
  if (same) return 'Already waiting for a person to decide.';
  const auto = kind !== 'status' && j(ws.settings)[kind] === 'auto';
  const r = await q('INSERT INTO proposals (ws, app_code, kind, title, detail, payload, state, decided_by, at) VALUES (?,?,?,?,?,?,?,?,?)', [ws.id, a.code, kind, title.slice(0, 200), detail.slice(0, 900), JSON.stringify(payload), auto ? 'done' : 'waiting', auto ? 'Automatic' : null, nowOf(ws)]);
  if (!auto) { await event(ws, a.code, 'Case agent', `Suggested: ${title}`, 1); return 'Waiting for a person to approve.'; }
  try {
    if (kind === 'slot') await holdSlot(me, ws, a.code, payload.id, 'Case agent');
    else await remind(ws, a, payload.text, 'Case agent', true);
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
  const next = { remind: pick(s.remind), slot: pick(s.slot), status: 'ask' };
  await q('UPDATE workspaces SET settings=? WHERE id=?', [JSON.stringify(next), ws.id]);
  await event(ws, null, me.name, `Agent settings: reminders ${next.remind}, appointments ${next.slot}`);
}
