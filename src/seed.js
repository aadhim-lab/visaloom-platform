import { randomUUID } from 'node:crypto';
import { one, pool, q, tx } from './db.js';
import { seal, sha, shortCode } from './crypto.js';
import { addDays, compare, documentsFor, iso, specimen } from './rules.js';

export const DEFAULT_SETTINGS = { remind: 'ask', slot: 'ask', status: 'ask', nudge: 'auto' };

/** A real company starts empty: the person who registers is its travel coordinator, and a sample visa desk works the cases. */
async function companyWorkspace({ company, domain, name, email, pass }) {
  const ws = randomUUID(), now = Date.now();
  return tx(async c => {
    await q("INSERT INTO workspaces (id, created_at, settings, kind, seen_at) VALUES (?,?,?,'company',?)", [ws, now, JSON.stringify(DEFAULT_SETTINGS), now], c);
    await q('INSERT INTO companies (ws, name, domains, join_code, created_at) VALUES (?,?,?,?,?)', [ws, company, domain, shortCode(), now], c);
    const add = (role, n, e, title, co) => q('INSERT INTO users (ws, role, name, email, title, company) VALUES (?,?,?,?,?,?)', [ws, role, n, e, title, co], c);
    const id = (await add('coordinator', name, email, 'Travel coordinator', company)).insertId;
    await add('admin', 'Visa desk', 'visa.desk@example.com', 'Visa operations', 'Visavara');
    await q('UPDATE workspaces SET owner_id=? WHERE id=?', [id, ws], c);
    await q('INSERT INTO accounts (email_hash, ws, user_id, pass_hash, created_at) VALUES (?,?,?,?,?)', [sha(email), ws, id, pass, now], c);
    return { ws, user: id };
  });
}

/** The people a visitor can be. Nobody can switch them off or change them in the shared demo. */
export const ROLES = { employee: 'ananya.rao@example.com', manager: 'vikram.sethi@example.com', coordinator: 'meera.nair@example.com', admin: 'arjun.das@example.com', agent: 'priya.shah@example.com' };

/** The one sample company that everybody who tries the demo works in. The lock stops two first visitors from making two. */
export async function sharedDemo(fresh) {
  const find = () => one('SELECT id AS ws FROM workspaces WHERE shared=1 ORDER BY created_at DESC LIMIT 1');
  const now = !fresh && await find();
  if (now) return now;
  const c = await pool.getConnection();
  try {
    await q("SELECT GET_LOCK('vv_demo', 15)", [], c);
    const old = await find();
    if (old && !fresh) return old;
    const made = await createWorkspace(null, true);
    if (old) await q('DELETE FROM workspaces WHERE shared=1 AND id<>?', [made.ws]);
    return made;
  } finally { await q("SELECT RELEASE_LOCK('vv_demo')", [], c); c.release(); }
}

