import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { config } from './config.js';
import { one, q } from './db.js';
import { seal, sha, token } from './crypto.js';
import * as R from './rules.js';
import * as S from './service.js';
import * as A from './agents.js';
import * as C from './concierge.js';
import * as P from './account.js';
import { sendWaiting } from './mail.js';
import { paymentLink, verified } from './pay.js';
import { createWorkspace, ROLES, sharedDemo } from './seed.js';
import * as F from './follow.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'], fontSrc: ['https://fonts.gstatic.com'], imgSrc: ["'self'", 'data:', 'blob:'], connectSrc: ["'self'"], objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"] } },
  }));
  app.get('/healthz', async (_req, res) => {
    try { await one('SELECT 1 AS ok'); res.json({ ok: true, ai: config.ai() || 'rules' }); } catch { res.status(503).json({ ok: false }); }
  });
  // The host lets browsers keep CSS and JS for a week, so each release needs its own addresses.
  const pub = new URL('../public/', import.meta.url);
  const files = readdirSync(pub, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => join(f.parentPath, f.name)).sort();
  const release = sha(files.map(f => sha(readFileSync(f))).join()).slice(0, 10);
  const page = readFileSync(new URL('index.html', pub), 'utf8').replace(/="(app\.css|app\.js|icon\.svg)"/g, `="$1?v=${release}"`);
  app.get(['/', '/index.html'], (_req, res) => res.set('Cache-Control', 'no-store').type('html').send(page));
  app.use(express.static(pub.pathname, { index: false, maxAge: config.prod ? '5m' : 0 }));

  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Browsers always send Origin on writes. Refusing other origins stops cross-site requests.
    if (req.method !== 'GET' && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return res.status(403).json({ error: 'Cross-site request refused.' });
    next();
  });
  const limit = (max, minutes, message, skip = () => false) => rateLimit({ skip, windowMs: minutes * 6e4, limit: max, standardHeaders: true, legacyHeaders: false, message: { error: message } });
  // Open screens ask every few seconds whether something changed. One office may have many of them open.
  const isPulse = req => req.path === '/pulse';
  api.use(limit(900, 5, 'Too many requests. Wait a few minutes.', isPulse), limit(6000, 5, 'Too many requests. Wait a few minutes.', req => !isPulse(req)));
  api.use(express.json({ limit: '4500kb' }));
  const agentLimit = limit(60, 10, 'The agents need a short break. Try again in a few minutes.');
  const signLimit = limit(40, 60, 'Too many sign-ins from this network. Try again later.');

  const sid = req => /(?:^|;\s*)vv_sid=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const devOf = req => /(?:^|;\s*)vv_dev=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const deviceOf = req => (/iPad|Tablet|Android(?!.*Mobile)/i.test(req.headers['user-agent'] || '') ? 'tablet' : /Mobi|iPhone|Android/i.test(req.headers['user-agent'] || '') ? 'phone' : 'computer');
  const load = async req => {
    const id = sid(req);
    if (!id) return null;
    const s = await one('SELECT s.user_id, s.ws, s.acct, s.dev, s.seen_at, u.role, u.name, u.email, u.company, u.prev_login FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>? AND u.active=1', [sha(id), Date.now()]);
    return s && { me: { id: s.user_id, role: s.role, name: s.name, email: s.email, company: s.company, last_login: s.prev_login, dev: s.dev }, sid: sha(id), seen: Number(s.seen_at), acct: s.acct, ws: await S.loadWs(s.ws) };
  };
  const signIn = async (req, res, ws, userId, acct = null) => {
    const old = sid(req);
    if (old) await q('DELETE FROM sessions WHERE id=?', [sha(old)]);
    const t = token(), age = config.sessionDays * R.DAY, dev = devOf(req) || token(), opts = { httpOnly: true, sameSite: 'strict', secure: config.prod, maxAge: age, path: '/' };
    await q('INSERT INTO sessions (id, ws, user_id, expires_at, acct, seen_at, dev, device) VALUES (?,?,?,?,?,?,?,?)', [sha(t), ws, userId, Date.now() + age, acct, Date.now(), sha(dev), deviceOf(req)]);
    // Messages follow the person this device is playing now.
    await q('UPDATE followers SET user_id=? WHERE dev=? AND ws=?', [userId, sha(dev), ws]);
    await q('UPDATE users SET prev_login=last_login, last_login=? WHERE id=?', [Date.now(), userId]);
    await q('UPDATE workspaces SET seen_at=? WHERE id=?', [Date.now(), ws]);
    res.cookie('vv_sid', t, opts); res.cookie('vv_dev', dev, opts);
  };

  // Switching role inside an open demo is free. Only new workspaces count, so one office can run a long demo.
  const enterLimit = limit(150, 60, 'Too many new demos from this network. Try again later.', async req => Boolean(await load(req)));

  api.post('/auth/enter', enterLimit, async (req, res) => {
    const cur = await load(req);
    // The owner of a company workspace may look at it as anyone in it, because the visa desk there is a sample.
    if (cur?.ws.kind === 'company') {
      if (!cur.acct || cur.acct !== cur.ws.owner_id) throw new S.HttpError(403, 'Sign out first to open the sample company.');
      const u = await one('SELECT id, name FROM users WHERE ws=? AND id=? AND active=1', [cur.ws.id, Number(req.body?.user) || 0]);
      if (!u) throw new S.HttpError(422, 'Choose a person.');
      await S.event(cur.ws, null, 'Account owner', `Opened the workspace as ${u.name}`);
      await signIn(req, res, cur.ws.id, u.id, cur.acct);
      return res.json({ ok: true });
    }
    const email = Object.hasOwn(ROLES, req.body?.role) && ROLES[req.body.role];
    if (!email) throw new S.HttpError(422, 'Choose a role.');
    if (cur?.acct) throw new S.HttpError(403, 'Sign out first to open the sample company as someone else.');
    const open = async () => (config.sharedDemo ? await sharedDemo() : await createWorkspace()).ws;
    let ws = config.sharedDemo ? await open() : cur?.ws.id || await open(), u = await one('SELECT id FROM users WHERE ws=? AND email=?', [ws, email]);
    if (!u) { ws = (await createWorkspace()).ws; u = await one('SELECT id FROM users WHERE ws=? AND email=?', [ws, email]); } // a workspace from an older release
    await signIn(req, res, ws, u.id);
    res.json({ ok: true });
  });
  api.post('/auth/register', signLimit, async (req, res) => res.json(await P.register(req.body || {})));
  api.post('/auth/verify', signLimit, async (req, res) => { const r = await P.verify(req.body || {}); await signIn(req, res, r.ws, r.user, r.user); res.json({ ok: true }); });
  api.post('/auth/login', signLimit, async (req, res) => { const r = await P.login(req.body || {}); await signIn(req, res, r.ws, r.user, r.user); res.json({ ok: true }); });
  // Approve or reject from an email, without signing in.
  api.get('/link/:token', signLimit, async (req, res) => { const { me, a } = await S.openLink(req.params.token); res.json({ approver: me.name, code: a.code, traveller: a.owner, country: a.country, country_name: a.country_name, from_date: a.from_date, to_date: a.to_date, purpose: a.purpose, people: a.traveller_count, total: a.fees.total, approval: a.approval, mine: a.approval === 'Pending' && a.approver_role === me.role && a.owner_id !== me.id, by: a.decided_by }); });
  api.post('/link/:token', signLimit, async (req, res) => { const { me, ws, a } = await S.openLink(req.params.token); await S.decide(me, ws, a.code, req.body?.ok === true, req.body?.note); await S.changed(ws.id); res.json({ ok: true }); });
  api.get('/pay/return', async (req, res) => {
    if (!config.hasPay() || !verified(req.query)) return res.redirect('/#home');
    res.redirect(`/#case-${await S.paidOnline(String(req.query.razorpay_payment_link_id), req.query.razorpay_payment_id)}`);
  });
  api.post('/auth/leave', async (req, res) => {
    const t = sid(req);
    if (t) await q('DELETE FROM sessions WHERE id=?', [sha(t)]);
    res.clearCookie('vv_sid', { path: '/' }).json({ ok: true });
  });
  api.get('/meta', async (req, res) => {
    const cur = await load(req);
    const { name, contact } = config.grievance, switcher = cur?.acct && cur.acct === cur.ws.owner_id ? await q('SELECT id, name, role FROM users WHERE ws=? AND active=1 ORDER BY id', [cur.ws.id]) : null;
    res.json({ me: cur ? { ...cur.me, dev: undefined } : null, demo: cur?.ws.kind !== 'company', switcher, signed: Boolean(cur?.acct), mail: config.hasMail(), pay: config.hasPay() && cur?.ws.kind === 'company', helpline: config.helpline, grievance: { name, contact }, bank: config.bank, notice: S.NOTICE_VERSION, checked: R.CHECKED, addons: R.ADDONS, work: R.WORK, history: R.HISTORY, refusals: R.REFUSALS, file_days: config.fileDays, ai: config.hasAI(), ai_kind: config.ai(), shared: cur ? Boolean(cur.ws.shared) : config.sharedDemo, countries: Object.fromEntries(Object.entries(R.COUNTRIES).map(([k, c]) => [k, { name: c.name, days: c.days, src: c.src, asks: R.asksHistory(k) }])), visa_types: R.VISA_TYPES, entry_types: R.ENTRY_TYPES, states: R.STATES, statuses: R.VISA_STATUSES, minor_note: R.MINOR_NOTE, help: ROLES.admin });
  });

  const quote = b => {
    if (!Object.hasOwn(R.COUNTRIES, b.country)) throw new S.HttpError(422, 'Choose a country.');
    const kinds = Array.isArray(b.travellers) && b.travellers.length ? b.travellers.slice(0, 12).map(t => ({ kind: ['Child', 'Infant'].includes(t?.kind) ? t.kind : 'Adult', name: String(t?.name || '').slice(0, 80), work: String(t?.work || ''), marital: String(t?.marital || ''), dob: R.isDate(t?.dob) ? t.dob : '' })) : [{ kind: 'Adult' }];
    const a = { country: b.country, type: b.type === 'Personal' ? 'Personal' : 'Official', travellers: kinds, traveller_count: kinds.length, from_date: R.isDate(b.from_date) ? b.from_date : '', to_date: R.isDate(b.to_date) ? b.to_date : '', answers: { history: String(b.answers?.history || '') }, addons: b.addons || {} };
    const f = R.fees(a);
    return { fees: f, words: R.inWords(f.total), documents: R.documentsFor(a), notices: R.notices(a) };
  };
  // For other systems, such as a travel agent's own site.
  const v1 = express.Router();
  api.use('/v1', v1);
  v1.use(limit(300, 10, 'Too many requests. Slow down.'), async (req, _res, next) => { Object.assign(req, await P.byKey(req.headers.authorization)); next(); });
  const brief = a => ({ code: a.code, traveller: a.owner, country: a.country, from_date: a.from_date, to_date: a.to_date, approval: a.approval, status: a.cancelled_at ? 'Cancelled' : a.visa_status, file_by: a.readiness.latest, readiness: a.readiness.score, missing: a.readiness.missing, total_inr: a.fees.total });
  v1.get('/countries', (_req, res) => res.json(Object.entries(R.COUNTRIES).map(([code, c]) => ({ code, name: c.name, processing_days: c.days, rules_from: c.src[0], official_source: c.src[1], checked_on: R.CHECKED }))));
  v1.post('/requirements', (req, res) => { const x = quote(req.body || {}); res.json({ documents: x.documents.map(({ key, name, note, by, required, person }) => ({ key, name, note, prepared_by: by, required, traveller: person })), notices: x.notices.map(n => n[1]), fees: x.fees }); });
  v1.get('/applications', async (req, res) => res.json((await S.listApps(req.me, req.ws)).filter(a => a.handles).map(brief)));
  v1.post('/applications', async (req, res) => { const made = await S.createApp(req.me, req.ws, req.body || {}); await S.changed(req.ws.id); res.status(201).json(brief(made)); });
  v1.get('/applications/:code', async (req, res) => { const a = await S.getApp(req.me, req.ws, req.params.code); if (!a.handles) throw new S.HttpError(404, 'No such application.'); res.json(brief(a)); });
  v1.use((_req, _res) => { throw new S.HttpError(404, 'Not found.'); });

  api.use(async (req, _res, next) => {
    const cur = await load(req);
    if (!cur) throw new S.HttpError(401, 'Sign in to continue.');
    Object.assign(req, cur);
    next();
  });
  // Every change moves the workspace one step on, so other open screens know to refresh.
  const quiet = /^\/(quote|copilot|report|follow|prefs)|\/(agent|letter|brief|file|finish)$/;
  const on = (method, path, fn, ...mw) => api[method](path, ...mw, async (req, res) => {
    const out = await fn(req.me, req.ws, req.params, req.body || {}, req);
    if (method === 'post' && !quiet.test(path)) await S.changed(req.ws.id);
    res.json(out ?? { ok: true });
  });
  api.get('/pulse', async (req, res) => {
    const now = Date.now();
    if (now - req.seen > 15e3) await q('UPDATE sessions SET seen_at=? WHERE id=?', [now, req.sid]);
    res.json({ rev: Number(req.ws.rev), online: req.ws.shared ? await S.online(req.ws) : [] });
  });
  on('get', '/follow', me => F.following(me));
  on('post', '/follow', (me, ws, _p, b) => F.follow(me, ws, b), limit(6, 60, 'You asked for several codes. Try again in an hour.'));
  on('post', '/follow/confirm', (me, ws, _p, b) => F.confirm(me, ws, b), signLimit);
  on('post', '/follow/stop', me => F.stop(me));
  on('get', '/state', (me, ws) => S.state(me, ws));
  on('get', '/profile', (me, ws, _p, _b, req) => S.profile(me, ws, req.query.user));
  on('post', '/quote', (_me, _ws, _p, b) => quote(b));
  on('post', '/apps', async (me, ws, _p, b) => ({ code: (await S.createApp(me, ws, b)).code }));
  on('post', '/apps/:code/decide', (me, ws, p, b) => S.decide(me, ws, p.code, b.ok === true, b.note));
  on('post', '/apps/:code/docs/:key/tick', (me, ws, p, b) => S.tickDoc(me, ws, p.code, p.key, b.on === true));
  on('post', '/apps/:code/docs/:key/verify', (me, ws, p, b) => S.verifyDoc(me, ws, p.code, p.key, b.on === true, b.note));
  on('post', '/apps/:code/docs/:key/file', (me, ws, p, b) => A.checkDocument(me, ws, p.code, p.key, b), agentLimit);
  on('get', '/apps/:code/docs/:key/specimen', async (me, ws, p, _b, req) => {
    const { a, d } = await S.assertDoc(me, ws, p.code, p.key);
    if (!d.readable) throw new S.HttpError(422, 'No sample for this document.');
    return { title: R.label(d, a), fields: R.specimen(p.key, a, req.query.kind === 'error' ? 'error' : 'clean') };
  });
  api.get('/apps/:code/docs/:key/file', async (req, res) => {
    const f = await S.openFile(req.me, req.ws, req.params.code, req.params.key);
    // The file came from a person, so the browser must show it and never run it.
    res.set({ 'Content-Type': f.media, 'Content-Disposition': `inline; filename="${req.params.code}-${req.params.key}.${{ 'application/pdf': 'pdf', 'image/png': 'png', 'image/webp': 'webp' }[f.media] || 'jpg'}"`, 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' }).send(f.data);
  });
  on('post', '/apps/:code/pickup', (me, ws, p, b) => S.bookPickup(me, ws, p.code, b));
  on('post', '/apps/:code/courier', (me, ws, p, b) => S.moveCourier(me, ws, p.code, b.leg === 'delivery' ? 'delivery' : 'pickup'));
  on('post', '/apps/:code/cancel', (me, ws, p, b) => S.cancelApp(me, ws, p.code, b.reason));
  on('post', '/apps/:code/refund', (me, ws, p, b) => S.decideRefund(me, ws, p.code, b.ok === true, b.ref));
  on('post', '/apps/:code/pay', async (me, ws, p) => {
    const a = await S.getApp(me, ws, p.code);
    if (!a.handles || a.type !== 'Personal' || a.paid_at || a.cancelled_at || !(config.hasPay() && ws.kind === 'company')) throw new S.HttpError(422, 'There is no online payment waiting on this trip.');
    let l;
    try { l = await paymentLink({ code: a.code, amount: a.fees.total, name: a.owner, email: a.contact.email || a.owner_email, reference: `${a.code}-${Date.now().toString(36)}` }); } catch (e) { console.error(e.message); throw new S.HttpError(503, 'Online payment is not answering. Try again in a few minutes.'); }
    await q('UPDATE applications SET pay_link=? WHERE id=?', [l.id, a.id]);
    return { url: l.url };
  }, agentLimit);
  on('get', '/people', (me, ws) => P.directory(me, ws));
  on('post', '/people', (me, ws, _p, b) => P.savePerson(me, ws, b));
  on('post', '/people/:id/invite', (me, ws, p) => P.invite(me, ws, p.id));
  on('post', '/people/:id/active', (me, ws, p, b) => P.setActive(me, ws, p.id, b.on === true));
  on('post', '/companies', (me, ws, _p, b) => P.saveCompany(me, ws, b));
  on('post', '/companies/:id/code', (me, ws, p) => P.newJoinCode(me, ws, p.id));
  on('post', '/prefs', (me, _ws, _p, b) => P.savePrefs(me, b));
  on('get', '/my-data', (me, ws) => P.myData(me, ws));
  on('post', '/requests', (me, ws, _p, b) => P.ask(me, ws, b));
  on('post', '/requests/:id', (me, ws, p, b) => P.answer(me, ws, p.id, b));
  on('get', '/keys', (me, ws) => P.keys(me, ws));
  on('post', '/keys', (me, ws, _p, b) => P.newKey(me, ws, b));
  on('post', '/keys/:id/remove', (me, ws, p) => P.dropKey(me, ws, p.id));
  on('post', '/apps/:code/submit', (me, ws, p) => S.submitChecklist(me, ws, p.code));
  on('post', '/apps/:code/payment', (me, ws, p) => S.confirmPayment(me, ws, p.code));
  on('post', '/apps/:code/status', (me, ws, p, b) => S.setStatus(me, ws, p.code, String(b.status), false, String(b.refusal || '')));
  on('get', '/apps/:code/slots', async (me, ws, p) => R.slots(await S.getApp(me, ws, p.code), R.iso(S.nowOf(ws))));
  on('post', '/apps/:code/slot', (me, ws, p, b) => S.holdSlot(me, ws, p.code, String(b.id)));
  on('post', '/apps/:code/delete', (me, ws, p) => S.deleteApp(me, ws, p.code));
  on('post', '/apps/:code/agent', (me, ws, p) => A.caseAgent(me, ws, p.code), agentLimit);
  on('post', '/apps/:code/letter', (me, ws, p, b) => A.letter(me, ws, p.code, b), agentLimit);
  on('post', '/apps/:code/brief', (me, ws, p) => A.brief(me, ws, p.code), agentLimit);
  on('post', '/copilot', (me, ws, _p, b) => A.copilot(me, ws, b.messages, b.trip), agentLimit);
  on('post', '/copilot/plan', (me, ws, _p, b) => C.plan(me, ws, b.trip));
  on('post', '/apps/auto', async (me, ws, _p, b) => ({ code: await C.submit(me, ws, b.trip, b.consent === true) }));
  on('post', '/apps/:code/finish', (me, ws, p) => A.finish(me, ws, p.code), agentLimit);
  on('post', '/report', (me, ws, _p, b) => A.reportFilters(me, ws, b.question), agentLimit);
  on('get', '/runs/:id', (me, ws, p) => A.getRun(me, ws, p.id));
  on('post', '/proposals/:id', (me, ws, p, b) => S.decideProposal(me, ws, p.id, b.accept === true));
  on('post', '/settings', (me, ws, _p, b) => S.saveSettings(me, ws, b));
  on('post', '/clock', async (me, ws) => {
    if (ws.kind !== 'demo') throw new S.HttpError(403, 'The clock moves only in the sample company.');
    const r = await q('UPDATE workspaces SET clock_offset=clock_offset+? WHERE id=? AND clock_offset<?', [R.DAY, ws.id, (ws.shared ? 7 : 60) * R.DAY]);
    if (!r.affectedRows) throw new S.HttpError(422, 'The demo clock is already as far ahead as it goes. Reset the sample data to start again.');
    const w = await S.loadWs(ws.id);
    if (ws.shared) await S.event(w, null, me.name, 'Moved the demo clock forward 24 hours');
    await S.escalate(w); await S.nudge(w);
  });
  api.post('/reset', signLimit, async (req, res) => {
    if (req.ws.kind !== 'demo' || req.acct) throw new S.HttpError(403, 'Only the sample company can be reset.');
    // Everyone shares the sample company, so it is not swept away while somebody else is in the middle of something.
    if (req.ws.shared && await one('SELECT id FROM sessions WHERE ws=? AND dev<>? AND seen_at>? LIMIT 1', [req.ws.id, req.me.dev, Date.now() - 2 * 6e4])) throw new S.HttpError(409, 'Someone else is using the demo on another device now, so it was not reset. Try again when they are done.');
    const old = req.ws.id, email = Object.values(ROLES).includes(req.me.email) ? req.me.email : ROLES.employee, { ws } = req.ws.shared ? await sharedDemo(true) : await createWorkspace();
    await signIn(req, res, ws, (await one('SELECT id FROM users WHERE ws=? AND email=?', [ws, email])).id);
    await q('DELETE FROM workspaces WHERE id=?', [old]);
    res.json({ ok: true });
  });
  api.use((_req, _res) => { throw new S.HttpError(404, 'Not found.'); });
  app.use((_req, res) => res.redirect('/'));
  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on our side. Try again.' : err.type === 'entity.too.large' ? 'That file is too large. Use one under 3 MB.' : err.message, fields: err.extra });
  });
  return app;
}

