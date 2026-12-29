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
  process.env.DEMO_SHARED = '0'; // a private sample company for each test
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
  const call = async (path, body, headers = {}) => {
    const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
  call.cookie = () => cookie;
  return call;
}
const as = async (c, role) => assert.equal((await c('/auth/enter', { role })).status, 200);
const finish = async (c, p) => {
  const s = await p; assert.equal(s.status, 200, JSON.stringify(s.body));
  for (let i = 0; i < 100; i++) { const r = (await c(`/runs/${s.body.run}`)).body; if (r.state !== 'running') return r; await new Promise(x => setTimeout(x, 30)); }
  assert.fail('run did not finish');
};

test('everything but sign-in needs a session, and other sites cannot write', async () => {
  const c = client();
  for (const p of ['/state', '/profile', '/runs/x', '/apps/VV-1041/slots']) assert.equal((await c(p)).status, 401);
  assert.equal((await c('/auth/enter', { role: 'admin' }, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await c('/auth/enter', { role: '__proto__' })).status, 422);
});
test('each role sees only its own rows', async () => {
  const c = client(), codes = async () => (await c('/state')).body.apps.map(a => a.code);
  await as(c, 'employee'); assert.deepEqual((await codes()).sort(), ['VV-1036', 'VV-1041']);
  await as(c, 'manager'); assert.ok(!(await codes()).includes('VV-1036'), 'personal trips stay private');
  await as(c, 'coordinator'); assert.ok(!(await codes()).includes('VV-1036'));
  await as(c, 'admin'); assert.equal((await codes()).length, 11);
});
test('one workspace cannot reach another', async () => {
  const a = client(), b = client();
  await as(a, 'admin'); await as(b, 'admin');
  const { run } = (await a('/apps/VV-1041/agent', {})).body;
  assert.equal((await b(`/runs/${run}`)).status, 404);
  await finish(a, Promise.resolve({ status: 200, body: { run } }));
  const p = (await a('/state')).body.proposals[0];
  assert.equal((await b(`/proposals/${p.id}`, { accept: true })).status, 404);
});
test('roles cannot act outside their powers', async () => {
  const c = client(); await as(c, 'employee');
  const no = async (p, b) => { const s = (await c(p, b)).status; assert.ok([403, 404, 422].includes(s), `${p} gave ${s}`); };
  await no('/apps/VV-1041/status', { status: 'Documents in order' }); await no('/apps/VV-1041/docs/photo/verify', { on: true });
  await no('/apps/VV-1042/decide', { ok: true }); await no('/apps/VV-1041/delete', {}); await no('/apps/VV-1041/agent', {}); await no('/settings', { slot: 'auto' }); await no('/profile?user=1'); await no('/report', { question: 'all trips' });
  await as(c, 'manager'); await no('/apps/VV-1043/decide', { ok: true });
  await as(c, 'coordinator'); assert.equal((await c('/apps/VV-1041/delete', {})).status, 422, 'approved trips cannot be deleted');
});
test('unanswered requests escalate after 24 hours', async () => {
  const c = client(); await as(c, 'manager');
  const get = async () => (await c('/state')).body.apps.find(a => a.code === 'VV-1042');
  assert.equal((await get()).approver_role, 'manager');
  await c('/clock', {}); assert.equal((await get()).approver_role, 'coordinator');
  assert.equal((await c('/apps/VV-1042/decide', { ok: true })).status, 403);
  await as(c, 'coordinator');
  const two = await Promise.all([c('/apps/VV-1042/decide', { ok: true }), c('/apps/VV-1042/decide', { ok: false, note: 'No budget' })]);
  assert.deepEqual(two.map(r => r.status).sort(), [200, 422], 'only one decision wins');
});
test('passport numbers are encrypted in the database', async () => {
  const c = client(); await as(c, 'employee');
  await finish(c, c('/apps/VV-1041/letter', {}));
  await finish(c, c('/apps/VV-1041/docs/passport/file', { image: jpg, media: 'image/jpeg', specimen: 'error' }));
  const p = (await c('/profile')).body.passport;
  assert.match(p, /^Z\d{7}$/);
  const dump = JSON.stringify([await db.q('SELECT * FROM users'), await db.q('SELECT * FROM applications'), await db.q('SELECT * FROM documents'), await db.q('SELECT * FROM events'), await db.q('SELECT * FROM emails'), await db.q('SELECT * FROM proposals'), await db.q('SELECT * FROM runs')]);
  assert.ok(!dump.includes(p));
});
const PASS = 'long enough 1';
const signUp = async (c, b) => { const r = await c('/auth/register', { password: PASS, agree: true, ...b }); assert.equal(r.status, 200, JSON.stringify(r.body)); return c('/auth/verify', { email: b.email, code: r.body.demo_code }); };
let seq = Date.now();
const company = async () => { const d = `firm${++seq}.example.org`, c = client(); assert.equal((await signUp(c, { kind: 'company', name: 'Nila Das', email: `nila@${d}`, company: 'Firm Ltd' })).status, 200); return { c, d, list: async () => (await c('/people')).body }; };
test('a company registers, and its account lasts in any browser', async () => {
  const { c, d } = await company();
  assert.equal((await c('/meta')).body.me.role, 'coordinator'); assert.equal((await c('/meta')).body.demo, false);
  assert.equal((await c('/state')).body.apps.length, 0);
  const other = client();
  assert.equal((await other('/auth/login', { email: `nila@${d}`, password: 'wrong password' })).status, 422);
  assert.equal((await other('/auth/login', { email: `nila@${d}`, password: PASS })).status, 200);
  assert.equal((await other('/meta')).body.me.name, 'Nila Das');
  assert.equal((await client()('/auth/register', { kind: 'company', name: 'X Y', email: 'x@gmail.com', company: 'X', password: PASS, agree: true })).status, 422, 'no public mailboxes');
  assert.equal((await client()('/auth/register', { kind: 'company', name: 'Nila', email: `nila@${d}`, company: 'Again', password: PASS, agree: true })).status, 422, 'one account for each email');
  for (let i = 0; i < 8; i++) await other('/auth/login', { email: `nila@${d}`, password: 'wrong password' });
  assert.equal((await other('/auth/login', { email: `nila@${d}`, password: PASS })).status, 429, 'guessing locks the account');
});
test('only people the company knows can join', async () => {
  const { c, d, list } = await company(), { join_code } = (await list()).companies[0], j = client();
  const bad = async b => assert.equal((await client()('/auth/register', { kind: 'join', name: 'Ravi K', password: PASS, agree: true, ...b })).status, 422);
  await bad({ email: `ravi@${d}`, code: 'NOPE1234' }); await bad({ email: 'ravi@elsewhere.org', code: join_code });
  const code = (await j('/auth/register', { kind: 'join', name: 'Ravi K', email: `ravi@${d}`, code: join_code, password: PASS, agree: true })).body.demo_code;
  assert.equal((await j('/auth/verify', { email: `ravi@${d}`, code: '000000' })).status, 422);
  assert.equal((await j('/auth/verify', { email: `ravi@${d}`, code })).status, 200);
  assert.equal((await j('/meta')).body.me.role, 'employee');
  assert.equal((await j('/auth/verify', { email: `ravi@${d}`, code })).status, 422, 'codes work once');
  assert.equal((await j('/people')).status, 403);
  assert.equal((await j('/auth/enter', { user: 1 })).status, 403, 'only the owner may look around as others');
  // A manager is invited by name. The company code cannot claim that place.
  const add = (await c('/people', { name: 'Tara M', email: `tara@${d}`, role: 'manager', company: 'Firm Ltd', dept: 'Sales', cost_code: 'T-1' })).body;
  await bad({ email: `tara@${d}`, code: join_code }); await bad({ email: `ravi2@${d}`, code: add.invite });
  const t = client(); assert.equal((await signUp(t, { kind: 'join', name: 'Tara M', email: `tara@${d}`, code: add.invite })).status, 200);
  assert.equal((await t('/meta')).body.me.role, 'manager');
  const ravi = (await list()).people.find(p => p.name === 'Ravi K');
  await c(`/people/${ravi.id}/active`, { on: false });
  assert.equal((await j('/state')).status, 401, 'leavers are signed out');
  assert.equal((await client()('/auth/login', { email: `ravi@${d}`, password: PASS })).status, 422);
  const me = (await list()).people.find(p => p.role === 'coordinator');
  assert.equal((await c('/people', { ...me, role: 'employee' })).status, 422, 'the last coordinator stays');
});
const day = n => new Date(Date.now() + 5.5 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const person = (n, x = {}) => ({ kind: 'Adult', passport: `Z000${n}`, issue: '2021-01-01', expiry: '2035-01-01', pan: 'SAMPL1234X', dob: '1990-01-01', gender: 'Female', marital: 'Single', ...x });
const trip = x => ({ type: 'Official', country: 'DE', visa_type: 'Business', entry: 'Single', state: 'Kerala', from_date: day(60), to_date: day(65), purpose: 'Meetings', consent: true, contact: { mobile: '+91 0000055501', email: 'a@example.com', address: '1 Sample Street' }, travellers: [person('9001')], pay_mode: 'Online', ...x });
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 3)]).toString('base64');
test('a group trip: each traveller sees only their own papers', async () => {
  const c = client(); await as(c, 'coordinator');
  const p = (await c('/state')).body.people, id = n => p.find(x => x.name.startsWith(n)).id;
  const b = trip({ for_user: id('Ananya'), travellers: [person('9101'), person('9102', { user: id('Kabir') })] });
  assert.equal((await c('/apps', { ...b, travellers: [person('9101'), person('9102')] })).status, 422, 'every traveller is a named employee');
  const { code } = (await c('/apps', b)).body; assert.ok(code);
  const all = (await c('/state')).body.apps.find(a => a.code === code); assert.equal(all.traveller_count, 2); assert.equal(all.fees.travellers, 2);
  await as(c, 'employee'); const { code: no } = (await c('/apps', trip({ travellers: [person('9101'), person('9103', { user: id('Kabir') })] }))).body; assert.equal(no, undefined, 'employees apply for themselves');
  const q = await db.one("SELECT u.id, u.ws FROM users u JOIN applications a ON a.ws=u.ws WHERE a.code=? AND u.name='Kabir Khan' ORDER BY a.id DESC", [code]);
  const S = await import('../src/service.js'), a = await S.getApp({ id: q.id, role: 'employee', name: 'Kabir Khan' }, await S.loadWs(q.ws), code);
  assert.match(a.travellers[0].passport, /^••••/); assert.equal(a.travellers[1].passport, 'Z0009102');
  assert.ok(a.documents.every(d => d.traveller !== 0)); assert.equal(a.contact.address, undefined);
});
test('files are kept encrypted, open for the team, and never for a manager', async () => {
  const c = client(); await as(c, 'employee');
  await finish(c, c('/apps/VV-1041/docs/photo/file', { image: png, media: 'image/png' }));
  const row = await db.one("SELECT data FROM files ORDER BY at DESC LIMIT 1"); assert.ok(!row.data.includes(Buffer.from('89504e47', 'hex')));
  const get = async () => (await fetch(`${base}/apps/VV-1041/docs/photo/file`, { headers: { cookie: c.cookie() } }));
  let r = await get(); assert.equal(r.status, 200); assert.equal(Buffer.from(await r.arrayBuffer()).toString('base64'), png); assert.match(r.headers.get('content-security-policy'), /sandbox/);
  await as(c, 'manager'); assert.equal((await get()).status, 403); await as(c, 'coordinator'); assert.equal((await get()).status, 403);
  await as(c, 'admin'); assert.equal((await get()).status, 200);
  assert.ok((await c('/state')).body.events.some(e => /Opened the file/.test(e.text)));
});
test('papers from an earlier trip are used again, and only for the same person', async () => {
  const c = client(); await as(c, 'employee');
  const p = (await c('/profile')).body, mine = person('', { passport: p.passport, issue: p.issue, expiry: p.expiry, pan: p.pan, dob: p.dob });
  const { code } = (await c('/apps', trip({ country: 'JP', type: 'Personal', visa_type: 'Tourist', travellers: [{ ...mine, name: 'Ananya Rao' }] }))).body;
  const d = (await c('/state')).body.apps.find(a => a.code === code).documents;
  assert.equal(d.find(x => x.key === 'passport').source, 'From VV-1036'); assert.ok(!d.find(x => x.key === 'ticket').supplied);
  assert.ok(d.find(x => x.key === 'form').supplied, 'we prepare the form');
  await as(c, 'coordinator'); const kabir = (await c('/state')).body.people.find(x => x.name === 'Kabir Khan').id;
  const { code: other } = (await c('/apps', trip({ for_user: kabir, travellers: [mine] }))).body;
  assert.ok((await c('/state')).body.apps.find(a => a.code === other).documents.every(x => !/^From/.test(x.source || '')), 'typing a passport number does not open its files');
});
test('a manager can answer from the email, once, without signing in', async () => {
  const c = client(), out = client(); await as(c, 'manager');
  await as(c, 'employee'); const { code } = (await c('/apps', trip())).body;
  const mail = async () => (await c('/state')).body.emails.find(x => x.app_code === code && /approve/.test(x.subject))?.body;
  await as(c, 'admin'); assert.doesNotMatch(await mail(), /#decide/, 'nobody else gets the link');
  await as(c, 'manager'); const token = (await mail()).match(/#decide-(\S+)/)[1];
  assert.equal((await out(`/link/${token}x`)).status, 404); assert.equal((await out(`/link/${token}`)).body.mine, true);
  assert.equal((await out(`/link/${token}`, { ok: true })).status, 200); assert.equal((await out(`/link/${token}`, { ok: false, note: 'changed' })).status, 422);
  assert.equal((await c('/state')).body.apps.find(a => a.code === code).approval, 'Approved');
});
test('pickup, receipt, refusal, return and refund', async () => {
  const c = client(); await as(c, 'employee');
  const sunday = [...Array(14).keys()].map(i => day(i + 2)).find(x => new Date(x).getUTCDay() === 0), ok = [...Array(14).keys()].map(i => day(i + 2)).find(x => new Date(x).getUTCDay() === 3);
  assert.equal((await c('/apps/VV-1041/pickup', { date: sunday, window: '9 to 12', address: '1 Sample Street' })).status, 422);
  assert.equal((await c('/apps/VV-1041/pickup', { date: ok, window: '9 to 12', address: '1 Sample Street' })).status, 200);
  assert.equal((await c('/apps/VV-1041/courier', { leg: 'pickup' })).status, 403);
  assert.ok(!JSON.stringify(await db.q('SELECT courier FROM applications')).includes('1 Sample Street'));
  await as(c, 'admin'); await c('/apps/VV-1041/courier', { leg: 'pickup' }); await c('/apps/VV-1041/courier', { leg: 'pickup' });
  await as(c, 'employee'); let s = (await c('/state')).body;
  assert.ok(s.emails.some(m => /have arrived/.test(m.subject))); assert.ok(s.emails.some(m => m.channel === 'sms'));
  await as(c, 'admin'); await c('/apps/VV-1038/status', { status: 'Collected from consulate' });
  assert.equal((await c('/apps/VV-1038/status', { status: 'Visa rejected' })).status, 422, 'a refusal needs its reason');
  assert.equal((await c('/apps/VV-1038/status', { status: 'Visa rejected', refusal: 'funds' })).status, 200);
  for (let i = 0; i < 3; i++) assert.equal((await c('/apps/VV-1038/courier', { leg: 'delivery' })).status, 200);
  assert.equal((await c('/state')).body.apps.find(a => a.code === 'VV-1038').visa_status, 'Passport delivered');
  await as(c, 'employee');
  const { code } = (await c('/apps', trip({ country: 'SG', type: 'Personal', visa_type: 'Tourist', travellers: [person('9300', { name: 'Ananya Rao' })] }))).body;
  assert.equal((await c(`/apps/${code}/cancel`, { reason: '' })).status, 422); assert.equal((await c(`/apps/${code}/cancel`, { reason: 'Plans changed' })).status, 200);
  assert.equal((await c(`/apps/${code}/docs/photo/tick`, { on: true })).status, 422);
  assert.equal((await c(`/apps/${code}/refund`, { ok: true, ref: 'NEFT 1' })).status, 403);
  await as(c, 'admin'); assert.equal((await c(`/apps/${code}/refund`, { ok: true, ref: 'NEFT 1' })).status, 200); assert.equal((await c(`/apps/${code}/refund`, { ok: true, ref: 'NEFT 1' })).status, 422);
});
test('people can see, and ask us to delete, what we hold', async () => {
  const c = client(); await as(c, 'employee');
  const d = (await c('/my-data')).body; assert.match(d.identity.passport, /^Z/); assert.ok(d.applications.length);
  const { id } = (await c('/requests', { kind: 'deletion' })).body; assert.equal((await c('/requests', { kind: 'deletion' })).status, 422);
  assert.equal((await c(`/requests/${id}`, { reply: 'Done for you', erase: true })).status, 403);
  await as(c, 'admin'); assert.equal((await c(`/requests/${id}`, { reply: 'Done for you', erase: true })).status, 422, 'an open trip blocks it');
  await c('/apps/VV-1041/cancel', { reason: 'Deleting my data' });
  assert.equal((await c(`/requests/${id}`, { reply: 'Done for you', erase: true })).status, 200);
  await as(c, 'employee'); const e = (await c('/my-data')).body; assert.equal(e.identity, null); assert.equal(e.applications.length, 0);
});
test('a travel agent applies for clients, on screen and by key', async () => {
  const c = client(); await as(c, 'agent');
  assert.deepEqual((await c('/state')).body.apps.map(a => a.code), ['VV-1033']); assert.equal((await c('/people')).status, 403);
  const { key } = (await c('/keys', { name: 'Our site' })).body, x = (p, b) => client()(p, b, { authorization: `Bearer ${key}` });
  assert.equal((await client()('/v1/countries')).status, 401); assert.equal((await x('/v1/countries')).body.length, 21);
  const l = (await x('/v1/requirements', { country: 'VN', type: 'Personal' })).body.documents.filter(d => d.required).map(d => d.key); assert.deepEqual(l, ['passport', 'photo']);
  const made = await x('/v1/applications', trip({ country: 'VN', visa_type: 'Tourist', travellers: [person('9400', { name: 'Omar Said' })] })); assert.equal(made.status, 201, JSON.stringify(made.body)); assert.equal(made.body.traveller, 'Omar Said');
  assert.equal((await x('/v1/applications')).body.length, 2); assert.equal((await x('/v1/applications/VV-1041')).status, 404);
  const k = (await c('/keys')).body[0]; await c(`/keys/${k.id}/remove`, {}); assert.equal((await x('/v1/countries')).status, 401);
});
test('online payment counts only with the provider signature', async () => {
  const { c } = await company(), crypto = await import('node:crypto');
  const pay = http.createServer((req, res) => { assert.match(req.headers.authorization, /^Basic /); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'plink_1x' + seq, short_url: 'https://rzp.example/x' })); }).listen(0);
  config.razorpay = { id: 'k', secret: 's', url: `http://127.0.0.1:${pay.address().port}` };
  try {
    const { code } = (await c('/apps', trip({ country: 'SG', type: 'Personal', visa_type: 'Tourist', travellers: [person('9500', { name: 'Nila Das' })] }))).body, paid = async () => Boolean((await c('/state')).body.apps.find(a => a.code === code).paid_at);
    assert.equal(await paid(), false); assert.equal((await c(`/apps/${code}/pay`, {})).body.url, 'https://rzp.example/x');
    const go = async sig => fetch(`${base}/pay/return?razorpay_payment_link_id=plink_1x${seq}&razorpay_payment_link_reference_id=r&razorpay_payment_link_status=paid&razorpay_payment_id=pay_1&razorpay_signature=${sig}`, { redirect: 'manual' });
    await go('0'.repeat(64)); assert.equal(await paid(), false);
    await go(crypto.createHmac('sha256', 's').update(`plink_1x${seq}|r|paid|pay_1`).digest('hex')); assert.equal(await paid(), true);
  } finally { config.razorpay = { id: '', secret: '', url: '' }; pay.close(); pay.closeAllConnections(); }
});

