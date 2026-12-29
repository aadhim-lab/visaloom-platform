// Pure business rules: no database, no network. Everything here is unit tested.
import { CHECKED, COUNTRIES, notices } from './countries.js';

export { CHECKED, COUNTRIES, notices };
export const DAY = 864e5;

export const VISA_TYPES = ['Business', 'Tourist', 'Conference', 'Transit'];
export const ENTRY_TYPES = ['Single', 'Double', 'Multiple'];
export const STATES = ['Andaman and Nicobar Islands', 'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chandigarh', 'Chhattisgarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jammu and Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Ladakh', 'Lakshadweep', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Other'];
export const VISA_STATUSES = ['Pending', 'Data mismatch', 'Documents in order', 'Ready for submission', 'Submitted to consulate', 'Collected from consulate', 'Visa approved', 'Visa rejected', 'Passport delivered'];
const NEXT = {
  Pending: ['Documents in order'],
  'Data mismatch': ['Documents in order'],
  'Documents in order': ['Ready for submission'],
  'Ready for submission': ['Submitted to consulate'],
  'Submitted to consulate': ['Collected from consulate'],
  'Collected from consulate': ['Visa approved', 'Visa rejected'],
  'Visa approved': ['Passport delivered'],
  'Visa rejected': ['Passport delivered'],
  'Passport delivered': [],
};
export const nextStatuses = s => NEXT[s] || [];
/** From this point on only a person may change the status. */
export const AGENT_STATUSES = ['Documents in order', 'Ready for submission'];

/** Who has the work: you, your company, the host, or us. `all` means one copy serves the whole trip. `keep` is how many days a file can be used again. */
const DOCS = {
  passport: { name: 'Passport', by: 'you', reads: true, keep: 3650 },
  photo: { name: 'Photograph', by: 'you', keep: 180 },
  form: { name: 'Visa application form', by: 'us' },
  cover: { name: 'Covering letter', by: 'us', all: true },
  company: { name: 'Letter from your company', by: 'company', reads: true },
  work: { name: 'Leave letter from your employer', by: 'company' },
  invite: { name: 'Invitation letter from the host', by: 'host', all: true },
  ticket: { name: 'Return flight reservation', by: 'you', reads: true, all: true },
  hotel: { name: 'Hotel confirmation', by: 'you', reads: true, all: true },
  insurance: { name: 'Travel insurance', by: 'you', reads: true },
  payslips: { name: 'Salary slips, last 3 months', by: 'you', keep: 30 },
  bank: { name: 'Bank statement', by: 'you', reads: true, keep: 30 },
  itr: { name: 'Form 16 or tax return', by: 'you', keep: 270 },
  gst: { name: 'Business registration with GST number', by: 'you', keep: 365 },
  pension: { name: 'Pension statements, last 3 months', by: 'you', keep: 30 },
  student: { name: 'Letter from your school or university', by: 'you', keep: 90 },
  birth: { name: 'Birth certificate', by: 'you', keep: 3650 },
  consent: { name: 'Consent letter from both parents', by: 'you' },
  marriage: { name: 'Marriage certificate', by: 'you', all: true, keep: 3650 },
  noc: { name: 'No objection letter from family', by: 'you' },
  yellow: { name: 'Yellow fever certificate', by: 'you', keep: 3650 },
  address: { name: 'Proof of address', by: 'you', keep: 90 },
  oldpp: { name: 'Old passports', by: 'you' },
  pan: { name: 'PAN card copy', by: 'you', keep: 3650 },
  deposits: { name: 'Fixed deposit or investment copies', by: 'you', keep: 90 },
  aadhaar: { name: 'Aadhaar copy with the first 8 digits hidden', by: 'you', keep: 3650 },
};
/** What a good copy looks like, printed under each document on the checklist. */
const NOTES = {
  form: 'We fill this in from your application. You check it and sign it as in the passport.',
  cover: 'We write this from your application. You check it and sign it.',
  company: 'On letterhead, signed and stamped, with the passport number, travel dates and who pays. We can draft the text.',
  work: 'On letterhead, with the job title, salary and approved leave dates.',
  invite: 'On the host company letterhead, with names, passport numbers, dates, reason and who pays.',
  ticket: 'A reservation is enough. Do not buy the ticket before the visa is granted.',
  hotel: 'Every night of the trip covered.',
  payslips: 'The last 3 months, as issued by payroll.',
  gst: 'The registration certificate of your business.',
  pension: 'Or other proof of regular income.',
  student: 'It confirms enrolment and approves the absence.',
  birth: 'A copy showing both parents.',
  consent: 'Signed by both parents, or by the one who is not travelling, usually before a notary.',
  marriage: 'Only if your spouse is not named in the passport. A notarised affidavit also works.',
  noc: 'The older UAE guide asked this of women and students over 18 who travel alone. Send it only if the visa team says the sponsor still wants it.',
  yellow: 'Only if you travel from, or through, a country with yellow fever.',
  address: 'Electricity bill, rent agreement or bank letter from the last 3 months.',
  oldpp: 'Above all those with visas in them.',
  pan: 'One copy, signed across.',
  deposits: 'Helps to show funds when the bank balance is low.',
  aadhaar: 'Only the last 4 digits may be visible.',
};
const noteFor = (key, c, app) => {
  if (key === 'passport') return `One scan of the photo page. The passport must stay valid for ${c.valid || 6} month${c.valid === 1 ? '' : 's'} after you return and have two blank pages. We make the photocopies.`;
  if (key === 'photo') { const [w, h] = c.photo || [35, 45]; return `${w} by ${h} mm, white background, no older than ${c.fresh || 6} month${c.fresh === 1 ? '' : 's'}${app.country === 'AE' ? ', matt finish, face filling 60 to 80 percent, not used for an earlier visa' : ''}.`; }
  if (key === 'bank') return `Your own account, last ${c.bank || 6} months, stamped by the bank.`;
  if (key === 'itr') return `The last ${c.itr > 1 ? `${c.itr} years` : 'year'}, with the acknowledgement page.`;
  if (key === 'insurance') return `Cover for the whole stay${c.cover ? `, at least EUR ${c.cover.toLocaleString('en-IN')}` : ''}. ${app.addons?.insurance ? 'You ordered this from us, so we add it.' : 'Travellers over 60 may need a medical certificate from the insurer.'}`;
  return NOTES[key];
};
export const MINOR_NOTE = 'For travellers under 18, add the birth certificate and a consent letter from both parents.';
export const WORK = ['Employed', 'Self-employed', 'Retired', 'Student', 'Not working'];
export const HISTORY = [['visa', 'I hold a valid visa for the US, UK, Schengen or a similar country'], ['travel', 'I travelled abroad in the last 5 years'], ['none', 'Neither']];
/** The travel history question is asked only where the answer changes the list. */
export const asksHistory = k => ['AE', 'AL'].includes(k);
/** Documents the checker can read and compare, with the fields it looks for. */
export const FIELDS = {
  passport: ['name', 'passport_number', 'expiry_date'],
  company: ['name', 'passport_number', 'travel_from', 'travel_to'],
  bank: ['name', 'months_covered'],
  ticket: ['name', 'departure_date', 'return_date'],
  hotel: ['name', 'check_in', 'check_out'],
  insurance: ['name', 'cover_from', 'cover_to', 'cover_amount_eur'],
};
/** "bank.1" is the bank statement of the second traveller. */
export const docParts = key => { const [base, n] = String(key).split('.'); return { base, n: Number(n) || 0 }; };
/** The shortest list that this trip and these travellers need. Everything else is offered only if someone asks for it. */
export function documentsFor(app) {
  const c = COUNTRIES[app.country], pers = app.type === 'Personal', people = app.travellers?.length ? app.travellers : Array.from({ length: app.traveller_count || 1 }, () => ({ kind: 'Adult' })), out = [], spare = [];
  const put = (list, base, n) => {
    const d = DOCS[base], key = n && !d.all ? `${base}.${n}` : base;
    if ([...out, ...spare].some(x => x.key === key)) return;
    const by = base === 'insurance' && app.addons?.insurance ? 'us' : d.by;
    list.push({ key, base, name: d.name, note: noteFor(base, c, app), by, traveller: d.all ? null : n, person: d.all ? null : people[n].name || null, required: list === out, readable: Boolean(d.reads) });
  };
  people.forEach((t, n) => {
    const adult = t.kind === 'Adult' || !t.kind, age = t.dob && app.from_date ? ageOn(t.dob, app.from_date) : 30, work = t.work || 'Employed';
    put(out, 'passport', n);
    let need = (pers ? c.p : c.o).split(' ');
    if (app.country === 'AE') {
      if (app.answers?.history === 'none') need.push('itr', 'payslips'); else if (!pers) need.push('invite');
      if (age > 60) need.push('insurance');
    }
    if (!adult) need = [...need.filter(k => ['photo', 'form', 'insurance'].includes(k) || DOCS[k].all), 'birth', 'consent'];
    const earns = work === 'Employed';
    need = need.flatMap(k => (k === 'work' ? { Employed: ['work', ...(c.schengen ? ['payslips'] : [])], 'Self-employed': ['gst'], Retired: ['pension'], Student: ['student'] }[work] || [] : k === 'payslips' && !earns ? [] : k === 'itr' && ['Student', 'Not working'].includes(work) ? [] : [k]));
    for (const k of need) put(out, k, n);
  });
  people.forEach((t, n) => {
    if (t.kind && t.kind !== 'Adult') return;
    if (app.country === 'AE') { put(spare, 'noc', n); }
    if (['DJ', 'ZA'].includes(app.country)) put(spare, 'yellow', n);
    if (pers && (people.length > 1 || t.marital === 'Married')) put(spare, 'marriage', n);
    for (const k of ['bank', 'itr', 'address', 'oldpp', 'pan', 'deposits', 'aadhaar']) put(spare, k, n);
  });
  return [...out, ...spare];
}
/** How long a file stays good enough to use again, in days. Zero means it is always made for one trip. */
export const keepFor = (base, country) => (base === 'photo' ? (COUNTRIES[country].fresh || 6) * 30 : DOCS[base]?.keep || 0);

export const REFUSALS = {
  purpose: ['The purpose of the trip was not clear', 'Send an invitation that names the meetings, dates and who pays, and make sure your covering letter says the same.', ['invite', 'cover', 'company']],
  ties: ['The consulate doubted the return to India', 'Show what brings you back: your job, approved leave, family and property. Earlier visas you used and left on time also help.', ['company', 'work', 'payslips', 'oldpp']],
  funds: ['Not enough proof of funds', 'Send full bank statements stamped by the bank. If the company or host pays, the letter must say so.', ['bank', 'itr', 'deposits', 'company']],
  documents: ['A document was missing or could not be verified', 'Replace the document named in the refusal letter with an original or a certified copy.', ['bank', 'hotel', 'ticket']],
  insurance: ['Travel insurance was not accepted', 'Buy a policy that covers the whole stay and the full amount, from an insurer the consulate accepts.', ['insurance']],
  other: ['Another reason, or none was given', 'Read the refusal letter with the visa team before you do anything else.', []],
};

export const iso = ms => new Date(ms + 5.5 * 36e5).toISOString().slice(0, 10); // India time
export const isDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
export const addDays = (s, n) => new Date(Date.parse(s) + n * DAY).toISOString().slice(0, 10);
export const addMonths = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const words = s => String(s ?? '').toLowerCase().replace(/\b(mr|mrs|ms|dr|shri|smt)\b\.?/g, '').match(/[a-z]+/g)?.sort().join(' ') || '';

/** Messages end up in emails and logs, so they never carry a full passport number. */
const tail = p => norm(p).toUpperCase().slice(-4);

/** Compares what a document says with the application. Values are strings; blank means unreadable. */
export function compare(key, f, app, traveller) {
  const out = [], { base, n } = docParts(key), c = COUNTRIES[app.country], months = c.valid || 6, need = c.bank || 6;
  key = base; traveller ||= app.travellers[n];
  const add = (field, message) => out.push({ field, message });
  if (!FIELDS[key]) return out;
  for (const k of FIELDS[key]) if (!String(f[k] ?? '').trim()) add(k, `Could not read ${k.replaceAll('_', ' ')}. Upload a clearer copy.`);
  const has = k => String(f[k] ?? '').trim();
  const date = k => { if (!has(k)) return null; if (isDate(has(k))) return has(k); add(k, `${k.replaceAll('_', ' ')} is not a clear date.`); return null; };
  const group = DOCS[key].all ? app.travellers : [traveller];
  if (has('name') && !group.some(t => words(f.name) === words(t.name))) add('name', `Name reads "${f.name}" but the application says "${traveller.name}".`);
  if (has('passport_number') && norm(f.passport_number) !== norm(traveller.passport)) add('passport_number', tail(f.passport_number) === tail(traveller.passport) ? 'Passport number does not match the application.' : `Passport number ends ${tail(f.passport_number)} on this document but ${tail(traveller.passport)} in the application.`);
  if (key === 'passport') {
    const e = date('expiry_date');
    if (e && e < addMonths(app.to_date, months)) add('expiry_date', `Passport expires ${e}, less than ${months} months after the return date.`);
    else if (e && traveller.expiry && e !== traveller.expiry) add('expiry_date', `Passport expiry reads ${e} but the application says ${traveller.expiry}.`);
  }
  if (key === 'company') {
    const a = date('travel_from'), b = date('travel_to');
    if (a && a !== app.from_date) add('travel_from', `Letter gives ${a} as the start date, the application says ${app.from_date}.`);
    if (b && b !== app.to_date) add('travel_to', `Letter gives ${b} as the end date, the application says ${app.to_date}.`);
  }
  if (key === 'bank' && has('months_covered') && !(parseFloat(f.months_covered) >= need)) add('months_covered', `Statement covers ${f.months_covered} months. ${need} are needed.`);
  if (key === 'ticket') {
    const a = date('departure_date'), b = date('return_date');
    if (a && a !== app.from_date) add('departure_date', `Flight leaves ${a}, the application says ${app.from_date}.`);
    if (b && b !== app.to_date) add('return_date', `Return flight is ${b}, the application says ${app.to_date}.`);
  }
  if (key === 'hotel') {
    const a = date('check_in'), b = date('check_out');
    if (a && a > addDays(app.from_date, 1)) add('check_in', `Hotel starts ${a}, after arrival.`);
    if (b && b < addDays(app.to_date, -1)) add('check_out', `Hotel ends ${b}, before the trip does.`);
  }
  if (key === 'insurance') {
    const a = date('cover_from'), b = date('cover_to');
    if (a && a > app.from_date) add('cover_from', `Cover starts ${a}, after travel begins on ${app.from_date}.`);
    if (b && b < app.to_date) add('cover_to', `Cover ends ${b}, before the return date ${app.to_date}.`);
    const amount = parseFloat(String(f.cover_amount_eur ?? '').replace(/[^\d.]/g, ''));
    if (c.cover && amount && amount < c.cover) add('cover_amount_eur', `Cover is EUR ${amount.toLocaleString('en-IN')}. ${c.schengen ? 'Schengen visas need' : `${c.name} needs`} at least EUR ${c.cover.toLocaleString('en-IN')}.`);
  }
  return out;
}

/** Extras people can add to a trip. Sample prices for each traveller. A licensed partner must supply each one. */
export const ADDONS = {
  insurance: ['Travel insurance', 750, 'We arrange the policy and add it to your file, so there is one document less to find.'],
  esim: ['Travel eSIM, 5 GB', 900, 'Data from the moment you land.'],
  forex: ['Forex card, delivered', 250, 'Loaded in the currency of the country. You pay the balance you load separately.'],
};
export function fees(app) {
  const c = COUNTRIES[app.country];
  const per = { embassy: c.embassy, centre: c.centre, handling: 900, courier: 350 };
  const n = app.traveller_count || 1, extras = Object.entries(ADDONS).filter(([k]) => app.addons?.[k]).map(([key, [name, price]]) => ({ key, name, price }));
  const each = per.embassy + per.centre + per.handling + per.courier + extras.reduce((t, x) => t + x.price, 0);
  const gst = Math.round(per.handling * n * 0.18);
  return { per, extras, each, travellers: n, subtotal: each * n, gst, total: each * n + gst };
}
/** What comes back when a trip is cancelled. Money already passed to a consulate or an insurer cannot be returned. */
export function refundFor(app) {
  const f = fees(app), stage = VISA_STATUSES.indexOf(app.visa_status), spent = f.extras.reduce((t, x) => t + x.price, 0) * f.travellers;
  if (app.type === 'Personal' && !app.paid_at) return { amount: 0, why: 'Nothing has been paid yet.' };
  if (stage >= 4) return { amount: 0, why: 'The file is already with the consulate, so its fees and our work cannot be refunded.' };
  if (!app.checklist_at) return { amount: f.total, why: 'Nothing has been spent yet, so everything comes back.' };
  return { amount: f.total - f.gst - f.per.handling * f.travellers - spent, why: `Everything except our handling fee and its GST${spent ? ', and extras already ordered' : ''}.` };
}
export function inWords(n) {
  const a = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const t = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const two = x => (x < 20 ? a[x] : `${t[Math.floor(x / 10)]} ${a[x % 10]}`.trim());
  const parts = [];
  for (const [v, w] of [[1e7, 'crore'], [1e5, 'lakh'], [1e3, 'thousand'], [100, 'hundred']]) {
    if (n >= v) { parts.push(`${two(Math.floor(n / v))} ${w}`); n %= v; }
  }
  if (n) parts.push(two(n));
  const s = parts.join(' ') || 'zero';
  return `${s[0].toUpperCase()}${s.slice(1)} rupees only`;
}

/** Last day the file can go to the consulate and still come back before travel. */
export const latestFiling = app => addDays(app.from_date, -(COUNTRIES[app.country].days + 3));

/** Names the traveller only when there is more than one. */
export const label = (d, app) => (d.person && app.travellers?.length > 1 ? `${d.name} (${d.person})` : d.name);

/** File readiness: how complete the file is. It is not a prediction of the consulate's decision. */
export function readiness(app, docs, today) {
  const t = [...app.travellers].sort((a, b) => String(a.expiry).localeCompare(String(b.expiry)))[0], months = COUNTRIES[app.country].valid || 6;
  const need = docs.filter(d => d.required);
  const supplied = need.filter(d => d.supplied).length;
  const verified = need.filter(d => d.verified).length;
  const findings = docs.reduce((s, d) => s + d.findings.length, 0);
  const slack = daysBetween(today, latestFiling(app));
  const filed = VISA_STATUSES.indexOf(app.visa_status) >= 4;
  const checks = [
    { key: 'approval', label: 'Trip approved', weight: 15, got: app.approval === 'Approved' || app.approval === 'Not required' ? 1 : 0, note: app.approval },
    { key: 'passport', label: `Passport valid ${months} months after return`, weight: 15, got: app.travellers.every(x => x.expiry >= addMonths(app.to_date, months)) ? 1 : 0, note: `Expires ${t.expiry}` },
    { key: 'documents', label: 'Required documents supplied', weight: 25, got: supplied / need.length, note: `${supplied} of ${need.length}` },
    { key: 'findings', label: 'No open mismatches', weight: 20, got: findings ? 0 : 1, note: findings ? `${findings} to fix` : 'None found' },
    { key: 'verified', label: 'Checked by the visa team', weight: 15, got: verified / need.length, note: `${verified} of ${need.length}` },
    { key: 'time', label: 'Enough time to file', weight: 10, got: filed || slack >= 7 ? 1 : slack >= 0 ? 0.5 : 0, note: filed ? 'Already filed' : slack >= 0 ? `${slack} days in hand` : `${-slack} days late` },
  ];
  return { score: Math.round(checks.reduce((s, c) => s + c.weight * c.got, 0)), checks, slack, latest: latestFiling(app), findings, missing: need.filter(d => !d.supplied).map(d => label(d, app)) };
}

/** Why a status change is blocked, or null when it is allowed. */
export function statusBlock(app, docs, to) {
  if (app.cancelled_at) return 'This trip is cancelled.';
  if (!nextStatuses(app.visa_status).includes(to)) return `A case cannot move from "${app.visa_status}" to "${to}".`;
  if (!['Approved', 'Not required'].includes(app.approval)) return 'The trip is not approved yet.';
  if (to === 'Documents in order') {
    if (docs.some(d => d.findings.length)) return 'Fix the open mismatches first.';
    if (!app.checklist_at) return 'The applicant has not submitted the checklist.';
    if (docs.some(d => d.required && !d.verified)) return 'Every required document must be checked by the visa team first.';
  }
  if (to === 'Ready for submission') {
    if (!app.slot) return 'Hold an appointment first.';
    if (app.type === 'Personal' && !app.paid_at) return 'Payment is not confirmed.';
  }
  return null;
}

/** Simulated appointment calendar. A real deployment replaces this with the visa centre's own system. */
export function slots(app, today) {
  const seed = [...(app.country + app.code)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const out = [];
  for (let i = 2; out.length < 4 && i < 40; i++) {
    const d = addDays(today, i);
    if ([0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay()) || (seed + i * 7) % 3) continue;
    out.push({ id: `${d}T${['09:30', '11:00', '14:30'][(seed + i) % 3]}`, date: d, time: ['09:30', '11:00', '14:30'][(seed + i) % 3], in_time: d <= latestFiling(app) });
  }
  return out;
}

export function specimen(key, app, kind) {
  const { base, n } = docParts(key), t = app.travellers[n], c = COUNTRIES[app.country], need = c.bank || 6, bad = kind === 'error';
  const swap = p => p.slice(0, -2) + p.at(-1) + p.at(-2);
  const swapped = swap(t.passport) === t.passport ? t.passport.slice(0, -1) + ((+t.passport.at(-1) + 1) % 10) : swap(t.passport);
  return {
    passport: { name: t.name, passport_number: bad ? swapped : t.passport, expiry_date: t.expiry },
    company: { name: t.name, passport_number: t.passport, travel_from: app.from_date, travel_to: bad ? addDays(app.to_date, 2) : app.to_date },
    bank: { name: t.name, months_covered: String(bad ? need - 1 : need) },
    ticket: { name: t.name, departure_date: app.from_date, return_date: bad ? addDays(app.to_date, 1) : app.to_date },
    hotel: { name: t.name, check_in: app.from_date, check_out: bad ? addDays(app.to_date, -3) : app.to_date },
    insurance: { name: t.name, cover_from: app.from_date, cover_to: bad ? addDays(app.to_date, -2) : app.to_date, cover_amount_eur: bad ? '5000' : '50000' },
  }[base];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
/** "the twenty-first of June" becomes "the 21th of june", so dates in words read like dates in figures. */
const numerals = s => s.replace(/\b(twenty|thirty)[ -](first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\b/g, (_, t, o) => `${(t === 'twenty' ? 21 : 31) + ORDINALS.indexOf(o)}th`)
  .replace(/\bthirtieth\b/g, '30th').replace(new RegExp(`\\b(${ORDINALS.join('|')})\\b`, 'g'), o => `${ORDINALS.indexOf(o) + 1}th`);
/** Reads a trip out of plain English. Used when live AI is off. */
export function parseTrip(text, today) {
  const s = numerals(` ${text.toLowerCase().replace(/[,]/g, ' ')} `);
  let country = null;
  for (const [k, c] of Object.entries(COUNTRIES)) if ([c.name.toLowerCase(), ...c.aliases].some(a => new RegExp(`\\b${a}\\b`).test(s))) { country = k; break; }
  if (!country && /\bUS\b/.test(text)) country = 'US'; // lower-case "us" is a pronoun
  const dates = [...s.matchAll(/\b(\d{4}-\d\d-\d\d)\b/g)].map(m => m[1]).filter(isDate);
  if (dates.length < 2) {
    const mk = (d, m) => {
      let y = +today.slice(0, 4);
      const v = () => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (v() < today) y++;
      return isDate(v()) ? v() : null;
    };
    const mon = MONTHS.join('|');
    const long = s.match(/\b(\d{1,2}) (day|week)s?\b/), start = long && s.match(new RegExp(`\\b(?:from|starting|on|beginning)\\s+(?:the\\s+)?(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${mon})|(${mon})[a-z]*\\s+(\\d{1,2}))`));
    const r = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|to|until|till|–)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(${mon})`));
    const a = start && mk(+(start[1] || start[4]), MONTHS.indexOf(start[2] || start[3]));
    if (a) dates.splice(0, 9, a, addDays(a, long[1] * (long[2] === 'week' ? 7 : 1) - 1));
    else if (r) dates.splice(0, 9, mk(+r[1], MONTHS.indexOf(r[3])), mk(+r[2], MONTHS.indexOf(r[3])));
    else for (const m of s.matchAll(new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${mon})[a-z]*|(${mon})[a-z]*\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\b)`, 'g'))) dates.push(mk(+(m[1] || m[4]), MONTHS.indexOf(m[2] || m[3])));
  }
  // "3 February till the 9th": the end day takes its month from the start.
  if (dates.length === 1 && dates[0]) {
    const e = s.match(/\d.*?\b(?:to|till|until|through|thru|return(?:ing)?|back)\s+(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?!of\b|days?\b|weeks?\b|people\b|persons?\b|adults?\b)/) || s.match(/[a-z]\s+\d{1,2}(?:st|nd|rd|th)?\s*[-–]\s*(\d{1,2})\b/);
    const day = e && +e[1] <= 31 ? String(e[1]).padStart(2, '0') : '', same = `${dates[0].slice(0, 8)}${day}`;
    const next = `${addMonths(`${dates[0].slice(0, 7)}-01`, 1).slice(0, 8)}${day}`;
    if (day) dates.push(isDate(same) && same >= dates[0] ? same : isDate(next) ? next : null);
  }
  const [from, to] = dates.filter(Boolean);
  const personal = /\b(holidays?|vacation|family|personal|honeymoon|tourist|tourism|leisure|wife|husband|kids|children|son|daughter|parents)\b/.test(s);
  return { country, from_date: from || null, to_date: to && to >= from ? to : null, type: personal ? 'Personal' : 'Official', visa_type: personal ? 'Tourist' : /\bconference|summit|expo\b/.test(s) ? 'Conference' : 'Business', entry: /\bmultiple\b/.test(s) ? 'Multiple' : 'Single' };
}

