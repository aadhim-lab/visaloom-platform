import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/rules.js';

const t = { name: 'Asha Rao', passport: 'Z0001234', expiry: '2031-01-01' };
const app = { country: 'DE', type: 'Official', from_date: '2027-03-10', to_date: '2027-03-16', travellers: [t], traveller_count: 1, approval: 'Approved', visa_status: 'Pending', code: 'VL-1' };

test('correct samples pass and faulty samples fail for every readable document', () => {
  for (const k of Object.keys(R.FIELDS)) {
    assert.deepEqual(R.compare(k, R.specimen(k, app, 'clean'), app, t), [], k);
    assert.ok(R.compare(k, R.specimen(k, app, 'error'), app, t).length, k);
  }
});
test('unreadable fields and unclear dates are reported, never passed', () => {
  assert.equal(R.compare('ticket', {}, app, t).length, 3);
  assert.match(R.compare('ticket', { name: 'Asha Rao', departure_date: '10/03/27', return_date: '2027-03-16' }, app, t)[0].message, /not a clear date/);
});
test('names match in any order and with a title', () => {
  assert.deepEqual(R.compare('bank', { name: 'Ms RAO ASHA', months_covered: '6' }, app, t), []);
});
test('Schengen insurance minimum does not apply elsewhere', () => {
  const f = { name: 'Asha Rao', cover_from: '2027-03-10', cover_to: '2027-03-16', cover_amount_eur: '15000' };
  assert.equal(R.compare('insurance', f, app, t).length, 1);
  assert.equal(R.compare('insurance', f, { ...app, country: 'BY' }, t).length, 0, 'Belarus asks for 10,000');
  assert.equal(R.compare('insurance', f, { ...app, country: 'JP' }, t).length, 0);
});
test('fees add GST on handling only', () => {
  const f = R.fees({ country: 'DE', traveller_count: 2 });
  assert.equal(f.total, 2 * (9000 + 2100 + 900 + 350) + 324);
  assert.equal(R.inWords(26824), 'Twenty six thousand eight hundred twenty four rupees only');
  assert.equal(R.inWords(100000), 'One lakh rupees only');
});
test('trips are read from plain English', () => {
  const p = x => { const r = R.parseTrip(x, '2026-12-28'); return [r.country, r.from_date, r.to_date, r.type]; };
  assert.deepEqual(p('Frankfurt, 12 to 18 March, supplier audit'), ['DE', '2027-03-12', '2027-03-18', 'Official']);
  assert.deepEqual(p('family holiday in Tokyo from 28 April to 4 May'), ['JP', '2027-04-28', '2027-05-04', 'Personal']);
  assert.deepEqual(p('Dubai from Jan 5 to Jan 9'), ['AE', '2027-01-05', '2027-01-09', 'Official']);
  assert.deepEqual(p('5 days in Melbourne starting 3 May'), ['AU', '2027-05-03', '2027-05-07', 'Official']);
  assert.deepEqual(p('I have to be in Sapporo on Feb 3rd till the 9th for a client'), ['JP', '2027-02-03', '2027-02-09', 'Official']);
  assert.deepEqual(p('taking my wife to see the Eiffel Tower, second of June, back on the ninth'), ['FR', '2027-06-02', '2027-06-09', 'Personal']);
  assert.deepEqual(p('Dallas May 28 to 3, plant visit').slice(0, 3), ['US', '2027-05-28', '2027-06-03']);
  assert.deepEqual(p('Osaka from 4 May to 6 people').slice(1, 3), ['2027-05-04', null]);
  assert.equal(p('a nice trip to Japan')[0], 'JP'); assert.equal(p('going to Nice')[0], 'FR');
  assert.equal(p('visiting the US')[0], 'US'); assert.equal(p('can you help us')[0], null);
  assert.deepEqual(p('I need help'), [null, null, null, 'Official']);
  assert.equal(R.parseTrip('Paris 30 to 31 February', '2026-12-28').from_date, null);
});
test('status changes follow the order and their conditions', () => {
  const docs = R.documentsFor(app).map(d => ({ ...d, supplied: true, verified: d.required, findings: [] }));
  assert.match(R.statusBlock(app, docs, 'Submitted to consulate'), /cannot move/);
  assert.match(R.statusBlock(app, docs, 'Documents in order'), /not submitted/);
  assert.equal(R.statusBlock({ ...app, checklist_at: 1 }, docs, 'Documents in order'), null);
  assert.match(R.statusBlock({ ...app, visa_status: 'Documents in order' }, docs, 'Ready for submission'), /appointment/);
  assert.equal(R.readiness(app, docs, '2027-01-01').score, 100);
});
test('application validation catches bad travellers', () => {
  const b = { type: 'Personal', country: 'SG', visa_type: 'Tourist', entry: 'Single', state: 'Kerala', from_date: '2027-03-10', to_date: '2027-03-12', consent: true, pay_mode: 'Online', contact: { mobile: '+91 0000055501', email: 'a@example.com', address: '1 Sample Street' }, travellers: [{ kind: 'Adult', name: 'Asha Rao', passport: 'z0001234', issue: '2021-01-01', expiry: '2031-01-01', pan: 'SAMPL1234X', dob: '1990-01-01', gender: 'Female', marital: 'Single' }], parent_consent: true };
  assert.ok(R.validateApplication(b, '2026-12-28').value);
  const inf = { ...b, travellers: [...b.travellers, { kind: 'Infant', name: 'Baby Rao', passport: 'Z0001235', issue: '2026-01-01', expiry: '2031-01-01', dob: '2020-01-01', gender: 'Male' }] };
  assert.match(R.validateApplication(inf, '2026-12-28').errors['travellers.1.dob'], /under 2/);
  assert.ok(R.validateApplication({ ...inf, parent_consent: false }, '2026-12-28').errors.parent_consent);
  assert.ok(R.validateApplication({ ...b, country: 'AE' }, '2026-12-28').errors['answers.history'], 'asked only where it matters');
  assert.ok(R.validateApplication({ ...b, consent: 'yes' }, '2026-12-28').errors.consent);
  assert.ok(R.validateApplication({ ...b, from_date: '2026-12-28' }, '2026-12-28').errors.from_date);
  assert.ok(R.validateApplication({ ...b, country: 'constructor' }, '2026-12-28').errors.country);
});
test('report questions become filters', () => {
  const f = x => Object.fromEntries(Object.entries(R.parseReport(x, '2026-12-28', ['Rohit Jain'])).filter(e => e[1]));
  assert.deepEqual(f("Rohit's visas approved since 1 October"), { status: 'Visa approved', from: '2026-10-01', name: 'Rohit Jain' });
  assert.deepEqual(f('trips rejected in November'), { approval: 'Rejected', from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(f('files waiting to be submitted'), { status: 'Ready for submission' });
});

const need = (x, req = true) => R.documentsFor({ country: 'DE', type: 'Official', from_date: '2027-03-10', to_date: '2027-03-16', ...x }).filter(d => d.required === req).map(d => d.key);
test('the list is as short as the trip allows', () => {
  assert.deepEqual(need({ country: 'VN', type: 'Personal' }), ['passport', 'photo']);
  assert.deepEqual(need({ country: 'AE', answers: { history: 'travel' } }), ['passport', 'photo', 'ticket', 'invite']);
  assert.deepEqual(need({ country: 'AE', answers: { history: 'none' } }), ['passport', 'photo', 'ticket', 'itr', 'payslips']);
  assert.ok(need({ country: 'DE' }).includes('itr') && !need({ country: 'NL' }).includes('itr'), 'the Dutch list takes bank statements or tax returns');
  assert.ok(!need({ country: 'GB' }).includes('insurance'));
  assert.ok(need({ country: 'AE', answers: { history: 'travel' }, travellers: [{ kind: 'Adult', dob: '1960-01-01' }] }).includes('insurance'), 'the UAE asks people over 60 for insurance');
  for (const k of Object.keys(R.COUNTRIES)) for (const type of ['Official', 'Personal']) { const l = R.documentsFor({ country: k, type }); assert.ok(l.every(d => d.name && d.note), `${k} explains every document`); assert.equal(new Set(l.map(d => d.key)).size, l.length); }
});
test('each traveller has a checklist, and shared papers appear once', () => {
  const l = need({ type: 'Personal', travellers: [{ kind: 'Adult', name: 'A' }, { kind: 'Adult', name: 'B', work: 'Retired' }, { kind: 'Child', name: 'C' }] });
  assert.equal(l.filter(k => k.startsWith('ticket')).length, 1);
  assert.ok(l.includes('passport') && l.includes('passport.1') && l.includes('passport.2'));
  assert.ok(l.includes('pension.1') && !l.includes('work.1') && l.includes('birth.2') && l.includes('consent.2') && !l.includes('bank.2'));
});
test('each traveller is compared with their own details', () => {
  const two = { ...app, travellers: [t, { name: 'Dev Rao', passport: 'Z0005678', expiry: '2031-01-01' }] };
  assert.deepEqual(R.compare('passport.1', R.specimen('passport.1', two, 'clean'), two), []);
  assert.match(R.compare('passport.1', R.specimen('passport', two, 'clean'), two)[0].message, /Asha Rao/);
  assert.deepEqual(R.compare('ticket', { ...R.specimen('ticket', two, 'clean'), name: 'Dev Rao' }, two), []);
});
test('a refund follows how far the case has gone', () => {
  const p = { ...app, type: 'Personal', paid_at: 1 }, f = R.fees(p);
  assert.equal(R.refundFor(p).amount, f.total);
  assert.equal(R.refundFor({ ...p, checklist_at: 1 }).amount, f.total - 900 - 162);
  assert.equal(R.refundFor({ ...p, visa_status: 'Submitted to consulate' }).amount, 0);
  assert.equal(R.refundFor({ ...p, paid_at: null }).amount, 0);
});
test('new destinations are understood in plain words', () => {
  for (const [w, k] of [['Vienna', 'AT'], ['Tirana', 'AL'], ['Minsk', 'BY'], ['Djibouti', 'DJ'], ['Shanghai', 'CN'], ['Milan', 'IT'], ['Zurich', 'CH'], ['Riyadh', 'SA'], ['Cape Town', 'ZA'], ['Hanoi', 'VN'], ['Barcelona', 'ES']]) assert.equal(R.parseTrip(`${w}, 3 to 9 May, client visit`, '2026-12-28').country, k, w);
});

test('Hindi keeps names, numbers and dates, and leaves unknown text alone', async () => {
  const { hi } = await import('../public/hi.js');
  assert.equal(hi('Passport'), 'पासपोर्ट');
  assert.equal(hi('9 of 12'), '12 में से 9');
  assert.equal(hi('Something nobody translated'), 'Something nobody translated');
  assert.match(hi('Cover is EUR 5,000. Schengen visas need at least EUR 30,000.'), /5,000.*30,000/);
  for (const c of Object.values(R.COUNTRIES)) assert.notEqual(hi(c.name), c.name);
});
