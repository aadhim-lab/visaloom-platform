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
function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => e.classList.remove('on'), 5000); }
async function refresh() { S = await api('/state'); render(); }
/** Runs one change at a time. Buttons drop a double click; choices (ticks, menus) wait their turn. */
async function act(fn, done, wait) {
  while (wait && U.busy) await sleep(60);
  if (U.busy) return;
  U.busy = true;
  try { await fn(); if (S || M.me) S = await api('/state'); if (done) toast(done); } catch (e) { toast(e.message); } finally { U.busy = false; render(); }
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
    throw new Error('The agent is taking too long. Check back in a minute.');
  } catch (e) { U.trace[key] = { steps: [], state: 'failed', result: { text: e.message } }; return U.trace[key]; }
}
const trace = t => !t ? '' : `<ul class="trace">${t.steps.map(s => `<li><b>${nice(s.title)}</b>${s.detail ? ` <span>${nice(s.detail)}</span>` : ''}</li>`).join('')}${t.state === 'running' ? '<li class="live">Working</li>' : ''}</ul>`;
const by = t => t?.state === 'done' ? `<small>${t.mode === 'ai' ? 'Answered by live AI' : 'Answered by built-in rules'}</small>` : '';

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
  const body = g.code !== undefined ? `<h2>Enter your code</h2>${form('verify', `<label class="f"><span>6-digit code for ${esc(g.email)}</span><input id="g-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><p class="s" style="align-self:center">${g.code ? `Email is not connected yet, so your code is shown here: <b>${esc(g.code)}</b>` : 'We have sent it to your mailbox.'}</p>`, 'Verify and open')}<button type="button" class="b q" data-a="gate-back">Start again</button>`
    : tab === 'login' ? `<h2>Sign in</h2>${form('login', inp('g-email', 'email', 'Work email', { type: 'email', ac: 'email' }) + inp('g-pass', 'password', 'Password', { type: 'password', ac: 'current-password' }), 'Sign in')}<p class="s" style="margin-top:14px">Forgot it? Your travel coordinator can give you a new invitation code. Use it under Join your company.</p>`
    : tab === 'join' ? `<h2>Join your company</h2><p class="s">Only people whose company uses Visaloom can register. Your travel coordinator has the code.</p>${form('join', inp('g-code2', 'code', 'Company or invitation code', { max: 12 }) + inp('g-name', 'name', 'Your name', { ac: 'name', max: 80 }) + inp('g-email', 'email', 'Work email', { type: 'email', ac: 'email' }) + inp('g-pass', 'password', 'Choose a password, 10 characters or more', { type: 'password', ac: 'new-password' }) + agree, 'Continue')}`
    : tab === 'company' ? `<h2>Register a company</h2><p class="s">You become its travel coordinator. The account stays, on any device.</p>${form('company', inp('g-co', 'company', 'Company name', { ac: 'organization', max: 80 }) + inp('g-name', 'name', 'Your name', { ac: 'name', max: 80 }) + inp('g-email', 'email', 'Work email', { type: 'email', ac: 'email' }) + inp('g-pass', 'password', 'Choose a password, 10 characters or more', { type: 'password', ac: 'new-password' }) + agree, 'Continue')}`
    : `<h2>Open the demo as</h2><p class="s">You get your own private copy with sample people and trips. It is deleted after 7 days.</p>
  <div class="who">${[['employee', 'Ananya Rao', 'Applies for visas and uploads documents'], ['manager', 'Vikram Sethi', 'Approves trips for the team'], ['coordinator', 'Meera Nair', 'Manages people, group trips, escalations and reports'], ['admin', 'Arjun Das', 'Runs cases and supervises the AI agents'], ['agent', 'Priya Shah', 'Applies for the clients of a travel agency']].map(([r, n, t]) => `<button data-a="enter" data-v="${r}"><span class="ic c${r[0]}">${icon({ employee: 'user', manager: 'approvals', coordinator: 'globe', admin: 'desk', agent: 'people' }[r])}</span><span class="w"><b>${ROLE[r]}</b><small>${n}. ${t}.</small></span>${icon('go')}</button>`).join('')}</div>
  <button class="b" data-a="tour">${icon('play')}Watch the one-minute tour</button>`;
  return `<div class="gate"><div class="l">${art('gate')}<div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt="">Visaloom</div>
  <div class="say"><h1>Every business visa, from request to passport in hand</h1><p>AI agents read documents, chase what is missing and find appointments. Your people approve every decision that matters.</p></div></div>
  <div class="r">${g.code !== undefined ? '' : `<div class="seg" role="group" aria-label="How to start">${T.map(([k, t]) => `<button type="button" data-a="gate-tab" data-v="${k}" aria-pressed="${k === tab}">${t}</button>`).join('')}</div>`}${body}
  <p class="s foot"><button class="ln" data-a="privacy">Privacy notice</button> <button class="ln" data-a="contact">Contact and complaints</button></p></div></div>`;
}
/** Approve or reject from the link in an email. Works without signing in. */
function linkPage(token) {
  const L = U.link?.token === token ? U.link : (U.link = { token });
  if (!L.d && !L.error && !L.busy) { L.busy = true; api(`/link/${encodeURIComponent(token)}`).then(d => { L.d = d; }, e => { L.error = e.message; }).finally(() => { L.busy = false; render(); }); }
  const d = L.d, wrap = x => `<div class="solo"><div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt=""><span>Visaloom</span></div>${x}</div>`;
  if (L.error) return wrap(`<h1>This link does not work</h1><p>${esc(L.error)}</p><p><a class="b" href="#home">Open Visaloom</a></p>`);
  if (!d) return wrap('<p class="boot">Opening the request</p>');
  return wrap(`<div class="panel">${art(d.country, 'top')}<h1>${esc(d.traveller)} to ${esc(d.country_name)}</h1>${facts([['Dates', `${day(d.from_date)} to ${day(d.to_date)}`], ['Reason', esc(d.purpose) || 'Not given'], ['Travellers', d.people], ['Visa cost, about', inr(d.total)], ['Application', esc(d.code)], ['Approver', esc(d.approver)]])}
  ${d.mine ? `<form data-f="link" style="margin-top:20px"><label class="f"><span>Reason, needed if you reject</span><input id="l-note" name="note" maxlength="400"></label><div class="row" style="margin-top:14px"><button class="b p" name="ok" value="1">Approve</button><button class="b x" name="ok" value="">Reject</button></div></form>` : `<p style="margin-top:18px">${tag(d.approval)} ${d.approval === 'Pending' ? 'This request has moved to someone else.' : `Decided${d.by ? ` by ${esc(d.by)}` : ''}. Nothing else is needed.`}</p>`}</div>`);
}

const NAV = {
  employee: [['home', 'Home'], ['apply', 'Apply'], ['history', 'My visas'], ['track', 'Track'], ['decided', 'Approved and rejected'], ['inbox', 'Messages'], ['privacy', 'Privacy and complaints']],
  manager: [['home', 'Home'], ['approvals', 'Approvals'], ['apply', 'Apply'], ['history', 'Visa history'], ['decided', 'Approved and rejected'], ['track', 'Track'], ['inbox', 'Messages'], ['privacy', 'Privacy and complaints']],
  coordinator: [['home', 'Home'], ['approvals', 'Approvals'], ['apply', 'Apply'], ['history', 'Visa history'], ['decided', 'Approved and rejected'], ['track', 'Track'], ['reports', 'Reports'], ['people', 'Company and people'], ['keys', 'API keys'], ['inbox', 'Messages'], ['privacy', 'Privacy and complaints']],
  admin: [['home', 'Case queue'], ['agents', 'AI agents'], ['apply', 'Apply for someone'], ['history', 'Visa history'], ['track', 'Track'], ['reports', 'Reports'], ['people', 'Companies and people'], ['inbox', 'Messages'], ['privacy', 'Requests and complaints']],
  agent: [['home', 'Home'], ['apply', 'Apply for a client'], ['history', 'Client visas'], ['track', 'Track'], ['keys', 'API keys'], ['inbox', 'Messages'], ['privacy', 'Privacy and complaints']],
};
const route = () => decodeURIComponent(location.hash.slice(1)) || 'home';