/** What a message is about, when its words make that plain. Otherwise null, and the model decides. */
export function plainIntent(text) {
  const t = text.toLowerCase();
  if (/\bvl-?\d+|\b(status|track|where is|any (update|news)|my (cases?|applications?|visas?|files?|passport)|my trip\?|approved? my)\b/.test(t)) return 'status';
  if (/\b(documents?|papers?|checklist|needed|requirements?|required?|compulsory|mandatory|costs?|fees?|price|how (long|much|many|early|soon)|what do i need|kitn[aie]|kharcha|chahiye)\b/.test(t)) return 'rules';
  return null;
}

const STAGE = [
  ['Data mismatch', /mismatch|do(es)? ?n[o']?t match|wrong|errors?\b/], ['Passport delivered', /delivered|passports? (returned|given back|handed)|returned passports?/],
  ['Ready for submission', /ready|(waiting|prepared|about) to (be )?(submit|go|file)|can (now )?submit/], ['Collected from consulate', /collected/], ['Documents in order', /in order|papers are (fine|complete)/],
  ['Visa rejected', /visas?\b.*\b(refused|rejected|denied|turned down)|(refused|rejected|denied) (visas?|by the (consulate|embassy))|(consulate|embassy) (refused|rejected|denied)/],
  ['Visa approved', /visas?\b.*\b(approved|granted|issued|came through|received)|(approved|granted|issued) visas?|(got|received) (a|the|their|his|her) visa/],
  ['Submitted to consulate', /submitted|(at|with) the (consulate|embassy)/],
];
/** Turns a report question into filters by its words. */
export function parseReport(text, today, names = []) {
  const t = text.toLowerCase(), stage = STAGE.find(x => x[1].test(t))?.[0] || '';
  const approval = stage ? '' : /pending|waiting|not (yet )?(answered|cleared|approved)|(needs?|awaiting) approval/.test(t) ? 'Pending' : /reject|refused|declined|turned down/.test(t) ? 'Rejected' : /approved/.test(t) ? 'Approved' : '';
  const name = names.find(n => t.includes(n.toLowerCase())) || names.find(n => new RegExp(`\\b${n.split(' ')[0].toLowerCase()}\\b`).test(t)) || '';
  return { country: parseTrip(text, today).country || '', type: /personal|private|holiday/.test(t) ? 'Personal' : /official|work|business/.test(t) ? 'Official' : '', approval, status: stage, ...parsePeriod(text, today), name };
}

/** Dates in a report question look back, unlike trip dates: "since 1 December", "in November", "last 30 days". */
export function parsePeriod(text, today) {
  const t = text.toLowerCase(), mon = MONTHS.join('|'), out = { from: '', to: '' };
  const past = (d, m) => { let y = +today.slice(0, 4); const v = () => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`; if (v() > today) y--; return isDate(v()) ? v() : ''; };
  const one = (word) => { const r = t.match(new RegExp(`\\b(?:${word})\\s+(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+)?(${mon})[a-z]*(?:\\s+(\\d{1,2})(?!\\d))?`)); return r && past(+(r[1] || r[3] || 1), MONTHS.indexOf(r[2])); };
  const inside = t.match(new RegExp(`\\b(?:in|during|for)\\s+(${mon})[a-z]*\\b(?!\\s*\\d)`)), last = t.match(/last (\d+) days?/);
  if (inside) { out.from = past(1, MONTHS.indexOf(inside[1])); out.to = addDays(addMonths(out.from, 1), -1); }
  out.from = one('since|after|from') || out.from; out.to = one('before|until|till|to') || out.to;
  if (last) out.from = addDays(today, -Math.min(+last[1], 3650));
  if (t.includes('this month')) out.from = `${today.slice(0, 7)}-01`;
  return out;
}

export const passportOk = p => /^[A-Z][0-9]{7}$/.test(p);
export const panOk = p => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(p);
export function ageOn(dob, day) {
  const a = new Date(dob + 'T00:00:00Z'), b = new Date(day + 'T00:00:00Z');
  return b.getUTCFullYear() - a.getUTCFullYear() - (b.getUTCMonth() < a.getUTCMonth() || (b.getUTCMonth() === a.getUTCMonth() && b.getUTCDate() < a.getUTCDate()) ? 1 : 0);
}

/** Validates an application body. Returns { errors } keyed by field, or { value }. */
export function validateApplication(b, today) {
  const e = {}, s = (x, n = 80) => String(x ?? '').trim().slice(0, n);
  const v = { type: s(b.type), country: s(b.country), visa_type: s(b.visa_type), entry: s(b.entry), state: s(b.state), from_date: s(b.from_date), to_date: s(b.to_date), purpose: s(b.purpose, 300) };
  if (!['Official', 'Personal'].includes(v.type)) e.type = 'Choose official or personal.';
  if (!Object.hasOwn(COUNTRIES, v.country)) e.country = 'Choose a country.';
  if (!VISA_TYPES.includes(v.visa_type)) e.visa_type = 'Choose a visa type.';
  if (!ENTRY_TYPES.includes(v.entry)) e.entry = 'Choose an entry type.';
  if (!STATES.includes(v.state)) e.state = 'Choose the state you live in.';
  if (!isDate(v.from_date) || v.from_date <= today) e.from_date = 'Choose a future travel date.';
  if (!isDate(v.to_date) || v.to_date < v.from_date) e.to_date = 'Return must be on or after the travel date.';
  const list = Array.isArray(b.travellers) ? b.travellers.slice(0, 12) : [];
  const count = k => list.filter(t => t?.kind === k).length;
    if (v.type === 'Official' && count('Adult') !== list.length) e.travellers = 'Official trips are for employees only.';
  if (!count('Adult')) e.travellers = 'At least one adult must travel.';
  v.answers = asksHistory(v.country) ? { history: HISTORY.some(h => h[0] === b.answers?.history) ? b.answers.history : '' } : {};
  if (asksHistory(v.country) && !v.answers.history) e['answers.history'] = 'Choose one. It decides which documents you need.';
  v.addons = Object.fromEntries(Object.keys(ADDONS).filter(k => b.addons?.[k] === true).map(k => [k, true]));
  if (['Adult', 'Child', 'Infant'].some(k => count(k) > 4)) e.travellers = 'Up to four adults, four children and four infants.';
  v.travellers = list.map((t, i) => {
    const r = { kind: s(t?.kind), name: s(t?.name), passport: s(t?.passport).toUpperCase(), issue: s(t?.issue), expiry: s(t?.expiry), pan: s(t?.pan).toUpperCase(), dob: s(t?.dob), marital: s(t?.marital), gender: s(t?.gender), work: WORK.includes(t?.work) ? t.work : 'Employed' };
    if (Number(t?.user)) r.user = Number(t.user);
    const at = k => `travellers.${i}.${k}`;
    if (!['Adult', 'Child', 'Infant'].includes(r.kind)) e[at('kind')] = 'Choose a traveller type.';
    if (r.name.length < 2) e[at('name')] = 'Enter the name as printed on the passport.';
    if (!passportOk(r.passport)) e[at('passport')] = 'One letter and seven digits, like Z0001234.';
    if (!isDate(r.issue) || r.issue > today) e[at('issue')] = 'Enter a past issue date.';
    if (!isDate(r.expiry) || r.expiry <= today) e[at('expiry')] = 'This passport has expired or the date is missing.';
    if (r.kind === 'Adult' && !panOk(r.pan)) e[at('pan')] = 'Five letters, four digits, one letter.';
    if (r.kind === 'Child' && r.pan && !panOk(r.pan)) e[at('pan')] = 'Five letters, four digits, one letter.';
    if (!isDate(r.dob) || r.dob >= today) e[at('dob')] = 'Enter the date of birth.';
    else if (isDate(v.from_date)) {
      const age = ageOn(r.dob, v.from_date);
      if (r.kind === 'Infant' && age >= 2) e[at('dob')] = 'Infants are under 2 on the travel date.';
      if (r.kind === 'Child' && (age < 2 || age >= 18)) e[at('dob')] = 'Children are 2 to 17 on the travel date.';
      if (r.kind === 'Adult' && age < 18) e[at('dob')] = 'Adults are 18 or over on the travel date.';
    }
    if (v.type === 'Personal') {
      if (!['Female', 'Male', 'Other'].includes(r.gender)) e[at('gender')] = 'Choose one.';
      if (r.kind !== 'Adult') r.marital = 'Single';
      if (!['Single', 'Married', 'Divorced', 'Widowed'].includes(r.marital)) e[at('marital')] = 'Choose one.';
    }
    return r;
  });
  const p = v.travellers.map(t => t.passport);
  if (new Set(p).size !== p.length) e.travellers = 'Two travellers have the same passport number.';
  v.contact = { mobile: s(b.contact?.mobile, 20), email: s(b.contact?.email, 160), address: s(b.contact?.address, 300) };
  if (!/^\+?[\d ]{10,16}$/.test(v.contact.mobile)) e['contact.mobile'] = 'Enter a mobile number with 10 or more digits.';
  if (v.type === 'Personal') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.contact.email)) e['contact.email'] = 'Enter an email address.';
    if (v.contact.address.length < 8) e['contact.address'] = 'Enter the postal address.';
    v.pay_mode = s(b.pay_mode); v.pay_ref = s(b.pay_ref, 60);
    if (!['Online', 'Offline'].includes(v.pay_mode)) e.pay_mode = 'Choose how you will pay.';
    if (v.pay_mode === 'Offline' && v.pay_ref.length < 4) e.pay_ref = 'Enter the cheque or NEFT reference.';
  }
  if (v.type === 'Personal' && list.length > count('Adult') && b.parent_consent !== true) e.parent_consent = 'A parent or guardian must agree for anyone under 18.';
  if (b.consent !== true) e.consent = 'Consent is needed before we can process passport data.';
  return Object.keys(e).length ? { errors: e } : { value: v };
}