/** A sample company with fictional people and trips. */
export async function createWorkspace(own, shared) {
  if (own) return companyWorkspace(own);
  const ws = randomUUID(), now = Date.now(), today = iso(now), H = 36e5;
  await tx(async c => {
    await q('INSERT INTO workspaces (id, created_at, settings, seen_at, shared) VALUES (?,?,?,?,?)', [ws, now, JSON.stringify(DEFAULT_SETTINGS), now, shared ? 1 : 0], c);
    for (const n of ['Meridian Works Ltd', 'Meridian Mobility Ltd']) await q('INSERT INTO companies (ws, name, domains, join_code, created_at) VALUES (?,?,?,?,?)', [ws, n, 'example.com', shortCode(), now], c);
    const ids = {};
    const user = async (key, role, name, title, dept, bu, cc, n, mgr) => {
      const identity = { passport: `Z000${1400 + n * 23}`, issue: '2021-04-12', expiry: key === 'kabir' ? addDays(today, 205) : '2031-04-11', pan: `SAMPL${String(1000 + n)}X`, dob: '1991-06-14', mobile: `+91 00000 555${String(n).padStart(2, '0')}` };
      const r = await q('INSERT INTO users (ws, role, name, email, title, emp_no, company, dept, bu, cost_centre, manager_id, identity_enc, cost_code) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [ws, role, name, `${name.toLowerCase().replace(' ', '.')}@example.com`, title, `MW${1040 + n}`, role === 'agent' ? 'Northwind Travels' : bu === 'Mobility' ? 'Meridian Mobility Ltd' : 'Meridian Works Ltd', dept, bu, cc, mgr ? ids[mgr].id : null, role === 'agent' ? null : seal(identity), { 'CC-210': 'TRV-01', 'CC-215': 'TRV-02', 'CC-330': 'RND-04', 'CC-340': 'SAL-11' }[cc] || ''], c);
      ids[key] = { id: r.insertId, name, ...identity, email: `${name.toLowerCase().replace(' ', '.')}@example.com` };
    };
    await user('vikram', 'manager', 'Vikram Sethi', 'General manager', 'Procurement', 'Industrial', 'CC-210', 1);
    await user('meera', 'coordinator', 'Meera Nair', 'Travel coordinator', 'Administration', 'Corporate', 'CC-100', 2);
    await user('arjun', 'admin', 'Arjun Das', 'Visa operations', 'Visavara', 'Visavara', 'CC-000', 3);
    await user('ananya', 'employee', 'Ananya Rao', 'Senior buyer', 'Procurement', 'Industrial', 'CC-210', 4, 'vikram');
    await user('kabir', 'employee', 'Kabir Khan', 'Quality lead', 'Quality', 'Industrial', 'CC-215', 5, 'vikram');
    await user('divya', 'employee', 'Divya Menon', 'Design engineer', 'Engineering', 'Mobility', 'CC-330', 6, 'vikram');
    await user('rohit', 'employee', 'Rohit Jain', 'Sales manager', 'Sales', 'Mobility', 'CC-340', 7, 'vikram');

    await user('priya', 'agent', 'Priya Shah', 'Travel agent', '', '', '', 8);

    const add = async (code, who, a) => {
      const u = ids[who], created = now - a.hours * H;
      const tr = [{ kind: 'Adult', user: a.client ? undefined : u.id, work: 'Employed', name: a.client || u.name, passport: u.passport, issue: u.issue, expiry: u.expiry, pan: u.pan, dob: u.dob, marital: 'Single', gender: 'Other' }, ...(a.also || []).map(k => ({ kind: 'Adult', user: ids[k].id, work: 'Employed', name: ids[k].name, passport: ids[k].passport, issue: ids[k].issue, expiry: ids[k].expiry, pan: ids[k].pan, dob: ids[k].dob, marital: 'Single', gender: 'Other' }))];
      const app = { type: a.type || 'Official', country: a.country, from_date: addDays(today, a.from), to_date: addDays(today, a.from + a.len), travellers: tr, traveller_count: tr.length, answers: a.country === 'AE' ? { history: 'travel' } : {} };
      const official = app.type === 'Official';
      const r = await q(`INSERT INTO applications (ws, code, owner_id, created_by, type, country, visa_type, entry, state, from_date, to_date, purpose, travellers_enc, traveller_count,
        approval, approver_role, decided_by, decision_note, visa_status, outcome, pay_mode, pay_ref, paid_at, slot, checklist_at, consent_at, created_at, answers, members, refusal, closed_at) VALUES (?)`,
      [[ws, code, u.id, u.id, app.type, a.country, a.visa || 'Business', a.entry || 'Single', 'Maharashtra', app.from_date, app.to_date, a.purpose, seal({ travellers: tr, contact: { mobile: u.mobile, email: u.email, address: 'Sample address, Mumbai' } }), tr.length,
        a.approval || (official ? 'Approved' : 'Not required'), official ? 'manager' : null, a.approval === 'Pending' || !official ? null : 'Vikram Sethi', a.note || null, a.status || 'Pending', a.outcome || null,
        official ? null : 'Online', official ? null : 'SIM-0001', official ? null : created, a.slot ? JSON.stringify({ date: addDays(today, a.slot), time: '11:00' }) : null, a.submitted ? created + 20 * H : null, created, created, JSON.stringify(app.answers), official ? JSON.stringify(tr.map(t => t.user)) : null, a.refusal || null, a.status === 'Passport delivered' ? now : null]], c);
      for (const d of documentsFor(app)) {
        const supplied = a.docs === 'all' ? d.required : (a.docs || []).includes(d.base);
        const bad = (a.bad || []).includes(d.key);
        const f = (supplied || bad) && d.readable ? specimen(d.key, app, bad ? 'error' : 'clean') : null;
        await q('INSERT INTO documents (app_id, doc_key, supplied, verified, source, fields_enc, findings, checked_by, updated_at) VALUES (?)',
          [[r.insertId, d.key, supplied || bad ? 1 : 0, a.verified && d.required ? 1 : 0, supplied || bad ? 'Sample' : null, f ? seal(f) : null, JSON.stringify(f ? compare(d.key, f, app) : []), f ? 'Built-in rules' : null, created]], c);
      }
      await q('INSERT INTO events (ws, app_code, actor, is_agent, text, at) VALUES (?,?,?,?,?,?)', [ws, code, u.name, 0, `Applied for a ${a.visa || 'Business'} visa`, created], c);
      if (official && a.approval !== 'Pending') await q('INSERT INTO events (ws, app_code, actor, is_agent, text, at) VALUES (?,?,?,?,?,?)', [ws, code, 'Vikram Sethi', 0, a.approval === 'Rejected' ? `Rejected the trip: ${a.note}` : 'Approved the trip', created + 3 * H], c);
      if (a.status && a.status !== 'Pending') await q('INSERT INTO events (ws, app_code, actor, is_agent, text, at) VALUES (?,?,?,?,?,?)', [ws, code, a.status === 'Data mismatch' ? 'Document checker' : 'Arjun Das', a.status === 'Data mismatch' ? 1 : 0, `Status set to ${a.status}`, created + 24 * H], c);
    };
    await add('VV-1034', 'rohit', { hours: 900, country: 'CA', from: 20, len: 9, purpose: 'Dealer visit', approval: 'Rejected', note: 'Meeting moved online.' });
    await add('VV-1035', 'divya', { hours: 1100, country: 'AE', from: -20, len: 4, purpose: 'Site survey', docs: 'all', verified: 1, submitted: 1, slot: -34, status: 'Passport delivered', outcome: 'Approved' });
    await add('VV-1036', 'ananya', { hours: 1300, type: 'Personal', visa: 'Tourist', country: 'JP', from: -12, len: 8, purpose: 'Holiday', docs: 'all', verified: 1, submitted: 1, slot: -40, status: 'Passport delivered', outcome: 'Approved' });
    await add('VV-1037', 'kabir', { hours: 800, country: 'FR', from: 9, len: 4, purpose: 'Supplier review', docs: 'all', verified: 1, submitted: 1, slot: -20, status: 'Visa rejected', outcome: 'Rejected', refusal: 'purpose' });
    await add('VV-1038', 'rohit', { hours: 500, country: 'US', from: 38, len: 10, purpose: 'Trade show', visa: 'Conference', entry: 'Multiple', docs: 'all', verified: 1, submitted: 1, slot: -3, status: 'Submitted to consulate' });
    await add('VV-1039', 'divya', { hours: 220, country: 'JP', from: 30, len: 6, purpose: 'Design workshop', docs: 'all', verified: 1, submitted: 1, status: 'Documents in order' });
    await add('VV-1040', 'rohit', { hours: 120, country: 'NL', from: 44, len: 5, purpose: 'Client pitch', also: ['divya'], docs: 'all', submitted: 1 });
    await add('VV-1041', 'ananya', { hours: 70, country: 'DE', from: 36, len: 6, purpose: 'Supplier audit', docs: ['photo', 'company', 'invite', 'payslips', 'itr', 'ticket'], bad: ['insurance'], status: 'Data mismatch' });
    await add('VV-1042', 'kabir', { hours: 19, country: 'GB', from: 33, len: 5, purpose: 'Quality audit at the Leeds plant', approval: 'Pending' });
    await add('VV-1043', 'divya', { hours: 30, country: 'SG', from: 21, len: 4, purpose: 'Regional design review', approval: 'Pending' });
    await add('VV-1033', 'priya', { hours: 60, type: 'Personal', visa: 'Tourist', client: 'Farah Ali', country: 'VN', from: 25, len: 7, purpose: 'Holiday', docs: ['passport'] });
  });
  return { ws };
}
