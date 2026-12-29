// One test of the whole journey, from a sentence to the passport back in hand, on two devices at once.
// It drives real browsers through WebDriver and needs no packages.
//   URL=http://localhost:3000 node e2e/flow.mjs chrome firefox webkit
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const URL_ = process.env.URL || 'http://localhost:3000', SHOTS = process.env.SHOTS, e = process.env;
const sleep = ms => new Promise(r => setTimeout(r, ms)), EL = 'element-6066-11e4-a52e-4f735466cecf';
const PHONE = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36';
const BROWSERS = {
  chrome: { bin: e.CHROMEDRIVER || 'chromedriver', port: p => `--port=${p}`, caps: phone => ({ browserName: 'chrome', 'goog:chromeOptions': { ...(e.CHROME && { binary: e.CHROME }), args: ['--headless=new', '--no-sandbox', '--window-size=1360,860'], ...(phone && { mobileEmulation: { deviceMetrics: { width: 390, height: 844, pixelRatio: 3, touch: true }, userAgent: PHONE } }) } }) },
  firefox: { bin: e.GECKODRIVER || 'geckodriver', port: p => `--port=${p}`, caps: () => ({ browserName: 'firefox', 'moz:firefoxOptions': { ...(e.FIREFOX && { binary: e.FIREFOX }), args: ['-headless'] } }) },
  webkit: { bin: e.WEBKITDRIVER || 'WebKitWebDriver', port: p => `--port=${p}`, caps: () => ({ browserName: 'MiniBrowser', 'webkitgtk:browserOptions': { binary: e.MINIBROWSER || '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation'] } }) },
};
let port = Number(e.DRIVER_PORT || 4600);

async function device(kind, phone) {
  const b = BROWSERS[kind], base = `http://127.0.0.1:${++port}`, proc = spawn(b.bin, [b.port(port)], { stdio: 'ignore' });
  let gone; proc.on('error', x => { gone = x; });
  const call = async (method, path, body) => {
    const r = await fetch(base + path, { method, ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }), { value } = await r.json();
    if (!r.ok) throw Object.assign(new Error(value.message || value.error), { code: value.error });
    return value;
  };
  for (let i = 0; ; i++) { if (gone) throw gone; try { await call('GET', '/status'); break; } catch (x) { if (i > 50) throw x; await sleep(100); } }
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: b.caps(phone) } }), id = `/session/${s.sessionId}`;
  if (!phone || kind !== 'chrome') await call('POST', `${id}/window/rect`, phone ? { width: 390, height: 844 } : { width: 1360, height: 900 });
  const js = (script, ...args) => call('POST', `${id}/execute/sync`, { script, args });
  /** Waits for something to be true on the page. */
  const until = async (what, script, args = [], ms = 15000) => { const end = Date.now() + ms; for (;;) { const v = await js(script, ...args).catch(() => null); if (v) return v; if (Date.now() > end) throw new Error(`${phone ? 'phone' : 'desktop'}: waited for ${what}`); await sleep(120); } };
  const FIND = 'const l=[...document.querySelectorAll(arguments[0])].filter(x=>x.getClientRects().length&&!x.disabled&&(!arguments[1]||x.textContent.includes(arguments[1])));const n=l.at(-1);if(n)n.scrollIntoView({block:"center",behavior:"instant"});return n';
  const d = {
    name: `${s.capabilities.browserName} ${s.capabilities.browserVersion}`, js, until,
    see: (text, ms) => until(`"${text}"`, 'return document.body.innerText.includes(arguments[0])', [text], ms),
    async click(css, text) {
      for (let i = 0; ; i++) {
        try { const n = await until(`${css} ${text || ''}`, FIND, [css, text]); await sleep(60); await call('POST', `${id}/element/${n[EL]}/click`, {}); return; } catch (x) { if (i > 5 || /waited for/.test(x.message)) throw x; await sleep(250); }
      }
    },
    async type(css, text) { const n = await until(css, FIND, [css]); await call('POST', `${id}/element/${n[EL]}/value`, { text }); },
    set: (css, v) => js('const n=document.querySelector(arguments[0]);n.value=arguments[1];n.dispatchEvent(new Event("input",{bubbles:true}));n.dispatchEvent(new Event("change",{bubbles:true}))', css, v),
    async open(hash = '') { await call('POST', `${id}/url`, { url: `${URL_}/?${Date.now()}${hash}` }); await until('the page', 'return !!document.querySelector(".gate,#main")'); await js('window.__bad=window.__bad||[];addEventListener("error",e=>__bad.push(e.message));addEventListener("unhandledrejection",e=>__bad.push(String(e.reason)))'); },
    /** Nothing sticks out sideways, no heading is cut and no script failed. */
    async tidy(where) {
      const r = await js('return {w:document.documentElement.scrollWidth-innerWidth,bad:window.__bad||[],h:!!document.querySelector("h1"),i:innerWidth}');
      assert.ok(r.w <= 1, `${where}: the page is ${r.w}px too wide at ${r.i}px`); assert.deepEqual(r.bad, [], where); assert.ok(r.h, `${where}: no heading`); return r.i;
    },
    async shot(name) { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); writeFileSync(`${SHOTS}/${kind}-${phone ? 'phone' : 'desktop'}-${name}.png`, Buffer.from(await call('GET', `${id}/screenshot`), 'base64')); },
    async close() { await call('DELETE', id).catch(() => {}); proc.kill(); },
  };
  await d.open(); await js('localStorage.setItem("vv-tour","seen")'); await d.open('#home');
  return d;
}
const inDays = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

