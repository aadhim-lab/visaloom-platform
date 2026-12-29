// Destination facts: what each consulate asks of Indian passport holders, how long it takes and what it costs.
// Read on 29 December 2026 from the source named in `src`. Rules change, so confirm before using them with real applicants.
export const CHECKED = '2026-12-29';
const SCHENGEN = { schengen: true, days: 15, embassy: 9000, centre: 2100, valid: 3, bank: 3, itr: 2, cover: 30000,
  o: 'photo form cover company invite ticket hotel insurance payslips bank itr', p: 'photo form cover work ticket hotel insurance bank itr' };
const COMMON = 'the common Schengen list. Confirm with this consulate';

/**
 * embassy, centre: sample fees in INR. days: usual processing time. valid: months the passport must outlast the trip.
 * bank, itr: months of statements and years of tax returns. photo: millimetres. o, p: what an official or a personal trip needs.
 * src: who published the rule. A `false` second part means no official page has been read yet.
 */
export const COUNTRIES = {
  AL: { name: 'Albania', days: 15, embassy: 6000, centre: 0, valid: 3, bank: 3, src: ['Ministry for Europe and Foreign Affairs of Albania, and travel guides for the fee', true],
    o: 'photo form invite ticket hotel insurance bank', p: 'photo form work ticket hotel insurance bank', aliases: ['tirana', 'albanian', 'durres', 'saranda', 'vlore'] },
  AU: { name: 'Australia', days: 20, embassy: 15200, centre: 1700, bank: 3, src: ['a travel guide, for the fee', false],
    o: 'form company invite bank', p: 'form work bank', aliases: ['sydney', 'melbourne', 'perth', 'brisbane', 'adelaide', 'canberra', 'australian', 'gold coast', 'hobart', 'darwin', 'cairns', 'tasmania', 'queensland'] },
  AT: { ...SCHENGEN, name: 'Austria', src: ['the Austrian business visa checklist for India, March 2026', true], aliases: ['vienna', 'salzburg', 'graz', 'linz', 'innsbruck', 'austrian', 'wien'] },
  BY: { name: 'Belarus', days: 7, embassy: 6000, centre: 0, valid: 3, bank: 3, cover: 10000, src: ['the Embassy of Belarus in New Delhi', true],
    o: 'photo form invite ticket hotel insurance bank', p: 'photo form ticket hotel insurance bank', aliases: ['minsk', 'belarusian', 'brest belarus', 'gomel', 'grodno'] },
  CA: { name: 'Canada', days: 30, embassy: 12100, centre: 2100, bank: 6, itr: 2, src: ['the Canadian visitor visa checklist for New Delhi', true],
    o: 'photo form company invite payslips bank', p: 'photo form work ticket hotel bank itr', aliases: ['toronto', 'vancouver', 'montreal', 'ottawa', 'calgary', 'canadian', 'edmonton', 'winnipeg', 'quebec', 'halifax', 'waterloo', 'mississauga', 'ontario', 'niagara', 'banff', 'alberta'] },
  CN: { name: 'China', days: 7, embassy: 2900, centre: 0, bank: 3, photo: [33, 48], src: ['a visa consultancy guide', false],
    o: 'photo form company invite', p: 'photo form ticket hotel bank', aliases: ['beijing', 'shanghai', 'shenzhen', 'guangzhou', 'chinese', 'canton fair', 'yiwu', 'hangzhou', 'chengdu', 'wuhan', 'tianjin', 'suzhou', 'dongguan', 'ningbo', 'qingdao', 'foshan'] },
  DJ: { name: 'Djibouti', days: 7, embassy: 7700, centre: 0, bank: 3, src: ['a travel guide', false],
    o: 'photo invite ticket hotel', p: 'photo ticket hotel', aliases: ['djibouti city', 'djiboutian'] },
  FR: { ...SCHENGEN, name: 'France', centre: 2300, src: [COMMON, false], aliases: ['paris', 'lyon', '(?<=\\b(?:to|in|at|via) )nice', 'marseille', 'toulouse', 'bordeaux', 'strasbourg', 'french', 'lille', 'nantes', 'grenoble', 'cannes', 'montpellier', 'rennes', 'versailles', 'eiffel tower', 'disneyland paris'] },
  DE: { ...SCHENGEN, name: 'Germany', src: ['the German Missions in India checklists', true], aliases: ['frankfurt', 'berlin', 'munich', 'hamburg', 'cologne', 'stuttgart', 'dusseldorf', 'düsseldorf', 'hannover', 'leipzig', 'nuremberg', 'german', 'dortmund', 'essen', 'bremen', 'dresden', 'bonn', 'mannheim', 'karlsruhe', 'wolfsburg', 'heidelberg', 'aachen', 'augsburg', 'walldorf', 'ingolstadt', 'bavaria'] },
  IT: { ...SCHENGEN, name: 'Italy', src: [COMMON, false], aliases: ['rome', 'milan', 'turin', 'florence', 'venice', 'naples', 'bologna', 'italian', 'genoa', 'verona', 'pisa', 'sicily', 'tuscany', 'rimini'] },
  JP: { name: 'Japan', days: 7, embassy: 500, centre: 800, photo: [35, 45], bank: 6, itr: 1, src: ['the Japan visa centre in New Delhi', true],
    o: 'photo form company invite ticket', p: 'photo form ticket hotel bank itr', aliases: ['tokyo', 'osaka', 'kyoto', 'nagoya', 'yokohama', 'japanese', 'sapporo', 'fukuoka', 'hiroshima', 'kobe', 'sendai', 'nara', 'okinawa', 'hokkaido', 'mount fuji', 'mt fuji'] },
  NL: { ...SCHENGEN, name: 'Netherlands', centre: 2000, o: SCHENGEN.o.replace(' itr', ''), p: SCHENGEN.p.replace(' itr', ''), src: ['the Dutch government checklist for India', true], aliases: ['amsterdam', 'rotterdam', 'holland', 'the hague', 'eindhoven', 'utrecht', 'dutch', 'delft', 'groningen', 'maastricht', 'tilburg', 'breda', 'schiphol', 'keukenhof'] },
  SA: { name: 'Saudi Arabia', days: 7, embassy: 9500, centre: 0, bank: 3, src: ['a visa consultancy guide', false],
    o: 'photo form company invite', p: 'photo form ticket hotel', aliases: ['riyadh', 'jeddah', 'dammam', 'saudi', 'ksa', 'jubail', 'al khobar', 'khobar', 'yanbu', 'neom'] },
  SG: { name: 'Singapore', days: 5, embassy: 2100, centre: 1300, bank: 3, fresh: 3, src: ['the Consulate-General of Singapore in Mumbai', true],
    o: 'photo form invite', p: 'photo form ticket hotel', aliases: ['singapur', 'changi', 'sentosa'] },
  ZA: { name: 'South Africa', days: 10, embassy: 0, centre: 2200, valid: 1, bank: 3, fresh: 1, src: ['the South Africa visa centre for India', true],
    o: 'photo form company invite ticket hotel bank', p: 'photo form work ticket hotel bank', aliases: ['johannesburg', 'cape town', 'durban', 'pretoria', 'south african', 'joburg', 'kruger'] },
  ES: { ...SCHENGEN, name: 'Spain', src: [COMMON, false], aliases: ['madrid', 'barcelona', 'valencia', 'seville', 'bilbao', 'malaga', 'spanish', 'zaragoza', 'ibiza', 'mallorca'] },
  CH: { ...SCHENGEN, name: 'Switzerland', src: [COMMON, false], aliases: ['zurich', 'geneva', 'basel', 'bern', 'lausanne', 'swiss', 'lucerne', 'davos', 'interlaken', 'zug', 'lugano'] },
  AE: { name: 'United Arab Emirates', days: 4, embassy: 7200, centre: 0, photo: [43, 55], fresh: 3, bank: 6, itr: 2, src: ['the client guide of 2015 and the flydubai Ok to Board page', false],
    o: 'photo ticket', p: 'photo ticket hotel', aliases: ['uae', 'dubai', 'abu dhabi', 'sharjah', 'emirates', 'ajman', 'ras al khaimah', 'fujairah', 'al ain', 'burj khalifa', 'jebel ali'] },
  GB: { name: 'United Kingdom', days: 15, embassy: 16200, centre: 2200, bank: 6, src: ['the Home Office fee table, October 2026. The document list is a sample', false],
    o: 'form company invite bank', p: 'form work bank', aliases: ['uk', 'london', 'manchester', 'england', 'britain', 'birmingham', 'leeds', 'glasgow', 'edinburgh', 'scotland', 'british', 'liverpool', 'bristol', 'sheffield', 'cardiff', 'belfast', 'oxford', 'cambridge', 'nottingham', 'coventry', 'aberdeen', 'newcastle', 'wales', 'great britain', 'big ben'] },
  US: { name: 'United States', days: 30, embassy: 17300, centre: 0, photo: [51, 51], bank: 6, itr: 2, src: ['a travel guide, for the fee', false],
    o: 'photo form company invite', p: 'photo form work bank', aliases: ['usa', 'america', 'new york', 'chicago', 'san francisco', 'los angeles', 'boston', 'houston', 'dallas', 'seattle', 'washington', 'american', 'las vegas', 'miami', 'atlanta', 'denver', 'austin', 'philadelphia', 'phoenix', 'detroit', 'orlando', 'san diego', 'san jose', 'silicon valley', 'minneapolis', 'charlotte', 'portland', 'nashville', 'new jersey', 'texas', 'california', 'florida', 'hawaii'] },
  VN: { name: 'Vietnam', days: 5, embassy: 2400, centre: 0, photo: [40, 60], bank: 3, src: ['a travel guide to the Vietnam e-visa', false],
    o: 'photo invite', p: 'photo', aliases: ['hanoi', 'ho chi minh', 'saigon', 'da nang', 'danang', 'vietnamese', 'haiphong', 'hoi an', 'ha long'] },
};