/** Hourly clean-up, and a minute timer so escalations happen even when nobody is looking. */
export function startJobs() {
  const guard = fn => () => fn().catch(e => console.error('Job failed:', e.message));
  const sweep = guard(async () => {
    const list = await q("SELECT DISTINCT w.* FROM workspaces w JOIN applications a ON a.ws=w.id WHERE a.approval='Pending' AND a.approver_role='manager' AND a.created_at<=?+w.clock_offset", [Date.now() - R.DAY]);
    for (const ws of list) await S.escalate(ws);
    for (const ws of await q("SELECT DISTINCT w.* FROM workspaces w JOIN applications a ON a.ws=w.id WHERE a.approval IN ('Approved','Not required') AND a.checklist_at IS NULL AND a.cancelled_at IS NULL AND a.visa_status IN ('Pending','Data mismatch') AND (w.shared=1 OR w.kind='company')")) await S.nudge(ws);
    await q("UPDATE runs SET state='failed', result=? WHERE state='running' AND at<?", [seal({ text: 'The agent stopped before finishing. Try again.' }), Date.now() - 10 * 6e4]);
  });
  const clean = guard(async () => {
    await q('DELETE FROM sessions WHERE expires_at<?', [Date.now()]);
    await q('DELETE FROM signups WHERE expires_at<?', [Date.now()]);
    await q("DELETE FROM workspaces WHERE kind='demo' AND shared=0 AND created_at<?", [Date.now() - config.sessionDays * R.DAY]);
    // The shared demo starts fresh once a week, when nobody has used it for an hour, and never gets older than ten days.
    await q('DELETE w FROM workspaces w WHERE w.shared=1 AND (w.created_at<? OR (w.created_at<? AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.ws=w.id AND s.seen_at>?)))', [Date.now() - (config.demoDays + 3) * R.DAY, Date.now() - config.demoDays * R.DAY, Date.now() - 36e5]);
    const stale = 'SELECT id FROM files WHERE dev IS NOT NULL AND at<?', cut = Date.now() - config.demoFileHours * 36e5;
    await q(`UPDATE documents SET fields_enc=NULL, findings=IF(JSON_LENGTH(findings)>0, '[{"message":"Something in this document does not match."}]', '[]'), file_id=NULL WHERE file_id IN (${stale})`, [cut]);
    await q("DELETE r FROM runs r JOIN workspaces w ON w.id=r.ws WHERE w.shared=1 AND r.at<?+w.clock_offset", [cut]);
    await q('DELETE FROM files WHERE dev IS NOT NULL AND at<?', [cut]);
    await q("DELETE FROM workspaces WHERE kind='company' AND seen_at<?", [Date.now() - config.companyDays * R.DAY]);
    // Files go once a case has been closed for a while. What was read from them goes too.
    const old = "SELECT id FROM applications WHERE closed_at IS NOT NULL AND closed_at<?", t = Date.now() - config.fileDays * R.DAY;
    await q(`UPDATE documents SET file_id=NULL, fields_enc=NULL WHERE app_id IN (${old})`, [t]);
    await q(`DELETE FROM files WHERE app_id IN (${old})`, [t]);
  });
  sweep(); clean();
  const post = guard(async () => { await sendWaiting(); await F.deliver(); });
  return [setInterval(sweep, 6e4), setInterval(clean, 36e5), setInterval(post, 1e4)];
}
