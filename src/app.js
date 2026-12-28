import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { config } from './config.js';
import { one, q } from './db.js';
import { otp, seal, sha, token } from './crypto.js';
import * as R from './rules.js';
import * as S from './service.js';
import * as A from './agents.js';
import { createWorkspace } from './seed.js';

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
  api.use(limit(900, 5, 'Too many requests. Wait a few minutes.'));
  api.use(express.json({ limit: '4500kb' }));
  const agentLimit = limit(60, 10, 'The agents need a short break. Try again in a few minutes.');
  const signLimit = limit(40, 60, 'Too many sign-ins from this network. Try again later.');

  const sid = req => /(?:^|;\s*)vl_sid=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const load = async req => {
    const id = sid(req);
    if (!id) return null;
    const s = await one('SELECT s.user_id, s.ws, u.role, u.name, u.email, u.prev_login FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.expires_at>?', [sha(id), Date.now()]);
    return s && { me: { id: s.user_id, role: s.role, name: s.name, email: s.email, last_login: s.prev_login }, ws: await S.loadWs(s.ws) };
  };
  const signIn = async (req, res, ws, userId) => {
    const old = sid(req);
    if (old) await q('DELETE FROM sessions WHERE id=?', [sha(old)]);
    const t = token(), age = config.sessionDays * R.DAY;
    await q('INSERT INTO sessions VALUES (?,?,?,?)', [sha(t), ws, userId, Date.now() + age]);
    await q('UPDATE users SET prev_login=last_login, last_login=? WHERE id=?', [Date.now(), userId]);
    res.cookie('vl_sid', t, { httpOnly: true, sameSite: 'strict', secure: config.prod, maxAge: age, path: '/' });
  };

  // Switching role inside an open demo is free. Only new workspaces count, so one office can run a long demo.
  const enterLimit = limit(150, 60, 'Too many new demos from this network. Try again later.', async req => Boolean(await load(req)));

  const ROLES = { employee: 'ananya.rao@example.com', manager: 'vikram.sethi@example.com', coordinator: 'meera.nair@example.com', admin: 'arjun.das@example.com' };
  api.post('/auth/enter', enterLimit, async (req, res) => {
    const email = Object.hasOwn(ROLES, req.body?.role) && ROLES[req.body.role];
    if (!email) throw new S.HttpError(422, 'Choose a role.');
    const cur = await load(req);
    const ws = cur?.ws.id || await createWorkspace();
    await signIn(req, res, ws, (await one('SELECT id FROM users WHERE ws=? AND email=?', [ws, email])).id);
    res.json({ ok: true });
  });
  // No mail server is connected in the demo, so the one-time code is shown on screen.
  api.post('/auth/code', signLimit, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new S.HttpError(422, 'Enter a work email address.');
    const name = String(req.body?.name || '').trim().slice(0, 80) || email.split('@')[0].split(/[._+-]+/).filter(Boolean).map(x => x[0].toUpperCase() + x.slice(1)).join(' ').slice(0, 80) || 'New employee';
    const code = otp();
    await q('REPLACE INTO otps VALUES (?,?,?,0,?)', [sha(email), name, sha(email + code), Date.now() + 10 * 6e4]);
    res.json({ demo_code: code });
  });
  api.post('/auth/verify', signLimit, async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase(), h = sha(email);
    const r = await q('UPDATE otps SET tries=tries+1 WHERE email_hash=? AND tries<5 AND expires_at>?', [h, Date.now()]);
    const o = r.affectedRows && await one('SELECT * FROM otps WHERE email_hash=?', [h]);
    if (!o || o.code_hash !== sha(email + String(req.body?.code || '').trim())) throw new S.HttpError(422, 'That code is wrong or has expired.');
    await q('DELETE FROM otps WHERE email_hash=?', [h]);
    const cur = await load(req), ws = cur?.ws.id || await createWorkspace();
    let u = await one('SELECT id FROM users WHERE ws=? AND email=?', [ws, email]);
    if (!u) {
      const m = await one("SELECT id FROM users WHERE ws=? AND role='manager' LIMIT 1", [ws]);
      const i = await q("INSERT INTO users (ws, role, name, email, title, emp_no, dept, bu, cost_centre, manager_id) VALUES (?,'employee',?,?,'Team member','MW2001','Procurement','Industrial','CC-210',?)", [ws, o.name, email, m.id]);
      u = { id: i.insertId };
    }
    await signIn(req, res, ws, u.id);
    res.json({ ok: true });
  });
  api.post('/auth/leave', async (req, res) => {
    const t = sid(req);
    if (t) await q('DELETE FROM sessions WHERE id=?', [sha(t)]);
    res.clearCookie('vl_sid', { path: '/' }).json({ ok: true });
  });
  api.get('/meta', async (req, res) => {
    const cur = await load(req);
    res.json({ me: cur?.me || null, ai: config.hasAI(), ai_kind: config.ai(), ai_name: config.ai() === 'local' ? config.localName : '', countries: R.COUNTRIES, visa_types: R.VISA_TYPES, entry_types: R.ENTRY_TYPES, states: R.STATES, statuses: R.VISA_STATUSES, minor_note: R.MINOR_NOTE, help: ROLES.admin });
  });

  api.use(async (req, _res, next) => {
    const cur = await load(req);
    if (!cur) throw new S.HttpError(401, 'Sign in to continue.');
    Object.assign(req, cur);
    next();
  });
  const on = (method, path, fn, ...mw) => api[method](path, ...mw, async (req, res) => res.json((await fn(req.me, req.ws, req.params, req.body || {}, req)) ?? { ok: true }));
  on('get', '/state', (me, ws) => S.state(me, ws));
  on('get', '/profile', (me, ws, _p, _b, req) => S.profile(me, ws, req.query.user));
  on('get', '/quote', (_me, _ws, _p, _b, req) => {
    if (!Object.hasOwn(R.COUNTRIES, req.query.country)) throw new S.HttpError(422, 'Choose a country.');
    const a = { country: req.query.country, type: req.query.type === 'Personal' ? 'Personal' : 'Official', traveller_count: Math.min(12, Math.max(1, Number(req.query.n) || 1)) };
    const f = R.fees(a);
    return { fees: f, words: R.inWords(f.total), documents: R.documentsFor(a), minor_note: R.MINOR_NOTE };
  });
  on('post', '/apps', async (me, ws, _p, b) => ({ code: (await S.createApp(me, ws, b)).code }));
  on('post', '/apps/:code/decide', (me, ws, p, b) => S.decide(me, ws, p.code, b.ok === true, b.note));
  on('post', '/apps/:code/docs/:key/tick', (me, ws, p, b) => S.tickDoc(me, ws, p.code, p.key, b.on === true));
  on('post', '/apps/:code/docs/:key/verify', (me, ws, p, b) => S.verifyDoc(me, ws, p.code, p.key, b.on === true, b.note));
  on('post', '/apps/:code/docs/:key/file', (me, ws, p, b) => A.checkDocument(me, ws, p.code, p.key, b), agentLimit);
  on('get', '/apps/:code/docs/:key/specimen', async (me, ws, p, _b, req) => {
    const { a, d } = await S.assertDoc(me, ws, p.code, p.key);
    if (!d.readable) throw new S.HttpError(422, 'No sample for this document.');
    return { title: d.name, fields: R.specimen(p.key, a, req.query.kind === 'error' ? 'error' : 'clean') };
  });
  on('post', '/apps/:code/submit', (me, ws, p) => S.submitChecklist(me, ws, p.code));
  on('post', '/apps/:code/payment', (me, ws, p) => S.confirmPayment(me, ws, p.code));
  on('post', '/apps/:code/status', (me, ws, p, b) => S.setStatus(me, ws, p.code, String(b.status)));
  on('get', '/apps/:code/slots', async (me, ws, p) => R.slots(await S.getApp(me, ws, p.code), R.iso(S.nowOf(ws))));
  on('post', '/apps/:code/slot', (me, ws, p, b) => S.holdSlot(me, ws, p.code, String(b.id)));
  on('post', '/apps/:code/delete', (me, ws, p) => S.deleteApp(me, ws, p.code));
  on('post', '/apps/:code/agent', (me, ws, p) => A.caseAgent(me, ws, p.code), agentLimit);
  on('post', '/apps/:code/letter', (me, ws, p) => A.letter(me, ws, p.code), agentLimit);
  on('post', '/apps/:code/brief', (me, ws, p) => A.brief(me, ws, p.code), agentLimit);
  on('post', '/copilot', (me, ws, _p, b) => A.copilot(me, ws, b.messages), agentLimit);
  on('post', '/report', (me, ws, _p, b) => A.reportFilters(me, ws, b.question), agentLimit);
  on('get', '/runs/:id', (me, ws, p) => A.getRun(me, ws, p.id));
  on('post', '/proposals/:id', (me, ws, p, b) => S.decideProposal(me, ws, p.id, b.accept === true));
  on('post', '/settings', (me, ws, _p, b) => S.saveSettings(me, ws, b));
  on('post', '/clock', async (_me, ws) => {
    await q('UPDATE workspaces SET clock_offset=clock_offset+? WHERE id=? AND clock_offset<?', [R.DAY, ws.id, 60 * R.DAY]);
    await S.escalate(await S.loadWs(ws.id));
  });
  api.post('/reset', signLimit, async (req, res) => {
    const old = req.ws.id, email = Object.values(ROLES).includes(req.me.email) ? req.me.email : ROLES.employee, ws = await createWorkspace();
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
    await q("UPDATE runs SET state='failed', result=? WHERE state='running' AND at<?", [seal({ text: 'The agent stopped before finishing. Try again.' }), Date.now() - 10 * 6e4]);
  });
  const clean = guard(async () => {
    await q('DELETE FROM sessions WHERE expires_at<?', [Date.now()]);
    await q('DELETE FROM otps WHERE expires_at<?', [Date.now()]);
    await q('DELETE FROM workspaces WHERE created_at<?', [Date.now() - config.sessionDays * R.DAY]);
  });
  sweep(); clean();
  return [setInterval(sweep, 6e4), setInterval(clean, 36e5)];
}