function render() {
  const f = document.activeElement, id = f?.id, sel = f && 'selectionStart' in f ? [f.selectionStart, f.selectionEnd] : null, root = $('#root');
  if (route().startsWith('decide-')) root.innerHTML = linkPage(route().slice(7));
  else if (!M.me) { root.innerHTML = gate(); }
  else if (!S) { root.innerHTML = '<p class="boot">Opening your workspace</p>'; return; }
  else {
    const r = route(), tab = r.startsWith('case-') ? '' : r;
    const waiting = { approvals: S.apps.filter(canDecide).length, agents: S.proposals.filter(p => p.state === 'waiting').length, ...(M.me.role === 'admin' ? { privacy: S.requests.filter(r => r.state === 'open').length } : {}) };
    const V = { home: M.me.role === 'admin' ? queue : home, apply, history, track, approvals, decided, reports, agents, inbox, people, keys, privacy };
    const allowed = NAV[M.me.role].some(n => n[0] === r);
    const nav = NAV[M.me.role], item = ([k, t]) => `<a href="#${k}" ${k === tab ? 'aria-current="page"' : ''}>${icon(k)}<span class="t">${t}</span>${waiting[k] ? `<span class="n">${waiting[k]}</span>` : ''}</a>`, first = nav.slice(0, 4), later = nav.slice(first.length), paper = r.startsWith('checklist-') ? checklistPaper(r.slice(10)) : r.startsWith('invoice-') ? invoicePaper(r.slice(8)) : r.startsWith('form-') ? formPaper(r.slice(5)) : r.startsWith('letter-') ? letterPaper(r.slice(7)) : null;
    root.innerHTML = `<a class="skip" href="#main" data-a="skip">Skip to content</a><div class="shell"><header class="rail"><div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt=""><span>Visaloom</span></div>
    <nav class="side" aria-label="Main">${nav.map(item).join('')}</nav>
    <div class="me">${face(M.me.name)}<b>${esc(M.me.name)}</b><span>${ROLE[M.me.role]}</span>${M.switcher ? `<label><span>View as (sample visa desk included)</span><select id="role" data-c="role">${M.switcher.map(p => `<option value="${p.id}" ${p.id === M.me.id ? 'selected' : ''}>${esc(p.name)}, ${ROLE[p.role].toLowerCase()}</option>`).join('')}</select></label>` : M.demo && !M.signed ? `<label><span>Switch role</span><select id="role" data-c="role">${Object.entries(ROLE).map(([k, t]) => `<option value="${k}" ${k === M.me.role ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}<button data-a="help">${icon('help')}<span>Help</span></button><button data-a="leave" aria-label="Sign out">${icon('out')}<span>Sign out</span></button></div></header>
    <nav class="tabs" aria-label="Main">${first.map(item).join('')}${`<button data-a="more" ${later.some(x => x[0] === tab) ? 'aria-current="page"' : ''}>${icon('more')}<span class="t">More</span></button>`}</nav>
    <main id="main" tabindex="-1" class="${U.enter ? 'enter' : ''}"><div class="note"><span>${M.demo ? 'Sample data only. ' : 'Trial version. '}Do not enter real passport details yet.</span><span>${M.me.last_login ? `Last sign-in ${when(M.me.last_login)}` : 'First sign-in'}</span><span class="ai ${M.ai ? 'on' : ''}">${M.ai ? `Live AI on${M.ai_name ? `, ${esc(M.ai_name)}` : ''}` : 'Live AI off, using built-in rules'}${S.clock_moved ? '. Demo clock moved forward' : ''}</span></div>
    ${paper ?? (r.startsWith('case-') ? casePage(r.slice(5)) : allowed ? V[r]() : '<h1>Page not found</h1><p><a href="#home">Go home</a></p>')}</main></div>`;
    U.enter = false;
    const log = $('.log'); if (log) log.scrollTop = log.scrollHeight;
  }
  if (id && document.getElementById(id) && document.activeElement?.id !== id) { const n = document.getElementById(id); n.focus({ preventScroll: true }); if (sel && sel[0] !== null) try { n.setSelectionRange(...sel); } catch { /* not a text field */ } }
}
const head = (t, p = '', right = '') => `<div class="head"><div><h1>${t}</h1>${p ? `<p>${p}</p>` : ''}</div>${right}</div>`;

// Home
function copilotBox() {
  const t = U.trace.copilot, chips = M.me.role === 'employee' ? ['Frankfurt, 12 to 18 March, supplier audit', 'What do I need for Singapore?', 'What is wrong with VL-1041?'] : ['London, 9 to 13 March, client meeting', 'What do I need for Japan?', 'Status of my applications'];
  return `<section class="chat" aria-label="Trip copilot"><header><span class="spark">${icon('agents')}</span><div><h2>Trip copilot</h2><small>${M.ai ? 'Live AI' : 'Built-in rules'}</small></div></header><div class="log" aria-live="polite">${U.chat.length ? '' : `<div class="msg">Tell me about a trip, or ask about a case. I can check rules and passport validity, and fill in an application for you to review.</div>`}
  ${U.chat.map(m => `<div class="msg ${m.role === 'user' ? 'u' : ''}">${nice(m.text)}</div>${m.draft ? '<div><button class="b p" data-a="use-draft">Review the draft</button></div>' : ''}${m.open ? `<div><a class="b" href="#case-${esc(m.open)}">Open ${esc(m.open)}</a></div>` : ''}`).join('')}
  ${t && U.chat.length ? trace(t) + by(t) : ''}</div>
  ${U.chat.length ? '' : `<div class="chips">${chips.map(c => `<button data-a="say" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>`}
  <form class="ask" data-f="chat"><input id="chat" name="q" aria-label="Message the trip copilot" placeholder="Where are you going, and when?" maxlength="600" autocomplete="off"><button class="b p" ${t?.state === 'running' ? 'disabled' : ''}aria-label="Send">${icon('send')}</button></form></section>`;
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
  + `<div class="kp">${[[live.length, 'open files', ''], [t.length, 'need something from you', t.length ? 'warn' : ''], [won, 'visas granted', won ? 'ok' : ''], [inr(l.filter(a => !a.cancelled_at).reduce((s, a) => s + Math.round(a.fees.per.handling * a.traveller_count / 10), 0)), 'sample commission, 10% of our handling fee', '']].map(([n, x, c]) => `<div class="${c}"><b>${n}</b>${x}</div>`).join('')}</div><div class="two eq">${copilotBox()}<section class="do"><h2>For you to do</h2>${todoList(t)}</section></div>`;
}
const todoList = t => t.length ? `<ul class="todo">${t.map(([a, x]) => `<li><a href="#${canDecide(a) ? 'approvals' : `case-${esc(a.code)}`}">${thumb(a.country)}<span class="w"><b>${esc(x)}</b><small>${esc(a.code)}, ${esc(a.owner)}, ${esc(a.country_name)}, ${day(a.from_date)}</small></span>${icon('go')}</a></li>`).join('')}</ul>` : '<p class="empty">You are up to date. Nothing is waiting on you.</p>';
function home() {
  if (M.me.role === 'agent') return agentHome();
  const mine = S.apps.filter(a => (a.owner_id === M.me.id || a.mine >= 0) && open(a)).sort((x, y) => x.from_date.localeCompare(y.from_date));
  const lead = mine[0] || S.apps.filter(canDecide)[0] || S.apps.filter(open)[0], t = todo();
  const hi = `Hello, ${esc(M.me.name.split(' ')[0])}`;
  return (lead ? hero(lead.country, `<h1>${hi}</h1><p class="lede">${mine[0] ? 'Your next trip is' : `${esc(lead.owner)}'s trip to`} <b>${esc(lead.country_name)}</b>, ${day(lead.from_date)} to ${day(lead.to_date)}</p>
    <div class="stats"><div>${ring(lead.readiness.score, 64)}<span><b>File ready</b>${lead.readiness.score} of 100</span></div><div><strong>${Math.max(0, lead.readiness.slack)}</strong><span><b>Days left</b>File by ${day(lead.readiness.latest)}</span></div></div>
    <div class="row"><a class="b p" href="#case-${esc(lead.code)}">Open ${esc(lead.code)}</a><a class="b glass" href="#apply">${icon('apply')}Apply for a visa</a></div>`)
    : hero('world', `<h1>${hi}</h1><p class="lede">Where do you need to be? Tell the copilot, or start an application.</p><div class="row"><a class="b p" href="#apply">Apply for a visa</a></div>`, 'all'))
  + `<div class="two eq">${copilotBox()}<section class="do"><h2>For you to do</h2>${todoList(t)}</section></div>
  ${mine.length > 1 ? `<section><h2>Your trips</h2><div class="cards">${mine.map(a => sticker(a)).join('')}</div></section>` : lead ? `<section><h2>Where ${mine[0] ? 'your trip' : esc(lead.code)} stands</h2><div class="panel">${journey(lead)}</div></section>` : ''}`;
}
function queue() {
  const l = S.apps.filter(a => open(a) && a.approval !== 'Pending').sort((a, b) => a.readiness.slack - b.readiness.slack), p = S.proposals.filter(x => x.state === 'waiting');
  const next = a => a.next.find(n => !n.blocked)?.status;
  const wait = S.apps.filter(a => a.approval === 'Pending'), steps = [['Approval', wait.length], ['Documents', l.filter(a => ['Pending', 'Data mismatch'].includes(a.visa_status)).length], ...[['In order', 'Documents in order'], ['Ready', 'Ready for submission'], ['At consulate', 'Submitted to consulate'], ['Collected', 'Collected from consulate'], ['Decided', 'Visa approved']].map(([t, k]) => [t, l.filter(a => a.visa_status === k).length])];
  const mis = l.filter(a => a.readiness.findings).length, soon = l.filter(a => a.readiness.slack < 14).length;
  return hero('world', `<h1>Case queue</h1><p class="lede">Cases with the least time left come first.</p><div class="row"><a class="b p" href="#agents">${icon('agents')}Open AI agents</a></div>`, 'slim all') + `<div class="kp">${[[l.length, 'open cases', ''], [soon, 'under 14 days to file', soon ? 'warn' : ''], [mis, 'with mismatches', mis ? 'bad' : ''], [p.length, 'agent suggestions', p.length ? 'ok' : '']].map(([n, t, c]) => `<div class="${c}"><b>${n}</b>${t}</div>`).join('')}</div>
  <section><h2>Where cases stand</h2><ol class="pipe">${steps.map(([t, n]) => `<li class="${n ? 'has' : ''}"><b>${n}</b>${t}</li>`).join('')}</ol></section>
  ${p.length ? `<section><h2>Agent suggestions</h2>${p.map(proposal).join('')}</section>` : ''}
  <section><h2>Open cases</h2>${both(l, table(['Case', 'Traveller', 'Country', 'File by', 'Readiness', 'Status', 'Next step'], l.map(a => [link(a), esc(a.owner), place(a), `${day(a.readiness.latest)}<br>${left(a)}`, `<span class="nw"><span class="mini"><i style="width:${a.readiness.score}%"></i></span>${a.readiness.score}</span>`, tag(stage(a)), next(a) ? `Ready to move to ${esc(next(a).toLowerCase())}` : esc(a.next[0]?.blocked || '')])))}</section>
  ${wait.length ? `<section><h2>Waiting for approval</h2>${both(wait, table(['Case', 'Traveller', 'Country', 'Travel date', 'With'], wait.map(a => [link(a), esc(a.owner), place(a), day(a.from_date), a.approver_role === 'manager' ? esc(a.manager) : 'Travel coordinator'])))}</section>` : ''}`;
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
  return `<div class="card"><h3>${nice(p.title)}</h3><small><a href="#case-${esc(p.app_code)}">${esc(p.app_code)}</a>, suggested by the case agent ${when(p.at)}</small><p class="pre">${nice(p.detail)}</p>
  ${p.state === 'waiting' ? (M.me.role === 'admin' ? `<div class="row"><button class="b p" data-a="prop" data-v="${p.id}" data-w="1">${p.kind === 'remind' ? 'Send reminder' : p.kind === 'slot' ? 'Hold appointment' : 'Change status'}</button><button class="b" data-a="prop" data-v="${p.id}">Decline</button></div>` : '<div class="row"><small>Waiting for the visa team</small></div>') : `<div class="row">${tag(p.state === 'done' ? 'Approved' : 'Rejected')}<small>${esc(p.decided_by)}</small></div>`}</div>`;
}

// Apply
const blank = kind => ({ kind, name: '', passport: '', issue: '', expiry: '', pan: '', dob: '', marital: 'Single', gender: '' });
async function newForm(draft) {
  U.form = { type: 'Official', country: '', visa_type: 'Business', entry: 'Single', state: '', from_date: '', to_date: '', purpose: '', ...draft, for_user: '', travellers: [blank('Adult')], contact: { mobile: '', email: '', address: '' }, pay_mode: 'Online', pay_ref: '', consent: false };
  U.step = 0; U.errors = {}; U.profile = null; U.quote = null;
  if (M.me.role !== 'admin') await fillProfile();
}
async function fillProfile() {
  const p = U.profile = await api(`/profile?user=${U.form.for_user || M.me.id}`);
  Object.assign(U.form.travellers[0], { name: p.name, passport: p.passport || '', issue: p.issue || '', expiry: p.expiry || '', pan: p.pan || '' });
  Object.assign(U.form.contact, { mobile: p.mobile || '', email: p.email });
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
  if (U.step === 0) body = `${picker(F)}<div class="g">
    ${other ? fld('for_user', 'Applying for', { options: [...(me === 'admin' ? [] : [['', 'Myself']]), ...S.people.filter(p => p.id !== M.me.id).map(p => [p.id, `${p.name}, ${p.dept}`])], empty: me === 'admin' ? 'Choose a person' : '', re: 1 }) : ''}
    ${fld('type', 'Purpose of travel', { options: other && me !== 'admin' && F.for_user ? ['Official'] : ['Official', 'Personal'], re: 1 })}
    
    ${fld('visa_type', 'Visa type', { options: M.visa_types })}${fld('entry', 'Entry type', { options: M.entry_types })}${fld('state', 'State you live in', { options: M.states, empty: 'Choose a state' })}
    ${fld('from_date', 'Date of travel', { type: 'date', min: plusDays(S.today, 1), re: 1 })}${fld('to_date', 'Date of return', { type: 'date', min: F.from_date || plusDays(S.today, 1) })}
    ${pers ? ['Adult', 'Child', 'Infant'].map(k => `<label class="f"><span>${{ Adult: 'Adults', Child: 'Children, 2 to 17', Infant: 'Infants, under 2' }[k]}</span><select id="n-${k}" data-c="count" data-v="${k}">${[...Array(5).keys()].filter(i => i || k !== 'Adult').map(i => `<option ${i === n(k) ? 'selected' : ''}>${i}</option>`).join('')}</select></label>`).join('') : ''}
    ${fld('purpose', 'Reason for the trip', { wide: 1, len: 300 })}</div>${timing(F)}`;
  if (U.step === 1) {
    const p = U.profile;
    body = F.travellers.map((t, i) => `<fieldset><legend>${pers ? `${t.kind} ${F.travellers.slice(0, i + 1).filter(x => x.kind === t.kind).length}` : 'Passport'}</legend><div class="g">
      ${pers ? fld(`travellers.${i}.name`, 'Name as on passport') : ''}${fld(`travellers.${i}.passport`, 'Passport number', { len: 8 })}${fld(`travellers.${i}.issue`, 'Date of issue', { type: 'date', max: S.today })}${fld(`travellers.${i}.expiry`, 'Date of expiry', { type: 'date' })}
      ${t.kind === 'Infant' ? '' : fld(`travellers.${i}.pan`, t.kind === 'Child' ? 'PAN, if any' : 'PAN', { len: 10 })}
      ${pers ? `${fld(`travellers.${i}.dob`, 'Date of birth', { type: 'date', max: S.today })}${fld(`travellers.${i}.gender`, 'Gender', { options: ['Female', 'Male', 'Other'], empty: 'Choose' })}${t.kind === 'Adult' ? fld(`travellers.${i}.marital`, 'Marital status', { options: ['Single', 'Married', 'Divorced', 'Widowed'] }) : ''}` : ''}</div></fieldset>`).join('')
      + `<fieldset><legend>Contact</legend><div class="g">${fld('contact.mobile', 'Mobile for updates', { type: 'tel', len: 20 })}${pers ? fld('contact.email', 'Email', { type: 'email', len: 160 }) + fld('contact.address', 'Postal address for all travellers', { wide: 1, len: 300 }) : ''}</div></fieldset>`
      + (!pers && p ? `<h3 style="margin:10px 0">From your employee record</h3><dl class="ro">${[['Name', p.name], ['Company', p.company], ['Email', p.email], ['Designation', p.title], ['Employee ID', p.emp_no], ['Reporting manager', p.manager || 'None'], ['Manager email', p.manager_email || 'None'], ['Travel coordinator', p.coordinator?.name], ['Coordinator email', p.coordinator?.email]].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '');
  }
  const Q = U.quote;
  if (U.step === 2) body = !Q ? '<p class="boot">Building the checklist</p>' : `<p style="max-width:62ch;margin-bottom:12px">You will need these for ${esc(M.countries[F.country].name)}. ${pers || me !== 'employee' ? 'You can add them right after you submit.' : 'You can add them once your manager approves the trip.'}</p><ul class="chk">${Q.documents.map(d => `<li><span>${esc(d.name)}<br><small>${esc(d.note)}</small></span><small class="nw">${d.required ? 'Required' : 'If you have it'}</small></li>`).join('')}</ul>${F.travellers.some(t => t.kind !== 'Adult') ? `<p class="s" style="margin-top:10px">${esc(Q.minor_note)}</p>` : ''}${pers ? '' : consent()}`;
  if (U.step === 3 && Q) body = `${feeTable(Q.fees, Q.words)}<div class="g" style="margin:20px 0">${fld('pay_mode', 'How will you pay?', { options: [['Online', 'Online (simulated, no card needed)'], ['Offline', 'Cheque or NEFT']], re: 1 })}${F.pay_mode === 'Offline' ? fld('pay_ref', 'Cheque or NEFT reference', { len: 60 }) : ''}</div>${consent()}`;
  const last = U.step === st.length - 1;
  return head('Apply for a visa') + `<ol class="steps">${st.map((t, i) => `<li class="${i < U.step ? 'ok' : i === U.step ? 'on' : ''}" ${i === U.step ? 'aria-current="step"' : ''}>${t}</li>`).join('')}</ol>${err}<form data-f="apply" class="panel" novalidate>${body}
  <div class="row end" style="margin-top:26px">${U.step ? '<button type="button" class="b" data-a="back">Back</button>' : '<button type="button" class="b q" data-a="clear">Clear the form</button>'}<button class="b p">${last ? 'Submit application' : 'Continue'}</button></div></form>`;
}
const picker = F => `<fieldset class="pick"><legend>Where are you going?</legend><div>${Object.entries(M.countries).sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([k, c]) => `<label><input type="radio" id="f-country-${k}" name="country" value="${k}" data-p="country" data-re="1" ${F.country === k ? 'checked' : ''} ${U.errors.country ? 'aria-invalid="true"' : ''}>${art(k)}<span>${esc(c.name)}</span></label>`).join('')}</div>${U.errors.country ? `<em class="err">${esc(U.errors.country)}</em>` : ''}</fieldset>`;
const consent = () => `<label class="ck" style="margin-top:14px"><input type="checkbox" id="f-consent" data-p="consent" ${U.form.consent ? 'checked' : ''}><span>I agree that passport and travel data may be processed to handle this visa application. ${U.errors.consent ? `<em class="err">${esc(U.errors.consent)}</em>` : ''}</span></label>`;
function timing(F) {
  const c = M.countries[F.country];
  if (!c || !F.from_date) return '';
  const latest = plusDays(F.from_date, -(c.days + 3)), left = Math.round((Date.parse(latest) - Date.parse(S.today)) / 864e5);
  return `<p style="margin-top:18px"><span class="tag ${left < 0 ? 'bad' : left < 7 ? 'warn' : 'ok'}">${left < 0 ? 'Too late for normal processing' : left < 7 ? 'Tight' : 'Enough time'}</span> ${esc(c.name)} takes about ${c.days} days, so file by ${day(latest)}.</p>`;
}
const feeTable = (f, words) => `${table(['Charge', 'Each', 'Travellers', 'Amount'], [['Embassy fee', f.per.embassy], ['Visa centre fee', f.per.centre], ['Our handling fee', f.per.handling], ['Courier', f.per.courier]].map(([n, v]) => [n, inr(v), f.travellers, inr(v * f.travellers)]).concat([['GST, 18% on handling', '', '', inr(f.gst)], ['<b>Total</b>', '', '', `<b>${inr(f.total)}</b>`]]), [1, 2, 3])}<p class="s" style="margin-top:8px">${words ? `${esc(words)}. ` : ''}Sample rate card. Confirm with the embassy before use.</p>`;

const TRAVEL = ['type', 'country', 'visa_type', 'entry', 'state', 'from_date', 'to_date', 'for_user'];
function checkStep() {
  const F = U.form, e = {};
  if (U.step === 0) {
    if (M.me.role === 'admin' && !F.for_user) e.for_user = 'Choose a person.';
    if (!F.country) e.country = 'Choose a country.';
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
      if (F.type === 'Personal') { if (!t.dob) s('dob', 'Enter the date of birth.'); if (!t.gender) s('gender', 'Choose one.'); }
    });
    if (!/^\+?[\d ]{10,16}$/.test(F.contact.mobile.trim())) e['contact.mobile'] = 'Enter a mobile number with 10 or more digits.';
    if (F.type === 'Personal' && !/^\S+@\S+\.\S+$/.test(F.contact.email)) e['contact.email'] = 'Enter an email address.';
    if (F.type === 'Personal' && F.contact.address.trim().length < 8) e['contact.address'] = 'Enter the postal address.';
  }
  U.errors = e;
  return !Object.keys(e).length;
}
const focusError = () => { const x = $('[aria-invalid=true]'); if (x) x.focus(); else window.scrollTo(0, 0); };
async function nextStep() {
  const F = U.form, last = U.step === (F.type === 'Personal' ? 3 : 2);
  if (!checkStep()) { render(); focusError(); return; }
  if (!last) {
    U.step++;
    if (U.step === 2) { U.quote = null; render(); U.quote = await api(`/quote?country=${F.country}&type=${F.type}&n=${F.travellers.length}`); }
    render(); window.scrollTo(0, 0); return;
  }
  if (!F.consent) { U.errors = { consent: 'Consent is needed before we can process passport data.' }; render(); $('#f-consent').focus(); return; }
  try {
    const { code } = await api('/apps', F);
    U.form = null; U.thanks = code; U.chat = []; U.trace.copilot = null;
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
    && ['country', 'type', 'approval', 'dept', 'bu', 'cost_centre', 'manager', 'visa_type', 'company'].every(k => !f[k] || a[k] === f[k]) && (!f.status || a.visa_status === f.status) && (!f.name || a.owner === f.name));
}
const C = {
  code: ['Number', a => a.code, link], applied: ['Applied', a => a.created_at, a => day(applied(a))], who: ['Traveller', a => a.owner], place: ['Country', a => a.country_name, place], type: ['Type', a => a.type],
  approval: ['Approval', a => a.approval, a => tag(a.approval)], status: ['Visa status', a => a.visa_status, a => tag(a.visa_status)], checklist: ['Checklist', checklist, checkCell],
};
function history() {
  const l = filt(S.apps, U.hist), co = M.me.role === 'coordinator', del = a => `<button class="b q x" data-a="del" data-v="${a.code}">Delete</button>`;
  return head(M.me.role === 'employee' ? 'My visas' : 'Visa history', '', `<button class="b" data-a="csv" data-v="hist">Export to Excel</button>`) + filters('hist', U.hist) + sorted('hist', l, [C.code, C.applied, C.who, C.place, C.type, C.approval,
    ['Approver', a => a.approver_role ? a.decided_by || (a.approver_role === 'manager' ? a.manager : 'Travel coordinator') : 'None needed'], C.checklist, C.status,
    ...(co ? [['Delete', null, a => a.approval === 'Approved' ? '<small>Approved</small>' : del(a)]] : [])], a => co && a.approval !== 'Approved' ? del(a) : '');
}
function decided() {
  const l = S.apps.filter(a => ['Approved', 'Rejected'].includes(a.approval));
  return head('Approved and rejected trips') + sorted('decided', l, [C.code, C.applied, C.who, C.type, C.place, ['Travellers', a => a.traveller_count, null, true], ['Decided by', a => a.decided_by], ['Decision', a => a.approval, a => `${tag(a.approval)}${a.decision_note ? `<br><small>${esc(a.decision_note)}</small>` : ''}`]]);
}
function track() {
  const c = (U.track || '').trim().toUpperCase(), code = /^\d+$/.test(c) ? `VL-${c}` : c, a = U.tracked && S.apps.find(x => x.code === code);
  return head('Track a visa') + `<form data-f="track" class="row" style="max-width:560px;margin-bottom:28px"><label class="f" style="flex:1"><span>Application number</span><input id="track" value="${esc(U.track)}" placeholder="VL-1041"></label><button class="b p" style="align-self:end">Track</button></form>${!U.tracked ? `<section><h2>Or pick one</h2>${S.apps.some(open) ? rowsList(S.apps.filter(open)) : '<p class="empty">No open applications.</p>'}</section>` : ''}${U.tracked ? a ? `<div class="panel">${journey(a)}</div><div style="max-width:620px">${sticker(a)}</div>` : '<p class="empty">No application with that number that you can open.</p>' : ''}`;
}
function approvals() {
  const l = S.apps.filter(canDecide), up = M.me.role === 'manager' && S.apps.filter(a => a.approval === 'Pending' && a.approver_role === 'coordinator');
  return head('Approvals', M.me.role === 'manager' ? 'If you do not answer in 24 hours, the request goes to the travel coordinator.' : 'Requests a manager did not answer in 24 hours.', '<button class="b" data-a="clock">Move demo clock 24 hours</button>') + (l.length ? l.map(a => {
    const left = a.created_at + 864e5 - S.now, t = U.trace[`brief-${a.code}`], e = U.reject === a.code;
    return `<div class="card pic">${art(a.country)}<div><div class="row end" style="margin:0"><h2>${esc(a.owner)} to ${esc(a.country_name)}</h2>${a.approver_role === 'manager' ? `<span class="tag ${left < 6 * 36e5 ? 'warn' : ''}">${Math.max(1, Math.ceil(left / 36e5))} hours left</span>` : '<span class="tag warn">Escalated to you</span>'}</div>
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
  const count = M.statuses.map(s => [s, l.filter(a => a.visa_status === s).length]).filter(x => x[1]), lands = [...new Set(l.map(a => a.country_name))].map(c => [c, l.filter(a => a.country_name === c).length]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  return head('Reports', '', '<button class="b" data-a="csv" data-v="mis">Export to Excel</button>') + `<form data-f="report" class="row panel askr"><label class="f" style="flex:1 1 280px"><span>Ask in your own words</span><input id="rq" name="q" placeholder="Official trips to Germany with a mismatch" maxlength="300"></label><button class="b p" style="align-self:end">Show</button></form>
  ${t ? `<div style="margin-bottom:18px">${trace(t)}${t.state === 'failed' ? nice(t.result?.text) : by(t)}</div>` : ''}
  ${filters('mis', f, sel('name', 'Applicant', uniq('owner')) + sel('country', 'Country', Object.entries(M.countries).map(([k, c]) => [k, c.name])) + sel('status', 'Visa status', M.statuses) + sel('approval', 'Trip approval', ['Approved', 'Rejected', 'Pending', 'Not required']) + sel('type', 'Purpose', ['Official', 'Personal']) + sel('visa_type', 'Visa type', M.visa_types) + sel('company', 'Company', uniq('company')) + sel('dept', 'Department', uniq('dept')) + sel('bu', 'Business unit', uniq('bu')) + sel('cost_centre', 'Cost centre', uniq('cost_centre')) + sel('manager', 'Reporting manager', uniq('manager')))}
  <div class="row end" style="margin-bottom:18px"><b>${l.length} application${l.length === 1 ? '' : 's'}, ${inr(l.filter(a => a.approval !== 'Rejected').reduce((s, a) => s + a.fees.total, 0))} in fees</b><button class="b q" data-a="mis-clear">Clear filters</button></div>
  ${count.length ? `<div class="two half">${bars('By visa status', count)}${bars('By country', lands)}</div>` : ''}
  ${sorted('mis', l, [C.code, C.applied, ['Invoice', invoiceNo, a => a.checklist_at ? `<a href="#invoice-${esc(a.code)}">${invoiceNo(a)}</a>` : '<small>Not raised</small>'], C.who, ['Passport', a => a.travellers[0].passport.slice(-4), a => `<span class="nw">${masked(a.travellers[0].passport)}</span>`], C.type, C.place, ['Company', a => a.company], ['Department', a => a.dept], ['Business unit', a => a.bu], ['Cost centre', a => a.cost_centre, a => `<span class="nw">${esc(a.cost_centre)}</span>`], ['Travel date', a => a.from_date, a => day(a.from_date)], ['Amount', a => a.fees.total, a => inr(a.fees.total), true], C.approval, C.status])}`;
}
function csv(l) {
  const cell = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replaceAll('"', '""')}"`; };
  const rows = [['Application', 'Applied', 'Invoice', 'Traveller', 'Employee ID', 'Passport', 'Purpose', 'Visa type', 'Country', 'Company', 'Department', 'Business unit', 'Cost centre', 'Manager', 'Travel date', 'Return date', 'Amount INR', 'Trip approval', 'Checklist', 'Visa status'],
    ...l.map(a => [a.code, applied(a), a.checklist_at ? `INV-${a.code.slice(3)}` : '', a.owner, a.emp_no, `ends ${a.travellers[0].passport.slice(-4)}`, a.type, a.visa_type, a.country_name, a.company, a.dept, a.bu, a.cost_centre, a.manager, a.from_date, a.to_date, a.fees.total, a.approval, checklist(a), a.visa_status])];
  const u = URL.createObjectURL(new Blob([`\ufeff${rows.map(r => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' })), x = document.createElement('a');
  x.href = u; x.download = `visaloom-${S.today}.csv`; x.click(); setTimeout(() => URL.revokeObjectURL(u), 5000);
}
function inbox() {
  return head('Emails', 'What the platform would send. No mail server is connected in this demo, so nothing leaves it.') + (S.emails.length ? S.emails.map(m => `<details class="card"><summary><b>${esc(m.subject)}</b><br><small>To ${esc(m.to_addr)}${m.cc_addr ? `, copy to ${esc(m.cc_addr)}` : ''}, ${when(m.at)}</small></summary><p class="pre">${nice(m.body)}</p></details>`).join('') : '<p class="empty">No emails yet. They appear when something happens on a case.</p>');
}
function agents() {
  const s = S.settings, w = S.proposals.filter(p => p.state === 'waiting'), done = S.proposals.filter(p => p.state !== 'waiting').slice(0, 8);
  const set = (k, n, d) => `<div class="row end" style="padding:12px 0;border-bottom:1px solid var(--line)"><div style="flex:1 1 220px"><b>${n}</b><br><small>${d}</small></div><select id="set-${k}" data-c="set" data-v="${k}" aria-label="${n}" style="width:auto"><option value="ask" ${s[k] === 'ask' ? 'selected' : ''}>Ask me first</option><option value="auto" ${s[k] === 'auto' ? 'selected' : ''}>Run automatically</option></select></div>`;
  const lock = (n, d) => `<div class="row end" style="padding:12px 0;border-bottom:1px solid var(--line)"><div style="flex:1 1 220px"><b>${n}</b><br><small>${d}</small></div><span class="tag">People only</span></div>`;
  const NAME = { copilot: 'Trip copilot', documents: 'Document checker', case: 'Case agent', letter: 'Letter writer', brief: 'Approval brief', report: 'Report assistant' };
  return head('AI agents', 'Agents prepare the work. You decide how much they may do alone.', '<button class="b p" data-a="run-all">Run the case agent on open cases</button>') + `<div class="two"><div>${U.trace.all ? `<section class="card">${trace(U.trace.all)}</section>` : ''}<section><h2>Waiting for you</h2>${w.length ? w.map(proposal).join('') : '<p class="empty">No suggestions are waiting. Run the case agent to get some.</p>'}</section>${done.length ? `<section><h2>Recently decided</h2>${done.map(proposal).join('')}</section>` : ''}
  <section><h2>Your agents</h2><ul class="crew">${[['agents', 'Trip copilot', 'Turns a sentence into a draft application'], ['apply', 'Document checker', 'Reads documents and compares them with the application'], ['track', 'Case agent', 'Plans the next step on a case'], ['approvals', 'Escalation agent', 'Moves unanswered approvals after 24 hours'], ['inbox', 'Letter writer', 'Drafts the covering letter'], ['history', 'Approval brief', 'Sums up a trip for the approver'], ['reports', 'Report assistant', 'Turns questions into report filters']].map(([k, a, b]) => `<li><span class="ic">${icon(k)}</span><span class="w"><b>${a}</b><small>${b}</small></span></li>`).join('')}</ul></section></div>
  <div class="boxes"><section><h2>What agents may do</h2>${set('remind', 'Send reminders', 'Asks applicants for missing or wrong documents')}${set('slot', 'Hold appointments', 'Picks a slot that leaves enough processing time')}${lock('Change case status', 'Agents suggest, a person confirms')}${lock('Approve a trip, submit to a consulate, record a decision', 'Agents cannot do these at all')}</section>
  <section><h2>Recent runs</h2>${S.runs.length ? `<ul class="chk">${S.runs.slice(0, 10).map(r => `<li><span>${NAME[r.agent] || esc(r.agent)}${r.app_code ? `, <a href="#case-${esc(r.app_code)}">${esc(r.app_code)}</a>` : ''}<br><small>${when(r.at)}</small></span><small>${r.state === 'done' ? (r.mode === 'ai' ? 'Live AI' : 'Rules') : esc(r.state)}</small></li>`).join('')}</ul>` : '<p class="empty">No runs yet.</p>'}</section>
  <section><h2>Demo controls</h2><div class="row"><button class="b" data-a="clock">Move clock 24 hours</button><button class="b x" data-a="reset">Reset sample data</button></div></section></div></div>`;
}

// Case
function journey(a) {
  const rej = a.outcome === 'Rejected' || a.visa_status === 'Visa rejected', st = ['Documents in order', 'Ready for submission', 'Submitted to consulate', 'Collected from consulate', rej ? 'Visa rejected' : 'Visa approved', 'Passport delivered'], i = st.indexOf(a.visa_status), ok = ['Approved', 'Not required'].includes(a.approval);
  const L = [['Applied', 'ok'], [a.approval === 'Rejected' ? 'Trip rejected' : a.approval === 'Pending' ? 'Trip approval' : 'Trip approved', a.approval === 'Rejected' ? 'no' : ok ? 'ok' : 'on'], [a.visa_status === 'Data mismatch' ? 'Data mismatch' : 'Documents', a.visa_status === 'Data mismatch' ? 'no' : i >= 0 ? 'ok' : ok ? 'on' : ''],
    ...st.map((s, k) => [s, k === i ? (s === 'Visa rejected' ? 'no' : k === 5 ? 'ok' : 'on') : k < i ? (s === 'Visa rejected' ? 'no' : 'ok') : ''])];
  const c = Math.max(0, L.findLastIndex(x => x[1])), n = L[c + 1];
  return `<p class="jn"><b>Step ${c + 1} of ${L.length}: ${L[c][0]}</b>${n && L[c][1] !== 'no' ? `<small>Next: ${n[0]}</small>` : ''}</p><ol class="jour" aria-label="Progress">${L.map(([t, c]) => `<li class="${c}" ${c === 'on' ? 'aria-current="step"' : ''}>${t}</li>`).join('')}</ol>`;
}
function casePage(code) {
  const a = S.apps.find(x => x.code === code), me = M.me;
  if (!a) return head('Case not found', 'It may belong to another role, or it was deleted.') + '<a href="#home">Go home</a>';
  const mine = a.owner_id === me.id, admin = me.role === 'admin', openList = ['Approved', 'Not required'].includes(a.approval), early = M.statuses.indexOf(a.visa_status) < 3, edit = (mine || admin) && openList && early, t = U.trace[`case-${code}`], lt = U.trace[`letter-${code}`], ev = S.events.filter(e => e.app_code === code);
  const props = S.proposals.filter(p => p.app_code === code && p.state === 'waiting');
  const docs = `<section><div class="row end sh"><h2>Documents</h2><span class="row">${openList ? `<a class="b" href="#checklist-${esc(code)}">${icon('print')}Print list</a>` : ''}${edit && !a.checklist_at ? `<button class="b p" data-a="submit" ${a.readiness.missing.length || a.readiness.findings ? 'disabled' : ''}>Submit checklist</button>` : a.checklist_at ? `<small>Submitted ${when(a.checklist_at)}</small>` : ''}</span></div>
  ${!openList ? `<p class="empty">${a.approval === 'Rejected' ? 'This trip was rejected, so no documents are needed.' : 'The checklist opens when the trip is approved.'}</p>` : `${edit ? '<p class="s">Tick what you will hand over on paper, or add a file to have it checked now. Files are read and compared, then discarded.</p>' : ''}
  ${a.documents.map(d => { const w = U.trace[`doc-${code}-${d.key}`]; return `<div class="doc ${d.findings.length ? 'bad' : ''}"><div class="row"><div class="t"><label class="${edit ? 'ck' : ''}" style="padding:0;min-height:0">${edit ? `<input type="checkbox" id="d-${d.key}" data-c="tick" data-v="${d.key}" ${d.supplied ? 'checked' : ''}>` : ''}<span>${esc(d.name)}${d.required ? '' : ' <small>optional</small>'}<br><small>${d.supplied ? `${esc(d.source || 'Supplied')}${d.checked_by ? `, read by ${esc(d.checked_by === 'Built-in rules' ? 'built-in rules' : 'live AI')}` : ''}` : esc(d.note)}</small></span></label></div>
    ${d.verified ? tag('Verified').replace('tag ', 'tag ok') : d.findings.length ? '<span class="tag bad">Mismatch</span>' : ''}
    ${edit && w?.state !== 'running' ? `<button class="b" data-a="add" data-v="${d.key}">${d.supplied ? 'Replace' : 'Add file'}</button>` : ''}${admin && early && d.supplied ? `<button class="b" data-a="verify" data-v="${d.key}" data-w="${d.verified ? '' : 1}">${d.verified ? 'Undo' : 'Verify'}</button>` : ''}</div>
    ${d.findings.length ? `<ul class="fi">${d.findings.map(f => `<li>${nice(f.message)}</li>`).join('')}</ul>` : ''}${w?.state === 'running' || w?.state === 'failed' ? `<div style="margin-top:8px">${trace(w)}${w.result ? `<p class="err">${nice(w.result.text)}</p>` : ''}</div>` : ''}</div>`; }).join('')}`}</section>`;
  return `${U.thanks === code ? `<div class="card" style="background:var(--okbg)"><h2>Thank you. Your application number is ${esc(code)}</h2><p>${a.approval === 'Pending' ? `We have asked ${esc(a.approver_role === 'manager' ? a.manager : 'the travel coordinator')} to approve the trip. Your checklist opens after that.` : 'Your checklist is open below.'}</p></div>` : ''}
  ${hero(a.country, `<span class="ref">${esc(a.code)}</span><h1>${esc(a.owner)} to ${esc(a.country_name)}</h1><p class="lede">${a.type} trip, ${day(a.from_date)} to ${day(a.to_date)}. ${esc(a.purpose)}</p><div class="row">${tag(stage(a))}${canDecide(a) ? '<a class="b p" href="#approvals">Go to approval</a>' : admin ? `<button class="b p" data-a="agent" data-v="${code}" ${t?.state === 'running' ? 'disabled' : ''}>${icon('agents')}Run case agent</button>` : ''}</div>`, 'slim')}
  <div class="panel">${journey(a)}</div>
  ${t ? `<div class="card"><h2 class="sh">Case agent</h2>${trace(t)}${t.result ? `<p class="pre">${nice(t.result.text)}</p>${by(t)}` : ''}</div>` : ''}${props.map(proposal).join('')}
  <div class="two side-r"><div>${docs}
  ${mine || admin ? `<section><div class="row end sh"><h2>Covering letter</h2><button class="b" data-a="letter" data-v="${code}">Draft it for me</button></div>${lt ? `${trace(lt)}${lt.result ? `<textarea id="letter" rows="14" data-letter="${code}" aria-label="Covering letter" style="margin-top:10px">${esc(lt.result.text)}</textarea><div class="row" style="margin-top:10px"><button class="b" data-a="copy">Copy letter</button>${edit ? '<button class="b" data-a="use-letter">Mark as my covering letter</button>' : ''}${by(lt)}</div>` : ''}` : '<p class="s">Uses only the facts in this application. Read it before you sign it.</p>'}</section>` : ''}</div>
  <div><section><h2>File readiness</h2><div class="now">${ring(a.readiness.score, 104)}<div><p><b>File by ${day(a.readiness.latest)}</b></p>${open(a) ? left(a) : ''}<small style="display:block;margin-top:6px">How complete the file is. It does not predict the consulate's decision.</small></div></div>
  <ul class="chk" style="margin-top:10px">${a.readiness.checks.map(c => `<li><span>${c.label}</span><span class="tag ${c.got === 1 ? 'ok' : c.got ? 'warn' : 'bad'}">${nice(c.note)}</span></li>`).join('')}</ul></section>
  ${admin && openList && a.next.length ? `<section><h2>Move the case</h2>${a.next.map(n => `<div class="row" style="margin-bottom:8px"><button class="b" data-a="status" data-v="${n.status}" ${n.blocked ? 'disabled' : ''}>${n.status}</button>${n.blocked ? `<small style="flex:1 1 160px">${esc(n.blocked)}</small>` : ''}</div>`).join('')}${a.type === 'Personal' && !a.paid_at ? `<button class="b" data-a="payment">Confirm offline payment ${esc(a.pay_ref)}</button>` : ''}</section>` : ''}
  <section><h2>Appointment</h2>${a.slot ? `<p><b>${day(a.slot.date)}, ${esc(a.slot.time)}</b></p>` : '<p class="s">None held.</p>'}${admin && openList && early ? (U.slots?.code === code ? `<div class="chips" style="padding:10px 0 0">${U.slots.list.map(s => `<button data-a="hold" data-v="${s.id}">${day(s.date)}, ${s.time}${s.in_time ? '' : ' (too late)'}</button>`).join('')}</div>` : `<button class="b" style="margin-top:8px" data-a="slots">Find appointments</button>`) : ''}<small style="display:block;margin-top:6px">Simulated calendar</small></section>
  <section><details><summary><b>Fees, ${inr(a.fees.total)}</b></summary>${feeTable(a.fees)}${a.checklist_at ? `<a class="b" style="margin-top:12px" href="#invoice-${esc(code)}">${icon('print')}Invoice ${invoiceNo(a)}</a>` : '<p class="s">The invoice is raised when the checklist is submitted.</p>'}</details></section>
  <section><h2>Travellers</h2><ul class="chk">${a.travellers.map(p => `<li><span>${esc(p.name)}</span><small>${mine || admin ? `${esc(p.passport)}, ` : ''}expires ${day(p.expiry)}</small></li>`).join('')}</ul></section>
  <section><h2>Activity</h2><ul class="trace">${(U.allEvents === code ? ev : ev.slice(0, 10)).map(e => `<li><b>${esc(e.actor)}</b> ${nice(e.text)}<br><span>${when(e.at)}</span></li>`).join('')}</ul>${ev.length > 10 && U.allEvents !== code ? `<button class="b" style="margin-top:12px" data-a="events">Show all ${ev.length}</button>` : ''}</section></div></div>`;
}

// Papers to print
const invoiceNo = a => a.checklist_at ? `INV-${a.code.slice(3)}` : 'Not raised';
const paper = (title, a, body) => `<div class="row end noprint" style="margin-bottom:18px"><a class="b" href="#case-${esc(a.code)}">Back to ${esc(a.code)}</a><button class="b p" data-a="print">${icon('print')}Print or save as PDF</button></div><article class="paper"><header><div class="logo"><img src="icon.svg${new URL(import.meta.url).search}" alt="">Visaloom</div><div><h1>${title}</h1><p>Sample document, not for official use</p></div></header>${body}</article>`;
const facts = l => `<dl class="facts">${l.filter(x => x[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const noPaper = () => head('Nothing to print', 'This application is not one you can open, or it was deleted.') + '<a href="#home">Go home</a>';
function checklistPaper(code) {
  const a = S.apps.find(x => x.code === code); if (!a) return noPaper();
  const part = (t, l) => l.length ? `<h2>${t}</h2><table class="ticks"><thead><tr><th>Applicant</th><th>Document</th><th>Visa team</th></tr></thead><tbody>${l.map(d => `<tr><td><i class="box ${d.supplied ? 'on' : ''}">${d.supplied ? '✓' : ''}</i></td><td><b>${esc(d.name)}</b><br><small>${esc(d.note)}</small></td><td><i class="box ${d.verified ? 'on' : ''}">${d.verified ? '✓' : ''}</i></td></tr>`).join('')}</tbody></table>` : '';
  return paper('Document checklist', a, facts([['Application', esc(a.code)], ['Traveller', esc(a.owner)], ['Destination', esc(a.country_name)], ['Visa', `${esc(a.visa_type)}, ${esc(a.entry.toLowerCase())} entry`], ['Travel dates', `${day(a.from_date)} to ${day(a.to_date)}`], ['File by', day(a.readiness.latest)]])
    + part('Required', a.documents.filter(d => d.required)) + part('If they apply to you', a.documents.filter(d => !d.required)) + `<p>${esc(M.minor_note)}</p><p>The consulate may ask for more, and the decision is theirs alone.</p><div class="sign"><span>Applicant signature and date</span><span>Received by, visa team</span></div>`);
}
function invoicePaper(code) {
  const a = S.apps.find(x => x.code === code); if (!a) return noPaper();
  if (!a.checklist_at) return head('No invoice yet', 'The invoice is raised when the document checklist is submitted.') + `<a class="b" href="#case-${esc(code)}">Open ${esc(code)}</a>`;
  const pers = a.type === 'Personal', paid = pers ? (a.paid_at ? `${esc(a.pay_mode)}, reference ${esc(a.pay_ref)}, received ${day(dateOf(a.paid_at))}` : `${esc(a.pay_mode)}, reference ${esc(a.pay_ref)}, not confirmed yet`) : `Billed to cost centre ${esc(a.cost_centre)}`;
  return paper(a.paid_at ? 'Invoice and receipt' : 'Invoice', a, facts([['Invoice number', invoiceNo(a)], ['Invoice date', day(dateOf(a.checklist_at))], ['Application', esc(a.code)], ['Billed to', pers ? esc(a.owner) : `${esc(a.company)}, ${esc(a.bu)}`], ['Attention', pers ? '' : esc(a.manager || a.owner)], ['Address', pers ? esc(a.contact?.address) : 'Sample House, 1 Example Road, Mumbai'], ['Issued by', 'Visaloom demo, sample GSTIN 00AAAAA0000A0Z0'], ['Destination', esc(a.country_name)]])
    + `<h2>Travellers</h2>${table(['Name', 'Passport', 'Visa', 'Travel date'], a.travellers.map(t => [esc(t.name), masked(t.passport), `${esc(a.visa_type)}, ${esc(a.entry.toLowerCase())}`, day(a.from_date)]))}<h2>Charges</h2>${feeTable(a.fees, a.words)}<p><b>Payment:</b> ${paid}</p>
    <h2>Terms</h2><ul><li>Embassy and visa centre fees are passed on at cost and are not refunded if a visa is refused.</li><li>The consulate alone decides on a visa. This invoice does not promise one.</li><li>Tell us about any error within 7 days.</li></ul>`);
}

// The tour: a silent captioned video, offered once and always available from Help.
const TOUR = [
  'Choose who you are. Each role sees its own desk.',
  'Say where you are going, in your own words.',
  'The copilot fills in the form. You check it and send it.',
  'Your manager gets a short brief and decides.',
  'Add your documents. Mistakes show up straight away.',
  'The visa team works from one screen. Agents suggest, people decide.',
  'Ask for a report in plain English, then save it for Excel.',
];
const toured = { get: () => { try { return localStorage.getItem('vl-tour'); } catch { return 'seen'; } }, set: () => { try { localStorage.setItem('vl-tour', 'seen'); } catch { /* private window */ } } };
function tour(first) {
  toured.set();
  const phone = matchMedia('(max-width: 640px)').matches, k = phone ? 'phone' : 'wide', v = new URL(import.meta.url).search;
  const d = dialog(`<h2>${first ? 'New here? Take the one-minute tour' : 'Tour of Visaloom'}</h2><video class="tour" playsinline muted preload="none" poster="tour/${k}.jpg${v}" width="${phone ? 540 : 1280}" height="${phone ? 960 : 720}" aria-label="A walk through the main screens, with captions and no sound"><source src="tour/${k}.mp4${v}" type="video/mp4"></video>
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
  const d = S.apps.find(a => a.code === code).documents.find(x => x.key === key);
  const send = async p => {
    const k = `doc-${code}-${key}`;
    const r = await follow(k, api(`/apps/${code}/docs/${key}/file`, p));
    if (r.state === 'done') { U.trace[k] = null; toast(r.result.text.replace(/\b\d{4}-\d\d-\d\d\b/g, d => day(d))); }
    await refresh();
  };
  const box = dialog(`<h2>${esc(d.name)}</h2><div data-body>${d.readable ? '<p>Try the document checker with a sample made for this trip.</p><div class="row" style="margin:14px 0 20px"><button class="b p" data-k="clean">Use a correct sample</button><button class="b" data-k="error">Use one with a mistake</button></div>' : ''}
  <label class="f"><span>Or choose a file: JPG, PNG, WebP or PDF, under 3 MB</span><input type="file" accept="image/jpeg,image/png,image/webp,application/pdf"></label><p class="s" style="margin-top:10px">This is a public demo, so do not use a real passport. ${!d.readable || !M.ai ? 'Live AI is off for this document, so a person checks it.' : M.ai_kind === 'local' ? 'Pictures are read by an AI model on our own server and then discarded. PDF files are checked by a person.' : 'The file is sent to our AI provider to be read, and this site does not keep it.'}</p><p class="err" data-e></p></div><div class="row" style="margin-top:16px"><button class="b" data-x>Cancel</button></div>`);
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
  const r = await follow('copilot', api('/copilot', { messages: U.chat.map(({ role, text }) => ({ role, text })) }));
  U.chat.push({ role: 'assistant', text: r.result.text, draft: r.result.draft, open: r.result.open });
  render(); $('#chat')?.focus();
}
const cur = () => route().slice(5);
const A = {
  enter: v => act(async () => { await api('/auth/enter', { role: v }); await boot(); location.hash = 'home'; }, '', true),
  leave: async () => { await api('/auth/leave', {}).catch(() => {}); Object.assign(U, { chat: [], form: null, trace: {}, gate: null, thanks: null }); S = null; await boot(); render(); },
  'gate-back': () => { U.gate = {}; render(); },
  say, back: () => { U.step--; U.errors = {}; render(); }, clear: () => newForm().then(render),
  'use-draft': async () => { const d = U.chat.findLast(m => m.draft).draft; await newForm(d); location.hash = 'apply'; render(); },
  approve: v => act(() => api(`/apps/${v}/decide`, { ok: true }), 'Trip approved. The traveller can start on documents.'),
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
  reset: async () => { if (await confirmBox('Reset the sample data?', 'Everything you did in this demo is removed.', 'Reset')) act(async () => { await api('/reset', {}); Object.assign(U, { chat: [], form: null, trace: {}, hist: {}, mis: {}, thanks: null }); await boot(); }, 'Sample data is back to the start.'); },
  more: () => {
    const nav = NAV[M.me.role], tab = route();
    dialog(`<h2>${esc(M.me.name)}</h2><nav class="sheet" aria-label="More">${nav.slice(4).map(([k, t]) => `<a href="#${k}" data-x ${k === tab ? 'aria-current="page"' : ''}>${icon(k)}${t}</a>`).join('')}<button data-a="help" data-x>${icon('help')}Help</button><button data-a="leave" data-x>${icon('out')}Sign out</button></nav>`);
  },
  print: () => print(),
  sort: (v, w) => { const o = U.sort[v]; U.sort[v] = { by: +w, up: o?.by === +w ? !o.up : true }; render(); },
  trace: v => { U.track = v; U.tracked = true; render(); window.scrollTo(0, 0); },
  help: () => dialog(`<h2>Help</h2><p>Write to the visa team at <b>${esc(M.help)}</b> and quote your application number, like VL-1041. This is a sample address in the demo.</p><h3 style="margin-top:18px">Common questions</h3><ul class="chk"><li><span><b>When can I add documents?</b><br>As soon as the trip is approved.</span></li><li><span><b>My manager has not answered.</b><br>After 24 hours the request goes to the travel coordinator.</span></li><li><span><b>What does a mismatch mean?</b><br>A document says something different from your application. Replace the document, or ask the visa team.</span></li></ul><div class="row" style="margin-top:18px"><button class="b p" data-a="tour" data-x>${icon('play')}Watch the tour</button><button class="b" data-x>Close</button></div>`),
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
  status: async v => { if (!/consulate|Visa|delivered/.test(v) || await confirmBox(`Set status to ${v}?`, 'The applicant is told, and this cannot be undone.', 'Set status')) act(() => api(`/apps/${cur()}/status`, { status: v }), `Status set to ${v}.`); },
  payment: () => act(() => api(`/apps/${cur()}/payment`, {}), 'Payment confirmed.'),
  slots: async () => { try { U.slots = { code: cur(), list: await api(`/apps/${cur()}/slots`) }; } catch (e) { toast(e.message); } render(); },
  hold: v => act(async () => { await api(`/apps/${cur()}/slot`, { id: v }); U.slots = null; }, 'Appointment held.'),
  letter: async v => { await follow(`letter-${v}`, api(`/apps/${v}/letter`, {})); render(); },
  copy: async () => { try { await navigator.clipboard.writeText($('#letter').value); toast('Letter copied.'); } catch { $('#letter').select(); toast('Press Ctrl+C to copy.'); } },
  'use-letter': () => act(() => api(`/apps/${cur()}/docs/cover/tick`, { on: true }), 'Covering letter added to your checklist.'),
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b?.dataset.a === 'skip') { e.preventDefault(); $('#main').focus(); return; } if (b && !b.disabled) A[b.dataset.a](b.dataset.v, b.dataset.w); });
document.addEventListener('toggle', e => { const d = e.target.dataset?.d; if (d) (U.open ||= {})[d] = e.target.open; }, true);
document.addEventListener('input', e => {
  const { p, l, letter } = e.target.dataset;
  if (p) { put(p, e.target.type === 'checkbox' ? e.target.checked : e.target.value); }
  if (letter) U.trace[`letter-${letter}`].result.text = e.target.value;
  if (e.target.id === 'track') { U.track = e.target.value; U.tracked = false; }
  if (l && e.target.tagName === 'INPUT' && e.target.type !== 'date') { const [a, k] = l.split('.'); U[a][k] = e.target.value; render(); }
});
document.addEventListener('change', async e => {
  const t = e.target, { c, v, l, re, p } = t.dataset;
  if (l && (t.tagName === 'SELECT' || t.type === 'date')) { const [a, k] = l.split('.'); U[a][k] = t.value; render(); }
  if (re) {
    if (p === 'type') { if (t.value === 'Personal' && U.form.visa_type === 'Business') U.form.visa_type = 'Tourist'; if (t.value === 'Official') { if (U.form.visa_type === 'Tourist') U.form.visa_type = 'Business'; U.form.travellers = [U.form.travellers[0]]; } }
    if (p === 'for_user') { if (t.value && M.me.role === 'coordinator') U.form.type = 'Official'; if (t.value || M.me.role !== 'admin') try { await fillProfile(); } catch (x) { toast(x.message); } }
    render();
  }
  if (c === 'count') { const T = U.form.travellers, n = +t.value, have = T.filter(x => x.kind === v); U.form.travellers = ['Adult', 'Child', 'Infant'].flatMap(k => k !== v ? T.filter(x => x.kind === k) : [...have.slice(0, n), ...Array.from({ length: Math.max(0, n - have.length) }, () => blank(k))]); render(); }
  if (c === 'role') { Object.assign(U, { chat: [], form: null, trace: {}, thanks: null, reject: null, slots: null }); A.enter(t.value); }
  if (c === 'tick') act(() => api(`/apps/${cur()}/docs/${v}/tick`, { on: t.checked }), '', true);
  if (c === 'sort') { const [by, up] = t.value.split('.').map(Number); U.sort[v] = { by, up: Boolean(up) }; render(); }
  if (c === 'set') act(() => api('/settings', { ...S.settings, [v]: t.value }), 'Setting saved.', true);
});
document.addEventListener('submit', async e => {
  const f = e.target.dataset.f; if (!f) return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (f === 'chat') { e.target.reset(); say(d.q); }
  if (f === 'apply') nextStep().catch(x => { U.step = Math.max(0, U.step - 1); toast(x.message); render(); });
  if (f === 'track') { U.tracked = true; render(); }
  if (f === 'reject') { const v = e.target.dataset.v; act(async () => { await api(`/apps/${v}/decide`, { ok: false, note: d.note }); U.reject = null; }, 'Trip rejected. The traveller has been told why.'); }
  if (f === 'report') { const r = await follow('report', api('/report', { question: d.q })); if (r.state === 'done') U.mis = Object.fromEntries(Object.entries(r.result.filters).filter(x => x[1])); render(); }
  if (f === 'code') try { const r = await api('/auth/code', d); U.gate = { email: d.email, code: r.demo_code }; render(); $('#g-code').focus(); } catch (x) { toast(x.message); }
  if (f === 'verify') act(async () => { await api('/auth/verify', { email: U.gate.email, code: d.code }); U.gate = null; await boot(); location.hash = 'home'; });
});
addEventListener('hashchange', () => { if (U.thanks && route() !== `case-${U.thanks}`) U.thanks = null; U.enter = true; render(); window.scrollTo(0, 0); });
async function boot() {
  M = await api('/meta');
  M.sample_from = plusDays(new Date().toISOString().slice(0, 10), 40);
  S = M.me ? await api('/state') : null;
}
boot().then(() => { render(); if (!M.me && !toured.get()) tour(true); }, e => { $('#root').innerHTML = `<p class="boot">${esc(e.message)}<br><br><button class="b" id="retry">Try again</button></p>`; $('#retry').onclick = () => location.reload(); });