/** Things worth knowing before anyone fills in a form. Each is [tone, text]. */
export function notices(app) {
  const out = [], k = app.country, h = app.answers?.history, stay = app.from_date && app.to_date ? Math.round((Date.parse(app.to_date) - Date.parse(app.from_date)) / 864e5) + 1 : 0, each = app.travellers || [];
  if (k === 'AL' && h === 'visa') out.push(['ok', 'You may not need this visa. Albania lets in holders of a valid multiple-entry Schengen, UK or US visa that has been used at least once, for up to 90 days. Check with the visa team before you pay for anything.']);
  if (k === 'BY') out.push(['', 'Belarus needs an appointment booked by email before you apply. Our team books it for you.']);
  if (k === 'AE') {
    if (stay > 14 && app.type === 'Official') out.push(['warn', 'Short business visits to the UAE are planned for up to 14 days. This trip is longer, so ask the visa team first.']);
    out.push(['', 'Some airlines need an "Ok to Board" approval before you fly to the UAE. Ask yours at least 48 hours before departure.']);
  }
  if (k === 'US') out.push(['', 'The US asks most applicants to attend an interview in person, so waiting times matter more than processing time.']);
  if (['GB', 'CA', 'AU'].includes(k)) out.push(['', 'Fingerprints and a photo are taken at the visa centre, unless they are already on file.']);
  if (k === 'CN') out.push(['', 'The host must stamp the invitation with the company seal and sign it by hand. A contract or personnel seal is refused.']);
  if (['DJ', 'ZA'].includes(k)) out.push(['', 'You need a yellow fever certificate if you travel from, or through, a country with yellow fever.']);
  if (COUNTRIES[k]?.schengen) {
    if (stay > 90) out.push(['warn', 'A Schengen visa covers at most 90 days in any 180.']);
    out.push(['', 'If you gave fingerprints for a Schengen visa in the last 59 months, tell the visa team. They may be reused.']);
  }
  if (each.some(t => t.kind !== 'Adult')) out.push(['', 'For anyone under 18, a parent who is not travelling signs a consent letter, usually before a notary.']);
  return out;
}
