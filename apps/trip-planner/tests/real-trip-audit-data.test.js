'use strict';

// Real-trip audit 2026-12-09, data group (g2 D1, D2, D3, U3, U4) and the
// multi-leg flight title (g1 D3). Every expected value below is written from
// the rule in the test, never by re-running the engine. All data is synthetic.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/trip-logic.js');

const AIRPORTS = L.airportIndex(require('../data/airports.json'));

// ---------- g2 D1: an end time with no end date ----------

const icsOf = (it) => {
  const out = L.buildIcs({ id: 't1', name: 'T', currency: 'USD', items: [{ id: 'x1', type: 'activity', title: 'Thing', location: '', status: 'booked', ...it }] });
  const lines = out.split('\r\n');
  return { start: lines.find(l => l.startsWith('DTSTART')), end: lines.find(l => l.startsWith('DTEND')) };
};

test('ics: an end time with no end date ends the same day', () => {
  // the shape 132 of the 178 real items have: a start, an end clock, no end date
  const ev = icsOf({ startDate: '2027-06-01', startTime: '10:00', endDate: '', endTime: '11:30' });
  assert.equal(ev.start, 'DTSTART:20270601T100000');
  assert.equal(ev.end, 'DTEND:20270601T113000');
  // the neighbours: an explicit same-day end date reads the same, no end time stays a point
  assert.equal(icsOf({ startDate: '2027-06-01', startTime: '10:00', endDate: '2027-06-01', endTime: '11:30' }).end, 'DTEND:20270601T113000');
  assert.equal(icsOf({ startDate: '2027-06-01', startTime: '10:00', endDate: '', endTime: '' }).end, 'DTEND:20270601T100000');
  // an overnight end date is still honoured
  assert.equal(icsOf({ startDate: '2027-06-01', startTime: '23:00', endDate: '2027-06-02', endTime: '01:00' }).end, 'DTEND:20270602T010000');
});

test('ics: an end clock before the start with no end date stays a point event', () => {
  // RFC 5545 3.8.2.2: DTEND later than DTSTART, so 19:00 -> 18:30 cannot be written
  for (const endTime of ['18:30', '19:00']) {
    const ev = icsOf({ startDate: '2027-06-01', startTime: '19:00', endDate: '', endTime });
    assert.equal(ev.end, 'DTEND:20270601T190000', endTime);
  }
});

// ---------- g2 D2: the card path keeps long text whole ----------

test('assistant add keeps a long title and place for the item builder to shorten', () => {
  const title = 'A'.repeat(100) + ' walking tour of the old town and its markets';
  const location = 'Somewhere '.repeat(10).trim();
  const res = L.validateTripAction({ op: 'add', item: { type: 'activity', title, location, startDate: '2027-06-01' } }, { items: [] });
  assert.equal(res.ok, true);
  // nothing is cut here: app.js keepWholeText makes the shortened copy and
  // moves the whole text into details, as the bulk import does
  assert.equal(res.proposal.fields.title, title);
  assert.equal(res.proposal.fields.location, location);
  assert.ok(title.length > L.TEXT_KEPT_WHOLE.title && location.length > L.TEXT_KEPT_WHOLE.location);
});

// ---------- g2 D3: the hotel label is not part of the name ----------

const hotelDoc = (nameLine, extra = []) => [
  'Hotel booking confirmation',
  nameLine,
  ...extra,
  'Check-in: 12 August 2027',
  'Check-out: 15 August 2027',
].join('\n');
const stayOf = (text) => L.extractBookings(text, { airports: AIRPORTS }).proposals.find(p => p.kind === 'stay').item;

test('booking reader strips a Hotel/Property/Accommodation label from the stay title', () => {
  for (const label of ['Hotel:', 'Property:', 'Accommodation:', 'Hotel name:', 'PROPERTY :']) {
    assert.equal(stayOf(hotelDoc(`${label} Example Garden Inn`)).title, 'Example Garden Inn', label);
  }
  // a name that merely starts with the word keeps it
  assert.equal(stayOf(hotelDoc('Hotel Example Garden')).title, 'Hotel Example Garden');
});

test('booking reader prefers a City or Location line over the street address', () => {
  assert.equal(stayOf(hotelDoc('Hotel: Example Inn', ['Address: 1 Sample Road, Exampleton', 'City: Exampleton'])).location, 'Exampleton');
  assert.equal(stayOf(hotelDoc('Hotel: Example Inn', ['Address: 1 Sample Road, Exampleton', 'Location: Old Town'])).location, 'Old Town');
  // with only an address it is still used, as before
  assert.equal(stayOf(hotelDoc('Hotel: Example Inn', ['Address: 1 Sample Road, Exampleton'])).location, '1 Sample Road, Exampleton');
});

test('booking reader hands a long name and address on whole, for the item builder to shorten', () => {
  // it used to cut both at 80 characters with nothing kept
  const name = 'Example Grand Riverside Garden Hotel and Residences at the Old Harbour Quarter North';
  const address = '1234 Long Sample Boulevard, Building C, Floor 12, Riverside Ward, Exampleton 12345, Exampleland';
  assert.ok(name.length > 80 && address.length > 80);
  const read = stayOf(hotelDoc(`Hotel: ${name}`, [`Address: ${address}`]));
  assert.equal(read.title, name);
  assert.equal(read.location, address);
  const p = L.validateTripAction({ op: 'add', item: read, source: 'document' }, { items: [] }).proposal;
  assert.equal(p.fields.title, name);
  assert.equal(p.fields.location, address);
});

// ---------- g2 U3: hotel and rail confirmation numbers ----------

