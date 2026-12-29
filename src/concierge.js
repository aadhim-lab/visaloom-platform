// The trip copilot's hands. It works out what a trip still needs, fills in everything we already know,
// and builds the same application the form would. The person sees one summary and agrees once.
import { bad, createApp, deny, listApps, nowOf, profile } from './service.js';
import * as R from './rules.js';

const text = (x, n) => String(x ?? '').trim().slice(0, n);
const pick = (v, l) => (l.includes(v) ? v : '');
const GENDER = ['Female', 'Male', 'Other'], MARITAL = ['Single', 'Married', 'Divorced', 'Widowed'];

/** Keeps only fields we know, so whatever a browser or a model sends stays harmless. */
export function tidy(x) {
  const t = x && typeof x === 'object' ? x : {};
  return {
    country: Object.hasOwn(R.COUNTRIES, t.country) ? t.country : '', from_date: R.isDate(t.from_date) ? t.from_date : '', to_date: R.isDate(t.to_date) ? t.to_date : '',
    type: pick(t.type, ['Official', 'Personal']) || 'Official', visa_type: pick(t.visa_type, R.VISA_TYPES), entry: pick(t.entry, R.ENTRY_TYPES) || 'Single',
    purpose: text(t.purpose, 300), history: pick(t.history, R.HISTORY.map(h => h[0])), state: pick(t.state, R.STATES), for_user: Number(t.for_user) || 0, client: text(t.client, 80),
    mobile: text(t.mobile, 20), gender: pick(t.gender, GENDER), marital: pick(t.marital, MARITAL), address: text(t.address, 300), ask: text(t.ask, 20), notes: Array.isArray(t.notes) ? t.notes.slice(0, 5).map(n => text(n, 200)) : [],
  };
}

