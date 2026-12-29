const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nice = v => esc(v).replace(/\b\d{4}-\d\d-\d\d\b/g, d => day(d));
const inr = n => `₹${Number(n).toLocaleString('en-IN')}`;
const day = s => (s ? new Date(`${s}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replaceAll(' ', '\u00a0') : '');
const when = ms => new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const plusDays = (s, n) => new Date(Date.parse(s) + n * 864e5).toISOString().slice(0, 10);
const ROLE = { employee: 'Employee', manager: 'Reporting manager', coordinator: 'Travel coordinator', admin: 'Visa operations', agent: 'Travel agent' };

/** Destination artwork, one picture per country. The release version keeps browsers from showing an old one. */
const art = (k, c = '') => `<img class="art ${c}" src="art/${esc(k)}.svg${new URL(import.meta.url).search}" alt="">`;
const thumb = k => `<span class="cc">${art(k)}</span>`;
const face = n => `<span class="face" aria-hidden="true">${esc(n.split(' ').map(x => x[0]).join('').slice(0, 2))}</span>`;
/** The picture banner at the top of a page. */
const hero = (k, body, cls = '') => `<div class="hero ${cls}">${art(k)}<div class="ht">${body}</div></div>`;

let M, S;
const U = { chat: [], form: null, step: 0, errors: {}, hist: {}, mis: {}, trace: {}, sort: {}, busy: false };

async function api(path, body) {
  let r;
  try {
    r = await fetch(`/api${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('No connection. Check your internet and try again.'); }
  const d = await r.json().catch(() => ({ error: 'The server did not answer properly. Try again.' }));
  if (!r.ok) {
    if (r.status === 401 && M?.me) { M.me = null; S = null; render(); }
    throw Object.assign(new Error(d.error || 'That did not work.'), { fields: d.fields });
  }
  return d;
}
let tt;
/** "the United Kingdom" reads right in a sentence where "United Kingdom" does not. */
const inThe = n => /^(United|Nether)/.test(n) ? `the ${n}` : n;
const lang = { get: () => { try { return localStorage.getItem('vv-lang') || 'en'; } catch { return U.lang || 'en'; } }, set: v => { U.lang = v; try { localStorage.setItem('vv-lang', v); } catch { /* private window */ } } };
let hindi, watcher;
/** Hindi covers the screens of travellers, managers and travel agents. The visa desk works in English. */
async function speak() {
  const on = lang.get() === 'hi' && !['admin', 'coordinator'].includes(M.me?.role);
  if (!on) { if (watcher) { watcher.disconnect(); watcher = null; document.documentElement.lang = 'en'; render(); } return; }
  if (watcher) return;
  hindi ||= await import(`./hi.js${new URL(import.meta.url).search}`);
  if (watcher) return;
  watcher = new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(hindi.translate)));
  watcher.observe(document.body, { childList: true, subtree: true });
  document.documentElement.lang = 'hi'; hindi.translate(document.body);
}
const langButton = (x = '') => ['admin', 'coordinator'].includes(M.me?.role) ? '' : `<button data-a="lang" data-raw ${x}>${icon('globe')}<span>${lang.get() === 'hi' ? 'English' : 'हिन्दी'}</span></button>`;
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => e.classList.remove('on'), 5000); }
async function refresh() { S = await api('/state'); U.quietUntil = Date.now() + 4000; render(); }
/** Runs one change at a time. Buttons drop a double click; choices (ticks, menus) wait their turn. */
async function act(fn, done, wait) {
  while (wait && U.busy) await sleep(60);
  if (U.busy) return;
  U.busy = true;
  try { await fn(); if (S || M.me) S = await api('/state'); U.quietUntil = Date.now() + 4000; if (done) toast(done); Guide.fails = 0; } catch (e) { toast(e.message); stumble(); } finally { U.busy = false; render(); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Follows an agent run and shows each step as it happens. */
async function follow(key, promise) {
  U.trace[key] = { steps: [], state: 'running' };
  render();
  try {
    const { run } = await promise;
    for (let i = 0; i < 400; i++) {
      const r = await api(`/runs/${run}`);
      U.trace[key] = r;
      if (r.state !== 'running') return r;
      render();
      await sleep(i < 5 ? 350 : 1200);
    }
    throw new Error('This is taking too long. Check back in a minute.');
  } catch (e) { U.trace[key] = { steps: [], state: 'failed', result: { text: e.message } }; return U.trace[key]; }
}
const trace = t => !t ? '' : `<ul class="trace">${t.steps.map(s => `<li><b>${nice(s.title)}</b>${s.detail ? ` <span>${nice(s.detail)}</span>` : ''}</li>`).join('')}${t.state === 'running' ? '<li class="live">Working</li>' : ''}</ul>`;
const by = t => t?.state === 'done' ? `<small>${t.mode === 'ai' ? 'Answered by IntelliAadhi' : 'Answered from the standard rules'}</small>` : '';

const tagOf = s => ({ 'Data mismatch': 'bad', 'Visa rejected': 'bad', Rejected: 'bad', 'Visa approved': 'ok', Approved: 'ok', 'Passport delivered': 'ok', Pending: 'warn' })[s] || '';
const tag = s => `<span class="tag ${tagOf(s)}">${esc(s)}</span>`;
const stage = a => a.cancelled_at ? 'Cancelled' : a.approval === 'Pending' ? 'Waiting for approval' : a.approval === 'Rejected' ? 'Trip rejected' : a.visa_status === 'Pending' ? (a.checklist_at ? 'Visa team checking' : 'Collecting documents') : a.visa_status;
const checklist = a => !['Approved', 'Not required'].includes(a.approval) ? 'Not open yet' : a.checklist_at ? 'Submitted' : 'Open';
const checkCell = a => checklist(a) === 'Open' ? `<a href="#case-${esc(a.code)}">Open</a>` : `<small>${checklist(a)}</small>`;
const masked = p => p ? `${'•'.repeat(4)}${esc(p.slice(-4))}` : '';
const canDecide = a => !a.cancelled_at && a.approval === 'Pending' && a.approver_role === M.me.role && a.owner_id !== M.me.id;
const link = a => `<a href="#case-${esc(a.code)}">${esc(a.code)}</a>`;
const open = a => !a.cancelled_at && a.approval !== 'Rejected' && !['Passport delivered', 'Visa rejected'].includes(a.visa_status);

const ICON = {
  home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z', apply: 'M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7zM14 3v4h4M12 11v6M9 14h6',
  history: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01', track: 'M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  inbox: 'M4 5h16v14H4zM4 7l8 6 8-6', approvals: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 12.2l2.4 2.4 4.6-5', decided: 'M4 5h16v4H4zM6 9v10h12V9M10 13h4',
  reports: 'M5 20V11M12 20V4M19 20v-6', agents: 'M12 4v4M12 16v4M4 12h4M16 12h4M12 9l3 3-3 3-3-3zM6.5 6.5l1.5 1.5M16 16l1.5 1.5M17.5 6.5 16 8M8 16l-1.5 1.5',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8', privacy: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2.2 2.2L15.5 10', keys: 'M8 15.5a4.5 4.5 0 1 1 4.2-6.1L21 9.5v4h-3V16h-3v-2.5h-2.8A4.5 4.5 0 0 1 8 15.5zM8 11h.01',
  play: 'M8 5.5v13l10.5-6.5z', more: 'M5 12h.01M12 12h.01M19 12h.01', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0', globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', desk: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16', go: 'M9 6l6 6-6 6', send: 'M5 12h14M13 6l6 6-6 6', filter: 'M4 6h16M7 12h10M10 18h4', help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2 1-1.2 1.8M12 16.6h.01', print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z', out: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
};
const icon = k => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;
const ring = (n, size = 92) => `<svg class="ring" style="width:${size}px" viewBox="0 0 100 100" role="img" aria-label="File ${n} of 100 ready"><circle cx="50" cy="50" r="43"/><circle class="v" cx="50" cy="50" r="43" pathLength="100" stroke-dasharray="${n} 100"/><text x="50" y="60">${n}</text></svg>`;
const place = a => `<span class="pl">${thumb(a.country)}${esc(a.country_name)}</span>`;
const left = a => { const n = a.readiness.slack; return n < 0 ? `<span class="tag bad">${-n} day${n === -1 ? '' : 's'} late</span>` : `<span class="tag ${n < 7 ? 'warn' : 'ok'}">${n} day${n === 1 ? '' : 's'} to file</span>`; };
/** Compact application rows for phones. The full table takes over on wider screens. */
const rows = (l, extra = () => '') => `<ul class="apps">${l.map(a => `<li><a href="#case-${esc(a.code)}">${thumb(a.country)}<span class="w"><b>${esc(a.country_name)}</b><small>${esc(a.owner)}, ${day(a.from_date)}</small><small>${esc(a.code)}</small>${tag(stage(a))}</span>${icon('go')}</a>${extra(a)}</li>`).join('')}</ul>`;
/** Track page: the same rows, but each one shows its progress instead of opening the case. */
const rowsList = l => `<ul class="todo">${l.map(a => `<li><button data-a="trace" data-v="${esc(a.code)}">${thumb(a.country)}<span class="w"><b>${esc(a.country_name)}</b><small>${esc(a.code)}, ${esc(a.owner)}, ${day(a.from_date)}</small></span>${tag(stage(a))}</button></li>`).join('')}</ul>`;
const both = (l, t, extra) => l.length ? `<div class="wide">${t}</div>${rows(l, extra)}` : t;

function sticker(a, href = true) {
  const t = a.travellers[0], z = (s, n) => s.toUpperCase().replace(/[^A-Z0-9]/g, '<').padEnd(n, '<').slice(0, n);
  const [first, ...rest] = t.name.split(' ');
  const el = href ? 'a' : 'div';
  return `<${el} class="visa" ${href ? `href="#case-${esc(a.code)}"` : ''}><div class="vt">${art(a.country)}<span class="ref">${esc(a.code)}</span><p class="big">${esc(a.country_name)}</p>${tag(stage(a))}</div>
  <dl><div><dt>Traveller</dt><dd>${esc(t.name)}</dd></div><div><dt>From</dt><dd>${day(a.from_date)}</dd></div><div><dt>Until</dt><dd>${day(a.to_date)}</dd></div>
  <div><dt>Type</dt><dd>${esc(a.visa_type)}</dd></div><div><dt>Entries</dt><dd>${esc(a.entry)}</dd></div><div><dt>File ready</dt><dd>${a.readiness.score} of 100</dd></div></dl>
  <p class="mrz" aria-hidden="true">${esc(`V<IND${z(`${rest.join(' ')}<<${first}`, 39)}`)}<br>${esc(z(`${t.passport}<IND${a.from_date.replaceAll('-', '')}${a.code}`, 44))}</p></${el}>`;
}

// Sign in
const inp = (id, name, label, o = {}) => { const e = U.gate?.errors?.[name]; return `<label class="f" ${o.wide ? 'style="grid-column:1/-1"' : ''}><span>${label}</span><input id="${id}" name="${name}" type="${o.type || 'text'}" value="${esc(o.type === 'password' ? '' : U.gate?.v?.[name])}" autocomplete="${o.ac || 'off'}" maxlength="${o.max || 160}" ${o.type === 'password' && o.ac === 'new-password' ? 'minlength="10"' : ''} required ${e ? `aria-invalid="true" aria-describedby="${id}-e"` : ''}>${e ? `<em id="${id}-e">${esc(e)}</em>` : ''}</label>`; };
function gate() {
  const g = U.gate ||= {}, tab = g.tab || 'demo', T = [['demo', 'Try the demo'], ['login', 'Sign in'], ['join', 'Join your company'], ['company', 'Register a company']];
  const agree = `<label class="ck" style="grid-column:1/-1"><input type="checkbox" id="g-agree" name="agree" required><span>I have read the <button type="button" class="ln" data-a="privacy">privacy notice</button> and agree to it. ${g.errors?.agree ? `<em class="err">${esc(g.errors.agree)}</em>` : ''}</span></label>`;
  const form = (f, body, go) => `<form data-f="${f}" class="g" style="margin-top:16px">${body}<div class="row" style="grid-column:1/-1"><button class="b p">${go}</button></div></form>`;
  const body = g.code !== undefined ? `<h2>Enter your code</h2>${form('verify', `<p style="grid-column:1/-1">For ${esc(g.email)}</p><label class="f"><span>6-digit code</span><input id="g-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><p class="s" style="grid-column:1/-1">${g.code ? `Email is not connected yet, so your code is shown here: <b>${esc(g.code)}</b>` : 'We have sent it to your mailbox.'}</p>`, 'Verify and open')}<button type="button" class="b q" data-a="gate-back">Start again</button>`
    : tab === 'login' ? `<h2>Sign in</h2>${form('login', inp('g-email', 'email', 'Work email', { type: 'email', ac: 'email' }) + inp('g-pass', 'password', 'Password', { type: 'password', ac: 'current-password' }), 'Sign in')}<p class="s" style="margin-top:14px">Forgot it? Your travel coordinator can give you a new invitation code. Use it under Join your company.</p>`
    : tab === 'join' ? `<h2>Join your company</h2><p class="s">Only people whose company uses Visavara can register. Your travel coordinator has the code.</p>${form('join', inp('g-code2', 'code', 'Company or invitation code', { max: 12 }) + inp('g-name', 'name', 'Your name', { ac: 'name', max: 80 }) + inp('g-email', 'email', 'Work email', { type: 'email', ac: 'email' }) + inp('g-pass', 'password', 'Choose a password, 10 characters or more', { type: 'password', ac: 'new-password' }) + agree, 'Continue')}`
    : tab === 'company' ? `<h2>Register a company</h2><p class="s">You become its travel coordinator. The account stays, on any device.</p>${form('company', inp('g-co', 'company', 'Company name', { ac: 'organization', max: 80 }) + inp('g-name', 'name', 'Your name', { ac: 'name', max: 80 }) + inp('g-email', 'email', 'Work email', { type: 'email', ac: 'email' }) + inp('g-pass', 'password', 'Choose a password, 10 characters or more', { type: 'password', ac: 'new-password' }) + agree, 'Continue')}`
    : `<h2>Open the demo as</h2><p class="s">Everyone who tries the demo works in the same sample company. Open it on two devices and watch each change appear on both.</p><p class="tipline">Please use made-up details only. Other visitors can see what you enter.</p>
  <div class="who">${[['employee', 'Ananya Rao', 'Applies for visas and uploads documents'], ['manager', 'Vikram Sethi', 'Approves trips for the team'], ['coordinator', 'Meera Nair', 'Manages people, group trips, escalations and reports'], ['admin', 'Arjun Das', 'Runs cases and supervises the assistants'], ['agent', 'Priya Shah', 'Applies for the clients of a travel agency']].map(([r, n, t]) => `<button data-a="enter" data-v="${r}"><span class="ic c${r[0]}">${icon({ employee: 'user', manager: 'approvals', coordinator: 'globe', admin: 'desk', agent: 'people' }[r])}</span><span class="w"><b>${ROLE[r]}</b><small>${n}. ${t}.</small></span>${icon('go')}</button>`).join('')}</div>
  <button class="b" data-a="tour">${icon('play')}Watch the one-minute tour</button>`;
  return `<div class="gate"><div class="l">${art('gate')}<div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt="">Visavara</div>
  <div class="say"><h1>Every business visa, from request to passport in hand</h1><p>IntelliAadhi reads documents, chases what is missing and finds appointments. Your people approve every decision that matters.</p></div></div>
  <div class="r">${g.code !== undefined ? '' : `<div class="seg" role="group" aria-label="How to start">${T.map(([k, t]) => `<button type="button" data-a="gate-tab" data-v="${k}" aria-pressed="${k === tab}">${t}</button>`).join('')}</div>`}${body}
  <p class="s foot">${langButton('class="b"')}<button class="ln" data-a="privacy">Privacy notice</button> <button class="ln" data-a="contact">Contact and complaints</button></p></div></div>`;
}
/** Approve or reject from the link in an email. Works without signing in. */
function linkPage(token) {
  const L = U.link?.token === token ? U.link : (U.link = { token });
  if (!L.d && !L.error && !L.busy) { L.busy = true; api(`/link/${encodeURIComponent(token)}`).then(d => { L.d = d; }, e => { L.error = e.message; }).finally(() => { L.busy = false; render(); }); }
  const d = L.d, wrap = x => `<div class="solo"><div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt=""><span>Visavara</span></div>${x}</div>`;
  if (L.error) return wrap(`<h1>This link does not work</h1><p>${esc(L.error)}</p><p><a class="b" href="#home">Open Visavara</a></p>`);
  if (!d) return wrap('<p class="boot">Opening the request</p>');
  return wrap(`<div class="panel">${art(d.country, 'top')}<h1>${esc(d.traveller)} to ${esc(inThe(d.country_name))}</h1>${facts([['Dates', `${day(d.from_date)} to ${day(d.to_date)}`], ['Reason', esc(d.purpose) || 'Not given'], ['Travellers', d.people], ['Visa cost, about', inr(d.total)], ['Application', esc(d.code)], ['Approver', esc(d.approver)]])}
  ${d.mine ? `<form data-f="link" style="margin-top:20px"><label class="f"><span>Reason, needed if you reject</span><input id="l-note" name="note" maxlength="400"></label><div class="row" style="margin-top:14px"><button class="b p" name="ok" value="1">Approve</button><button class="b x" name="ok" value="">Reject</button></div></form>` : `<p style="margin-top:18px">${tag(d.approval)} ${d.approval === 'Pending' ? 'This request has moved to someone else.' : `Decided${d.by ? ` by ${esc(d.by)}` : ''}. Nothing else is needed.`}</p>`}</div>`);
}

const NAV = {
  employee: [['home', 'Home'], ['apply', 'Apply'], ['history', 'My visas'], ['track', 'Track'], ['decided', 'Decisions'], ['inbox', 'Messages'], ['privacy', 'Privacy']],
  manager: [['home', 'Home'], ['approvals', 'Approvals'], ['apply', 'Apply'], ['history', 'Visa history'], ['decided', 'Decisions'], ['track', 'Track'], ['inbox', 'Messages'], ['privacy', 'Privacy']],
  coordinator: [['home', 'Home'], ['approvals', 'Approvals'], ['apply', 'Apply'], ['history', 'Visa history'], ['decided', 'Decisions'], ['track', 'Track'], ['reports', 'Reports'], ['people', 'People'], ['keys', 'API keys'], ['inbox', 'Messages'], ['privacy', 'Privacy']],
  admin: [['home', 'Case queue'], ['agents', 'IntelliAadhi'], ['apply', 'Apply'], ['history', 'Visa history'], ['track', 'Track'], ['reports', 'Reports'], ['people', 'People'], ['inbox', 'Messages'], ['privacy', 'Requests']],
  agent: [['home', 'Home'], ['apply', 'Apply'], ['history', 'Client visas'], ['track', 'Track'], ['keys', 'API keys'], ['inbox', 'Messages'], ['privacy', 'Privacy']],
};
/** New messages since this person last looked, on this device. */
function unread(look) { const l = S.emails.filter(m => M.me.role !== 'admin' && m.channel === 'email' && (m.to_addr === M.me.email || m.cc_addr === M.me.email)), top = Math.max(0, ...S.emails.map(m => m.id)), k = M.me.id; U.read ||= {}; if (look || U.read[k] === undefined) U.read[k] = top; return l.filter(m => m.id > U.read[k]).length; }
const route = () => decodeURIComponent(location.hash.slice(1)) || 'home';

function render() {
  const f = document.activeElement, id = f?.id, sel = f && 'selectionStart' in f ? [f.selectionStart, f.selectionEnd] : null, root = $('#root');
  if (route().startsWith('decide-')) root.innerHTML = linkPage(route().slice(7));
  else if (!M.me) { root.innerHTML = gate(); }
  else if (!S) { root.innerHTML = '<p class="boot">Opening your workspace</p>'; return; }
  else {
    const r = route(), tab = r.startsWith('case-') ? '' : r;
    const waiting = { approvals: S.apps.filter(canDecide).length, agents: S.proposals.filter(p => p.state === 'waiting').length, ...(M.me.role === 'admin' ? { privacy: S.requests.filter(r => r.state === 'open').length } : {}), inbox: unread(tab === 'inbox') };
    const V = { home: M.me.role === 'admin' ? queue : home, apply, history, track, approvals, decided, reports, agents, inbox, people, keys, privacy };
    const allowed = NAV[M.me.role].some(n => n[0] === r);
    const nav = NAV[M.me.role], item = ([k, t]) => `<a href="#${k}" ${k === tab ? 'aria-current="page"' : ''}>${icon(k)}<span class="t">${t}</span>${waiting[k] ? `<span class="n">${waiting[k]}</span>` : ''}</a>`, first = nav.slice(0, 4), later = nav.slice(first.length), paper = r.startsWith('checklist-') ? checklistPaper(r.slice(10)) : r.startsWith('invoice-') ? invoicePaper(r.slice(8)) : r.startsWith('form-') ? formPaper(r.slice(5)) : r.startsWith('letter-') ? letterPaper(r.slice(7)) : null;
    root.innerHTML = `<a class="skip" href="#main" data-a="skip">Skip to content</a><div class="shell"><header class="rail"><div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt=""><span>Visavara</span></div>
    <nav class="side" aria-label="Main">${nav.map(item).join('')}</nav>
    <div class="me">${face(M.me.name)}<b>${esc(M.me.name)}</b><span>${ROLE[M.me.role]}</span>${M.switcher ? `<label><span>View as</span><select id="role" data-c="role">${M.switcher.map(p => `<option value="${p.id}" ${p.id === M.me.id ? 'selected' : ''}>${esc(p.name)}, ${ROLE[p.role].toLowerCase()}</option>`).join('')}</select></label>` : M.demo && !M.signed ? `<label><span>Switch role</span><select id="role" data-c="role">${Object.entries(ROLE).map(([k, t]) => `<option value="${k}" ${k === M.me.role ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}${langButton()}<button data-a="help">${icon('help')}<span>Help</span></button><button data-a="leave" aria-label="Sign out">${icon('out')}<span>Sign out</span></button></div></header>
    <nav class="tabs" aria-label="Main">${first.map(item).join('')}${`<button data-a="more" ${later.some(x => x[0] === tab) ? 'aria-current="page"' : ''}>${icon('more')}<span class="t">More</span></button>`}</nav>
    <main id="main" tabindex="-1" class="${U.enter ? 'enter' : ''}"><div class="note"><span>${M.demo ? S.live ? 'Shared demo, sample data only. ' : 'Sample data only. ' : 'Trial version. '}Do not enter real passport details yet.</span><button class="ln" data-a="stuck">Stuck? Check for me</button><span>${M.me.last_login ? `Last sign-in ${when(M.me.last_login)}` : 'First sign-in'}</span><span class="ai ${M.ai ? 'on' : ''}">${M.ai ? 'IntelliAadhi Connected' : 'IntelliAadhi basic mode'}${S.clock_moved ? '. Demo clock moved forward' : ''}</span></div>
    ${paper ?? (r.startsWith('case-') ? casePage(r.slice(5)) : allowed ? V[r]() : '<h1>Page not found</h1><p><a href="#home">Go home</a></p>')}</main></div>`;
    U.enter = false;
    const log = $('.log'), card = log && $('.ready', log);
    if (log) log.scrollTo({ top: card ? card.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop - 14 : log.scrollHeight, behavior: 'instant' });
  }
  speak();
  if (id && document.getElementById(id) && document.activeElement?.id !== id) { const n = document.getElementById(id); n.focus({ preventScroll: true }); if (sel && sel[0] !== null) try { n.setSelectionRange(...sel); } catch { /* not a text field */ } }
}
const head = (t, p = '', right = '') => `<div class="head"><div><h1>${t}</h1>${p ? `<p>${p}</p>` : ''}</div>${right}</div>`;

// Live updates: every open device asks every few seconds whether anything changed, and shows it without a reload.
const Live = { online: [], pointer: 0, wait: false, seen: 0 };
const typing = () => { const e = document.activeElement; return e && e.closest('#root') && (/^(TEXTAREA|SELECT)$/.test(e.tagName) || (e.tagName === 'INPUT' && !/^(checkbox|radio|button)$/.test(e.type))) && !(e.id === 'chat' && !e.value); };
/** Draws new data without taking anything away from the person: not while they type, press or fill in a form. */
function settle() {
  if (!S || !M.me) return;
  const page = route();
  if (page === 'apply' || page.startsWith('letter-')) { Live.wait = false; return; }
  if (U.busy || typing() || Date.now() - Live.pointer < 700) { Live.wait = true; return; }
  Live.wait = false;
  const keep = [...document.querySelectorAll('#main form input[name],#main form textarea[name]')].filter(e => e.type !== 'checkbox' && !e.dataset.p && e.value !== e.defaultValue).map((e, _i) => [e.form.dataset.f, e.form.dataset.v, e.name, e.value]);
  const y = scrollY;
  render();
  for (const [f, v, n, x] of keep) { const e = [...document.querySelectorAll(`#main form[data-f="${f}"]`)].find(o => o.dataset.v === v)?.elements[n]; if (e) e.value = x; }
  if (scrollY !== y) window.scrollTo(0, y);
}
async function pulse() {
  if (!M?.me || !S || U.busy) return;
  const mine = U.quietUntil > Date.now() || Object.values(U.trace).some(t => t?.state === 'running'), who = M.me.id;
  const p = await api('/pulse');
  if (!M.me || M.me.id !== who) return;
  const shift = JSON.stringify(p.online) !== JSON.stringify(Live.online);
  Live.online = p.online;
  if (p.rev === S.rev) { if (shift) drawOnline(); if (Live.wait) settle(); return; }
  const old = new Set((S.live || S.events).map(e => e.id)), mail = new Set(S.emails.map(m => m.id)), next = await api('/state');
  if (U.busy || !M.me || M.me.id !== who) return;
  S = next; watchFor();
  if (!mine) {
    const l = (S.live || S.events).filter(e => !old.has(e.id)), got = S.emails.filter(m => !mail.has(m.id) && m.channel === 'email' && m.to_addr === M.me.email);
    if (l.length) toast(`${l[0].actor}: ${l[0].text}${l[0].app_code ? `, ${l[0].app_code}` : ''}${l.length > 1 ? `, and ${l.length - 1} more` : ''}`);
    else if (got.length) toast(`New message: ${got[0].subject}`);
  }
  settle(); drawOnline();
}
let beat;
/** A tab in the background asks less often. */
function heart() { clearTimeout(beat); beat = setTimeout(() => pulse().catch(() => {}).finally(heart), document.hidden ? 15000 : 3000); }
document.addEventListener('visibilitychange', () => { if (!document.hidden) pulse().catch(() => {}).finally(heart); });
addEventListener('pointerdown', () => { Live.pointer = Date.now(); }, true);
document.addEventListener('focusout', () => setTimeout(() => { if (Live.wait) settle(); }, 800));
const devices = () => Live.online.reduce((n, o) => n + Number(o.n), 0);
const onlineText = () => { const n = devices(); return n > 1 ? `${n} devices in this demo now` : 'You are the only one here now'; };
function drawOnline() { const e = $('#online'); if (e) e.textContent = onlineText(); const l = $('#crowd'); if (l) l.innerHTML = crowd(); }
const crowd = () => Live.online.map(o => `<li><span class="dot"></span>${esc(o.name)}, ${ROLE[o.role].toLowerCase()}, on ${Number(o.n) > 1 ? `${o.n} ${esc(o.device)}s` : `a ${esc(o.device)}`}</li>`).join('');
/** What everyone in the shared demo has just done. */
const feed = () => !S.live ? '' : `<section class="panel feed"><div class="row end sh"><h2>Happening now</h2><small id="online">${onlineText()}</small></div><ul class="crowd" id="crowd">${crowd()}</ul><ul class="trace">${S.live.map(e => `<li><b>${esc(e.actor)}</b> ${nice(e.text)}${e.app_code ? `, ${e.open ? `<a href="#case-${esc(e.app_code)}">${esc(e.app_code)}</a>` : esc(e.app_code)}` : ''}<br><span>${when(e.at)}</span></li>`).join('')}</ul><p class="s">Everyone who opens the demo works in this one sample company, so a change on one device shows on all of them. It starts fresh once a week.</p></section>`;

// Home
/** One question from the copilot, with the quickest way to answer it. */
function askBox(q) {
  const o = q.options || [], chips = l => `<div class="chips in">${l.map(([v, t]) => `<button data-a="say" data-v="${esc(t)}">${esc(t)}</button>`).join('')}</div>`;
  if (q.key === 'dates') return `<form class="qbox" data-f="chat-dates"><label class="f"><span>Leaving</span><input type="date" id="cd-from" name="from" min="${plusDays(S.today, 1)}" value="${esc(U.trip?.from_date)}" required></label><label class="f"><span>Coming back</span><input type="date" id="cd-to" name="to" min="${plusDays(S.today, 1)}" value="${esc(U.trip?.to_date)}" required></label><button class="b p">Use these dates</button></form>`;
  if (q.key === 'state') return `<form class="qbox" data-f="chat-pick"><label class="f"><span>State</span><select id="cd-state" name="q" required><option value="">Choose a state</option>${o.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select></label><button class="b p">Use this</button></form>`;
  if (q.key === 'person') return `<form class="qbox" data-f="chat-pick"><label class="f"><span>Traveller</span><select id="cd-person" name="q" required><option value="">Choose a person</option>${S.people.map(p => `<option>${esc(p.name)}</option>`).join('')}</select></label><button class="b p">Use this person</button></form>`;
  if (['form', 'passport'].includes(q.key)) return `<div><button class="b p" data-a="use-draft">Open the form</button></div>`;
  return o.length ? chips(o) : '';
}
/** The finished application. One look, one agreement, and it is sent. */
const readyCard = r => `<div class="ready"><div class="pic">${art(r.country)}<b>${esc(r.traveller)} to ${esc(inThe(r.country_name))}</b></div><dl class="facts">${[['Dates', `${day(r.from_date)} to ${day(r.to_date)}`], ['Reason', esc(r.purpose)], ['Visa', `${esc(r.visa_type)}, ${esc(r.entry.toLowerCase())} entry, ${r.type === 'Personal' ? 'personal trip' : 'work trip'}`], ['Passport', `Ending ${esc(r.passport_end)}`], ['Lives in', esc(r.state)], ['Updates to', `Mobile ending ${esc(r.mobile_end)}`], ['Papers', `You bring ${r.papers}, we prepare ${r.ours}`], [r.pays ? 'You pay' : 'Visa cost, about', inr(r.total)], ['Approver', r.approver ? esc(r.approver) : 'None needed'], ['File by', day(r.latest)]].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
  <p class="s">By pressing the button you agree that passport and travel data${M.me.role !== 'employee' ? ', with the traveller\'s permission,' : ''} may be processed for this visa${r.pays ? `, and you pay ${inr(r.total)}${M.pay ? ' on the next page' : ' (simulated, no money moves)'}` : ''}. We pass it to the visa centre and the consulate, and to nobody else. <button type="button" class="ln" data-a="privacy">Privacy notice</button></p>
  <div class="row"><button class="b p" data-a="auto" ${U.sending ? 'disabled' : ''}>${icon('send')}Agree and submit</button><button class="b" data-a="use-draft">Change something</button></div></div>`;
const doButtons = l => `<div class="row">${l.map(x => x.go ? `<a class="b" href="#${esc(x.go)}">${esc(x.label)}</a>` : x.say ? `<button class="b p" data-a="say" data-v="${esc(x.say)}">${esc(x.label)}</button>` : `<button class="b ${x.main ? 'p' : ''}" data-a="${esc(x.a)}" data-v="${esc(x.v)}">${esc(x.label)}</button>`).join('')}</div>`;
function copilotBox() {
  const t = U.trace.copilot, role = M.me.role, own = S.apps.find(a => a.owner_id === M.me.id && open(a) && a.approval === 'Approved' && !a.checklist_at);
  const chips = role === 'employee' ? ['Frankfurt, 12 to 18 March, supplier audit', own ? `Finish ${own.code}` : 'What is left for me to do?', 'What do I need for Singapore?'] : role === 'manager' ? ['What is waiting for me?', 'London, 9 to 13 March, client meeting', 'What do I need for Japan?'] : role === 'agent' ? ['Singapore, 9 to 13 March, holiday for Farah Ali', 'What is left for me to do?', 'What do I need for Japan?'] : ['Send Kabir to London, 9 to 13 March, client meeting', 'What is waiting for me?', 'Status of my applications'];
  const last = U.chat.length - 1;
  return `<section class="chat" aria-label="Trip copilot"><header><span class="spark">${icon('agents')}</span><div><h2>Trip copilot</h2><small class="ai ${M.ai ? 'on' : ''}">${M.ai ? 'IntelliAadhi Connected' : 'IntelliAadhi basic mode'}</small></div>${U.chat.length ? '<button class="b q" data-a="chat-new">Start again</button>' : ''}</header><div class="log" aria-live="polite">${U.chat.length ? '' : `<div class="msg">${role === 'manager' ? 'Ask what is waiting for you, or tell me about a trip.' : 'Tell me where and when.'} I fill in the application, check it and send it once you agree. After that I help with the papers and tell you what comes next.</div>`}
  ${U.chat.map((m, i) => `<div class="msg ${m.role === 'user' ? 'u' : ''}">${nice(m.text)}</div>${i === last && m.ask ? askBox(m.ask) : ''}${i === last && m.ready ? readyCard(m.ready) : ''}${i === last && m.actions?.length ? doButtons(m.actions) : ''}`).join('')}
  ${t && U.chat.length ? trace(t) + by(t) : ''}</div>
  ${U.chat.length ? '' : `<div class="chips">${chips.map(c => `<button data-a="say" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>`}
  <form class="ask" data-f="chat"><input id="chat" name="q" aria-label="Message the trip copilot" placeholder="${role === 'manager' ? 'What is waiting for me?' : 'Where are you going, and when?'}" maxlength="600" autocomplete="off"><button class="b p" ${t?.state === 'running' ? 'disabled' : ''} aria-label="Send">${icon('send')}</button></form></section>`;
}
function todo() {
  const out = [];
  for (const a of S.apps) {
    if (canDecide(a)) out.push([a, `Approve or reject ${a.owner}'s trip`]);
    if (!(a.owner_id === M.me.id || (a.created_by === M.me.id && M.me.role !== 'admin')) || !open(a) || !['Approved', 'Not required'].includes(a.approval)) continue;
    if (!['Pending', 'Data mismatch'].includes(a.visa_status)) continue;
    if (a.readiness.findings) out.push([a, `Fix ${a.readiness.findings} mismatch${a.readiness.findings > 1 ? 'es' : ''} in your documents`]);
    if (a.readiness.missing.length && !a.checklist_at) out.push([a, `Add ${a.readiness.missing.length} missing document${a.readiness.missing.length > 1 ? 's' : ''}`]);
    else if (!a.checklist_at && !a.readiness.findings) out.push([a, 'Submit your checklist']);
  }
  return out;
}
function agentHome() {
  const l = S.apps, live = l.filter(open), won = l.filter(a => a.outcome === 'Approved').length, t = todo();
  return hero('world', `<h1>Hello, ${esc(M.me.name.split(' ')[0])}</h1><p class="lede">Apply for your clients, follow every file and connect your own site.</p><div class="row"><a class="b p" href="#apply">${icon('apply')}Apply for a client</a><a class="b glass" href="#keys">${icon('keys')}API keys</a></div>`, 'slim all')
  + `<div class="kp">${[[live.length, 'open files', ''], [t.length, 'need something from you', t.length ? 'warn' : ''], [won, 'visas granted', won ? 'ok' : ''], [inr(l.filter(a => !a.cancelled_at).reduce((s, a) => s + Math.round(a.fees.per.handling * a.traveller_count / 10), 0)), 'sample commission, 10% of our handling fee', '']].map(([n, x, c]) => `<div class="${c}"><b>${n}</b>${x}</div>`).join('')}</div><div class="two eq">${copilotBox()}<section class="do"><h2>For you to do</h2>${todoList(t)}</section></div>${feed()}`;
}
const todoList = t => t.length ? `<ul class="todo">${t.map(([a, x]) => `<li><a href="#${canDecide(a) ? 'approvals' : `case-${esc(a.code)}`}">${thumb(a.country)}<span class="w"><b>${esc(x)}</b><small>${esc(a.code)}, ${esc(a.owner)}, ${esc(a.country_name)}, ${day(a.from_date)}</small></span>${icon('go')}</a></li>`).join('')}</ul>` : `<div class="empty"><p>You are up to date. Nothing is waiting on you.</p>${M.me.role === 'coordinator' && S.people.length < 2 ? '<p style="margin-top:12px"><b>New here? Add your people first,</b> so that they can sign in and apply.</p><p style="margin-top:12px"><a class="b" href="#people">Add people</a></p>' : ''}</div>`;
function home() {
  if (M.me.role === 'agent') return agentHome();
  const mine = S.apps.filter(a => (a.owner_id === M.me.id || a.mine >= 0) && open(a)).sort((x, y) => x.from_date.localeCompare(y.from_date));
  const lead = mine[0] || S.apps.filter(canDecide)[0] || S.apps.filter(open)[0], t = todo();
  const hi = `Hello, ${esc(M.me.name.split(' ')[0])}`;
  return (lead ? hero(lead.country, `<h1>${hi}</h1><p class="lede">${mine[0] ? 'Your next trip is' : `${esc(lead.owner)}'s trip to`} <b>${esc(inThe(lead.country_name))}</b>, ${day(lead.from_date)} to ${day(lead.to_date)}</p>
    <div class="stats"><div>${ring(lead.readiness.score, 64)}<span><b>File ready</b>${lead.readiness.score} of 100</span></div><div><strong>${Math.max(0, lead.readiness.slack)}</strong><span><b>Days left</b>File by ${day(lead.readiness.latest)}</span></div></div>
    <div class="row"><a class="b p" href="#case-${esc(lead.code)}">Open ${esc(lead.code)}</a><a class="b glass" href="#apply">${icon('apply')}Apply for a visa</a></div>`)
    : hero('world', `<h1>${hi}</h1><p class="lede">Where do you need to be? Tell the copilot, or start an application.</p><div class="row"><a class="b p" href="#apply">Apply for a visa</a></div>`, 'all'))
  + resume() + `<div class="two eq">${copilotBox()}<section class="do"><h2>For you to do</h2>${todoList(t)}</section></div>
  ${mine.length > 1 ? `<section><h2>Your trips</h2><div class="cards">${mine.map(a => sticker(a)).join('')}</div></section>` : lead ? `<section><h2>Where ${mine[0] ? 'your trip' : esc(lead.code)} stands</h2><div class="panel">${journey(lead)}</div></section>` : ''}${feed()}`;
}
function queue() {
  const l = S.apps.filter(a => open(a) && a.approval !== 'Pending').sort((a, b) => a.readiness.slack - b.readiness.slack), p = S.proposals.filter(x => x.state === 'waiting');
  const next = a => a.next.find(n => !n.blocked)?.status;
  const wait = S.apps.filter(a => a.approval === 'Pending'), steps = [['Approval', wait.length], ['Documents', l.filter(a => ['Pending', 'Data mismatch'].includes(a.visa_status)).length], ...[['In order', 'Documents in order'], ['Ready', 'Ready for submission'], ['At consulate', 'Submitted to consulate'], ['Collected', 'Collected from consulate'], ['Decided', 'Visa approved']].map(([t, k]) => [t, l.filter(a => a.visa_status === k).length])];
  const mis = l.filter(a => a.readiness.findings).length, soon = l.filter(a => a.readiness.slack < 14).length;
  return hero('world', `<h1>Case queue</h1><p class="lede">Cases with the least time left come first.</p><div class="row"><a class="b p" href="#agents">${icon('agents')}Open IntelliAadhi</a></div>`, 'slim all') + `<div class="kp">${[[l.length, 'open cases', ''], [soon, 'under 14 days to file', soon ? 'warn' : ''], [mis, 'with mismatches', mis ? 'bad' : ''], [p.length, 'agent suggestions', p.length ? 'ok' : '']].map(([n, t, c]) => `<div class="${c}"><b>${n}</b>${t}</div>`).join('')}</div>
  <section><h2>Where cases stand</h2><ol class="pipe">${steps.map(([t, n]) => `<li class="${n ? 'has' : ''}"><b>${n}</b>${t}</li>`).join('')}</ol></section>
  ${p.length ? `<section><h2>IntelliAadhi suggestions</h2>${p.map(proposal).join('')}</section>` : ''}
  <section><h2>Open cases</h2>${both(l, table(['Case', 'Traveller', 'Country', 'File by', 'Readiness', 'Status', 'Next step'], l.map(a => [link(a), esc(a.owner), place(a), `${day(a.readiness.latest)}<br>${left(a)}`, `<span class="nw"><span class="mini"><i style="width:${a.readiness.score}%"></i></span>${a.readiness.score}</span>`, tag(stage(a)), next(a) ? `Ready to move to ${esc(next(a).toLowerCase())}` : esc(a.next[0]?.blocked || '')])))}</section>
  ${wait.length ? `<section><h2>Waiting for approval</h2>${both(wait, table(['Case', 'Traveller', 'Country', 'Travel date', 'With'], wait.map(a => [link(a), esc(a.owner), place(a), day(a.from_date), a.approver_role === 'manager' ? esc(a.manager) : 'Travel coordinator'])))}</section>` : ''}${feed()}`;
}
/** A table whose columns sort. Each column is [title, value for sorting, cell, is a number]. */
function sorted(key, l, cols, extra) {
  const o = U.sort[key] || { by: 1, up: false }, v = cols[o.by][1], cmp = (a, b) => (typeof a === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? '')));
  const r = [...l].sort((a, b) => cmp(v(a), v(b)) * (o.up ? 1 : -1));
  const heads = cols.map((c, i) => c[1] ? `<button class="so ${i === o.by ? 'on' : ''}" data-a="sort" data-v="${key}" data-w="${i}" aria-label="Sort by ${c[0].toLowerCase()}">${c[0]}<i aria-hidden="true">${i === o.by ? (o.up ? '↑' : '↓') : ''}</i></button>` : c[0]);
  if (!r.length) return table([], []);
  const pick = `<label class="f only-s"><span>Sort by</span><select id="sort-${key}" data-c="sort" data-v="${key}">${cols.flatMap((c, i) => c[1] ? [[`${i}.1`, `${c[0]}, ${c[3] ? 'low to high' : /Applied|date/.test(c[0]) ? 'oldest first' : 'A to Z'}`], [`${i}.0`, `${c[0]}, ${c[3] ? 'high to low' : /Applied|date/.test(c[0]) ? 'newest first' : 'Z to A'}`]] : []).map(([k, t]) => `<option value="${k}" ${k === `${o.by}.${o.up ? 1 : 0}` ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
  return pick + both(r, table(heads, r.map(a => cols.map(c => c[2] ? c[2](a) : esc(c[1](a)))), cols.flatMap((c, i) => c[3] ? [i] : []), cols.map(c => c[0])), extra);
}
function table(h, rows, num = [], names = h) {
  if (!rows.length) return '<p class="empty">Nothing matches.</p>';
  return `<div class="scroll"><table class="stack"><thead><tr>${h.map((x, i) => `<th class="${num.includes(i) ? 'num' : ''}">${x}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td data-l="${names[i]}" class="${num.includes(i) ? 'num' : ''}"><span>${c}</span></td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function proposal(p) {
  return `<div class="card"><h3>${nice(p.title)}</h3><small><a href="#case-${esc(p.app_code)}">${esc(p.app_code)}</a>, suggested by the case assistant ${when(p.at)}</small><p class="pre">${nice(p.detail)}</p>
  ${p.state === 'waiting' ? (M.me.role === 'admin' ? `<div class="row"><button class="b p" data-a="prop" data-v="${p.id}" data-w="1">${p.kind === 'remind' ? 'Send reminder' : p.kind === 'slot' ? 'Hold appointment' : 'Change status'}</button><button class="b" data-a="prop" data-v="${p.id}">Decline</button></div>` : '<div class="row"><small>Waiting for the visa team</small></div>') : `<div class="row">${tag(p.state === 'done' ? 'Approved' : 'Rejected')}<small>${esc(p.decided_by)}</small></div>`}</div>`;
}

// Apply
const blank = kind => ({ kind, user: '', name: '', passport: '', issue: '', expiry: '', pan: '', dob: '', marital: 'Single', gender: '', work: 'Employed' });
async function newForm(draft) {
  const agent = M.me.role === 'agent';
  U.find = '';
  U.form = { type: 'Official', country: '', visa_type: 'Business', entry: 'Single', state: '', from_date: '', to_date: '', purpose: '', ...draft, ...(agent ? { type: 'Personal', visa_type: draft?.visa_type && draft.visa_type !== 'Business' ? draft.visa_type : 'Tourist' } : {}), answers: { history: draft?.history || '' }, addons: {}, parent_consent: false, for_user: draft?.for_user || '', travellers: [blank('Adult')], contact: { mobile: draft?.mobile || '', email: '', address: draft?.address || '' }, pay_mode: 'Online', pay_ref: '', consent: false };
  U.step = 0; U.errors = {}; U.profile = null; U.quote = null;
  if (!['admin', 'agent'].includes(M.me.role) || U.form.for_user) await fillProfile();
}
/** The trip part of an unfinished form is kept on this device, never the passport part. */
const DRAFT = ['type', 'country', 'visa_type', 'entry', 'state', 'from_date', 'to_date', 'purpose'];
function saveDraft() { const F = U.form; if (!F?.country) return; try { localStorage.setItem('vv-draft', JSON.stringify({ who: M.me.id, at: Date.now(), d: Object.fromEntries(DRAFT.map(k => [k, F[k]])) })); } catch { /* private window */ } }
function dropDraft() { try { localStorage.removeItem('vv-draft'); } catch { /* private window */ } }
function oldDraft() { try { const x = JSON.parse(localStorage.getItem('vv-draft')); return x && x.who === M.me.id && x.at > Date.now() - 7 * 864e5 && M.countries[x.d.country] ? x.d : null; } catch { return null; } }
const resume = () => { const d = U.form?.country ? U.form : oldDraft(); return d ? `<div class="card resume">${thumb(d.country)}<div class="w"><b>Carry on with your application for ${esc(inThe(M.countries[d.country].name))}</b><small>${d.from_date ? `${day(d.from_date)}. ` : ''}You stopped partway. Nothing was sent yet.</small></div><div class="row"><button class="b p" data-a="draft-go">Carry on</button><button class="b q" data-a="draft-drop">Discard</button></div></div>` : ''; };
async function fillProfile() {
  const p = U.profile = await api(`/profile?user=${U.form.for_user || M.me.id}`);
  Object.assign(U.form.travellers[0], { name: p.name, passport: p.passport || '', issue: p.issue || '', expiry: p.expiry || '', pan: p.pan || '', dob: p.dob || '' });
  Object.assign(U.form.contact, { mobile: U.form.contact.mobile || p.mobile || '', email: p.email });
  U.form.state ||= S.apps.find(a => a.owner_id === p.id)?.state || '';
}
async function fillMate(i) {
  const t = U.form.travellers[i], p = await api(`/profile?user=${t.user}`);
  Object.assign(t, { name: p.name, passport: p.passport || '', issue: p.issue || '', expiry: p.expiry || '', pan: p.pan || '', dob: p.dob || '' });
}
const at = p => p.split('.').reduce((o, k) => o?.[k], U.form);
const put = (p, v) => { const k = p.split('.'), l = k.pop(); k.reduce((o, x) => o[x], U.form)[l] = v; };
function fld(p, label, o = {}) {
  const e = U.errors[p], id = `f-${p.replaceAll('.', '-')}`, v = at(p), a = `id="${id}" data-p="${p}" ${e ? `aria-invalid="true" aria-describedby="${id}-e"` : ''} ${o.re ? 'data-re="1"' : ''}`;
  const c = o.options ? `<select ${a}>${o.empty ? `<option value="">${o.empty}</option>` : ''}${o.options.map(x => { const [k, t] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(k)}" ${String(k) === String(v) ? 'selected' : ''}>${esc(t)}</option>`; }).join('')}</select>`
    : `<input ${a} type="${o.type || 'text'}" value="${esc(v)}" ${o.min ? `min="${o.min}"` : ''} ${o.max ? `max="${o.max}"` : ''} maxlength="${o.len || 80}">`;
  return `<label class="f" ${o.wide ? 'style="grid-column:1/-1"' : ''}><span>${label}</span>${c}${e ? `<em id="${id}-e">${esc(e)}</em>` : ''}</label>`;
}
function apply() {
  if (!U.form) { newForm().then(render, e => toast(e.message)); return '<p class="boot">Preparing the form</p>'; }
  const F = U.form, pers = F.type === 'Personal', st = ['Travel', 'Traveller', 'Documents', ...(pers ? ['Payment'] : [])], me = M.me.role;
  const other = me === 'admin' || me === 'coordinator', n = k => F.travellers.filter(t => t.kind === k).length;
  const err = Object.keys(U.errors).length ? `<p class="err" role="alert" style="margin-bottom:14px">${esc(U.errors.travellers || U.errors.for_user || 'Some fields need attention.')}</p>` : '';
  let body = '';
  const agent = me === 'agent', busy = i => F.travellers.filter((_, k) => k !== i).map(t => String(t.user));
  const mates = !pers && other ? `<div style="grid-column:1/-1">${F.travellers.slice(1).map((t, k) => { const i = k + 1; return `<div class="row mate"><label class="f"><span>Traveller ${i + 1}</span><select id="mate-${i}" data-c="mate" data-v="${i}" ${U.errors.travellers && !t.user ? 'aria-invalid="true"' : ''}><option value="">Choose a person</option>${S.people.filter(p => String(p.id) !== String(F.for_user || M.me.id) && !busy(i).includes(String(p.id))).map(p => `<option value="${p.id}" ${String(p.id) === String(t.user) ? 'selected' : ''}>${esc(p.name)}, ${esc(p.dept)}</option>`).join('')}</select></label><button type="button" class="b q" data-a="mate-del" data-v="${i}">Remove</button></div>`; }).join('')}${F.travellers.length < 4 ? `<button type="button" class="b" data-a="mate-add">${icon('people')}Add another traveller</button>` : ''}</div>` : '';
  if (U.step === 0) body = `${picker(F)}<div class="g">
    ${other ? fld('for_user', 'Applying for', { options: [...(me === 'admin' ? [] : [['', 'Myself']]), ...S.people.filter(p => p.id !== M.me.id).map(p => [p.id, `${p.name}, ${p.dept}`])], empty: me === 'admin' ? 'Choose a person' : '', re: 1 }) : ''}
    ${agent ? '' : fld('type', 'Purpose of travel', { options: other && me !== 'admin' && F.for_user ? ['Official'] : ['Official', 'Personal'], re: 1 })}${mates}
    ${fld('visa_type', 'Visa type', { options: M.visa_types })}${fld('entry', 'Entry type', { options: M.entry_types })}${fld('state', agent ? 'State the client lives in' : 'State you live in', { options: M.states, empty: 'Choose a state' })}
    ${fld('from_date', 'Date of travel', { type: 'date', min: plusDays(S.today, 1), re: 1 })}${fld('to_date', 'Date of return', { type: 'date', min: F.from_date || plusDays(S.today, 1) })}
    ${pers ? ['Adult', 'Child', 'Infant'].map(k => `<label class="f"><span>${{ Adult: 'Adults', Child: 'Children, 2 to 17', Infant: 'Infants, under 2' }[k]}</span><select id="n-${k}" data-c="count" data-v="${k}">${[...Array(5).keys()].filter(i => i || k !== 'Adult').map(i => `<option ${i === n(k) ? 'selected' : ''}>${i}</option>`).join('')}</select></label>`).join('') : ''}
    ${M.countries[F.country]?.asks ? fld('answers.history', 'Which of these is true? It shortens your document list', { wide: 1, options: M.history, empty: 'Choose one', re: 1 }) : ''}
    ${fld('purpose', 'Reason for the trip', { wide: 1, len: 300 })}</div>${timing(F)}`;
  if (U.step === 1) {
    const p = U.profile;
    body = `<p class="s" style="margin-bottom:14px">${agent ? 'Copy these from the passport.' : 'We remember these, so you type them once.'}</p>` + F.travellers.map((t, i) => `<fieldset><legend>${pers ? `${t.kind} ${F.travellers.slice(0, i + 1).filter(x => x.kind === t.kind).length}` : F.travellers.length > 1 ? esc(t.name || `Traveller ${i + 1}`) : 'Passport'}</legend><div class="g">
      ${pers ? fld(`travellers.${i}.name`, 'Name as on passport') : ''}${fld(`travellers.${i}.passport`, 'Passport number', { len: 8 })}${fld(`travellers.${i}.issue`, 'Date of issue', { type: 'date', max: S.today })}${fld(`travellers.${i}.expiry`, 'Date of expiry', { type: 'date' })}
      ${t.kind === 'Infant' ? '' : fld(`travellers.${i}.pan`, t.kind === 'Child' ? 'PAN, if any' : 'PAN', { len: 10 })}${fld(`travellers.${i}.dob`, 'Date of birth', { type: 'date', max: S.today })}
      ${pers ? `${fld(`travellers.${i}.gender`, 'Gender', { options: ['Female', 'Male', 'Other'], empty: 'Choose' })}${t.kind === 'Adult' ? fld(`travellers.${i}.marital`, 'Marital status', { options: ['Single', 'Married', 'Divorced', 'Widowed'] }) + fld(`travellers.${i}.work`, 'Work', { options: M.work }) : ''}` : ''}</div></fieldset>`).join('')
      + `<fieldset><legend>Contact</legend><div class="g">${fld('contact.mobile', 'Mobile for updates', { type: 'tel', len: 20 })}${pers ? fld('contact.email', 'Email', { type: 'email', len: 160 }) + fld('contact.address', 'Postal address for all travellers', { wide: 1, len: 300 }) : ''}</div></fieldset>`
      + (!pers && p ? `<h3 style="margin:10px 0">From the employee record</h3><dl class="ro">${[['Name', p.name], ['Company', p.company], ['Email', p.email], ['Designation', p.title], ['Employee ID', p.emp_no], ['Department', p.dept], ['Business unit', p.bu], ['Cost centre', p.cost_centre], ['Cost code', p.cost_code], ['Reporting manager', p.manager || 'None'], ['Manager email', p.manager_email || 'None'], ['Travel coordinator', p.coordinator?.name], ['Coordinator email', p.coordinator?.email]].filter(x => x[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '');
  }
  const Q = U.quote;
  if (U.step === 2) body = !Q ? '<p class="boot">Building the checklist</p>' : `${notes(Q.notices)}<h2>${tally(Q.documents)}</h2><p style="max-width:62ch;margin:6px 0 16px">These are the only papers this trip to ${esc(inThe(M.countries[F.country].name))} needs. ${pers || me !== 'employee' ? 'You can add papers right after you submit.' : 'You can add papers once your manager approves the trip.'} Papers we already hold from an earlier trip are used again.</p>${docPlan(Q.documents, F.travellers)}
    <fieldset style="margin-top:22px"><legend>Extras, if you want them</legend>${Object.entries(M.addons).map(([k, [t, price, why]]) => `<label class="ck"><input type="checkbox" id="add-${k}" data-c="addon" data-v="${k}" ${F.addons[k] ? 'checked' : ''}><span><b>${esc(t)}</b>, ${inr(price)} for each traveller<br><small>${esc(why)}</small></span></label>`).join('')}<p class="s">Sample prices. A licensed partner must supply insurance and forex before launch.</p></fieldset>${pers ? '' : consent()}`;
  if (U.step === 3 && Q) body = `${feeTable(Q.fees, Q.words)}<div class="g" style="margin:20px 0">${fld('pay_mode', 'How will you pay?', { options: [['Online', M.pay ? 'Online, on the next page' : 'Online (simulated, no card needed)'], ['Offline', 'Cheque or NEFT']], re: 1 })}${F.pay_mode === 'Offline' ? fld('pay_ref', 'Cheque or NEFT reference', { len: 60 }) : ''}</div>${F.pay_mode === 'Offline' ? `<p class="s">${bankText()}</p>` : ''}${consent()}`;
  const last = U.step === st.length - 1;
  return head('Apply for a visa') + `<ol class="steps">${st.map((t, i) => `<li class="${i < U.step ? 'ok' : i === U.step ? 'on' : ''}" ${i === U.step ? 'aria-current="step"' : ''}>${t}</li>`).join('')}</ol>${err}<form data-f="apply" class="panel" novalidate>${body}
  <div class="row end" style="margin-top:26px">${U.step ? '<button type="button" class="b" data-a="back">Back</button>' : '<button type="button" class="b q" data-a="clear">Clear the form</button>'}<button class="b p">${last ? 'Submit application' : 'Continue'}</button></div></form>`;
}
const TOP = ['US', 'GB', 'AE', 'SG', 'DE', 'FR', 'JP', 'AU', 'CA', 'NL'];
/** The most asked-for countries first. The rest open with one tap, or by typing a name. */
function landList(F) {
  const find = (U.find || '').trim().toLowerCase(), all = Object.keys(M.countries).sort((a, b) => M.countries[a].name.localeCompare(M.countries[b].name));
  const top = [...new Set([...(F.country && !TOP.includes(F.country) ? [F.country] : []), ...TOP])].slice(0, 10), l = find ? all.filter(k => k === F.country || M.countries[k].name.toLowerCase().includes(find)) : U.allLands ? all : top;
  return l.map(k => `<label><input type="radio" id="f-country-${k}" name="country" value="${k}" data-p="country" data-re="1" ${F.country === k ? 'checked' : ''} ${U.errors.country ? 'aria-invalid="true"' : ''}>${art(k)}<span>${esc(M.countries[k].name)}</span></label>`).join('') + (find || U.allLands ? '' : `<button type="button" class="b" data-a="lands">Show all ${all.length} countries</button>`);
}
const picker = F => `<fieldset class="pick"><legend>Where ${M.me.role === 'agent' ? 'is the client' : 'are you'} going?</legend><label class="f seek"><span class="vh">Find a country</span><input id="seek" type="search" value="${esc(U.find)}" placeholder="Find a country" autocomplete="off"></label><div id="lands">${landList(F)}</div>${U.errors.country ? `<em class="err">${esc(U.errors.country)}</em>` : ''}</fieldset>`;
const bankText = () => M.bank ? esc(M.bank) : 'Our bank details will appear here once the business account is open. This is a sample.';
const notes = l => l?.length ? `<ul class="tips">${l.map(([c, t]) => `<li class="${c}">${esc(t)}</li>`).join('')}</ul>` : '';
const consent = () => { const F = U.form, kids = F.travellers.some(t => t.kind !== 'Adult'), others = F.travellers.length > 1 || M.me.role === 'agent' || F.for_user; return `<fieldset class="agree"><legend>Your permission</legend><p>To handle this visa we use the names, passport and PAN details, dates of birth, contact details and documents you give here. We pass them to the visa centre and the consulate of the country you chose, and to nobody else. You can ask for a copy, a correction or deletion at any time. <button type="button" class="ln" data-a="privacy">Read the full notice</button></p>
  ${kids ? `<label class="ck"><input type="checkbox" id="f-parent_consent" data-p="parent_consent" ${F.parent_consent ? 'checked' : ''}><span>I am the parent or guardian of the travellers under 18, or act with their written permission. ${U.errors.parent_consent ? `<em class="err">${esc(U.errors.parent_consent)}</em>` : ''}</span></label>` : ''}
  <label class="ck"><input type="checkbox" id="f-consent" data-p="consent" ${F.consent ? 'checked' : ''}><span>I agree that passport and travel data may be processed to handle this visa application${others ? ', and every traveller has agreed to it' : ''}. ${U.errors.consent ? `<em class="err">${esc(U.errors.consent)}</em>` : ''}</span></label></fieldset>`; };
const WHO = { you: 'You bring', company: 'Your company gives', host: 'The host gives', us: 'We prepare, you sign' };
/** "You bring 5 papers. Your company gives 1, the host gives 1, and we prepare 2." */
const tally = l => { const n = w => l.filter(d => d.required && d.by === w).length, p = [n('company') && `your company gives ${n('company')}`, n('host') && `the host gives ${n('host')}`, n('us') && `we prepare ${n('us')}`].filter(Boolean); return `You bring ${n('you')} paper${n('you') === 1 ? '' : 's'}${p.length ? `. ${p.join(', ').replace(/^./, c => c.toUpperCase())}` : ''}.`; };
const named = (d, l) => `${esc(d.name)}${d.person && l.length > 1 ? `, ${esc(d.person)}` : ''}`;
/** One line for each paper, however many people travel. */
function merged(l, n) {
  const m = new Map();
  for (const d of l) { const k = `${d.base}|${d.note}`; if (!m.has(k)) m.set(k, { ...d, who: [] }); if (d.traveller !== null) m.get(k).who.push(d.person || `traveller ${d.traveller + 1}`); }
  return [...m.values()].map(d => `<li><span><b>${esc(d.name)}</b>${n > 1 && d.who.length ? `, ${d.who.length === n ? `for each of the ${n} travellers` : `for ${esc(d.who.join(' and '))}`}` : ''}<br><small>${esc(d.note)}</small></span></li>`);
}
const docPlan = (docs, t) => Object.entries(WHO).map(([w, h]) => { const x = merged(docs.filter(d => d.required && d.by === w), t.length); return x.length ? `<h3 class="by">${h}</h3><ul class="chk">${x.join('')}</ul>` : ''; }).join('') + (docs.some(d => !d.required) ? (x => `<details class="spare"><summary>Only if the consulate asks (${x.length})</summary><ul class="chk">${x.join('')}</ul></details>`)(merged(docs.filter(d => !d.required), t.length)) : '');
function timing(F) {
  const c = M.countries[F.country];
  if (!c || !F.from_date) return '';
  const latest = plusDays(F.from_date, -(c.days + 3)), left = Math.round((Date.parse(latest) - Date.parse(S.today)) / 864e5);
  return `<p style="margin-top:18px"><span class="tag ${left < 0 ? 'bad' : left < 7 ? 'warn' : 'ok'}">${left < 0 ? 'Too late for normal processing' : left < 7 ? 'Tight' : 'Enough time'}</span> ${esc(inThe(c.name).replace(/^t/, 'T'))} takes about ${c.days} days, so file by ${day(latest)}.</p><p class="s">${c.src[1] ? 'Rules' : 'Sample rules, not yet checked with the consulate. Taken'} from ${esc(c.src[0])}. Read on ${day(M.checked)}.</p>`;
}
const feeTable = (f, words) => `${table(['Charge', 'Each', 'Travellers', 'Amount'], [['Embassy fee', f.per.embassy], ['Visa centre fee', f.per.centre], ['Our handling fee', f.per.handling], ['Courier', f.per.courier], ...f.extras.map(x => [esc(x.name), x.price])].map(([n, v]) => [n, inr(v), f.travellers, inr(v * f.travellers)]).concat([['GST, 18% on handling', '', '', inr(f.gst)], ['<b>Total</b>', '', '', `<b>${inr(f.total)}</b>`]]), [1, 2, 3])}<p class="s" style="margin-top:8px">${words ? `${esc(words)}. ` : ''}Sample rate card. Confirm with the embassy before use.</p>`;

const TRAVEL = ['answers.history', 'travellers', 'type', 'country', 'visa_type', 'entry', 'state', 'from_date', 'to_date', 'for_user'];
function stepErrors() {
  const F = U.form, e = {};
  if (U.step === 0) {
    if (M.me.role === 'admin' && !F.for_user) e.for_user = 'Choose a person.';
    if (!F.country) e.country = 'Choose a country.';
    if (M.countries[F.country]?.asks && !F.answers.history) e['answers.history'] = 'Choose one. It decides which documents you need.';
    if (F.type === 'Official' && F.travellers.slice(1).some(t => !t.user)) e.travellers = 'Choose a person for every traveller, or remove the empty one.';
    if (!F.state) e.state = 'Choose the state you live in.';
    if (!F.from_date || F.from_date <= S.today) e.from_date = 'Choose a future travel date.';
    if (!F.to_date || F.to_date < F.from_date) e.to_date = 'Return must be on or after the travel date.';
  }
  if (U.step === 1) {
    F.travellers.forEach((t, i) => {
      const s = (k, m) => { e[`travellers.${i}.${k}`] = m; };
      if (t.name.trim().length < 2) s('name', 'Enter the name as printed on the passport.');
      if (!/^[A-Za-z]\d{7}$/.test(t.passport.trim())) s('passport', 'One letter and seven digits, like Z0001234.');
      if (!t.issue) s('issue', 'Enter the issue date.');
      if (!t.expiry || t.expiry <= S.today) s('expiry', 'This passport has expired or the date is missing.');
      if ((t.kind === 'Adult' || t.pan) && t.kind !== 'Infant' && !/^[A-Za-z]{5}\d{4}[A-Za-z]$/.test(t.pan.trim())) s('pan', 'Five letters, four digits, one letter.');
      if (!t.dob) s('dob', 'Enter the date of birth.');
      if (F.type === 'Personal') { if (!t.gender) s('gender', 'Choose one.'); }
    });
    if (!/^\+?[\d ]{10,16}$/.test(F.contact.mobile.trim())) e['contact.mobile'] = 'Enter a mobile number with 10 or more digits.';
    if (F.type === 'Personal' && !/^\S+@\S+\.\S+$/.test(F.contact.email)) e['contact.email'] = 'Enter an email address.';
    if (F.type === 'Personal' && F.contact.address.trim().length < 8) e['contact.address'] = 'Enter the postal address.';
  }
  return e;
}
function checkStep() { U.errors = stepErrors(); return !Object.keys(U.errors).length; }
const focusError = () => { const x = $('[aria-invalid=true]'); if (x) x.focus(); else window.scrollTo(0, 0); };
async function nextStep() {
  const F = U.form, last = U.step === (F.type === 'Personal' ? 3 : 2);
  if (!checkStep()) { render(); focusError(); stumble(); return; }
  saveDraft();
  if (!last) {
    U.step++;
    if (U.step === 2) { U.quote = null; render(); U.quote = await api('/quote', F); }
    render(); window.scrollTo(0, 0); return;
  }
  if (F.travellers.some(t => t.kind !== 'Adult') && !F.parent_consent) { U.errors = { parent_consent: 'A parent or guardian must agree for anyone under 18.' }; render(); $('#f-parent_consent').focus(); return; }
  if (!F.consent) { U.errors = { consent: 'Consent is needed before we can process passport data.' }; render(); $('#f-consent').focus(); return; }
  try {
    const { code } = await api('/apps', F);
    U.form = null; U.thanks = code; U.chat = []; U.trip = null; U.trace.copilot = null; dropDraft();
    S = await api('/state'); location.hash = `case-${code}`; window.scrollTo(0, 0);
  } catch (e) {
    U.errors = e.fields || {};
    const k = Object.keys(U.errors);
    if (k.some(x => TRAVEL.includes(x))) U.step = 0; else if (k.some(x => /^(travellers|contact)/.test(x))) U.step = 1;
    render(); toast(e.message); focusError();
  }
}

// Lists
function filters(key, f, extra = '') {
  const n = Object.entries(f).filter(([k, v]) => k !== 's' && v).length;
  return `<div class="find"><label class="f"><span>Search</span><input id="${key}-s" data-l="${key}.s" value="${esc(f.s)}" placeholder="Name, number or country"></label><details data-d="${key}" ${U.open?.[key] ? 'open' : ''}><summary class="b">${icon('filter')}Filters${n ? ` <span class="n">${n}</span>` : ''}</summary><div class="g"><label class="f"><span>Applied from</span><input type="date" id="${key}-from" data-l="${key}.from" value="${esc(f.from)}"></label><label class="f"><span>Applied until</span><input type="date" id="${key}-to" data-l="${key}.to" value="${esc(f.to)}"></label>${extra}</div></details></div>`;
}
const dateOf = ms => new Date(ms + 5.5 * 36e5).toISOString().slice(0, 10);
const applied = a => dateOf(a.created_at);
function filt(l, f) {
  const s = (f.s || '').trim().toLowerCase();
  return l.filter(a => (s.length < 2 || `${a.code} ${a.owner} ${a.country_name} ${a.purpose}`.toLowerCase().includes(s)) && (!f.from || applied(a) >= f.from) && (!f.to || applied(a) <= f.to)
    && ['country', 'type', 'approval', 'dept', 'bu', 'cost_centre', 'cost_code', 'manager', 'visa_type', 'company'].every(k => !f[k] || a[k] === f[k]) && (!f.status || (f.status === 'Cancelled' ? a.cancelled_at : a.visa_status === f.status && !a.cancelled_at)) && (!f.name || a.owner === f.name));
}
const shown = a => a.cancelled_at ? 'Cancelled' : a.visa_status;
const C = {
  code: ['Number', a => a.code, link], applied: ['Applied', a => a.created_at, a => day(applied(a))], who: ['Traveller', a => a.owner], place: ['Country', a => a.country_name, place], type: ['Type', a => a.type],
  approval: ['Approval', a => a.approval, a => tag(a.approval)], status: ['Visa status', shown, a => tag(shown(a))], checklist: ['Checklist', checklist, checkCell],
};
function history() {
  const l = filt(S.apps, U.hist), co = M.me.role === 'coordinator', del = a => `<button class="b q x" data-a="del" data-v="${a.code}">Delete</button>`;
  return head({ employee: 'My visas', agent: 'Client visas' }[M.me.role] || 'Visa history', '', `<button class="b" data-a="csv" data-v="hist">Export to Excel</button>`) + filters('hist', U.hist) + sorted('hist', l, [C.code, C.applied, C.who, C.place, C.type, C.approval,
    ['Approver', a => a.approver_role ? a.decided_by || (a.approver_role === 'manager' ? a.manager : 'Travel coordinator') : 'None needed'], C.checklist, C.status,
    ...(co ? [['Delete', null, a => a.approval === 'Approved' ? '<small>Approved</small>' : del(a)]] : [])], a => co && a.approval !== 'Approved' ? del(a) : '');
}
function decided() {
  const l = S.apps.filter(a => ['Approved', 'Rejected'].includes(a.approval));
  return head('Approved and rejected trips') + sorted('decided', l, [C.code, C.applied, C.who, C.type, C.place, ['Travellers', a => a.traveller_count, null, true], ['Decided by', a => a.decided_by], ['Decision', a => a.approval, a => `${tag(a.approval)}${a.decision_note ? `<br><small>${esc(a.decision_note)}</small>` : ''}`]]);
}
function track() {
  const c = (U.track || '').trim().toUpperCase(), code = /^\d+$/.test(c) ? `VV-${c}` : c, a = U.tracked && S.apps.find(x => x.code === code);
  return head('Track a visa') + `<form data-f="track" class="row" style="max-width:560px;margin-bottom:28px"><label class="f" style="flex:1"><span>Application number</span><input id="track" value="${esc(U.track)}" placeholder="VV-1041"></label><button class="b p" style="align-self:end">Track</button></form>${!U.tracked ? `<section><h2>Or pick one</h2>${S.apps.some(open) ? rowsList(S.apps.filter(open)) : '<p class="empty">No open applications.</p>'}</section>` : ''}${U.tracked ? a ? `<div class="panel">${journey(a)}</div><div style="max-width:620px">${sticker(a)}</div>` : '<p class="empty">No application with that number that you can open.</p>' : ''}`;
}
function approvals() {
  const l = S.apps.filter(canDecide), up = M.me.role === 'manager' && S.apps.filter(a => a.approval === 'Pending' && a.approver_role === 'coordinator');
  return head('Approvals', M.me.role === 'manager' ? 'If you do not answer in 24 hours, the request goes to the travel coordinator.' : 'Requests a manager did not answer in 24 hours.', '<button class="b" data-a="clock">Move demo clock 24 hours</button>') + (l.length ? l.map(a => {
    const left = a.created_at + 864e5 - S.now, t = U.trace[`brief-${a.code}`], e = U.reject === a.code;
    return `<div class="card pic">${art(a.country)}<div><div class="row end" style="margin:0"><h2>${esc(a.owner)} to ${esc(inThe(a.country_name))}</h2>${a.approver_role === 'manager' ? `<span class="tag ${left < 6 * 36e5 ? 'warn' : ''}">${Math.max(1, Math.ceil(left / 36e5))} hours left</span>` : '<span class="tag warn">Escalated to you</span>'}</div>
    <p>${day(a.from_date)} to ${day(a.to_date)}. ${esc(a.purpose)}</p><small>${link(a)}, visa cost about ${inr(a.fees.total)}</small>
    ${t ? `<div style="margin-top:14px">${trace(t)}${t.result ? `<p class="pre">${nice(t.result.text)}</p>${by(t)}` : ''}</div>` : ''}
    ${e ? `<form data-f="reject" data-v="${a.code}" class="row"><label class="f" style="flex:1 1 260px"><span>Reason for ${esc(a.owner)}</span><input id="why" name="note" maxlength="400" required></label><button class="b x" style="align-self:end">Reject trip</button><button type="button" class="b q" style="align-self:end" data-a="unreject">Cancel</button></form>`
      : `<div class="row"><button class="b p" data-a="approve" data-v="${a.code}">Approve</button><button class="b x" data-a="reject" data-v="${a.code}">Reject</button><button class="b q" data-a="brief" data-v="${a.code}">Brief me</button></div>`}</div></div>`;
  }).join('') : '<p class="empty">Nothing is waiting for your approval.</p>') + (up?.length ? `<section style="margin-top:28px"><h2>Moved to the travel coordinator</h2>${both(up, table(['Number', 'Traveller', 'Country'], up.map(a => [link(a), esc(a.owner), esc(a.country_name)])))}</section>` : '');
}
function reports() {
  const f = U.mis, l = filt(S.apps, f), uniq = k => [...new Set(S.apps.map(a => a[k]).filter(Boolean))].sort(), t = U.trace.report;
  const sel = (k, n, o) => `<label class="f"><span>${n}</span><select id="mis-${k}" data-l="mis.${k}"><option value="">All</option>${o.map(x => { const [v, s] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}" ${f[k] === v ? 'selected' : ''}>${esc(s)}</option>`; }).join('')}</select></label>`;
  const bars = (title, c) => { const max = Math.max(1, ...c.map(x => x[1])); return `<section class="panel"><h2>${title}</h2><div class="bars">${c.map(([s, n]) => `<span>${esc(s)}</span><span><i style="width:${n / max * 100}%"></i></span><b>${n}</b>`).join('')}</div></section>`; };
  const count = [...M.statuses, 'Cancelled'].map(s => [s, l.filter(a => shown(a) === s).length]).filter(x => x[1]), lands = [...new Set(l.map(a => a.country_name))].map(c => [c, l.filter(a => a.country_name === c).length]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return head('Reports', '', '<button class="b" data-a="csv" data-v="mis">Export to Excel</button>') + `<form data-f="report" class="row panel askr"><label class="f" style="flex:1 1 280px"><span>Ask in your own words</span><input id="rq" name="q" placeholder="Official trips to Germany with a mismatch" maxlength="300"></label><button class="b p" style="align-self:end">Show</button></form>
  ${t ? `<div style="margin-bottom:18px">${trace(t)}${t.state === 'failed' ? nice(t.result?.text) : by(t)}</div>` : ''}
  ${filters('mis', f, sel('name', 'Applicant', uniq('owner')) + sel('country', 'Country', Object.entries(M.countries).map(([k, c]) => [k, c.name])) + sel('status', 'Visa status', [...M.statuses, 'Cancelled']) + sel('approval', 'Trip approval', ['Approved', 'Rejected', 'Pending', 'Not required']) + sel('type', 'Purpose', ['Official', 'Personal']) + sel('visa_type', 'Visa type', M.visa_types) + sel('company', 'Company', uniq('company')) + sel('dept', 'Department', uniq('dept')) + sel('bu', 'Business unit', uniq('bu')) + sel('cost_centre', 'Cost centre', uniq('cost_centre')) + sel('cost_code', 'Cost code', uniq('cost_code')) + sel('manager', 'Reporting manager', uniq('manager')))}
  <div class="row end" style="margin-bottom:18px"><b>${l.length} application${l.length === 1 ? '' : 's'}, ${inr(l.filter(a => a.approval !== 'Rejected' && !a.cancelled_at).reduce((s, a) => s + a.fees.total, 0))} in fees</b><button class="b q" data-a="mis-clear">Clear filters</button></div>
  ${count.length ? `<div class="two half">${bars('By visa status', count)}${bars('By country', lands)}</div>` : ''}
  ${sorted('mis', l, [C.code, C.applied, ['Invoice', invoiceNo, a => a.checklist_at ? `<a href="#invoice-${esc(a.code)}">${invoiceNo(a)}</a>` : '<small>Not raised</small>'], C.who, ['Passport', a => a.travellers[0].passport.slice(-4), a => `<span class="nw">${masked(a.travellers[0].passport)}</span>`], C.type, C.place, ['Company', a => a.company], ['Department', a => a.dept], ['Business unit', a => a.bu], ['Cost centre', a => a.cost_centre, a => `<span class="nw">${esc(a.cost_centre)}</span>`], ['Cost code', a => a.cost_code, a => `<span class="nw">${esc(a.cost_code)}</span>`], ['Travel date', a => a.from_date, a => day(a.from_date)], ['Amount', a => a.fees.total, a => inr(a.fees.total), true], C.approval, C.status])}`;
}
function csv(l) {
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replaceAll('"', '""')}"`; };
  const rows = [['Application', 'Applied', 'Invoice', 'Traveller', 'Employee ID', 'Passport', 'Purpose', 'Visa type', 'Country', 'Company', 'Department', 'Business unit', 'Cost centre', 'Cost code', 'Manager', 'Travellers', 'Travel date', 'Return date', 'Amount INR', 'Trip approval', 'Checklist', 'Visa status'],
    ...l.map(a => [a.code, applied(a), a.checklist_at ? `INV-${a.code.slice(3)}` : '', a.owner, a.emp_no, `ends ${a.travellers[0].passport.slice(-4)}`, a.type, a.visa_type, a.country_name, a.company, a.dept, a.bu, a.cost_centre, a.cost_code, a.manager, a.traveller_count, a.from_date, a.to_date, a.fees.total, a.approval, checklist(a), shown(a)])];
  const u = URL.createObjectURL(new Blob([`\ufeff${rows.map(r => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' })), x = document.createElement('a');
  x.href = u; x.download = `visavara-${S.today}.csv`; x.click(); setTimeout(() => URL.revokeObjectURL(u), 5000);
}
/** Real delivery in the demo: the visitor's own mailbox for emails, and their own phone for short messages. */
function mailBox() {
  if (!S.live) return '';
  if (!M.mail) return '<section class="panel"><h2>Get these messages for real</h2><p class="s">Email is not connected yet. Text and WhatsApp messages below open on your own phone.</p></section>';
  if (!U.follow) { loadOnce('follow', async () => await api('/follow') || { none: 1 }); return ''; }
  const f = U.follow;
  return `<section class="panel"><h2>${f.email ? 'Your mailbox is connected' : 'Get these messages in your own mailbox'}</h2>${f.email ? `<p>Emails for ${esc(M.me.name)} now also go to <b data-raw>${esc(f.email)}</b>. ${f.left} are left for today. It stops by itself after one day.</p><button class="b" data-a="mail-stop" style="margin-top:12px">Stop</button>`
    : f.code ? `<p class="s">We sent a code to <b data-raw>${esc(f.code)}</b>. It can take a minute.</p><form data-f="mail-code" class="row"><label class="f" style="flex:1 1 200px"><span>6-digit code</span><input id="mb-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><button class="b p" style="align-self:end">Connect</button><button type="button" class="b q" style="align-self:end" data-a="mail-again">Use another address</button></form>`
      : `<p class="s">You get the emails that ${esc(M.me.name)} would get, for one day. The manager's email has a link that approves the trip without signing in.</p><form data-f="mail" class="row"><label class="f" style="flex:1 1 240px"><span>Your email</span><input id="mb-mail" name="email" type="email" autocomplete="email" maxlength="160" required></label><button class="b p" style="align-self:end">Send me a code</button></form>`}</section>`;
}
const onPhone = m => { const t = encodeURIComponent(m.body); return m.channel === 'whatsapp' ? `<div class="row"><a class="b" href="https://wa.me/?text=${t}" target="_blank" rel="noopener">Send it with my WhatsApp</a></div>` : m.channel === 'sms' ? `<div class="row"><a class="b" href="sms:?&body=${t}">Send it from my phone</a><a class="b" href="https://wa.me/?text=${t}" target="_blank" rel="noopener">Use WhatsApp</a></div>` : ''; };
function inbox() {
  const kind = { email: 'Email', sms: 'Text message', whatsapp: 'WhatsApp' }, f = U.box || '', l = S.emails.filter(m => !f || m.channel === f);
  return head('Messages', S.live ? 'Every message the platform writes appears here at once, on every device. You can also have them delivered.' : M.mail && !M.demo ? 'Emails are sent for real. Automatic text and WhatsApp messages start when a provider is connected.' : 'What the platform would send.') + mailBox() + `<div class="seg" role="group" aria-label="Show">${[['', 'All'], ...Object.entries(kind)].map(([k, t]) => `<button data-a="box" data-v="${k}" aria-pressed="${k === f}">${t}</button>`).join('')}</div>
  ${l.length ? l.map(m => `<details class="card" data-d="m${m.id}" ${U.open?.[`m${m.id}`] ? 'open' : ''}><summary><span class="tag">${kind[m.channel]}</span> <b data-raw>${esc(m.subject)}</b><br><small>To ${esc(m.to_addr)}${m.cc_addr ? `, copy to ${esc(m.cc_addr)}` : ''}, ${when(m.at)}${m.sent_at ? ', delivered by email' : ''}</small></summary><p class="pre" data-raw>${nice(m.body).replace(/https:\/\/\S+#decide-\S+/, u => `<a href="#${u.split('#')[1]}">Open the request</a>`)}</p>${onPhone(m)}</details>`).join('') : '<p class="empty">Nothing here yet. Messages appear when something happens on a case.</p>'}
  ${M.me.role === 'admin' ? '' : `<section style="margin-top:28px"><h2>How we tell you</h2><p class="s">Emails always come. Choose what else you want.</p>${U.prefs ? `<label class="ck"><input type="checkbox" id="pr-sms" data-c="pref" ${U.prefs.notify_sms ? 'checked' : ''}><span>Text messages</span></label><label class="ck"><input type="checkbox" id="pr-wa" data-c="pref" ${U.prefs.notify_wa ? 'checked' : ''}><span>WhatsApp messages</span></label>` : (loadOnce('prefs', () => api('/profile')), '')}</section>`}`;
}
/** Loads something a page needs, once, and draws the page again. */
const loading = {};
function loadOnce(k, fn) { if (loading[k]) return; loading[k] = true; fn().then(d => { U[k] = d; }, e => toast(e.message)).finally(() => { loading[k] = false; if (U[k]) render(); }); }
function people() {
  if (!U.dir) { loadOnce('dir', () => api('/people')); return head('Companies and people') + '<p class="boot">Opening the list</p>'; }
  const D = U.dir, s = (U.who || '').trim().toLowerCase(), l = D.people.filter(p => !s || `${p.name} ${p.email} ${p.dept} ${p.company} ${p.emp_no}`.toLowerCase().includes(s)), mgr = id => D.people.find(p => p.id === id)?.name || '';
  const state = p => !p.active ? tag('Switched off') : p.joined ? tag('Joined').replace('tag ', 'tag ok') : p.invited ? tag('Invited').replace('tag ', 'tag warn') : M.demo ? tag('Sample') : tag('Not invited');
  return head(M.me.role === 'admin' ? 'Companies and people' : 'Company and people', 'Only people on this list, or with a company code and a company email, can register.', `<button class="b p" data-a="person">${icon('people')}Add a person</button>`)
  + `<section><div class="row end sh"><h2>Companies</h2><button class="b" data-a="firm">Add a company</button></div><div class="cos">${D.companies.map(c => `<div class="panel"><h3>${esc(c.name)}</h3><p class="s">${c.people} ${c.people === 1 ? 'person' : 'people'}. Email: ${esc(c.domains.replaceAll(',', ', '))}</p><p>Join code <b class="mono">${esc(c.join_code)}</b></p><div class="row"><button class="b" data-a="firm" data-v="${c.id}">Edit</button><button class="b q" data-a="newcode" data-v="${c.id}">Replace code</button></div></div>`).join('')}</div></section>
  <section><div class="row end sh"><h2>People</h2><label class="f"><span class="vh">Find a person</span><input id="who" value="${esc(U.who)}" placeholder="Find a person" autocomplete="off"></label></div>
  ${table(['Name', 'Role', 'Company', 'Department', 'Cost centre', 'Cost code', 'Manager', 'Account', ''], l.map(p => [`<b>${esc(p.name)}</b><br><small>${esc(p.email)}</small>`, ROLE[p.role], esc(p.company), `${esc(p.dept)}${p.bu ? `<br><small>${esc(p.bu)}</small>` : ''}`, esc(p.cost_centre), esc(p.cost_code), esc(mgr(p.manager_id)), state(p), p.role === 'admin' ? '' : `<button class="b" data-a="person" data-v="${p.id}">Edit</button>`]))}</section>`;
}
function personBox(id) {
  const D = U.dir, p = D.people.find(x => x.id === Number(id)) || { role: 'employee', company: D.companies[0]?.name }, opt = (l, v) => l.map(([k, t]) => `<option value="${esc(k)}" ${String(k) === String(v ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const t = (n, label, o = '') => `<label class="f"><span>${label}</span><input name="${n}" value="${esc(p[n])}" maxlength="160" ${o}></label>`;
  const d = dialog(`<h2>${p.id ? esc(p.name) : 'Add a person'}</h2><form class="g">${t('name', 'Name', 'required')}${t('email', 'Work email', 'type="email" required')}<label class="f"><span>Role</span><select name="role">${opt(Object.entries(ROLE).filter(x => x[0] !== 'admin' && (M.me.role === 'admin' || x[0] !== 'agent')), p.role)}</select></label><label class="f"><span>Company</span><select name="company">${opt([...D.companies.map(c => [c.name, c.name]), ...(p.role === 'agent' ? [[p.company, p.company]] : [])], p.company)}</select></label>${t('title', 'Designation')}${t('emp_no', 'Employee ID')}${t('dept', 'Department')}${t('bu', 'Business unit')}${t('cost_centre', 'Cost centre')}${t('cost_code', 'Cost code')}<label class="f"><span>Reporting manager</span><select name="manager_id">${opt([['', 'None'], ...D.people.filter(x => x.active && ['manager', 'coordinator'].includes(x.role) && x.id !== p.id).map(x => [x.id, x.name])], p.manager_id)}</select></label><p class="err" data-e style="grid-column:1/-1"></p><div class="row" style="grid-column:1/-1"><button class="b p">Save</button><button type="button" class="b" data-x>Cancel</button>${p.id && p.id !== M.me.id ? `<button type="button" class="b q" data-invite>${p.joined ? 'Reset sign-in' : 'New invitation'}</button><button type="button" class="b q" data-off>${p.active ? 'Switch off' : 'Switch on'}</button>` : ''}</div></form>`);
  const again = async () => { U.dir = await api('/people'); render(); };
  $('form', d).onsubmit = async e => { e.preventDefault(); try { const r = await api('/people', { ...Object.fromEntries(new FormData(e.target)), id: p.id }); d.close(); await again(); if (r.invite) codeBox(r.invite, e.target.name.value); else toast('Saved.'); } catch (x) { $('[data-e]', d).textContent = x.message; } };
  const inv = $('[data-invite]', d), off = $('[data-off]', d);
  if (inv) inv.onclick = async () => { if (p.joined && !await confirmBox('Reset this sign-in?', 'The old password stops working at once.', 'Reset')) return; try { const r = await api(`/people/${p.id}/invite`, {}); d.close(); await again(); codeBox(r.invite, p.name); } catch (x) { $('[data-e]', d).textContent = x.message; } };
  if (off) off.onclick = async () => { try { await api(`/people/${p.id}/active`, { on: !p.active }); d.close(); await again(); } catch (x) { $('[data-e]', d).textContent = x.message; } };
}
const codeBox = (code, name) => dialog(`<h2>Invitation for ${esc(name)}</h2><p>Give this code to ${esc(name)} yourself. They choose "Join your company" and enter it with their work email. It works once, and we do not show it again.</p><p class="code mono">${esc(code)}</p><button class="b p" data-x>Done</button>`);
function firmBox(id) {
  const c = U.dir.companies.find(x => x.id === Number(id)) || {};
  const d = dialog(`<h2>${c.id ? esc(c.name) : 'Add a company'}</h2><form><label class="f"><span>Company name</span><input name="name" value="${esc(c.name)}" maxlength="80" required></label><label class="f" style="margin-top:12px"><span>Email domains, separated by commas</span><input name="domains" value="${esc(c.domains)}" placeholder="example.com" maxlength="300" required></label><p class="err" data-e></p><div class="row" style="margin-top:16px"><button class="b p">Save</button><button type="button" class="b" data-x>Cancel</button></div></form>`);
  $('form', d).onsubmit = async e => { e.preventDefault(); try { await api('/companies', { ...Object.fromEntries(new FormData(e.target)), id: c.id }); d.close(); U.dir = await api('/people'); render(); toast('Saved.'); } catch (x) { $('[data-e]', d).textContent = x.message; } };
}
function keys() {
  if (!U.keys) { loadOnce('keys', () => api('/keys')); return head('API keys') + '<p class="boot">Opening your keys</p>'; }
  const o = location.origin;
  return head('API keys', 'Connect your own site or system. A key acts as you, so keep it on your server and never in a web page.', `<button class="b p" data-a="newkey">${icon('keys')}Make a key</button>`)
  + `<section>${table(['Name', 'Ends with', 'Made', 'Last used', ''], U.keys.map(k => [esc(k.name), `<span class="mono">${esc(k.tail)}</span>`, when(k.created_at), k.used_at ? when(k.used_at) : 'Never', `<button class="b q x" data-a="dropkey" data-v="${k.id}">Remove</button>`])).replace('Nothing matches.', 'You have no keys yet.')}</section>
  <section class="panel"><h2>What a key can do</h2><ul class="chk">${[['GET /api/v1/countries', 'Every destination, its processing time and where its rules come from'], ['POST /api/v1/requirements', 'The document list, notices and fees for one trip'], ['POST /api/v1/applications', 'Apply for a visa. The body has the same fields as the form'], ['GET /api/v1/applications', 'Your applications with their status'], ['GET /api/v1/applications/VV-1033', 'One application']].map(([a, b]) => `<li><span><code>${a}</code><br><small>${b}</small></span></li>`).join('')}</ul><pre class="codebox">curl ${esc(o)}/api/v1/requirements \\
  -H "Authorization: Bearer YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"country":"VN","type":"Personal"}'</pre></section>`;
}
const KINDS = { deletion: 'Deletion', correction: 'Correction', grievance: 'Complaint' };
const contactCard = () => `<dl class="facts"><div><dt>Helpline</dt><dd>${M.helpline ? esc(M.helpline) : '<span class="tag warn">To be added before launch</span>'}</dd></div><div><dt>Grievance officer</dt><dd>${M.grievance.name ? esc(M.grievance.name) : '<span class="tag warn">To be named before launch</span>'}</dd></div><div><dt>Grievance contact</dt><dd>${M.grievance.contact ? esc(M.grievance.contact) : '<span class="tag warn">To be added before launch</span>'}</dd></div></dl>`;
function privacy() {
  const admin = M.me.role === 'admin', l = S.requests;
  return head(admin ? 'Requests and complaints' : 'Privacy and complaints', admin ? 'Answer within 30 days, and never later than 90.' : 'See what we hold about you, correct it, ask us to delete it, or tell us what went wrong.', '<button class="b" data-a="privacy">Read the privacy notice</button>')
  + (admin ? '' : `<div class="two eq"><section class="panel"><h2>Your data</h2><div class="row" style="margin-top:10px"><button class="b" data-a="mydata">Download my data</button><button class="b x" data-a="forget">Ask us to delete it</button></div><p class="s" style="margin-top:12px">Deletion removes your passport and PAN details, finished applications and their files. Your work record stays with your company. Trips in progress must be cancelled first.</p></section>
  <section class="panel"><h2>Tell us</h2><form data-f="ask"><label class="f"><span>What is it about?</span><select name="kind"><option value="grievance">A complaint</option><option value="correction">Something about me is wrong</option></select></label><label class="f" style="margin-top:12px"><span>What happened?</span><textarea name="text" rows="4" minlength="10" maxlength="1500" required></textarea></label><button class="b p" style="margin-top:14px">Send</button></form></section></div>`)
  + `<section><h2>${admin ? 'All requests' : 'Your requests'}</h2>${l.length ? l.map(r => { const left = Math.ceil((r.at + 30 * 864e5 - S.now) / 864e5); return `<div class="card"><div class="row end" style="margin:0"><h3>${KINDS[r.kind]} ${r.id}${admin ? `, ${esc(r.person)}` : ''}</h3>${r.state === 'open' ? `<span class="tag ${left < 7 ? 'bad' : 'warn'}">${left > 0 ? `${left} days left` : 'Overdue'}</span>` : tag('Answered').replace('tag ', 'tag ok')}</div><small>${when(r.at)}</small>${r.text ? `<p class="pre">${esc(r.text)}</p>` : ''}${r.reply ? `<p class="pre"><b>Answer:</b> ${esc(r.reply)}</p>` : ''}${admin && r.state === 'open' ? `<form data-f="answer" data-v="${r.id}" style="margin-top:12px"><label class="f"><span>Your answer</span><textarea name="reply" rows="3" minlength="5" maxlength="600" required></textarea></label>${r.kind === 'deletion' ? '<label class="ck"><input type="checkbox" name="erase"><span>Delete this person\'s identity details, finished applications and files now</span></label>' : ''}<button class="b p" style="margin-top:10px">Send answer</button></form>` : ''}</div>`; }).join('') : '<p class="empty">Nothing yet.</p>'}</section>
  <section class="panel"><h2>Contact</h2>${contactCard()}</section>`;
}
const NOTICE = () => [
  ['What we collect', ['Name, date of birth, gender, marital status and work', 'Passport number and dates, and PAN', 'Mobile number, email and postal address', 'Travel dates, purpose and destination', 'The documents you add, such as bank statements and letters']],
  ['Why we need it', ['To prepare and file the visa application you ask for', 'To check documents against your application and tell you about mistakes', 'To get your manager\'s approval, raise the invoice and send the passport back', 'To keep you informed. We do not advertise to you or sell your data']],
  ['Who sees it', ['You, and the person who applied for you', 'Our visa team', 'Your manager and travel coordinator see the trip, not your passport number or files', 'The visa centre and the consulate of the country you chose', M.ai_kind === 'claude' ? 'IntelliAadhi reads documents automatically with an outside provider, which does not learn from them' : 'IntelliAadhi reads documents automatically, on our own server. It does not keep them or learn from them']],
  ['How long we keep it', [`Files are deleted ${M.file_days} days after a case closes`, 'Applications and logs stay for as long as the law asks, then go', 'The demo company is shared by everyone who tries it and starts fresh about once a week. Files added there are deleted within a day or so']],
  ['Your rights', ['See and download what we hold', 'Correct it, or ask us to delete it', 'Withdraw your permission. We then stop the application', 'Name someone to act for you', 'Complain to us, and then to the Data Protection Board of India']],
  ['How we protect it', ['Passport, PAN, documents and files are encrypted when stored', 'Every time the team opens a file it is written in the case record', 'If there is a breach we tell you without delay, and give the Board a full report within 72 hours']],
];
const noticeBox = () => dialog(`<h2>Privacy notice</h2><p class="s">Version ${esc(M.notice)}. A lawyer must review this text before real applicants use the service.</p>${NOTICE().map(([t, l]) => `<h3 style="margin:18px 0 4px">${t}</h3><ul class="dots">${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`).join('')}<h3 style="margin:18px 0 4px">Contact</h3>${contactCard()}<button class="b p" data-x style="margin-top:20px">Close</button>`);
function agents() {
  const s = S.settings, w = S.proposals.filter(p => p.state === 'waiting'), done = S.proposals.filter(p => p.state !== 'waiting').slice(0, 8);
  const set = (k, n, d) => `<div class="row end" style="padding:12px 0;border-bottom:1px solid var(--line)"><div style="flex:1 1 220px"><b>${n}</b><br><small>${d}</small></div><select id="set-${k}" data-c="set" data-v="${k}" aria-label="${n}" style="width:auto"><option value="ask" ${s[k] === 'ask' ? 'selected' : ''}>Ask me first</option><option value="auto" ${s[k] === 'auto' ? 'selected' : ''}>Run automatically</option></select></div>`;
  const lock = (n, d) => `<div class="row end" style="padding:12px 0;border-bottom:1px solid var(--line)"><div style="flex:1 1 220px"><b>${n}</b><br><small>${d}</small></div><span class="tag">People only</span></div>`;
  const flip = () => `<div class="row end" style="padding:12px 0;border-bottom:1px solid var(--line)"><div style="flex:1 1 220px"><b>Follow up when someone stops</b><br><small>After a day without progress, tells the applicant what is left</small></div><select id="set-nudge" data-c="set" data-v="nudge" aria-label="Follow up when someone stops" style="width:auto"><option value="auto" ${s.nudge !== 'off' ? 'selected' : ''}>Run automatically</option><option value="off" ${s.nudge === 'off' ? 'selected' : ''}>Off</option></select></div>`;
  const NAME = { copilot: 'Trip copilot', finish: 'Checklist helper', documents: 'Document checker', case: 'Case assistant', letter: 'Letter writer', brief: 'Approval brief', report: 'Report assistant' };
  return head('IntelliAadhi', 'The assistants prepare the work. You decide how much they may do alone.', '<button class="b p" data-a="run-all">Run the case assistant on open cases</button>') + `<div class="two"><div>${U.trace.all ? `<section class="card">${trace(U.trace.all)}</section>` : ''}<section><h2>Waiting for you</h2>${w.length ? w.map(proposal).join('') : '<p class="empty">No suggestions are waiting. Run the case assistant to get some.</p>'}</section>${done.length ? `<section><h2>Recently decided</h2>${done.map(proposal).join('')}</section>` : ''}
  <section><h2>Your assistants</h2><ul class="crew">${[['agents', 'Trip copilot', 'Turns a sentence into a finished application, ready to agree to'], ['apply', 'Document checker', 'Reads documents and compares them with the application'], ['track', 'Case assistant', 'Plans the next step on a case'], ['approvals', 'Escalation timer', 'Moves unanswered approvals after 24 hours'], ['help', 'Follow-up assistant', 'Notices when someone stops partway and tells them what is left'], ['inbox', 'Letter writer', 'Drafts the covering letter'], ['history', 'Approval brief', 'Sums up a trip for the approver'], ['reports', 'Report assistant', 'Turns questions into report filters']].map(([k, a, b]) => `<li><span class="ic">${icon(k)}</span><span class="w"><b>${a}</b><small>${b}</small></span></li>`).join('')}</ul></section></div>
  <div class="boxes"><section><h2>What the assistants may do</h2>${set('remind', 'Send reminders', 'Asks applicants for missing or wrong documents')}${set('slot', 'Hold appointments', 'Picks a slot that leaves enough processing time')}${flip()}${lock('Change case status', 'IntelliAadhi suggests, a person confirms')}${lock('Approve a trip, submit to a consulate, record a decision', 'The assistants cannot do these at all')}</section>
  <section><h2>Recent runs</h2>${S.runs.length ? `<ul class="chk">${S.runs.slice(0, 10).map(r => `<li><span>${NAME[r.agent] || esc(r.agent)}${r.app_code ? `, <a href="#case-${esc(r.app_code)}">${esc(r.app_code)}</a>` : ''}<br><small>${when(r.at)}</small></span><small>${r.state === 'done' ? (r.mode === 'ai' ? 'IntelliAadhi' : 'Rules') : esc(r.state)}</small></li>`).join('')}</ul>` : '<p class="empty">No runs yet.</p>'}</section>
  <section><h2>Demo controls</h2><div class="row"><button class="b" data-a="clock">Move clock 24 hours</button><button class="b x" data-a="reset">Reset sample data</button></div></section></div></div>`;
}

// Case
function journey(a) {
  const rej = a.outcome === 'Rejected' || a.visa_status === 'Visa rejected', st = ['Documents in order', 'Ready for submission', 'Submitted to consulate', 'Collected from consulate', rej ? 'Visa rejected' : 'Visa approved', 'Passport delivered'], i = st.indexOf(a.visa_status), ok = ['Approved', 'Not required'].includes(a.approval);
  if (a.cancelled_at) return `<p class="jn"><b>Cancelled ${when(a.cancelled_at)}</b></p>`;
  const L = [['Applied', 'ok'], [a.approval === 'Rejected' ? 'Trip rejected' : a.approval === 'Pending' ? 'Trip approval' : 'Trip approved', a.approval === 'Rejected' ? 'no' : ok ? 'ok' : 'on'], [a.visa_status === 'Data mismatch' ? 'Data mismatch' : 'Documents', a.visa_status === 'Data mismatch' ? 'no' : i >= 0 ? 'ok' : ok ? 'on' : ''],
    ...st.map((s, k) => [s, k === i ? (s === 'Visa rejected' ? 'no' : k === 5 ? 'ok' : 'on') : k < i ? (s === 'Visa rejected' ? 'no' : 'ok') : ''])];
  const c = Math.max(0, L.findLastIndex(x => x[1])), n = L[c + 1];
  return `<p class="jn"><b>Step ${c + 1} of ${L.length}: ${L[c][0]}</b>${n && L[c][1] !== 'no' ? `<small>Next: ${n[0]}</small>` : ''}</p><ol class="jour" aria-label="Progress">${L.map(([t, c]) => `<li class="${c}" ${c === 'on' ? 'aria-current="step"' : ''}>${t}</li>`).join('')}</ol>`;
}
function casePage(code) {
  const a = S.apps.find(x => x.code === code), me = M.me;
  if (!a) return head('Case not found', 'It may belong to another role, or it was deleted.') + '<a href="#home">Go home</a>';
  const mine = a.owner_id === me.id, admin = me.role === 'admin', openList = ['Approved', 'Not required'].includes(a.approval), early = M.statuses.indexOf(a.visa_status) < 3, edit = a.handles && openList && early && !a.cancelled_at, t = U.trace[`case-${code}`], ev = S.events.filter(e => e.app_code === code);
  const props = S.proposals.filter(p => p.app_code === code && p.state === 'waiting');
  const own = d => edit || (a.mine >= 0 && !a.handles && d.traveller === a.mine && openList && early && !a.cancelled_at);
  const doc = d => { const w = U.trace[`doc-${code}-${d.key}`], ed = own(d) && d.by !== 'us', view = d.base === 'form' ? `form-${code}` : d.base === 'cover' ? `letter-${code}` : ''; return `<div class="doc ${d.findings.length ? 'bad' : ''}"><div class="row"><div class="t"><label class="${ed ? 'ck' : ''}" style="padding:0;min-height:0">${ed ? `<input type="checkbox" id="d-${d.key}" data-c="tick" data-v="${d.key}" ${d.supplied ? 'checked' : ''}>` : ''}<span>${esc(d.name)}<br><small>${d.supplied ? `${esc(d.source || 'Supplied')}${d.checked_by ? `, read by ${d.checked_by === 'Built-in rules' ? 'the standard rules' : 'IntelliAadhi'}` : ''}${d.by === 'us' && view ? '. Check it and sign it' : ''}` : esc(d.note)}</small></span></label></div>
    ${d.verified ? tag('Verified').replace('tag ', 'tag ok') : d.findings.length ? '<span class="tag bad">Mismatch</span>' : ''}
    ${view && a.handles ? `<a class="b" href="#${view}">Open</a>` : ''}${d.has_file && (a.handles || d.traveller === a.mine) ? `<a class="b" href="/api/apps/${esc(code)}/docs/${esc(d.key)}/file" target="_blank" rel="noopener">Open file</a>` : ''}${d.base === 'company' && a.handles && !d.supplied ? `<a class="b" href="#letter-${esc(code)}.company.${d.traveller}">Get the text</a>` : ''}
    ${ed && w?.state !== 'running' ? `<button class="b" data-a="add" data-v="${d.key}">${d.supplied ? 'Replace' : 'Add file'}</button>` : ''}${admin && early && !a.cancelled_at && d.supplied ? `<button class="b" data-a="verify" data-v="${d.key}" data-w="${d.verified ? '' : 1}">${d.verified ? 'Undo' : 'Verify'}</button>` : ''}</div>
    ${d.findings.length ? `<ul class="fi">${d.findings.map(f => `<li>${nice(f.message)}</li>`).join('')}</ul>` : ''}${w?.state === 'running' || w?.state === 'failed' ? `<div style="margin-top:8px">${trace(w)}${w.result ? `<p class="err">${nice(w.result.text)}</p>` : ''}</div>` : ''}</div>`; };
  const need = a.documents.filter(d => d.required), spare = a.documents.filter(d => !d.required), group = a.travellers.length > 1, order = l => ['you', 'company', 'host', 'us'].flatMap(w => l.filter(d => d.by === w));
  const parts = group ? [...a.travellers.map((t, i) => [t.name, need.filter(d => d.traveller === i)]), ['For the whole trip', need.filter(d => d.traveller === null)]].filter(x => x[1].length).map(([t, l]) => `<details class="grp" data-d="g-${code}-${esc(t)}" ${(U.open?.[`g-${code}-${t}`] ?? true) ? 'open' : ''}><summary><b>${esc(t)}</b> <small>${l.filter(d => d.supplied).length} of ${l.length} ready${l.some(d => d.findings.length) ? ', with a mismatch' : ''}</small></summary>${order(l).map(doc).join('')}</details>`).join('') : order(need).map(doc).join('');
  const docs = `<section><div class="row end sh"><h2>Documents</h2><span class="row">${openList && !a.cancelled_at ? `<a class="b" href="#checklist-${esc(code)}">${icon('print')}Print list</a>` : ''}${edit && !a.checklist_at ? `${admin ? '' : `<button class="b p" data-a="finish" data-v="${code}" ${U.trace[`finish-${code}`]?.state === 'running' ? 'disabled' : ''}>Do the rest for me</button>`}<button class="b ${admin ? 'p' : ''}" data-a="submit" ${a.readiness.missing.length || a.readiness.findings ? 'disabled' : ''}>Submit checklist</button>` : a.checklist_at ? `<small>Submitted ${when(a.checklist_at)}</small>` : ''}</span></div>
  ${a.cancelled_at ? '<p class="empty">This trip is cancelled, so no documents are needed.</p>' : !openList ? `<p class="empty">${a.approval === 'Rejected' ? 'This trip was rejected, so no documents are needed.' : 'The checklist opens when the trip is approved.'}</p>` : `${edit ? `<p><b>${tally(a.documents)}</b></p><p class="s">Add a file and we check it now, or tick what you will hand over on paper. Files are stored encrypted for the visa team and deleted ${M.file_days} days after the case closes.</p>` : ''}
  ${parts}${spare.length ? `<details class="spare" data-d="s-${code}" ${U.open?.[`s-${code}`] ? 'open' : ''}><summary>Only if the consulate asks (${spare.length})</summary>${spare.map(d => doc({ ...d, name: group && d.person ? `${d.name}, ${d.person}` : d.name })).join('')}</details>` : ''}`}</section>`;
  const cou = a.courier, can = a.handles && openList && !a.cancelled_at, steps = l => `<ul class="trace">${l.log.map(([t, w]) => `<li><b>${esc(t)}</b> <span>${when(w)}</span></li>`).join('')}</ul>`;
  const courier = a.cancelled_at || !openList ? '' : `<section><h2>Pickup and return</h2>${cou.pickup ? `<p><b>Documents:</b> ${esc(cou.pickup.status.toLowerCase())}<br><small>${day(cou.pickup.date)}, ${esc(cou.pickup.window)}. Tracking ${esc(cou.pickup.ref)}</small></p>${a.pickup_address ? `<p class="s">${esc(a.pickup_address)}</p>` : ''}${steps(cou.pickup)}` : `<p class="s">${can && early ? 'A courier can collect your original papers, or you can drop them at our desk.' : 'No pickup was booked.'}</p>`}
  ${can && early && (!cou.pickup || cou.pickup.status === 'Booked') ? `<button class="b" data-a="pickup">${cou.pickup ? 'Change the pickup' : 'Book a pickup'}</button>` : ''}${admin && cou.pickup && cou.pickup.status !== 'Received by the visa team' ? ` <button class="b" data-a="courier" data-v="pickup">Mark ${cou.pickup.status === 'Booked' ? 'collected' : 'received'}</button>` : ''}
  ${cou.delivery ? `<p style="margin-top:12px"><b>Passport:</b> ${esc(cou.delivery.status.toLowerCase())}<br><small>Tracking ${esc(cou.delivery.ref)}</small></p>${steps(cou.delivery)}` : ''}${admin && ['Visa approved', 'Visa rejected'].includes(a.visa_status) ? `<button class="b" data-a="courier" data-v="delivery">${{ undefined: 'Send the passport back', Sent: 'Mark out for delivery', 'Out for delivery': 'Mark delivered' }[cou.delivery?.status]}</button>` : ''}<small style="display:block;margin-top:8px">Simulated courier</small></section>`;
  const why = a.refusal && M.refusals[a.refusal], again = (mine || a.created_by === me.id) && a.outcome === 'Rejected';
  const refused = why ? `<div class="card help"><h2>The visa was refused. Here is what you can do</h2><p style="margin-top:8px"><b>Reason given:</b> ${esc(why[0])}</p><p style="margin-top:8px">${esc(why[1])}</p><ol class="dots" style="margin-top:12px"><li>Read the refusal letter. It says whether you can appeal and by which date.</li><li>Decide with the visa team: appeal if the consulate made a mistake, apply again if something was missing.</li><li>Always declare this refusal in later applications. Hiding it can lead to a ban.</li></ol>${why[2].length ? `<p style="margin-top:12px"><b>Strengthen first:</b> ${[...new Set(why[2].map(k => a.documents.find(d => d.base === k)?.name).filter(Boolean))].map(esc).join(', ')}</p>` : ''}${again ? '<div class="row"><button class="b p" data-a="again">Apply again with these details</button></div>' : ''}<p class="s" style="margin-top:12px">General guidance, not legal advice. Nobody can promise a visa.</p></div>` : '';
  const rf = a.refund, money = rf ? `<div class="card"><h2>Refund of ${inr(rf.amount)}</h2>${rf.state === 'waiting' ? `<p>${admin ? 'Pay it back from the account that received the money, then record the reference.' : 'The visa team is checking it. You get an email when it is sent.'}</p>${admin ? `<form data-f="refund" class="row"><label class="f" style="flex:1 1 220px"><span>Bank reference, or your reason to decline</span><input id="rf-ref" name="ref" maxlength="200" required></label><button class="b p" name="ok" value="1" style="align-self:end">Record as paid</button><button class="b x" name="ok" value="" style="align-self:end">Decline</button></form>` : ''}` : `<p>${rf.state === 'paid' ? `Sent ${when(rf.done_at)}. Reference ${esc(rf.ref)}.` : `Declined: ${esc(rf.ref)}`}</p>`}</div>` : '';
  return `${U.thanks === code ? `<div class="card" style="background:var(--okbg)"><h2>Thank you. Your application number is ${esc(code)}</h2><p>${a.approval === 'Pending' ? `We have asked ${esc(a.approver_role === 'manager' ? a.manager : 'the travel coordinator')} to approve the trip. Your checklist opens after that.` : 'Your checklist is open below.'}</p></div>` : ''}${refused}${money}
  ${hero(a.country, `<span class="ref">${esc(a.code)}</span><h1>${esc(a.owner)} to ${esc(inThe(a.country_name))}</h1><p class="lede">${a.type} trip, ${day(a.from_date)} to ${day(a.to_date)}. ${esc(a.purpose)}</p><div class="row">${tag(stage(a))}${canDecide(a) ? '<a class="b p" href="#approvals">Go to approval</a>' : admin ? `<button class="b p" data-a="agent" data-v="${code}" ${t?.state === 'running' ? 'disabled' : ''}>${icon('agents')}Run the case assistant</button>` : ''}</div>`, 'slim')}
  <div class="panel">${journey(a)}</div>
  ${t ? `<div class="card"><h2 class="sh">Case assistant</h2>${trace(t)}${t.result ? `<p class="pre">${nice(t.result.text)}</p>${by(t)}` : ''}</div>` : ''}${(f => f ? `<div class="card"><h2 class="sh">Doing the rest for you</h2>${trace(f)}${f.result ? `<p class="pre">${nice(f.result.text)}</p>` : ''}</div>` : '')(U.trace[`finish-${code}`])}${props.map(proposal).join('')}
  ${open(a) && early ? notes(a.notices) : ''}
  <div class="two side-r"><div>${docs}</div>
  <div><section><h2>File readiness</h2><div class="now">${ring(a.readiness.score, 104)}<div><p><b>File by ${day(a.readiness.latest)}</b></p>${open(a) ? left(a) : ''}<small style="display:block;margin-top:6px">How complete the file is. It does not predict the consulate's decision.</small></div></div>
  <ul class="chk" style="margin-top:10px">${a.readiness.checks.map(c => `<li><span>${c.label}</span><span class="tag ${c.got === 1 ? 'ok' : c.got || ['verified', 'documents', 'supplied'].includes(c.key) ? 'warn' : 'bad'}">${nice(c.note)}</span></li>`).join('')}</ul></section>
  ${admin && openList && !a.cancelled_at && a.next.length ? `<section><h2>Move the case</h2>${a.next.map(n => `<div class="row" style="margin-bottom:8px"><button class="b" data-a="status" data-v="${n.status}" ${n.blocked ? 'disabled' : ''}>${n.status}</button>${n.blocked ? `<small style="flex:1 1 160px">${esc(n.blocked)}</small>` : ''}</div>`).join('')}${a.type === 'Personal' && !a.paid_at && a.pay_mode === 'Offline' ? `<button class="b" data-a="payment">Confirm offline payment ${esc(a.pay_ref)}</button>` : ''}</section>` : ''}
  ${M.pay && a.handles && !admin && a.type === 'Personal' && !a.paid_at && a.pay_mode === 'Online' && !a.cancelled_at ? `<section><h2>Payment</h2><p>${inr(a.fees.total)} is waiting.</p><button class="b p" data-a="pay">Pay online</button></section>` : ''}
  <section><h2>Appointment</h2>${a.slot ? `<p><b>${day(a.slot.date)}, ${esc(a.slot.time)}</b></p>` : '<p class="s">None held.</p>'}${admin && openList && early && !a.cancelled_at ? (U.slots?.code === code ? `<div class="chips" style="padding:10px 0 0">${U.slots.list.map(s => `<button data-a="hold" data-v="${s.id}">${day(s.date)}, ${s.time}${s.in_time ? '' : ' (too late)'}</button>`).join('')}</div>` : `<button class="b" style="margin-top:8px" data-a="slots">Find appointments</button>`) : ''}<small style="display:block;margin-top:6px">Simulated calendar</small></section>
  ${courier}
  <section><details><summary><b>Fees, ${inr(a.fees.total)}</b></summary>${feeTable(a.fees)}${a.checklist_at ? `<a class="b" style="margin-top:12px" href="#invoice-${esc(code)}">${icon('print')}Invoice ${invoiceNo(a)}</a>` : '<p class="s">The invoice is raised when the checklist is submitted.</p>'}</details></section>
  <section><h2>Travellers</h2><ul class="chk">${a.travellers.map(p => `<li><span>${esc(p.name)}</span><small>${esc(p.passport)}, expires ${day(p.expiry)}</small></li>`).join('')}</ul></section>
  <section><h2>Activity</h2><ul class="trace">${(U.allEvents === code ? ev : ev.slice(0, 10)).map(e => `<li><b>${esc(e.actor)}</b> ${nice(e.text)}<br><span>${when(e.at)}</span></li>`).join('')}</ul>${ev.length > 10 && U.allEvents !== code ? `<button class="b" style="margin-top:12px" data-a="events">Show all ${ev.length}</button>` : ''}</section>
  ${a.handles && !a.cancelled_at && M.statuses.indexOf(a.visa_status) < 5 && a.approval !== 'Rejected' ? `<section><button class="b q x" data-a="cancel">Cancel this trip</button></section>` : ''}</div></div>`;
}

// Papers to print
const invoiceNo = a => a.checklist_at ? `INV-${a.code.slice(3)}` : 'Not raised';
const paper = (title, a, body) => `<div class="row end noprint" style="margin-bottom:18px"><a class="b" href="#case-${esc(a.code)}">Back to ${esc(a.code)}</a><button class="b p" data-a="print">${icon('print')}Print or save as PDF</button></div><article class="paper"><header><div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt="">Visavara</div><div><h1>${title}</h1><p>Sample document, not for official use</p></div></header>${body}</article>`;
const facts = l => `<dl class="facts">${l.filter(x => x[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const noPaper = () => head('Nothing to print', 'This application is not one you can open, or it was deleted.') + '<a href="#home">Go home</a>';
function checklistPaper(code) {
  const a = S.apps.find(x => x.code === code); if (!a) return noPaper();
  const who = d => a.travellers.length > 1 && d.person ? `, ${esc(d.person)}` : '', part = (t, l) => l.length ? `<h2>${t}</h2><table class="ticks"><thead><tr><th>Applicant</th><th>Document</th><th>Visa team</th></tr></thead><tbody>${l.map(d => `<tr><td><i class="box ${d.supplied ? 'on' : ''}">${d.supplied ? '✓' : ''}</i></td><td><b>${esc(d.name)}${who(d)}</b><br><small>${esc(d.note)}</small></td><td><i class="box ${d.verified ? 'on' : ''}">${d.verified ? '✓' : ''}</i></td></tr>`).join('')}</tbody></table>` : '';
  return paper('Document checklist', a, facts([['Application', esc(a.code)], ['Traveller', esc(a.owner)], ['Destination', esc(a.country_name)], ['Visa', `${esc(a.visa_type)}, ${esc(a.entry.toLowerCase())} entry`], ['Travel dates', `${day(a.from_date)} to ${day(a.to_date)}`], ['File by', day(a.readiness.latest)]])
    + part('Required', a.documents.filter(d => d.required)) + part('Only if the consulate asks', a.documents.filter(d => !d.required)) + `${a.travellers.some(t => t.kind !== 'Adult') ? `<p>${esc(M.minor_note)}</p>` : ''}<p>The consulate may ask for more, and the decision is theirs alone.</p><div class="sign"><span>Applicant signature and date</span><span>Received by, visa team</span></div>`);
}
function invoicePaper(code) {
  const a = S.apps.find(x => x.code === code); if (!a) return noPaper();
  if (!a.checklist_at) return head('No invoice yet', 'The invoice is raised when the document checklist is submitted.') + `<a class="b" href="#case-${esc(code)}">Open ${esc(code)}</a>`;
  const pers = a.type === 'Personal', paid = pers ? (a.paid_at ? `${esc(a.pay_mode)}, reference ${esc(a.pay_ref)}, received ${day(dateOf(a.paid_at))}` : `${esc(a.pay_mode)}, reference ${esc(a.pay_ref)}, not confirmed yet`) : `Billed to cost centre ${esc(a.cost_centre)}`;
  return paper(a.paid_at ? 'Invoice and receipt' : 'Invoice', a, facts([['Invoice number', invoiceNo(a)], ['Invoice date', day(dateOf(a.checklist_at))], ['Application', esc(a.code)], ['Billed to', pers ? esc(a.owner) : `${esc(a.company)}, ${esc(a.bu)}`], ['Attention', pers ? '' : esc(a.manager || a.owner)], ['Cost centre', pers ? '' : esc(a.cost_centre)], ['Cost code', pers ? '' : esc(a.cost_code)], ['Address', pers ? esc(a.contact?.address) : 'Sample House, 1 Example Road, Mumbai'], ['Issued by', 'Visavara demo, sample GSTIN 00AAAAA0000A0Z0'], ['Destination', esc(a.country_name)]])
    + `<h2>Travellers</h2>${table(['Name', 'Passport', 'Visa', 'Travel date'], a.travellers.map(t => [esc(t.name), masked(t.passport), `${esc(a.visa_type)}, ${esc(a.entry.toLowerCase())}`, day(a.from_date)]))}<h2>Charges</h2>${feeTable(a.fees, a.words)}<p><b>Payment:</b> ${paid}</p><h2>Pay by bank transfer</h2><p>${bankText()} Quote ${invoiceNo(a)}.</p>
    <h2>Terms</h2><ul><li>Embassy and visa centre fees are passed on at cost and are not refunded if a visa is refused.</li><li>The consulate alone decides on a visa. This invoice does not promise one.</li><li>Tell us about any error within 7 days.</li></ul>`);
}

/** Every answer the official form asks for, laid out for checking and signing. */
function formPaper(code) {
  const a = S.apps.find(x => x.code === code); if (!a || !a.handles) return noPaper();
  return paper('Application data sheet', a, `<p>Our team copies these answers into the official ${esc(a.country_name)} form. Check every line, then sign.</p>` + a.travellers.map((t, i) => `<h2>${esc(t.name)}</h2>${facts([['Passport', esc(t.passport)], ['Issued', day(t.issue)], ['Expires', day(t.expiry)], ['Date of birth', day(t.dob)], ['PAN', esc(t.pan)], ['Gender', t.gender ? esc(t.gender) : ''], ['Marital status', t.gender && t.kind === 'Adult' ? esc(t.marital) : ''], ['Work', a.type === 'Official' && !i ? `${esc(a.title)}, ${esc(a.company)}` : t.kind === 'Adult' ? esc(t.work) : '']])}`).join('')
    + `<h2>Trip</h2>${facts([['Application', esc(a.code)], ['Destination', esc(a.country_name)], ['Visa', `${esc(a.visa_type)}, ${esc(a.entry.toLowerCase())} entry`], ['Arrives', day(a.from_date)], ['Leaves', day(a.to_date)], ['Reason', esc(a.purpose)], ['Lives in', esc(a.state)], ['Mobile', esc(a.contact.mobile)], ['Email', esc(a.contact.email || a.owner_email)], ['Address', esc(a.contact.address)]])}<div class="sign">${a.travellers.map(t => `<span>${esc(t.name)}, signature and date</span>`).join('')}</div>`);
}
/** Covering letters: the applicant's own, or the text for the company letterhead. */
function letterPaper(x) {
  const [code, kind, n] = x.split('.'), a = S.apps.find(y => y.code === code); if (!a || !a.handles) return noPaper();
  const k = `letter-${x}`, t = U.trace[k];
  if (!t) setTimeout(() => { if (!U.trace[k]) A.letter(x); });
  return `<div class="row end noprint" style="margin-bottom:18px"><a class="b" href="#case-${esc(code)}">Back to ${esc(code)}</a><span class="row"><button class="b" data-a="copy">Copy</button><button class="b p" data-a="print">${icon('print')}Print or save as PDF</button></span></div>
  <div class="noprint" style="max-width:860px;margin:0 auto 16px"><h1>${kind ? `Company letter${a.travellers[n] ? ` for ${esc(a.travellers[n].name)}` : ''}` : 'Covering letter'}</h1><p>${kind ? 'Paste it on your letterhead. The signatory signs and stamps it.' : 'It uses only the facts in this application. Read it, change what you like, then print and sign it.'}</p>${t ? trace(t) + by(t) : ''}</div>
  ${t?.result ? `<article class="paper"><textarea id="letter" class="sheet" rows="26" data-letter="${esc(x)}" aria-label="Letter">${esc(t.result.text)}</textarea><div class="onprint pre">${esc(t.result.text)}</div></article>` : ''}`;
}

// The tour: a silent captioned video, offered once and always available from Help.
const TOUR = [
  'Choose who you are. Each role sees its own desk.',
  'Say where you are going, in your own words.',
  'The copilot prepares everything. You agree once and it is sent.',
  'Your manager sees it at once, asks for a brief and decides.',
  'Add your documents. Mistakes show up straight away.',
  'The visa team works from one screen. IntelliAadhi suggests, people decide.',
  'Ask for a report in plain English, then save it for Excel.',
];
const toured = { get: () => { try { return localStorage.getItem('vv-tour'); } catch { return 'seen'; } }, set: () => { try { localStorage.setItem('vv-tour', 'seen'); } catch { /* private window */ } } };
function tour(first) {
  toured.set();
  const phone = matchMedia('(max-width: 640px)').matches, k = phone ? 'phone' : 'wide', v = new URL(import.meta.url).search;
  const d = dialog(`<h2>${first ? 'New here? Take the one-minute tour' : 'Tour of Visavara'}</h2><video class="tour" playsinline muted preload="none" poster="tour/${k}.jpg${v}" width="${phone ? 540 : 1280}" height="${phone ? 960 : 720}" aria-label="A walk through the main screens, with captions and no sound"><source src="tour/${k}.mp4${v}" type="video/mp4"></video>
  <div class="row" style="margin:16px 0 14px"><button class="b p" data-play>Play the tour</button><button class="b" data-x>${first ? 'Skip for now' : 'Close'}</button></div>
  <details><summary>Read it instead</summary><ol>${TOUR.map(t => `<li>${t}</li>`).join('')}</ol></details>${first ? '<p class="s">You can play it again from Help.</p>' : ''}`);
  d.classList.add('film');
  const film = $('video', d), play = $('[data-play]', d), quit = $('[data-x]', d);
  play.onclick = () => { film.currentTime = 0; film.play().catch(() => { $('details', d).open = true; }); };
  film.onplay = () => { film.controls = true; play.hidden = true; quit.textContent = 'Close'; };
  film.onended = () => { play.hidden = false; play.textContent = 'Play again'; quit.textContent = M.me ? 'Close' : 'Choose a role'; };
  d.addEventListener('close', () => film.pause());
  play.focus();
}

// The guide notices when someone stops, checks what is in the way, and offers to do it.
const Guide = { last: Date.now(), quiet: {}, fails: 0, on: null };
const LABEL = { for_user: 'who is travelling', country: 'the country', 'answers.history': 'the travel history question', travellers: 'the other travellers', state: 'the state', from_date: 'the date of travel', to_date: 'the date of return', passport: 'the passport number', issue: 'the issue date', expiry: 'the expiry date', pan: 'the PAN', dob: 'the date of birth', name: 'the name', gender: 'the gender', 'contact.mobile': 'the mobile number', 'contact.email': 'the email', 'contact.address': 'the postal address' };
const listed = l => l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)}`;
/** Looks at the page and works out what blocks it. Without `asked` it speaks only when something really waits. */
function diagnose(asked) {
  if (!M?.me) {
    const tab = U.gate?.tab || 'demo';
    if (U.gate?.code !== undefined) return { key: 'code', t: 'Waiting for the code?', x: 'It comes by email within a minute. Look in the spam folder too, or start again with a different address.', b: [['Start again', 'gate-back']] };
    if (tab === 'demo') return { key: 'gate', t: 'Not sure where to start?', x: 'Start as the employee and ask for a trip in one sentence. Then switch to the manager and approve it.', b: [['Start as the employee', 'enter', 'employee', 1], ['Watch the tour', 'tour']] };
    return { key: `gate-${tab}`, t: 'Need a hand?', x: tab === 'join' ? 'You need a company code or a personal invitation from your travel coordinator. Without one, try the demo first.' : tab === 'company' ? 'Use your company email. Personal mailboxes cannot open a company account. You can also try the demo first.' : 'Sign in with your work email. No account yet? Try the demo, it needs no password.', b: [['Try the demo', 'gate-tab', 'demo', 1]] };
  }
  if (!S) return null;
  const r = route();
  if (r === 'apply' && U.form) {
    const F = U.form, e = Object.keys(stepErrors()), names = [...new Set(e.map(k => LABEL[k] || LABEL[k.split('.').pop()] || 'one field'))], last = U.step === (F.type === 'Personal' ? 3 : 2);
    if (!e.length && !last) return { key: `apply-${U.step}`, t: 'This step is complete', x: 'Everything on this page is filled in. Go on to the next step, or let the copilot finish the application.', b: [['Continue', 'guide-next', '', 1], ['Let the copilot finish', 'guide-chat']] };
    if (last) return { key: 'apply-last', t: 'One tick to go', x: F.consent ? 'Everything is ready. Press Submit application.' : 'Tick the box that you agree to the use of your travel data, then submit.', b: [['Show me', 'guide-show', '', 1]] };
    if (!asked && U.step === 0 && !F.country && !F.from_date) return { key: 'apply-start', t: 'Rather just say it?', x: 'Tell the copilot where and when, and it fills in this whole form for you.', b: [['Ask the copilot', 'guide-chat', '', 1], ['Show me what is missing', 'guide-show']] };
    return { key: `apply-${U.step}-${e.length}`, t: `I checked this page. ${names.length} thing${names.length > 1 ? 's are' : ' is'} missing`, x: `Still needed: ${listed(names)}.`, b: [['Fill in what you know', 'guide-fill', '', 1], ['Show me', 'guide-show'], ['Let the copilot finish', 'guide-chat']] };
  }
  const about = a => {
    const c = a.code;
    if (canDecide(a)) return { key: `ok-${c}`, t: `${a.owner} is waiting for you`, x: `${c} to ${inThe(a.country_name)}, ${day(a.from_date)}. ${Math.max(0, a.readiness.slack)} days are left to file. Would a short summary help?`, b: [['Brief me', 'guide-brief', c, 1], ['Go to approvals', 'go', 'approvals']] };
    if (a.handles && M.me.role !== 'admin' && open(a) && ['Approved', 'Not required'].includes(a.approval) && !a.checklist_at && ['Pending', 'Data mismatch'].includes(a.visa_status)) {
      const fix = a.documents.filter(d => d.findings.length), miss = a.documents.filter(d => d.required && !d.supplied), one = fix[0] || miss[0];
      return { key: `docs-${c}-${fix.length}-${miss.length}`, t: one ? `I checked ${c}. ${fix.length + miss.length} thing${fix.length + miss.length > 1 ? 's are' : ' is'} in the way` : `${c} is complete`, x: one ? `${fix.length ? `To fix: ${listed(fix.slice(0, 3).map(d => d.name))}. ` : ''}${miss.length ? `Missing: ${listed(miss.slice(0, 4).map(d => d.name))}.` : ''}` : 'Every paper is there. Submit the checklist and the visa team takes over.', b: [[one ? 'Do the rest for me' : 'Submit it for me', 'finish', c, 1], one ? ['Add the next paper', 'guide-add', `${c}|${one.key}`] : ['Open the case', 'go', `case-${c}`]] };
    }
    if (M.me.role === 'admin' && open(a) && a.approval !== 'Pending') { const n = a.next.find(x => !x.blocked), w = a.next[0]?.blocked; return { key: `case-${c}-${a.visa_status}`, t: `What ${c} needs next`, x: n ? `It is ready to move to ${n.status.toLowerCase()}.` : w || 'Nothing blocks it.', b: [['Run the case assistant', 'work', c, 1]] }; }
    return asked ? { key: `see-${c}`, t: 'Nothing is blocked', x: a.approval === 'Pending' ? `${c} waits for ${a.approver_role === 'manager' ? a.manager : 'the travel coordinator'} to approve. After 24 hours it goes to the travel coordinator by itself.` : `${c} is at "${stage(a)}". You get a message when it moves.`, b: [['Ask the copilot', 'guide-chat']] } : null;
  };
  if (r.startsWith('case-')) { const a = S.apps.find(x => x.code === r.slice(5)); return a ? about(a) : null; }
  if (['home', 'approvals'].includes(r)) {
    if (r === 'home' && U.chat.at(-1)?.ready) return { key: 'ready', t: 'Your application is ready', x: 'Check the summary. If it is right, press Agree and submit and I send it.', b: [['Agree and submit', 'auto', '', 1]] };
    if (r === 'home' && U.chat.at(-1)?.ask && !asked) return { key: `ask-${U.chat.length}`, t: 'One answer and I can go on', x: U.chat.at(-1).ask.question, b: [['Open the form instead', 'use-draft']] };
    const t = todo()[0], d = t && about(t[0]);
    if (d) return { ...d, b: r === 'home' && !canDecide(t[0]) ? [d.b[0], ['Open the case', 'go', `case-${t[0].code}`]] : d.b };
    if (M.me.role === 'admin') { const a = S.apps.filter(x => open(x) && x.approval !== 'Pending').sort((x, y) => x.readiness.slack - y.readiness.slack)[0]; if (a) return about(a); }
  }
  return asked ? { key: 'any', t: 'Nothing is blocked', x: 'I checked, and nothing waits for you here. What would you like to do?', b: [['Ask the copilot', 'guide-chat', '', 1], ['Apply for a visa', 'go', 'apply'], ['Watch the tour', 'tour']] } : null;
}
function guide(asked) {
  const h = diagnose(asked), e = $('#guide');
  if (!h || (!asked && (Guide.quiet[h.key] || 0) > Date.now())) return;
  Guide.on = h.key; Guide.page = route(); Guide.fails = 0;
  e.innerHTML = `<button class="shut" data-a="guide-off" aria-label="Close">&times;</button><div class="gh"><span class="spark">${icon('help')}</span><b>${esc(h.t)}</b></div><p>${esc(h.x)}</p><div class="row">${h.b.map(([t, a, v = '', p]) => `<button class="b ${p ? 'p' : ''}" data-a="${a}" data-v="${esc(v)}" data-guide>${esc(t)}</button>`).join('')}</div>`;
  e.classList.add('on');
}
/** Closed help stays quiet for a while, so it never nags. */
function hush(minutes = 10) { if (!Guide.on) return; Guide.quiet[Guide.on] = Date.now() + minutes * 6e4; Guide.on = null; Guide.last = Date.now(); const e = $('#guide'); e.classList.remove('on'); setTimeout(() => { if (!Guide.on) e.innerHTML = ''; }, 250); }
for (const k of ['pointerdown', 'keydown', 'input', 'wheel', 'touchmove']) addEventListener(k, () => { Guide.last = Date.now(); }, { passive: true, capture: true });
const GUIDE_AFTER = 40e3;
setInterval(() => {
  if (Guide.on && Guide.page !== route()) hush(0);
  if (document.hidden || Guide.on || document.querySelector('dialog[open]') || U.busy || Object.values(U.trace).some(t => t?.state === 'running') || route().startsWith('decide-')) return;
  if (Date.now() - Guide.last > GUIDE_AFTER) { guide(); Guide.last = Date.now(); }
}, 2000);
/** Two failed tries in a row also count as being stuck. */
const stumble = () => { if (++Guide.fails >= 2) setTimeout(() => guide(), 300); };

// Files
function dialog(html) {
  const d = document.createElement('dialog');
  d.innerHTML = html; document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-x]')) d.close(); });
  d.showModal(); return d;
}
function confirmBox(title, text, yes) {
  return new Promise(ok => {
    const d = dialog(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row" style="margin-top:18px"><button class="b x" data-y>${esc(yes)}</button><button class="b" data-x>Cancel</button></div>`);
    $('[data-y]', d).onclick = () => { ok(true); d.close(); };
    d.addEventListener('close', () => ok(false));
  });
}
const code64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
function drawSample({ title, fields }) {
  const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = 1000; c.height = 620;
  x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 620); x.fillStyle = '#d9efff'; x.fillRect(0, 0, 1000, 96);
  x.save(); x.translate(500, 360); x.rotate(-0.3); x.font = '800 110px sans-serif'; x.fillStyle = '#0a254014'; x.textAlign = 'center'; x.fillText('SAMPLE', 0, 0); x.restore();
  x.fillStyle = '#0a2540'; x.font = '700 32px sans-serif'; x.fillText(title.split(',')[0], 44, 60);
  Object.entries(fields).forEach(([k, v], i) => { const y = 170 + i * 88; x.fillStyle = '#4a5f78'; x.font = '22px sans-serif'; x.fillText(k.replaceAll('_', ' '), 44, y); x.fillStyle = '#0a2540'; x.font = '600 32px monospace'; x.fillText(v, 44, y + 38); });
  return c;
}
async function shrink(file) {
  if (file.type === 'application/pdf') return { image: await code64(file), media: file.type };
  const b = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(b.width, b.height)), c = document.createElement('canvas');
  c.width = b.width * k; c.height = b.height * k; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
  return { image: await code64(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88))), media: 'image/jpeg' };
}
function addDoc(code, key) {
  const app = S.apps.find(a => a.code === code), d = app.documents.find(x => x.key === key);
  const send = async p => {
    const k = `doc-${code}-${key}`;
    const r = await follow(k, api(`/apps/${code}/docs/${key}/file`, p));
    if (r.state === 'done') { U.trace[k] = null; toast(r.result.text.replace(/\b\d{4}-\d\d-\d\d\b/g, d => day(d))); }
    await refresh();
  };
  const box = dialog(`<h2>${named(d, app.travellers)}</h2><p class="s" style="margin-bottom:12px">${esc(d.note)}</p><div data-body>${d.readable ? '<p>Try the document checker with a sample made for this trip.</p><div class="row" style="margin:14px 0 20px"><button class="b p" data-k="clean">Use a correct sample</button><button class="b" data-k="error">Use one with a mistake</button></div>' : ''}
  <label class="f"><span>Or choose a file: JPG, PNG, WebP or PDF, under 3 MB</span><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf"></label><p class="s" style="margin-top:10px">This is a trial, so do not use a real passport. ${!d.readable || !M.ai ? 'A person checks this document.' : M.ai_kind === 'local' ? 'IntelliAadhi reads pictures automatically on our own server. A person checks PDF files.' : 'IntelliAadhi sends the file to an outside provider that reads it automatically.'} ${M.shared ? 'Only this device can open it, and it is deleted within a day.' : 'We store the file encrypted for the visa team.'}</p><p class="err" data-e></p></div><div class="row" style="margin-top:16px"><button class="b" data-x>Cancel</button></div>`);
  box.querySelectorAll('[data-k]').forEach(b => b.onclick = async () => {
    try {
      const c = drawSample(await api(`/apps/${code}/docs/${key}/specimen?kind=${b.dataset.k}`));
      $('[data-body]', box).replaceChildren(c);
      const go = document.createElement('button'); go.className = 'b p'; go.textContent = 'Check this document'; $('.row:last-child', box).prepend(go); go.focus();
      go.onclick = async () => { const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9)); box.close(); send({ image: await code64(blob), media: 'image/jpeg', specimen: b.dataset.k }); };
    } catch (e) { $('[data-e]', box).textContent = e.message; }
  });
  $('input[type=file]', box).onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (f.type === 'application/pdf' ? f.size > 3e6 : f.size > 2e7) { $('[data-e]', box).textContent = 'That file is too large.'; return; }
    try { const p = await shrink(f); box.close(); send(p); } catch { $('[data-e]', box).textContent = 'This file could not be opened. Try a JPG, PNG or PDF.'; }
  };
}

// Actions
async function say(text) {
  if (!text.trim() || U.trace.copilot?.state === 'running') return;
  U.chat.push({ role: 'user', text: text.trim() });
  const r = await follow('copilot', api('/copilot', { messages: U.chat.map(({ role, text }) => ({ role, text })), trip: U.trip }));
  if ('trip' in r.result) U.trip = r.result.trip;
  U.chat.push({ role: 'assistant', ...r.result });
  render(); if (matchMedia('(pointer: fine)').matches && !r.result.ready) $('#chat')?.focus();
}
/** The copilot speaks first, when something it was waiting for has happened. */
const tell = (text, actions) => { U.chat.push({ role: 'assistant', text, actions }); };
function watchFor() {
  const a = U.watch && S.apps.find(x => x.code === U.watch); if (!a || a.approval === 'Pending') return;
  U.watch = null; U.trace.copilot = null;
  if (a.approval === 'Approved') tell(`${a.decided_by} approved ${a.code}. Shall I do the papers next?`, [{ label: 'Do the rest for me', a: 'finish', v: a.code, main: 1 }, { label: `Open ${a.code}`, go: `case-${a.code}` }]);
  if (a.approval === 'Rejected') tell(`${a.decided_by} did not approve ${a.code}.${a.decision_note ? ` Reason: ${a.decision_note}` : ''} Tell me if you want to try other dates.`);
}
/** The copilot takes over a half-finished form. */
async function takeOver() {
  const F = U.form;
  if (F) U.trip = { ...Object.fromEntries(DRAFT.map(k => [k, F[k]])), history: F.answers.history, for_user: Number(F.for_user) || 0, mobile: F.contact.mobile };
  if (route() !== 'home') location.hash = 'home';
  if (!F?.country && !F?.from_date) { U.trip = null; U.chat = []; render(); $('#chat')?.focus(); return; }
  const g = await api('/copilot/plan', { trip: U.trip }); U.trip = g.trip; U.trace.copilot = null;
  U.chat = [{ role: 'assistant', text: g.ready ? `I took over from the form. The application for ${g.ready.country_name} is complete. Check it once and agree, and I send it.${g.ready.warn.length ? ` Please note: ${g.ready.warn.join(' ')}` : ''}` : `I took over from the form. ${g.ask.question}`, ask: g.ask, ready: g.ready }];
  render(); $('.chat')?.scrollIntoView({ block: 'center' });
}
const cur = () => route().slice(5);
const A = {
  enter: v => act(async () => { await api('/auth/enter', { role: v }); await boot(); location.hash = 'home'; }, '', true),
  lang: () => { lang.set(lang.get() === 'hi' ? 'en' : 'hi'); if (lang.get() === 'hi') render(); else speak(); },
  'gate-tab': v => { U.gate = { tab: v }; render(); }, privacy: () => noticeBox(), contact: () => dialog(`<h2>Contact and complaints</h2>${contactCard()}<p class="s" style="margin-top:14px">Signed in? Open Privacy and complaints to send us a request and follow it.</p><button class="b p" data-x style="margin-top:16px">Close</button>`),
  lands: () => { U.allLands = true; render(); $('#lands input:checked, #lands input')?.focus(); },
  box: v => { U.box = v; render(); }, person: v => personBox(v), firm: v => firmBox(v),
  newcode: async v => { if (await confirmBox('Replace this join code?', 'The old code stops working. People who already joined are not affected.', 'Replace')) act(async () => { await api(`/companies/${v}/code`, {}); U.dir = await api('/people'); }, 'New code ready.'); },
  newkey: () => { const d = dialog('<h2>Make a key</h2><form><label class="f"><span>Which system will use it?</span><input name="name" maxlength="60" required placeholder="Our website"></label><p class="err" data-e></p><div class="row" style="margin-top:16px"><button class="b p">Make the key</button><button type="button" class="b" data-x>Cancel</button></div></form>'); $('form', d).onsubmit = async e => { e.preventDefault(); try { const { key } = await api('/keys', { name: e.target.name.value }); d.close(); U.keys = await api('/keys'); render(); dialog(`<h2>Your new key</h2><p>Copy it now. We do not show it again.</p><p class="code mono small">${esc(key)}</p><button class="b p" data-x>I have copied it</button>`); } catch (x) { $('[data-e]', d).textContent = x.message; } }; },
  dropkey: async v => { if (await confirmBox('Remove this key?', 'Any system that uses it stops working at once.', 'Remove')) act(async () => { await api(`/keys/${v}/remove`, {}); U.keys = await api('/keys'); }, 'Key removed.'); },
  mydata: async () => { try { const u = URL.createObjectURL(new Blob([JSON.stringify(await api('/my-data'), null, 2)], { type: 'application/json' })), x = document.createElement('a'); x.href = u; x.download = 'my-visavara-data.json'; x.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); } catch (e) { toast(e.message); } },
  forget: async () => { if (await confirmBox('Ask us to delete your data?', 'A person checks the request and answers within 30 days. Deletion cannot be undone.', 'Send request')) act(() => api('/requests', { kind: 'deletion' }), 'Request sent. We answer within 30 days.'); },
  'mate-add': () => { U.form.travellers.push(blank('Adult')); render(); $(`#mate-${U.form.travellers.length - 1}`)?.focus(); }, 'mate-del': v => { U.form.travellers.splice(+v, 1); render(); },
  pickup: () => {
    const a = S.apps.find(x => x.code === cur()), d = dialog(`<h2>Book a pickup</h2><p class="s">Simulated: no courier will come.</p><form class="g"><label class="f"><span>Day</span><input name="date" type="date" min="${plusDays(S.today, 1)}" max="${plusDays(S.today, 21)}" required></label><label class="f"><span>Time</span><select name="window">${['9 to 12', '12 to 3', '3 to 6'].map(x => `<option>${x}</option>`).join('')}</select></label><label class="f" style="grid-column:1/-1"><span>Collect from</span><input name="address" maxlength="300" required value="${esc(a.pickup_address || a.contact.address)}"></label><p class="err" data-e style="grid-column:1/-1"></p><div class="row" style="grid-column:1/-1"><button class="b p">Book it</button><button type="button" class="b" data-x>Cancel</button></div></form>`);
    $('form', d).onsubmit = async e => { e.preventDefault(); try { await api(`/apps/${a.code}/pickup`, Object.fromEntries(new FormData(e.target))); d.close(); await refresh(); toast('Pickup booked.'); } catch (x) { $('[data-e]', d).textContent = x.message; } };
  },
  courier: v => act(() => api(`/apps/${cur()}/courier`, { leg: v }), 'Courier updated.'),
  pay: async () => { try { location.href = (await api(`/apps/${cur()}/pay`, {})).url; } catch (e) { toast(e.message); } },
  cancel: () => {
    const a = S.apps.find(x => x.code === cur()), r = a.refundable, d = dialog(`<h2>Cancel ${esc(a.code)}?</h2><p>${a.type === 'Official' ? 'Your company pays by invoice, so there is no refund to you.' : `<b>${r.amount ? `You get back ${inr(r.amount)}.` : 'There is nothing to refund.'}</b> ${esc(r.why)}`} This cannot be undone.</p><form><label class="f" style="margin-top:14px"><span>Why?</span><input name="reason" minlength="3" maxlength="300" required></label><p class="err" data-e></p><div class="row" style="margin-top:16px"><button class="b x">Cancel this trip</button><button type="button" class="b" data-x>Keep it</button></div></form>`);
    $('form', d).onsubmit = async e => { e.preventDefault(); try { await api(`/apps/${a.code}/cancel`, { reason: e.target.reason.value }); d.close(); await refresh(); toast('Trip cancelled.'); } catch (x) { $('[data-e]', d).textContent = x.message; } };
  },
  again: async () => { const a = S.apps.find(x => x.code === cur()); await newForm({ type: a.type, country: a.country, visa_type: a.visa_type, entry: a.entry, state: a.state, purpose: a.purpose }); if (a.type === 'Personal') Object.assign(U.form, { travellers: a.travellers.map(t => ({ ...blank(t.kind), ...t })), contact: { ...a.contact } }); location.hash = 'apply'; render(); },
  leave: async () => { await api('/auth/leave', {}).catch(() => {}); Object.assign(U, { chat: [], trip: null, watch: null, follow: null, form: null, trace: {}, gate: null, thanks: null, dir: null, keys: null, prefs: null, hist: {}, mis: {} }); S = null; await boot(); render(); },
  'gate-back': () => { U.gate = {}; render(); },
  say, back: () => { U.step--; U.errors = {}; render(); }, clear: () => { dropDraft(); newForm().then(render); },
  'use-draft': async () => {
    const t = U.trip || {}; await newForm(t);
    const old = M.me.role === 'agent' && t.client && S.apps.find(a => a.handles && a.travellers.length === 1 && a.travellers[0].name === t.client);
    if (old) Object.assign(U.form, { travellers: old.travellers.map(x => ({ ...blank(x.kind), ...x })), contact: { ...old.contact }, state: U.form.state || old.state });
    location.hash = 'apply'; render();
  },
  'chat-new': () => { Object.assign(U, { chat: [], trip: null, watch: null }); U.trace.copilot = null; render(); $('#chat')?.focus(); },
  auto: async () => {
    if (U.sending) return; U.sending = true; render();
    try {
      const { code } = await api('/apps/auto', { trip: U.trip, consent: true }), last = U.chat.at(-1);
      if (last) { last.ready = null; last.text = 'You agreed, and I sent the application.'; }
      S = await api('/state'); U.quietUntil = Date.now() + 4000; U.trip = null; U.form = null; U.trace.copilot = null; dropDraft();
      const a = S.apps.find(x => x.code === code);
      if (a.approval === 'Pending') { U.watch = code; tell(`Your application number is ${code}. I have asked ${a.approver_role === 'manager' ? a.manager : 'the travel coordinator'} to approve the trip, and I carry on with the papers as soon as they do.`, [{ label: `Open ${code}`, go: `case-${code}` }]); } else tell(`Your application number is ${code}. No approval is needed, so the papers come next.`, [...(M.pay && !a.paid_at && a.type === 'Personal' ? [{ label: 'Pay online', go: `case-${code}` }] : []), { label: 'Do the rest for me', a: 'finish', v: code, main: 1 }, { label: `Open ${code}`, go: `case-${code}` }]);
    } catch (e) { toast(e.message); stumble(); } finally { U.sending = false; render(); }
  },
  finish: async v => {
    const chat = route() === 'home' && U.chat.length, k = chat ? 'copilot' : `finish-${v}`;
    if (!chat && route() !== `case-${v}`) location.hash = `case-${v}`;
    if (chat) U.chat.at(-1).actions = null;
    const r = await follow(k, api(`/apps/${v}/finish`, {}));
    S = await api('/state'); U.quietUntil = Date.now() + 4000;
    if (chat) tell(r.result.text, [...(r.result.done ? [{ label: 'Book a pickup', go: `case-${v}` }] : []), { label: `Open ${v}`, go: `case-${v}` }]);
    else if (r.state === 'done') toast(r.result.done ? `${v} is with the visa team.` : r.result.text);
    render();
  },
  work: v => { location.hash = `case-${v}`; A.agent(v); }, refuse: v => { location.hash = 'approvals'; A.reject(v); }, go: v => { location.hash = v; },
  stuck: () => { Guide.quiet = {}; guide(true); }, 'guide-off': () => hush(),
  'guide-next': () => $('form[data-f=apply]')?.requestSubmit(), 'guide-show': () => { checkStep(); render(); if (Object.keys(U.errors).length) focusError(); else ($('#f-consent') || $('form[data-f=apply] .b.p'))?.focus(); },
  'guide-chat': () => takeOver().catch(e => toast(e.message)), 'guide-brief': v => { location.hash = 'approvals'; A.brief(v); }, 'guide-add': v => { const [c, k] = v.split('|'); if (route() !== `case-${c}`) location.hash = `case-${c}`; addDoc(c, k); },
  'guide-fill': async () => {
    const F = U.form;
    try {
      if (M.me.role !== 'agent' && (M.me.role !== 'admin' || F.for_user)) { await fillProfile(); const g = await api('/copilot/plan', { trip: { ...Object.fromEntries(DRAFT.map(k => [k, F[k]])), for_user: Number(F.for_user) || 0, mobile: F.contact.mobile } }); F.state ||= g.trip.state; F.contact.address ||= g.trip.address; for (const k of ['gender', 'marital']) if (g.trip[k] && !F.travellers[0][k]) F.travellers[0][k] = g.trip[k]; }
      F.purpose ||= F.type === 'Personal' ? 'Holiday' : '';
      const e = stepErrors(); U.errors = e; const n = Object.keys(e).length;
      render(); toast(n ? `I filled in what I know. ${n} thing${n > 1 ? 's' : ''} only you can answer.` : 'All done. Press Continue.'); if (n) focusError();
    } catch (x) { toast(x.message); }
  },
  'draft-go': async () => { if (!U.form?.country) await newForm(oldDraft()); location.hash = 'apply'; render(); }, 'draft-drop': () => { U.form = null; dropDraft(); render(); },
  'mail-stop': () => act(async () => { await api('/follow/stop', {}); U.follow = { none: 1 }; }, 'Stopped. No more emails come from the demo.'), 'mail-again': () => { U.follow = { none: 1 }; render(); },
  approve: v => act(async () => { await api(`/apps/${v}/decide`, { ok: true }); if (route() === 'home' && U.chat.length) { U.chat.at(-1).actions = null; tell(`Approved. ${v} moves on, and the traveller has been told.`, [{ label: 'What else is waiting?', say: 'What is waiting for me?' }]); } }, 'Trip approved. The traveller can start on documents.'),
  reject: v => { U.reject = v; render(); $('#why').focus(); }, unreject: () => { U.reject = null; render(); },
  brief: async v => { await follow(`brief-${v}`, api(`/apps/${v}/brief`, {})); render(); },
  clock: () => act(() => api('/clock', {}), 'The demo clock moved forward 24 hours.'),
  del: async v => { if (await confirmBox(`Delete ${v}?`, 'The application and its documents are removed for good.', 'Delete')) act(() => api(`/apps/${v}/delete`, {}), `${v} deleted.`); },
  csv: v => csv(filt(S.apps, U[v])), 'mis-clear': () => { U.mis = {}; U.trace.report = null; render(); },
  prop: (v, w) => act(() => api(`/proposals/${v}`, { accept: !!w }), w ? 'Done.' : 'Suggestion declined.'),
  agent: async v => { await follow(`case-${v}`, api(`/apps/${v}/agent`, {})); await refresh(); },
  'run-all': async () => {
    if (U.trace.all?.state === 'running') return;
    const l = S.apps.filter(a => ['Approved', 'Not required'].includes(a.approval) && M.statuses.indexOf(a.visa_status) < 3), t = U.trace.all = { steps: [], state: 'running' };
    for (const a of l) { render(); const r = await follow(`case-${a.code}`, api(`/apps/${a.code}/agent`, {})); t.steps.push({ title: `${a.code}, ${a.owner}`, detail: r.result.text }); }
    t.state = 'done'; await refresh();
  },
  reset: async () => { if (await confirmBox('Reset the sample data?', M.shared ? 'This clears the demo for everyone. It is refused while somebody else is using it.' : 'Everything you did in this demo is removed.', 'Reset')) act(async () => { await api('/reset', {}); Object.assign(U, { chat: [], trip: null, watch: null, follow: null, form: null, trace: {}, hist: {}, mis: {}, thanks: null }); await boot(); }, 'Sample data is back to the start.'); },
  more: () => {
    const nav = NAV[M.me.role], tab = route();
    dialog(`<h2>${esc(M.me.name)}</h2><nav class="sheet" aria-label="More">${nav.slice(4).map(([k, t]) => `<a href="#${k}" data-x ${k === tab ? 'aria-current="page"' : ''}>${icon(k)}${t}</a>`).join('')}${langButton('data-x')}<button data-a="help" data-x>${icon('help')}Help</button><button data-a="leave" data-x>${icon('out')}Sign out</button></nav>`);
  },
  print: () => print(),
  sort: (v, w) => { const o = U.sort[v]; U.sort[v] = { by: +w, up: o?.by === +w ? !o.up : true }; render(); },
  trace: v => { U.track = v; U.tracked = true; render(); window.scrollTo(0, 0); },
  help: () => dialog(`<h2>Help</h2><p>Write to the visa team at <b>${esc(M.help)}</b> and quote your application number, like VV-1041. This is a sample address.</p>${contactCard()}<h3 style="margin-top:18px">Common questions</h3><ul class="chk"><li><span><b>When can I add documents?</b><br>As soon as the trip is approved.</span></li><li><span><b>My manager has not answered.</b><br>After 24 hours the request goes to the travel coordinator.</span></li><li><span><b>What does a mismatch mean?</b><br>A document says something different from your application. Replace the document, or ask the visa team.</span></li></ul><div class="row" style="margin-top:18px"><button class="b p" data-a="tour" data-x>${icon('play')}Watch the tour</button><button class="b" data-x>Close</button></div>`),
  tour: () => tour(),
  events: () => { U.allEvents = cur(); render(); },
  submit: () => act(() => api(`/apps/${cur()}/submit`, {}), 'Checklist submitted. The visa team takes it from here.'),
  add: v => addDoc(cur(), v),
  verify: async (v, w) => {
    const d = S.apps.find(a => a.code === cur()).documents.find(x => x.key === v);
    if (w && d.findings.length) {
      const b = dialog(`<h2>Accept a document with a mismatch?</h2><p>${esc(d.findings.map(f => f.message).join(' '))}</p><form><label class="f" style="margin-top:14px"><span>Your reason, kept in the case record</span><input name="note" minlength="5" maxlength="300" required></label><div class="row" style="margin-top:16px"><button class="b p">Accept document</button><button type="button" class="b" data-x>Cancel</button></div></form>`);
      $('form', b).onsubmit = e => { e.preventDefault(); const note = e.target.note.value; b.close(); act(() => api(`/apps/${cur()}/docs/${v}/verify`, { on: true, note })); };
      return;
    }
    act(() => api(`/apps/${cur()}/docs/${v}/verify`, { on: !!w }));
  },
  status: async v => {
    if (v === 'Visa rejected') {
      const b = dialog(`<h2>Record the refusal</h2><p>The applicant is told, and sees advice that fits the reason. This cannot be undone.</p><form><label class="f" style="margin-top:14px"><span>Reason in the refusal letter</span><select name="refusal" required><option value="">Choose one</option>${Object.entries(M.refusals).map(([k, r]) => `<option value="${k}">${esc(r[0])}</option>`).join('')}</select></label><div class="row" style="margin-top:16px"><button class="b x">Record refusal</button><button type="button" class="b" data-x>Cancel</button></div></form>`);
      $('form', b).onsubmit = e => { e.preventDefault(); const refusal = e.target.refusal.value; b.close(); act(() => api(`/apps/${cur()}/status`, { status: v, refusal }), 'Refusal recorded.'); };
      return;
    }
    if (!/consulate|Visa|delivered/.test(v) || await confirmBox(`Set status to ${v}?`, 'The applicant is told, and this cannot be undone.', 'Set status')) act(() => api(`/apps/${cur()}/status`, { status: v }), `Status set to ${v}.`); },
  payment: () => act(() => api(`/apps/${cur()}/payment`, {}), 'Payment confirmed.'),
  slots: async () => { try { U.slots = { code: cur(), list: await api(`/apps/${cur()}/slots`) }; } catch (e) { toast(e.message); } render(); },
  hold: v => act(async () => { await api(`/apps/${cur()}/slot`, { id: v }); U.slots = null; }, 'Appointment held.'),
  letter: async v => { const [code, kind, traveller] = v.split('.'); await follow(`letter-${v}`, api(`/apps/${code}/letter`, { kind, traveller })); render(); },
  copy: async () => { try { await navigator.clipboard.writeText($('#letter').value); toast('Letter copied.'); } catch { $('#letter').select(); toast('Press Ctrl+C to copy.'); } },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b?.dataset.a === 'skip') { e.preventDefault(); $('#main').focus(); return; } if (b && !b.disabled) { if ('guide' in b.dataset) hush(5); A[b.dataset.a](b.dataset.v, b.dataset.w); } });
document.addEventListener('toggle', e => { const d = e.target.dataset?.d; if (d) (U.open ||= {})[d] = e.target.open; }, true);
document.addEventListener('input', e => {
  const { p, l, letter } = e.target.dataset;
  if (p) { put(p, e.target.type === 'checkbox' ? e.target.checked : e.target.value); if (U.errors[p]) { delete U.errors[p]; e.target.removeAttribute('aria-invalid'); document.getElementById(`${e.target.id}-e`)?.remove(); } }
  if (letter) U.trace[`letter-${letter}`].result.text = e.target.value;
  if (e.target.id === 'seek') { U.find = e.target.value; $('#lands').innerHTML = landList(U.form); }
  if (e.target.id === 'who') { U.who = e.target.value; render(); }
  if (e.target.id === 'track') { U.track = e.target.value; U.tracked = false; }
  if (l && e.target.tagName === 'INPUT' && e.target.type !== 'date') { const [a, k] = l.split('.'); U[a][k] = e.target.value; render(); }
});
document.addEventListener('change', async e => {
  const t = e.target, { c, v, l, re, p } = t.dataset;
  if (l && (t.tagName === 'SELECT' || t.type === 'date')) { const [a, k] = l.split('.'); U[a][k] = t.value; render(); }
  if (re) {
    if (p === 'type') { if (t.value === 'Personal' && U.form.visa_type === 'Business') U.form.visa_type = 'Tourist'; if (t.value === 'Official') { if (U.form.visa_type === 'Tourist') U.form.visa_type = 'Business'; } U.form.travellers = [U.form.travellers[0]]; }
    if (p === 'for_user') { if (t.value && M.me.role === 'coordinator') U.form.type = 'Official'; if (t.value || M.me.role !== 'admin') try { await fillProfile(); } catch (x) { toast(x.message); } }
    render();
  }
  if (c === 'count') { const T = U.form.travellers, n = +t.value, have = T.filter(x => x.kind === v); U.form.travellers = ['Adult', 'Child', 'Infant'].flatMap(k => k !== v ? T.filter(x => x.kind === k) : [...have.slice(0, n), ...Array.from({ length: Math.max(0, n - have.length) }, () => blank(k))]); render(); }
  if (c === 'mate') { const i = +v; Object.assign(U.form.travellers[i], blank('Adult'), { user: t.value }); if (t.value) try { await fillMate(i); } catch (x) { toast(x.message); } U.errors = {}; render(); }
  if (c === 'addon') { U.form.addons[v] = t.checked; try { U.quote = await api('/quote', U.form); } catch (x) { toast(x.message); } render(); }
  if (c === 'pref') { U.prefs = { ...U.prefs, notify_sms: $('#pr-sms').checked, notify_wa: $('#pr-wa').checked }; act(() => api('/prefs', { sms: U.prefs.notify_sms, wa: U.prefs.notify_wa }), 'Saved.', true); }
  if (c === 'role') { Object.assign(U, { chat: [], trip: null, watch: null, follow: null, form: null, trace: {}, thanks: null, reject: null, slots: null, dir: null, keys: null, prefs: null, hist: {}, mis: {} }); if (M.switcher) act(async () => { await api('/auth/enter', { user: +t.value }); await boot(); location.hash = 'home'; }, '', true); else A.enter(t.value); }
  if (c === 'tick') act(() => api(`/apps/${cur()}/docs/${v}/tick`, { on: t.checked }), '', true);
  if (c === 'sort') { const [by, up] = t.value.split('.').map(Number); U.sort[v] = { by, up: Boolean(up) }; render(); }
  if (c === 'set') act(() => api('/settings', { ...S.settings, [v]: t.value }), 'Setting saved.', true);
});
document.addEventListener('submit', async e => {
  const f = e.target.dataset.f; if (!f) return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (f === 'chat') { e.target.reset(); say(d.q); }
  if (f === 'chat-pick') say(d.q);
  if (f === 'chat-dates') { if (d.to < d.from) { toast('The return must be on or after the travel date.'); return; } U.trip = { ...U.trip, from_date: d.from, to_date: d.to }; say(`${d.from} to ${d.to}`); }
  if (f === 'mail') act(async () => { await api('/follow', { email: d.email }); U.follow = { code: d.email }; }, 'We sent you a code.');
  if (f === 'mail-code') act(async () => { await api('/follow/confirm', { code: d.code }); U.follow = await api('/follow'); }, 'Done. New messages now reach your mailbox.');
  if (f === 'apply') nextStep().catch(x => { U.step = Math.max(0, U.step - 1); toast(x.message); render(); });
  if (f === 'track') { U.tracked = true; render(); }
  if (f === 'reject') { const v = e.target.dataset.v; act(async () => { await api(`/apps/${v}/decide`, { ok: false, note: d.note }); U.reject = null; }, 'Trip rejected. The traveller has been told why.'); }
  if (f === 'report') { const r = await follow('report', api('/report', { question: d.q })); if (r.state === 'done') U.mis = Object.fromEntries(Object.entries(r.result.filters).filter(x => x[1])); render(); }
  if (['join', 'company'].includes(f)) { const g = U.gate; g.v = d; try { const r = await api('/auth/register', { ...d, kind: f, agree: d.agree === 'on' }); U.gate = { tab: f, email: d.email, code: r.demo_code || '' }; render(); $('#g-code').focus(); } catch (x) { g.errors = x.fields || {}; render(); toast(x.message); focusError(); } }
  const into = async () => { U.gate = null; await boot(); location.hash = 'home'; };
  if (f === 'verify') act(async () => { await api('/auth/verify', { email: U.gate.email, code: d.code }); await into(); });
  if (f === 'login') { U.gate.v = { email: d.email }; act(async () => { await api('/auth/login', d); await into(); }); }
  if (f === 'link') { const L = U.link, ok = e.submitter?.value === '1'; if (!ok && (d.note || '').trim().length < 3) { toast('Give a reason when you reject.'); $('#l-note').focus(); return; } try { await api(`/link/${encodeURIComponent(L.token)}`, { ok, note: d.note }); U.link = null; } catch (x) { toast(x.message); } render(); }
  if (f === 'refund') act(() => api(`/apps/${cur()}/refund`, { ok: e.submitter?.value === '1', ref: d.ref }), 'Refund recorded.');
  if (f === 'ask') act(async () => { await api('/requests', d); }, 'Sent. We answer within 30 days.');
  if (f === 'answer') { const v = e.target.dataset.v; if (d.erase && !await confirmBox('Delete this personal data?', 'Identity details, finished applications and files are removed for good.', 'Delete')) return; act(() => api(`/requests/${v}`, { reply: d.reply, erase: d.erase === 'on' }), 'Answer sent.'); }
});
addEventListener('hashchange', () => { hush(0); if (U.thanks && route() !== `case-${U.thanks}`) U.thanks = null; U.enter = true; render(); window.scrollTo(0, 0); });
async function boot() {
  M = await api('/meta');
  M.sample_from = plusDays(new Date().toISOString().slice(0, 10), 40);
  S = M.me ? await api('/state') : null;
  U.read = undefined; Live.online = S?.online || []; heart();
}
boot().then(() => { render(); if (!M.me && !toured.get() && !route().startsWith('decide-')) tour(true); }, e => { $('#root').innerHTML = `<p class="boot">${esc(e.message)}<br><br><button class="b" id="retry">Try again</button></p>`; $('#retry').onclick = () => location.reload(); });
