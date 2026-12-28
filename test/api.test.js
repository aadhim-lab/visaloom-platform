import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// A stand-in for the Anthropic API, so the live agent path is tested without a key or a bill.
let reply; const seen = [];
const fake = http.createServer(async (req, res) => {
  let s = ''; for await (const c of req) s += c;
  const body = JSON.parse(s); seen.push(body);
  if (req.url === '/v1/chat/completions') { // the open model on our own server
    const t = reply(body, req.headers.authorization);
    res.writeHead(typeof t === 'string' ? 200 : t.status); return res.end(JSON.stringify({ choices: [{ message: { content: t } }] }));
  }
  const r = reply(body);
  res.writeHead(r.status || 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(r.status ? { type: 'error', error: { type: 'api_error', message: 'down' } } : { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, usage: { input_tokens: 1, output_tokens: 1 }, ...r }));
});
const text = t => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] });
const use = (...c) => ({ stop_reason: 'tool_use', content: c.map(([name, input], i) => ({ type: 'tool_use', id: `tu_${i}`, name, input })) });

let base, server, jobs, db, config;
before(async () => {
  await new Promise(r => fake.listen(0, r));
  process.env.LOCAL_AI_KEY = 'k'; process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fake.address().port}`;
  delete process.env.ANTHROPIC_API_KEY;
  db = await import('../src/db.js');
  config = (await import('../src/config.js')).config;
  const { createApp } = await import('../src/app.js');
  await db.migrate();
  await db.q('DELETE FROM ai_usage');
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server?.close(); server?.closeAllConnections(); fake.close(); fake.closeAllConnections(); await db.pool.end(); });

const jpg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(400, 7)]).toString('base64');

function client() {
  let cookie = '';
  return async (path, body, headers = {}) => {
    const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
}
const as = async (c, role) => assert.equal((await c('/auth/enter', { role })).status, 200);
const finish = async (c, p) => {
  const s = await p; assert.equal(s.status, 200, JSON.stringify(s.body));
  for (let i = 0; i < 100; i++) { const r = (await c(`/runs/${s.body.run}`)).body; if (r.state !== 'running') return r; await new Promise(x => setTimeout(x, 30)); }
  assert.fail('run did not finish');
};

test('everything but sign-in needs a session, and other sites cannot write', async () => {
  const c = client();
  for (const p of ['/state', '/profile', '/runs/x', '/apps/VL-1041/slots']) assert.equal((await c(p)).status, 401);
  assert.equal((await c('/auth/enter', { role: 'admin' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await c('/auth/enter', { role: '__proto__' })).status, 422);
});
test('each role sees only its own rows', async () => {
  const c = client(), codes = async () => (await c('/state')).body.apps.map(a => a.code);
  await as(c, 'employee'); assert.deepEqual((await codes()).sort(), ['VL-1036', 'VL-1041']);
  await as(c, 'manager'); assert.ok(!(await codes()).includes('VL-1036'), 'personal trips stay private');
  await as(c, 'coordinator'); assert.ok(!(await codes()).includes('VL-1036'));
  await as(c, 'admin'); assert.equal((await codes()).length, 10);
});
test('one workspace cannot reach another', async () => {
  const a = client(), b = client();
  await as(a, 'admin'); await as(b, 'admin');
  const { run } = (await a('/apps/VL-1041/agent', {})).body;
  assert.equal((await b(`/runs/${run}`)).status, 404);
  await finish(a, Promise.resolve({ status: 200, body: { run } }));
  const p = (await a('/state')).body.proposals[0];
  assert.equal((await b(`/proposals/${p.id}`, { accept: true })).status, 404);
});
test('roles cannot act outside their powers', async () => {
  const c = client(); await as(c, 'employee');
  const no = async (p, b) => { const s = (await c(p, b)).status; assert.ok([403, 404, 422].includes(s), `${p} gave ${s}`); };
  await no('/apps/VL-1041/status', { status: 'Documents in order' }); await no('/apps/VL-1041/docs/pages/verify', { on: true });
  await no('/apps/VL-1042/decide', { ok: true }); await no('/apps/VL-1041/delete', {}); await no('/apps/VL-1041/agent', {}); await no('/settings', { slot: 'auto' }); await no('/profile?user=1'); await no('/report', { question: 'all trips' });
  await as(c, 'manager'); await no('/apps/VL-1043/decide', { ok: true });
  await as(c, 'coordinator'); assert.equal((await c('/apps/VL-1041/delete', {})).status, 422, 'approved trips cannot be deleted');
});
test('unanswered requests escalate after 24 hours', async () => {
  const c = client(); await as(c, 'manager');
  const get = async () => (await c('/state')).body.apps.find(a => a.code === 'VL-1042');
  assert.equal((await get()).approver_role, 'manager');
  await c('/clock', {}); assert.equal((await get()).approver_role, 'coordinator');
  assert.equal((await c('/apps/VL-1042/decide', { ok: true })).status, 403);
  await as(c, 'coordinator');
  const two = await Promise.all([c('/apps/VL-1042/decide', { ok: true }), c('/apps/VL-1042/decide', { ok: false, note: 'No budget' })]);
  assert.deepEqual(two.map(r => r.status).sort(), [200, 422], 'only one decision wins');
});
test('passport numbers are encrypted in the database', async () => {
  const c = client(); await as(c, 'employee');
  await finish(c, c('/apps/VL-1041/letter', {}));
  await finish(c, c('/apps/VL-1041/docs/passport/file', { image: jpg, media: 'image/jpeg', specimen: 'error' }));
  const p = (await c('/profile')).body.passport;
  assert.match(p, /^Z\d{7}$/);
  const dump = JSON.stringify([await db.q('SELECT * FROM users'), await db.q('SELECT * FROM applications'), await db.q('SELECT * FROM documents'), await db.q('SELECT * FROM events'), await db.q('SELECT * FROM emails'), await db.q('SELECT * FROM proposals'), await db.q('SELECT * FROM runs')]);
  assert.ok(!dump.includes(p));
});
test('registration needs the right code', async () => {
  const c = client(), email = `new${Date.now()}@example.com`;
  const { demo_code } = (await c('/auth/code', { name: 'New Person', email })).body;
  assert.equal((await c('/auth/verify', { email, code: '000000' })).status, 422);
  assert.equal((await c('/auth/verify', { email, code: demo_code })).status, 200);
  assert.equal((await c('/meta')).body.me.role, 'employee');
  assert.equal((await c('/auth/verify', { email, code: demo_code })).status, 422, 'codes work once');
});

const live = async fn => { process.env.ANTHROPIC_API_KEY = 'test'; seen.length = 0; try { await fn(); } finally { delete process.env.ANTHROPIC_API_KEY; } };

test('live document check compares what the model read', () => live(async () => {
  const c = client(); await as(c, 'employee');
  reply = () => text(JSON.stringify({ name: 'Ananya Rao', passport_number: 'Z9999999', expiry_date: '2031-04-11' }));
  const r = await finish(c, c('/apps/VL-1041/docs/passport/file', { image: jpg, media: 'image/jpeg' }));
  assert.equal(r.mode, 'ai'); assert.match(r.result.text, /ends 9999/);
  assert.equal(seen[0].messages[0].content[0].source.media_type, 'image/jpeg');
  assert.equal(seen[0].output_config.format.type, 'json_schema');
  assert.equal((await c('/apps/VL-1041/docs/passport/file', { image: jpg, media: 'application/pdf' })).status, 422, 'file type is checked');
}));
test('live copilot drafts but cannot submit', () => live(async () => {
  const c = client(); await as(c, 'employee');
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  reply = b => b.messages.length === 1 ? use(['my_profile', {}], ['prepare_draft', { country: 'FR', from_date: d(50), to_date: d(54), trip_type: 'Official', visa_type: 'Business', entry: 'Single', purpose: 'Pitch' }], ['submit_application', {}]) : text('Your draft is ready.');
  const r = await finish(c, c('/copilot', { messages: [{ role: 'user', text: 'Paris please' }] }));
  assert.equal(r.result.draft.country, 'FR'); assert.equal(r.result.text, 'Your draft is ready.');
  const results = seen[1].messages[2].content; assert.equal(results.length, 3); assert.equal(results[2].is_error, true);
  assert.equal((await c('/state')).body.apps.length, 2, 'nothing was submitted');
}));
test('live case agent cannot pass the human gate', () => live(async () => {
  const c = client(); await as(c, 'admin');
  reply = b => b.messages.length === 1 ? use(['suggest_status', { status: 'Submitted to consulate', reason: 'x' }], ['suggest_status', { status: 'Documents in order', reason: 'x' }], ['suggest_reminder', { message: 'Hello Ananya, please replace your travel insurance.' }]) : text('Reminder suggested.');
  await finish(c, c('/apps/VL-1041/agent', {}));
  const [a, b, m] = seen[1].messages[2].content;
  assert.ok(a.is_error && b.is_error && !m.is_error);
  const s = (await c('/state')).body; assert.equal(s.proposals.length, 1);
  assert.equal(s.apps.find(x => x.code === 'VL-1041').visa_status, 'Data mismatch');
}));
test('when the AI is down the built-in rules finish the job', () => live(async () => {
  const c = client(); await as(c, 'employee');
  reply = () => ({ status: 500 });
  const r = await finish(c, c('/apps/VL-1041/letter', {}));
  assert.equal(r.state, 'done'); assert.equal(r.mode, 'rules'); assert.match(r.result.text, /Ananya Rao/);
}));
test('switching role in an open demo never runs into the sign-in limit', async () => {
  const c = client();
  for (let i = 0; i < 160; i++) await as(c, i % 2 ? 'employee' : 'admin');
});
test('each release gets its own script and style addresses', async () => {
  const r = await fetch(new URL('/', base)), html = await r.text();
  assert.equal(r.headers.get('cache-control'), 'no-store');
  for (const f of ['app.css', 'app.js']) {
    const url = html.match(new RegExp(`"(${f.replace('.', '\\.')}\\?v=[0-9a-f]{10})"`))?.[1];
    assert.ok(url, `${f} is versioned`);
    assert.equal((await fetch(new URL(url, new URL('/', base)))).status, 200);
  }
});
test('a name is optional at registration and the last sign-in is shown', async () => {
  const c = client();
  const { body } = await c('/auth/code', { email: 'neha.iyer@example.org' });
  assert.equal((await c('/auth/verify', { email: 'neha.iyer@example.org', code: body.demo_code })).status, 200);
  assert.equal((await c('/meta')).body.me.name, 'Neha Iyer');
  await as(c, 'employee'); assert.equal((await c('/meta')).body.me.last_login, null);
  await as(c, 'employee'); assert.ok((await c('/meta')).body.me.last_login > 0);
});
test('every checklist document explains itself and new optional ones can be ticked', async () => {
  const c = client(); await as(c, 'employee');
  const docs = async () => (await c('/state')).body.apps.find(a => a.code === 'VL-1041').documents;
  assert.ok((await docs()).every(d => d.note));
  for (const k of ['ppcopy', 'deposits', 'aadhaar']) assert.equal((await c(`/apps/VL-1041/docs/${k}/tick`, { on: true })).status, 200);
  assert.ok((await docs()).filter(d => ['ppcopy', 'deposits', 'aadhaar'].includes(d.key)).every(d => d.supplied && !d.required));
});

const local = async fn => { config.localUrl = `http://127.0.0.1:${fake.address().port}`; seen.length = 0; try { await fn(); } finally { config.localUrl = ''; } };
const say = (c, text) => finish(c, c('/copilot', { messages: [{ role: 'user', text }] }));
test('open model: exact rules answer first, and the model fills what they miss', () => local(async () => {
  const c = client(); await as(c, 'employee');
  let r = await say(c, 'Frankfurt, 12 to 18 March, supplier audit');
  assert.equal(r.mode, 'rules'); assert.equal(r.result.draft.country, 'DE'); assert.equal(seen.length, 0, 'the model is not needed');
  reply = (b, auth) => { assert.equal(auth, 'Bearer k'); assert.ok(b.grammar); return 'trip|JP|02-03|02-09|work|Business'; };
  r = await say(c, 'off to the snow festival near Otaru on Feb 3rd and home by the 9th for a client');
  assert.equal(r.mode, 'ai'); assert.equal(r.result.draft.country, 'JP'); assert.match(r.result.draft.from_date, /^20\d\d-02-03$/); assert.match(r.result.draft.to_date, /-02-09$/);
  reply = () => 'trip|XX|05-03|05-08|work|Business';
  assert.match((await say(c, 'visiting Brazil in May 3 to 8')).result.text, /could not match/);
}));
test('open model: a document it reads is still compared by rules', () => local(async () => {
  const c = client(); await as(c, 'employee');
  reply = () => 'ANANYA RAO|Z0009999|2031-04-11';
  const r = await finish(c, c('/apps/VL-1041/docs/passport/file', { image: jpg, media: 'image/jpeg' }));
  assert.equal(r.mode, 'ai'); assert.match(r.result.text, /Passport number/);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(400, 7)]).toString('base64');
  assert.equal((await finish(c, c('/apps/VL-1041/docs/bank/file', { image: pdf, media: 'application/pdf' }))).mode, 'rules');
}));
test('open model: when it is down or answers nonsense, rules finish the job', () => local(async () => {
  const c = client(); await as(c, 'coordinator');
  for (const bad of [{ status: 503 }, 'nonsense']) {
    reply = () => bad;
    const r = await finish(c, c('/report', { question: 'anything odd in Japan' }));
    assert.equal(r.state, 'done'); assert.equal(r.result.filters.country, 'JP');
  }
}));