const live = async fn => { process.env.ANTHROPIC_API_KEY = 'test'; seen.length = 0; try { await fn(); } finally { delete process.env.ANTHROPIC_API_KEY; } };

test('live document check compares what the model read', () => live(async () => {
  const c = client(); await as(c, 'employee');
  reply = () => text(JSON.stringify({ name: 'Ananya Rao', passport_number: 'Z9999999', expiry_date: '2031-04-11' }));
  const r = await finish(c, c('/apps/VV-1041/docs/passport/file', { image: jpg, media: 'image/jpeg' }));
  assert.equal(r.mode, 'ai'); assert.match(r.result.text, /ends 9999/);
  assert.equal(seen[0].messages[0].content[0].source.media_type, 'image/jpeg');
  assert.equal(seen[0].output_config.format.type, 'json_schema');
  assert.equal((await c('/apps/VV-1041/docs/passport/file', { image: jpg, media: 'application/pdf' })).status, 422, 'file type is checked');
}));
test('live copilot fills in the application but cannot submit', () => live(async () => {
  const c = client(); await as(c, 'employee');
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  reply = b => b.messages.length === 1 ? use(['my_cases', {}], ['fill_trip', { country: 'FR', from_date: d(50), to_date: d(54), trip_type: 'Official', visa_type: 'Business', entry: 'Single', purpose: 'Pitch' }], ['submit_application', {}]) : text('Your draft is ready.');
  const r = await finish(c, c('/copilot', { messages: [{ role: 'user', text: 'Paris please' }] }));
  assert.equal(r.result.ready.country, 'FR'); assert.match(r.result.text, /complete. Check it once and agree/);
  const results = seen[1].messages[2].content; assert.equal(results.length, 3); assert.equal(results[2].is_error, true);
  assert.equal((await c('/state')).body.apps.length, 2, 'nothing was submitted');
}));
test('live case agent cannot pass the human gate', () => live(async () => {
  const c = client(); await as(c, 'admin');
  reply = b => b.messages.length === 1 ? use(['suggest_status', { status: 'Submitted to consulate', reason: 'x' }], ['suggest_status', { status: 'Documents in order', reason: 'x' }], ['suggest_reminder', { message: 'Hello Ananya, please replace your travel insurance.' }]) : text('Reminder suggested.');
  await finish(c, c('/apps/VV-1041/agent', {}));
  const [a, b, m] = seen[1].messages[2].content;
  assert.ok(a.is_error && b.is_error && !m.is_error);
  const s = (await c('/state')).body; assert.equal(s.proposals.length, 1);
  assert.equal(s.apps.find(x => x.code === 'VV-1041').visa_status, 'Data mismatch');
}));
test('when the AI is down the built-in rules finish the job', () => live(async () => {
  const c = client(); await as(c, 'employee');
  reply = () => ({ status: 500 });
  const r = await finish(c, c('/apps/VV-1041/letter', {}));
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
test('the last sign-in is shown', async () => {
  const c = client();
  await as(c, 'employee'); assert.equal((await c('/meta')).body.me.last_login, null);
  await as(c, 'employee'); assert.ok((await c('/meta')).body.me.last_login > 0);
});
test('every checklist document explains itself and new optional ones can be ticked', async () => {
  const c = client(); await as(c, 'employee');
  const docs = async () => (await c('/state')).body.apps.find(a => a.code === 'VV-1041').documents;
  assert.ok((await docs()).every(d => d.note));
  for (const k of ['address', 'deposits', 'aadhaar']) assert.equal((await c(`/apps/VV-1041/docs/${k}/tick`, { on: true })).status, 200);
  assert.ok((await docs()).filter(d => ['address', 'deposits', 'aadhaar'].includes(d.key)).every(d => d.supplied && !d.required));
});

const local = async fn => { config.localUrl = `http://127.0.0.1:${fake.address().port}`; seen.length = 0; try { await fn(); } finally { config.localUrl = ''; } };
const say = (c, text) => finish(c, c('/copilot', { messages: [{ role: 'user', text }] }));
test('open model: exact rules answer first, and the model fills what they miss', () => local(async () => {
  const c = client(); await as(c, 'employee');
  let r = await say(c, 'Frankfurt, 12 to 18 March, supplier audit');
  assert.equal(r.mode, 'rules'); assert.equal(r.result.ready.country, 'DE'); assert.equal(seen.length, 0, 'the model is not needed');
  reply = (b, auth) => { assert.equal(auth, 'Bearer k'); assert.ok(b.grammar); return 'trip|JP|02-03|02-09|work|Business'; };
  r = await say(c, 'off to the snow festival near Otaru on Feb 3rd and home by the 9th for a client');
  assert.equal(r.mode, 'ai'); assert.equal(r.result.trip.country, 'JP'); assert.match(r.result.trip.from_date, /^20\d\d-02-03$/); assert.match(r.result.trip.to_date, /-02-09$/);
  reply = () => 'trip|XX|05-03|05-08|work|Business';
  assert.match((await say(c, 'visiting Brazil in May 3 to 8')).result.text, /could not match/);
}));
test('open model: a document it reads is still compared by rules', () => local(async () => {
  const c = client(); await as(c, 'employee');
  reply = () => 'ANANYA RAO|Z0009999|2031-04-11';
  const r = await finish(c, c('/apps/VV-1041/docs/passport/file', { image: jpg, media: 'image/jpeg' }));
  assert.equal(r.mode, 'ai'); assert.match(r.result.text, /Passport number/);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(400, 7)]).toString('base64');
  assert.equal((await finish(c, c('/apps/VV-1041/docs/bank/file', { image: pdf, media: 'application/pdf' }))).mode, 'rules');
}));
test('open model: when it is down or answers nonsense, rules finish the job', () => local(async () => {
  const c = client(); await as(c, 'coordinator');
  for (const bad of [{ status: 503 }, 'nonsense']) {
    reply = () => bad;
    const r = await finish(c, c('/report', { question: 'anything odd in Japan' }));
    assert.equal(r.state, 'done'); assert.equal(r.result.filters.country, 'JP');
  }
}));

// The shared demo, the copilot that sends the application, and messages that really leave
const shared = async fn => { config.sharedDemo = true; await db.q('DELETE FROM workspaces WHERE shared=1'); try { await fn(); } finally { config.sharedDemo = false; } };
test('two devices in the demo see the same trips, history and people', () => shared(async () => {
  const a = client(), b = client(); await Promise.all([as(a, 'employee'), as(b, 'employee')]);
  assert.equal((await db.q('SELECT id FROM workspaces WHERE shared=1')).length, 1, 'two first visitors make one company');
  const before = (await b('/pulse')).body; assert.equal(before.online[0].n, 2);
  const { code } = (await a('/apps/auto', { trip: { country: 'DE', from_date: day(60), to_date: day(64), purpose: 'Client meeting' }, consent: true })).body;
  const after = (await b('/pulse')).body; assert.ok(after.rev > before.rev, 'the other device hears about it');
  const s = (await b('/state')).body; assert.ok(s.apps.some(x => x.code === code)); assert.ok(s.events.some(e => e.app_code === code)); assert.ok(s.live.some(e => e.app_code === code && e.open));
  await as(b, 'manager'); assert.equal((await b(`/apps/${code}/decide`, { ok: true })).status, 200);
  assert.equal((await a('/state')).body.apps.find(x => x.code === code).approval, 'Approved');
  await as(a, 'employee'); assert.ok((await a('/state')).body.apps.some(x => x.code === code), 'it is still there after coming back');
  assert.equal((await a('/reset', {})).status, 409, 'nobody sweeps it away while another device is in it');
}));
test('in the shared demo a file and what was read from it stay with one device', () => shared(async () => {
  const a = client(), b = client(); await as(a, 'employee'); await as(b, 'employee');
  await local(async () => {
    reply = () => 'Real Person|2026-01-01|2026-01-02|100';
    const { body } = await a('/apps/VV-1041/docs/insurance/file', { image: jpg, media: 'image/jpeg' }); let r;
    do { await new Promise(x => setTimeout(x, 30)); r = (await a(`/runs/${body.run}`)).body; } while (r.state === 'running');
    assert.equal(r.state, 'done'); assert.equal((await b(`/runs/${body.run}`)).status, 404);
  });
  assert.equal((await a('/apps/VV-1041/docs/insurance/file', undefined).catch(() => ({ status: 200 }))).status, 200);
  const seenBy = async c => (await c('/state')).body.apps.find(x => x.code === 'VV-1041').documents.find(d => d.key === 'insurance');
  assert.match(JSON.stringify(await seenBy(a)), /Real Person/); const other = await seenBy(b);
  assert.doesNotMatch(JSON.stringify(other), /Real Person/); assert.equal(other.has_file, false); assert.ok(other.findings.length);
  assert.equal((await b('/apps/VV-1041/docs/insurance/file')).status, 404);
}));
test('the sample people in the shared demo cannot be switched off or changed', () => shared(async () => {
  const c = client(); await as(c, 'coordinator');
  const p = (await c('/people')).body.people.find(x => x.role === 'manager');
  assert.equal((await c(`/people/${p.id}/active`, { on: false })).status, 422); assert.equal((await c('/people', { ...p, name: 'Someone Else' })).status, 422);
}));
test('the copilot asks only for what it does not know, and sends only after agreement', async () => {
  const c = client(); await as(c, 'employee');
  const talk = async (text, trip) => (await finish(c, c('/copilot', { messages: [{ role: 'user', text }], trip }))).result;
  let r = await talk('I need to go to Dubai'); assert.equal(r.ask.key, 'dates');
  r = await talk(`${day(50)} to ${day(54)}`, r.trip); assert.equal(r.ask.key, 'purpose');
  r = await talk('Client meeting', r.trip); assert.equal(r.ask.key, 'history'); assert.equal(r.trip.purpose, 'Client meeting');
  r = await talk('Neither', r.trip); assert.equal(r.ready.country, 'AE'); assert.equal(r.ready.approver, 'Vikram Sethi');
  assert.doesNotMatch(JSON.stringify(r), /Z000\d{4}/, 'no passport number goes to the chat');
  assert.equal((await c('/apps/auto', { trip: r.trip })).status, 403, 'no agreement, no application');
  const { code } = (await c('/apps/auto', { trip: r.trip, consent: true })).body;
  assert.equal((await c(`/apps/${code}/finish`, {})).status, 422, 'the copilot cannot pass the manager');
  const m = client(); await as(m, 'manager');
  await as(c, 'manager'); await c(`/apps/${code}/decide`, { ok: true }); await as(c, 'employee');
  const f = await finish(c, c(`/apps/${code}/finish`, {})); assert.ok(f.result.done, f.result.text);
  const a = (await c('/state')).body.apps.find(x => x.code === code); assert.ok(a.checklist_at); assert.equal(a.visa_status, 'Pending', 'the visa team still checks');
});
test('the copilot applies for personal trips, for others and for clients, and never for outsiders', async () => {
  const c = client(); await as(c, 'employee');
  const talk = async (text, trip) => (await finish(c, c('/copilot', { messages: [{ role: 'user', text }], trip }))).result;
  let r = await talk(`Holiday in Japan, ${day(60)} to ${day(66)}`); assert.equal(r.ready.type, 'Personal'); assert.equal(r.ready.approver, null);
  assert.equal((await c('/copilot/plan', { trip: { ...r.trip, for_user: 1 } })).body.trip.for_user, 0, 'an employee cannot apply for others');
  await as(c, 'coordinator'); r = await talk(`Send Divya to London ${day(60)} to ${day(63)} for a design review`); assert.equal(r.ready?.traveller, 'Divya Menon', JSON.stringify(r));
  await as(c, 'agent'); r = await talk(`Singapore ${day(60)} to ${day(63)} holiday`); assert.equal(r.ask.key, 'client');
  r = await talk('Farah Ali', r.trip); assert.equal(r.ready.traveller, 'Farah Ali');
  await as(c, 'manager'); r = await talk('What is waiting for me?'); assert.equal(r.actions[0].a, 'approve');
});
test('someone who stops partway hears what is left, once', async () => {
  const c = client(); await as(c, 'employee');
  const count = async () => (await c('/state')).body.emails.filter(m => /has not moved for a day/.test(m.body)).length;
  await c('/clock', {}); assert.equal(await count(), 1); await c('/clock', {}); assert.equal(await count(), 1, 'it does not nag');
});
test('demo emails leave only for a mailbox its owner has confirmed, and stop on request', () => shared(async () => {
  const out = [], box = http.createServer(async (req, res) => { let s = ''; for await (const x of req) s += x; if (s) out.push({ url: req.url, auth: req.headers.authorization, ...JSON.parse(s) }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: { mailboxes: [{ resourceId: 'ACx', address: 'a@b.example' }] } })); });
  await new Promise(r => box.listen(0, r)); Object.assign(config.mail, { key: 'mk', api: `http://127.0.0.1:${box.address().port}` });
  const { deliver } = await import('../src/follow.js');
  try {
    const m = client(), e = client(); await as(m, 'manager'); await as(e, 'employee');
    assert.equal((await m('/follow', { email: 'Visitor@Example.com' })).status, 200);
    assert.equal(out[0].url, '/mailboxes/ACx/send'); assert.equal(out[0].auth, 'Bearer mk'); assert.deepEqual(out[0].to, ['visitor@example.com']);
    const apply = () => e('/apps/auto', { trip: { country: 'DE', from_date: day(60), to_date: day(64), purpose: 'Client meeting' }, consent: true });
    await apply(); await deliver(); assert.equal(out.length, 1, 'nothing before the code');
    assert.equal((await m('/follow/confirm', { code: '000000' })).status, 422);
    assert.equal((await m('/follow/confirm', { code: out[0].text.match(/\d{6}/)[0] })).status, 200);
    await apply(); await deliver(); await deliver(); assert.equal(out.length, 2, 'one email, once');
    const token = out[1].text.match(/#decide-(\S+)/)[1]; assert.equal((await client()(`/link/${token}`, { ok: true })).status, 200, 'the link in the real email approves the trip');
    await m('/follow/stop', {}); await apply(); await deliver(); assert.equal(out.length, 2);
  } finally { config.mail.key = ''; config.mail.api = ''; box.close(); box.closeAllConnections(); }
}));