/** What is known, what is still missing, and the application so far. */
export async function gather(me, ws, trip) {
  const t = tidy(trip), agent = me.role === 'agent', staff = ['coordinator', 'admin'].includes(me.role), today = R.iso(nowOf(ws));
  if (agent) t.type = 'Personal';
  if (t.for_user && !staff) t.for_user = 0;
  if (t.for_user && t.for_user !== me.id && me.role === 'coordinator') t.type = 'Official';
  t.visa_type ||= t.type === 'Personal' ? 'Tourist' : 'Business';
  if (t.from_date && t.from_date <= today) { t.from_date = ''; t.to_date = ''; }
  if (t.to_date && t.to_date < t.from_date) t.to_date = '';
  const apps = await listApps(me, ws), owner = t.for_user || me.id;
  const need = (ask, question, options) => ({ trip: { ...t, ask }, ask: { key: ask, question, options } });
  if (me.role === 'admin' && !t.for_user) return need('person', 'Who is travelling?');
  let last, p, clients = [];
  if (agent) {
    clients = [...new Map(apps.filter(a => a.handles && a.travellers[0]?.passport && a.travellers.length === 1).map(a => [a.travellers[0].name, a])).entries()];
    last = clients.find(c => c[0] === t.client)?.[1];
    if (!last) return clients.length ? need('client', 'Which client is travelling?', clients.slice(0, 6).map(c => [c[0], c[0]])) : { ...need('form', 'I do not know this client yet, so I need the passport details once. Open the form, and I will remember them next time.') };
    p = { name: last.travellers[0].name, ...last.travellers[0], mobile: last.contact.mobile, email: last.contact.email };
  } else {
    const own = apps.filter(a => a.owner_id === owner && a.handles && a.travellers[0]?.dob);
    last = own.find(a => a.type === t.type) || own[0];
    p = await profile(me, ws, owner);
  }
  if (!t.country) return need('country', 'Where are you going?');
  const land = R.COUNTRIES[t.country].name;
  if (!t.from_date || !t.to_date) return need('dates', `When do you leave for ${land}, and when do you return?`);
  if (!t.purpose) { if (t.type === 'Personal') t.purpose = 'Holiday'; else return need('purpose', 'What is the reason for the trip?', ['Client meeting', 'Supplier audit', 'Conference', 'Training', 'Site visit'].map(x => [x, x])); }
  if (R.asksHistory(t.country) && !t.history) return need('history', `One question for ${land}, because it shortens your document list. Which of these is true?`, R.HISTORY);
  t.state ||= last?.state || apps.find(a => a.owner_id === owner && !agent)?.state || '';
  if (!t.state) return need('state', `Which state ${agent || owner !== me.id ? `does ${p.name} live in` : 'do you live in'}?`, R.STATES.map(s => [s, s]));
  const id = ['passport', 'issue', 'expiry', 'pan', 'dob'];
  if (id.some(k => !p[k])) return need('form', `I need the passport and PAN details of ${owner === me.id ? 'the traveller' : p.name} once. Open the form with everything else filled in, and I remember them next time.`);
  if (p.expiry <= t.to_date) return need('passport', `The passport expires on ${p.expiry}, before the trip ends. It must be renewed before we can apply. Ask for the renewal first, or choose earlier dates.`);
  t.mobile ||= p.mobile || last?.contact?.mobile || '';
  if (!/^\+?[\d ]{10,16}$/.test(t.mobile)) return need('mobile', 'Which mobile number should get the updates?');
  const one = { kind: 'Adult', user: agent || t.type === 'Personal' ? undefined : owner, work: last?.travellers[0]?.work || 'Employed', name: p.name, ...Object.fromEntries(id.map(k => [k, p[k]])) };
  if (t.type === 'Personal') {
    const x = last?.type === 'Personal' ? last.travellers[0] : {};
    t.gender ||= pick(x.gender, GENDER); t.marital ||= pick(x.marital, MARITAL); t.address ||= last?.type === 'Personal' ? last.contact.address || '' : '';
    if (!t.gender) return need('gender', 'Which gender is printed on the passport?', GENDER.map(g => [g, g]));
    if (!t.marital) return need('marital', 'And the marital status? The consulate form asks for it.', MARITAL.map(g => [g, g]));
    if (t.address.length < 8) return need('address', 'Which postal address should we use?');
    Object.assign(one, { gender: t.gender, marital: t.marital });
  }
  t.ask = '';
  const body = { type: t.type, country: t.country, visa_type: t.visa_type, entry: t.entry, state: t.state, from_date: t.from_date, to_date: t.to_date, purpose: t.purpose, for_user: owner === me.id ? '' : owner, answers: { history: t.history }, addons: {}, travellers: [one], contact: { mobile: t.mobile, email: p.email || last?.contact?.email || '', address: t.address }, ...(t.type === 'Personal' ? { pay_mode: 'Online' } : {}), consent: false };
  const { errors } = R.validateApplication({ ...body, consent: true }, today);
  if (errors) return need('form', `${Object.values(errors)[0]} Open the form to correct it. Everything else is filled in.`);
  const app = { type: t.type, country: t.country, from_date: t.from_date, to_date: t.to_date, travellers: [one], traveller_count: 1, answers: body.answers, addons: {} };
  const docs = R.documentsFor(app).filter(d => d.required), fees = R.fees(app), latest = R.latestFiling(app), clash = apps.find(a => a.owner_id === owner && !agent && !a.cancelled_at && a.approval !== 'Rejected' && a.from_date <= t.to_date && a.to_date >= t.from_date);
  const warn = [];
  if (p.expiry < R.addMonths(t.to_date, 6)) warn.push(`The passport expires on ${p.expiry}, less than 6 months after the return. Many consulates ask for more, so renew it first if you can.`);
  if (R.daysBetween(today, latest) < 7) warn.push(R.daysBetween(today, latest) < 0 ? 'These dates are too soon for normal processing.' : 'The time to file is tight, so add the papers this week.');
  if (clash) warn.push(`${clash.code} to ${clash.country_name} is on the same dates.`);
  const asks = t.type === 'Official' && !agent && owner !== me.id ? me.role !== 'coordinator' : t.type === 'Official' && me.role === 'employee';
  return { trip: t, body, ready: {
    traveller: p.name, country: t.country, country_name: land, from_date: t.from_date, to_date: t.to_date, type: t.type, visa_type: t.visa_type, entry: t.entry, purpose: t.purpose, state: t.state, passport_end: p.passport.slice(-4), mobile_end: t.mobile.slice(-4),
    total: fees.total, latest, papers: docs.filter(d => d.by !== 'us').length, ours: docs.filter(d => d.by === 'us').length, approver: asks ? p.manager || 'the travel coordinator' : null, pays: t.type === 'Personal', warn,
  } };
}
/** For the screen: the same answer without passport numbers. */
export async function plan(me, ws, trip) { const { trip: t, ask, ready } = await gather(me, ws, trip); return { trip: t, ask, ready }; }

/** Sends the application. Only a person's own click on "Agree and submit" gets here with consent. */
export async function submit(me, ws, trip, consent) {
  if (!consent) deny('Your agreement is needed before we can process passport data.');
  const g = await gather(me, ws, trip);
  if (!g.ready) bad(g.ask.question);
  return (await createApp(me, ws, { ...g.body, consent: true })).code;
}