const conf = (text) => L.findConfirmation(L.bookingTextToLines(text));

test('a long, all-digit, hyphenated or lower-case number right after its label is read', () => {
  // made-up codes in the four shapes the real trip's hotels print
  assert.equal(conf('Confirmation number: 7731002468').code, '7731002468');
  assert.equal(conf('Booking ID: 5120-3384-9071').code, '5120-3384-9071');
  assert.equal(conf('Reservation number: qz71mk2p90').code, 'qz71mk2p90');
  assert.equal(conf('Confirmation #: 29384756102938475610').code, '29384756102938475610');
  assert.equal(conf('Booking reference: 12345678 KEEP THIS SAFE').code, '12345678');
  // the label on its own line, the number on the next
  const next = conf('Confirmation number\n88412377');
  assert.equal(next.code, '88412377');
  assert.equal(next.line, 1);
  // the 6 and 20 character edges, and one past each
  assert.equal(conf('Confirmation number: 123456').code, '123456');
  assert.equal(conf('Confirmation number: 12345'), null);
  assert.equal(conf('Confirmation number: 1234567890ab34567890').code, '1234567890ab34567890');
  assert.equal(conf('Confirmation number: 1234567890ab345678901'), null);
});

test('a date, a phone number or a word after the label is still not a code', () => {
  for (const t of [
    'Booking reference: 20270812 KEEP THIS SAFE', // YYYYMMDD
    'Confirmation number: 12082027',              // DDMMYYYY
    'Confirmation number: 2027-08-12',
    'Confirmation number: 12-08-2027',
    'Confirmation number: 12-Aug-2027',
    'Confirmation number: 555-123-4567',
    'Confirmation number: 1-555-123-4567',
    'Confirmation number: +44 20 7946 0000',
    'Booking reference: Pending',
    'Reservation\nGRAND HOTEL ASTORIA',
  ]) assert.equal(conf(t), null, t);
});

test('the wide rule is only for the first token after a confirmation label; the PNR rule is unchanged elsewhere', () => {
  // a later token, or an airline label, still needs the PNR shape
  assert.equal(conf('Confirmation number: AIRLINE 12345678'), null);
  assert.equal(conf('Confirmation number: AIRLINE XYZ123').code, 'XYZ123');
  assert.equal(conf('Record locator: 12345678'), null);
  assert.equal(conf('PNR 7QRSTU').code, '7QRSTU');
  assert.equal(conf('Booking reference: XJ7K2Q').code, 'XJ7K2Q');
  assert.equal(conf('Aircraft B77W 1234567'), null);
});

// ---------- g2 U4: a booking read twice ----------

const BA = 'British Airways\nBooking reference: XJ7K2Q\nFlight BA 179\nLondon Heathrow (LHR) to New York JFK (JFK)\n'
  + 'Departs: Sat, 12 Aug 2027 at 21:30\nArrives: Sun, 13 Aug 2027 at 06:45\nTotal fare: GBP 812.40';

test('a transcribed booking card shows its price as booked, a model card as an estimate', () => {
  const read = L.extractBookings(BA, { airports: AIRPORTS }).proposals[0].item;
  const doc = L.validateTripAction({ op: 'add', item: read, source: 'document' }, { items: [] }).proposal;
  assert.equal(doc.display.cost, 812.4);
  assert.equal(doc.display.costCurrency, 'GBP');
  assert.equal(doc.display.estCost, null);
  assert.equal(L.costDisplayParts(doc.display).tilde, '');
  // the same fields from a model are a guess, and say so
  const model = L.validateTripAction({ op: 'add', item: { ...read, status: undefined } }, { items: [] }).proposal;
  assert.equal(model.display.estCost, 812.4);
  assert.equal(L.costDisplayParts(model.display).tilde, '~');
});

test('two identical legs are a likely duplicate, not an impossible connection', () => {
  const leg = (id, over = {}) => ({ id, type: 'flight', title: 'London (LHR) to New York (JFK)', status: 'booked',
    startDate: '2027-08-12', startTime: '21:30', endDate: '2027-08-13', endTime: '06:45', ...over });
  const kinds = (items) => L.connectionWarnings(items).map(c => c.kind);
  assert.deepEqual(kinds([leg('a'), leg('b')]), ['duplicate']);
  // case and spacing in the title do not make it a different leg
  assert.deepEqual(kinds([leg('a'), leg('b', { title: ' london (lhr) to new york (jfk) ' })]), ['duplicate']);
  // any differing time or title is a real connection question again
  assert.deepEqual(kinds([leg('a'), leg('b', { endTime: '07:00' })]), ['impossible']);
  assert.deepEqual(kinds([leg('a'), leg('b', { title: 'London (LGW) to New York (JFK)' })]), ['impossible']);
});

// ---------- g1 D3: a multi-leg flight title ----------

test('a multi-leg title fills the To picker with the LAST airport', () => {
  const t = 'Shreveport (SHV) to Atlanta (ATL) to Detroit (DTW) to Tokyo (HND)';
  const { from, to } = L.parseFlightAirports(t, AIRPORTS);
  assert.equal(from.iata, 'SHV');
  assert.equal(to.iata, 'HND');
  // two and three airports, and one (no To at all)
  assert.equal(L.parseFlightAirports('Tokyo (HND) to Paris (CDG)', AIRPORTS).to.iata, 'CDG');
  assert.equal(L.parseFlightAirports('Tokyo (HND) to Doha (DOH) to Paris (CDG)', AIRPORTS).to.iata, 'CDG');
  assert.equal(L.parseFlightAirports('Flight to Tokyo (HND)', AIRPORTS).to, null);
});