async function journey(kind) {
  const desk = await device(kind, false), phone = await device(kind, true).catch(async x => { await desk.close(); throw x; });
  const ok = t => console.log(`  ok  ${t}`);
  console.log(`\n${desk.name}`);
  try {
    await desk.see('Please use made-up details only'); await desk.tidy('start'); await phone.tidy('start on the phone');
    await desk.click('[data-a=enter][data-v=employee]'); await desk.until('the copilot', 'return !!document.querySelector("#chat")');
    await phone.click('[data-a=enter][data-v=manager]'); await phone.until('the copilot', 'return !!document.querySelector("#chat")');
    await desk.until('two devices', 'return /[2-9]\\d* devices/.test(document.querySelector("#online")?.textContent)'); ok('two devices are in the same demo and know it');

    await desk.type('#chat', 'I need to visit a supplier in Germany for a supplier audit\uE007');
    await desk.until('the date question', 'return !!document.querySelector("#cd-from")');
    await desk.set('#cd-from', inDays(75)); await desk.set('#cd-to', inDays(79)); await desk.click('form[data-f=chat-dates] .b');
    await desk.until('the finished application', 'return !!document.querySelector(".ready")'); await desk.shot('ready');
    assert.ok(await desk.js('return document.querySelector(".ready").innerText.includes("Supplier audit")')); ok('one sentence and two dates make a complete application');
    await desk.click('[data-a=auto]');
    const code = await desk.until('the application number', 'return [...document.querySelectorAll(".log .msg")].map(m=>m.textContent.match(/number is (VV-\\d+)/)?.[1]).filter(Boolean).at(-1)'); ok(`one agreement sends it, ${code}`);

    await phone.until('the new trip', 'return document.querySelector("#main").innerText.includes(arguments[0])', [code], 9000); ok('the manager\'s phone shows it without a reload'); await phone.shot('live');
    await phone.type('#chat', `${code}\uE007`); await phone.click(`.log [data-a=approve][data-v="${code}"]`); await phone.see('Approved.'); ok('the manager approves on the phone');
    await desk.see('Shall I do the papers next', 9000); ok('the traveller hears about it at once');
    await desk.click('.log [data-a=finish]'); await desk.see('is with the visa team', 30000); ok('the copilot adds the papers and submits the checklist'); await desk.shot('done');

    await phone.js('const s=document.querySelector("#role");s.value="admin";s.dispatchEvent(new Event("change",{bubbles:true}))'); await phone.see('Case queue');
    await phone.open(`#case-${code}`);
    for (let n = 1; n; ) { n = await phone.js('return document.querySelectorAll("[data-a=verify][data-w=\'1\']").length'); if (n) { await phone.click("[data-a=verify][data-w='1']"); await phone.until('the check', 'return document.querySelectorAll("[data-a=verify][data-w=\'1\']").length<arguments[0]', [n]); } }
    ok('a person checks every paper');
    await phone.click('[data-a=slots]'); await phone.click('[data-a=hold]'); await phone.until('the appointment', 'return !document.querySelector("[data-a=hold]")');
    const at = s => phone.until(s, 'return [...document.querySelectorAll(".hero .tag")].some(t=>t.textContent.trim()===arguments[0])', [s]);
    for (const s of ['Documents in order', 'Ready for submission', 'Submitted to consulate', 'Collected from consulate', 'Visa approved']) { await phone.click(`[data-a=status][data-v="${s}"]`); if (/consulate|Visa/.test(s)) await phone.click('dialog [data-y]'); await at(s); }
    ok('the visa team takes it to the consulate and back'); await phone.shot('approved');
    for (const s of ['Send the passport back', 'Mark out for delivery', 'Mark delivered']) { await phone.click('[data-a=courier]', s); await phone.until(`after "${s}"`, 'return ![...document.querySelectorAll("[data-a=courier]")].some(b=>b.textContent.trim()===arguments[0])', [s]); }
    await desk.open(`#case-${code}`); await desk.see('Passport delivered'); ok('the passport is back, and the traveller sees it'); await desk.shot('delivered');

    await desk.open('#inbox'); for (const t of [`${code}: application received`, `${code}: trip approved`, `${code}: we have received your documents`]) await desk.see(t); ok('every message is in the inbox');
    await desk.open('#apply'); await desk.click('label', 'Japan'); await desk.until('the offer to help', 'return document.querySelector("#guide").classList.contains("on")&&/checked this page/.test(document.querySelector("#guide").innerText)', [], 55000); ok('after 40 quiet seconds it checks the page and offers help'); await desk.shot('stuck');
    await desk.click('#guide [data-a=guide-off]');

    const widths = new Set();
    for (const [who, pages] of Object.entries({ employee: ['home', 'apply', 'history', 'track', 'decided', 'inbox', 'privacy', `case-${code}`, `checklist-${code}`], manager: ['home', 'approvals', 'history'], coordinator: ['home', 'people', 'reports', 'approvals'], admin: ['home', 'agents', 'people', 'reports', 'inbox', 'privacy', `case-${code}`, `invoice-${code}`], agent: ['home', 'apply', 'keys', 'history'] })) for (const d of [desk, phone]) {
      await d.js('location.hash="home";const s=document.querySelector("#role");s.value=arguments[0];s.dispatchEvent(new Event("change",{bubbles:true}))', who); await sleep(900);
      for (const p of pages) { await d.js('location.hash=arguments[0]', p); await sleep(350); widths.add(await d.tidy(`${who}, ${p}`)); await d.shot(`${who}-${p.replace(code, 'x')}`); }
    }
    ok(`every page of every role fits, at ${[...widths].join(' and ')} pixels`);
  } catch (x) { await desk.shot('failed'); await phone.shot('failed'); throw x; } finally { await desk.close(); await phone.close(); }
}
const list = process.argv.slice(2); let bad = 0;
for (const k of list.length ? list : ['chrome']) try { await journey(k); } catch (x) { bad++; console.error(`  FAILED in ${k}: ${x.message}`); }
process.exit(bad ? 1 : 0);
