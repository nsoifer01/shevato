'use strict';

// Pure, DOM-free trip logic: dates, validation, coverage, stats, and the
// route-helper math. Loaded as a classic script (window.TripLogic) by the
// app and require()d directly by the node:test suite.
const TripLogic = (() => {
  const DAY = 86400000;

  // type order controls same-day sorting: travel first, stays last
  const TYPE_ORDER = { flight: 0, transport: 1, local: 2, activity: 3, stay: 4, note: 5 };

  // One mistyped year (an item dated 9999-12-31) spans nearly three million
  // days. Every per-day loop below would happily build that many cells, which
  // hangs the app on EVERY load and leaves no way to reach the bad item and fix
  // it. So the span-walking loops stop here. 400 days is well past any real
  // trip, and tripStats reports the cap so the views can say so out loud.
  const MAX_TRIP_DAYS = 400;

  // ---------- the one date range the app accepts ----------
  // A mistyped year ("9999") is the single most damaging typo the form takes:
  // it stretches the trip over millions of days. The 400-day render cap and the
  // computeIssues error both survive it, but the traveller should not have to
  // go read an issue to learn they hit an extra 9. These bounds are the ONE
  // source of truth: the date inputs' min/max attributes are stamped from them
  // at startup and the submit handler checks against them, because #itemForm
  // carries `novalidate`, which means the attributes alone only ever constrain
  // the native picker's spinner and never a typed value.
  // ISO dates compare correctly as strings, which is why no parsing happens.
  const DATE_MIN = '2000-01-01';
  const DATE_MAX = '2100-12-31';
  const isDateInRange = d => isIsoDate(d) && d >= DATE_MIN && d <= DATE_MAX;

  // ---------- dates (all UTC to dodge timezone drift) ----------
  // Date.parse rolls an impossible day FORWARD (2027-02-30 parses as Mar 2), so
  // the shape check alone accepts a date the traveller never meant and then
  // shows them a different one. Round-tripping the parse rejects it instead, so
  // the date is either kept exactly or refused out loud.
  const isIsoDate = s => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  };
  const toUtc = s => new Date(s + 'T00:00:00Z');
  const diffDays = (a, b) => Math.round((toUtc(b) - toUtc(a)) / DAY);
  function addDays(s, n) {
    const d = new Date(toUtc(s).getTime() + n * DAY);
    return d.toISOString().slice(0, 10);
  }

  // The one deliberately LOCAL reader, and the app's only source of "today".
  // Every date the traveller types is a wall-clock date carrying no zone, so
  // which day it is has to be asked in the clock they are reading. A UTC slice
  // of the device clock is a different day for part of every day at any real
  // offset: it already said tomorrow from 17:00 in California and still said
  // yesterday until 03:00 in Israel, which moved the countdown, the past-row
  // dimming and the booking deadlines a day off for those hours. Everything
  // else above stays UTC because it is arithmetic on those zone-less strings.
  function localDateIso(d) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Moving a whole trip in time. Two callers now ask for it ("Shift entire
  // trip", and a template being given a new start date), so the arithmetic and
  // the refusal live here rather than in whichever dialog was written first.
  //
  // shiftFits is asked BEFORE anything moves: a shift big enough to push a date
  // past DATE_MAX would otherwise only surface afterwards, on a trip whose dates
  // are already wrecked. A date that is out of range ALREADY is left alone - it
  // arrived that way by import or share link, computeIssues names it, and
  // refusing to shift it would freeze the whole trip.
  function shiftFits(items, days) {
    const leaves = d => isDateInRange(d) && !isDateInRange(addDays(d, days));
    return !(Array.isArray(items) ? items : []).some(it => leaves(it.startDate) || leaves(it.endDate));
  }

  // Mutates in place (the caller owns the trip) and answers with how many items
  // actually moved, which is what the undo label counts. A blank or broken end
  // date stays exactly as it is.
  function applyDayShift(items, days) {
    let moved = 0;
    for (const it of (Array.isArray(items) ? items : [])) {
      if (isIsoDate(it.startDate)) { it.startDate = addDays(it.startDate, days); moved++; }
      if (isIsoDate(it.endDate)) it.endDate = addDays(it.endDate, days);
    }
    return moved;
  }

  // The day the plan begins: the earliest start date on it, ignoring status
  // (tripStats drops cancelled items, which is right for a budget and wrong for
  // "which date do I move from"). Null when nothing on the trip is dated.
  function firstItemDate(items) {
    let first = null;
    for (const it of (Array.isArray(items) ? items : [])) {
      if (it && isIsoDate(it.startDate) && (!first || it.startDate < first)) first = it.startDate;
    }
    return first;
  }

  // The same move expressed as a destination instead of a number of days: how
  // far the whole trip travels when its FIRST dated item is asked to land on
  // `toDate`. Every other date keeps its spacing, which is the entire point of
  // a template. Null when there is no date to measure from or to.
  function startDateShift(items, toDate) {
    const from = firstItemDate(items);
    if (!from || !isIsoDate(toDate)) return null;
    return { from, days: diffDays(from, toDate) };
  }

  // ---------- items ----------
  const isStay = it => it.type === 'stay';

  function nights(it) {
    if (!isStay(it) || !isIsoDate(it.startDate) || !isIsoDate(it.endDate)) return null;
    const n = diffDays(it.startDate, it.endDate);
    return n > 0 ? n : null;
  }

  // A night with no hotel is only forgivable when the traveller is MOVING
  // through it: a red-eye flight or a sleeper train is that night's bed. Type
  // `local` is getting around inside one city (a taxi to dinner, a metro hop,
  // the ride back to the hotel), so it can never be a bed and must never quiet
  // a "no stay covers this night" warning. Everything else with a multi-day
  // span keeps counting exactly as it did before `local` existed.
  const isTransitType = it => !!it && !isStay(it) && it.type !== 'local';

  function isTransitSpan(it) {
    return !!it && isTransitType(it) && it.status !== 'cancelled'
      && isIsoDate(it.startDate) && isIsoDate(it.endDate) && diffDays(it.startDate, it.endDate) > 0;
  }
  const overnightTransit = items => (items || []).filter(isTransitSpan);

  // The traveller's own answer to "which of these two comes first", used only
  // where the clock has none: it sits AFTER the date and the time in the key, so
  // no manual order can ever contradict a real time, and BEFORE the type, which
  // is the arbitrary tiebreak it exists to replace. An item with no `order`
  // reads as ORDER_MAX, so a trip nobody has reordered sorts byte-for-byte the
  // way it always did.
  const ORDER_MAX = 999;
  const orderPart = it => (Number.isInteger(it.order) && it.order >= 0 && it.order < ORDER_MAX
    ? String(it.order).padStart(3, '0')
    : String(ORDER_MAX));

  // A TIME OF DAY, for an item with no clock time (2026-12-09): `daypart` is
  // morning, afternoon or evening, and says which part of the day it belongs
  // to without claiming a minute. The item sorts just after the last timed
  // minute of its window (a "morning" temple after the 08:00 breakfast, before
  // a 12:00 lunch); the position is for ORDER only and is never printed. A
  // stay and a flight take none: a stay has its planned arrival and departure
  // (stayArriveTime), and a flight's order is its airports' business.
  const DAYPARTS = ['morning', 'afternoon', 'evening'];
  const DAYPART_LABELS = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
  const DAYPART_WINDOWS = { morning: ['00:00', '12:00'], afternoon: ['12:00', '17:00'], evening: ['17:00', '24:00'] };
  // '~' sorts after every digit and before nothing a clock can be, so
  // "11:59~" is after an 11:59 row and before 12:00
  const DAYPART_SORT = { morning: '11:59~', afternoon: '16:59~', evening: '23:59~' };
  const CLOCK_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  function itemDaypart(it) {
    if (!it || it.type === 'stay' || it.type === 'flight') return '';
    if (CLOCK_TIME_RE.test(String(it.startTime || ''))) return '';
    return DAYPARTS.includes(it.daypart) ? it.daypart : '';
  }
  // A stay's planned arrival (on its check-in date) and departure (on its
  // check-out date): when the traveller means to be at the hotel, not the
  // hotel's official hours, which the app does not record. Optional.
  const stayArriveTime = s => (s && s.type === 'stay' && CLOCK_TIME_RE.test(String(s.arriveTime || '')) ? s.arriveTime : '');
  const stayLeaveTime = s => (s && s.type === 'stay' && CLOCK_TIME_RE.test(String(s.leaveTime || '')) ? s.leaveTime : '');

  function sortKey(it) {
    const t = TYPE_ORDER[it.type] !== undefined ? TYPE_ORDER[it.type] : 9;
    return `${it.startDate || '9999-99-99'}|${it.startTime || DAYPART_SORT[itemDaypart(it)] || '99:99'}|${orderPart(it)}|${t}|${it.createdAt || ''}`;
  }
  // 0 on an identical key, not 1. Every sort here used `sortKey(a) < sortKey(b)
  // ? -1 : 1`, which reports "b comes first" for two items that are equal. That
  // is a comparator the sort spec does not have to honour in any particular
  // way, so the resulting order was V8's stability by luck rather than by
  // contract. Identical keys are routine, not exotic: duplicateDay stamps every
  // copy of a day with the same createdAt millisecond, and the rest of the key
  // (date, time, type) is copied verbatim.
  function bySortKey(a, b) {
    const ka = sortKey(a), kb = sortKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  }
  function sortedItems(trip) { return [...trip.items].sort(bySortKey); }

  // ---------- manual order inside a tie ----------
  // Two items TIE when nothing chronological separates them: the same date and
  // the same clock time, "no time at all" included. Those, and only those, may
  // be dragged past one another, which is what keeps a manual order from ever
  // claiming a 09:00 museum happens after a 14:00 train.
  //
  // Stays are out of every group. Their rows are drawn at ASSUMED check-in and
  // check-out positions rather than at a time anybody typed (see
  // ASSUMED_CHECKIN_TIME), and the same booking appears twice in a day, so
  // "above this row" would not name one place in the data to store.
  const tieKey = it => `${it.startDate}|${it.startTime || (itemDaypart(it) ? '~' + itemDaypart(it) : '')}`;
  const tieEligible = it => !!it && !isStay(it) && isIsoDate(it.startDate);

  // Every tie of two or more, keyed by date|time, each in the order it renders.
  function tieGroups(items) {
    const map = new Map();
    for (const it of (items || [])) {
      if (!tieEligible(it)) continue;
      const k = tieKey(it);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(it);
    }
    for (const [k, list] of map) {
      if (list.length < 2) map.delete(k);
      else list.sort(bySortKey);
    }
    return map;
  }

  // Which rows may carry a drag handle: a lone item has nothing to be ordered
  // against, so it gets none and the view renders exactly as it did before.
  function reorderableIds(items) {
    const out = new Set();
    for (const list of tieGroups(items).values()) for (const it of list) out.add(it.id);
    return out;
  }

  // The group one item belongs to, in render order; [] when it ties with nobody.
  function tieGroupOf(items, id) {
    for (const list of tieGroups(items).values()) {
      if (list.some(it => it.id === id)) return list;
    }
    return [];
  }

  // Writes 0..n-1 onto `ids` in the order given (what a drop or an arrow key
  // just decided) and then tidies every group, so the caller stores one edit
  // rather than one per row. Mutates in place, like applyDayShift; answers
  // whether anything actually changed, so a drop back where it started is not
  // filed as an undo step.
  function applyManualOrder(items, ids) {
    const byId = new Map((items || []).map(it => [it.id, it]));
    let changed = false;
    (Array.isArray(ids) ? ids : []).forEach((id, i) => {
      const it = byId.get(id);
      if (!it || !tieEligible(it) || it.order === i) return;
      it.order = i;
      changed = true;
    });
    return normalizeOrders(items) || changed;
  }

  // Housekeeping after an add, a delete or a date change: a group that has been
  // ordered is renumbered 0..n-1 so the numbers stay small and gap-free, a group
  // nobody has touched keeps no `order` key at all, and an item left with nobody
  // to tie with loses the field entirely rather than carrying a dead number into
  // an export or a share link.
  function normalizeOrders(items) {
    const list = items || [];
    let changed = false;
    const grouped = new Set();
    for (const g of tieGroups(list).values()) {
      const ordered = g.some(it => Number.isInteger(it.order));
      g.forEach((it, i) => {
        grouped.add(it.id);
        if (!ordered || it.order === i) return;
        it.order = i;
        changed = true;
      });
    }
    for (const it of list) {
      if (!grouped.has(it.id) && it.order !== undefined) { delete it.order; changed = true; }
    }
    return changed;
  }

  // The keyboard half of the drag: one step up or down inside the item's own
  // tie. False when there is nowhere to go (top of the group, bottom of it, or
  // an item that ties with nobody), which is also the answer that stops a
  // pointless save.
  function moveInTie(items, id, delta) {
    const group = tieGroupOf(items, id);
    const from = group.findIndex(it => it.id === id);
    if (from < 0) return false;
    const to = from + delta;
    if (to < 0 || to >= group.length) return false;
    const ids = group.map(it => it.id);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    return applyManualOrder(items, ids);
  }

  // consecutive stays in different places = a travel leg for the route helper
  function tripLegs(trip) {
    const stays = sortedItems(trip).filter(it => isStay(it) && it.status !== 'cancelled' && (it.location || '').trim());
    const legs = [];
    for (let i = 1; i < stays.length; i++) {
      const from = stays[i - 1], to = stays[i];
      if (from.location.trim().toLowerCase() !== to.location.trim().toLowerCase()) {
        legs.push({ from: from.location.trim(), to: to.location.trim(), toId: to.id, date: to.startDate || '' });
      }
    }
    return legs;
  }

  // ---------- validation ----------
  function validateItem(it) {
    const errs = {};
    if (!it.title || !it.title.trim()) errs.title = true;
    if (!isIsoDate(it.startDate)) errs.start = true;
    if (isStay(it)) {
      if (!isIsoDate(it.endDate)) errs.end = 'Check-out date is required for a stay.';
      else if (!errs.start && diffDays(it.startDate, it.endDate) <= 0) errs.end = 'Check-out must be after check-in.';
    } else if (it.endDate) {
      // Arrival may be the SAME day even with an "earlier" local time
      // (timezones), but never a day before departure.
      if (!isIsoDate(it.endDate)) errs.end = 'Arrival date is invalid.';
      else if (!errs.start && diffDays(it.startDate, it.endDate) < 0) errs.end = 'Arrival cannot be before departure.';
    }
    // A NEGATIVE cost is legal: it is a refund or a credit (a cancelled hotel
    // that was refunded, a partial credit, a share of a bill somebody paid
    // back). Only a value that is not a finite number is an error, because that
    // is the one thing no total can be built from.
    if (it.cost != null && it.cost !== '' && !Number.isFinite(Number(it.cost))) errs.cost = true;
    // A booking deadline only means anything BEFORE the thing it books happens,
    // so a Book-by date after the item's own date is a typo, caught here the
    // same way check-out-before-check-in is. With no item date there is nothing
    // to bound it against, so nothing is claimed.
    if (isIsoDate(it.bookBy) && isIsoDate(it.startDate) && diffDays(it.bookBy, it.startDate) < 0) {
      errs.bookBy = 'Book by must be on or before the item date.';
    }
    return errs;
  }

  // The end an activity, a meal or a note carries with no field on the form to
  // show it (imported, shared, from the assistant). An edit that moves the
  // start moves that end with it, keeping the length, so a 30-minute slot moved
  // to 19:00 ends at 19:30 rather than reading "7:00 PM -> 6:30 PM". With no
  // length to keep, the end date moves by the same days and a clock that would
  // now end before the start is dropped. An unmoved start keeps the end as is.
  function carryHiddenEnd(prev, next) {
    const endDate = prev.endDate || '', endTime = prev.endTime || '';
    const kept = { endDate, endTime };
    if (!endDate && !endTime) return kept;
    if (prev.startDate === next.startDate && (prev.startTime || '') === (next.startTime || '')) return kept;
    if (!isIsoDate(prev.startDate) || !isIsoDate(next.startDate) || (endDate && !isIsoDate(endDate))) return kept;
    const s0 = agendaMin(prev.startTime), s1 = agendaMin(next.startTime), e0 = agendaMin(endTime);
    if (s0 != null && s1 != null && e0 != null) {
      const len = (endDate ? diffDays(prev.startDate, endDate) : 0) * 1440 + e0 - s0;
      if (len >= 0) {
        const at = s1 + len, days = Math.floor(at / 1440), m = at % 1440;
        const clock = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        return { endDate: endDate || days ? addDays(next.startDate, days) : '', endTime: clock };
      }
    }
    const movedDate = endDate ? addDays(endDate, diffDays(prev.startDate, next.startDate)) : '';
    const sameDay = !movedDate || movedDate === next.startDate;
    return { endDate: movedDate, endTime: e0 != null && s1 != null && sameDay && e0 < s1 ? '' : endTime };
  }

  // ---------- night coverage ----------
  // `tripStart` is optional and only used when there is no stay to measure
  // from. Without it this answered [] for a trip with NO stay at all, which
  // reads as "every night is covered" on the one trip where nothing is: the
  // strip stayed hidden and the panel said None while the summary chip counted
  // "0 of 4 nights booked". Callers that ask a different question (the stay
  // prefills, which have their own no-stay branches) pass nothing and keep the
  // old answer.
  function coverageGaps(stays, tripEnd, travel = [], tripStart = '') {
    if (!stays.length && !isIsoDate(tripStart)) return [];
    const first = stays.length
      ? stays.reduce((m, s) => s.startDate < m ? s.startDate : m, stays[0].startDate)
      : tripStart;
    let last = stays.length
      ? stays.reduce((m, s) => s.endDate > m ? s.endDate : m, stays[0].endDate)
      : tripStart;
    const horizon = addDays(first, MAX_TRIP_DAYS);
    // A trip end past the render horizon is a mistyped date, not a real end:
    // the far-future-date error already names that item. Stretching coverage to
    // it (even clamped to the horizon) would claim hundreds of uncovered nights
    // for a trip that is a few days long, so those nights are not reported at
    // all and only the gaps between real stays are.
    if (tripEnd && isIsoDate(tripEnd) && tripEnd > last && tripEnd <= horizon) last = tripEnd;
    if (last <= first) return [];
    if (last > horizon) last = horizon;
    const covered = new Set();
    for (const s of [...stays, ...travel]) {
      for (let d = s.startDate, n = 0; d < s.endDate && n < MAX_TRIP_DAYS; d = addDays(d, 1), n++) covered.add(d);
    }
    const gaps = [];
    let run = null;
    for (let d = first; d < last; d = addDays(d, 1)) {
      if (!covered.has(d)) {
        if (!run) run = { start: d, end: d };
        run.end = d;
      } else if (run) {
        gaps.push(finishGap(run)); run = null;
      }
    }
    if (run) gaps.push(finishGap(run));
    return gaps;
  }
  function finishGap(run) {
    const nightsCount = diffDays(run.start, run.end) + 1;
    return { start: run.start, end: addDays(run.end, 1), nights: nightsCount };
  }

  // What the Add-item form opens on when a "no stay covers these nights"
  // warning offers to fill the hole itself: a stay spanning EXACTLY the range
  // coverageGaps reported, check-in on the first uncovered night and check-out
  // the morning after the last one. The dialog and the warning that opened it
  // therefore read the same range by construction rather than by agreement.
  //
  // `items` is optional and only adds the CITY: the hole is on a known night, so
  // the itinerary already knows where the traveller is standing on it (see
  // newItemCity). Callers that do not pass it get exactly the old shape.
  function stayPrefillForGap(gap, items) {
    if (!gap || !isIsoDate(gap.start) || !isIsoDate(gap.end)) return null;
    const nightsCount = diffDays(gap.start, gap.end);
    if (nightsCount <= 0) return null;
    const pre = { type: 'stay', startDate: gap.start, endDate: gap.end, nights: nightsCount };
    if (items) {
      const where = newItemCity(items, gap.start);
      if (where.city) pre.location = where.city;
    }
    return pre;
  }

  // The first contiguous uncovered range, i.e. the one the topmost gap warning
  // is about. coverageGaps walks the calendar forwards, so [0] is the earliest.
  function firstStayPrefill(gaps, items) {
    return stayPrefillForGap((Array.isArray(gaps) ? gaps : [])[0], items);
  }

  // ---------- derived totals ----------
  function tripStats(trip) {
    const items = trip.items.filter(it => it.status !== 'cancelled');
    const dated = items.filter(it => isIsoDate(it.startDate));
    let start = null, end = null;
    for (const it of dated) {
      if (!start || it.startDate < start) start = it.startDate;
      const itemEnd = isIsoDate(it.endDate) && it.endDate > it.startDate ? it.endDate : it.startDate;
      if (!end || itemEnd > end) end = itemEnd;
    }
    const confirmed = items.filter(it => it.status === 'booked' && it.cost != null && it.cost !== '')
      .reduce((s, it) => s + Number(it.cost), 0);
    const planned = items.filter(it => countsTowardPlan(it) && it.cost != null && it.cost !== '')
      .reduce((s, it) => s + Number(it.cost), 0);
    // A night counts as booked when ANY booked item spans it: a hotel stay
    // or an overnight flight/train (the plane is that night's bed). A Set
    // dedupes nights covered by both (e.g. a red-eye landing mid-stay).
    // `local` is excluded for the same reason it is not transit: a taxi is
    // never somewhere you slept.
    const bookedSpans = items.filter(it => it.status === 'booked' && (isStay(it) || isTransitType(it)) && isIsoDate(it.startDate) && isIsoDate(it.endDate) && diffDays(it.startDate, it.endDate) > 0);
    // start/end stay honest so the issues list can name the far-out date; every
    // per-day view walks renderStart..renderEnd instead and says it was capped.
    //
    // The rendered span is anchored on the CLUSTER, never on the earliest date:
    // anchoring on the earliest item meant one activity typed a year early
    // became the trip, every correct item was flagged "far outside", and Days
    // and the strip rendered 400 days from the typo (2026-08-22 audit, D3).
    // The cluster is the largest run of items whose consecutive start dates sit
    // within MAX_TRIP_DAYS of each other; a tie goes to the earlier run, which
    // is exactly the old behaviour for two lone items.
    let renderStart = start, renderEnd = end, spanCapped = false;
    if (start && end && diffDays(start, end) + 1 > MAX_TRIP_DAYS) {
      const c = dateCluster(dated);
      renderStart = c.start;
      renderEnd = c.end;
      if (diffDays(renderStart, renderEnd) + 1 > MAX_TRIP_DAYS) renderEnd = addDays(renderStart, MAX_TRIP_DAYS - 1);
      spanCapped = true;
    }
    // Nights are counted over the window the views actually draw, so a trip
    // stretched by one mistyped date cannot report "3 of 804": totalTripNights
    // and bookedNights describe the same span the strip and Days show, which
    // for an uncapped trip is the whole trip exactly as before.
    const nightsFrom = renderStart, nightsTo = spanCapped ? renderEnd : end;
    const bookedNightSet = new Set();
    for (const it of bookedSpans) {
      for (let d = it.startDate, n = 0; d < it.endDate && n < MAX_TRIP_DAYS; d = addDays(d, 1), n++) {
        if (nightsFrom && (d < nightsFrom || d >= nightsTo)) continue;
        bookedNightSet.add(d);
      }
    }
    const bookedNights = bookedNightSet.size;
    const totalTripNights = nightsFrom && nightsTo ? diffDays(nightsFrom, nightsTo) : 0;
    return { start, end, renderStart, renderEnd, spanCapped, confirmed, planned, bookedNights, totalTripNights, count: items.length };
  }

  // The largest run of dated items whose consecutive start dates are never
  // more than MAX_TRIP_DAYS apart, as { start, end } where end is the latest
  // item end inside the run. Ties resolve to the earliest run.
  function dateCluster(dated) {
    const sorted = [...dated].sort((a, b) => (a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : 0));
    const itemEnd = it => (isIsoDate(it.endDate) && it.endDate > it.startDate ? it.endDate : it.startDate);
    let best = null, run = null;
    for (const it of sorted) {
      if (run && diffDays(run.last, it.startDate) <= MAX_TRIP_DAYS) {
        run.count++;
        run.last = it.startDate;
        if (itemEnd(it) > run.end) run.end = itemEnd(it);
      } else {
        run = { start: it.startDate, end: itemEnd(it), last: it.startDate, count: 1 };
        if (!best) best = run;
      }
      if (run.count > best.count) best = run;
    }
    return { start: best.start, end: best.end };
  }

  // Every other collision check in this app looks INSIDE one trip, so the one
  // way to be in two places at once - two saved trips booked over the same
  // days - was the one the app could not see. This compares the active trip's
  // overall span against every other saved trip's, one entry per trip that
  // shares at least one calendar DAY.
  //
  // A shared day, not a shared night: trips are compared on their span, so a
  // trip ending the 10th and one starting the 11th are adjacent and fine,
  // while ending and starting on the same day is a real conflict (you cannot
  // fly home and check in somewhere else on the same date without noticing).
  // A trip with no dated item has no computable span, so it neither triggers
  // this nor gets named by it, in either direction.
  function overlappingTrips(trips, activeId) {
    const all = (Array.isArray(trips) ? trips : []).filter(t => t && Array.isArray(t.items));
    const active = all.find(t => t.id === activeId);
    if (!active) return [];
    const mine = tripStats(active);
    if (!mine.start || !mine.end) return [];
    const out = [];
    for (const t of all) {
      if (t.id === activeId) continue;
      const s = tripStats(t);
      if (!s.start || !s.end) continue;
      if (s.start > mine.end || s.end < mine.start) continue;
      out.push({ id: t.id, name: t.name || '', start: s.start, end: s.end });
    }
    return out;
  }

  // ---------- route helper math ----------
  const ISLANDISH = /\b(koh?|ko|phi phi|railay|samui|lanta|tao|phangan|chang|lipe|similan|island|isla|beach)\b/i;

  // Islands with no fixed link (bridge or tunnel) to a mainland, by name. The
  // Thai resort regex above never caught Santorini, so Athens to Santorini was
  // offered a Recommended train (2026-08-22 audit, D5). Deliberately absent
  // because they DO have a road or rail link: Phuket, Penang, Skye, Oland,
  // Hokkaido, Key West, Singapore. Same-country legs are affected on purpose
  // here (the sea is the sea whichever flag is on both shores).
  const ISLAND_NAMES = /\b(santorini|thira|mykonos|crete|heraklion|chania|rhodes|corfu|naxos|paros|kos|zakynthos|zante|kefalonia|skiathos|hydra|aegina|lesbos|lesvos|samos|chios|capri|ischia|elba|sardinia|sicily|corsica|ibiza|mallorca|majorca|menorca|tenerife|gran canaria|lanzarote|fuerteventura|madeira|azores|bali|lombok|langkawi|jeju|okinawa|tasmania|hvar|brac|korcula|gozo|gotland|bornholm|isle of wight|orkney|shetland|mull|islay|arran|vancouver island|nantucket|martha's vineyard|hainan)\b/i;

  /**
   * Is this endpoint an island? By name (ISLANDISH, ISLAND_NAMES) or by what
   * the geocoder said it is (`kind`, Nominatim's addresstype/type, where
   * `island` is OSM's own place=island). Unknown answers false.
   */
  function isIslandPlace(text, kind) {
    const t = String(text || '');
    if (String(kind || '').toLowerCase() === 'island') return true;
    return ISLANDISH.test(t) || ISLAND_NAMES.test(t);
  }

  // The longest leg a ferry card is offered on. Beyond it a boat is at most a
  // local last hop the route distance says nothing about, and a 4,800 mi
  // Tokyo to Sydney "Ferry: varies" card was an invention.
  const FERRY_MAX_KM = 600;

  // COUNTRIES YOU CANNOT DRIVE OR TAKE A TRAIN OUT OF. Every one of these is an
  // island state or territory with no land border and no fixed link (bridge or
  // tunnel) to another country, so a leg between one of them and ANY other
  // country crosses water by definition.
  //
  // The place-name regex above only ever caught tropical resort islands, so
  // London to Dublin was offered a 5h 31m train and a 7h 14m drive across the
  // Irish Sea. Country codes are already on both endpoints (the geocoder
  // records them), which makes this the cheapest honest answer available
  // offline - no routing service, no new dependency.
  //
  // DELIBERATELY ABSENT, because they DO have a fixed link and their land modes
  // are real: GB (Channel Tunnel), SG (Johor causeway), BH (King Fahd
  // Causeway), HK and MO (land to CN). Same-country legs are never affected, so
  // Tokyo to Kyoto keeps its Shinkansen and Sydney to Melbourne keeps its road.
  const NO_LAND_LINK = new Set([
    'IE', 'IS', 'JP', 'TW', 'PH', 'LK', 'MG', 'MT', 'CY', 'CU', 'JM',
    'NZ', 'AU', 'FJ', 'MU', 'MV', 'BS', 'BB', 'TT', 'IM', 'JE', 'GG',
    'KY', 'SC', 'BM', 'GL',
  ]);

  /**
   * Does this leg have to cross water? True only when we can SAY so: two known,
   * different countries, at least one of which has no land way out. Unknown
   * country codes answer false, which leaves the modes exactly as they were -
   * an unverifiable leg is not a sea crossing, it is an unknown.
   */
  function seaCrossing(fromCc, toCc) {
    const a = String(fromCc || '').toUpperCase();
    const b = String(toCc || '').toUpperCase();
    if (!a || !b || a === b) return false;
    return NO_LAND_LINK.has(a) || NO_LAND_LINK.has(b);
  }

  // Countries with an operating high-speed rail network (>=250 km/h lines).
  // Gates the "fast rail roughly halves this" note on the train option.
  const HSR_COUNTRIES = new Set([
    'JP', 'CN', 'KR', 'TW', 'ID', 'UZ', 'SA', 'TR', 'MA', 'RU',
    'FR', 'DE', 'ES', 'IT', 'GB', 'BE', 'NL', 'AT', 'CH', 'US',
  ]);
  const hasFastRail = cc => HSR_COUNTRIES.has(String(cc || '').toUpperCase());

  function distKm(a, b) {
    const rad = x => x * Math.PI / 180;
    const R = 6371;
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.asin(Math.sqrt(h));
  }

  function flagEmoji(cc) {
    if (!cc || !/^[A-Z]{2}$/.test(cc)) return '📍';
    return String.fromCodePoint(...[...cc].map(c => 127397 + c.charCodeAt(0)));
  }

  function compass(a, b) {
    const rad = x => x * Math.PI / 180;
    const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
    const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
    const deg = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(deg / 45) % 8];
  }

  function fmtDur(min) {
    min = Math.round(min);
    if (min < 60) return `${min}m`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h}h ${m}m` : `${h}h`;
  }

  // ---------- route money and emissions: COMPUTED, never looked up ----------
  // Every figure the route modal shows is derived here from the distance and
  // the mode. Nothing is a remembered fare and nothing is a timetable, so no
  // number in this file can go stale and end up quoted as a price. They are
  // ranges on purpose: they exist to sanity-check a plan, not to book one.
  //
  // Bands are round numbers chosen to bracket ordinary economy travel in 2026
  // USD: fuel around 1.10-1.80 per litre at 7 L/100km, rail and coach per-km
  // bands in the shape of published operator fare tables, air as a fixed cost
  // plus a per-km band. Wide rather than precise.
  const round5 = n => Math.max(5, Math.round(n / 5) * 5);

  // `per` says WHAT the money buys: driving costs are per car (fuel plus
  // tolls, split however many people are in it), everything else per person.
  // Rendering must carry that distinction or a full car looks expensive.
  function modeCost(key, km, fastRail) {
    if (!(km > 0)) return null;
    const ground = km * 1.25;
    if (key === 'rail') {
      const f = fastRail ? 1.5 : 1;
      return { lo: round5((5 + ground * 0.09) * f), hi: round5((5 + ground * 0.15) * f), per: 'person' };
    }
    if (key === 'bus') return { lo: round5(3 + ground * 0.035), hi: round5(3 + ground * 0.075), per: 'person' };
    if (key === 'drive') {
      // tolls only start mattering once a leg leaves the metro area
      const tollLo = ground > 150 ? 0.02 : 0, tollHi = ground > 150 ? 0.06 : 0.01;
      return { lo: round5(ground * (0.077 + tollLo)), hi: round5(ground * (0.126 + tollHi)), per: 'car' };
    }
    if (key === 'air') return { lo: round5(35 + km * 0.045), hi: round5(60 + km * 0.13), per: 'person' };
    // A ferry on a long route is only the LAST leg, so the route distance says
    // nothing about its fare: priced only when the boat plausibly IS the trip.
    if (key === 'ferry') return km <= 120 ? { lo: round5(8 + km * 0.15), hi: round5(8 + km * 0.35), per: 'person' } : null;
    return null;
  }

  // Emission factors: UK DEFRA/BEIS greenhouse gas conversion factors for
  // company reporting, 2023 set (the usual public reference). Average petrol
  // car 0.170 per VEHICLE-km; national rail 0.035, coach 0.027 and
  // foot-passenger ferry 0.019 per passenger-km; short-haul flight 0.151 per
  // passenger-km. The flight adds a fixed 60 kg take-off and landing
  // allowance, which is what makes a few-hundred-km hop land near DEFRA's much
  // higher domestic-flight factor (0.246) while staying monotonic in distance.
  const CO2_PER_KM = { rail: 0.035, bus: 0.027, drive: 0.170, ferry: 0.019, air: 0.151 };
  function modeCo2(key, km) {
    if (!(km > 0)) return null;
    const ground = km * 1.25;
    let kg;
    if (key === 'air') kg = CO2_PER_KM.air * km + 60;
    else if (key === 'ferry') kg = km <= 120 ? CO2_PER_KM.ferry * km : null;
    else if (CO2_PER_KM[key]) kg = CO2_PER_KM[key] * ground;
    else return null;
    if (kg == null) return null;
    return { kg: kg >= 50 ? round5(kg) : Math.max(1, Math.round(kg)), per: key === 'drive' ? 'car' : 'person' };
  }

  // Rough door-to-door options by straight-line distance. Real routes are
  // longer than the crow flies, so pad ground modes by ~25%.
  // `cmpMin` is the number badges compare, not the number shown: a flight's
  // headline is air time, but choosing between a plane and a train is only
  // honest once the two to three hours of airport are back in.
  function modeOptions(km, island, fastRail) {
    // Two geocodes on the same point (Paris vs "Paris, France") are not a
    // journey: nothing to offer rather than a 0m walk heading north.
    if (!(km >= 0.1)) return [];
    const ferry = island && km <= FERRY_MAX_KM;
    const ground = km * 1.25;
    const rows = [];
    const add = (key, i, name, durMin, note, extra) => rows.push(Object.assign({
      key, i, name, durMin,
      dur: durMin == null ? 'varies' : `~${fmtDur(durMin)}`,
      cmpMin: durMin, note,
      cost: modeCost(key, km, fastRail), co2: modeCo2(key, km),
    }, extra));
    if (km < 8) add('walk', '🚶', 'Walk', ground * 12, 'or minutes in a taxi', { dur: fmtDur(ground * 12) });
    if (km >= 2 && km < 60) add('local', '🚕', 'Taxi / local transit', ground / 40 * 60, 'metro, city bus or rideshare');
    if (km >= 40 && km < 1200 && !island) {
      add('rail', '🚆', 'Train', ground / (fastRail ? 190 : 105) * 60,
        fastRail
          ? 'high-speed line (Shinkansen / TGV / ICE class), city centre to city centre'
          // "where rail exists" was too quiet to carry the weight it had: the
          // card still printed a confident duration and a fare for city pairs
          // with no through railway at all (Lima to Cusco). The note now says
          // plainly that neither the line nor the time is confirmed.
          : 'only if a through line runs - this time is estimated from distance, not a timetable',
        // nothing confirms a line exists, so routeBadges never calls it Recommended
        fastRail ? undefined : { unverified: true });
    }
    // On a leg that crosses water these two are still REAL - you drive onto a
    // ferry - but the time here is road time only. Saying so is the difference
    // between a useful option and a 7h 14m "drive" from London to Dublin that
    // quietly leaves out the Irish Sea.
    if (km >= 40 && km < 900) {
      add('drive', '🚗', 'Drive', ground / 80 * 60, island
        ? 'needs a ferry crossing, which is NOT in this time - check sailings first'
        : 'your own pace, and stops wherever you like');
    }
    if (km >= 40 && km < 900) {
      add('bus', '🚌', 'Bus', ground / 70 * 60, island
        ? 'goes by ferry, which is NOT in this time - check sailings first'
        : (km >= 400 ? 'usually the cheapest option, and often overnight on a leg this long' : 'usually the cheapest option'));
    }
    // an island hop is flown from a shorter distance than a land leg: with no
    // road there is no 200 km drive to compete with the plane
    if (km >= 250 || (island && km >= 150)) {
      add('air', '✈️', 'Flight', km / 750 * 60 + 35, 'add 2 to 3 hours for airports and check-in',
        { dur: `~${fmtDur(km / 750 * 60 + 35)} in the air`, cmpMin: km / 750 * 60 + 35 + 150 });
    }
    if (ferry) {
      const hop = km <= 120 ? km / 35 * 60 : null;
      add('ferry', '⛴️', 'Ferry', hop, 'island legs end on a boat; combined bus and boat tickets are common');
    }
    return rows.slice(0, 5);
  }

  // ---------- badges: DERIVED from the numbers above, never hardcoded ----------
  // Only options with a computed cost compete: a walk or a metro ride has no
  // comparable fare, so it gets no badge rather than a made-up one. Ties go to
  // the first option in list order (ground before air), so each badge is
  // awarded exactly once and the result is stable.
  // Recommended = the best balance of time and money rather than either
  // extreme: time and cost midpoint are each normalised across the comparable
  // options and scored 60/40 in favour of time. The one exception is an island
  // route, where the ferry is recommended outright because the boat leg cannot
  // be skipped whatever else you do.
  // A card shows at most 2 badges, in this priority order.
  const BADGE_ORDER = ['recommended', 'fastest', 'cheapest', 'greenest'];
  const BADGE_LABELS = {
    recommended: { label: 'Recommended', title: 'Quickest option that does not cost much more than the cheapest' },
    fastest: { label: 'Fastest', title: 'Shortest estimated door-to-door time' },
    cheapest: { label: 'Cheapest', title: 'Lowest estimated cost range' },
    greenest: { label: 'Lowest emissions', title: 'Lowest estimated CO2 for this distance' },
  };
  const MAX_BADGES = 2;

  function routeBadges(options, ctx) {
    const out = {};
    const rank = [];
    const cand = (options || []).filter(o => o.cost);
    if (!cand.length) return out;
    const mid = o => (o.cost.lo + o.cost.hi) / 2;
    const best = (list, val) => list.reduce((b, o) => (b == null || val(o) < val(b) ? o : b), null);
    const timed = cand.filter(o => o.cmpMin != null);
    const green = cand.filter(o => o.co2);
    rank.push(['fastest', best(timed, o => o.cmpMin)]);
    rank.push(['cheapest', best(cand, mid)]);
    rank.push(['greenest', best(green, o => o.co2.kg)]);
    const norm = (v, lo, hi) => (hi > lo ? (v - lo) / (hi - lo) : 0);
    const span = vals => [Math.min(...vals), Math.max(...vals)];
    let recommended = null;
    // A card whose service is not known to exist (a train on a pair with no
    // confirmed through line) competes for Fastest and Cheapest on its
    // estimate, but is never the recommendation.
    const verified = timed.filter(o => !o.unverified);
    if (verified.length) {
      const [tLo, tHi] = span(verified.map(o => o.cmpMin));
      const [cLo, cHi] = span(verified.map(mid));
      recommended = best(verified, o => 0.6 * norm(o.cmpMin, tLo, tHi) + 0.4 * norm(mid(o), cLo, cHi));
    }
    if (ctx && ctx.island) recommended = cand.find(o => o.key === 'ferry') || recommended;
    rank.push(['recommended', recommended]);
    for (const [id, opt] of rank) {
      if (!opt) continue;
      (out[opt.key] = out[opt.key] || []).push(id);
    }
    for (const key of Object.keys(out)) {
      out[key] = BADGE_ORDER.filter(id => out[key].includes(id)).slice(0, MAX_BADGES)
        .map(id => Object.assign({ id }, BADGE_LABELS[id]));
    }
    return out;
  }

  // ---------- curated corridor facts: STRUCTURAL only ----------
  // What service exists on a famous corridor, checked against the operators'
  // own sites on 2026-07-19 (JR Central, State Railway of Thailand, Eurostar,
  // SNCF, Deutsche Bahn, Renfe, Trenitalia, Amtrak, Korail).
  // HARD RULE: no fare, no currency and no clock time may ever enter this
  // table. All money is computed from distance, so a stale entry here can only
  // ever be structurally wrong; it can never quote a wrong price.
  const CORRIDORS = [
    {
      a: ['tokyo'], b: ['kyoto', 'osaka', 'nagoya'],
      tip: 'The Tokaido Shinkansen runs this corridor directly, so you can turn up and take the next train.',
      frequency: 'Departures every 10 to 15 minutes through the day',
      flags: ['high-speed', 'direct', 'unreserved'],
    },
    {
      a: ['seoul'], b: ['busan', 'daegu'],
      tip: 'KTX runs the length of this corridor on a dedicated high-speed line.',
      frequency: 'Departures every 10 to 30 minutes',
      flags: ['high-speed', 'direct'],
    },
    {
      a: ['bangkok'], b: ['phuket', 'krabi'],
      tip: 'There is no through train down here. Flying is usually both the fastest and the best value, and the bus is a long overnight haul.',
      flags: ['no-rail', 'overnight-bus'],
    },
    {
      a: ['bangkok'], b: ['chiang mai'],
      tip: 'Sleeper trains run this line overnight, which saves a hotel night.',
      frequency: 'A handful of departures a day',
      flags: ['direct', 'overnight-rail', 'reservation'],
    },
    {
      a: ['london'], b: ['paris', 'brussels', 'amsterdam', 'rotterdam', 'lille'],
      tip: 'Eurostar runs city centre to city centre under the Channel, but you clear border control before boarding, so allow extra time at the station.',
      frequency: 'Roughly hourly',
      flags: ['high-speed', 'direct', 'reservation-required', 'border'],
    },
    {
      a: ['paris'], b: ['lyon', 'marseille', 'bordeaux', 'avignon'],
      tip: 'TGV services run on dedicated high-speed line for most of the way.',
      frequency: 'Departures every 30 to 60 minutes at peak',
      flags: ['high-speed', 'direct', 'reservation-required'],
    },
    {
      a: ['berlin'], b: ['munich', 'münchen', 'hamburg', 'frankfurt', 'cologne', 'köln'],
      tip: 'ICE services link these cities directly on Deutsche Bahn.',
      frequency: 'Roughly hourly',
      flags: ['high-speed', 'direct', 'reservation'],
    },
    {
      a: ['madrid'], b: ['barcelona', 'seville', 'sevilla', 'valencia', 'malaga', 'málaga'],
      tip: 'AVE high-speed services run this corridor with every seat reserved.',
      frequency: 'Departures every 30 to 60 minutes at peak',
      flags: ['high-speed', 'direct', 'reservation-required'],
    },
    {
      a: ['rome', 'roma'], b: ['florence', 'firenze', 'milan', 'milano', 'naples', 'napoli'],
      tip: 'Two operators (Trenitalia and Italo) run high-speed trains on this line, which is worth comparing.',
      frequency: 'Departures every 15 to 30 minutes',
      flags: ['high-speed', 'direct', 'reservation-required'],
    },
    {
      a: ['new york'], b: ['washington', 'boston', 'philadelphia'],
      tip: 'Amtrak runs the Northeast Corridor city centre to city centre, which usually beats flying once airports are counted.',
      frequency: 'Roughly hourly',
      flags: ['direct', 'reservation-required'],
    },
  ];

  const FLAG_LABELS = {
    'high-speed': { i: '🚄', text: 'High-speed rail on this corridor' },
    'direct': { i: '➡️', text: 'Direct service, no transfer needed' },
    'unreserved': { i: '🎫', text: 'Unreserved cars run too, so a reservation is optional' },
    'reservation': { i: '🎟️', text: 'Booking ahead is recommended' },
    'reservation-required': { i: '🎟️', text: 'Every seat is reserved, so book ahead' },
    'overnight-rail': { i: '🌙', text: 'Overnight sleeper service available' },
    'overnight-bus': { i: '🌙', text: 'Overnight bus service available' },
    'no-rail': { i: '🚫', text: 'No through rail link' },
    'border': { i: '🛂', text: 'Border control on this journey' },
    'ferry': { i: '⛴️', text: 'A boat covers the last leg' },
    'airport': { i: '🛫', text: 'Flying means two airport transfers on top of the air time' },
  };

  const hasWord = (text, word) => new RegExp(`(^|[^\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}]|$)`, 'iu').test(text);
  const matchesAny = (text, list) => list.some(w => hasWord(text, w));

  // The corridor entry for a pair, either direction, or null. Unknown routes
  // are the normal case and produce nothing: no invented frequency, no guessed
  // transfer count.
  function corridorFacts(fromText, toText) {
    const f = String(fromText || ''), t = String(toText || '');
    if (!f || !t) return null;
    for (const c of CORRIDORS) {
      if ((matchesAny(f, c.a) && matchesAny(t, c.b)) || (matchesAny(t, c.a) && matchesAny(f, c.b))) return c;
    }
    return null;
  }

  // Structural flags shown under the cards: the curated ones for this corridor
  // plus the few a heuristic really can know (a boat is needed, a border is
  // crossed, a flight means airports). Anything else is absent.
  function routeFlags(ctx) {
    const { fromText, toText, island, international, km } = ctx;
    const ids = [];
    const c = corridorFacts(fromText, toText);
    if (c) ids.push(...c.flags);
    if (island && km <= FERRY_MAX_KM) ids.push('ferry');
    if (international) ids.push('border');
    if (km >= 250) ids.push('airport');
    const seen = new Set();
    const out = [];
    for (const id of ids) {
      if (seen.has(id) || !FLAG_LABELS[id]) continue;
      seen.add(id);
      out.push(Object.assign({ id }, FLAG_LABELS[id]));
    }
    if (c && c.frequency) out.unshift({ id: 'frequency', i: '⏱️', text: c.frequency });
    return out;
  }

  // Route tips: the curated corridor line first, then the generic ones that
  // follow from geometry alone. A route we know nothing structural about
  // returns an empty list.
  function routeTips(ctx) {
    const { fromText, toText, island, km } = ctx;
    const tips = [];
    const c = corridorFacts(fromText, toText);
    if (c) tips.push({ id: 'corridor', text: c.tip });
    if (island && km <= FERRY_MAX_KM) tips.push({ id: 'island', text: 'Boats stop running earlier than you expect, so check the last sailing before committing to a late arrival.' });
    if (km >= 400 && km < 900) tips.push({ id: 'long-drive', text: 'Driving this far buys flexibility and stops on the way, but budget for tolls as well as fuel.' });
    return tips;
  }

  // ---------- external links: DETERMINISTIC, no estimation ----------
  // A country code and a mode pick a fixed official site. Rome2Rio is always
  // last and is labelled as a discovery tool: it is good at showing WHICH
  // operators run a route, so it sits under the official sites, never instead
  // of them.
  const RAIL_SITES = {
    JP: { label: 'JR Central Smart EX', url: 'https://smart-ex.jp/en/' },
    FR: { label: 'SNCF Connect', url: 'https://www.sncf-connect.com/en-en/' },
    DE: { label: 'Deutsche Bahn', url: 'https://int.bahn.de/en' },
    GB: { label: 'National Rail', url: 'https://www.nationalrail.co.uk/' },
  };
  // Trainline sells tickets across these markets, so it is the fallback rail
  // link for a European route with no national operator entry above.
  const TRAINLINE_CC = new Set([
    'AT', 'BE', 'CH', 'CZ', 'DK', 'ES', 'FI', 'GB', 'IE', 'IT', 'LU', 'NL',
    'NO', 'PL', 'PT', 'SE', 'SK', 'FR', 'DE',
  ]);

  function routeLinks(ctx) {
    const { from, to, date, fromCc, toCc, island, km } = ctx || {};
    const f = String(from || '').trim(), t = String(to || '').trim();
    if (!f || !t) return [];
    const enc = encodeURIComponent;
    const links = [];
    const cc = String(fromCc || '').toUpperCase(), cc2 = String(toCc || '').toUpperCase();
    // rail links only where a train could actually run: a flight-only route
    // must not be handed a rail operator just because it lands in France
    const railable = !island && (km == null || (km >= 40 && km < 1200));
    const rail = railable ? (RAIL_SITES[cc] || RAIL_SITES[cc2]) : null;
    if (rail) links.push({ id: 'rail', mode: 'rail', i: '🚆', label: rail.label, url: rail.url, official: true });
    if (railable && !rail && (TRAINLINE_CC.has(cc) || TRAINLINE_CC.has(cc2))) {
      links.push({ id: 'trainline', mode: 'rail', i: '🚆', label: 'Trainline', url: 'https://www.thetrainline.com/' });
    }
    if (island) links.push({ id: 'ferry', mode: 'ferry', i: '⛴️', label: 'Direct Ferries', url: 'https://www.directferries.com/' });
    if (km == null || (km >= 40 && km < 900)) {
      links.push({ id: 'bus', mode: 'bus', i: '🚌', label: 'Busbud', url: 'https://www.busbud.com/en' });
    }
    if (km == null || km >= 250) {
      links.push({
        id: 'fly', mode: 'air', i: '✈️', label: 'Google Flights',
        url: `https://www.google.com/travel/flights?q=${enc(`Flights from ${f} to ${t}` + (date ? ` on ${date}` : ''))}`,
      });
    }
    links.push({ id: 'transit', mode: 'local', i: '🚇', label: 'Google transit', url: `https://www.google.com/maps/dir/?api=1&origin=${enc(f)}&destination=${enc(t)}&travelmode=transit` });
    links.push({ id: 'drive', mode: 'drive', i: '🚗', label: 'Google driving', url: `https://www.google.com/maps/dir/?api=1&origin=${enc(f)}&destination=${enc(t)}&travelmode=driving` });
    links.push({ id: 'r2r', mode: 'any', i: '🌐', label: 'Rome2Rio', url: `https://www.rome2rio.com/map/${enc(f)}/${enc(t)}`, discovery: true });
    return links;
  }

  // What a card's action button opens: the best link for that mode, falling
  // back to Rome2Rio, which covers every mode.
  const MODE_ACTION = {
    rail: 'View schedules', air: 'Find flights', drive: 'Open in Maps',
    bus: 'Find buses', ferry: 'Find ferries', local: 'Open in Maps', walk: 'Open in Maps',
  };
  function modeLink(key, links) {
    const byMode = (links || []).filter(l => l.mode === key);
    const pick = byMode.find(l => l.official) || byMode[0]
      || (key === 'walk' || key === 'local' ? (links || []).find(l => l.id === 'transit') : null)
      || (links || []).find(l => l.id === 'r2r');
    return pick ? { label: MODE_ACTION[key] || 'Open', url: pick.url, site: pick.label } : null;
  }

  // The one honest line under the cards. Every claim in the modal is either
  // computed from distance or a structural fact; this says so in plain words.
  const ROUTE_HONESTY = 'Times, prices and CO2 here are estimates worked out from the distance between your two places, '
    + 'not schedules or quotes. Use them to sanity-check a plan, then open a booking site for real times and fares. '
    + 'Driving figures are per car, the rest are per person.';

  // ---------- location match confidence ----------
  // Pure, no DOM and no network: decides how far to trust a geocoder answer
  // from the evidence the geocoder itself returned, so the UI only offers
  // correction guidance when the match is genuinely uncertain.
  // `candidates` are normalized rows in rank order:
  //   { name, cc, country, state, importance, kind }
  // Returns 'confident' | 'ambiguous' | 'low' | 'failed'.
  const GEO_SETTLEMENT_KINDS = new Set([
    'city', 'town', 'village', 'hamlet', 'municipality', 'borough', 'suburb',
    'city_district', 'district', 'quarter', 'neighbourhood', 'locality',
    'county', 'state', 'province', 'region', 'administrative', 'island',
    'archipelago', 'country', 'place', 'boundary',
  ]);
  // Two candidates within this much importance of each other are real rivals:
  // importance is a 0..1 popularity score, and a famous namesake outranks its
  // small twin by tenths (Paris FR 0.86 vs Paris TX 0.45), while genuine
  // look-alikes (the Springfields) sit within a few hundredths.
  const GEO_RIVAL_GAP = 0.05;
  // Below this the top hit is usually a hamlet or a stray POI rather than the
  // settlement someone would plan a trip around.
  const GEO_WEAK_IMPORTANCE = 0.25;

  const geoKind = r => String((r && r.kind) || '').toLowerCase();

  // Did the traveller disambiguate the place themselves? A comma ("Paris,
  // Texas") or a trailing country/region token ("London Ontario") means the
  // answer was already narrowed by hand, so we do not second-guess it.
  function geoInputIsQualified(input, top) {
    const raw = String(input || '').trim();
    if (!raw) return false;
    if (/,\s*\S/.test(raw)) return true;
    const words = raw.toLowerCase().split(/\s+/);
    const tails = [words.slice(-1).join(' '), words.slice(-2).join(' ')];
    const own = String((top && top.name) || '').trim().toLowerCase();
    // A region whose name IS the place name ("San Jose" province, "New York"
    // state) is not a hint the traveller added: it is the city repeating.
    const hints = [top && top.country, top && top.state, top && top.cc]
      .map(v => String(v || '').trim().toLowerCase())
      .filter(v => v && v !== own);
    return tails.some(t => t && hints.includes(t));
  }

  function classifyGeoMatch(input, candidates) {
    const rows = (Array.isArray(candidates) ? candidates : []).filter(Boolean);
    if (!rows.length) return 'failed';
    const top = rows[0];
    if (!GEO_SETTLEMENT_KINDS.has(geoKind(top))) return 'low';
    if (geoInputIsQualified(input, top)) return 'confident';
    const topImp = Number(top.importance);
    const rivals = rows.slice(1).filter(r => {
      if (!GEO_SETTLEMENT_KINDS.has(geoKind(r))) return false;
      const imp = Number(r.importance);
      const close = !Number.isFinite(topImp) || !Number.isFinite(imp)
        || (topImp - imp) < GEO_RIVAL_GAP;
      const elsewhere = String(r.cc || '') !== String(top.cc || '')
        || String(r.state || '').toLowerCase() !== String(top.state || '').toLowerCase();
      return close && elsewhere;
    });
    if (rivals.length) return 'ambiguous';
    if (Number.isFinite(topImp) && topImp < GEO_WEAK_IMPORTANCE) return 'low';
    return 'confident';
  }

  // Worst level across the places on screen wins. An unknown level (a place
  // resolved before confidence was recorded) means we have no evidence at all,
  // so the whole line stays silent rather than warning without cause.
  const GEO_MATCH_RANK = { confident: 0, ambiguous: 1, low: 2, failed: 3 };
  const GEO_MATCH_TEXT = {
    confident: 'Matched to your locations',
    ambiguous: 'Not the places you meant? Add a country or region.',
    low: 'Please check these locations. Add a country or region for a more precise match.',
    failed: 'We could not find this location. Try adding a country or region.',
  };
  function geoMatchNote(levels) {
    const list = (Array.isArray(levels) ? levels : [levels]);
    if (!list.length || list.some(l => !(l in GEO_MATCH_RANK))) return '';
    const worst = list.reduce((a, b) => (GEO_MATCH_RANK[b] > GEO_MATCH_RANK[a] ? b : a));
    return GEO_MATCH_TEXT[worst] || '';
  }

  // ---------- place picker: city suggestions (Open-Meteo geocoding) ----------
  // Pure shaping and ranking for the city combobox. The fetch itself lives in
  // app.js; everything that decides WHICH rows a traveller sees, and in what
  // order, is here so the node suite can pin it.
  //
  // WHY NOT NOMINATIM, which the app already talks to: its usage policy
  // forbids autocomplete against the public instance outright. Open-Meteo's
  // geocoding endpoint is keyless, CORS-open, built for typeahead, and is
  // already the provider behind the climate strip, so it adds no new
  // dependency and no new attribution.

  // GeoNames feature codes. PPL* is "populated place", ADM* an administrative
  // division (a region someone can legitimately base a trip in). Everything
  // else the endpoint returns - heliports (AIRH), parks (PRK), stations - is
  // not a place you sleep, and a search for "Kyoto" surfaces three of them.
  const PLACE_FEATURE_RE = /^(PPL|ADM)/;

  // Diacritic-blind compare so "Koln" finds "Köln" and "Malaga" finds "Málaga".
  function foldPlace(s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().trim();
  }

  // Number(null) and Number('') are both 0, which is a REAL coordinate in the
  // Gulf of Guinea: a row with a missing latitude would otherwise pass every
  // finite check, seed the geocode cache from it and drop a map pin in the
  // ocean. Anything absent has to become NaN before it is tested.
  const numOrNaN = v => (v == null || v === '' ? NaN : Number(v));

  // Open-Meteo row -> the shape the picker renders and stores.
  // `label` is the disambiguated one-liner ("Paris, Texas, United States");
  // `value` is what lands in the field, and is deliberately the BARE name:
  // it is also the day-card chip and the weather-lookup key, and "Staying in
  // Paris, Texas, United States" reads badly on a card. The country the
  // traveller actually picked is preserved by seeding the geocode cache (see
  // rememberPickedPlace in app.js), not by bloating the stored string.
  function normalizePlaceRow(r) {
    if (!r || !r.name) return null;
    const region = String(r.admin1 || '').trim();
    const country = String(r.country || '').trim();
    const parts = [String(r.name).trim(), region, country].filter(Boolean);
    // "Tokyo, Tokyo, Japan" is noise: drop a region that just repeats the name.
    const deduped = parts.filter((p, i) => i === 0 || foldPlace(p) !== foldPlace(parts[0]));
    return {
      value: String(r.name).trim(),
      label: deduped.join(', '),
      detail: deduped.slice(1).join(', '),
      cc: String(r.country_code || '').toUpperCase(),
      country,
      region,
      lat: numOrNaN(r.latitude),
      lon: numOrNaN(r.longitude),
      population: Number(r.population) || 0,
      feature: String(r.feature_code || ''),
      id: r.id,
    };
  }

  // The administrative chain a Nominatim result (addressdetails=1) gives for a
  // place, most local first, without the name itself, the country or the
  // postcode: "Ao Nang" -> ["Mueang Krabi District", "Krabi Province"]. Kept
  // with the geocode so a place lookup can tell the server which larger areas
  // the traveller's city sits in (placeLookupFor, resolveAreaNames).
  const GEO_ADMIN_FIELDS = ['suburb', 'quarter', 'village', 'town', 'city', 'municipality',
    'county', 'state_district', 'state', 'province', 'region', 'island', 'archipelago'];
  function geoAdminNames(address, ownName) {
    const a = address && typeof address === 'object' ? address : {};
    const own = foldPlace(ownName);
    const out = [];
    for (const f of GEO_ADMIN_FIELDS) {
      const v = typeof a[f] === 'string' ? a[f].trim().slice(0, 80) : '';
      if (v && foldPlace(v) !== own && !out.some(x => foldPlace(x) === foldPlace(v))) out.push(v);
    }
    return out.slice(0, 8);
  }

  // In a TYPEAHEAD an exact match is weak evidence: the query is a half-typed
  // word, so "tok" matches the village of Tok, Alaska (pop 1,258) exactly and
  // Tokyo (pop 9.7M) only as a prefix. An earlier draft scored exactness far
  // above size and duly buried Tokyo below four hamlets. So POPULATION is the
  // dominant term here, and exactness is a strong tiebreak rather than a veto.
  // The log keeps it proportionate: a 20M city leads a 200k one by ~90 points,
  // not by 20 million.
  // The prefix bonus is deliberately modest for the same reason. The endpoint
  // resolves alternate and native names, and it hands back only the ENGLISH
  // one: "koln" comes back as "Cologne", which does not start with "koln" at
  // all. A prefix bonus big enough to be decisive therefore ranked Kolno,
  // Poland (pop 10k) above Cologne (pop 963k) on the traveller's behalf. Two
  // cities in a hundred hinge on these constants; they are tuned so that the
  // bigger place wins unless the smaller one is a materially better match.
  const PLACE_POP_WEIGHT = 50;
  const PLACE_PREFIX_BONUS = 80;
  const PLACE_EXACT_BONUS = 60;
  function placeScore(query, row) {
    const q = foldPlace(query);
    const name = foldPlace(row.value);
    let score = Math.log10(Math.max(0, row.population) + 1) * PLACE_POP_WEIGHT;
    if (name.startsWith(q)) score += PLACE_PREFIX_BONUS;
    if (name === q) score += PLACE_EXACT_BONUS;
    if (row.feature === 'PPLC') score += 50;           // national capital
    if (row.feature.startsWith('PPL')) score += 30;    // a settlement, not a region
    return score;
  }

  /**
   * Ranked, de-duplicated city suggestions from a raw Open-Meteo payload.
   * Returns [] for anything unusable (the endpoint omits `results` entirely
   * when nothing matches, and for one-character queries).
   */
  function rankPlaceResults(query, payload, limit) {
    const raw = (payload && Array.isArray(payload.results)) ? payload.results : [];
    const seen = new Set();
    const rows = [];
    for (const r of raw) {
      const row = normalizePlaceRow(r);
      if (!row || !PLACE_FEATURE_RE.test(row.feature)) continue;
      if (!Number.isFinite(row.lat) || !Number.isFinite(row.lon)) continue;
      // The same place often arrives twice, once as a settlement and once as
      // the admin division of the same name. Keep whichever scored higher.
      const key = `${foldPlace(row.value)}|${row.cc}|${foldPlace(row.region)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    return rows
      .map(row => ({ row, score: placeScore(query, row) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit || 8)
      .map(x => x.row);
  }

  // ---------- stay picker: hotel suggestions (Photon, OpenStreetMap) ----------
  // WHY THIS IS NOT A BUNDLED TABLE like the airports below: airports are a
  // closed set of ~3.3k rows that fits in 260 KB and changes a few times a
  // year. OSM carries over a million lodging POIs and they change daily, so
  // hotels have to be a live lookup however much we would prefer the offline
  // story the airport table gets. The UI is shared (createCombobox); only the
  // data strategy differs.
  //
  // WHY PHOTON and not either geocoder already wired up: Nominatim forbids
  // autocomplete against its public instance (see geocode() in app.js, which
  // uses it only for one-shot lookups), and Open-Meteo's geocoder resolves
  // settlements and admin areas, never POIs. Photon is the same OSM data,
  // keyless, CORS-open and explicitly built for type-ahead.

  // The tags asked for on the wire AND the word shown on the row, in ONE list
  // so the query and the label can never drift apart. app.js builds the
  // osm_tag parameters from these keys.
  const HOTEL_TAGS = new Map([
    ['hotel', 'Hotel'],
    ['hostel', 'Hostel'],
    ['guest_house', 'Guest house'],
    ['motel', 'Motel'],
    ['apartment', 'Apartment'],
  ]);

  // Photon hands back its own relevance order, and it is good: the list is
  // already sorted before we see it. So position is the BASE score and every
  // term below is a nudge measured in positions, not a replacement ranking.
  // With 8 rows the position spread is 175 points, which is what calibrates
  // the rest: the city bonus can lift a row ~5 places, a prefix hit ~2, being
  // a hotel rather than an apartment ~1.
  const HOTEL_POSITION_WEIGHT = 25;
  // The city already in the Place field is the strongest signal there is.
  // "Novotel" typed with "Bangkok" in the form means the Bangkok one, and
  // Photon's own lat/lon bias does not always get there (it answers
  // Christchurch for that exact pair). This is what fixes it.
  const HOTEL_CITY_BONUS = 120;
  const HOTEL_PREFIX_BONUS = 60;
  const HOTEL_EXACT_BONUS = 40;
  // A traveller adding a "stay" means a hotel far more often than any of the
  // other four, and OSM tags a 6-bed guest house and a 400-room chain hotel
  // with equal confidence.
  const HOTEL_KIND_BONUS = new Map([
    ['hotel', 40], ['motel', 25], ['guest_house', 20], ['hostel', 15], ['apartment', 10],
  ]);

  /**
   * One Photon GeoJSON feature -> the shape the picker renders and stores.
   * `value` is the BARE hotel name for the same reason normalizePlaceRow uses
   * the bare city name: it becomes the item title on every card, and "Hotel
   * Granvia Kyoto, Kyoto, Japan" reads badly there. The city and country
   * survive on the row, which is what seeds the geocode cache on pick.
   */
  function normalizeHotelRow(f) {
    const p = (f && f.properties) || null;
    const coords = (f && f.geometry && Array.isArray(f.geometry.coordinates)) ? f.geometry.coordinates : [];
    if (!p || !p.name) return null;
    // Defensive: the osm_tag filter is a request, not a guarantee, and a row
    // that is not lodging must never reach a field labelled "Hotel / stay name".
    if (p.osm_key !== 'tourism' || !HOTEL_TAGS.has(p.osm_value)) return null;
    // Same trap as normalizePlaceRow: Number('') is 0, a real coordinate in
    // the Gulf of Guinea, so a missing coordinate has to become NaN.
    const lon = numOrNaN(coords[0]);
    const lat = numOrNaN(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const name = String(p.name).trim();
    const locality = String(p.city || p.district || p.state || '').trim();
    const country = String(p.country || '').trim();
    const parts = [name, locality, country].filter(Boolean);
    // "Kyoto Hotel, Kyoto, Japan" is fine; "Kyoto, Kyoto, Japan" is noise.
    const deduped = parts.filter((x, i) => i === 0 || foldPlace(x) !== foldPlace(parts[0]));
    return {
      value: name,
      label: deduped.join(', '),
      detail: deduped.slice(1).join(', '),
      kind: p.osm_value,
      kindLabel: HOTEL_TAGS.get(p.osm_value) || '',
      locality,
      country,
      cc: String(p.countrycode || '').toUpperCase(),
      lat,
      lon,
    };
  }

  function hotelScore(query, row, cityHint, position) {
    const q = foldPlace(query);
    const name = foldPlace(row.value);
    let score = Math.max(0, HOTEL_POSITION_WEIGHT * (8 - (position || 0)));
    if (name.startsWith(q)) score += HOTEL_PREFIX_BONUS;
    if (name === q) score += HOTEL_EXACT_BONUS;
    score += HOTEL_KIND_BONUS.get(row.kind) || 0;
    const city = foldPlace(cityHint);
    // `includes` both ways on purpose: the Place field may hold "Kyoto" while
    // OSM files the hotel under "Shimogyo Ward", and it may hold "New York"
    // while OSM says "New York City".
    if (city && row.locality) {
      const loc = foldPlace(row.locality);
      if (loc === city || loc.includes(city) || city.includes(loc)) score += HOTEL_CITY_BONUS;
    }
    return score;
  }

  /**
   * Ranked, de-duplicated lodging suggestions from a raw Photon payload.
   * `cityHint` is whatever is in the Place field, and may be empty.
   * Returns [] for anything unusable: Photon answers with an empty feature
   * list rather than an error when nothing matches.
   */
  function rankHotelResults(query, payload, cityHint, limit) {
    const raw = (payload && Array.isArray(payload.features)) ? payload.features : [];
    const seen = new Set();
    const rows = [];
    raw.forEach((f, i) => {
      const row = normalizeHotelRow(f);
      if (!row) return;
      // OSM routinely holds the same hotel twice, once as the building way and
      // once as an entrance node, and Photon returns both: "Novotel, Paris,
      // France" listed twice is the single ugliest thing in the raw response.
      const key = `${foldPlace(row.value)}|${foldPlace(row.locality)}|${row.cc}`;
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ row, score: hotelScore(query, row, cityHint, i) });
    });
    // Array#sort is stable, so rows that tie keep Photon's order.
    return rows
      .sort((a, b) => b.score - a.score)
      .slice(0, limit || 8)
      .map(x => x.row);
  }

  // ---------- activity picker: venue suggestions (Photon, OpenStreetMap) ----------
  // The stay picker above asks Photon for lodging. An ACTIVITY needs the rest of
  // the map: the museum, the ramen counter, the park, the viewpoint, the station.
  // Same provider for the same reasons (keyless, CORS-open, built for typeahead,
  // and already this app's venue-coordinate source), the same city bias and the
  // same position-dominant scoring, so the two pickers share everything but the
  // class list.
  //
  // WHAT PHOTON IS, AND IS NOT. It is a NAME search, not a category search.
  // Measured against the live service 2026-08-18: "teamLab" biased to Tokyo
  // answers teamLab Planets then teamLab Borderless; "Louvre" answers the
  // museum; "Eiffel" answers the tower; "Central Park" answers the park. But
  // "pizza" answers eight places literally NAMED "Pizza" and "museum" answers
  // Museum Square, because nothing in the response ranks by category. So this
  // completes a venue the traveller can already name, and it is deliberately not
  // sold as "find me a museum nearby": that question needs Overpass, whose usage
  // policy names "setting up an app for more than just OSM mappers and relying
  // on the public instances as backend" as exactly what not to do (see FINDINGS).
  //
  // WHY AN ALLOWLIST rather than a filter on the wire: Photon's `osm_tag`
  // include filter hard-filters, so an include list that misses one class
  // answers an EMPTY list for a real place - the same trap the hotel picker's
  // rejected bbox fell into. The wire carries EXCLUSIONS only (see
  // VENUE_EXCLUDE_KEYS), and the class list below decides what may be shown.

  // osm_key -> osm_value -> the word shown on the row. A row whose class is not
  // in here is DROPPED, not shown unlabelled: a field offering "Eiffel" the bus
  // stop next to "Eiffel Tower" is worse than a shorter list. Lodging is absent
  // on purpose - that is the stay picker's field and the stay type's job.
  const VENUE_CLASSES = new Map([
    ['tourism', new Map([
      ['attraction', 'Attraction'], ['museum', 'Museum'], ['gallery', 'Gallery'],
      ['artwork', 'Artwork'], ['theme_park', 'Theme park'], ['zoo', 'Zoo'],
      ['aquarium', 'Aquarium'], ['viewpoint', 'Viewpoint'], ['picnic_site', 'Picnic site'],
    ])],
    ['amenity', new Map([
      ['restaurant', 'Restaurant'], ['cafe', 'Cafe'], ['bar', 'Bar'], ['pub', 'Pub'],
      ['fast_food', 'Fast food'], ['ice_cream', 'Ice cream'], ['biergarten', 'Beer garden'],
      ['food_court', 'Food court'], ['nightclub', 'Nightclub'], ['casino', 'Casino'],
      ['theatre', 'Theatre'], ['cinema', 'Cinema'], ['arts_centre', 'Arts centre'],
      ['marketplace', 'Market'], ['place_of_worship', 'Place of worship'],
      ['library', 'Library'], ['planetarium', 'Planetarium'], ['public_bath', 'Public bath'],
    ])],
    ['leisure', new Map([
      ['park', 'Park'], ['garden', 'Garden'], ['nature_reserve', 'Nature reserve'],
      ['water_park', 'Water park'], ['beach_resort', 'Beach resort'], ['sports_centre', 'Sports centre'],
      ['stadium', 'Stadium'], ['golf_course', 'Golf course'], ['marina', 'Marina'],
      ['ice_rink', 'Ice rink'], ['bowling_alley', 'Bowling'], ['escape_game', 'Escape game'],
      ['amusement_arcade', 'Arcade'], ['sauna', 'Sauna'],
    ])],
    ['historic', new Map([
      ['castle', 'Castle'], ['palace', 'Palace'], ['monument', 'Monument'],
      ['memorial', 'Memorial'], ['ruins', 'Ruins'], ['archaeological_site', 'Historic site'],
      ['city_gate', 'City gate'], ['fort', 'Fort'], ['tomb', 'Tomb'], ['manor', 'Manor'],
    ])],
    ['natural', new Map([
      ['beach', 'Beach'], ['peak', 'Peak'], ['waterfall', 'Waterfall'],
      ['cave_entrance', 'Cave'], ['hot_spring', 'Hot spring'], ['spring', 'Spring'],
      ['glacier', 'Glacier'], ['volcano', 'Volcano'], ['bay', 'Bay'],
    ])],
    // Lake Bled, Lake Como and Loch Ness are all `water:lake` and all came back
    // at position 0; without this the picker dropped every one of them.
    ['water', new Map([['lake', 'Lake']])],
    ['man_made', new Map([
      ['tower', 'Tower'], ['lighthouse', 'Lighthouse'], ['observatory', 'Observatory'],
      ['pier', 'Pier'], ['windmill', 'Windmill'], ['watermill', 'Watermill'],
    ])],
    ['shop', new Map([
      ['mall', 'Mall'], ['department_store', 'Department store'], ['books', 'Bookshop'],
      ['bakery', 'Bakery'], ['confectionery', 'Sweets'], ['chocolate', 'Chocolate'],
      ['wine', 'Wine shop'], ['gift', 'Gift shop'],
    ])],
    // A named square or island is somewhere you go; a city, town or village is
    // what the Place field is for, and offering one here would put a whole
    // destination in a field that names a stop.
    ['place', new Map([
      ['square', 'Square'], ['island', 'Island'], ['islet', 'Island'],
    ])],
    // `stop` is the node ON the track where a train stops rather than the
    // station building, and it is what OSM often carries the name on: without
    // it "Amsterdam Centraal" answered an EMPTY dropdown, because all fifteen
    // rows Photon returned were stops. They collapse to one row through the
    // dedup key, and railway scores 0 so a station never outranks a sight.
    ['railway', new Map([['station', 'Station'], ['halt', 'Station'], ['stop', 'Station']])],
    ['public_transport', new Map([['station', 'Station']])],
    ['aerialway', new Map([['station', 'Cable car station']])],
  ]);

  // Sent on the wire as `osm_tag=!key`, verified working against the live
  // service 2026-08-18 (a bare "Eiffel" answered six bus stops; with these it
  // answers the tower, a cafe and a station). Every key here MUST be one
  // VENUE_CLASSES rejects anyway, so the exclusion can only ever save bandwidth
  // and never change which rows a traveller could have seen - a test pins that.
  const VENUE_EXCLUDE_KEYS = [
    'highway', 'building', 'barrier', 'power', 'waterway',
    'landuse', 'boundary', 'information', 'office', 'entrance', 'emergency',
  ];

  const venueKindLabel = (key, value) => {
    const byKey = VENUE_CLASSES.get(String(key || ''));
    return (byKey && byKey.get(String(value || ''))) || '';
  };

  // Photon's own order is good and stays the base, exactly as it does for
  // hotels. These nudge inside it: a sightseeing class outranks a bakery at the
  // same position, and the city in the Place field outranks everything, which is
  // what makes "kiyomizu" with "Kyoto" in the form answer the temple in Kyoto.
  // Photon's own order is the base, exactly as it is for hotels - but this
  // picker asks for 15 rows against the hotel picker's 12 and spans many
  // classes, so at the hotel weight (25 a position) the positional spread
  // swamped every other signal and three candidates for "Sagrada Familia" tied
  // on 440. Swept over nine live queries (teamLab, Eiffel, Louvre, Central
  // Park, Sagrada Familia, Colosseum, Rijksmuseum, Borough Market, Kyubey):
  // at 20 the basilica lost to an ice cream shop, at 6 and 10 a same-named
  // different restaurant overtook the real second Kyubey, and 14 puts the right
  // answer first in all nine while still letting Photon break same-class ties.
  const VENUE_POSITION_WEIGHT = 14;
  const VENUE_CITY_BONUS = 120;
  const VENUE_PREFIX_BONUS = 60;
  const VENUE_EXACT_BONUS = 40;
  // A feature Photon returns an `extent` for is a mapped AREA - an OSM way or
  // relation with a footprint - rather than a single point, and that turns out
  // to be the one signal in the response that separates a landmark from the
  // things named after it. Measured on the live service 2026-08-18: searching
  // "Sagrada Familia" near Barcelona returns a parking lot, a bus stop, an ice
  // cream shop and a defibrillator with that name as bare nodes, and the
  // basilica itself as a relation with an extent; the Eiffel Tower and the
  // Louvre come back the same way. Without this the ice cream shop outranked
  // the basilica, because it sat higher in Photon's own order.
  //
  // A BONUS and never a filter: teamLab Planets is a plain node with no extent
  // and is exactly the sort of answer this picker exists for.
  const VENUE_AREA_BONUS = 80;
  const VENUE_KEY_BONUS = new Map([
    ['tourism', 40], ['historic', 35], ['natural', 30], ['leisure', 25],
    ['man_made', 25], ['amenity', 20], ['place', 15], ['shop', 5],
    ['water', 30], ['railway', 0], ['public_transport', 0], ['aerialway', 0],
  ]);

  /**
   * One Photon GeoJSON feature -> the shape the venue picker renders and stores.
   * `value` is the BARE venue name, for the same reason the hotel and city rows
   * are bare: it becomes the item title on every card and in every export.
   * Returns null for anything the class list does not name.
   */
  function normalizeVenueRow(f) {
    const p = (f && f.properties) || null;
    const coords = (f && f.geometry && Array.isArray(f.geometry.coordinates)) ? f.geometry.coordinates : [];
    if (!p || !p.name) return null;
    const kindLabel = venueKindLabel(p.osm_key, p.osm_value);
    if (!kindLabel) return null;
    // Same Gulf-of-Guinea trap as the other two normalizers: Number('') is 0.
    const lon = numOrNaN(coords[0]);
    const lat = numOrNaN(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const name = String(p.name).trim();
    const locality = String(p.city || p.district || p.state || '').trim();
    const country = String(p.country || '').trim();
    const parts = [name, locality, country].filter(Boolean);
    const deduped = parts.filter((x, i) => i === 0 || foldPlace(x) !== foldPlace(parts[0]));
    return {
      value: name,
      label: deduped.join(', '),
      detail: deduped.slice(1).join(', '),
      key: String(p.osm_key || ''),
      kind: String(p.osm_value || ''),
      kindLabel,
      locality,
      country,
      cc: String(p.countrycode || '').toUpperCase(),
      // a mapped footprint rather than a point: see VENUE_AREA_BONUS
      area: Array.isArray(p.extent) && p.extent.length === 4,
      lat,
      lon,
    };
  }

  function venueRowScore(query, row, cityHint, position) {
    const q = foldPlace(query);
    const name = foldPlace(row.value);
    let score = Math.max(0, VENUE_POSITION_WEIGHT * (12 - (position || 0)));
    if (name.startsWith(q)) score += VENUE_PREFIX_BONUS;
    if (name === q) score += VENUE_EXACT_BONUS;
    score += VENUE_KEY_BONUS.get(row.key) || 0;
    if (row.area) score += VENUE_AREA_BONUS;
    const city = foldPlace(cityHint);
    // `includes` both ways, the hotel picker's rule and for its reasons: the
    // Place field may say "Kyoto" while OSM files the venue under "Higashiyama
    // Ward", and it may say "New York" while OSM says "New York City".
    if (city && row.locality) {
      const loc = foldPlace(row.locality);
      if (loc === city || loc.includes(city) || city.includes(loc)) score += VENUE_CITY_BONUS;
    }
    return score;
  }

  /**
   * Ranked, de-duplicated venue suggestions from a raw Photon payload.
   * `cityHint` is whatever is in the Place field and may be empty. Returns []
   * for anything unusable: Photon answers with an empty feature list rather
   * than an error when nothing matches, and a payload of nothing but excluded
   * classes is the same thing one step later.
   */
  function rankVenueResults(query, payload, cityHint, limit) {
    const raw = (payload && Array.isArray(payload.features)) ? payload.features : [];
    const seen = new Set();
    const rows = [];
    raw.forEach((f, i) => {
      const row = normalizeVenueRow(f);
      if (!row) return;
      // OSM holds the same venue as a node and as a way often enough that
      // Photon returns both, so a duplicate has to collapse - but the CATEGORY
      // is part of what makes two rows the same row here, which it is not for
      // the hotel picker. Barcelona holds a basilica, an ice cream shop, a
      // supermarket, a hotel and six railway stops all called "Sagrada
      // Família": on the name+town+country triple the lot collapsed into
      // whichever Photon happened to return first, which was the ice cream
      // shop, and the basilica was never offered at all.
      //
      // The LABEL, not the raw tag: `station`, `halt` and `stop` are three tags
      // that all render as "Station", so keying on the tag put two rows reading
      // exactly "Tsukiji  Station" next to each other. Two rows a traveller
      // cannot tell apart are one row.
      const key = `${foldPlace(row.value)}|${foldPlace(row.locality)}|${row.cc}|${row.kindLabel}`;
      if (seen.has(key)) return;
      seen.add(key);
      rows.push({ row, score: venueRowScore(query, row, cityHint, i) });
    });
    return rows
      .sort((a, b) => b.score - a.score)
      .slice(0, limit || 8)
      .map(x => x.row);
  }

  // ---------- place picker: airport suggestions (bundled OurAirports) ----------
  // The data ships with the app (see scripts/build-airports.mjs for why), so
  // this is a local scan over ~3.3k rows: no debounce, no network, works
  // offline. A linear pass costs well under a millisecond, which is why there
  // is no prefix index to keep in sync.

  // ---------- primary hubs ----------
  // Thirty metros in the bundled data have two or more LARGE airports filed
  // under the same city name. Nothing in OurAirports separates them: there is
  // no passenger count, no hub flag, and both rows score identically, so the
  // order fell to the alphabet and "london" answered Gatwick before Heathrow.
  //
  // Each entry maps the code to THE METRO IT SERVES, and that second half is
  // load-bearing, not documentation. The main airport of a metro is very often
  // not filed under the metro at all: Otopeni, Dulles, Ferno and Zaventem are
  // municipalities. So "bucharest" only matched Otopeni's NAME, two tiers
  // below little Baneasa, which sits inside the city limits and matched on
  // CITY. Naming the metro here lets airportScore treat "is this the metro
  // they typed" as a city-level match (see the promotion there).
  //
  // An earlier draft promoted ANY name-prefix match instead, which needed no
  // metro names but was far too blunt: airport names begin with people, so
  // "queen" put Amman (Queen Alia) above Queenstown and "ch" put Paris
  // (Charles de Gaulle) above Chicago. Spelling the metro out is the whole
  // difference between those two behaviours.
  //
  // Scope is exactly the metros that actually tie, not a general "important
  // airport" list, so it stays small enough to re-derive and check by hand.
  // It was built by running every city name and every leading name-word in
  // the data through searchAirports and collecting the cases where the top
  // two scored identically and both were large. That catches Milan, whose two
  // airports are filed under Segrate and Ferno and tie on the NAME rather
  // than the city, which a city-only sweep misses.
  //
  // Entries are listed even where the alphabet already lands on the right one
  // (CDG, JFK, BRU): the point is to state the answer rather than depend on a
  // lucky sort. Two kinds of tie are deliberately NOT here:
  //   - no settled primary:  Chengdu CTU/TFU, where Tianfu is still taking
  //     over the international traffic
  //   - namesakes in different countries: Portland OR/ME, Barcelona ES/VE,
  //     Santiago CL/CU, Victoria SC/CA. Those ask "which CITY did you mean",
  //     which is a question the row's own country line answers on screen, and
  //     picking a winner here would just be guessing at the traveller.
  //   - Washington DCA/IAD: OWNER DECISION, do not "fix" this by adding IAD.
  //     Dulles is the baycrest gateway, but Reagan National is inside
  //     the city, carries comparable domestic traffic, and is what its city
  //     field says it is. So "washington" answers DCA on the plain city match
  //     and Dulles lists second, which is where an unpromoted NAME_PREFIX hit
  //     puts it.
  const PRIMARY_HUBS = new Map([
    ['AMM', 'Amman'],          // Queen Alia, over Marka (ADJ)
    ['BKK', 'Bangkok'],        // Suvarnabhumi, over Don Mueang (DMK)
    ['PEK', 'Beijing'],        // Capital, over Daxing (PKX)
    ['BRU', 'Brussels'],       // Zaventem, over Charleroi (CRL) 50 km south
    ['OTP', 'Bucharest'],      // Otopeni, over Baneasa (BBU), now business aviation
    ['EZE', 'Buenos Aires'],   // Ezeiza, over the domestic Aeroparque (AEP)
    ['ORD', 'Chicago'],        // O'Hare, over Midway (MDW)
    ['CMB', 'Colombo'],        // Bandaranaike, over Ratmalana (RML)
    ['DSS', 'Dakar'],          // Blaise Diagne, over the retired Senghor (DKR)
    ['DFW', 'Dallas'],         // over the close-in Love Field (DAL)
    ['DOH', 'Doha'],           // Hamad, over the old Doha International (DIA)
    ['DXB', 'Dubai'],          // over Al Maktoum (DWC)
    ['DUS', 'Dusseldorf'],     // over Weeze (NRN), which is 70 km away
    ['FRA', 'Frankfurt'],      // over Hahn (HHN), which is 120 km away
    ['IAH', 'Houston'],        // Bush, over Hobby (HOU)
    ['IST', 'Istanbul'],       // over Sabiha Gokcen (SAW)
    ['CGK', 'Jakarta'],        // Soekarno-Hatta, over Halim (HLP)
    ['JNB', 'Johannesburg'],   // OR Tambo, over Lanseria (HLA)
    ['LHR', 'London'],         // Heathrow, over Gatwick (LGW)
    ['LAD', 'Luanda'],         // Quatro de Fevereiro, over the new Agostinho Neto (NBJ)
    ['MAN', 'Manchester'],     // Manchester UK, over Manchester, New Hampshire (MHT),
                               //   a regional field whose city string is the exact
                               //   word and was winning the match on it
    ['MEX', 'Mexico City'],    // Benito Juarez, over Felipe Angeles (NLU)
    ['MXP', 'Milan'],          // Malpensa, over the short-haul Linate (LIN)
    ['SVO', 'Moscow'],         // Sheremetyevo, over DME / VKO / ZIA
    ['JFK', 'New York'],       // over LaGuardia (LGA)
    ['MCO', 'Orlando'],        // over Sanford (SFB)
    ['KIX', 'Osaka'],          // Kansai, over the domestic Itami (ITM)
    ['CDG', 'Paris'],          // over Orly (ORY) and Le Bourget (LBG)
    ['GIG', 'Rio de Janeiro'], // Galeao, over the domestic Santos Dumont (SDU)
    ['FCO', 'Rome'],           // Fiumicino, over Ciampino (CIA)
    ['GRU', 'Sao Paulo'],      // Guarulhos, over Congonhas (CGH)
    ['ICN', 'Seoul'],          // Incheon, over Gimpo (GMP)
    ['PVG', 'Shanghai'],       // Pudong, over Hongqiao (SHA)
    ['IKA', 'Tehran'],         // Imam Khomeini, over the domestic Mehrabad (THR)
    ['TFS', 'Tenerife'],       // South, which is where the flights land, over North (TFN)
  ]);

  // Below this a query is not naming a place, it is two letters on the way to
  // one, and "lo" should not declare London on the traveller's behalf.
  const AP_METRO_MIN = 3;

  /** Expands the compact {fields, rows, countries} payload into row objects. */
  function airportIndex(payload) {
    const rows = (payload && Array.isArray(payload.rows)) ? payload.rows : [];
    const countries = (payload && payload.countries) || {};
    return rows.map(r => ({
      iata: String(r[0] || ''),
      name: String(r[1] || ''),
      city: String(r[2] || ''),
      cc: String(r[3] || ''),
      lat: Number(r[4]),
      lon: Number(r[5]),
      big: r[6] === 1,
      alt: String(r[7] || ''),
      country: countries[r[3]] || String(r[3] || ''),
    }));
  }

  /**
   * How a row reads in the dropdown and, once picked, in a flight title.
   * `city` is the municipality and is empty on a handful of rows, so the
   * airport name is the fallback.
   */
  function airportLabel(a) {
    if (!a) return '';
    return `${a.city || a.name} (${a.iata})`;
  }
  function airportDetail(a) {
    if (!a) return '';
    // The bundled names have a trailing "Airport" stripped to save bytes
    // across 3.3k rows; it goes back on for reading.
    const name = /airport$/i.test(a.name) ? a.name : `${a.name} Airport`;
    return [name, a.country].filter(Boolean).join(' · ');
  }

  // Match quality, best first. Named because the hub rule below has to talk
  // about which tier a row landed in.
  const AP_TIER = {
    IATA: 2000,        // the typed query IS the code
    CITY_EXACT: 900,
    CITY_PREFIX: 600,
    NAME_PREFIX: 450,
    ALIAS_WORD: 400,   // a word of the alias text starts with the query
    CITY_PART: 250,
    NAME_PART: 150,
    ALIAS_PART: 100,
  };
  const AP_BIG_BONUS = 50;
  // Below this length, a match buried INSIDE a word is far more likely to be a
  // coincidence than an intention. "rome" is four letters, and it sat inside
  // Split Saint Je(rome), Dover's "Aird(rome)" keyword and Gustavia's
  // "Aé(rod)rome", so a traveller typing their destination was offered Croatia,
  // Delaware and Saint Barthélemy under the two Rome airports with nothing on
  // the row explaining why. At five letters and up an interior hit is usually
  // deliberate ("eathrow"), so it is still allowed there.
  const AP_INTERIOR_MIN = 5;
  // A query that begins a WORD: "orly" in "Paris-Orly", "rome" in "Romeu Zema".
  // Those are explainable from the row itself, which is the test that separates
  // a weak-but-real match from a coincidence.
  const wordHit = (hay, q) => new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(hay);

  function airportScore(q, a) {
    const iata = a.iata.toLowerCase();
    const city = foldPlace(a.city);
    const name = foldPlace(a.name);
    const alt = foldPlace(a.alt);
    let tier;
    // A typed three-letter code is almost never a coincidence, so an exact
    // IATA hit outranks every name match: "LAX" must not surface Laxou first.
    if (iata === q) tier = AP_TIER.IATA;
    else if (city === q) tier = AP_TIER.CITY_EXACT;
    else if (city.startsWith(q)) tier = AP_TIER.CITY_PREFIX;
    else if (name.startsWith(q)) tier = AP_TIER.NAME_PREFIX;
    // Word-anchored on the aliases, so "new york" reaches EWR through its
    // "New York City" keyword without "york" also dragging in every row whose
    // alias merely contains those letters.
    else if (new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(alt)) tier = AP_TIER.ALIAS_WORD;
    // The weak tiers are word-anchored first. A short query only ever reaches
    // the interior-substring fallback below if nothing anchored matched, and
    // only once it is long enough for an interior hit to mean something.
    else if (wordHit(city, q)) tier = AP_TIER.CITY_PART;
    else if (wordHit(name, q)) tier = AP_TIER.NAME_PART;
    else if (wordHit(alt, q)) tier = AP_TIER.ALIAS_PART;
    else if (q.length >= AP_INTERIOR_MIN && city.includes(q)) tier = AP_TIER.CITY_PART;
    else if (q.length >= AP_INTERIOR_MIN && name.includes(q)) tier = AP_TIER.NAME_PART;
    else if (q.length >= AP_INTERIOR_MIN && alt.includes(q)) tier = AP_TIER.ALIAS_PART;
    else return -1;

    // THE METRO PROMOTION. A hub whose data files it under a suburb (Otopeni,
    // Dulles, Ferno) only ever matched the metro name through its airport
    // NAME, two tiers below the small second airport that sits inside the city
    // limits and matches on CITY. That gap is what put Baneasa above Otopeni,
    // Love Field above DFW, and Manchester, New Hampshire above Manchester,
    // England. So when the query names the metro this airport is the gateway
    // for, that counts as a city match.
    //
    // It raises the tier and never lowers it, and it stops AT the city tier
    // rather than above it, so the hub ends up level with the metro's other
    // airport and hubRank settles the order. A hub can still never overtake a
    // row that matched better - an exact IATA hit stays on top.
    const metro = PRIMARY_HUBS.get(a.iata);
    if (metro && q.length >= AP_METRO_MIN && tier < AP_TIER.CITY_EXACT && foldPlace(metro).startsWith(q)) {
      tier = AP_TIER.CITY_EXACT;
    }
    return tier + (a.big ? AP_BIG_BONUS : 0);
  }

  const hubRank = a => (PRIMARY_HUBS.has(a.iata) ? 1 : 0);

  /**
   * Ranked airport matches for a typed query. `rows` comes from airportIndex.
   * Order is: how well it matched, then the curated hub tiebreak, then the
   * alphabet so the result is stable and never depends on file order.
   */
  function searchAirports(query, rows, limit) {
    const q = foldPlace(query);
    if (q.length < 2) return [];
    const out = [];
    for (const a of (rows || [])) {
      const score = airportScore(q, a);
      if (score >= 0) out.push({ a, score });
    }
    return out
      .sort((x, y) => y.score - x.score
        || hubRank(y.a) - hubRank(x.a)
        || x.a.iata.localeCompare(y.a.iata))
      .slice(0, limit || 8)
      .map(x => x.a);
  }

  /**
   * Composes the flight title in the SAME shape the rest of the app already
   * reads: dayMorningCity runs parseTravelOrigin over "A to B" and strips the
   * parenthetical with stripPlaceCode, so "Tokyo (HND) to Seoul (ICN)" yields
   * the departure city "Tokyo" for the day chip and the weather lookup.
   * Writing the title any other way would silently cost that.
   */
  function flightTitleFromAirports(from, to) {
    const a = airportLabel(from);
    const b = airportLabel(to);
    if (!a || !b) return '';
    return `${a} to ${b}`;
  }

  /**
   * Reads the two IATA codes back out of an existing flight title so editing
   * an item re-fills the pickers instead of showing them blank. Returns
   * { from, to } airport rows, either of which may be null. Only codes that
   * are actually in the bundled table count, so "Dinner (7pm) to follow"
   * parses to nothing.
   */
  function parseFlightAirports(title, rows) {
    const codes = String(title || '').match(/\(([A-Za-z]{3})\)/g) || [];
    const byIata = new Map((rows || []).map(a => [a.iata, a]));
    const hits = codes.map(c => byIata.get(c.slice(1, 4).toUpperCase())).filter(Boolean);
    // "BOI to ATL to DTW to HND" lands at the LAST airport, not the second
    return { from: hits[0] || null, to: hits.length > 1 ? hits[hits.length - 1] : null };
  }

  // A geocode is only allowed to NAME A COUNTRY in the visa dialog when it is
  // 'confident'. This is deliberately stricter than the route modal, which
  // shows the same levels as an advisory note and still draws the route: a
  // wrong route costs a detour, a wrong visa row states a false LEGAL ENTRY
  // REQUIREMENT for a country the traveller never mentioned, in a confident
  // dedicated dialog. They then either buy an authorization they do not need
  // or, in the mirror-image failure, are told they need nothing when they do.
  //
  // Measured against all 62 places in the twelve sample trips, Nominatim's top
  // hit is in the WRONG COUNTRY for four of them:
  //   Nara    -> United States  (classified 'low',       rival Nara JP)
  //   Maras   -> Turkmenistan   (classified 'ambiguous', rival Maras PE)
  //   Ha Long -> Lesotho        (classified 'ambiguous', rival Ha Long VN)
  //   Lang Co -> China          (classified 'confident': ONE candidate came
  //                              back and nothing about it looks suspicious)
  // This gate catches the first three. The fourth cannot be caught by any
  // amount of confidence scoring, which is why each row also prints the places
  // it was derived from: a "China / Lang Co" row is at least traceable to the
  // stop that produced it. The Vietnam SAMPLE was additionally corrected to
  // "Lang Co, Vietnam" rather than left demonstrating the bug: a comma is the
  // remedy this dialog tells travellers to use, so our own data should use it.
  // (That qualified form comes back as Vietnam but at 0.00 importance, so it
  // lands in the "country not confirmed" row rather than naming Vietnam. That
  // is the right outcome: Vietnam is already listed from Hanoi / Da Nang / Hoi
  // An, and what mattered was that CHINA stopped being listed at all.)
  //
  // Suppressing a level rarely costs a row, because a country normally has more
  // than one stop and at least one of them is a major city: on the same twelve
  // trips every legitimate country stays listed via a confident sibling
  // (Japan via Tokyo/Kyoto/Osaka, Peru via Lima/Cusco, Vietnam via Hanoi/Da
  // Nang, Israel via Tel Aviv/Jerusalem). Silence is the correct trade here.
  const visaCountryUsable = conf => conf === 'confident';

  // Which suppressed stops are still WORTH SAYING OUT LOUD. Every stop rejected
  // by visaCountryUsable used to print a "Country not confirmed" row asking the
  // traveller to go add a country. On the Israel sample that row said "Masada",
  // whose best guess is IL, on a screen already listing Israel from Tel Aviv,
  // Ramat Gan, Jerusalem and Beer Sheva. Doing as it asked would have changed
  // NOTHING on screen: the visa rows are identical either way, so the warning
  // was work with no outcome, printed in a dialog about legal entry rules where
  // an unexplained question mark reads as a problem with the trip.
  //
  // This is NOT a loosening of visaCountryUsable, and deliberately so. The
  // guessed country still may not CREATE a row, and the place name is still not
  // attached to anybody's `places` list, so a wrong guess remains incapable of
  // stating a false requirement or of mislabelling a true one. The only thing
  // it may now do is stay quiet, and only when the country it guessed is
  // already listed on the strength of a CONFIDENT stop somewhere else. Nara ->
  // United States on a Japan trip still warns, because the US is not otherwise
  // on the trip; so do Maras -> Turkmenistan and Ha Long -> Lesotho. That is
  // the whole point: suppression tracks "this row would tell you nothing new",
  // never "this guess is probably fine".
  //
  // Takes the countries derived from the confident stops, so the caller must
  // finish that pass BEFORE resolving these. Stop order is not evidence: Masada
  // is day 9, but a national park could as easily be day 1, ahead of the city
  // that vindicates it.
  function visaUnconfirmedNames(deferred, confirmedCcs) {
    const listed = new Set([...(confirmedCcs || [])].map(cc => String(cc || '').toUpperCase()));
    return (Array.isArray(deferred) ? deferred : [])
      .filter(d => d && !listed.has(String(d.cc || '').toUpperCase()))
      .map(d => d.name);
  }

  // The VINTAGE of the visa data, said out loud. The old wording claimed the
  // dataset was "refreshed monthly", which actually described our browser cache
  // TTL, not the data: the source we pinned had not moved since January 2025,
  // so travellers were reading 18-month-old entry rules as current. A legal
  // requirement has to carry the date it was true, and how stale that is, so
  // the reader can judge it rather than trust it.
  function visaVintageNote(vintage, today) {
    if (!isIsoDate(vintage)) return '';
    const when = new Date(vintage + 'T00:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
    if (!isIsoDate(today)) return `Rules as published on ${when}.`;
    // CALENDAR months, not days/30.4375: that divisor floors a full year to
    // "11 months ago", which understates staleness on the one screen where
    // overstating freshness is the whole risk.
    const [y1, m1, d1] = vintage.split('-').map(Number);
    const [y2, m2, d2] = today.split('-').map(Number);
    let months = (y2 - y1) * 12 + (m2 - m1);
    if (d2 < d1) months -= 1;
    if (months < 1) return `Rules as published on ${when}.`;
    return `Rules as published on ${when}, about ${months} month${months === 1 ? '' : 's'} ago.`;
  }

  // The "six months of remaining validity" rule denies boarding more often than
  // any visa question this dialog answers, and the app already knows both dates
  // it needs: the passport expiry the traveller typed and the last dated day of
  // the open trip.
  //
  // Three branches, and only two of them speak. Expiring on or before the last
  // day of the trip is a flat error. Expiring inside the six-month window after
  // it is a warning, worded as a warning about OTHER countries' rules rather
  // than a rule this app is asserting: 180 days is the common shape of it, not
  // a universal law, and plenty of destinations ask for less. Anything further
  // out says nothing at all, matching the rest of this app - silence means
  // nothing is wrong, and a green tick would be a promise about foreign border
  // policy we have no business making.
  //
  // `fmt` is the app's own date formatter, passed in the way suggestedPassport
  // takes its country lookup, so no ISO string ever reaches the copy.
  const PASSPORT_VALIDITY_DAYS = 180;
  function passportExpiryStatus(expiry, tripEnd, fmt) {
    if (!isIsoDate(expiry) || !isIsoDate(tripEnd)) return null;
    const after = diffDays(tripEnd, expiry);
    if (after <= 0) {
      return { level: 'error', text: `Your passport expires ${fmt(expiry)} - before this trip ends on ${fmt(tripEnd)}.` };
    }
    if (after < PASSPORT_VALIDITY_DAYS) {
      return {
        level: 'warn',
        text: `Your passport is valid for this trip but expires ${fmt(expiry)} - within 6 months of your return.`
          + ` Many countries require 6+ months of remaining validity to let you in;`
          + ` always check each destination's exact rule.`,
      };
    }
    return null;
  }

  // ---------- visa helpers ----------
  // Values in the Passport Index dataset: a number of visa-free days,
  // 'visa free', 'visa on arrival', 'e-visa', 'eta', 'visa required',
  // 'no admission', or '-1' for the passport's own country.
  function classifyVisa(raw) {
    const v = String(raw == null ? '' : raw).trim().toLowerCase();
    if (v === '-1') return { cls: 'home', label: 'Your passport country' };
    if (/^\d+$/.test(v)) return { cls: 'free', label: `Visa-free · up to ${v} days` };
    if (v === 'visa free' || v === 'visa-free' || v === 'freedom of movement') return { cls: 'free', label: 'Visa-free' };
    if (v.includes('on arrival')) return { cls: 'arrival', label: 'Visa on arrival' };
    if (v === 'e-visa' || v === 'evisa') return { cls: 'evisa', label: 'e-Visa required' };
    if (v === 'eta') return { cls: 'evisa', label: 'eTA required (electronic travel authorization)' };
    if (v.includes('no admission')) return { cls: 'required', label: 'Entry restricted' };
    if (v.includes('required')) return { cls: 'required', label: 'Visa required' };
    return { cls: 'unknown', label: 'Check requirements' };
  }

  // ---------- ICS calendar export ----------
  const ICS_STATUS = { booked: 'Booked', 'to-book': 'To book', decide: 'Decide later', cancelled: 'Cancelled' };
  // `noBooking: true` rides on a To book item (an older copy of the app, which
  // coerces any status it does not know to To book, then still reads it
  // right), and is what a walk-in, a free viewpoint or a beach reads as.
  function statusLabel(it) {
    if (it && it.status === 'to-book' && it.noBooking === true) return 'No booking needed';
    return (it && (ICS_STATUS[it.status] || it.status)) || '';
  }
  // The wording from the payment picker in the item modal. Both exports that
  // carry the tag print this, never the stored token: a CSV cell and a calendar
  // entry are read by a person, and "prepaid" is not what the app calls it.
  const PAYMENT_LABEL = { cash: 'Cash', card: 'Card', prepaid: 'Prepaid / already paid' };
  // A deadline dropped into a sentence has to read as a date. Cached because it
  // is built once per export run, not once per item.
  const ICS_DATE_FMT = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const icsDate = s => ICS_DATE_FMT.format(new Date(s + 'T00:00:00Z'));

  // RFC 5545 text escaping: backslash, semicolon, comma and newlines.
  function icsEscapeText(s) {
    return String(s == null ? '' : s)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      // A BARE \r has to be folded too: it is a line break inside a VEVENT,
      // so a title carrying one could inject a whole calendar property
      // (ATTENDEE, URL) into the exported file.
      .replace(/\r\n?|\n/g, '\\n');
  }

  // The words a calendar entry shows for an item. A calendar has no icon to
  // say what kind of stop this is, so the meal label goes back into the words
  // there ("Dinner: Saba") - the one surface where the textual category
  // genuinely carries the meaning. Shared by the item's own event and by the
  // booking-deadline event below, so the two can never name the same item
  // differently.
  function icsSummaryText(it) {
    const mk = itemMealKind(it);
    return mk && isMealKind(it.meal) ? `${mealLabel(mk)}: ${it.title}` : it.title;
  }

  const icsCompact = d => d.replace(/-/g, '');

  function icsEvent(it, stamp) {
    if (!isIsoDate(it.startDate)) return null;
    const compact = icsCompact;
    const lines = ['BEGIN:VEVENT', `UID:${it.id}@trip-planner.shevato.com`];
    if (stamp) lines.push(`DTSTAMP:${stamp}`);
    // ANY item with a clock time is a timed event. Restricting this to the
    // three travel types put a 7:30 PM dinner into the calendar as an all-day
    // banner: the one surface a traveller reads at dinner time said nothing
    // about when. A stay is still an all-day range below (its nights are the
    // point), and an item with no time is still all-day, which is the honest
    // rendering of "some time that day".
    const timed = !isStay(it) && /^\d{2}:\d{2}$/.test(it.startTime || '');
    if (isStay(it)) {
      // all-day, exclusive end (matches the app's night semantics)
      const end = isIsoDate(it.endDate) && diffDays(it.startDate, it.endDate) > 0 ? it.endDate : addDays(it.startDate, 1);
      lines.push(`DTSTART;VALUE=DATE:${compact(it.startDate)}`);
      lines.push(`DTEND;VALUE=DATE:${compact(end)}`);
    } else if (timed) {
      // timed floating event (no Z, no TZID): the traveller's local wall clock
      const st = `${compact(it.startDate)}T${it.startTime.replace(':', '')}00`;
      lines.push(`DTSTART:${st}`);
      // RFC 5545 3.8.2.2: DTEND MUST be later than DTSTART, and a strict client
      // DROPS an event that breaks it. validateItem deliberately accepts a
      // flight landing the same day at an EARLIER local clock (a date-line
      // crossing, or any westbound hop that gains hours), so composing the two
      // stored fields used to write exactly such an event. The app holds no
      // timezone data and so cannot turn those two wall clocks into a real
      // duration; the honest rendering is the zero-length point event the
      // no-end-time branch below already writes. Compared as strings because
      // both are the same fixed-width YYYYMMDDTHHMMSS shape.
      // An end time with no end date ends the same day, as every other surface
      // reads it.
      const endD = isIsoDate(it.endDate) ? it.endDate : it.startDate;
      const en = /^\d{2}:\d{2}$/.test(it.endTime || '')
        ? `${compact(endD)}T${it.endTime.replace(':', '')}00`
        : '';
      lines.push(`DTEND:${en && en > st ? en : st}`);
    } else {
      // untimed: single all-day event
      lines.push(`DTSTART;VALUE=DATE:${compact(it.startDate)}`);
      lines.push(`DTEND;VALUE=DATE:${compact(addDays(it.startDate, 1))}`);
    }
    // An off-plan item still goes into the calendar, as what it is: RFC 5545
    // STATUS:TENTATIVE, and named in the summary, because most calendars draw
    // TENTATIVE no differently and the summary is what is read.
    const offPlan = !isPlanOn(it);
    lines.push(`SUMMARY:${icsEscapeText((offPlan ? PLAN_LABELS[planStateOf(it)] + ': ' : '') + icsSummaryText(it))}`);
    if (offPlan) lines.push('STATUS:TENTATIVE');
    if (it.location) lines.push(`LOCATION:${icsEscapeText(it.location)}`);
    const descParts = [];
    if (it.details) descParts.push(it.details);
    // The confirmation code IS carried into the calendar, labelled, on its own
    // line: the phone calendar entry is what a traveller opens at the gate, and
    // that is precisely the moment the code is needed. It rides in DESCRIPTION
    // rather than a column of its own because ICS has no field for it.
    if (it.confirmation) descParts.push('Ref: ' + it.confirmation);
    descParts.push('Status: ' + statusLabel(it));
    if (planLabel(it)) descParts.push('Plan: ' + planLabel(it));
    // The booking deadline and the payment tag ride along for the same reason
    // the code does: they are what you check on the phone, away from the app.
    // Each line exists only when its field does, so an item carrying neither
    // has exactly the description it always had.
    if (isIsoDate(it.bookBy)) descParts.push('Book by: ' + icsDate(it.bookBy));
    if (PAYMENT_LABEL[it.payment]) descParts.push('Payment: ' + PAYMENT_LABEL[it.payment]);
    if (it.costNote) descParts.push(it.costNote);
    lines.push(`DESCRIPTION:${icsEscapeText(descParts.join('\n'))}`);
    lines.push('END:VEVENT');
    return lines;
  }

  /**
   * The Book-by date as something that actually notifies, rather than the
   * `Book by:` line of prose it has always been inside the item's own
   * DESCRIPTION. The whole point of a booking deadline is that it matters when
   * you are away from this app, and until now honouring one meant hand-making a
   * separate calendar reminder for every to-book item.
   *
   * WHY A SEPARATE ALL-DAY VEVENT AND NOT A VALARM ON THE ITEM'S EVENT.
   * `bookBy` is a DATE. The traveller typed "June 1", never "June 1 at 09:00",
   * and nothing in the stored data justifies a clock time. Two shapes were on
   * the table:
   *
   *   1. An alarm on the item's own VEVENT. RFC 5545 3.8.6.3 defines TRIGGER as
   *      a DURATION, or a DATE-TIME that "MUST specify a UTC-formatted
   *      DATE-TIME value". There is no TRIGGER;VALUE=DATE in the grammar at
   *      all, so an absolute date-valued trigger is simply not emittable, and
   *      the UTC DATE-TIME form needs an instant this app does not have. The
   *      relative DURATION form IS legal, but it is measured from DTSTART and
   *      therefore inherits the ITEM's clock: a 23:55 flight would ping at
   *      23:55 on the deadline day, and a fixed offset would silently invent a
   *      time exactly the way a hardcoded 09:00 would.
   *
   *   2. An all-day VEVENT on the bookBy date. DTSTART;VALUE=DATE with an
   *      exclusive DTEND the next day is how every calendar expresses "this
   *      whole day, no clock time"; it is what the stay branch of icsEvent
   *      already writes, and Google, Apple and Outlook all render it in the
   *      day's all-day band and apply the READER's own all-day notification
   *      preference to it.
   *
   * So: shape 2, carrying one VALARM. ACTION:DISPLAY requires DESCRIPTION and
   * TRIGGER (RFC 5545 3.6.6, dispprop), and the trigger is the relative PT0S -
   * the start of the deadline day, which is the earliest instant the stored
   * date actually justifies and is derived from the deadline itself rather than
   * picked out of the air.
   *
   * A distinct UID (`<id>-bookby@...`) keeps it from colliding with the item's
   * own event if the file is ever re-imported.
   */
  function icsDeadlineEvent(it, stamp) {
    if (!openBookingDeadline(it)) return null;
    const summary = icsEscapeText('Book by: ' + icsSummaryText(it));
    const lines = ['BEGIN:VEVENT', `UID:${it.id}-bookby@trip-planner.shevato.com`];
    if (stamp) lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${icsCompact(it.bookBy)}`);
    lines.push(`DTEND;VALUE=DATE:${icsCompact(addDays(it.bookBy, 1))}`);
    lines.push(`SUMMARY:${summary}`);
    if (it.location) lines.push(`LOCATION:${icsEscapeText(it.location)}`);
    // Why this day matters, in the one place the traveller will be reading it.
    const desc = [`Still to book: ${icsSummaryText(it)}.`, `The item itself is on ${icsDate(it.startDate)}.`];
    if (it.confirmation) desc.push('Ref: ' + it.confirmation);
    lines.push(`DESCRIPTION:${icsEscapeText(desc.join('\n'))}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${summary}`, 'TRIGGER;RELATED=START:PT0S', 'END:VALARM');
    lines.push('END:VEVENT');
    return lines;
  }

  // Builds a VCALENDAR string with CRLF line endings (RFC 5545 requires them
  // inside the file content; this is the generated STRING, not a source file).
  /**
   * RFC 5545 content lines are folded at 75 OCTETS, and a continuation begins
   * with one space. Google and Apple tolerate long lines, strict validators and
   * some Outlook builds do not, and a details field of 500 characters produces
   * lines far past the limit. Counting is by UTF-8 length rather than by
   * character, and a surrogate pair is never split down the middle.
   */
  function icsFold(line) {
    const bytes = str => new TextEncoder().encode(str).length;
    if (bytes(line) <= 75) return line;
    const out = [];
    let cur = '', limit = 75; // continuations carry a leading space, so 74 of content
    for (const ch of line) { // iterating by code POINT keeps pairs together
      if (bytes(cur + ch) > limit) { out.push(cur); cur = ' ' + ch; limit = 75; }
      else cur += ch;
    }
    if (cur) out.push(cur);
    return out.join('\r\n');
  }

  /**
   * `stamp` is injectable so a test can pin the output; production passes
   * nothing and gets the current time, which is what DTSTAMP means (when this
   * calendar object was created). RFC 5545 lists it as REQUIRED in a VEVENT.
   */
  function buildIcs(trip, stamp) {
    const now = (stamp instanceof Date ? stamp : new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const out = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Shevato//Trip Planner//EN',
      `X-WR-CALNAME:${icsEscapeText(trip.name || 'Trip')}`,
    ];
    for (const it of sortedItems(trip)) {
      if (!it || it.status === 'cancelled') continue;
      const ev = icsEvent(it, now);
      if (ev) out.push(...ev);
      // Immediately after the item it belongs to, so the pairing is obvious to
      // anyone reading the file, and so a client that lists by insertion order
      // keeps them together.
      const due = icsDeadlineEvent(it, now);
      if (due) out.push(...due);
    }
    out.push('END:VCALENDAR');
    return out.map(icsFold).join('\r\n') + '\r\n';
  }

  // ---------- GPX export ----------
  // The route the Map view draws, as a file a GPS app or My Maps can open. It
  // takes ALREADY-LOCATED stops ({ name, lat, lon }) rather than a trip: the
  // coordinates come from the geocode cache the map already filled, and this
  // file must never be the thing that starts a geocoding run (Nominatim is one
  // request a second under a policy that forbids bulk).
  const xmlEscape = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  function buildGpx(stops) {
    const out = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Shevato Trip Planner" xmlns="http://www.topografix.com/GPX/1/1">',
    ];
    // The last waypoint WRITTEN, not the last stop seen: a stop with no
    // coordinate is dropped rather than sent to 0,0 (a waypoint in the Gulf of
    // Guinea is worse than a missing one), and dropping it must not leave the
    // same place written twice in a row.
    let lastKey = '';
    for (const stop of (Array.isArray(stops) ? stops : [])) {
      if (!stop || !validCoord(stop.lat, stop.lon)) continue;
      const name = String(stop.name == null ? '' : stop.name).trim();
      // mapStops' rule: coming back to a city later in the trip is a second
      // waypoint, two items in the same city back to back are one.
      const key = name.toLowerCase();
      if (key && key === lastKey) continue;
      lastKey = key;
      // Fixed decimals, never the default number formatting: a coordinate near
      // zero prints as "1e-7" there, which is not a valid xsd:decimal.
      out.push(`  <wpt lat="${Number(stop.lat).toFixed(6)}" lon="${Number(stop.lon).toFixed(6)}">`);
      out.push(`    <name>${xmlEscape(name)}</name>`);
      out.push('  </wpt>');
    }
    out.push('</gpx>');
    return out.join('\n') + '\n';
  }

  // ---------- CSV export ----------
  // Pure so the round trip is testable: the `cost` column is the STORED number,
  // sign and all, which is what makes a spreadsheet SUM over it equal the app's
  // own total even with refunds in the mix. Display wording ("Refund $120.00")
  // never reaches this file. estCost keeps its own column for the same reason:
  // a guess must not land in a column people total.
  // `confirmation` IS exported, and it is appended rather than slotted next to
  // the other booking columns: a spreadsheet people already built against this
  // header keeps every existing column at the index it had. Leaving the code out
  // would make the CSV the one export that silently drops it.
  // `travelers` is appended last for the same reason `confirmation` is: a
  // spreadsheet already built against this header keeps every prior column at
  // the index it had. It carries who a cost is split between (the whole point of
  // a CSV export of a shared trip is a split-the-bill sheet), empty meaning the
  // cost is shared across everyone.
  // `bookBy` and `paymentMethod` are appended after those two, for that same
  // reason again: never in the middle. paymentMethod prints the picker's own
  // wording ("Prepaid / already paid") rather than the stored token, because a
  // CSV is read by a person; bookBy stays ISO like every other date column.
  // `category` is APPENDED (the column-order contract: older spreadsheets keep
  // their columns): the food & drink kind for a meal row, empty otherwise.
  // `plan` is appended after it the same way: planLabel, empty when planned.
  function csvColumns(base) {
    return ['startDate', 'startTime', 'endDate', 'endTime', 'nights', 'type', 'title', 'location',
      'details', 'status', 'cost', 'costCurrency', `costIn${base}`, 'estimatedCost',
      'estimatedCostCurrency', 'costNote', 'confirmation', 'travelers', 'bookBy', 'paymentMethod', 'category', 'plan'];
  }
  const csvCell = v => `"${String(v).replace(/"/g, '""')}"`;
  // A cell whose TEXT begins with =, +, - or @ is a formula to Excel, Sheets
  // and LibreOffice, and quoting does not stop it. Trip titles, places and
  // notes can arrive from a share link a stranger sent, so the text columns
  // get a leading apostrophe (the spreadsheet convention for "this is
  // literal"). Numeric columns must NOT go through this: a refund is a real
  // negative number and the "spreadsheet SUM equals the app total" property
  // depends on it staying one.
  const csvTextCell = v => {
    const s = String(v == null ? '' : v);
    return csvCell(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
  };
  function buildCsv(trip, base, ratesObj) {
    const cur = base || trip.currency || 'USD';
    const lines = [csvColumns(cur).join(',')];
    for (const it of sortedItems(trip)) {
      const from = it.costCurrency || cur;
      const conv = it.cost != null && it.cost !== '' ? convertAmount(Number(it.cost), from, cur, ratesObj) : null;
      // Two escapers on purpose: `csvCell` for machine-written columns
      // (dates, numbers, enum labels), `csvTextCell` for anything a person or
      // a share link can put words in.
      lines.push([
        csvCell(it.startDate), csvCell(it.startTime || ''), csvCell(it.endDate || ''),
        csvCell(it.endTime || ''), csvCell(nights(it) ?? ''),
        csvCell(it.type), csvTextCell(it.title), csvTextCell(it.location || ''),
        csvTextCell(it.details || ''),
        csvCell(statusLabel(it)),
        csvCell(it.cost ?? ''), csvCell(from), csvCell(conv == null ? '' : conv.toFixed(2)),
        csvCell(it.estCost ?? ''), csvCell(it.estCost != null ? (it.estCostCurrency || cur) : ''),
        csvTextCell(it.costNote || ''), csvTextCell(it.confirmation || ''),
        csvTextCell(Array.isArray(it.travelers) ? it.travelers.join('; ') : ''),
        csvCell(it.bookBy || ''), csvCell(PAYMENT_LABEL[it.payment] || ''),
        csvCell(mealLabel(itemMealKind(it))),
        csvCell(planLabel(it)),
      ].join(','));
    }
    return lines.join('\n');
  }

  // ---------- currency conversion ----------
  // ratesObj = { base, rates } where rates[X] = units of X per 1 base unit
  // (the shape frankfurter.app returns for ?from=<base>). Returns null when a
  // needed rate is missing so callers can flag the amount as unconverted.
  function convertAmount(amount, from, to, ratesObj) {
    if (from === to) return amount;
    if (!ratesObj || !ratesObj.rates) return null;
    const base = ratesObj.base, table = ratesObj.rates;
    const inBase = from === base ? amount : (table[from] != null ? amount / table[from] : null);
    if (inBase === null) return null;
    if (to === base) return inBase;
    if (table[to] == null) return null;
    return inBase * table[to];
  }

  // Sums item costs into toCurrency. Items whose currency cannot be converted
  // are collected in `unconverted` and left out of the total (never a 1:1 fake).
  function sumInCurrency(items, toCurrency, ratesObj) {
    let total = 0;
    const unconverted = [];
    for (const it of items) {
      if (it.cost == null || it.cost === '' || isNaN(it.cost)) continue;
      const from = it.costCurrency || toCurrency;
      const c = convertAmount(Number(it.cost), from, toCurrency, ratesObj);
      if (c === null) unconverted.push(it);
      else total += c;
    }
    return { total, unconverted };
  }

  // ---------- per-traveller cost split ----------
  // Trimmed, de-duplicated (case-insensitive) traveller names, capped at 6.
  // This cap and trim are the ONE gate every path funnels through: the trip
  // form, a JSON/backup import and an item's own assignment all normalize here,
  // so a malformed name cannot enter from any direction.
  function normalizeTravelers(list) {
    if (!Array.isArray(list)) return [];
    const out = [], seen = new Set();
    for (const raw of list) {
      const name = String(raw == null ? '' : raw).trim().slice(0, 40);
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
      if (out.length === 6) break;
    }
    return out;
  }

  // Which named travellers an item is assigned to, canonicalised against the
  // roster. An EMPTY result means "Everyone" (see travelerTotals): a `travelers`
  // entry naming somebody the trip no longer lists is dropped here, so a stale
  // name can never conjure a share for a person who is not on the trip.
  function assignedTravelers(item, names) {
    const canon = new Map(names.map(n => [n.toLowerCase(), n]));
    const out = [];
    if (Array.isArray(item && item.travelers)) {
      for (const raw of item.travelers) {
        const c = canon.get(String(raw == null ? '' : raw).trim().toLowerCase());
        if (c && !out.includes(c)) out.push(c);
      }
    }
    return out;
  }

  // ---------- uneven cost splits ----------
  // A shared cost is rarely even: one person's solo upgrade, one person covering
  // the table. An item may therefore carry `splitAmounts`, a hand-entered amount
  // per assigned traveller IN THE ITEM'S OWN CURRENCY, which the per-traveller
  // split and the settle-up ledger both spend instead of dividing.
  //
  // The even divide stays the default and stays untouched: nothing below runs
  // for an item without `splitAmounts`, so a trip that never used this feature
  // produces byte-for-byte the numbers it did before.

  // What the "Split by amount" inputs open with: the even divide, already
  // rounded to cents and guaranteed to add back UP to the cost. A $100 three-way
  // split is 33.34 / 33.33 / 33.33, never three 33.33s leaving a cent
  // unaccounted for, because the amounts must sum to the cost to be saved and a
  // default nobody can save is a trap. The odd cents go to the first travellers
  // in roster order, so the same item always opens on the same numbers.
  function evenSplitAmounts(cost, names) {
    const out = {};
    const list = Array.isArray(names) ? names : [];
    // the same "is there a cost here at all" test every money block runs: a
    // blank cost is nothing to divide, not a row of zeroes
    if (cost == null || cost === '' || isNaN(cost)) return out;
    const total = Math.round(Number(cost) * 100);
    if (!list.length || !Number.isFinite(total)) return out;
    const base = Math.trunc(total / list.length);
    // sign follows the total, so a refund splits the same way a charge does
    const step = total < 0 ? -1 : 1;
    let rest = total - base * list.length;
    for (const name of list) {
      let cents = base;
      if (rest !== 0) { cents += step; rest -= step; }
      out[name] = cents / 100;
    }
    return out;
  }

  // Sum of a hand-entered split, or null when any entry is not a number.
  // Added in whole CENTS: 70.1 + 29.9 is 100.00000000000001 in binary floating
  // point, and a traveller who typed a correct split must never be told it is
  // wrong by a rounding artefact.
  function splitAmountsSum(amounts, names) {
    let cents = 0;
    for (const n of (Array.isArray(names) ? names : [])) {
      const raw = amounts ? amounts[n] : undefined;
      if (raw === '' || raw == null) return null;
      const v = Number(raw);
      if (!Number.isFinite(v)) return null;
      cents += Math.round(v * 100);
    }
    return cents / 100;
  }

  // Does a hand-entered split still account for the whole cost, to the cent?
  // This is the one gate: the form blocks a save that fails it, and every
  // consumer below refuses to spend a split that fails it.
  function splitAmountsMatch(cost, amounts, names) {
    const sum = splitAmountsSum(amounts, names);
    if (sum === null) return false;
    const target = Math.round(Number(cost) * 100);
    if (!Number.isFinite(target)) return false;
    return Math.round(sum * 100) === target;
  }

  // The per-person amounts an item's cost actually splits into, in the ITEM's
  // own currency, or null when there is no hand-entered split to honour and the
  // caller's even divide stands.
  //
  // A custom split is only honoured while it still DESCRIBES the item in front
  // of us: a finite cost, 2+ named travellers (never "Everyone", which has no
  // fixed roster to key amounts by), one finite amount for each of exactly those
  // people, and a total that still adds up to the cost. Anything else (a
  // traveller dropped from the trip, a cost edited elsewhere, a hand-edited
  // import or share link) falls back to the even divide rather than paying out a
  // stale set of numbers that no longer adds up to what was spent.
  function customSplitShares(item, names) {
    if (!item || !item.splitAmounts || typeof item.splitAmounts !== 'object') return null;
    if (item.cost == null || item.cost === '' || isNaN(item.cost)) return null;
    const assigned = assignedTravelers(item, Array.isArray(names) ? names : []);
    if (assigned.length < 2) return null;
    if (Object.keys(item.splitAmounts).length !== assigned.length) return null;
    const out = {};
    for (const n of assigned) {
      const raw = item.splitAmounts[n];
      if (raw === '' || raw == null) return null;
      const v = Number(raw);
      if (!Number.isFinite(v)) return null;
      out[n] = v;
    }
    if (!splitAmountsMatch(item.cost, out, assigned)) return null;
    return out;
  }

  // Per-traveller cost split, in the trip's own currency.
  //
  // RETURN SHAPE: a plain object mapping each named traveller to their numeric
  // share total, converted amounts only, e.g. { Alex: 130, Sam: 80 }. That map
  // is the whole ENUMERABLE return, so it compares equal to the bare totals a
  // caller expects and iterates cleanly. The per-traveller list of amounts that
  // could NOT be converted rides along as a NON-ENUMERABLE `unconverted`
  // property ({ [name]: [item, ...] }): the render reads it to flag a traveller
  // amber (their number is honestly short, never silently under-counted),
  // exactly as the trip-wide Confirmed total flags itself, while an equality
  // check or a for..in over the totals never trips on it.
  //
  // Which items count: every item countsTowardPlan keeps (not cancelled, and on
  // the plan or already booked) carrying a finite cost, matching
  // tripStats/tripMoney's base filter. An
  // item assigned to nobody (item.travelers empty or absent) is "Everyone" and
  // splits evenly across ALL named travellers; an item assigned to a subset
  // splits evenly across that subset. Division is at full precision and only
  // formatted at display, so a $60 item split two ways is exactly $30 each.
  // `ratesObj` is the same { base, rates } sumInCurrency takes; an amount whose
  // currency cannot be converted adds nothing to the number and is recorded
  // under every traveller who owed a share of it.
  //
  // An item carrying a valid hand-entered split (see customSplitShares) spends
  // those amounts instead of dividing: a $100 dinner split 70/30 is 70 and 30
  // here, never 50 and 50. Each share converts on its own, which is the same
  // arithmetic as converting the total and splitting it, conversion being a
  // multiplication.
  function travelerTotals(trip, ratesObj) {
    const names = normalizeTravelers(trip && trip.travelers);
    const totals = {}, unconverted = {};
    Object.defineProperty(totals, 'unconverted', { value: unconverted, enumerable: false });
    if (names.length < 2) return totals;
    for (const n of names) { totals[n] = 0; unconverted[n] = []; }
    const base = (trip && trip.currency) || 'USD';
    for (const it of (trip.items || [])) {
      if (!countsTowardPlan(it)) continue;
      if (it.cost == null || it.cost === '' || isNaN(it.cost)) continue;
      const assigned = assignedTravelers(it, names);
      const payers = assigned.length ? assigned : names; // Everyone, never "nobody"
      const from = it.costCurrency || base;
      const conv = convertAmount(Number(it.cost), from, base, ratesObj);
      const custom = customSplitShares(it, names);
      for (const n of payers) {
        if (conv === null) unconverted[n].push(it);
        else if (custom) totals[n] += convertAmount(custom[n], from, base, ratesObj);
        else totals[n] += conv / payers.length;
      }
    }
    return totals;
  }

  // ---------- settle up (who owes whom) ----------
  // travelerTotals answers "what did this trip cost each of us"; this answers
  // the question that actually gets asked at the end of it, "so who pays who".
  //
  // WHICH ITEMS COUNT, and why this filter is narrower than travelerTotals':
  // only a BOOKED item, with a convertible cost, that names who actually paid.
  // A "to book" cost is money nobody has handed over yet, so settling it would
  // invent a debt; an item with no `paidBy` is money we were never told about.
  // Both are deliberately worth $0 here even though they still count towards a
  // traveller's share above, so the two blocks answer two different questions
  // and neither one lies.
  //
  // RETURN SHAPE: an array of { from, to, amount } payments, from = the debtor,
  // to = the creditor, amount in the trip's currency, netted down to the fewest
  // payments that clear every balance. `tracked` (how many item costs carried a
  // usable payer) and `unconverted` (booked, paid-for items whose currency we
  // could not convert) ride along as NON-ENUMERABLE properties so a deepEqual
  // against a plain array of payments still holds: the render needs `tracked` to
  // tell "nobody recorded a payer" (say so, do not print a wall of $0.00) apart
  // from "everyone is already square".
  //
  // A `paidBy` naming somebody the trip no longer lists (renamed, removed) is
  // matched case-insensitively to the roster and otherwise ignored entirely,
  // the same treatment an item's `travelers` assignment gets: a stale name can
  // never conjure a debt for a person who is not on the trip.
  function settlements(trip, ratesObj) {
    const names = normalizeTravelers(trip && trip.travelers);
    const out = [];
    const unconverted = [];
    let tracked = 0;
    const finish = () => {
      Object.defineProperty(out, 'unconverted', { value: unconverted, enumerable: false });
      Object.defineProperty(out, 'tracked', { value: tracked, enumerable: false });
      return out;
    };
    if (names.length < 2) return finish();
    const base = (trip && trip.currency) || 'USD';
    const canon = new Map(names.map(n => [n.toLowerCase(), n]));
    const net = {};
    for (const n of names) net[n] = 0;
    for (const it of (trip.items || [])) {
      if (it.status !== 'booked') continue;
      if (it.cost == null || it.cost === '' || isNaN(it.cost)) continue;
      const payer = canon.get(String(it.paidBy == null ? '' : it.paidBy).trim().toLowerCase());
      if (!payer) continue;
      const from = it.costCurrency || base;
      const conv = convertAmount(Number(it.cost), from, base, ratesObj);
      if (conv === null) { unconverted.push(it); continue; }
      tracked++;
      const assigned = assignedTravelers(it, names);
      const owers = assigned.length ? assigned : names; // Everyone, never "nobody"
      // a hand-entered split is what each of them actually owes, so the ledger
      // clears the debt that was agreed rather than the one an even divide
      // would have invented
      const custom = customSplitShares(it, names);
      net[payer] += conv;
      for (const n of owers) {
        net[n] -= custom ? convertAmount(custom[n], from, base, ratesObj) : conv / owers.length;
      }
    }
    // Round to cents BEFORE pairing. Netting at full precision leaves balances
    // like -33.33333 that pair into a 0.0000001 payment, i.e. a "Sam owes Alex
    // $0.00" line, which is worse than no line at all.
    const cents = n => Math.round(n * 100) / 100;
    const rank = new Map(names.map((n, i) => [n, i]));
    const creditors = [], debtors = [];
    for (const n of names) {
      const v = cents(net[n]);
      if (v >= 0.005) creditors.push({ name: n, amt: v });
      else if (v <= -0.005) debtors.push({ name: n, amt: -v });
    }
    // Largest against largest is the classic greedy minimum-payments pairing.
    // Ties break on roster order so the same trip always renders the same rows.
    const bySize = (a, b) => b.amt - a.amt || rank.get(a.name) - rank.get(b.name);
    creditors.sort(bySize);
    debtors.sort(bySize);
    let ci = 0, di = 0;
    while (ci < creditors.length && di < debtors.length) {
      const c = creditors[ci], d = debtors[di];
      const pay = cents(Math.min(c.amt, d.amt));
      if (pay >= 0.005) out.push({ from: d.name, to: c.name, amount: pay });
      c.amt = cents(c.amt - pay);
      d.amt = cents(d.amt - pay);
      if (c.amt < 0.005) ci++;
      if (d.amt < 0.005) di++;
    }
    return finish();
  }

  // ---------- cost by type ----------
  // "Where did the money go", one row per item type that has at least one
  // BOOKED costed item, biggest first. Booked-only is the same filter the
  // Confirmed total uses, so these rows add up to that number rather than to
  // some third figure nothing else on the page shows.
  //
  // A type with nothing booked and costed gets NO row: a $0.00 placeholder for
  // a type the trip never used reads as "we spent nothing on transport" when
  // the truth is "there is no transport here". A type whose amount could not be
  // converted still gets its row, carrying the offending items in `unconverted`
  // so the render can flag it amber, because dropping the row would hide money.
  // 'food' is a DISPLAY grouping (activity + meal, see itemMealKind), not a
  // storage type: costsByType emits it so the breakdown separates dinners
  // from museums, exactly the split the form's type picker now offers.
  const TYPE_SORT = ['flight', 'transport', 'local', 'activity', 'food', 'stay', 'note'];
  function costsByType(trip, ratesObj) {
    const base = (trip && trip.currency) || 'USD';
    const rows = new Map();
    for (const it of ((trip && trip.items) || [])) {
      if (it.status !== 'booked') continue;
      if (it.cost == null || it.cost === '' || isNaN(it.cost)) continue;
      // dinners and museums are different money: food & drink gets its own row
      const key = itemMealKind(it) ? 'food' : it.type;
      let row = rows.get(key);
      if (!row) { row = { type: key, total: 0, unconverted: [] }; rows.set(key, row); }
      const conv = convertAmount(Number(it.cost), it.costCurrency || base, base, ratesObj);
      if (conv === null) row.unconverted.push(it);
      else row.total += conv;
    }
    const ord = t => { const i = TYPE_SORT.indexOf(t); return i < 0 ? TYPE_SORT.length : i; };
    return [...rows.values()].sort((a, b) => b.total - a.total || ord(a.type) - ord(b.type));
  }

  // Bar length per "Cost by type" row, as a 0..1 share of the LARGEST row, so
  // the ranking those rows already carry is readable without comparing four
  // amounts digit by digit. The biggest row is always exactly 1.
  //
  // A row can total zero or less (a refund cancelling a booking out), and those
  // get no bar rather than a backwards one; if no row is positive at all there
  // is no meaningful largest, so nothing gets a bar. Which rows exist is
  // costsByType's decision, never this one: a zero bar is still a row.
  function typeBarShares(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const amount = r => { const v = Number(r && r.total); return Number.isFinite(v) ? v : 0; };
    const max = list.reduce((m, r) => Math.max(m, amount(r)), 0);
    return list.map(r => (max > 0 ? Math.max(0, amount(r)) / max : 0));
  }

  // ---------- cash needed, per currency ----------
  // "How much yen do I actually have to carry" is a question no converted grand
  // total can answer, so this is the ONE money block that never converts: each
  // row is the sum of the cash-tagged costs entered in that currency, in that
  // currency. An item with no `payment` tag is not counted, because "not
  // tracked" is the absence of a claim, not a claim that a card will do.
  //
  // Cancelled items drop out (that money is not going anywhere), and so does an
  // unbooked item off the plan (countsTowardPlan), a blank cost
  // contributes nothing, and a negative amount (a refund of cash) nets into its
  // currency rather than being hidden: a row may legitimately read zero or
  // negative. A currency nobody tagged as cash simply has no row, never a $0.00
  // placeholder, the same rule costsByType follows.
  //
  // Returns [{ currency, total }] sorted by currency code so the block is
  // stable across renders, and totals are rounded to cents before display for
  // the same reason settlements rounds before pairing.
  function cashNeeded(trip) {
    const base = (trip && trip.currency) || 'USD';
    const sums = new Map();
    for (const it of ((trip && trip.items) || [])) {
      if (!it || it.payment !== 'cash' || !countsTowardPlan(it)) continue;
      if (it.cost == null || it.cost === '' || isNaN(it.cost)) continue;
      const cur = it.costCurrency || base;
      sums.set(cur, (sums.get(cur) || 0) + Number(it.cost));
    }
    return [...sums.entries()]
      .map(([currency, total]) => ({ currency, total: Math.round(total * 100) / 100 }))
      .sort((a, b) => a.currency < b.currency ? -1 : 1);
  }

  // ---------- base64url (share links) ----------
  const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function bytesToBase64url(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
      const has1 = i + 1 < bytes.length, has2 = i + 2 < bytes.length;
      out += B64URL[b0 >> 2];
      out += B64URL[((b0 & 3) << 4) | (has1 ? b1 >> 4 : 0)];
      if (has1) out += B64URL[((b1 & 15) << 2) | (has2 ? b2 >> 6 : 0)];
      if (has2) out += B64URL[b2 & 63];
    }
    return out;
  }
  function base64urlToBytes(str) {
    const lookup = {};
    for (let i = 0; i < B64URL.length; i++) lookup[B64URL[i]] = i;
    const bytes = [];
    for (let i = 0; i < str.length; i += 4) {
      const c0 = lookup[str[i]], c1 = lookup[str[i + 1]];
      const c2 = str[i + 2] !== undefined ? lookup[str[i + 2]] : undefined;
      const c3 = str[i + 3] !== undefined ? lookup[str[i + 3]] : undefined;
      bytes.push((c0 << 2) | (c1 >> 4));
      if (c2 !== undefined) bytes.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 !== undefined) bytes.push(((c2 & 3) << 6) | c3);
    }
    return new Uint8Array(bytes);
  }

  // ---------- continuity gaps ----------
  // Consecutive non-cancelled stays in different cities (the tripLegs pairing)
  // with no non-cancelled flight/transport dated inside [from.endDate, to.startDate].
  // Deliberately flight/transport only: `local` moves you around ONE city, so a
  // taxi dated between two cities is not how you got from one to the other and
  // must not silence the warning.
  function transportGaps(trip) {
    const stays = sortedItems(trip).filter(it => isStay(it) && it.status !== 'cancelled' && (it.location || '').trim());
    const transports = trip.items.filter(it => (it.type === 'flight' || it.type === 'transport') && it.status !== 'cancelled');
    const gaps = [];
    for (let i = 1; i < stays.length; i++) {
      const from = stays[i - 1], to = stays[i];
      if (from.location.trim().toLowerCase() === to.location.trim().toLowerCase()) continue;
      const gapStart = from.endDate, gapEnd = to.startDate;
      if (!isIsoDate(gapStart) || !isIsoDate(gapEnd)) continue;
      const covered = transports.some(tr => {
        const inRange = d => isIsoDate(d) && d >= gapStart && d <= gapEnd;
        return inRange(tr.startDate) || inRange(tr.endDate);
      });
      if (!covered) {
        gaps.push({
          fromId: from.id, toId: to.id,
          fromLocation: from.location.trim(), toLocation: to.location.trim(),
          gapStart, gapEnd,
        });
      }
    }
    return gaps;
  }

  // ---------- connections between travel legs ----------
  const TRAVEL_TYPE = { flight: 1, transport: 1, local: 1 };
  const TIME_RE = /^\d{2}:\d{2}$/;
  // Under this many minutes between landing and the next departure is worth a
  // second look. 45 is the low end of what airports themselves publish as a
  // minimum connecting time, and it is also about the shortest station-to-train
  // change that survives a small delay.
  const TIGHT_CONNECTION_MIN = 45;
  // Two legs are only a CONNECTION when they belong to the same journey. Sort
  // adjacency alone cannot tell an outbound from a return: on a two-flight trip
  // the flight home is adjacent to the flight out, and one mistyped arrival date
  // would then be reported as an "impossible connection" across three weeks,
  // which is noise on top of the far-outside-date error that already names the
  // typo. A day is the honest cutoff: it still covers a red-eye that lands at
  // 06:00 and a same-evening change, and nothing anybody would call a connection
  // sits further apart than that.
  const CONNECTION_WINDOW_MIN = 24 * 60;

  function stampMin(date, time) {
    const [h, m] = time.split(':').map(Number);
    return Math.round(toUtc(date).getTime() / 60000) + h * 60 + m;
  }

  // When a leg lands: its arrival date/time, falling back to the departure
  // date/time for a leg saved with only one clock value (a short hop where the
  // traveller filled in departure alone). Returns null when no time at all was
  // entered, because guessing one would invent the very number being judged.
  //
  // THE OVERNIGHT CASE, and why the fallback is scoped rather than general.
  // The form makes the two arrival fields independently optional: "Lands on
  // (optional, for overnight legs)" and "Landing time (optional)". Fill in only
  // the date and the old code took the DAY from endDate and the CLOCK from
  // startTime, composing an arrival that was never entered. A JFK-LHR leg
  // departing 23:00 on the 1st and landing on the 2nd was read as arriving
  // 23:00 on the 2nd - a full day in the air - and the next morning's train was
  // then reported as an "Impossible connection" against that invented number.
  // The fallback is right for a same-day hop, where reusing the departure clock
  // costs nothing and the leg is over within the day. It is wrong the moment
  // the leg is known to cross midnight, because then the two fields describe
  // different days and the clock cannot be carried between them. Unknown is the
  // honest answer there, and every consumer already handles null: an arrival
  // that cannot be computed simply raises no connection warning.
  function legArrival(it) {
    const crossesMidnight = isIsoDate(it.endDate) && isIsoDate(it.startDate) && it.endDate > it.startDate;
    if (crossesMidnight && !TIME_RE.test(it.endTime || '')) return null;
    const date = isIsoDate(it.endDate) ? it.endDate : it.startDate;
    const time = TIME_RE.test(it.endTime || '') ? it.endTime : (TIME_RE.test(it.startTime || '') ? it.startTime : '');
    if (!isIsoDate(date) || !time) return null;
    return { date, time, min: stampMin(date, time) };
  }
  function legDeparture(it) {
    if (!isIsoDate(it.startDate) || !TIME_RE.test(it.startTime || '')) return null;
    return { date: it.startDate, time: it.startTime, min: stampMin(it.startDate, it.startTime) };
  }

  /**
   * Things booked in a city the traveller has not reached yet.
   *
   * The narrow, low-noise version of "this item is in the wrong place". A blunt
   * city-mismatch check is unusable - staying in Tokyo and spending a day in
   * Nikko is a normal itinerary, not a mistake - so the rule is exactly the one
   * shape that CANNOT be right: an item sitting in the destination of a leg
   * that leaves that same day and lands on a LATER one. You cannot see the
   * Eiffel Tower on the evening you fly out of New York.
   *
   * The QA round found the app building this itself: the Add-item form opens on
   * the departure day, the venue picker then moves the Place to the destination
   * city, and nothing moved the date. The day label is now right about where
   * you are (dayMorningCity), and this is what says the item is not.
   */
  function arrivalConflicts(items) {
    const list = (Array.isArray(items) ? items : []).filter(it => it && it.status !== 'cancelled' && isPlanOn(it));
    const out = [];
    for (const leg of list) {
      if (leg.type !== 'flight' && leg.type !== 'transport') continue;
      if (!isIsoDate(leg.startDate) || !isIsoDate(leg.endDate)) continue;
      if (diffDays(leg.startDate, leg.endDate) <= 0) continue; // same-day leg lands the same day
      const arrival = parseTravelArrival(leg.title);
      const dest = arrival && String(arrival.city || '').trim();
      if (!dest) continue;
      const key = dest.toLowerCase();
      for (const it of list) {
        if (it === leg || isStay(it)) continue;          // a stay's own check-in is the arrival
        if (it.startDate !== leg.startDate) continue;    // only the departure day
        if (String(it.location || '').trim().toLowerCase() !== key) continue;
        out.push({ id: it.id, title: it.title || '(untitled)', city: dest,
          legId: leg.id, legTitle: leg.title || '', arriveDate: leg.endDate });
      }
    }
    return out;
  }

  // Adjacent travel legs (nothing else scheduled between them) where the second
  // one leaves before the first one lands, or so soon after that the change is
  // unlikely to hold.
  function connectionWarnings(items) {
    const live = [...(items || [])].filter(it => it && it.status !== 'cancelled').sort(bySortKey);
    const stays = live.filter(it => isStay(it) && isIsoDate(it.startDate));
    // A connection is between two LEGS, and "the next leg" is not "the next
    // row". Walking the whole sorted list and skipping a pair whose ends are
    // not both travel meant anything logged in between broke it: a note on the
    // departure day, a coffee at the airport, the dinner booked for that
    // evening. The warning therefore went silent on exactly the trips that have
    // things planned - 16:30 landing, 17:00 bus, one note between them and
    // nothing was said. Filtering to the legs first is what makes the
    // comparison mean what it claims; everything below it (the timeless-leg
    // skip, the 24-hour window, the stopover rule) is unchanged, and a leg with
    // no clock time still breaks the chain because neither pair it forms can be
    // read.
    const legs = live.filter(it => TRAVEL_TYPE[it.type]);
    const out = [];
    for (let i = 1; i < legs.length; i++) {
      const from = legs[i - 1], to = legs[i];
      const arr = legArrival(from), dep = legDeparture(to);
      if (!arr || !dep) continue;
      const gap = dep.min - arr.min;
      if (gap >= TIGHT_CONNECTION_MIN) continue;
      if (Math.abs(gap) > CONNECTION_WINDOW_MIN) continue;
      // A bed booked for a night the two legs straddle means this is a stopover,
      // not a connection. Only checked when they actually straddle a night: on a
      // single travel day the hotel you check into that evening says nothing
      // about the twenty minutes between landing and the next departure.
      if (dep.date > arr.date && stays.some(s => s.startDate >= arr.date && s.startDate <= dep.date)) continue;
      // The same leg twice (same title, dates and times) is an entry added
      // twice, not a connection that cannot be made.
      const same = String(from.title || '').trim().toLowerCase() === String(to.title || '').trim().toLowerCase()
        && ['startDate', 'startTime', 'endDate', 'endTime'].every(k => (from[k] || '') === (to[k] || ''));
      out.push({
        kind: same ? 'duplicate' : gap <= 0 ? 'impossible' : 'tight',
        minutes: gap,
        fromId: from.id, toId: to.id,
        fromTitle: from.title || '', toTitle: to.title || '',
        arriveDate: arr.date, arriveTime: arr.time,
        departDate: dep.date, departTime: dep.time,
      });
    }
    return out;
  }

  // ---------- same-clock-time double bookings ----------
  // Two things saved for the identical date AND identical time. Exact match
  // only: the app never asks how long anything lasts, so any "close enough"
  // window would be a guess about durations it does not have. Stays are out by
  // construction (the item form hides the time field for them).
  function sameTimeCollisions(items) {
    const live = [...(items || [])]
      .filter(it => it && it.status !== 'cancelled' && isPlanOn(it) && !isStay(it) && isIsoDate(it.startDate) && TIME_RE.test(it.startTime || ''))
      .sort(bySortKey);
    const out = [];
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i], b = live[j];
        if (a.startDate !== b.startDate || a.startTime !== b.startTime) continue;
        out.push({
          aId: a.id, bId: b.id,
          aTitle: a.title || '', bTitle: b.title || '',
          date: a.startDate, time: a.startTime,
        });
      }
    }
    return out;
  }

  // ---------- booking deadlines ----------
  // The app already says "this is in the past and still To book", which arrives
  // too late for anything that sells out or reprices. An item may carry an
  // optional `bookBy` date; this reports the ones worth acting on NOW.
  //
  // Only a "to book" item qualifies: Booked is done, Decide later is a
  // deliberate maybe and Cancelled is off the trip, so a stored deadline on any
  // of them is history, not a task. An item with no real date of its own is out
  // too, matching validateItem, which has nothing to bound the deadline against.
  //
  // Returns one entry per item, never a merged count, so the panel can name each
  // deadline and link to its row: { id, title, date, daysLeft, kind }, kind
  // 'passed' (deadline behind us, daysLeft negative) or 'due' (inside the
  // window, daysLeft 0..BOOKING_LEAD_DAYS). Sorted by deadline, soonest first.
  const BOOKING_LEAD_DAYS = 7;

  /**
   * "This deadline is still a task", the single rule behind every surface that
   * acts on a Book-by date. The warnings panel counts these down and the .ics
   * export writes a reminder for exactly these, so the two can never disagree
   * about which items are still to book. Everything above about Booked /
   * Decide later / Cancelled and about needing a real item date lives here.
   */
  function openBookingDeadline(it) {
    // nothing to book (noBooking) and nothing committed to (off the plan)
    // raise no reminder; activating the item brings the deadline back
    return !!it && it.status === 'to-book' && it.noBooking !== true && isPlanOn(it)
      && isIsoDate(it.bookBy) && isIsoDate(it.startDate);
  }

  function bookingDeadlines(items, todayStr) {
    if (!isIsoDate(todayStr)) return [];
    const out = [];
    for (const it of (items || [])) {
      if (!openBookingDeadline(it)) continue;
      const daysLeft = diffDays(todayStr, it.bookBy);
      if (daysLeft > BOOKING_LEAD_DAYS) continue;
      out.push({
        id: it.id,
        title: it.title || '',
        date: it.bookBy,
        daysLeft,
        kind: daysLeft < 0 ? 'passed' : 'due',
      });
    }
    return out.sort((a, b) => a.date < b.date ? -1 : (a.date > b.date ? 1 : 0));
  }

  // ---------- pace ----------
  // The one thing the panel says about the SHAPE of a trip rather than a mistake
  // in it: a run of one-night stops reads fine on paper and is exhausting to
  // live, because every day loses its two ends to checking out and checking in.
  // It is an observation, never a task, so the caller files it as info.
  //
  // Under 2 nights per stay is the line because 2 is the first number that buys
  // a whole day in a place: one night is arrive-and-leave, two leaves one full
  // day between the travel halves. Four stays is the smallest run an average can
  // describe - one or two short stops are just how a long trip starts or ends.
  //
  // Nights come from nights(), the same helper the night strip and the timeline
  // count with, so this can never print a figure the strip disagrees with.
  const PACE_MIN_STAYS = 4;
  const PACE_FAST_AVG_NIGHTS = 2;
  function paceAdvisory(items) {
    let stays = 0;
    let total = 0;
    for (const it of (items || [])) {
      if (!it || it.status === 'cancelled') continue;
      const n = nights(it);
      if (n == null) continue;
      stays++;
      total += n;
    }
    if (stays < PACE_MIN_STAYS) return null;
    // rounded BEFORE the comparison, because the rounded figure is what the line
    // prints: an average of 1.96 would otherwise read "averaging 2.0 nights
    // each" under the word "Fast", contradicting itself
    const avg = Math.round((total / stays) * 10) / 10;
    if (avg >= PACE_FAST_AVG_NIGHTS) return null;
    return { stays, nights: total, avg };
  }

  // ---------- trip-in-progress ----------
  function tripPhase(startDate, endDate, todayStr) {
    if (!isIsoDate(startDate) || !isIsoDate(endDate) || !isIsoDate(todayStr)) {
      return { phase: 'before', dayNumber: 0, totalDays: 0 };
    }
    const totalDays = diffDays(startDate, endDate) + 1;
    if (todayStr < startDate) return { phase: 'before', dayNumber: 0, totalDays };
    if (todayStr > endDate) return { phase: 'after', dayNumber: totalDays, totalDays };
    return { phase: 'during', dayNumber: diffDays(startDate, todayStr) + 1, totalDays };
  }

  // A row is "past" when its whole span is behind today: stays by check-out,
  // everything else by its end (or start when it has no end).
  function isPastRow(it, todayStr) {
    if (!isIsoDate(todayStr)) return false;
    if (isStay(it)) return isIsoDate(it.endDate) && it.endDate < todayStr;
    const end = isIsoDate(it.endDate) ? it.endDate : it.startDate;
    return isIsoDate(end) && end < todayStr;
  }

  // ---------- day-by-day cards ----------
  // One card per calendar date from the trip's first dated item to its last,
  // inclusive. Stays split into a 'checkin' event on their start date and a
  // separate 'checkout' event on their end date; a date sitting fully inside a
  // stay with nothing else scheduled reports where you're staying; a date with
  // neither is empty. Cancelled items are kept (with their status) so the day
  // view mirrors the timeline.
  const EVENT_KIND_ORDER = { checkout: 0, item: 1, checkin: 2 };

  // Assumed clock positions for the two stay rows, which carry no time of their
  // own. A hotel takes the room back late morning and hands the next one over
  // mid-afternoon, so an 08:00 activity belongs ABOVE a check-out and a 19:00
  // dinner below a check-in. These drive ORDERING ONLY: they are never put on
  // ev.time and must never be rendered, because we do not know the real times.
  const ASSUMED_CHECKOUT_TIME = '11:00';
  const ASSUMED_CHECKIN_TIME = '15:00';
  // after every clock and every time of day: tonight's bed reached last
  const END_OF_DAY = '24:00';

  // Same shape as sortKey, and the manual order sits in the same place: after
  // the clock, before the type. A stay carries no order (it is in no tie group),
  // so its assumed check-in / check-out position is untouched.
  function eventSortKey(ev) {
    const t = ev.sortTime || '99:99';
    const typeOrd = TYPE_ORDER[ev.item.type] !== undefined ? TYPE_ORDER[ev.item.type] : 9;
    return `${t}|${orderPart(ev.item)}|${typeOrd}|${EVENT_KIND_ORDER[ev.kind]}|${ev.item.createdAt || ''}`;
  }

  // The stay that tells you which city a given date belongs to: the bed you
  // sleep in that night wins, and on the final morning the stay you are
  // checking out of still answers "where am I today". Computed for EVERY day,
  // not only quiet ones, so a busy day never loses its hotel.
  function dayHostStay(items, date) {
    return stayFor(items, date, 'night');
  }

  /**
   * The bed you WAKE UP in on this date, which is a different question from
   * which bed the NIGHT is booked in, and on a handover day they are two
   * hotels in two cities: you check out of Tokyo in the morning and into Kyoto
   * in the evening. dayHostStay answers the night (night coverage, the
   * "staying at" line, the day's city); this answers the morning, and the day's
   * route chain starts from it - measuring an 8:00 Tokyo breakfast from the
   * Kyoto hotel produced a ~232 mi first chip and Directions from the wrong
   * end of the country.
   */
  function dayMorningStay(items, date) {
    return stayFor(items, date, 'morning');
  }

  /**
   * Where the day's route ENDS: the bed the traveller sleeps in tonight (owner
   * report, 2026-12-08: "Ebisuvista Hotel -> Usagi Ramen" never came back).
   * The stays covering tonight are the candidates. When several do, the
   * last one checked into today, in the order the day card lists its
   * check-ins, wins: that is the bed they end up in. Otherwise the stay they
   * are already in. null when no stay covers the night, and null when a
   * travel leg leaves today and lands on a later date: that night is spent in
   * transit, so there is no hotel to return to. Never an invented place.
   */
  function dayEndStay(items, date) {
    const list = Array.isArray(items) ? items : [];
    const overnight = list.some(it => isRouteStop(it) && (it.type === 'flight' || it.type === 'transport')
      && it.startDate === date && isIsoDate(it.endDate) && it.endDate > date);
    if (overnight) return null;
    const covering = list.filter(s => isStay(s) && s.status !== 'cancelled' && (s.location || '').trim()
      && isIsoDate(s.startDate) && isIsoDate(s.endDate) && s.startDate <= date && date < s.endDate);
    const today = covering
      .filter(s => s.startDate === date)
      .map(item => ({ kind: 'checkin', item, sortTime: stayArriveTime(item) || ASSUMED_CHECKIN_TIME }))
      .sort((a, b) => (eventSortKey(a) < eventSortKey(b) ? -1 : 1));
    if (today.length) return today[today.length - 1].item;
    return covering[0] || null;
  }

  // One filter, two orders of preference.
  function stayFor(items, date, which) {
    const stays = (items || []).filter(it => isStay(it) && it.status !== 'cancelled'
      && (it.location || '').trim() && isIsoDate(it.startDate) && isIsoDate(it.endDate));
    const covering = stays.find(s => s.startDate <= date && date < s.endDate);
    const ending = stays.find(s => s.endDate === date);
    return (which === 'morning' ? (ending || covering) : (covering || ending)) || null;
  }

  // What a day tile with nothing on it says. "No plans yet" is only TRUE when
  // nobody is hosting that night: inside a stay the traveller does have a bed
  // and a place, and the tile has to say so now the old cramped "Staying in X"
  // bottom line is gone. The hotel is named rather than the city, because the
  // header chip already carries the city.
  function emptyDayNote(items, date) {
    const host = dayHostStay(items, date);
    if (!host) return 'No plans yet';
    return `Nothing planned, staying at ${(host.title || host.location).trim()}`;
  }

  // "Omaha (OMA)" -> "Omaha". Airport and station codes ride in
  // parentheses and are never a place a geocoder or a traveller recognises.
  function stripPlaceCode(name) {
    return String(name || '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // Origin half of a travel title written as "A to B". Splits on the FIRST
  // " to " so "Tokyo to Kyoto to Osaka" still departs from Tokyo.
  function parseTravelOrigin(title) {
    const m = /^(.*?)\s+to\s+.+$/i.exec(String(title || '').trim());
    return m ? stripPlaceCode(m[1]) : '';
  }

  // Arrival half of the same shape, split on the LAST " to " so "Tokyo to
  // Kyoto to Osaka" arrives in Osaka. Keeps the raw text for a chip label
  // ("Keflavik (KEF)"), the stripped city for a geocode fallback, and the
  // IATA-style code when one rides in the parentheses, which is what lets the
  // bundled airports table place the point exactly.
  function parseTravelArrival(title) {
    const m = /^.+\s+to\s+(.+)$/i.exec(String(title || '').trim());
    if (!m) return null;
    const raw = m[1].trim();
    const city = stripPlaceCode(raw);
    const code = /\(([A-Za-z]{3})\)/.exec(raw);
    if (!city && !code) return null;
    return { label: raw, city, iata: code ? code[1].toUpperCase() : '' };
  }

  // The arrival that OPENS a day: the last flight/transport leg to land on
  // `date` (an overnight leg via its endDate, a same-day leg via its only
  // date) with a parseable "A to B" title and a real arrival clock time -
  // a timeless leg cannot be ordered against the day and claims nothing.
  // The rule stands ONLY when nothing located happens before that arrival:
  // a morning of activities followed by an evening flight out still measures
  // from the morning's own anchor, never from an airport nobody has reached
  // yet. Stay check-ins never block, because the leg into town precedes the
  // bed by construction; that check-in is exactly the stop whose chip should
  // read "airport to hotel".
  function dayArrival(items, date) {
    const list = (Array.isArray(items) ? items : []).filter(it => it && it.status !== 'cancelled');
    const legs = list
      .filter(it => it.type === 'flight' || it.type === 'transport')
      .map(it => ({
        it,
        arrival: parseTravelArrival(it.title),
        time: it.endDate ? (it.endDate === date ? (it.endTime || '') : null)
          : (it.startDate === date ? (it.endTime || it.startTime || '') : null),
      }))
      .filter(l => l.arrival && l.time);
    if (!legs.length) return null;
    const last = legs.sort((a, b) => (a.time < b.time ? -1 : 1))[legs.length - 1];
    // Only a place the traveller actually went to before landing means the day
    // did not start at the arrival; a timed note is not one (isRouteStop).
    const blocked = list.some(it => isRouteStop(it) && !isStay(it) && it.type !== 'flight' && it.type !== 'transport'
      && it.startDate === date && it.startTime && it.startTime < last.time
      && !!(String(it.location || '').trim() || String(it.mapsQuery || '').trim()));
    // `time` rides along so a caller asking about a specific HOUR can tell
    // "before you land" from "after you land" (proposalOrigin needs exactly
    // that to stop measuring an evening drink from the airport).
    return blocked ? null : { item: last.it, time: last.time, ...last.arrival };
  }

  // Items that start on this date, in the order they happen.
  function dayItemsInOrder(items, date) {
    return (items || [])
      .filter(it => it.startDate === date && it.status !== 'cancelled' && !isStay(it))
      .sort(bySortKey);
  }

  // A parenthesised three-letter code ("New York (JFK)", "Tokyo (HND)") is the
  // shape this app's own forms write and imports follow, and no English phrase
  // carries one by accident. It is therefore proof that the half really is a
  // place, available OFFLINE and before any geocode has run.
  const PLACE_CODE_RE = /\([A-Za-z]{3}\)/;

  // The gate every travel-derived city passes. `isResolved` is app.js's
  // cache-only geocode probe and stays the primary signal: a title like "Return
  // to hotel" or "Travel to Shibuya" must never pass "Return"/"Travel"/"hotel"
  // off as a city, because the chip's name also keys the weather lookup.
  //
  // The code check is a SECOND way to say yes, never a way to skip the gate.
  // Without it the label depended on cache warmth: on a cold cache a departure
  // day fell through to the destination city sitting on an activity, so the day
  // you fly OUT of New York was labelled Paris (and drew Paris weather). A
  // parenthesised code answers the same question the cache was being asked, so
  // the honest answer no longer waits on the network.
  function travelCityTrusted(city, rawHalf, isResolved) {
    if (!city) return false;
    if (!isResolved) return true;
    return isResolved(city) || PLACE_CODE_RE.test(String(rawHalf || ''));
  }

  // "Where am I on the MORNING of this day", in precedence order:
  //   stay          -> the bed you woke up in
  //   travel-origin -> the departure city of the day's first travel leg
  //   arrival       -> where a leg LANDS today, for a day nothing leaves on:
  //                    the morning you touch down in Paris is a Paris morning,
  //                    and before this rung existed that day had no city, no
  //                    weather and no assistant context at all
  //   location      -> the first located item of the day
  // Every travel-derived rung passes travelCityTrusted; `location` is the
  // traveller's own typed text and needs no gate.
  //
  // THIS IS THE SINGLE SOURCE OF TRUTH for a day's city: the Days-view chip and
  // its weather, dayAnchor (and so every day route and distance chip), the
  // assistant's day list and its context all read it, so a day can never be two
  // cities on two surfaces.
  function dayMorningCity(items, date, isResolved) {
    const host = dayHostStay(items, date);
    if (host) return { city: host.location.trim(), source: 'stay' };
    const ordered = dayItemsInOrder(items, date);
    const travel = ordered.find(it => it.type === 'flight' || it.type === 'transport');
    if (travel) {
      const origin = parseTravelOrigin(travel.title);
      const rawOrigin = /^(.*?)\s+to\s+.+$/i.exec(String(travel.title || '').trim());
      if (travelCityTrusted(origin, rawOrigin ? rawOrigin[1] : '', isResolved)) {
        return { city: origin, source: 'travel-origin' };
      }
    }
    const landed = dayArrival(items, date);
    if (landed && travelCityTrusted(landed.city, landed.label, isResolved)) {
      return { city: landed.city, source: 'arrival' };
    }
    const located = ordered.find(it => (it.location || '').trim());
    if (located) return { city: located.location.trim(), source: 'location' };
    return { city: '', source: '' };
  }

  // The flight the traveller leaves home on: the first non-cancelled flight of
  // the trip, and the origin half of its "A to B" title. '' when there is no
  // flight or the title is not written that way.
  function departureOrigin(items) {
    const flight = (items || [])
      .filter(it => it.type === 'flight' && it.status !== 'cancelled' && isIsoDate(it.startDate))
      .sort(bySortKey)[0];
    return flight ? parseTravelOrigin(flight.title) : '';
  }

  // A GUESS at the passport, from the one thing the itinerary already knows:
  // people fly out of the country they live in. Domestic first legs count too
  // ("Denver to Miami" still says United States), because the guess is about
  // the origin, not about the trip being international.
  //
  // resolveCountry is injected the same way dayMorningCity takes isResolved:
  // app.js passes a cache-only probe over the SAME geocoder the visa list uses,
  // so this stays pure and never reaches the network. Returns null whenever the
  // guess would be built on nothing (no flight, an unparseable title, an origin
  // the geocoder does not know), and the caller then simply asks, as before.
  // Never a fact and never persisted: visa rules are the highest-stakes thing
  // this app prints, so the UI has to label it as an assumption.
  function suggestedPassport(items, resolveCountry) {
    const origin = departureOrigin(items);
    if (!origin) return null;
    const cc = String((resolveCountry && resolveCountry(origin)) || '').toUpperCase();
    return /^[A-Z]{2}$/.test(cc) ? { cc, origin } : null;
  }

  // The pieces of the assumption line, as LABEL + VALUE rather than a sentence.
  // English articles follow pronunciation, not spelling ("a United States
  // passport", "a Uruguay passport"), and no rule over the country name gets
  // every entry in the dataset right, so the wording avoids needing one: the
  // country sits after a colon, where no article and no leading "the" belongs.
  // The label still says "Assumed" and the source still names the flight it was
  // read off, because a guess about visas must never read as a fact.
  function passportAssumptionParts(country, origin) {
    const value = String(country == null ? '' : country).trim();
    const from = String(origin == null ? '' : origin).trim();
    const label = 'Assumed passport';
    const source = from ? `from your flight out of ${from}` : 'from your itinerary';
    // Parenthesised source: it stays readable both inline on a wide dialog and
    // wrapped onto its own line on a phone.
    return { label, value, source, text: `${label}:${value ? ' ' + value : ''} (${source})` };
  }

  // ---------- what a blank Add-item form should already say ----------
  // The form used to open on the same six empty fields whatever the trip
  // contained, so a traveller adding the fifth thing to a Kyoto day retyped
  // "Kyoto" and picked the date out of a calendar for the fifth time. Every
  // answer below is DERIVED from items already entered, so this whole block is
  // pure, offline and free, and it is a PREFILL: every field it fills is on
  // screen and editable before anything is saved.
  //
  // THE ONE INVARIANT: nothing here ever overwrites. app.js only applies a
  // default to a field that is empty, and only for a NEW item - never on an
  // edit, where the item's own values are the answer.

  // Which types carry a `location`, matching what the app has always stored: a
  // flight and a between-cities transport keep their route in the TITLE ("Tokyo
  // to Kyoto", parsed by parseTravelOrigin / parseTravelArrival), and giving one
  // a city would make dayMorningCity read a departure day as its destination.
  const PLACE_DEFAULT_TYPES = { stay: 1, activity: 1, local: 1 };

  // "HND", not a city. The shape of a bare IATA code left behind by a title
  // this app did not write (an import, or a hand-typed route).
  const BARE_IATA_RE = /^[A-Z]{3}$/;

  /**
   * The city a new item on `date` belongs to, in confidence order:
   *   1. the stay covering that night (or the one being checked out of) - a bed
   *      is the strongest statement about where the traveller is;
   *   2. where a leg LANDS that day, so adding a hotel on an arrival day
   *      already says the city you are flying into. The title's own text is the
   *      answer ("Boston (BOS) to Keflavik (KEF)" -> Keflavik), which is the
   *      same rung the day chain already trusts for a code-less arrival;
   *      `resolveIata` is an optional injected fallback for a bare-code title
   *      and answers '' whenever the airports table is not loaded yet;
   *   3. the last located item at or before that date, which carries the city
   *      forward through a day nothing has been planned on yet.
   * '' when the trip says nothing, and '' is a blank field, not a guess.
   */
  function newItemCity(items, date, opts = {}) {
    const list = (Array.isArray(items) ? items : []).filter(Boolean);
    if (!isIsoDate(date)) return { city: '', source: '' };
    const host = dayHostStay(list, date);
    if (host) return { city: String(host.location || '').trim(), source: 'stay' };
    const arrival = dayArrival(list, date);
    if (arrival) {
      // The title's own words first: that is the city the traveller reads on
      // the row. But stripPlaceCode only removes a PARENTHESISED code, so a
      // hand-typed or imported "OMA to HND" leaves "HND" sitting in the city
      // slot - a code is not a place name and must never reach the field, with
      // or without a table loaded to translate it.
      const city = String(arrival.city || '').trim();
      if (city && !BARE_IATA_RE.test(city)) return { city, source: 'arrival' };
      const code = arrival.iata || (BARE_IATA_RE.test(city) ? city : '');
      const byCode = code && opts.resolveIata ? String(opts.resolveIata(code) || '').trim() : '';
      if (byCode) return { city: byCode, source: 'arrival' };
    }
    const earlier = list
      .filter(it => it.status !== 'cancelled' && String(it.location || '').trim()
        && isIsoDate(it.startDate) && it.startDate <= date)
      .sort(bySortKey);
    const last = earlier[earlier.length - 1];
    if (last) return { city: String(last.location).trim(), source: 'carried' };
    // Last: where the day's first leg LEAVES from. This is the departure day of
    // a trip - you are in Boston until the 21:30 flight - and it is the rung
    // `dayMorningCity` has always used to label that day's card. Without it the
    // card said "Boston" while this form said nothing, which is two surfaces
    // disagreeing about the same day. Restricted to flight and transport, whose
    // titles this app writes as "A to B" (a `local` leg is where "Return to
    // hotel" lives, and its origin half parses to the word "Return").
    const outbound = dayItemsInOrder(list, date)
      .find(it => it.type === 'flight' || it.type === 'transport');
    if (outbound) {
      const from = parseTravelOrigin(outbound.title);
      if (from && !BARE_IATA_RE.test(from)) return { city: from, source: 'departure' };
    }
    return { city: '', source: '' };
  }

  /**
   * The date a new item should open on. A day card's + button names its own day
   * and always wins; otherwise today is the answer while the trip is running,
   * and the trip's first day while it is still being planned or already over.
   * An empty trip opens on today, which is the only date it can know about.
   */
  function newItemDate(trip, opts = {}) {
    const today = isIsoDate(opts.today) ? opts.today : null;
    if (isIsoDate(opts.focusDate)) return opts.focusDate;
    const stats = tripStats(trip || { items: [] });
    // A trip with no dated item has NOTHING to derive from, and today is a guess
    // about intent rather than a reading of the itinerary: a first item silently
    // dated today defines the trip's whole span, which is then wrong on every
    // surface that reads it. Blank is the honest answer, and it is what this
    // field did before any of this existed.
    if (!isIsoDate(stats.start)) return '';
    const first = stats.renderStart || stats.start;
    if (today && today >= first && today <= (stats.renderEnd || first)) return today;
    return first;
  }

  /**
   * Which type the picker opens on. The first thing logged on an empty trip is
   * how you get there, which is why `flight` has always been the default and
   * stays it. After that a trip fills up with things to do far faster than with
   * anything else, so the segmented control opens on Activity - one visible tap
   * from any other type, and the tap it saves is the common one.
   */
  function newItemType(trip) {
    const items = ((trip && Array.isArray(trip.items)) ? trip.items : []).filter(it => it && it.status !== 'cancelled');
    return items.length ? 'activity' : 'flight';
  }

  /**
   * Everything a blank Add-item form can answer for itself.
   * `focusDate` is the day card's date when the form was opened from one.
   */
  function newItemDefaults(trip, opts = {}) {
    const type = TYPE_ORDER[opts.type] !== undefined ? opts.type : newItemType(trip);
    const startDate = newItemDate(trip, opts);
    const items = (trip && Array.isArray(trip.items)) ? trip.items : [];
    const where = PLACE_DEFAULT_TYPES[type] ? newItemCity(items, startDate, opts) : { city: '', source: '' };
    return { type, startDate, location: where.city, locationSource: where.source };
  }

  /**
   * The dates a STAY should open on, so choosing Stay never means picking two
   * dates out of a calendar the app could read for itself. The first uncovered
   * night on or after `fromDate` is the answer, clipped to `fromDate` when the
   * hole has already started (the traveller pressed + on a day inside it and
   * that day is what they meant). A trip with every night covered - or no stays
   * at all to compute coverage from - falls back to one night from `fromDate`,
   * which is the shortest stay that can legally be saved.
   */
  function stayDatesFrom(trip, fromDate) {
    if (!isIsoDate(fromDate)) return null;
    const items = ((trip && Array.isArray(trip.items)) ? trip.items : []).filter(Boolean);
    const stays = items.filter(it => isStay(it) && it.status !== 'cancelled'
      && isIsoDate(it.startDate) && isIsoDate(it.endDate) && diffDays(it.startDate, it.endDate) > 0);
    // With no stays there is no coverage to read (coverageGaps answers [] for an
    // empty list), and the night a traveller first needs a bed is the night they
    // LAND, not the night they left: an overnight flight IS that night's bed,
    // which is exactly how tripStats already counts it. Without this, the
    // commonest two-item sequence in the app - log the flight, then book the
    // hotel - opened the stay a day early on every red-eye.
    //
    // A LOOP rather than one lookup: a long-haul routed through an overnight
    // layover is two stacked red-eyes (out Monday night, land Tuesday, onward
    // Tuesday night, land Wednesday), and skipping only the first would have
    // booked a hotel for a night still spent in the air.
    if (!stays.length) {
      let start = fromDate;
      const legs = overnightTransit(items);
      for (let i = 0; i < legs.length; i++) {
        const leg = legs.find(t => t.startDate <= start && start < t.endDate);
        if (!leg) break;
        start = leg.endDate;
      }
      return { startDate: start, endDate: addDays(start, 1) };
    }
    const gaps = coverageGaps(stays, tripStats(trip || { items: [] }).end, overnightTransit(items));
    const inside = gaps.find(g => g.start <= fromDate && fromDate < g.end);
    if (inside) return { startDate: fromDate, endDate: inside.end };
    const after = gaps.find(g => g.start >= fromDate);
    if (after) return { startDate: after.start, endDate: after.end };
    return { startDate: fromDate, endDate: addDays(fromDate, 1) };
  }

  /**
   * The check-out for a stay whose check-in the traveller has ALREADY typed.
   *
   * `stayDatesFrom` answers a different question - "where does the next hole
   * start" - and jumping to it is right only while both date fields are empty.
   * Applied to a typed check-in it produced a stay that contradicted it: on a
   * trip covered the 5th-8th and the 10th-12th, opening the form on the 6th and
   * choosing Stay wrote check-out the 10th, a four-night booking straddling two
   * existing ones. So a check-in that exists is the anchor, and the only
   * question left is how long the hole starting there runs: the end of the
   * uncovered run containing `checkIn`, and otherwise a single night.
   */
  function stayCheckoutFor(trip, checkIn) {
    if (!isIsoDate(checkIn)) return '';
    const items = ((trip && Array.isArray(trip.items)) ? trip.items : []).filter(Boolean);
    const stays = items.filter(x => isStay(x) && x.status !== 'cancelled'
      && isIsoDate(x.startDate) && isIsoDate(x.endDate) && diffDays(x.startDate, x.endDate) > 0);
    const gaps = coverageGaps(stays, tripStats(trip || { items: [] }).end, overnightTransit(items));
    const inside = gaps.find(g => g.start <= checkIn && checkIn < g.end);
    return inside ? inside.end : addDays(checkIn, 1);
  }

  /**
   * What the "no flight or transport is logged between A and B" warning fills
   * the form with when it offers to fix itself. The endpoints and the day are
   * all already in the warning, so nothing here is inferred: the title is the
   * "A to B" shape this app writes everywhere else (flightTitleFromAirports
   * writes it, parseTravelOrigin and parseTravelArrival read it), and the date
   * is the day the previous stay ends, which is the day the journey happens.
   * No `location`: see PLACE_DEFAULT_TYPES.
   */
  function transportPrefillForGap(gap) {
    if (!gap) return null;
    const from = String(gap.fromLocation || '').trim();
    const to = String(gap.toLocation || '').trim();
    if (!from || !to || !isIsoDate(gap.gapStart)) return null;
    return { type: 'transport', title: `${from} to ${to}`, startDate: gap.gapStart };
  }

  /**
   * The pair the "how do I get from A to B" dialog should open on when it is
   * opened from the toolbar rather than from a specific leg. The trip's first
   * city change with NO leg logged for it is the question the traveller most
   * likely has (it is the same list the continuity warning is drawn from);
   * failing that, its first city change of any kind. null when the trip names
   * fewer than two cities, and the dialog then opens blank as it always did.
   *
   * Both cities come from the traveller's own stays, so nothing here is a
   * guess - but the dialog deliberately does NOT run the lookup on a prefill,
   * because a modal opening is not a reason to spend a request.
   */
  function routeSuggestion(trip) {
    if (!trip || !Array.isArray(trip.items)) return null;
    const gap = transportGaps(trip)[0];
    if (gap) return { from: gap.fromLocation, to: gap.toLocation, date: gap.gapStart };
    const leg = tripLegs(trip)[0];
    return leg ? { from: leg.from, to: leg.to, date: leg.date || '' } : null;
  }

  /**
   * The airport a new flight most likely leaves from: wherever the itinerary
   * has already flown TO by that date. Right for the next leg of a multi-city
   * trip and right for the flight home, which both depart from where the
   * traveller currently is. Returns the IATA code only - app.js turns it into a
   * row from the bundled table - and '' when no earlier flight names one, so
   * nothing is ever guessed from a title this app did not write.
   */
  function flightOriginCode(items, date) {
    const list = (Array.isArray(items) ? items : []).filter(it => it && it.type === 'flight'
      && it.status !== 'cancelled' && isIsoDate(it.startDate)
      && (!isIsoDate(date) || it.startDate <= date));
    const flights = list.sort(bySortKey);
    for (let i = flights.length - 1; i >= 0; i--) {
      const arr = parseTravelArrival(flights[i].title);
      if (arr && arr.iata) return arr.iata;
    }
    return '';
  }

  function dayCards(trip) {
    const stats = tripStats(trip);
    if (!isIsoDate(stats.start) || !isIsoDate(stats.end)) return [];
    // renderEnd, not end: a mistyped year must not ask for three million tiles.
    // totalDays follows it so a tile never reads "Day 1 of 2913220".
    const last = stats.renderEnd;
    const totalDays = diffDays(stats.renderStart, last) + 1;
    const items = trip.items || [];
    const cards = [];
    for (let d = stats.renderStart, i = 0; d <= last; d = addDays(d, 1), i++) {
      const events = [];
      const untimed = [];
      // An overnight leg lands on a later day than the one it is listed on.
      // The landing is shown there, apart from `events`, so it is never a
      // second stop, a second cost or something "clear day" deletes.
      const arrivals = [];
      for (const it of items) {
        if (isStay(it)) {
          // a planned arrival or departure is a time the traveller set: listed
          // and printed at it, and a visit on the route (see dayCardChain)
          const at = stayArriveTime(it), off = stayLeaveTime(it);
          if (it.startDate === d) events.push({ kind: 'checkin', item: it, time: at, sortTime: at || ASSUMED_CHECKIN_TIME, visit: at ? 'planned' : '' });
          if (isIsoDate(it.endDate) && it.endDate === d) events.push({ kind: 'checkout', item: it, time: off, sortTime: off || ASSUMED_CHECKOUT_TIME, planned: !!off });
        } else if (it.startDate === d) {
          const t = it.startTime || '';
          const dp = itemDaypart(it);
          (t || dp ? events : untimed).push({ kind: 'item', item: it, time: t, sortTime: t || DAYPART_SORT[dp] || '', daypart: dp });
        } else if (TRAVEL_TYPE[it.type] && it.status !== 'cancelled' && it.endDate === d
          && isIsoDate(it.startDate) && it.startDate < d) {
          arrivals.push({ kind: 'arrival', item: it, time: it.endTime || '', plusDays: diffDays(it.startDate, d) });
        }
      }
      // A check-out has no time of its own and sorts at an assumed 11:00, so
      // it read "Check out" below the 08:30 ride away from that hotel (real
      // trip, 2026-12-09). It moves up to the first timed leg before 11:00
      // that leaves: one leaving this stay, or any flight or transport (a
      // trip on to another city). Display order only: a check-out row is
      // never a route stop.
      for (const ev of events) {
        if (ev.kind !== 'checkout' || ev.planned) continue;
        for (const leg of events) {
          const lt = leg.item.startTime || '';
          if (leg.kind !== 'item' || !TRAVEL_TYPE[leg.item.type] || leg.item.status === 'cancelled'
            || !lt || lt >= ev.sortTime) continue;
          if (leg.item.type === 'flight' || leg.item.type === 'transport' || legOriginStay(leg.item, items) === ev.item) {
            // a minute earlier, so the row sits above the leg whatever its manual order
            const m = Math.max(0, Number(lt.slice(0, 2)) * 60 + Number(lt.slice(3, 5)) - 1);
            ev.sortTime = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
          }
        }
      }
      const byKey = (a, b) => (eventSortKey(a) < eventSortKey(b) ? -1 : 1);
      // A CHECK-IN IS LISTED WHERE THE ROUTE REACHES THE HOTEL (2026-12-09).
      // A stay with no planned arrival used to be listed at the assumed 15:00
      // while the route reached it somewhere else, so the row needed an "End
      // of the day on the route" note to undo its own position. Now:
      //   - planned arrival: at that time (above);
      //   - a timed ground leg that arrives at this stay (its "Arrives at
      //     stay", its title, its Maps query): right after the first such leg;
      //   - tonight's bed on a day with no flight: right after a timed leg
      //     that lands nowhere of its own when it is the last stop before the
      //     hotel would hand the room over (ASSUMED_CHECKIN_TIME), else at the
      //     END of the day, after every timed row;
      //   - otherwise (a flight day, a second hotel the same day) where the
      //     assumed 15:00 sorts it: dayRoute places it against the flights.
      // dayCardChain reads this order, and `visit` says which case it is.
      const flightDay = items.some(it => it.type === 'flight' && it.startDate === d && isRouteStop(it));
      const bed = dayEndStay(items, d);
      const follows = new Map();
      const groundLeg = it => (it.type === 'local' || it.type === 'transport') && isRouteStop(it);
      for (const ev of events) {
        if (ev.kind !== 'checkin' || ev.visit) continue;
        const lands = events.filter(l => l.kind === 'item' && l.time && groundLeg(l.item)
          && legDestinationStay(l.item, items) === ev.item).sort(byKey)[0];
        if (lands) { ev.visit = 'leg'; follows.set(ev, lands); continue; }
        if (flightDay || ev.item !== bed) continue;
        const before = events.filter(o => o.kind === 'item' && isRouteStop(o.item) && o.sortTime <= ASSUMED_CHECKIN_TIME).sort(byKey).pop();
        // and only after the day's check-out: a leg before it is an errand
        // from the old hotel, not the way to the new one
        if (before && before.time && groundLeg(before.item) && !legDestinationStay(before.item, items)
          && !itemMapsQuery(before.item) && !legArrivalIata(before.item)
          && events.every(c => c.kind !== 'checkout' || byKey(c, before) < 0)) {
          ev.visit = 'leg';
          follows.set(ev, before);
          continue;
        }
        ev.visit = 'end';
        ev.sortTime = END_OF_DAY;
      }
      events.sort(byKey);
      for (const [ev, leg] of follows) {
        events.splice(events.indexOf(ev), 1);
        events.splice(events.indexOf(leg) + 1, 0, ev);
      }
      // A time of day says which part of the day, not which side of a
      // transfer inside it: with a flight or a between-city transport leaving
      // or landing in that window, the item could be in either city, so it is
      // `unordered` (listed in its window, never routed; see dayCardChain).
      const crossings = items.filter(it => (it.type === 'flight' || it.type === 'transport') && isRouteStop(it))
        .map(it => {
          const dep = it.startDate === d && CLOCK_TIME_RE.test(String(it.startTime || '')) ? it.startTime : '';
          const arr = (isIsoDate(it.endDate) ? it.endDate : it.startDate) === d && CLOCK_TIME_RE.test(String(it.endTime || '')) ? it.endTime : '';
          return dep || arr ? { it, span: [dep || arr, arr || dep].sort() } : null;
        }).filter(Boolean);
      for (const ev of events) {
        if (!ev.daypart) continue;
        const [from, to] = DAYPART_WINDOWS[ev.daypart];
        if (crossings.some(c => c.it !== ev.item && c.span[0] < to && c.span[1] >= from)) ev.unordered = true;
      }
      untimed.sort((a, b) => eventSortKey(a) < eventSortKey(b) ? -1 : 1);
      arrivals.sort((a, b) => (a.time || '99') < (b.time || '99') ? -1 : 1);
      const host = dayHostStay(items, d);
      let stayingAt = null;
      if (!events.length && !untimed.length) {
        const interior = items.find(it => isStay(it) && it.status !== 'cancelled' && (it.location || '').trim()
          && isIsoDate(it.startDate) && isIsoDate(it.endDate) && it.startDate < d && d < it.endDate);
        if (interior) stayingAt = interior.location.trim();
      }
      cards.push({
        date: d, dayNumber: i + 1, totalDays, events, untimed, arrivals, stayingAt,
        city: host ? host.location.trim() : '',
        hostStayId: host ? host.id : null,
        empty: !events.length && !untimed.length && !arrivals.length && !stayingAt,
      });
    }
    return cards;
  }

  // ---------- timeline hierarchy (stay -> day -> activity) ----------
  // The SPINE is how you move between places: flights, stays and
  // between-cities transport. Everything that happens WHILE you are somewhere
  // (activities, notes, and local hops inside one city) nests under the stay
  // that covers it, so a two-week trip reads as a handful of legs instead of a
  // hundred rows.
  const NESTABLE_TYPES = { activity: 1, note: 1, local: 1 };

  // Which stay an item happens "inside". Interior days are unambiguous; a
  // changeover day (one stay checks out, the next checks in) is split at the
  // SAME assumed check-out time the day tiles already sort by, so an 08:00
  // breakfast stays with the hotel you woke up in and everything the tile draws
  // below the check-out row moves to the new one. Untimed items sort below
  // every timed one, so they land with the incoming stay, which is also the bed
  // dayHostStay picks for that date.
  function coveringStay(stays, it) {
    const d = it.startDate;
    if (!isIsoDate(d)) return null;
    const candidates = stays.filter(s => s.startDate <= d && d <= s.endDate);
    if (!candidates.length) return null;
    const interior = candidates.find(s => s.startDate < d && d < s.endDate);
    if (interior) return interior;
    const leaving = candidates.find(s => s.endDate === d);
    const arriving = candidates.find(s => s.startDate === d && s.endDate !== d);
    if (leaving && arriving) {
      // a "morning" with no clock belongs to the hotel woken up in, as an
      // 08:00 does
      return ((it.startTime && it.startTime < ASSUMED_CHECKOUT_TIME) || itemDaypart(it) === 'morning') ? leaving : arriving;
    }
    return leaving || arriving || candidates[0];
  }

  // `items` is expected in sortedItems order; the spine keeps that order and
  // each stay keeps its own place in it. Nested items are grouped by date so
  // the view can offer stay -> day -> activity. Items with no covering stay
  // (a coverage gap, a flight-only first day) stay on the spine rather than
  // vanishing into a collapsed node.
  function timelineGroups(items) {
    const list = items || [];
    const stays = list.filter(it => isStay(it) && it.status !== 'cancelled'
      && isIsoDate(it.startDate) && isIsoDate(it.endDate) && diffDays(it.startDate, it.endDate) > 0);
    const nodes = [];
    const byStay = new Map();
    for (const it of list) {
      if (NESTABLE_TYPES[it.type]) {
        const host = coveringStay(stays, it);
        if (host) {
          if (!byStay.has(host.id)) byStay.set(host.id, []);
          byStay.get(host.id).push(it);
          continue;
        }
      }
      nodes.push({ kind: isStay(it) ? 'stay' : 'item', item: it, days: [], count: 0 });
    }
    for (const node of nodes) {
      if (node.kind !== 'stay') continue;
      const kids = byStay.get(node.item.id) || [];
      const days = [];
      for (const kid of kids) {
        let day = days.find(d => d.date === kid.startDate);
        if (!day) { day = { date: kid.startDate, items: [] }; days.push(day); }
        day.items.push(kid);
      }
      days.sort((a, b) => a.date < b.date ? -1 : 1);
      node.days = days;
      node.count = kids.length;
    }
    return nodes;
  }

  // ---------- the day picker's dropdown ----------
  // Which day the picker lands on when the panel opens: today while the trip is
  // running, otherwise the next day that has not happened yet, and a finished
  // trip falls back to its last day. `dates` is expected in ascending order,
  // which is how dayCards builds them.
  function defaultPlanDay(dates, today) {
    const list = (dates || []).filter(isIsoDate);
    if (!list.length) return '';
    if (!isIsoDate(today)) return list[0];
    if (list.includes(today)) return today;
    return list.find(d => d > today) || list[list.length - 1];
  }

  // Past / Today / Upcoming buckets for the <optgroup>s. Empty buckets are
  // dropped, and a single surviving bucket loses its label: a trip that is
  // entirely in the future would otherwise show one pointless "Upcoming"
  // heading over every option.
  function planDayGroups(dates, today) {
    const list = (dates || []).filter(isIsoDate);
    const t = isIsoDate(today) ? today : '';
    const buckets = [
      { label: 'Past', days: t ? list.filter(d => d < t) : [] },
      { label: 'Today', days: t ? list.filter(d => d === t) : [] },
      { label: 'Upcoming', days: t ? list.filter(d => d > t) : list.slice() },
    ].filter(g => g.days.length);
    if (buckets.length === 1) buckets[0].label = '';
    return buckets;
  }

  // ---------- typical weather (climate) ----------
  // Cache key for one (place, month) climate lookup. Month is a 1-12 number.
  // Selects the entries of a daily archive response that fall in one month,
  // across however many years the range covered, and applies the same selection
  // to every parallel series. Pure so the "typically" claim has a test: it used
  // to be one year's readings presented as a normal.
  function pickMonthSamples(times, mm, series) {
    const idx = [];
    const want = String(mm).padStart(2, '0');
    for (let i = 0; i < times.length; i++) {
      if (String(times[i] || '').slice(5, 7) === want) idx.push(i);
    }
    return series.map(arr => (Array.isArray(arr) ? idx.map(i => arr[i]) : []));
  }

  function weatherKey(placeKey, month) {
    const p = String(placeKey == null ? '' : placeKey).trim().toLowerCase();
    const m = String(month).padStart(2, '0');
    return `${p}|${m}`;
  }

  // Averages daily min/max into rounded lo/hi and decides "wet" from the share
  // of rainy days (>=1mm). Non-numeric samples (API nulls) are dropped.
  function summarizeClimate(mins, maxs, precip) {
    // Number(null) is 0, not NaN, so drop nulls/blanks BEFORE coercing or the
    // API's missing-day nulls would drag the average toward zero.
    const clean = arr => (arr || []).filter(v => v != null && v !== '').map(Number).filter(v => !Number.isNaN(v));
    const avg = arr => {
      const nums = clean(arr);
      return nums.length ? nums.reduce((s, v) => s + v, 0) / nums.length : null;
    };
    const loA = avg(mins), hiA = avg(maxs);
    let wet = false;
    if (precip) {
      const nums = clean(precip);
      if (nums.length) wet = nums.filter(v => v >= 1).length / nums.length >= 0.3;
    }
    return { lo: loA === null ? null : Math.round(loA), hi: hiA === null ? null : Math.round(hiA), wet };
  }

  // Temperature units, the same shape as the distance unit above: one module
  // level setting, set from the saved preference at boot and on every change,
  // so every string built here agrees without threading a flag through a dozen
  // call sites. Celsius is the source unit (Open-Meteo returns °C) and stays
  // the default; the app offered miles-or-kilometres but no way to read a day
  // card in Fahrenheit, which is a mixed unit system for exactly the audience
  // the mile default is aimed at.
  let tempUnit = 'c';
  function setTempUnit(u) { tempUnit = u === 'f' ? 'f' : 'c'; }
  function getTempUnit() { return tempUnit; }
  const cToF = c => Math.round(c * 9 / 5 + 32);
  const tempValue = c => (tempUnit === 'f' ? cToF(c) : Math.round(c));

  // A hyphen between two sub-zero numbers reads as "-12--7", so a below-zero
  // span spells the join out instead.
  const tempSpan = (lo, hi) => {
    const a = tempValue(lo), b = tempValue(hi), sym = tempUnit === 'f' ? '°F' : '°C';
    return (a < 0 || b < 0) ? `${a} to ${b}${sym}` : `${a}-${b}${sym}`;
  };

  // Human line for a day card. Deliberately says "Typically ... this time of
  // year" (climate, not a forecast) and never promises what the weather will be.
  function weatherLine(place, summary) {
    if (!summary || summary.lo == null || summary.hi == null) return '';
    return `Typically ${tempSpan(summary.lo, summary.hi)} in ${place} this time of year` +
      (summary.wet ? ', often rainy' : '');
  }

  // The bare range for the day-card chip. The chip has no room for the honest
  // wording, so whatever renders this MUST carry weatherLine (typical, not a
  // forecast) in the title/tooltip.
  function weatherRange(summary) {
    if (!summary || summary.lo == null || summary.hi == null) return '';
    return tempSpan(summary.lo, summary.hi);
  }

  // ---------- "My API key" provider errors ----------
  // The sentence for a provider's non-2xx answer to the traveller's own key.
  // A 400 is NOT always the key: Gemini answers 400 for an invalid key (reason
  // API_KEY_INVALID) and also for a request it refuses (an unsupported
  // parameter, a malformed body); OpenAI's 400 is invalid_request_error and
  // its bad key is 401. Measured against Gemini 2026-10-12. Every 400 used to
  // read "That API key looks invalid", sending the traveller to a working key.
  function byokErrorMessage(status, rawBody) {
    const body = typeof rawBody === 'string' ? rawBody : '';
    if (status === 401 || status === 403 || (status === 400 && /API_KEY_INVALID|invalid_api_key/.test(body))) {
      return 'That API key looks invalid (' + status + '). Double-check it and try again.';
    }
    if (status === 400) return 'The provider refused the request (400). This is not a problem with your key; pick another model, or use Copy & paste.';
    if (status === 429) return "You've hit your provider's rate limit or quota (429). Wait a bit or check your plan.";
    if (status === 404) return 'The provider says this model does not exist (404). Pick another model and try again.';
    return 'The provider returned an error (' + status + '). Try again in a moment.';
  }

  // ---------- near-term forecast ----------
  // Open-Meteo's free, keyless forecast reaches 16 days out, counting today.
  // A trip day past that horizon has no forecast to show and keeps the climate
  // figure above, which is the honest answer for a date that far out anyway.
  const FORECAST_DAYS = 16;
  // A forecast is worthless within hours, so a cached one expires; the climate
  // cache has no such limit because a 5-year average of a past month is fixed.
  const FORECAST_TTL_MS = 3 * 60 * 60 * 1000;

  // `utcToday` is optional. Open-Meteo counts its horizon from the UTC date,
  // so on a device ahead of UTC (Tokyo before 09:00) local today + 15 is one
  // day past what it answers, and the whole city's request 400s. Passing the
  // UTC date caps the far end there as well.
  function forecastEligible(date, today, utcToday) {
    if (!isIsoDate(date) || !isIsoDate(today)) return false;
    const d = diffDays(today, date);
    if (!(d >= 0 && d < FORECAST_DAYS)) return false;
    return !isIsoDate(utcToday) || diffDays(utcToday, date) < FORECAST_DAYS;
  }

  // The latest year whose `month` is fully in the past on `today`: the
  // archive API refuses a future end_date, so a trip a year or more out
  // cannot simply use "trip year minus one". Any complete year answers a
  // place+month climate question equally well.
  function climateEndYear(tripDate, month, today) {
    const ty = Number(today.slice(0, 4));
    const tm = Number(today.slice(5, 7));
    return Math.min(Number(tripDate.slice(0, 4)) - 1, month < tm ? ty : ty - 1);
  }

  // Per place+DATE, unlike weatherKey's place+month: a forecast describes one
  // day, so sharing the climate key would let Tuesday's forecast answer for
  // every day of the month.
  function forecastKey(placeKey, date) {
    const p = String(placeKey == null ? '' : placeKey).trim().toLowerCase();
    return `${p}|${String(date == null ? '' : date)}`;
  }

  function forecastFresh(rec, now) {
    if (!rec || typeof rec.at !== 'number') return false;
    const age = now - rec.at;
    return age >= 0 && age < FORECAST_TTL_MS;
  }

  // Drops every expired entry from a persisted forecast store. Applied on load
  // so yesterday's numbers can never paint a chip labelled "Forecast".
  function freshForecasts(cache, now) {
    const out = {};
    if (!cache || typeof cache !== 'object') return out;
    for (const key of Object.keys(cache)) {
      if (forecastFresh(cache[key], now)) out[key] = cache[key];
    }
    return out;
  }

  // One Open-Meteo forecast `daily` block -> { [date]: { lo, hi, pop, code, rh } }.
  // One response covers a whole run of days for one place, so a single request
  // fills as many per-date cache entries as the trip has near-term days.
  // A day missing either temperature is dropped rather than half-reported;
  // the condition code and the humidity are optional and land as null.
  //
  // `relative_humidity_2m_mean` is a DAILY variable the forecast endpoint
  // serves directly (verified against api.open-meteo.com), so the humidity
  // costs nothing beyond one more name in the same `daily=` list: no hourly
  // block to download and average on the client.
  function summarizeForecast(daily) {
    const out = {};
    const times = (daily && Array.isArray(daily.time)) ? daily.time : [];
    const mins = (daily && daily.temperature_2m_min) || [];
    const maxs = (daily && daily.temperature_2m_max) || [];
    const pops = (daily && daily.precipitation_probability_max) || [];
    const codes = (daily && daily.weather_code) || [];
    const hums = (daily && daily.relative_humidity_2m_mean) || [];
    const num = v => {
      if (v == null || v === '') return null;
      const n = Number(v);
      return Number.isNaN(n) ? null : n;
    };
    for (let i = 0; i < times.length; i++) {
      const date = times[i];
      if (!isIsoDate(date)) continue;
      const lo = num(mins[i]), hi = num(maxs[i]);
      if (lo == null || hi == null) continue;
      const pop = num(pops[i]);
      const code = num(codes[i]);
      const rh = num(hums[i]);
      out[date] = {
        lo: Math.round(lo), hi: Math.round(hi),
        pop: pop == null ? null : Math.round(pop),
        code: code == null ? null : Math.round(code),
        rh: rh == null ? null : Math.round(rh),
      };
    }
    return out;
  }

  // ---------- forecast conditions (WMO weather codes) ----------
  // Open-Meteo answers with WMO code 4677, whose 100 values collapse into the
  // seven a traveller actually acts on. The word is what the tooltip says out
  // loud; the glyph alone would be a picture with no text equivalent.
  const FORECAST_CONDITIONS = {
    clear: { icon: '☀️', word: 'clear' },
    partly: { icon: '🌤️', word: 'partly cloudy' },
    cloudy: { icon: '☁️', word: 'overcast' },
    fog: { icon: '🌫️', word: 'fog' },
    rain: { icon: '🌧️', word: 'rain' },
    snow: { icon: '🌨️', word: 'snow' },
    thunder: { icon: '⛈️', word: 'thunderstorms' },
  };

  function forecastConditionKey(code) {
    if (code == null || Number.isNaN(Number(code))) return '';
    const c = Math.round(Number(code));
    if (c === 0) return 'clear';
    if (c === 1 || c === 2) return 'partly';
    if (c === 3) return 'cloudy';
    if (c === 45 || c === 48) return 'fog';
    if (c >= 51 && c <= 67) return 'rain';       // drizzle and rain, freezing included
    if (c >= 71 && c <= 77) return 'snow';       // snowfall and snow grains
    if (c >= 80 && c <= 82) return 'rain';       // rain showers
    if (c === 85 || c === 86) return 'snow';     // snow showers
    if (c >= 95 && c <= 99) return 'thunder';
    return '';
  }

  // The icon for a cached forecast record. The code is the answer whenever the
  // API sent one; without it (an old entry, a response missing the field) the
  // condition is derived from what the record DOES carry, and a record carrying
  // nothing to derive from gets no icon at all rather than a made-up sun.
  function forecastCondition(rec) {
    if (!rec) return null;
    const key = forecastConditionKey(rec.code);
    if (key) return { key, ...FORECAST_CONDITIONS[key] };
    if (rec.pop == null) return null;
    if (rec.pop >= 50) {
      const cold = rec.hi != null && rec.hi <= 1;
      return { key: cold ? 'snow' : 'rain', ...FORECAST_CONDITIONS[cold ? 'snow' : 'rain'] };
    }
    if (rec.pop > 0) return { key: 'partly', ...FORECAST_CONDITIONS.partly };
    return { key: 'clear', ...FORECAST_CONDITIONS.clear };
  }

  // What the chip itself prints, as separate pieces so the markup can mark each
  // one up (and tooltip each one) on its own. Rain is only worth a figure when
  // there is a chance of it: "0%" is noise on a chip this small, and the
  // tooltip still states it. Humidity is absent, not blank, when unknown.
  function forecastChipParts(rec) {
    if (!rec || rec.lo == null || rec.hi == null) return null;
    const cond = forecastCondition(rec);
    return {
      icon: cond ? cond.icon : '',
      condition: cond ? cond.word : '',
      temp: tempSpan(rec.lo, rec.hi),
      rain: (rec.pop != null && rec.pop > 0) ? `${rec.pop}%` : '',
      humidity: rec.rh == null ? '' : `${rec.rh}%`,
    };
  }

  // The forecast twin of weatherLine. Says "Forecast", never "Typically", so a
  // chip carrying a real forecast can never be read as the climate caveat, and
  // spells the chip's glyph and its two percentages out in words: on the chip
  // they are an icon and two figures, and only this sentence says which is
  // which.
  function forecastLine(place, rec) {
    if (!rec || rec.lo == null || rec.hi == null) return '';
    const cond = forecastCondition(rec);
    return `Forecast ${tempSpan(rec.lo, rec.hi)} in ${place}` +
      (cond ? `, ${cond.word}` : '') +
      (rec.pop == null ? '' : `, ${rec.pop}% chance of rain`) +
      (rec.rh == null ? '' : `, ${rec.rh}% average humidity`);
  }

  // ---------- documents pocket guards ----------
  const MAX_DOC_BYTES = 2 * 1024 * 1024;
  const MAX_DOCS_PER_ITEM = 10;
  function docGuard(existingCount, fileSize) {
    if (existingCount >= MAX_DOCS_PER_ITEM) return { ok: false, reason: 'count' };
    if (fileSize > MAX_DOC_BYTES) return { ok: false, reason: 'size' };
    return { ok: true };
  }

  // Parses the passport-index iso2 matrix CSV (header: Passport,AL,DZ,...)
  // into { codes, matrix } where matrix[passport][destination] = raw value.
  function parseVisaMatrix(csv) {
    const lines = String(csv || '').trim().split(/\r?\n/);
    if (lines.length < 2) return null;
    const header = lines[0].split(',').map(s => s.trim());
    const dests = header.slice(1);
    const matrix = {};
    for (let i = 1; i < lines.length; i++) {
      const cells = lines[i].split(',');
      const p = (cells[0] || '').trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(p)) continue;
      const row = {};
      for (let j = 0; j < dests.length; j++) row[dests[j]] = (cells[j + 1] || '').trim();
      matrix[p] = row;
    }
    const codes = Object.keys(matrix);
    return codes.length ? { codes, matrix } : null;
  }

  // ---------- view <-> URL fragment ----------
  // The fragment is shared real estate: share links park an entire compressed
  // trip in it as "#share=...". Parsing lives here so the guard that keeps the
  // view code away from a share payload is unit-testable without a DOM.
  const VIEWS = ['timeline', 'days', 'map'];

  // Returns { view, isShare }. isShare means "the caller owns nothing here":
  // never write the fragment while it is set. The share sniff is deliberately
  // case-insensitive so anything that even looks like a payload is left alone,
  // and boot decides on THIS same reader: when boot matched the exact generated
  // prefix instead, a retyped "#SHARE=..." loaded normally and then had its
  // payload pinned in the URL by the writer's looser guard, doing nothing.
  // View names are matched case-insensitively after trimming, and must match
  // the whole fragment: "#daysofourlives" is not the days view.
  function viewFromHash(hash, fallback) {
    const fb = VIEWS.indexOf(fallback) >= 0 ? fallback : 'timeline';
    const raw = String(hash == null ? '' : hash).replace(/^#/, '');
    if (/^share=/i.test(raw)) return { view: fb, isShare: true };
    const name = raw.trim().toLowerCase();
    return { view: VIEWS.indexOf(name) >= 0 ? name : fb, isShare: false };
  }

  // Inverse. Timeline is the default view, so it gets a clean fragment-less
  // URL rather than "#timeline" (which still parses back to timeline).
  function hashForView(view) {
    return view === 'days' || view === 'map' ? '#' + view : '';
  }

  // Share links carry the whole trip inside the URL, so every byte counts.
  // Strip empty fields, timestamps and long ids before compressing; the
  // import sanitizer tolerates all of these being absent.
  function slimTripForShare(trip) {
    const keep = v => !(v == null || v === '');
    const slim = { name: trip.name, currency: trip.currency, items: [] };
    if (trip.budget != null) slim.budget = trip.budget;
    // the budget travels with the code it was typed in, or the far side reads
    // the number as its own currency - the relabelling budgetCurrency exists to
    // stop. Present only when it differs, so a trip that never switched
    // currency produces byte for byte the payload it always did.
    if (trip.budget != null && trip.budgetCurrency && trip.budgetCurrency !== trip.currency) slim.budgetCurrency = trip.budgetCurrency;
    // the floor rides along only when there is a ceiling for it to sit under,
    // which is the same rule the import sanitizer applies on the far side. A
    // trip with a plain ceiling produces byte for byte the payload it always did
    if (trip.budget != null && trip.budgetFrom != null) slim.budgetFrom = trip.budgetFrom;
    if (Array.isArray(trip.visaExtras) && trip.visaExtras.length) slim.visaExtras = trip.visaExtras;
    // travellers ride along: the person you share a trip with IS the other
    // traveller on it, so a copy that quietly lost the cost split would be worse
    // than no copy. normalizeTravelers runs again on the far side (import), so a
    // hand-edited link can never inject more than six or a junk name.
    if (Array.isArray(trip.travelers) && trip.travelers.length) slim.travelers = normalizeTravelers(trip.travelers);
    const shareIds = new Map(trip.items.map((it, i) => [it && it.id, 'i' + (i + 1)]));
    slim.items = trip.items.map((it, i) => {
      const out = { id: 'i' + (i + 1) };
      // mapsQuery rides along because this is also the trip JSON the assistant
      // sees: without it the model cannot tell an item already has a verified
      // place attached and re-suggests the same venue.
      // estCost rides along so a shared itinerary still shows what to expect;
      // it stays out of every total on the far side exactly as it does here.
      // confirmation rides along for the same reason `details` always has: the
      // person you share a trip with is the person travelling on it, and a copy
      // that quietly lost every booking code would be worse than no copy. It is
      // no more exposed than a code typed into the details box already was.
      // bookBy and payment ride the same list, and so pay the same way: both are
      // empty on almost every item, `keep` drops them there, and a trip that
      // never used either produces byte-for-byte the payload it did before.
      // `order` rides along for the same reason the rest do: a hand-set
      // same-day order is a decision the traveller made, and a copy that
      // silently reshuffled the day would be worse than no copy. It is only
      // present on a day somebody actually reordered, so a link from a trip
      // nobody has dragged is byte-for-byte what it was.
      // `meal` rides along like `type` does: it is what tells the far side a
      // "Saba" at 19:30 is a dinner, and the import sanitizer re-validates it
      // The planning state and "no booking needed" ride along like `status`:
      // without them the far side, and the assistant, read an optional bar or
      // the boat trip not chosen as a firm plan. They are stored only when set,
      // so a trip that never used them produces the payload it always did.
      for (const k of ['type', 'meal', 'title', 'location', 'startDate', 'endDate', 'startTime', 'endTime', 'daypart', 'arriveTime', 'leaveTime', 'status', 'noBooking', 'plan', 'planGroup', 'planActive', 'cost', 'costCurrency', 'estCost', 'estCostCurrency', 'costNote', 'confirmation', 'bookBy', 'payment', 'details', 'mapsQuery', 'order']) {
        if (keep(it[k])) out[k] = it[k];
      }
      // who owes this cost travels with the item; the far side clamps it to the
      // shared traveller list, so an empty or all-hands assignment stays absent
      // The resolved place travels too, and travelling is the point: a shared
      // link, a synced device and the trip JSON the assistant reads all get the
      // SAME Google place identity the card resolved, so none of them has to
      // re-search a string and land somewhere else. Only the ID, the point and
      // the city it was verified against - never a name, rating or hours, which
      // Google's terms do not let us store or pass on. The far side re-runs
      // normalizePlaceRecord, so a stale or implausible record is dropped there
      // exactly as it is here.
      if (it.place && typeof it.place === 'object' && typeof it.place.id === 'string' && it.place.id) {
        out.place = { id: it.place.id, at: it.place.at };
        if (validCoord(it.place.lat, it.place.lon)) { out.place.lat = it.place.lat; out.place.lon = it.place.lon; }
        if (it.place.city) out.place.city = it.place.city;
      }
      if (Array.isArray(it.travelers) && it.travelers.length) out.travelers = it.travelers;
      // and so does a hand-entered split: dropping it would leave the far side
      // showing an EVEN divide of the same cost, i.e. a confidently wrong answer
      // to "who owes whom", which is worse than not sharing the split at all.
      // customSplitShares re-checks it there, so a stale copy still falls back.
      if (it.splitAmounts && typeof it.splitAmounts === 'object' && Object.keys(it.splitAmounts).length) {
        out.splitAmounts = it.splitAmounts;
      }
      // and so does who actually paid it: a shared trip that kept the split but
      // lost the payer answers "what did it cost us" and not "who owes whom",
      // which is the half of the settle-up block worth sharing
      if (keep(it.paidBy)) out.paidBy = it.paidBy;
      // a leg's chosen stays, renumbered with the ids above; one naming no
      // item of this trip is dropped
      for (const f of ['fromStay', 'toStay']) {
        if (legStayRef(it[f]) && shareIds.has(it[f])) out[f] = shareIds.get(it[f]);
      }
      return out;
    });
    return canonicalTrip(slim);
  }

  // The booking facts a model has no use for and should not be handed. They
  // ride in a SHARE link because the person you share a trip with is the other
  // traveller on it; a model is not one, cannot act on a confirmation code, and
  // is refused one on the way back (see sanitizeActionFields).
  // `place` is on this list for a different reason from the rest. The others are
  // held back because they are the traveller's private business; the resolved
  // place is held back because sending it would be pure leakage. It is a Google
  // place ID and a coordinate: the model cannot look either up, has no use for
  // either, and every byte of it competes for the trip's size budget. The
  // model's cue that an item already HAS a place is its mapsQuery, which does
  // travel. (privacy.html states exactly what reaches the assistant, so this
  // list and that paragraph have to stay in step.)
  const ASSIST_OMITTED_FIELDS = ['confirmation', 'paidBy', 'splitAmounts', 'payment', 'bookBy', 'place'];

  /**
   * The trip as the ASSISTANT sees it. Two deliberate differences from the
   * share projection it is built on:
   *
   * 1. It keeps each item's REAL id. The share projection renumbers to i1..iN
   *    because a share link becomes a new trip with fresh ids, but the model is
   *    told it may "update with a match (by id or exact title)" and those
   *    numbers matched nothing at validation, so every edit a compliant model
   *    proposed by id failed with "No matching item found". Resolving them by
   *    POSITION instead would be worse than useless: validateTripAction runs
   *    again at ACCEPT time against current state, so a row deleted between the
   *    reply and the press would silently move the edit onto whatever item
   *    slid into that position. A real id resolves to one row or to none.
   * 2. It omits the booking facts above.
   *
   * Idempotent, which matters because the client slims before sending and the
   * server slims again when it builds the prompt.
   */
  function slimTripForAssistant(trip) {
    const slim = slimTripForShare(trip);
    const items = (trip && Array.isArray(trip.items)) ? trip.items : [];
    slim.items = slim.items.map((out, i) => {
      const real = items[i];
      const next = { ...out };
      if (real && real.id != null && String(real.id).trim()) next.id = String(real.id);
      for (const k of ASSIST_OMITTED_FIELDS) delete next[k];
      // a leg's chosen stays carry the share projection's i1..iN ids, which
      // mean nothing against the real ids the model is given
      delete next.fromStay;
      delete next.toStay;
      return next;
    });
    return slim;
  }

  // ---------- assistant: parse the AI reply ----------
  // The model is asked to emit machine-readable edits as a JSON object
  // {"tripActions":[...]} either inside a ```json fence or bare amid prose.
  // extractTripActions pulls every such block out (in order) and returns the
  // remaining human-readable prose as cleanedText. Malformed or truncated
  // blocks are left untouched in the prose and never throw.
  const ASSIST_ACTION_TYPES = new Set(['flight', 'transport', 'local', 'activity', 'stay', 'note']);

  function tryParseActions(chunk) {
    try {
      const obj = JSON.parse(String(chunk).trim());
      if (obj && typeof obj === 'object' && Array.isArray(obj.tripActions)) return obj.tripActions;
    } catch { /* malformed / truncated: skip, leave in prose */ }
    return null;
  }

  // Index of the matching '}' for the '{' at openIdx, respecting strings and
  // escapes. Returns -1 when the object is truncated (never throws).
  function matchBrace(str, openIdx) {
    let depth = 0, inStr = false, esc = false;
    for (let i = openIdx; i < str.length; i++) {
      const c = str[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) return i; }
    }
    return -1;
  }

  function extractTripActions(text) {
    const src = String(text == null ? '' : text);
    const spans = []; // {start, end, actions}

    // 1) fenced code blocks: ```json ... ``` (the language tag is optional)
    const fence = /```(?:json)?[ \t]*\r?\n?([\s\S]*?)```/g;
    let m;
    while ((m = fence.exec(src)) !== null) {
      const actions = tryParseActions(m[1]);
      if (actions) spans.push({ start: m.index, end: m.index + m[0].length, actions });
    }

    // 2) bare {"tripActions":[...]} objects sitting in prose, skipping any that
    // fall inside a fenced span already captured above
    const bare = /\{\s*"tripActions"\s*:/g;
    while ((m = bare.exec(src)) !== null) {
      if (spans.some(s => m.index >= s.start && m.index < s.end)) continue;
      const end = matchBrace(src, m.index);
      if (end < 0) continue; // truncated object: leave it in the prose
      const actions = tryParseActions(src.slice(m.index, end + 1));
      if (actions) spans.push({ start: m.index, end: end + 1, actions });
    }

    if (!spans.length) return { actions: [], cleanedText: src };

    spans.sort((a, b) => a.start - b.start);
    const actions = [];
    let cleaned = '', cursor = 0;
    for (const s of spans) {
      if (s.start < cursor) continue; // overlap guard
      cleaned += src.slice(cursor, s.start);
      for (const a of s.actions) actions.push(a);
      cursor = s.end;
    }
    cleaned += src.slice(cursor);
    return { actions, cleanedText: cleaned.replace(/\n{3,}/g, '\n\n').trim() };
  }

  // ---------- agenda import: a whole pasted agenda in one operation ----------
  //
  // The copy/paste tier's "Add the AI's reply" used to read ONLY the
  // {"tripActions":[...]} shape and turn every action into its own card, so a
  // complete agenda meant one press per item, and a native export, a bare item
  // array or {"items":[...]} was not recognised at all (the whole text landed
  // in the thread as prose). These functions are the pure half of the bulk
  // path: find the JSON, validate every item strictly, and work out what an
  // import would add, skip and replace. app.js builds the stored items through
  // the same sanitizeItem the file import uses and commits them in ONE save.
  //
  // Pasted text is untrusted data. It is only ever JSON.parse'd, never
  // evaluated; every field is read off an allowlist into a fresh object, so a
  // "__proto__" or "constructor" key is reported as ignored and never copied.

  // Safety limits, both far above a real trip: a 40-day trip planned at fifteen
  // entries a day is 600 items and about 300 KB of pretty-printed JSON.
  // The longest free-text `details` an item may carry, everywhere: the form,
  // the import sanitizer, repair on load and both assistant paths.
  const DETAILS_MAX = 5000;

  // ---------- details longer than 500: stored so older app copies keep them ----------
  //
  // Every copy of the app before build 89 caps `details` at 500 characters in
  // repairItemFields on EVERY boot and every remote delivery, and writes the
  // cut value back; the sync engine then accepts that as an ordinary newer
  // write and every device loses the rest. Its item form also REBUILDS the
  // item from known fields on save (`trip.items[idx] = it`), so a new field on
  // the item would be dropped by any edit there. Neither can be changed: that
  // code is already running wherever a tab was left open.
  //
  // So nothing an old copy reads is ever over its limit. In storage an item
  // keeps the first 500 characters in `details`, and the rest rides at TRIP
  // level in `detailsOverflow: [{ id, head, rest }]`: old code edits trips in
  // place (`t.name = ...`) and never rebuilds one, and its repair keeps unknown
  // trip keys, so the overflow survives its boots, its deliveries and its
  // item edits. `head` is a hash of the 500 characters the rest continues, so a
  // later reader can tell "the old copy left the notes alone" (join them) from
  // "the old copy rewrote the visible part" (keep both, labelled). New code
  // packs at the storage boundary and unpacks on load, so everything in
  // memory sees the whole text.
  const LEGACY_DETAILS_MAX = 500;
  // What repair keeps in memory. DETAILS_MAX bounds what a person or an
  // import may enter; a note an old copy rewrote can come back slightly
  // longer than that once its kept continuation is joined on, and that must
  // not be cut either.
  const DETAILS_STORE_MAX = DETAILS_MAX * 2;
  const OVERFLOW_JOIN = '\n\n(Continued from the longer notes saved before this was edited elsewhere:) ';
  function textHash(str) {
    let h = 0x811c9dc5;
    const t = String(str);
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return `${t.length}:${(h >>> 0).toString(16)}`;
  }
  function detailsCut(text) {
    let cut = LEGACY_DETAILS_MAX;
    const c = text.charCodeAt(cut - 1);
    if (c >= 0xd800 && c <= 0xdbff) cut -= 1; // never split a surrogate pair
    // ...and never end the stored part on whitespace: the old item form saves
    // `details` TRIMMED, so a head ending in a space would come back one
    // character shorter after an untouched edit there and read as rewritten
    // (found by the build-88 harness test). The space moves to the rest.
    while (cut > 1 && /\s/.test(text[cut - 1])) cut -= 1;
    return cut;
  }
  /** A copy of the db as it is STORED: no item over 500 in `details`. */
  function packDetailsForStorage(db) {
    if (!db || !Array.isArray(db.trips)) return db;
    let any = false;
    const trips = db.trips.map(t => {
      if (!t || !Array.isArray(t.items)) return t;
      const overflow = [];
      const items = t.items.map(it => {
        const d = it && typeof it.details === 'string' ? it.details : '';
        if (d.length <= LEGACY_DETAILS_MAX) return it;
        const cut = detailsCut(d);
        const head = d.slice(0, cut);
        overflow.push({ id: String(it.id), head: textHash(head), rest: d.slice(cut) });
        return { ...it, details: head };
      });
      // Overflow still held in memory exists only if joining it failed on
      // load; it goes back out unchanged rather than being dropped.
      const held = Array.isArray(t.detailsOverflow) ? t.detailsOverflow.filter(e => isPlainObject(e) && !overflow.some(x => x.id === e.id)) : [];
      if (!overflow.length && !held.length && !own(t, 'detailsOverflow')) return t;
      any = true;
      const out = { ...t, items };
      if (overflow.length || held.length) out.detailsOverflow = [...held, ...overflow]; else delete out.detailsOverflow;
      return out;
    });
    return any ? { ...db, trips } : db;
  }
  /**
   * Joins stored overflow back onto its items, in place, and removes the
   * trip-level field. Matches by item id, then by the hash of the text it
   * continues (a trip or item an old copy DUPLICATED carries the same head
   * under a new id). Returns the number of notes whose visible part had been
   * rewritten elsewhere, which keep both texts.
   */
  function unpackDetailsFromStorage(db) {
    let rewritten = 0;
    if (!db || !Array.isArray(db.trips)) return rewritten;
    for (const t of db.trips) {
      if (!t || typeof t !== 'object' || !own(t, 'detailsOverflow')) continue;
      const list = Array.isArray(t.detailsOverflow) ? t.detailsOverflow.filter(e => isPlainObject(e)
        && typeof e.id === 'string' && typeof e.head === 'string' && typeof e.rest === 'string') : [];
      delete t.detailsOverflow;
      if (!list.length || !Array.isArray(t.items)) continue;
      const byId = new Map(list.map(e => [e.id, e]));
      const byHead = new Map(list.map(e => [e.head, e]));
      for (const it of t.items) {
        if (!it || typeof it !== 'object') continue;
        const d = typeof it.details === 'string' ? it.details : '';
        const h = textHash(d);
        const entry = byId.get(String(it.id)) || byHead.get(h);
        if (!entry) continue;
        if (entry.head === h) it.details = d + entry.rest;
        else { it.details = d + OVERFLOW_JOIN + entry.rest; rewritten++; }
      }
    }
    return rewritten;
  }

  // ---------- room for the trip: data before caches (2026-12-09) ----------
  //
  // Every app on shevato.com shares ONE localStorage quota (5,242,880
  // characters in Chrome). A traveller's 28-change batch met a full origin and
  // was refused while megabytes of re-downloadable copies sat beside it, most
  // of them the FPL Planner's cache, which then had no bound (it has a budget
  // since, `PERSIST_BUDGET_CHARS`). Caches are bounded where they are written;
  // this is the fallback for an origin full anyway: the trip write, and only
  // on a genuine quota refusal, reclaims derivable caches and tries again. User data in any app (and the sync engine's own keys) is
  // never a candidate: only the keys and prefixes listed here.
  //
  // Stores no build reads any more (renamed away), dropped first.
  const DEAD_CACHE_KEYS = ['trip-planner:venuegeo:v1', 'trip-planner:weather:v1'];
  // What the World Cup tools removed on 2026-07-19 (f535fc88) left behind and
  // the owner approved removing: wc-fantasy.html's FIFA feeds (`'wcf-' +
  // 'players' | 'squads' | 'rounds'`), the 6-hour odds cache both tools
  // shared, and the odds-provider API key both tools stored (`sp-wc-key`,
  // removed with owner approval, 2026-12-10). Nothing on the site reads or
  // writes them now and none is synced. Removed at boot by EXACT name: the same
  // tools also kept a saved squad (`wcf-squad`), two settings, odds frozen at
  // kickoff (`sp-wc-locks`) and the results scored against them
  // (`sp-wc-results`), and those stay.
  const RETIRED_TOOL_KEYS = ['wcf-players', 'wcf-squads', 'wcf-rounds', 'sp-wc-cache', 'sp-wc-key'];
  // This app's caches, each refetched on demand: the visa dataset, forecasts,
  // climate normals and exchange rates. NOT the geocode store
  // (`trip-planner:geo:v3`) or the venue store (`trip-planner:venuegeo:v2`):
  // both also hold the places and hotels the traveller picked from a list,
  // which no lookup can give back, so neither is ever given up for room.
  const OWN_CACHE_KEYS = ['trip-planner:visa:v1', 'trip-planner:forecast:v2', 'trip-planner:weather:v2',
    'trip-planner:rates:v1'];
  // Other apps' caches their own code declares derivable. fpl-planner's
  // js/data/api.js CACHE_PREFIX ("large, identical for every user and fully
  // derivable", outside its sync namespace); a test holds the two together.
  const SHARED_CACHE_PREFIXES = ['fpl-planner:cache:'];
  // The two stores that mix picks with automatic lookups give up only their
  // automatic entries, and only after every whole cache above: the free
  // geocoder's answers first, then venue points, which may be Google's (a
  // re-lookup is a billed call). Picks, and geocode entries that may be old
  // picks, are kept (see geoEntryRank).
  const MIXED_LOCATION_STORES = [['trip-planner:geo:v3', 'geo'], ['trip-planner:venuegeo:v2', 'venue']];

  // The newest `max` entries of a cache object keyed by anything, by their `at`
  // stamp (an entry without one counts as oldest). A new object; the input is
  // untouched. For the per-place caches that otherwise only ever grow.
  function newestByAt(cache, max) {
    if (!cache || typeof cache !== 'object') return {};
    const keys = Object.keys(cache);
    if (keys.length <= max) return { ...cache };
    const at = k => (cache[k] && Number.isFinite(cache[k].at) ? cache[k].at : -Infinity);
    const keep = keys.sort((a, b) => at(b) - at(a)).slice(0, max);
    const out = {};
    for (const k of keep) out[k] = cache[k];
    return out;
  }

  // Chrome, Safari and Firefox name it differently; old engines only set a code.
  function isQuotaError(err) {
    if (!err || typeof err !== 'object') return false;
    return err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED'
      || err.code === 22 || err.code === 1014;
  }

  // The order caches are given up in: dead stores, then the largest derivable
  // entry first (fewest refetches for the room needed).
  function reclaimableKeys(storage, keep) {
    const keys = [];
    for (let i = 0; i < storage.length; i++) { const k = storage.key(i); if (k != null) keys.push(k); }
    const present = new Set(keys);
    const size = k => { const v = storage.getItem(k); return v == null ? 0 : v.length; };
    const dead = DEAD_CACHE_KEYS.filter(k => present.has(k) && k !== keep);
    const middle = keys.filter(k => k !== keep && (OWN_CACHE_KEYS.includes(k)
      || SHARED_CACHE_PREFIXES.some(p => k.startsWith(p))));
    middle.sort((a, b) => size(b) - size(a));
    return [...dead, ...middle];
  }

  /**
   * setItem(key, value). On a quota refusal, removes reclaimable caches one
   * at a time and retries after each, stopping as soon as the write fits.
   * Never throws. Returns { ok, quota, error, evicted }: `quota` true when the
   * origin is still full with nothing left to reclaim, `error` the exception
   * when it was anything other than a quota refusal (nothing is evicted then).
   */
  function setItemMakingRoom(storage, key, value) {
    const attempt = () => {
      try { storage.setItem(key, value); return null; }
      catch (err) { return err || new Error('setItem failed'); }
    };
    let err = attempt();
    if (!err) return { ok: true, quota: false, error: null, evicted: [], thinned: [] };
    if (!isQuotaError(err)) return { ok: false, quota: false, error: err, evicted: [], thinned: [] };
    const evicted = [];
    const thinned = [];
    for (const k of reclaimableKeys(storage, key)) {
      try { storage.removeItem(k); } catch { continue; }
      evicted.push(k);
      err = attempt();
      if (!err) return { ok: true, quota: false, error: null, evicted, thinned };
      if (!isQuotaError(err)) return { ok: false, quota: false, error: err, evicted, thinned };
    }
    for (const [k, kind] of MIXED_LOCATION_STORES) {
      if (k === key) continue;
      const kept = keepNotAutomatic(storage.getItem(k), kind);
      if (kept == null) continue;
      try { storage.setItem(k, kept); } catch { continue; }
      thinned.push(k);
      err = attempt();
      if (!err) return { ok: true, quota: false, error: null, evicted, thinned };
      if (!isQuotaError(err)) return { ok: false, quota: false, error: err, evicted, thinned };
    }
    return { ok: false, quota: true, error: err, evicted, thinned };
  }
  // A mixed store's JSON without its automatic entries, or null when there is
  // nothing to drop or it does not parse (an unreadable store is left alone).
  function keepNotAutomatic(raw, kind) {
    if (raw == null) return null;
    let obj;
    try { obj = JSON.parse(raw); } catch { return null; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const rank = kind === 'venue' ? venueEntryRank : geoEntryRank;
    const out = {};
    let dropped = 0;
    for (const k of Object.keys(obj)) {
      if (rank(obj[k]) > 0) out[k] = obj[k]; else dropped++;
    }
    return dropped ? JSON.stringify(out) : null;
  }

  // ---------- canonical JSON order (2026-12-09) ----------
  //
  // Every JSON the app writes (export, backup, storage, share link, assistant
  // context) lists keys in ONE order, so two copies of the same trip are the
  // same bytes however each object was built: the item form, an import, an
  // accepted proposal and an older copy of the app all insert keys in their
  // own order. Known keys come first in the order below; any other key follows,
  // sorted, and so does every key of an object with no listed order
  // (splitAmounts, anything unknown). Arrays keep their order. Nothing is
  // added, dropped or changed: an absent key stays absent, '' and null stay
  // as they are. The result is a NEW object; the input is never touched.
  const CANONICAL_ITEM_FIELDS = ['id', 'type', 'title', 'location', 'fromStay', 'toStay',
    'startDate', 'endDate', 'startTime', 'endTime', 'daypart', 'arriveTime', 'leaveTime', 'order', 'meal',
    'plan', 'planGroup', 'planActive',
    'status', 'noBooking', 'bookBy', 'confirmation',
    'cost', 'costCurrency', 'estCost', 'estCostCurrency', 'costNote', 'payment', 'paidBy', 'travelers', 'splitAmounts',
    'mapsQuery', 'place', 'hoursOverride', 'geo', 'details', 'createdAt'];
  const CANONICAL_PLACE_FIELDS = ['id', 'city', 'lat', 'lon', 'verified', 'stale', 'at'];
  const CANONICAL_GEO_FIELDS = ['src', 'status', 'lat', 'lon', 'key', 'host', 'confirmed', 'cands', 'at'];
  const CANONICAL_TRIP_FIELDS = ['id', 'name', 'currency', 'budget', 'budgetFrom', 'budgetCurrency',
    'travelers', 'visaExtras', 'essentials', 'packing', 'items', 'detailsOverflow'];
  const CANONICAL_ESSENTIAL_FIELDS = ['contactName', 'contactPhone', 'insurer', 'insurerPhone', 'medical'];
  const CANONICAL_PACKING_FIELDS = ['id', 'text', 'done', 'who'];
  const CANONICAL_OVERFLOW_FIELDS = ['id', 'head', 'rest'];
  // the envelope of a one-trip export, a full backup or stored db, and a share payload
  const CANONICAL_FILE_FIELDS = ['app', 'version', 'activeTripId', 'trip', 'trips'];
  const CANONICAL_ITEM_SHAPE = { fields: CANONICAL_ITEM_FIELDS, nested: { place: { fields: CANONICAL_PLACE_FIELDS }, geo: { fields: CANONICAL_GEO_FIELDS } } };
  const CANONICAL_TRIP_SHAPE = {
    fields: CANONICAL_TRIP_FIELDS,
    nested: {
      items: CANONICAL_ITEM_SHAPE,
      essentials: { fields: CANONICAL_ESSENTIAL_FIELDS },
      packing: { fields: CANONICAL_PACKING_FIELDS },
      detailsOverflow: { fields: CANONICAL_OVERFLOW_FIELDS },
    },
  };
  const CANONICAL_FILE_SHAPE = { fields: CANONICAL_FILE_FIELDS, nested: { trip: CANONICAL_TRIP_SHAPE, trips: CANONICAL_TRIP_SHAPE } };
  function canonicalValue(v, shape) {
    if (Array.isArray(v)) return v.map(x => canonicalValue(x, shape));
    if (!isPlainObject(v)) return v;
    const fields = shape ? shape.fields : [];
    const nested = shape && shape.nested ? shape.nested : {};
    const out = {};
    // defineProperty, so an own "__proto__" key read from JSON stays a key
    const put = k => Object.defineProperty(out, k, {
      value: canonicalValue(v[k], own(nested, k) ? nested[k] : null), enumerable: true, writable: true, configurable: true,
    });
    for (const k of fields) if (own(v, k)) put(k);
    for (const k of Object.keys(v).filter(k => !fields.includes(k)).sort()) put(k);
    return out;
  }
  const canonicalItem = item => canonicalValue(item, CANONICAL_ITEM_SHAPE);
  const canonicalTrip = trip => canonicalValue(trip, CANONICAL_TRIP_SHAPE);
  /** A one-trip export, a backup, the stored db or a share payload. */
  const canonicalTripFile = doc => canonicalValue(doc, CANONICAL_FILE_SHAPE);
  /** For comparisons: equal for any two values that differ only in key order. */
  const canonicalKey = v => JSON.stringify(canonicalValue(v, null));

  const AGENDA_MAX_CHARS = 3000000;
  const AGENDA_MAX_ITEMS = 2000;
  // A truncated payload makes every opening bracket scan to the end of the
  // text. Past this many of those the scan stops, which keeps a broken 3 MB
  // paste from freezing the tab.
  const AGENDA_MAX_OPEN_SCANS = 50;

  const AGENDA_TYPES = ['flight', 'transport', 'local', 'activity', 'stay', 'note'];
  const AGENDA_STATUSES = ['booked', 'to-book', 'decide', 'cancelled'];
  // What an AI agenda may set. Booked and Cancelled are facts only the
  // traveller can record: a pasted reply carrying either lands as To book
  // (validateAgendaItem), and the generated prompt offers exactly these.
  const AGENDA_AI_STATUSES = ['to-book', 'decide'];
  const AGENDA_STATUS_WORDS = { 'booked': 'booked', 'to book': 'to-book', 'to-book': 'to-book', 'decide': 'decide', 'decide later': 'decide', 'cancelled': 'cancelled', 'canceled': 'cancelled' };
  const AGENDA_PAYMENTS = ['cash', 'card', 'prepaid'];
  // Every field an item can store. Anything else is reported as ignored.
  const AGENDA_FIELDS = ['id', 'type', 'title', 'location', 'startDate', 'endDate', 'startTime', 'endTime', 'daypart', 'arriveTime', 'leaveTime',
    'status', 'cost', 'costCurrency', 'estCost', 'estCostCurrency', 'costNote', 'details', 'mapsQuery',
    'meal', 'place', 'bookBy', 'confirmation', 'createdAt', 'payment', 'paidBy', 'travelers', 'splitAmounts', 'order', 'fromStay', 'toStay',
    'plan', 'planGroup', 'planActive', 'noBooking'];
  // The same caps the item form and sanitizeItem apply.
  // The same caps the item form, sanitizeItem and repairItemFields apply.
  // `details` was 500 until 2026-11-29 and is now DETAILS_MAX (5,000).
  const AGENDA_TEXT_CAPS = { title: 120, location: 80, costNote: 80, details: DETAILS_MAX, mapsQuery: 200, confirmation: 40 };
  // The short text fields whose overflow is never thrown away: a longer value
  // keeps a shortened copy in the field and the whole text moves into
  // `details` (app.js keepWholeText: on every load, file import, share link
  // and pasted agenda alike).
  const TEXT_KEPT_WHOLE = { title: 120, location: 80, costNote: 80, confirmation: 40 };
  // Types whose existing entries a "Replace unbooked agenda" import may remove.
  const AGENDA_REPLACEABLE_TYPES = ['activity', 'local', 'note'];
  const AGENDA_REPLACEABLE_STATUSES = ['to-book', 'decide'];

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

  // Index of the bracket closing the one at openIdx, respecting JSON strings.
  // -1 when the text ends first (a truncated payload).
  function matchBracket(str, openIdx) {
    const stack = [];
    let inStr = false, esc = false;
    for (let i = openIdx; i < str.length; i++) {
      const c = str[i];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
      } else if (c === '"') inStr = true;
      else if (c === '{' || c === '[') stack.push(c);
      else if (c === '}' || c === ']') {
        const open = stack.pop();
        if ((c === '}') !== (open === '{')) return -1;
        if (!stack.length) return i;
      }
    }
    return -1;
  }

  // What a parsed JSON value holds, in the shapes this app writes or asks for:
  //   {"tripActions":[...]}           the assistant contract
  //   {"version":1,"trip":{"items"}}  a Trip Planner export (trip metadata ignored)
  //   {"trips":[one trip]}            a backup holding exactly one trip
  //   {"items":[...]}, [...]          a bare list of items or of add actions
  //   {...one item...}                a single item
  // null when the value is not an agenda at all (a stray object in prose).
  function agendaShapeOf(val) {
    const entriesOf = (list) => {
      const out = [];
      for (const el of list) {
        if (!isPlainObject(el)) return null;
        if (typeof el.op === 'string') {
          out.push({ op: el.op, item: el.item, group: el.group != null ? el.group : (isPlainObject(el.item) ? el.item.group : undefined), action: el });
        } else out.push({ op: 'add', item: el, group: el.group, action: null });
      }
      return out;
    };
    if (Array.isArray(val)) {
      const entries = entriesOf(val);
      return entries ? { shape: 'list', entries } : null;
    }
    if (!isPlainObject(val)) return null;
    if (Array.isArray(val.tripActions)) {
      const entries = entriesOf(val.tripActions);
      return entries ? { shape: 'tripActions', entries } : null;
    }
    if (Array.isArray(val.trips)) {
      const trips = val.trips.filter(isPlainObject);
      if (trips.length !== 1) return { shape: 'backup', entries: [], error: `This is a backup holding ${trips.length} trips. Export the one trip you want (Trip menu, Export trip) and paste that instead.` };
      if (own(trips[0], 'detailsOverflow')) unpackDetailsFromStorage({ trips: [trips[0]] });
      const entries = Array.isArray(trips[0].items) ? entriesOf(trips[0].items) : null;
      return entries ? { shape: 'backup', entries } : null;
    }
    if (isPlainObject(val.trip) && Array.isArray(val.trip.items)) {
      // an export written by an older copy of the app carries long notes split
      // (see packDetailsForStorage); read them whole
      if (own(val.trip, 'detailsOverflow')) unpackDetailsFromStorage({ trips: [val.trip] });
      const entries = entriesOf(val.trip.items);
      return entries ? { shape: 'export', entries } : null;
    }
    if (Array.isArray(val.items)) {
      const entries = entriesOf(val.items);
      return entries ? { shape: 'items', entries } : null;
    }
    if (typeof val.type === 'string' && (own(val, 'startDate') || own(val, 'title'))) {
      return { shape: 'item', entries: [{ op: 'add', item: val, group: val.group, action: null }] };
    }
    return null;
  }

  // The message JSON.parse gave, in words a traveller can act on. V8 states
  // the character position; this adds the line and column it falls on.
  function jsonErrorText(err, text) {
    const msg = String((err && err.message) || 'it is not valid JSON');
    const m = /position (\d+)/.exec(msg);
    const base = msg.replace(/\s+in JSON at position[\s\S]*$/, '').replace(/\s*\(line \d+ column \d+\)$/, '');
    if (!m) return base;
    const pos = Number(m[1]);
    const before = text.slice(0, pos);
    const line = before.split('\n').length;
    const col = pos - before.lastIndexOf('\n');
    return `${base} (line ${line}, column ${col} of the JSON)`;
  }

  /**
   * Every agenda JSON payload in a pasted reply, in order. Tries the whole
   * text first (raw, minified or pretty JSON), then fenced code blocks of any
   * language tag, then balanced JSON sitting in prose. Never throws.
   * Returns { payloads: [{ shape, entries, start, end, error? }], parseError, tooLarge }.
   */
  function findAgendaPayloads(text) {
    const src = String(text == null ? '' : text);
    if (src.length > AGENDA_MAX_CHARS) return { payloads: [], parseError: '', tooLarge: true };
    const payloads = [];
    let parseError = '';
    // Reported only when nothing else is found: raw JSON followed by a
    // sentence fails as a whole and is still read by the scan below.
    let wholeError = '';
    const trimmed = src.trim();
    if (!trimmed) return { payloads, parseError, tooLarge: false };

    if (trimmed[0] === '{' || trimmed[0] === '[') {
      try {
        const shape = agendaShapeOf(JSON.parse(trimmed));
        if (shape) return { payloads: [{ ...shape, start: 0, end: src.length }], parseError: '', tooLarge: false };
      } catch (err) { wholeError = jsonErrorText(err, trimmed); }
    }

    const taken = []; // spans already read, so the bare scan skips them
    const fence = /```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
    let m;
    while ((m = fence.exec(src)) !== null) {
      const body = m[2].trim();
      taken.push([m.index, m.index + m[0].length]);
      if (body[0] !== '{' && body[0] !== '[') continue;
      try {
        const shape = agendaShapeOf(JSON.parse(body));
        if (shape) payloads.push({ ...shape, start: m.index, end: m.index + m[0].length });
      } catch (err) {
        if (!parseError) parseError = jsonErrorText(err, body);
      }
    }

    const inTaken = i => taken.some(([a, b]) => i >= a && i < b);
    let openScans = 0;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (c !== '{' && c !== '[') continue;
      if (inTaken(i)) continue;
      // JSON-looking starts only: `{"`, `[{` or `[]`-style, after whitespace
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j])) j++;
      const next = src[j];
      if (c === '{' ? next !== '"' : (next !== '{' && next !== ']')) continue;
      const end = matchBracket(src, i);
      if (end < 0) {
        if (++openScans > AGENDA_MAX_OPEN_SCANS) break;
        if (!parseError) parseError = 'the JSON ends before it is complete (it may have been cut off when copying)';
        continue;
      }
      const chunk = src.slice(i, end + 1);
      let parsed;
      try { parsed = JSON.parse(chunk); } catch (err) {
        if (!parseError && chunk.length > 40) parseError = jsonErrorText(err, chunk);
        continue;
      }
      const shape = agendaShapeOf(parsed);
      if (shape) payloads.push({ ...shape, start: i, end: end + 1 });
      i = end;
    }
    payloads.sort((a, b) => a.start - b.start);
    if (!payloads.length && !parseError) parseError = wholeError;
    return { payloads, parseError, tooLarge: false };
  }

  // Several payloads are only read as one agenda when they cannot be two
  // versions of the same thing: identical copies collapse to one, and blocks
  // covering DIFFERENT dates join (an AI that wrote one block per day).
  // Blocks that share a date are ambiguous and nothing is imported.
  function combineAgendaPayloads(payloads) {
    const list = Array.isArray(payloads) ? payloads : [];
    const backupError = list.find(p => p.error);
    if (backupError) return { ok: false, entries: [], blocks: list.length, error: backupError.error };
    const seen = new Map();
    for (const p of list) {
      const key = canonicalKey(p.entries.map(e => e.action || e.item));
      if (!seen.has(key)) seen.set(key, p);
    }
    const distinct = [...seen.values()];
    if (distinct.length > 1) {
      const owner = new Map();
      for (let b = 0; b < distinct.length; b++) {
        for (const e of distinct[b].entries) {
          const d = isPlainObject(e.item) ? e.item.startDate : '';
          if (typeof d !== 'string' || !d) continue;
          if (owner.has(d) && owner.get(d) !== b) {
            return {
              ok: false, entries: [], blocks: distinct.length,
              error: `The reply holds ${distinct.length} separate JSON blocks and more than one of them covers ${d}, so it is not clear which to add. Paste only the block you want, or ask the AI to send everything as one block.`,
            };
          }
          owner.set(d, b);
        }
      }
    }
    return { ok: true, entries: distinct.flatMap(p => p.entries), blocks: distinct.length, error: '' };
  }

  // Does this set of entries need the traveller's choice (alternatives to pick
  // between, or edits to existing items)? Then it belongs on the card flow.
  function agendaNeedsReview(entries) {
    return (entries || []).some(e => e.op !== 'add'
      || (e.group != null && String(e.group).trim() !== ''));
  }

  const agendaPad = t => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t).trim());
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : String(t).trim();
  };
  const AGENDA_CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

  /**
   * One pasted item, checked field by field. Returns
   * { ok, raw, errors: [{field, message}], notes: [text], adjusted: [text],
   *   shortened: [{field, cap, length, lost}], ignored: [keys] }
   * where `raw` holds only allowlisted keys in their checked form, ready for
   * the app's sanitizeItem. Nothing is guessed: a value that cannot be stored
   * as given is an error naming the field, never a silent default.
   *
   * opts.trusted marks the paste as the traveller's own Trip Planner data
   * (chosen explicitly in the summary). Without it the item is an AI
   * agenda entry, and the four facts only the traveller can know are never
   * taken from it as given (each change is reported in `adjusted`):
   *   - status "booked" lands as "to-book": a reply cannot confirm a booking;
   *   - a `cost` becomes the estimate (`estCost`) it really is;
   *   - a `confirmation` code moves into `details`, labelled unverified;
   *   - a `place` (Google place ID) and payment facts are left out.
   */
  function validateAgendaItem(input, tripCurrency, opts = {}) {
    const trusted = opts.trusted === true;
    const errors = [];
    const notes = [];
    const adjusted = [];
    const shortened = [];
    const ignored = [];
    const err = (field, message) => errors.push({ field, message });
    if (!isPlainObject(input)) {
      return { ok: false, raw: null, errors: [{ field: 'item', message: 'is not an object with fields' }], notes, adjusted, shortened, ignored };
    }
    for (const k of Object.keys(input)) if (!AGENDA_FIELDS.includes(k) && k !== 'group') ignored.push(k);
    const raw = {};
    const str = (k) => (own(input, k) && input[k] != null ? input[k] : undefined);

    const type = str('type');
    if (typeof type !== 'string' || !AGENDA_TYPES.includes(type.trim().toLowerCase())) {
      err('type', `must be one of ${AGENDA_TYPES.join(', ')}${type == null ? ' (it is missing)' : ` (got "${String(type).slice(0, 30)}")`}`);
    } else raw.type = type.trim().toLowerCase();

    const title = str('title');
    if (typeof title !== 'string' || !title.trim()) err('title', 'is required');
    else raw.title = title.trim();

    for (const k of ['location', 'costNote', 'details', 'mapsQuery', 'confirmation', 'paidBy']) {
      const v = str(k);
      if (v === undefined) continue;
      if (typeof v !== 'string') { err(k, 'must be text'); continue; }
      raw[k] = v.trim();
    }

    const start = str('startDate');
    if (!isIsoDate(start)) err('startDate', start == null || start === '' ? 'is required (YYYY-MM-DD)' : `"${String(start).slice(0, 20)}" is not a real date (YYYY-MM-DD)`);
    else if (!isDateInRange(start)) err('startDate', `${start} is outside ${DATE_MIN} to ${DATE_MAX}`);
    else raw.startDate = start;

    const end = str('endDate');
    if (end !== undefined && end !== '') {
      if (!isIsoDate(end)) err('endDate', `"${String(end).slice(0, 20)}" is not a real date (YYYY-MM-DD)`);
      else if (!isDateInRange(end)) err('endDate', `${end} is outside ${DATE_MIN} to ${DATE_MAX}`);
      else raw.endDate = end;
    }
    if (raw.type === 'stay') {
      if (!raw.endDate) { if (!errors.some(e => e.field === 'endDate')) err('endDate', 'a stay needs its check-out date'); }
      else if (raw.startDate && diffDays(raw.startDate, raw.endDate) <= 0) err('endDate', 'check-out must be after check-in');
    } else if (raw.endDate && raw.startDate && diffDays(raw.startDate, raw.endDate) < 0) {
      err('endDate', 'is before the start date');
    }

    for (const k of ['startTime', 'endTime']) {
      const v = str(k);
      if (v === undefined || v === '') continue;
      const t = typeof v === 'string' ? agendaPad(v) : '';
      if (!AGENDA_CLOCK.test(t)) err(k, `"${String(v).slice(0, 10)}" is not a 24-hour time (HH:MM)`);
      else raw[k] = t;
    }
    // A stay has no start clock in this app (check-in is a date); said, not
    // dropped in silence.
    if (raw.type === 'stay' && raw.startTime) {
      notes.push(`a stay has no start time in Trip Planner, so ${raw.startTime} is not kept`);
      delete raw.startTime;
    }
    // A planned arrival and departure belong to a stay; a time of day to an
    // item with no clock time that is not a stay or a flight.
    for (const k of ['arriveTime', 'leaveTime']) {
      const v = str(k);
      if (v === undefined || v === '') continue;
      const t = typeof v === 'string' ? agendaPad(v) : '';
      if (!AGENDA_CLOCK.test(t)) err(k, `"${String(v).slice(0, 10)}" is not a 24-hour time (HH:MM)`);
      else if (raw.type && raw.type !== 'stay') notes.push(`${k} is for stays only, so it is not kept`);
      else raw[k] = t;
    }
    const daypart = str('daypart');
    if (daypart !== undefined && daypart !== '') {
      const dp = typeof daypart === 'string' ? daypart.trim().toLowerCase() : '';
      if (!DAYPARTS.includes(dp)) err('daypart', `must be one of ${DAYPARTS.join(', ')}`);
      else if (raw.type === 'stay' || raw.type === 'flight') notes.push(`a ${raw.type} takes no time of day, so "${dp}" is not kept`);
      else if (raw.startTime) notes.push(`it has a time (${raw.startTime}), so the time of day "${dp}" is not kept`);
      else raw.daypart = dp;
    }
    // Ending at an earlier clock than it starts, on no stated end date, is an
    // overnight activity (a New Year's Eve temple visit, 22:00 to 01:30). A
    // flight or a train may land at an earlier LOCAL clock the same day, so
    // those two keep exactly what they were given.
    if (['activity', 'local', 'note'].includes(raw.type) && raw.startTime && raw.endTime
      && raw.endTime < raw.startTime && !raw.endDate && raw.startDate) {
      raw.endDate = addDays(raw.startDate, 1);
      notes.push(`ends at ${raw.endTime}, before its ${raw.startTime} start, so it is read as ending the next day (${raw.endDate})`);
    }

    const status = str('status');
    if (status !== undefined && status !== '') {
      const s = typeof status === 'string' ? AGENDA_STATUS_WORDS[status.trim().toLowerCase()] : undefined;
      if (!s) err('status', `must be one of ${AGENDA_STATUSES.join(', ')} (got "${String(status).slice(0, 20)}")`);
      else raw.status = s;
    }

    // The planning state: an agenda may say an activity is optional,
    // conditional or one of several alternatives (and name the group). It
    // lands off the plan; only the traveller activates or chooses
    // (planActive), and only the traveller says nothing needs booking.
    const plan = str('plan');
    if (plan !== undefined && plan !== '' && plan !== 'planned') {
      if (typeof plan !== 'string' || !PLAN_STATES.includes(plan.trim().toLowerCase())) err('plan', `must be one of planned, ${PLAN_STATES.join(', ')}`);
      else if (raw.type && raw.type !== 'activity') notes.push(`plan "${plan}" applies to activities only, so it is not kept`);
      else raw.plan = plan.trim().toLowerCase();
    }
    const planGroup = str('planGroup');
    if (raw.plan === 'alternative' && typeof planGroup === 'string' && planGroup.trim()) raw.planGroup = planGroup.trim().slice(0, PLAN_GROUP_MAX);
    if (raw.plan && input.planActive === true) raw.planActive = true;
    if (input.noBooking === true) raw.noBooking = true;

    for (const [amount, cur] of [['cost', 'costCurrency'], ['estCost', 'estCostCurrency']]) {
      const v = str(amount);
      if (v !== undefined) {
        const parsed = parseMoney(v);
        if (!parsed.ok) err(amount, parsed.reason);
        else if (parsed.value != null) raw[amount] = parsed.value;
      }
      const c = str(cur);
      if (c !== undefined && c !== '') {
        if (typeof c !== 'string' || !/^[A-Za-z]{3}$/.test(c.trim())) err(cur, `"${String(c).slice(0, 10)}" is not a 3-letter currency code`);
        else raw[cur] = c.trim().toUpperCase();
      }
      if (raw[amount] != null && !raw[cur] && !errors.some(e => e.field === cur)) {
        raw[cur] = tripCurrency || 'USD';
        notes.push(`${amount} has no currency, so it is read as ${raw[cur]} (the trip's currency)`);
      }
    }

    // Case-insensitive like `type`: one "Dinner" blocked a whole agenda.
    const mealIn = str('meal');
    const meal = typeof mealIn === 'string' ? mealIn.trim().toLowerCase() : mealIn;
    if (meal !== undefined && meal !== '') {
      if (!isMealKind(meal)) err('meal', `must be one of ${Object.keys(MEAL_META).join(', ')}`);
      else if (raw.type && raw.type !== 'activity') err('meal', 'only applies to an activity');
      else raw.meal = meal;
    }
    // "Dinner: Saba" is the assistant's wire contract; the stored shape is
    // meal:'dinner' + title:'Saba', as on every other entry path (see
    // normalizeMealItem). A meal named outright wins over the prefix.
    const split = raw.type === 'activity' && raw.title ? splitMealTitle(raw.title) : null;
    if (split) {
      raw.title = split.title;
      if (!raw.meal && !errors.some(e => e.field === 'meal')) raw.meal = split.meal;
    }

    const bookBy = str('bookBy');
    if (bookBy !== undefined && bookBy !== '') {
      if (!isDateInRange(bookBy)) err('bookBy', `"${String(bookBy).slice(0, 20)}" is not a real date (YYYY-MM-DD)`);
      else if (raw.startDate && diffDays(bookBy, raw.startDate) < 0) err('bookBy', 'must be on or before the item date');
      else raw.bookBy = bookBy;
    }

    const payment = str('payment');
    if (payment !== undefined && payment !== '') {
      if (!AGENDA_PAYMENTS.includes(payment)) err('payment', `must be one of ${AGENDA_PAYMENTS.join(', ')}`);
      else raw.payment = payment;
    }

    const created = str('createdAt');
    if (typeof created === 'string' && !Number.isNaN(Date.parse(created))) raw.createdAt = created;
    if (Number.isInteger(input.order)) raw.order = input.order;
    if (Array.isArray(input.travelers)) raw.travelers = input.travelers.filter(n => typeof n === 'string');
    if (isPlainObject(input.splitAmounts)) {
      const amounts = {};
      for (const [k, v] of Object.entries(input.splitAmounts)) Object.defineProperty(amounts, k, { value: v, enumerable: true, writable: true, configurable: true });
      raw.splitAmounts = amounts;
    }
    if (isPlainObject(input.place)) raw.place = input.place;
    for (const k of ['fromStay', 'toStay']) if (legStayRef(input[k])) raw[k] = input[k];
    if (typeof input.id === 'string' && input.id.trim()) raw.id = input.id.trim();

    if (!trusted) {
      if (raw.status === 'booked') {
        raw.status = 'to-book';
        adjusted.push('was marked booked; added as To book, because a pasted reply cannot confirm a booking');
      }
      // Nor cancel one: an AI agenda proposes plans, and a Cancelled entry is
      // a record of something the traveller called off.
      if (raw.status === 'cancelled') {
        raw.status = 'to-book';
        adjusted.push('was marked cancelled; added as To book, because a pasted reply cannot record a cancellation');
      }
      if (raw.cost != null) {
        const was = `${raw.cost} ${raw.costCurrency || ''}`.trim();
        if (raw.estCost == null) {
          raw.estCost = raw.cost;
          raw.estCostCurrency = raw.costCurrency;
          adjusted.push(`gave ${was} as a confirmed cost; it is kept as an estimate, not counted as spent`);
        } else {
          raw.details = [raw.details, `Price given in the pasted reply (not confirmed): ${was}`].filter(Boolean).join('\n');
          adjusted.push(`gave both a confirmed cost (${was}) and an estimate; the estimate is kept and the other price moves into details`);
        }
        delete raw.cost;
        delete raw.costCurrency;
      }
      if (raw.confirmation) {
        raw.details = [raw.details, `Reference given in the pasted reply (not verified): ${raw.confirmation}`].filter(Boolean).join('\n');
        adjusted.push(`carried a confirmation code (${raw.confirmation.slice(0, 40)}); it is kept in details as unverified, not as a booking reference`);
        delete raw.confirmation;
      }
      if (raw.place) {
        adjusted.push('carried a Google place ID; it is left out, because the app looks places up itself');
        delete raw.place;
      }
      for (const k of ['fromStay', 'toStay']) {
        if (raw[k] !== undefined) {
          adjusted.push(`carried "${k}", a link to a stay by id; it is left out, because only the traveller picks a leg's hotel`);
          delete raw[k];
        }
      }
      for (const k of ['payment', 'paidBy', 'splitAmounts']) {
        if (raw[k] !== undefined) {
          adjusted.push(`carried "${k}", a fact about money already paid; it is left out`);
          delete raw[k];
        }
      }
      if (raw.planActive) {
        adjusted.push(`was marked as ${raw.plan === 'alternative' ? 'the chosen alternative' : 'on the plan'}; it is added off the plan, because only the traveller picks what happens`);
        delete raw.planActive;
      }
      if (raw.noBooking) {
        adjusted.push('was marked as needing no booking; added as To book, because only the traveller can say a place takes walk-ins');
        delete raw.noBooking;
      }
    }

    // Measured after the trusted/AI pass, which can move text into details.
    for (const [k, cap] of Object.entries(AGENDA_TEXT_CAPS)) {
      if (typeof raw[k] === 'string' && raw[k].length > cap) {
        // nothing is lost for these: said, and needs no approval
        if (own(TEXT_KEPT_WHOLE, k)) notes.push(`${k} is ${raw[k].length} characters, longer than the ${cap} the field shows, so the field keeps a shortened copy and the whole text goes into details`);
        else shortened.push({ field: k, cap, length: raw[k].length, lost: raw[k].slice(cap) });
      }
    }

    return { ok: errors.length === 0, raw, errors, notes, adjusted, shortened, ignored };
  }

  // ---------- is this the same plan? ----------
  // A name is compared after the meal prefix, accents, case, "&"/"and" and
  // every punctuation mark and space are taken out, so "Senso-ji", "Sensō-ji"
  // and "SENSOJI" are one name. Two entries are an EXACT duplicate (skipped
  // without asking) when they are the same type, on the same day, at the same
  // start time when both give one, in the same city when both name one, over
  // the same nights for a stay, AND one of: the same name, the same Google
  // place ID, or the same maps query. They are a POSSIBLE duplicate (shown
  // and held for the traveller's decision, never silently dropped) when the
  // type, day and city fit and the times overlap, or start within an hour of
  // each other when either has no end time (or either has no time at all),
  // and one name contains the other
  // ("Fushimi Inari" / "Fushimi Inari Taisha"), the maps queries or place
  // IDs agree, or both carry coordinates within 150 m. The same venue on
  // another day, or later the same day with no overlap, is a repeat visit and
  // matches nothing.
  const AGENDA_NEAR_MIN = 60;
  const AGENDA_NEAR_KM = 0.15;
  function agendaNameKey(text) {
    const t = String(text == null ? '' : text);
    const split = splitMealTitle(t);
    return (split ? split.title : t).normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()
      .replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  const agendaCompact = k => k.replace(/ /g, '');
  const agendaLocKey = l => agendaCompact(agendaNameKey(l));
  const agendaMin = t => (AGENDA_CLOCK.test(String(t || '')) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null);

  // 'same' | 'near' | 'apart' | 'unknown' for two entries on one day
  function agendaTimeRelation(a, b) {
    const sa = agendaMin(a.startTime), sb = agendaMin(b.startTime);
    if (sa == null || sb == null) return 'unknown';
    if (sa === sb) return 'same';
    const ea = agendaMin(a.endTime), eb = agendaMin(b.endTime);
    const endA = ea != null && ea > sa ? ea : sa, endB = eb != null && eb > sb ? eb : sb;
    if (sa < endB && sb < endA) return 'near';
    // Two real spans that do not overlap are a SEQUENCE, however close: the
    // market at 17:00-18:00 and dinner at that market at 18:00 are two plans
    // (owner report, 2026-11-30). The hour window is for an entry with no end,
    // whose length nobody knows.
    const spans = ea != null && ea > sa && eb != null && eb > sb;
    if (!spans && Math.abs(sa - sb) <= AGENDA_NEAR_MIN) return 'near';
    return 'apart';
  }

  function agendaNamesContain(ka, kb) {
    if (!ka || !kb) return false;
    const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka];
    const ts = short.split(' '), tl = new Set(long.split(' '));
    if (agendaCompact(short).length >= 5 && ts.every(w => tl.has(w))) return true;
    // Run-together spellings ("Kinkakuji" inside "Kinkaku-ji Temple") count
    // too, but never for a name carrying a number: "Stop 10" is not "Stop 100",
    // and "Gate 1" is not "Gate 12".
    return !/\d/.test(short) && agendaCompact(short).length >= 6 && agendaCompact(long).includes(agendaCompact(short));
  }

  const agendaPlaceId = it => (it && isPlainObject(it.place) && typeof it.place.id === 'string' && it.place.id.trim()) ? it.place.id.trim() : '';
  function agendaCoordsNear(a, b) {
    const pa = a && a.place, pb = b && b.place;
    if (!isPlainObject(pa) || !isPlainObject(pb) || !validCoord(pa.lat, pa.lon) || !validCoord(pb.lat, pb.lon)) return false;
    return distKm({ lat: Number(pa.lat), lon: Number(pa.lon) }, { lat: Number(pb.lat), lon: Number(pb.lon) }) <= AGENDA_NEAR_KM;
  }

  /** null, or { kind: 'exact' | 'possible', reason } */
  function agendaMatch(a, b) {
    if (!a || !b || a.type !== b.type || a.startDate !== b.startDate) return null;
    if (a.type === 'stay' && (a.endDate || '') !== (b.endDate || '')) return null;
    const pa = agendaPlaceId(a), pb = agendaPlaceId(b);
    const samePlace = !!pa && pa === pb;
    const la = agendaLocKey(a.location), lb = agendaLocKey(b.location);
    if (la && lb && la !== lb && !samePlace) return null;
    const time = agendaTimeRelation(a, b);
    if (time === 'apart') return null;
    const ka = agendaNameKey(a.title), kb = agendaNameKey(b.title);
    const sameName = !!ka && agendaCompact(ka) === agendaCompact(kb);
    const qa = agendaCompact(agendaNameKey(a.mapsQuery)), qb = agendaCompact(agendaNameKey(b.mapsQuery));
    const sameQuery = !!qa && qa === qb;
    const certain = time === 'same' || time === 'unknown';
    if (certain && (sameName || samePlace || sameQuery)) {
      return { kind: 'exact', reason: sameName ? 'the same name' : (samePlace ? 'the same Google place' : 'the same maps search') };
    }
    if (sameName || samePlace || sameQuery || agendaNamesContain(ka, kb) || agendaCoordsNear(a, b)) {
      const why = sameName ? 'the same name' : samePlace ? 'the same Google place' : sameQuery ? 'the same maps search'
        : agendaCoordsNear(a, b) ? 'a place within 150 m' : 'a name inside the other';
      return { kind: 'possible', reason: `${why}${time === 'near' ? ', at a nearby time' : ''}` };
    }
    return null;
  }
  const sameAgendaEntry = (a, b) => { const m = agendaMatch(a, b); return !!m && m.kind === 'exact'; };

  // What a "Replace unbooked agenda" import may remove: plans, never bookings.
  // Stays, flights and between-city transport are never eligible, and neither
  // is anything Booked, Cancelled (kept on purpose, often as a refund
  // reminder) or carrying a confirmation code.
  function isReplaceableAgendaItem(it) {
    return !!it && AGENDA_REPLACEABLE_TYPES.includes(it.type)
      && AGENDA_REPLACEABLE_STATUSES.includes(it.status || 'to-book')
      && !String(it.confirmation || '').trim();
  }

  // a long title is cut at 60 with an ellipsis, so "longtail tou" never reads as a word
  const agendaCut = t => (t.length > 60 ? t.slice(0, 59).trimEnd() + '\u2026' : t);
  const agendaLabel = (raw, index) => `Item ${index + 1}${raw && typeof raw.title === 'string' && raw.title.trim() ? ` "${agendaCut(raw.title.trim())}"` : ''}`;
  const agendaItemName = it => `"${agendaCut(String((it && it.title) || ''))}"`;

  // What an import holds back for a NEW item against the trip as it stands,
  // in the import's own words. One answer for the bulk import
  // (planAgendaImport) and the assistant's one-by-one cards (validateTripAction).
  // `active` is the trip's items minus cancelled ones.
  function agendaClash(active, r) {
    if (r.type === 'stay') {
      const clash = active.find(it => it.type === 'stay' && isIsoDate(it.startDate) && isIsoDate(it.endDate)
        && r.startDate < it.endDate && it.startDate < r.endDate);
      if (clash) return { item: clash, reason: `overlaps the nights of ${agendaItemName(clash)} (${clash.startDate} to ${clash.endDate})` };
    }
    if (r.type === 'flight' || r.type === 'transport') {
      const clash = active.find(it => (it.type === 'flight' || it.type === 'transport') && it.startDate === r.startDate
        && (!it.startTime || !r.startTime || it.startTime === r.startTime));
      if (clash) return { item: clash, reason: `may be the same leg as ${agendaItemName(clash)} on ${clash.startDate}` };
    }
    return null;
  }
  // `range` is the trip's own { start, end } from the items it holds, or null.
  function agendaOutside(range, r) {
    const lastDay = r.endDate && r.endDate > r.startDate ? r.endDate : r.startDate;
    return range && (r.startDate < range.start || lastDay > range.end) ? `is on ${r.startDate}, outside the trip's dates` : '';
  }

  /**
   * The whole import worked out against the trip, without touching it.
   * opts: { mode: 'add' | 'replace', includeOutside, trusted, approved,
   *         addPossible: [entry index], allowMoves: [entry index] }
   * Returns {
   *   ok, error, ready,
   *   invalid: [{index, label, field, message}],          blocks everything
   *   add: [{index, raw}],                                items to create
   *   removeIds: [id],                                    existing items a replace removes
   *   duplicates: [{index, label, reason}],               exact; skipped, no approval needed
   *   possible, conflicts, moves, outside: [{index, label, reason}],
   *   shortened: [{index, label, field, cap, length, lost}],
   *   adjusted, notes: [text], ignored: [[field, count]],
   *   approvalRequired: [text],    what the traveller must accept first
   *   finalCount, detected, days, start, end, range
   * }
   * `ready` is the one answer the app acts on: valid, and either nothing is
   * left out or shortened, or the traveller approved exactly that.
   */
  function planAgendaImport(trip, entries, opts = {}) {
    const mode = opts.mode === 'replace' ? 'replace' : 'add';
    const items = (trip && Array.isArray(trip.items)) ? trip.items : [];
    const list = Array.isArray(entries) ? entries : [];
    const res = {
      ok: false, ready: false, error: '', mode, trusted: opts.trusted === true,
      invalid: [], add: [], removeIds: [], duplicates: [], possible: [], conflicts: [], moves: [], outside: [],
      shortened: [], adjusted: [], notes: [], ignored: [], approvalRequired: [],
      finalCount: items.length, detected: list.length, days: 0, start: '', end: '', range: null,
    };
    // a Map, so a pasted "__proto__" or "constructor" key is only ever counted
    const ignored = new Map();
    if (!list.length) { res.error = 'The JSON holds no agenda items.'; return res; }
    if (list.length > AGENDA_MAX_ITEMS) {
      res.error = `The JSON holds ${list.length} items, more than the ${AGENDA_MAX_ITEMS} one import can take. Split it into two pastes.`;
      return res;
    }
    const currency = (trip && /^[A-Z]{3}$/.test(trip.currency || '')) ? trip.currency : 'USD';
    const checked = [];
    list.forEach((e, index) => {
      if (e.op !== 'add') {
        res.invalid.push({ index, label: agendaLabel(null, index), field: 'op', message: `"${String(e.op).slice(0, 20)}" is not an add, so it needs to be reviewed as a card` });
        return;
      }
      const v = validateAgendaItem(e.item, currency, { trusted: res.trusted });
      for (const k of v.ignored) ignored.set(k, (ignored.get(k) || 0) + 1);
      if (!v.ok) {
        for (const x of v.errors) res.invalid.push({ index, label: agendaLabel(e.item, index), field: x.field, message: x.message });
        return;
      }
      checked.push({ index, raw: v.raw, notes: v.notes, adjusted: v.adjusted, shortened: v.shortened });
    });

    res.ignored = [...ignored];
    const dates = [...new Set(checked.map(c => c.raw.startDate))].sort();
    res.days = dates.length;
    res.start = dates[0] || '';
    res.end = checked.reduce((m, c) => {
      const e = c.raw.endDate && c.raw.endDate > c.raw.startDate ? c.raw.endDate : c.raw.startDate;
      return e > m ? e : m;
    }, '');
    if (res.invalid.length) {
      res.error = `${res.invalid.length === 1 ? 'One problem' : `${res.invalid.length} problems`} in the JSON, so nothing was added. Fix ${res.invalid.length === 1 ? 'it' : 'them'} and paste again.`;
      return res;
    }

    // The trip's own dates, from the items it already holds. An import never
    // stretches them without being asked.
    const stats = tripStats({ items });
    res.range = (isIsoDate(stats.start) && isIsoDate(stats.end)) ? { start: stats.start, end: stats.end } : null;
    const active = items.filter(it => it && it.status !== 'cancelled');
    const accepted = [];
    // per-item decisions the traveller made in the summary, by entry index
    const addPossible = new Set(Array.isArray(opts.addPossible) ? opts.addPossible : []);
    const moveOk = new Set(Array.isArray(opts.allowMoves) ? opts.allowMoves : []);
    const importDates = new Set(dates);
    const claimedIds = new Map(); // existing id -> the entry index that claimed it
    const matched = new Set();     // existing items an exact duplicate stands for: kept
    const referenced = new Set();  // existing items a held-back entry points at: kept
    const reused = new Set();      // existing items whose id an accepted entry carries
    for (const c of checked) {
      const r = c.raw;
      const label = agendaLabel(r, c.index);
      const twin = accepted.find(a => sameAgendaEntry(a.raw, r));
      if (twin) {
        res.duplicates.push({ index: c.index, label, reason: `appears twice in the pasted JSON (same as item ${twin.index + 1})` });
        continue;
      }
      const same = active.find(it => sameAgendaEntry(it, r));
      if (same) {
        matched.add(same.id);
        res.duplicates.push({ index: c.index, label, reason: `is already in the trip as ${agendaItemName(same)}` });
        continue;
      }
      // A REUSED ID. Add only never modifies anything, so it is a conflict.
      // Replace may update an unbooked plan of the same type when that plan
      // sits on one of THIS import's dates (in scope); one on another date
      // would be MOVED, which only a per-item "Move it" tick authorises.
      // Protected items, a change of type, and a second entry claiming an id
      // already claimed in this paste are conflicts.
      const byId = r.id ? items.find(it => it.id === r.id) : null;
      if (byId) {
        const claimed = claimedIds.get(byId.id);
        let why = '';
        if (claimed !== undefined) why = `reuses the id that item ${claimed + 1} in this paste already uses`;
        else if (mode !== 'replace') why = `has the id of ${agendaItemName(byId)}, which is already in the trip with different details; Add only never changes an existing item${isReplaceableAgendaItem(byId) ? ' (Replace unbooked agenda can update it)' : ''}`;
        else if (!isReplaceableAgendaItem(byId)) why = `has the id of ${agendaItemName(byId)}, which is protected (booked, cancelled, a stay or travel, or with a confirmation code)`;
        else if (byId.type !== r.type) why = `has the id of ${agendaItemName(byId)} but a different type (${byId.type} there, ${r.type} here)`;
        if (why) {
          // The existing item is kept untouched, EXCEPT when an earlier entry
          // in this paste already claimed it: then its replacement is going in
          // and protecting it would leave the old and the new side by side.
          if (claimed === undefined) referenced.add(byId.id);
          res.conflicts.push({ index: c.index, label, reason: why });
          continue;
        }
        claimedIds.set(byId.id, c.index);
        if (!importDates.has(byId.startDate) && !moveOk.has(c.index)) {
          referenced.add(byId.id);
          res.moves.push({ index: c.index, label, reason: `would move ${agendaItemName(byId)} from ${byId.startDate}, a date this import does not cover, to ${r.startDate}` });
          continue;
        }
        reused.add(byId.id);
      }
      const clash = agendaClash(active, r);
      if (clash) {
        referenced.add(clash.item.id);
        res.conflicts.push({ index: c.index, label, reason: clash.reason });
        continue;
      }
      const near = active.map(it => ({ it, m: agendaMatch(it, r) })).find(x => x.m && x.m.kind === 'possible' && !reused.has(x.it.id));
      const nearNew = !near && accepted.map(a => ({ a, m: agendaMatch(a.raw, r) })).find(x => x.m && x.m.kind === 'possible');
      if ((near || nearNew) && !addPossible.has(c.index)) {
        if (near) referenced.add(near.it.id);
        res.possible.push({
          index: c.index, label,
          reason: near ? `may be ${agendaItemName(near.it)}, already in the trip (${near.m.reason})`
            : `may be the same as item ${nearNew.a.index + 1} ${agendaItemName(nearNew.a.raw)} in this paste (${nearNew.m.reason})`,
        });
        continue;
      }
      if (near) referenced.add(near.it.id);
      const outside = agendaOutside(res.range, r);
      if (outside && !opts.includeOutside) {
        res.outside.push({ index: c.index, label, reason: outside });
        continue;
      }
      accepted.push(c);
    }
    res.add = accepted.map(c => ({ index: c.index, raw: c.raw }));
    for (const c of accepted) {
      const label = agendaLabel(c.raw, c.index);
      for (const s of c.shortened) res.shortened.push({ index: c.index, label, ...s });
      for (const a of c.adjusted) res.adjusted.push(`${label} ${a}`);
      for (const n of c.notes) res.notes.push(`${label}: ${n}`);
    }
    if (mode === 'replace') {
      // A date is replaced only when this import actually puts something on
      // it (a new item, or an exact duplicate that stands for one already
      // there). A date whose every entry was held back keeps what it has, so
      // nothing is ever deleted without its replacement going in.
      const covered = new Set([
        ...accepted.map(c => c.raw.startDate),
        ...items.filter(it => matched.has(it.id)).map(it => it.startDate),
      ]);
      // A reused id is removed only because its replacement goes in: in scope
      // (one of this import's dates) or a move the traveller ticked.
      res.removeIds = items.filter(it => isReplaceableAgendaItem(it)
        && (covered.has(it.startDate) || reused.has(it.id))
        && !matched.has(it.id) && !referenced.has(it.id)).map(it => it.id);
    }
    const held = res.conflicts.length + res.possible.length + res.moves.length + res.outside.length;
    if (held) res.approvalRequired.push(`${held} item${held === 1 ? ' is' : 's are'} left out (listed above)`);
    if (res.shortened.length) res.approvalRequired.push(`${res.shortened.length} field${res.shortened.length === 1 ? ' is' : 's are'} shortened (the text that would be lost is shown above)`);
    res.finalCount = items.length - res.removeIds.length + res.add.length;
    res.ok = true;
    res.ready = !res.approvalRequired.length || opts.approved === true;
    return res;
  }

  // What the traveller approves: everything that would be left out or cut,
  // by item and field. The app stores this at the tick and re-checks it at
  // the press, so an approval never carries over to a different outcome.
  function agendaApprovalKey(plan) {
    if (!plan || !plan.ok) return '';
    return JSON.stringify([
      plan.mode, plan.trusted, plan.add.map(x => x.index), plan.removeIds,
      plan.conflicts.map(x => x.index), plan.possible.map(x => x.index), plan.moves.map(x => x.index), plan.outside.map(x => x.index),
      plan.shortened.map(x => [x.index, x.field, x.length]),
    ]);
  }

  // ---------- scheduling overlaps the app's warnings do not cover ----------
  // The issues panel flags two items at the SAME clock time, not two whose
  // spans overlap, nor an activity booked while a flight is in the air. For an
  // import those are worth saying before anything is added. Timed items only
  // (a stay, a note or an untimed entry has no span), in absolute minutes so a
  // flight that lands the next day still covers the right hours. Only pairs
  // involving something the import adds, and never an item it removes.
  function agendaSpan(it) {
    if (!it || it.status === 'cancelled' || it.type === 'stay' || it.type === 'note') return null;
    const s = agendaMin(it.startTime);
    if (s == null || !isIsoDate(it.startDate)) return null;
    const day0 = diffDays(DATE_MIN, it.startDate) * 1440;
    const start = day0 + s;
    const e = agendaMin(it.endTime);
    let end = start;
    if (e != null) {
      const endDay = isIsoDate(it.endDate) && it.endDate >= it.startDate ? diffDays(DATE_MIN, it.endDate) * 1440 : day0;
      end = Math.max(start, endDay + e);
    }
    return { start, end };
  }
  function agendaScheduleClashes(existing, added, removeIds) {
    const gone = new Set(removeIds || []);
    const olds = (existing || []).filter(it => it && !gone.has(it.id)).map(it => ({ it, span: agendaSpan(it), isNew: false }));
    const news = (added || []).map(it => ({ it, span: agendaSpan(it), isNew: true }));
    const all = [...olds, ...news].filter(x => x.span);
    const out = [];
    const travel = it => it.type === 'flight' || it.type === 'transport';
    const when = x => `${x.it.startTime}${x.span.end > x.span.start ? `-${x.it.endTime}` : ''}`;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j];
        if (!a.isNew && !b.isNew) continue;
        if (a.span.start === b.span.start) continue; // the issues panel's own "same time" warning
        const overlap = (a.span.end > a.span.start || b.span.end > b.span.start)
          && a.span.start < Math.max(b.span.end, b.span.start + 1) && b.span.start < Math.max(a.span.end, a.span.start + 1);
        if (!overlap) continue;
        const [first, second] = a.span.start <= b.span.start ? [a, b] : [b, a];
        // A stop DURING a ground transfer can be the plan (owner, 2026-12-09:
        // a viewpoint on the Khao Lak to Ao Nang drive), so it is worded as a
        // question; in the air it cannot be, and stays a plain clash.
        const text = travel(first.it) && !travel(second.it)
          ? `${agendaItemName(second.it)} (${second.it.startDate} ${when(second)}) is scheduled while ${agendaItemName(first.it)} is under way (${when(first)})`
            + (first.it.type === 'transport' ? ': fine if it is a stop on the way, otherwise one of them needs another time' : '')
          : `${agendaItemName(second.it)} (${second.it.startDate} ${when(second)}) starts before ${agendaItemName(first.it)} ends (${when(first)})`;
        out.push({ ids: [first.it.id, second.it.id], text });
      }
    }
    return out;
  }

  // ---------- a plan that never arrived is not an answer ----------
  //
  // THE SHAPE: a guided plan request answered with a paragraph - "Here is a
  // plan for your day on October 6th" - and no fenced tripActions block. No
  // cards, nothing to add. The panel renders the promise and falls silent,
  // which is worse than an error, because the sentence says the work was done.
  //
  // PROVENANCE, corrected 2026-09-06. This was written up as an observed
  // production failure ("seen twice in three live runs") and it was not: the
  // live harness had leaked a headless browser on a fixed CDP port, later runs
  // attached to it, and the app was faithfully restoring the FIRST run's chat
  // history - which persists the prose and deliberately does not persist the
  // proposal cards. Those runs made no model call at all. The identical
  // byte-for-byte prose across "three runs" was the tell, and it was read past.
  //
  // What is kept, and why, on its own merits rather than on that story: a
  // guided plan whose reply carries nothing to add IS a failed turn from the
  // traveller's side, the picker had already supplied everything the model
  // needed to answer, and the response is proportionate (one follow-up, then a
  // plain sentence). It is defence against a shape this reply format can
  // produce - the fenced block sits at the END of the answer, which is why
  // TRUNCATION_NOTE and a 12,000-token cap exist at all - not a fix for a
  // failure anyone has measured in production.
  //
  // The app can be certain about this ONLY for a guided plan turn, and that is
  // the whole reason the picker's contract now travels as data: a free-form
  // "what time should I leave for the airport" is legitimately prose with no
  // actions, while "plan breakfast, lunch and dinner, three options each" that
  // comes back with nothing to add is a broken answer whatever it says.
  function planReplyIncomplete(actions, plan) {
    if (!plan) return false;
    const list = Array.isArray(actions) ? actions : [];
    // An `add` is the only op that can fill a slot. A reply of pure removes or
    // updates is not the plan that was asked for either.
    return !list.some(a => a && a.op === 'add');
  }

  // The follow-up that repairs it, sent once and only for a plan turn. It asks
  // for the ONE thing that is missing, names the format, and forbids a second
  // paragraph - the prose already exists and re-sending it is what would run
  // the reply out of room for the block a second time.
  const PLAN_REPAIR_REQUEST = 'You described that plan but did not send the tripActions block, so '
    + 'nothing could be added to the trip. Send it now: the ```json fenced block ALONE, with one '
    + '"add" action per item you just described, in the same format and with the same slot groups. '
    + 'No prose, no explanation, no apology - the JSON block and nothing else.';

  // ---------- assistant: "plan my day" request builder ----------
  // Turns the day-picker's preferences into the traveller-facing prose that is
  // sent as the chat message. Kept pure (and out of app.js) so the exact wording
  // the model receives is unit-testable.
  const PLAN_BUDGETS = { 1: 'budget-friendly', 2: 'mid-range', 3: 'upscale', 4: 'splurge-worthy' };
  const PLAN_MAX_CHARS = 900;
  // Enough context for the model, short enough that the repeat list can never
  // crowd out the actual request.
  const PLAN_MAX_REPEAT_TITLES = 8;

  // "top of a range" -> the range itself: 3 => "2-3". 0 means the slot is off.
  const planRange = n => (Number(n) > 1 ? `${Number(n) - 1}-${Number(n)}` : '');

  function fmt12h(t) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t == null ? '' : t).trim());
    if (!m) return '';
    const h24 = Number(m[1]);
    const suffix = h24 < 12 ? 'AM' : 'PM';
    return `${h24 % 12 || 12}:${m[2]} ${suffix}`;
  }

  const joinWords = (list, last) => (list.length > 1
    ? `${list.slice(0, -1).join(', ')} ${last} ${list[list.length - 1]}`
    : (list[0] || ''));

  const stylePhrase = list => (Array.isArray(list) ? list.filter(s => s && String(s).trim()).map(s => String(s).trim()) : []).join(' or ');

  // Titles the model should not suggest again. Meals and drinks live on the
  // trip as `activity` items too, so anything already planned counts.
  function plannedActivityTitles(trip) {
    const items = (trip && Array.isArray(trip.items)) ? trip.items : [];
    const seen = new Set();
    const out = [];
    for (const it of items) {
      if (!it || it.type !== 'activity' || it.status === 'cancelled') continue;
      const title = String(it.title == null ? '' : it.title).trim();
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      out.push(title);
    }
    return out;
  }

  /**
   * THE GUIDED PLAN AS A STRUCTURE, not as a sentence.
   *
   * Before this the picker's answers existed only as English inside
   * buildPlanRequest, so "I want to be at my first planned stop at 8:00 AM" was
   * a hope addressed to the model and nothing in the app could check it, act on
   * it, or even name it. Everything downstream that needs to know WHAT WAS
   * ASKED - the deterministic first-stop check, the per-slot option counts, the
   * hours validation that needs a date, the replacement search that needs to
   * know a slot is breakfast - reads this object, and buildPlanRequest words
   * this same object for the model. One representation, two consumers.
   */
  function planConstraintsFrom(prefs) {
    const p = prefs || {};
    const meals = p.meals || {};
    const hhmm = t => (/^\d{1,2}:\d{2}$/.test(String(t == null ? '' : t).trim())
      ? String(t).trim().padStart(5, '0') : '');
    return {
      date: isIsoDate(p.date) ? p.date : '',
      // An ARRIVAL contract: the hour the first planned place should begin,
      // with the travel to it before. Never a wake-up alarm (see the note in
      // buildPlanRequest).
      firstStopTime: hhmm(p.wakeTime) || '08:00',
      returnBy: hhmm(p.returnTime) || '22:00',
      meals: ['breakfast', 'lunch', 'dinner'].filter(k => meals[k] !== false),
      mealOptions: PLAN_MEAL_OPTIONS,
      activityOptions: PLAN_ACTIVITY_OPTIONS,
      activities: Number(p.activities === undefined ? 3 : p.activities) || 0,
      drinks: Number(p.drinks || 0) || 0,
    };
  }

  // opts.agenda (the copy/paste tier): ask for ONE stop per slot, because
  // that reply is imported as it stands rather than picked from as cards.
  function buildPlanRequest(prefs, trip, opts = {}) {
    const p = prefs || {};
    const agendaOnly = opts.agenda === true;
    const choose = n => (agendaOnly ? '' : `, and give me ${n} options for each one`);
    const meals = p.meals || {};
    const styles = p.styles || {};
    const mealNames = ['breakfast', 'lunch', 'dinner'].filter(k => meals[k] !== false);
    // The picker sends an ARRAY of tiers now: several tiers are a range the
    // model may span ("mid-range or upscale"), and an EMPTY array is the
    // traveller declining to talk about money at all, so the request then says
    // nothing about it. A bare number (or anything else legacy) keeps the old
    // behaviour exactly: that one tier, or mid-range when unrecognisable.
    const budgetSel = Array.isArray(p.budget)
      ? [...new Set(p.budget.map(Number).filter(n => PLAN_BUDGETS[n]))].sort((a, b) => a - b)
      : [PLAN_BUDGETS[p.budget] ? Number(p.budget) : 2];
    // The SAME structure the pipeline enforces against, worded. If these two
    // ever disagreed the app would be checking a contract the model was never
    // given, so there is one source for both.
    const bounds = planConstraintsFrom(p);
    const wake = fmt12h(bounds.firstStopTime) || fmt12h('08:00');
    const back = fmt12h(bounds.returnBy) || fmt12h('22:00');
    const activities = planRange(p.activities === undefined ? 3 : p.activities);
    const drinks = planRange(p.drinks || 0);

    const lines = [];
    lines.push(`Plan my day for ${isIsoDate(p.date) ? p.date : 'this day'}.`);
    // The time is an ARRIVAL contract, not a wake-up alarm: the traveller
    // wants the first planned place to start at this time, with the travel to
    // it happening before. "Ready to head out at 8:00" read as permission to
    // schedule breakfast AT 8:00, which nobody leaving a hotel at 8:00 can
    // make.
    lines.push(`I want to be at my first planned stop at ${wake}, with any travel to it before that time, and want to be back at my hotel by ${back}.`);

    if (activities) {
      const s = stylePhrase(styles.activities);
      lines.push(`I would like ${activities} activities${s ? `, leaning ${s}` : ''}${choose(2)}.`);
    }
    if (mealNames.length) {
      const s = stylePhrase(styles.meals);
      lines.push(`Plan ${joinWords(mealNames, 'and')}${s ? `, leaning ${s}` : ''}${choose(3)}.`);
    }
    if (drinks) {
      const s = stylePhrase(styles.drinks);
      lines.push(`Include ${drinks} ${s ? `${s} drinks` : 'drinks'} stops${choose(3)}.`);
    }
    // Silence reads as permission: with no exclusion the model fills a "plan my
    // day" request with the slots the traveller switched off. Skipped types are
    // named one by one, because a vague "nothing else" gets read as "nothing
    // else of this kind".
    const on = [];
    const off = [];
    (activities ? on : off).push('activities');
    for (const m of ['breakfast', 'lunch', 'dinner']) (meals[m] === false ? off : on).push(m);
    (drinks ? on : off).push('drinks');
    if (off.length) {
      const only = on.length ? `Only plan ${joinWords(on, 'and')}. ` : '';
      lines.push(`${only}Do not suggest ${joinWords(off, 'or')}.`);
    }

    if (agendaOnly) lines.push('Give me one complete agenda: a single choice for every stop, no alternatives.');
    if (budgetSel.length) {
      lines.push(`Keep the whole day ${joinWords(budgetSel.map(n => PLAN_BUDGETS[n]), 'or')}.`);
    }

    // Only worth saying when there is something to name: a bare "do not repeat"
    // with an empty list reads like a bug and wastes prompt space.
    const repeats = p.repeatOk ? [] : plannedActivityTitles(trip).slice(0, PLAN_MAX_REPEAT_TITLES);
    if (repeats.length) lines.push(`Do not repeat anything already on my plan: ${repeats.join(', ')}.`);

    const note = String(p.note == null ? '' : p.note).trim();
    if (note) lines.push(`Also: ${note}`);

    let out = lines.join('\n');
    // Drop repeat titles one by one before resorting to a hard cut, so the note
    // and the actual request survive a long existing itinerary.
    while (out.length > PLAN_MAX_CHARS && repeats.length) {
      repeats.pop();
      const idx = lines.findIndex(l => l.startsWith('Do not repeat'));
      if (repeats.length) lines[idx] = `Do not repeat anything already on my plan: ${repeats.join(', ')}.`;
      else lines.splice(idx, 1);
      out = lines.join('\n');
    }
    return out.length > PLAN_MAX_CHARS ? out.slice(0, PLAN_MAX_CHARS) : out;
  }

  // ---------- assistant: alternative sets ----------
  // Meal and drinks proposals arrive as 3 candidates sharing one `group` id, and
  // every other activity as 2, so the UI can offer a single choice instead of
  // stacking three dinners or two museums. Anything ungrouped (or alone in its
  // group) stays a plain single card, which is what transport, local hops,
  // stays and notes always are.
  function groupProposals(proposals) {
    const list = Array.isArray(proposals) ? proposals : [];
    const counts = new Map();
    for (const p of list) {
      const g = p && typeof p.group === 'string' ? p.group.trim() : '';
      if (g) counts.set(g, (counts.get(g) || 0) + 1);
    }
    const entries = [];
    const setIndex = new Map();
    for (const p of list) {
      const g = p && typeof p.group === 'string' ? p.group.trim() : '';
      if (!g || counts.get(g) < 2) { entries.push({ type: 'single', proposal: p }); continue; }
      if (!setIndex.has(g)) {
        const entry = { type: 'set', group: g, candidates: [] };
        setIndex.set(g, entry);
        entries.push(entry);
      }
      setIndex.get(g).candidates.push(p);
    }
    return entries;
  }

  // ---------- assistant: Google Places rating lookups ----------
  // Every miss is a billed lookup (cents per venue), so the client must never
  // ask twice for the same venue in a session. These helpers own the dedup
  // rules; the app layer only owns the cache Map and the fetch.
  //
  // The key is the normalized query lowercased: the assistant writes the same
  // venue with drifting case/spacing across cards, and Places text search is
  // case-insensitive anyway. The QUERY that goes on the wire is the normalized
  // (case-preserved) form, and the server echoes it back verbatim, so the
  // response maps home by re-keying `result.query`.
  const PLACES_BATCH_MAX = 12;
  function normalizePlaceQuery(q) {
    return String(q == null ? '' : q).replace(/\s+/g, ' ').trim().slice(0, 200).trim();
  }

  // ---------- the canonical place identity ----------
  // THE BUG THIS SECTION EXISTS FOR (2026-08-27). A place used to be identified
  // by a QUERY STRING, and by a different one depending on who was asking: the
  // recommendation card keyed its rating and its Maps link on the model's raw
  // `mapsQuery`, its hours and its distance chip on a query DERIVED from title
  // plus location, and the itinerary row - after Add to trip - derived its own
  // again. Three derivations of "which place is this" for one place, so the
  // card could say "No rating match" while the row beside it showed a rating,
  // and neither was wrong about the string it happened to be holding.
  //
  // On top of that the key carried no geography at all, so "Royce Chocolate"
  // meant one entry worldwide: the Hokkaido flagship's rating, coordinates and
  // cid link, cached for thirty days and served to a Tokyo day.
  //
  // Both are fixed the same way: ONE derivation, and the AREA is part of the
  // identity. `placeLookupFor` is the only thing allowed to answer "what place
  // is this item/proposal about", and every surface - rating chip, Maps link,
  // opening hours, distance chip, the persisted itinerary row - reads it.

  // The area token that makes two same-named businesses in two cities two
  // different cache entries. Coarse on purpose: everything in one city shares
  // one entry (and therefore one billed lookup), and the rounded coordinate
  // (~11 km) is the fallback for a place we can locate but cannot name.
  function placeAreaKey(area) {
    const a = area && typeof area === 'object' ? area : null;
    if (!a) return '';
    const city = String(a.city == null ? '' : a.city).trim().toLowerCase();
    if (city) return city;
    if (validCoord(a.lat, a.lon)) return `${Number(a.lat).toFixed(1)},${Number(a.lon).toFixed(1)}`;
    const country = String(a.country == null ? '' : a.country).trim().toLowerCase();
    return country;
  }

  // The cache key. `area` is optional and omitting it reproduces the old
  // global key exactly, which is what a context-free caller (the hotel picker's
  // one-off rating) still wants; every itinerary surface passes one.
  const placeCacheKey = (q, area) => {
    const base = normalizePlaceQuery(q).toLowerCase();
    if (!base) return '';
    const a = placeAreaKey(area);
    return a ? base + '@' + a : base;
  };

  // `known` is anything with .has(key): the live cache plus the in-flight set.
  // Returns the wire batches, each already under the server's cap of 12 (the
  // server silently DROPS queries past the cap, so overflow must batch here).
  //
  // An input may be a LOOKUP ({ query, area, key } from placeLookupFor) or a
  // bare string. The lookup form is what every itinerary surface passes now:
  // the area travels to the server, so two same-named businesses in two cities
  // are two entries with two keys and two answers rather than one shared
  // (and, for one of them, wrong) result.
  function planPlacesLookup(queries, known) {
    const seen = known && typeof known.has === 'function' ? known : { has: () => false };
    const local = new Set();
    const misses = [];
    for (const raw of Array.isArray(queries) ? queries : []) {
      const lookup = asPlaceLookup(raw);
      if (!lookup) continue;
      if (local.has(lookup.key) || seen.has(lookup.key)) continue;
      local.add(lookup.key);
      misses.push(lookup);
    }
    const batches = [];
    for (let i = 0; i < misses.length; i += PLACES_BATCH_MAX) batches.push(misses.slice(i, i + PLACES_BATCH_MAX));
    return { misses, batches };
  }

  // Normalizes either accepted input into the one lookup shape. A bare string
  // carries no area, which the server reports as UNCHECKED rather than
  // verified - so a caller that skips the context does not silently get a
  // confident-looking answer it has not earned.
  function asPlaceLookup(raw) {
    if (raw && typeof raw === 'object' && typeof raw.query === 'string') {
      const query = normalizePlaceQuery(raw.query);
      if (!query) return null;
      const area = raw.area && typeof raw.area === 'object' ? raw.area : null;
      const meal = typeof raw.meal === 'string' ? raw.meal : '';
      return { key: raw.key || placeCacheKey(query, area), query, area, meal };
    }
    const query = normalizePlaceQuery(raw);
    if (!query) return null;
    return { key: placeCacheKey(query), query, area: null };
  }

  // "no_match" is permanent for a query and gets cached as a tombstone so the
  // venue is never looked up again. "unavailable" is transient (quota, upstream
  // hiccup) and is deliberately NOT cached, so a later card may retry.
  // The key a RESULT belongs to. The server echoes our own cache key back as
  // `id`, and keying on that rather than re-deriving one from the text is what
  // stops a response landing on the wrong card: two cities can ask about the
  // same business name in one batch, and only the id tells the two answers
  // apart. The `query` fallback keeps a pre-`id` server working - an old
  // Netlify deploy permalink, which stays live forever.
  function resultKey(r) {
    if (!r || typeof r !== 'object') return '';
    if (typeof r.id === 'string' && r.id) return r.id;
    return typeof r.query === 'string' ? placeCacheKey(r.query) : '';
  }

  function placesCacheUpdates(results) {
    const out = [];
    for (const r of Array.isArray(results) ? results : []) {
      const key = resultKey(r);
      if (!key) continue;
      // The reason rides along because "generic_query" is the server telling us,
      // for free and before any billing, that this query names no venue at all.
      // An UNRATED confident match still carries the place's opening hours (the
      // same billed response found them; only the star was missing), so the
      // hours surfaces are not blinded by a venue Google has no rating for. A
      // low-confidence, wrong-area or not-found result carries none: that is a
      // different business or a different branch, and its hours would be as
      // wrong as its rating.
      if (r.status === 'no_match') {
        const entry = { status: 'no_match', reason: typeof r.reason === 'string' ? r.reason : '' };
        if (entry.reason === 'unrated') {
          const hours = sanitizeHours(r.hours);
          if (hours) entry.hours = hours;
          // An unrated place is still a RESOLVED place: it has an identity, a
          // position and hours, and only the star is missing. Carrying that
          // identity is what lets the row link at the exact entity, measure a
          // real distance to it and persist it on Add to trip - all of which a
          // venue with no reviews deserves exactly as much as a famous one.
          Object.assign(entry, placeIdentity(r));
          entry.rated = true;
        }
        out.push({ key, entry });
        continue;
      }
      // RATINGS ARE OPT-IN (2026-11-30). A lookup nobody asked a rating of
      // answers `ratingIncluded: false`: a resolved place (identity, position,
      // hours) with `rated: false`, which is "not asked", never "no rating".
      // Kept, not dropped: dropping it made the place a miss on every repaint.
      if (r.status === 'ok' && r.ratingIncluded === false) {
        const entry = {
          status: 'ok',
          name: typeof r.name === 'string' ? r.name : '',
          mapsUri: typeof r.mapsUri === 'string' && /^https?:\/\//i.test(r.mapsUri) ? r.mapsUri : '',
          rated: false,
          ...placeIdentity(r),
        };
        const hours = sanitizeHours(r.hours);
        if (hours) entry.hours = hours;
        if (typeof r.foodType === 'string' && /^[a-z_]{1,40}$/.test(r.foodType)) entry.foodType = r.foodType;
        out.push({ key, entry });
        continue;
      }
      if (r.status !== 'ok' || typeof r.rating !== 'number' || !isFinite(r.rating)) continue;
      // mapsUri arrives over the network and lands in an href: only http(s).
      const uri = typeof r.mapsUri === 'string' && /^https?:\/\//i.test(r.mapsUri) ? r.mapsUri : '';
      if (!uri) {
        // The attribution link is mandatory, so a rating we cannot attribute
        // is never shown - but simply dropping the entry made the venue a
        // cache miss on EVERY later batch, re-billing the same lookup for a
        // rating that would be refused again. A tombstone remembers the
        // refusal for the session; the card keeps its plain search link.
        out.push({ key, entry: { status: 'no_match', reason: 'unattributable' } });
        continue;
      }
      const count = Number(r.userRatingCount);
      const entry = {
        status: 'ok',
        name: typeof r.name === 'string' ? r.name : '',
        rating: Math.round(r.rating * 10) / 10,
        userRatingCount: isFinite(count) && count > 0 ? Math.floor(count) : 0,
        rated: true,
        mapsUri: uri,
        ...placeIdentity(r),
      };
      // Session-only, like the rating beside it: Google's caching terms cover
      // no hours field, so this entry must never be written anywhere durable.
      const hours = sanitizeHours(r.hours);
      if (hours) entry.hours = hours;
      // Google's own food type, session-only like everything else here. It is
      // the daypart evidence the slot ranking reads (mealFitness); one short
      // allowlisted word, and anything else on the wire is dropped.
      if (typeof r.foodType === 'string' && /^[a-z_]{1,40}$/.test(r.foodType)) entry.foodType = r.foodType;
      out.push({ key, entry });
    }
    return out;
  }

  // The half of a result that says WHICH ENTITY this is and how sure the
  // server was, kept separate from the rating so the two can never drift.
  // `verified` is the gate everything downstream reads: an unverified
  // resolution draws no distance chip, no persisted record and no claim of
  // having been checked.
  function placeIdentity(r) {
    const out = {
      placeId: typeof r.placeId === 'string' ? r.placeId : '',
      verified: r.verified === true,
      areaBasis: typeof r.areaBasis === 'string' ? r.areaBasis : 'none',
      confidence: typeof r.confidence === 'number' && isFinite(r.confidence) ? r.confidence : 0,
    };
    if (validCoord(r.lat, r.lon)) { out.lat = Number(r.lat); out.lon = Number(r.lon); }
    return out;
  }

  // ---------- opening hours: normalize, then answer "is it open then?" ----------
  // The hours ride the SAME Place Details response the rating does (both are
  // Place Details Enterprise fields, so requesting them changes neither the SKU
  // nor the request count - see DETAILS_FIELD_MASK in tp-places.mjs). Google's
  // caching terms cover none of the hours fields, so they live only in the
  // session cache exactly as ratings do: never localStorage, never the trip db,
  // never a blob.
  //
  // The normalized shape both sides speak (null when nothing usable):
  //   { always: bool,                      // open 24/7 (Google's no-close convention)
  //     periods: [{ open: {day, min}, close: {day, min} }],   // weekly, day 0=Sunday
  //     special: [{ open: {date, min}, close: {date, min}|null }],  // dated (next ~7 days)
  //     exceptional?: [date] }   // Google's specialDays: a holiday or event may change that date
  //
  // All times are minutes past midnight IN THE VENUE'S OWN LOCAL TIME, which is
  // also what every itinerary time is (the app's times are floating local
  // times, and a day's venues are in that day's city), so the comparison needs
  // no timezone math at all.
  //
  // THE BOUNDARY RULE: a venue is open at t when open <= t < close. A start
  // time AT the closing minute is closed - arriving as the staff lock up is
  // not a visit - and a start at the opening minute is open.
  const HOURS_MAX_PERIODS = 56;
  const HOURS_CLOSING_SOON_MIN = 60;
  // How long hours fetched in this session count as verified. Google's terms
  // let no hours field be cached, so they never outlive the page; this bounds
  // a page left open for days, whose dated table (today plus six days, as of
  // the fetch) no longer says what Google says today.
  const HOURS_FRESH_MS = 24 * 3600000;
  const hhmmToMin = t => (/^\d{2}:\d{2}$/.test(String(t || '')) ? (+t.slice(0, 2)) * 60 + (+t.slice(3, 5)) : null);
  const hoursDow = date => new Date(date + 'T00:00:00Z').getUTCDay();

  // One validator owns the shape. The server builds through it (so what goes on
  // the wire is valid by construction) and the client re-runs it on what came
  // OFF the wire (network data is untrusted whatever built it). Anything
  // malformed drops to null, which every consumer reads as "hours unknown" -
  // never as "open".
  function sanitizeHours(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const day = v => (Number.isInteger(v) && v >= 0 && v <= 6);
    const min = v => (Number.isInteger(v) && v >= 0 && v <= 1439);
    const periods = [];
    for (const p of Array.isArray(raw.periods) ? raw.periods : []) {
      if (periods.length >= HOURS_MAX_PERIODS) break;
      if (!p || typeof p !== 'object' || !p.open || !p.close) continue;
      if (!day(p.open.day) || !min(p.open.min) || !day(p.close.day) || !min(p.close.min)) continue;
      periods.push({ open: { day: p.open.day, min: p.open.min }, close: { day: p.close.day, min: p.close.min } });
    }
    const special = [];
    for (const p of Array.isArray(raw.special) ? raw.special : []) {
      if (special.length >= HOURS_MAX_PERIODS) break;
      if (!p || typeof p !== 'object' || !p.open) continue;
      if (!isIsoDate(p.open.date) || !min(p.open.min)) continue;
      if (p.close == null) { special.push({ open: { date: p.open.date, min: p.open.min }, close: null }); continue; }
      if (!isIsoDate(p.close.date) || !min(p.close.min) || p.close.date < p.open.date) continue;
      special.push({ open: { date: p.open.date, min: p.open.min }, close: { date: p.close.date, min: p.close.min } });
    }
    const always = raw.always === true;
    if (!always && !periods.length && !special.length) return null;
    const out = { always, periods: always ? [] : periods, special };
    // Google's specialDays: dates whose hours a holiday or an event may change.
    const exceptional = [...new Set((Array.isArray(raw.exceptional) ? raw.exceptional : []).filter(isIsoDate))].sort().slice(0, 14);
    if (exceptional.length) out.exceptional = exceptional;
    return out;
  }

  // Google's Place Details shape -> ours. `regular` is regularOpeningHours
  // (weekly, day 0=Sunday, {day,hour,minute}); `current` is currentOpeningHours
  // (the next ~7 days with real dates, so holiday hours beat the weekly
  // pattern for imminent days). A period with no close is Google's "always
  // open" convention for the weekly table; a DATED period with no close is
  // kept as open-ended for its own date. An empty or missing payload returns
  // null: no hours is UNKNOWN, and unknown is never invented into a schedule.
  function normalizeGoogleHours(regular, current) {
    const toMin = o => (o && Number.isInteger(o.hour) ? o.hour * 60 + (Number.isInteger(o.minute) ? o.minute : 0) : null);
    const toDate = o => {
      const d = o && o.date;
      if (!d || !Number.isInteger(d.year) || !Number.isInteger(d.month) || !Number.isInteger(d.day)) return null;
      const iso = `${String(d.year).padStart(4, '0')}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
      return isIsoDate(iso) ? iso : null;
    };
    let always = false;
    const periods = [];
    for (const p of (regular && Array.isArray(regular.periods)) ? regular.periods : []) {
      if (!p || !p.open) continue;
      const om = toMin(p.open);
      if (om == null || !Number.isInteger(p.open.day)) continue;
      if (!p.close) { always = true; continue; }
      const cm = toMin(p.close);
      if (cm == null || !Number.isInteger(p.close.day)) continue;
      periods.push({ open: { day: p.open.day, min: om }, close: { day: p.close.day, min: cm } });
    }
    const special = [];
    for (const p of (current && Array.isArray(current.periods)) ? current.periods : []) {
      if (!p || !p.open) continue;
      const om = toMin(p.open);
      const od = toDate(p.open);
      if (om == null || !od) continue;
      if (!p.close) { special.push({ open: { date: od, min: om }, close: null }); continue; }
      const cm = toMin(p.close);
      const cd = toDate(p.close);
      if (cm == null || !cd) continue;
      special.push({ open: { date: od, min: om }, close: { date: cd, min: cm } });
    }
    const exceptional = ((current && Array.isArray(current.specialDays)) ? current.specialDays : [])
      .map(d => toDate(d)).filter(Boolean);
    return sanitizeHours({ always, periods, special, exceptional });
  }

  // Does any dated period cover (date, t)? Returns { closesMin } relative to
  // the queried date (a close on the next day reads 1440 + its minutes, which
  // is what the closing-soon arithmetic needs), or null. `closesMin: null`
  // inside a hit means open-ended.
  function specialCovering(special, date, t) {
    let best = null;
    for (const p of special) {
      const od = p.open.date, om = p.open.min;
      if (!p.close) {
        if (date === od && t >= om) best = { closesMin: null };
        continue;
      }
      const cd = p.close.date, cm = p.close.min;
      let hit = false;
      if (date === od) hit = cd > od ? t >= om : (t >= om && t < cm);
      else if (date > od && date < cd) hit = true;
      else if (date === cd && date > od) hit = t < cm;
      if (!hit) continue;
      const closes = cm + 1440 * diffDays(date, cd);
      if (!best || best.closesMin == null || closes > best.closesMin) best = { closesMin: closes };
      if (best.closesMin == null) break;
    }
    return best;
  }

  // Does any weekly period cover (dow, t)? Same contract as specialCovering.
  // dd is how many days into the period the queried day sits, dl how many days
  // the period spans; the four cases fall out of that pair, overnight and
  // multi-day periods included, so "Sat 18:00 - Sun 02:00" wraps the week
  // without a special case.
  function weeklyCovering(periods, dow, t) {
    let best = null;
    for (const p of periods) {
      const dd = (dow - p.open.day + 7) % 7;
      const dl = (p.close.day - p.open.day + 7) % 7;
      const om = p.open.min, cm = p.close.min;
      let closes = null;
      if (dl === 0) {
        if (cm > om) { if (dd === 0 && t >= om && t < cm) closes = cm; }
        // same-day close at/before open: treat as wrapping past midnight
        else if (dd === 0 && (t >= om || t < cm)) closes = t >= om ? cm + 1440 : cm;
      } else if (dd === 0) { if (t >= om) closes = cm + 1440 * dl; }
      else if (dd < dl) closes = cm + 1440 * (dl - dd);
      else if (dd === dl) { if (t < cm) closes = cm; }
      if (closes == null) continue;
      if (!best || closes > best.closesMin) best = { closesMin: closes };
    }
    return best;
  }

  /**
   * The earliest opening on THIS calendar date that is still ahead of `t`, or
   * null if the venue does not open again that day.
   *
   * This is what separates "has not opened yet" from "already closed", which
   * the verdict used to collapse into one answer: a 17:30 booking at a bar
   * open 18:00-02:00 read "Closed at 5:30 PM", which is false - it had not
   * opened. Dated hours are authoritative for the dates they name (the same
   * precedence hoursVerdict applies), so a special that opens later that day
   * is the next opening and the weekly pattern is not consulted.
   *
   * Note what is NOT counted: a period that spilled over from yesterday closed
   * before `t`, and a period opening tomorrow is not this date. Both leave the
   * venue closed for the rest of today, which is exactly what 'closed' says.
   */
  function nextOpeningMin(hours, dateIso, t) {
    const special = Array.isArray(hours.special) ? hours.special : [];
    const dated = special.filter(p => p && p.open && p.open.date === dateIso);
    const opens = dated.length
      ? dated.map(p => p.open.min)
      : (Array.isArray(hours.periods) ? hours.periods : [])
        .filter(p => p && p.open && p.open.day === hoursDow(dateIso))
        .map(p => p.open.min);
    let best = null;
    for (const m of opens) {
      if (typeof m !== 'number' || m <= t) continue;
      if (best == null || m < best) best = m;
    }
    return best;
  }

  // The deterministic verdict the whole feature hangs on: is this venue open at
  // (dateIso, timeHHMM)? Answers 'open' (with closesMin, null for no known
  // close), 'closingSoon' (technically open, but with less than `windowMin`
  // minutes left before the covering interval closes - a recommendation-
  // quality state, NOT another definition of closed), 'beforeOpen' (with
  // opensMin: shut at that time because the doors have not opened YET, which
  // is a different fact from having closed and is worded as one everywhere),
  // 'closed', or 'unknown' -
  // and unknown is a first-class answer, never collapsed into open OR into
  // closingSoon. Dated hours beat weekly hours for the dates they cover; a
  // date that HAS dated periods but none covering the time is closed by those
  // dated hours, and a date the dated table never mentions falls back to the
  // weekly pattern (absence from the 7-day window is not evidence).
  //
  // `windowMin` is the caller's minimum recommendation window (see
  // recommendWindowMin); omitted or 0 means no closingSoon state at all, which
  // is exactly what the Days view's advisory-only surfaces pass. The boundary
  // is INCLUSIVE: remaining time equal to the window is still 'open' (a
  // restaurant closing at 23:00 with a 30-minute window is open at 22:30 and
  // closingSoon at 22:31), computed against the close of the interval that
  // CONTAINS the proposed time - split hours measure to the end of the
  // current interval, never to a later interval's close, and an overnight
  // interval's close counts past midnight through closesMin's relative form.
  function hoursVerdict(hours, dateIso, timeHHMM, windowMin) {
    const t = hhmmToMin(timeHHMM);
    if (!hours || typeof hours !== 'object' || !isIsoDate(dateIso) || t == null) return { status: 'unknown', closesMin: null };
    const win = typeof windowMin === 'number' && windowMin > 0 ? windowMin : 0;
    const openAt = closesMin => {
      if (closesMin != null && win && closesMin - t < win) return { status: 'closingSoon', closesMin };
      return { status: 'open', closesMin };
    };
    const special = Array.isArray(hours.special) ? hours.special : [];
    // A date Google flags as special (a holiday, an event) is judged by the
    // dated hours alone, and every answer says so (`special: true`): no dated
    // period opening that date is a CONFIRMED closure, while a flagged date
    // with no dated hours at all is unknown - never the weekly pattern, and
    // never closed.
    if (Array.isArray(hours.exceptional) && hours.exceptional.includes(dateIso)) {
      const flagged = specialCovering(special, dateIso, t);
      if (flagged) return { ...openAt(flagged.closesMin), special: true };
      if (!special.length) return { status: 'unknown', closesMin: null, special: true };
      if (!special.some(p => p.open.date === dateIso)) return { status: 'closed', closesMin: null, special: true };
      return { ...shutVerdict(hours, dateIso, t), special: true };
    }
    if (hours.always) return openAt(null);
    const hit = specialCovering(special, dateIso, t);
    if (hit) return openAt(hit.closesMin);
    if (special.some(p => p.open.date === dateIso)) return shutVerdict(hours, dateIso, t);
    const periods = Array.isArray(hours.periods) ? hours.periods : [];
    if (!periods.length) return { status: 'unknown', closesMin: null };
    // A period spilling over from the previous day (or earlier) is what keeps
    // 01:00 inside "18:00-02:00" open; weeklyCovering's dd/dl walk covers it.
    const w = weeklyCovering(periods, hoursDow(dateIso), t);
    if (w) return openAt(w.closesMin);
    return shutVerdict(hours, dateIso, t);
  }

  // Shut at this time: which KIND of shut is the only question left.
  function shutVerdict(hours, dateIso, t) {
    const opensMin = nextOpeningMin(hours, dateIso, t);
    return opensMin == null
      ? { status: 'closed', closesMin: null }
      : { status: 'beforeOpen', closesMin: null, opensMin };
  }

  // ---------- the minimum recommendation window, per venue category ----------
  // "Technically open" and "a good recommendation" are different claims: a
  // museum entered 10 minutes before closing is open and pointless. These are
  // the minimum minutes that must remain before the covering interval closes
  // for the ASSISTANT to offer a timed venue as a normal recommendation.
  // Larger where the visit itself needs time. Manual traveller items never
  // consult this: hours are advisory for a person's own plan.
  //
  // WHY THE SIT-DOWN MEALS ARE NO LONGER 30 (2026-09-05 round). The original
  // flat `meal: 30` read the published closing time as a pure ARRIVAL
  // constraint, on the reasoning that a restaurant seating you at 22:30 for a
  // 23:00 close is your problem, not the app's. That is true of a coffee and a
  // pastry and false of a dinner: a venue that locks the door 30 minutes after
  // the proposed start cannot serve the sitting the slot is for, and now that
  // schedule validity REPLACES a candidate instead of merely colouring it red,
  // an under-tight window quietly keeps an unusable venue in a slot that had a
  // real alternative available. The windows below are the planned duration of
  // the sitting, per kind: grab-and-go stays at 30 because that genuinely is
  // an arrival constraint.
  const RECOMMEND_HOURS_WINDOWS = {
    breakfast: 45,  // a sat-down breakfast
    brunch: 60,     // brunch is a long sitting by definition
    lunch: 45,
    dinner: 60,     // the longest ordinary meal
    meal: 45,       // "restaurant" with no kind named: the middle of the above
    drinks: 45,     // bar / drinks
    museum: 60,     // museum / major attraction
    gallery: 45,    // gallery / smaller attraction
    cafe: 30,       // cafe / bakery: an arrival constraint, genuinely
    shop: 30,       // shop / market
    default: 45,    // any other visitable activity: conservative middle
  };
  // What kind of visit is this proposal? STRUCTURED context first: the meal /
  // drinks title prefixes are part of the assistant contract (ASSIST_KINDS)
  // and are read through the same mealKind every other surface uses. Beyond
  // those the action carries no category field, so only UNAMBIGUOUS category
  // words in the title or maps query are consulted ("museum", "gallery",
  // "cafe"...) - a venue name that says none of them falls to the 45-minute
  // default rather than to a guess, which mislabels a museum called only
  // "Louvre" by 15 conservative-side minutes and never invents a category.
  // Applies to `activity` alone: travel legs and notes are not visits, and a
  // stay's check-in is a booking, not a recommendation window.
  const RECOMMEND_KIND_RES = [
    [/\bmuseums?\b/, 'museum'],
    [/\bgaller(?:y|ies|ia)\b/, 'gallery'],
    [/\b(?:cafes?|cafés?|coffee|bakery|bakeries|patisserie)\b/, 'cafe'],
    [/\b(?:shops?|stores?|markets?|bazaars?)\b/, 'shop'],
    [/\b(?:restaurants?|bistros?|brasseries?|diners?|trattorias?|ristorantes?)\b/, 'meal'],
    [/\b(?:bars?|pubs?|izakayas?)\b/, 'drinks'],
  ];
  function recommendWindowMin(item) {
    if (!item || item.type !== 'activity') return null;
    // structured field first (an item), title prefix second (an assistant
    // action still carries the contract's prefixed title)
    const kind = itemMealKind(item);
    if (kind === 'drinks') return RECOMMEND_HOURS_WINDOWS.drinks;
    if (kind === 'cafe' || kind === 'snack') return RECOMMEND_HOURS_WINDOWS.cafe;
    // A named meal kind gets its own sitting length; anything else the meal
    // field can hold ("other") falls to the generic meal window.
    if (kind) return RECOMMEND_HOURS_WINDOWS[kind] || RECOMMEND_HOURS_WINDOWS.meal;
    const text = `${item.title == null ? '' : item.title} ${item.mapsQuery == null ? '' : item.mapsQuery}`.toLowerCase();
    for (const [re, k] of RECOMMEND_KIND_RES) {
      if (re.test(text)) return RECOMMEND_HOURS_WINDOWS[k];
    }
    return RECOMMEND_HOURS_WINDOWS.default;
  }

  // The intervals that START on dateIso, for the "Hours" line a row or card
  // prints. An overnight interval reads naturally ("6:00 PM-2:00 AM"); an
  // interval that started the PREVIOUS evening belongs to that day's line, not
  // this one, which is also how a human reads a posted hours sign. known:false
  // means hours unknown (say nothing); known with zero intervals means closed
  // all day (say that).
  function hoursIntervalsForDate(hours, dateIso) {
    if (!hours || typeof hours !== 'object' || !isIsoDate(dateIso)) return { known: false, always: false, intervals: [] };
    const special = Array.isArray(hours.special) ? hours.special : [];
    const periods = Array.isArray(hours.periods) ? hours.periods : [];
    // a flagged date reads its dated hours only, exactly as hoursVerdict does
    const flagged = Array.isArray(hours.exceptional) && hours.exceptional.includes(dateIso);
    if (flagged) {
      if (!special.length) return { known: false, always: false, intervals: [], special: true };
      const intervals = special.filter(p => p.open.date === dateIso).map(p => ({
        startMin: p.open.min,
        endMin: p.close ? p.close.min : 1440,
        nextDay: !!(p.close && p.close.date > p.open.date),
      })).sort((a, b) => a.startMin - b.startMin);
      return { known: true, always: false, intervals, special: true };
    }
    if (hours.always) return { known: true, always: true, intervals: [] };
    let intervals;
    if (special.some(p => p.open.date === dateIso)) {
      intervals = special.filter(p => p.open.date === dateIso).map(p => ({
        startMin: p.open.min,
        endMin: p.close ? p.close.min : 1440,
        nextDay: !!(p.close && p.close.date > p.open.date),
      }));
    } else if (periods.length) {
      const dow = hoursDow(dateIso);
      intervals = periods.filter(p => p.open.day === dow).map(p => ({
        startMin: p.open.min,
        endMin: p.close.min,
        nextDay: p.close.day !== p.open.day || p.close.min <= p.open.min,
      }));
    } else {
      return { known: false, always: false, intervals: [] };
    }
    intervals.sort((a, b) => a.startMin - b.startMin);
    return { known: true, always: false, intervals };
  }

  // The display line, through the caller's OWN time formatter so the 12/24-hour
  // preference applies here exactly as it does everywhere else - this module
  // never grows a second formatter. Times are handed over as "HH:MM".
  function hoursLineText(day, fmtTime) {
    if (!day || !day.known) return '';
    if (day.always) return 'Open 24 hours';
    if (!day.intervals.length) return 'Closed';
    const f = m => fmtTime(`${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
    return day.intervals.map(iv => `${f(iv.startMin)}–${f(iv.endMin)}`).join(', ');
  }

  // ---------- which changes the opening hours may judge ----------
  // Hours answer one question: can this venue be visited on this date at this
  // time? So only a change to one of its inputs (the venue, its kind and
  // therefore its visit window, the date, the start) asks it again. A change
  // to the notes, the price or the end time leaves the answer where it was:
  // refusing it would hold the traveller's edit hostage to a warning it did
  // not cause, and the warning itself stays on the Days view regardless.
  const HOURS_SCHEDULING_FIELDS = ['type', 'meal', 'title', 'mapsQuery', 'location', 'startDate', 'startTime'];
  const hoursField = v => (v == null ? '' : String(v).trim());
  function hoursSchedulingChanged(before, after) {
    const a = before || {}, b = after || {};
    return HOURS_SCHEDULING_FIELDS.some(k => hoursField(a[k]) !== hoursField(b[k]));
  }

  // The traveller's "Keep this time": an exception to the listed hours they
  // accepted for ONE visit, stored on the item as { date, time, venue }.
  // `venue` is a short fingerprint of the venue's text (title, Maps search,
  // place), so moving the visit, or changing the venue, asks again. It never
  // hides the hours line; it only stops the same question being asked twice.
  function hoursVenueSig(it) {
    const text = ['title', 'mapsQuery', 'location'].map(k => hoursField(it && it[k]).toLowerCase()).join('\n');
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, '0');
  }
  function normalizeHoursOverride(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    if (!isIsoDate(v.date) || !/^\d{2}:\d{2}$/.test(String(v.time || '')) || !/^[0-9a-f]{8}$/.test(String(v.venue || ''))) return null;
    return { date: v.date, time: v.time, venue: v.venue };
  }
  const hoursOverrideFor = it => ({ date: it.startDate, time: it.startTime, venue: hoursVenueSig(it) });
  function hoursOverrideMatches(it) {
    const o = normalizeHoursOverride(it && it.hoursOverride);
    return !!o && o.date === it.startDate && o.time === it.startTime && o.venue === hoursVenueSig(it);
  }

  // ---------- SCHEDULE VALIDITY: a real place is not automatically a usable one
  //
  // THE FAILURE THIS EXISTS FOR (owner report, 2026-09-05). A guided "first
  // planned stop at 8:00 AM" day came back with breakfast at 08:00 at a venue
  // Google lists as opening at 10:30. Everything about that venue was correct:
  // right business, right branch, right city, 4.7 stars from a real review
  // count. It was simply unusable at the hour it was proposed for, and the app
  // had no way to say so during SELECTION - it painted the card red afterwards
  // and refused the add, which leaves the traveller holding a slot with nothing
  // in it and no alternative offered.
  //
  // The two questions are now separate and both are asked before a candidate
  // can occupy a slot:
  //
  //   IDENTITY VALIDITY   "is this the real Google place?"   (resolutionConfidence,
  //                       verifyArea, typeMismatch - server side)
  //   SCHEDULE VALIDITY   "can it be used at the proposed time?"  (here)
  //
  // Three tiers, and the middle one is the whole reason this is a tier system
  // rather than a boolean:
  //
  //   open     verified hours cover the proposed time with the slot's whole
  //            planned duration left. A normal recommendation.
  //   unknown  the place is real but Google has no usable hours for it, or the
  //            lookup could not run. NEVER treated as open, never treated as
  //            closed: it is admissible only as filler behind every open
  //            candidate, and whatever shows it must say the hours are
  //            unconfirmed. This is what keeps a beach, a viewpoint or a
  //            trailhead - none of which have business hours - from being
  //            deleted by an hours check.
  //   invalid  verified hours REFUSE the proposed time. Ineligible for that
  //            slot at that time, and replaced rather than shown.
  //
  // Nothing here consults a clock. The date and time handed in are the
  // itinerary's own floating local values for the destination, and the weekday
  // comes from the calendar date through hoursDow (UTC-parsed, so the machine's
  // timezone cannot move it). "Open now" is never asked and would be the wrong
  // question anyway: these itineraries are for future dates.
  const SCHEDULE_REASONS = {
    OPENS_AFTER: 'opens_after_slot',
    CLOSES_BEFORE: 'closes_before_slot',
    CLOSED: 'closed_at_requested_time',
    UNKNOWN: 'hours_unknown',
  };
  const SCHEDULE_TIER_ORDER = { open: 0, unknown: 1, invalid: 2 };

  /**
   * Can this venue's VERIFIED hours support (date, time) for windowMin minutes?
   *
   * Returns { tier, status, reason, opensMin, closesMin, minutesLeft }, where
   * `status` is the raw hoursVerdict state (so a caller that wants to word the
   * difference between "not open yet" and "already shut" still can) and `tier`
   * is the selection answer. `reason` is '' for an open verdict and one of
   * SCHEDULE_REASONS otherwise.
   */
  function scheduleEligibility(hours, { date, time, windowMin } = {}) {
    const unknown = reason => ({ tier: 'unknown', status: 'unknown', reason, opensMin: null, closesMin: null, minutesLeft: null });
    if (!isIsoDate(date) || !/^\d{2}:\d{2}$/.test(String(time == null ? '' : time))) {
      // No proposed time is not a schedule question at all: an undated note or
      // an all-day item cannot be closed, so it is never rejected here.
      return unknown(SCHEDULE_REASONS.UNKNOWN);
    }
    const win = typeof windowMin === 'number' && windowMin > 0 ? windowMin : 0;
    const v = hoursVerdict(hours, date, time, win);
    const t = hhmmToMin(time);
    if (v.status === 'unknown') return unknown(SCHEDULE_REASONS.UNKNOWN);
    if (v.status === 'open') {
      return {
        tier: 'open', status: 'open', reason: '', opensMin: null,
        closesMin: v.closesMin, minutesLeft: v.closesMin == null ? null : v.closesMin - t,
      };
    }
    if (v.status === 'closingSoon') {
      // Open at the minute asked and shut before the sitting could finish. For
      // a RECOMMENDATION that is not a usable slot, which is exactly the state
      // acceptProposal has always refused - selection now agrees with it.
      return {
        tier: 'invalid', status: 'closingSoon', reason: SCHEDULE_REASONS.CLOSES_BEFORE,
        opensMin: null, closesMin: v.closesMin, minutesLeft: v.closesMin - t,
      };
    }
    if (v.status === 'beforeOpen') {
      return {
        tier: 'invalid', status: 'beforeOpen', reason: SCHEDULE_REASONS.OPENS_AFTER,
        opensMin: v.opensMin, closesMin: null, minutesLeft: null,
      };
    }
    // 'closed'. Which KIND of closed decides the reason word: a day with
    // intervals that all ended before the proposed time closed before the slot;
    // a day with no interval at all is closed at that time full stop.
    const day = hoursIntervalsForDate(hours, date);
    const hadEarlier = day.known && day.intervals.some(iv => iv.startMin <= t);
    return {
      tier: 'invalid', status: 'closed',
      reason: hadEarlier ? SCHEDULE_REASONS.CLOSES_BEFORE : SCHEDULE_REASONS.CLOSED,
      opensMin: null, closesMin: null, minutesLeft: null,
    };
  }

  /**
   * The same question asked about a whole candidate rather than a bare hours
   * table: `entry` is the canonical resolved place (the ONE object ratings,
   * coordinates, Maps links and hours all come from - never a second lookup),
   * `fields` the item the proposal would create.
   *
   * A non-visit (a travel leg, a note, a stay) has no recommendation window and
   * is never schedule-judged: recommendWindowMin returns null and the answer is
   * the unknown tier, which blocks nothing.
   */
  function candidateScheduleTier(entry, fields) {
    const f = fields || {};
    const win = recommendWindowMin(f);
    if (win == null) {
      return { tier: 'unknown', status: 'unknown', reason: '', opensMin: null, closesMin: null, minutesLeft: null, checked: false };
    }
    const hours = entry && entry.hours ? entry.hours : null;
    const out = scheduleEligibility(hours, { date: f.startDate, time: f.startTime, windowMin: win });
    return { ...out, windowMin: win, checked: out.tier !== 'unknown' };
  }

  // ---------- the Places lookup queue ----------
  // ONE owner of every billed rating request in the app. It exists because the
  // old shape - "each render hands its whole list to an async fetch loop" - had
  // three measured failure modes, and all three cost the owner real money:
  //
  //   1. A render that landed while a multi-batch lookup was still running
  //      re-planned the batches that had not been SENT yet (only the batch on
  //      the wire was marked in flight). Measured on a 41-venue trip: 7 POSTs,
  //      70 lookups, 29 of them duplicates of a venue already queued.
  //   2. Every rating-eligible item in the WHOLE trip was requested on load,
  //      including the fortieth day of a trip whose first screen the traveller
  //      had not finished reading. A rating nobody looked at costs exactly what
  //      a rating they read costs.
  //   3. A single 429 abandoned every batch behind it and switched the feature
  //      off for an hour, so a partial set of ratings looked permanent.
  //
  // So: a key is reserved the moment it is PLANNED (not when its batch is
  // sent), demand is driven by what is on screen, and a 429 puts its batch back
  // rather than dropping it. Pure and DOM-free - `send`, `now`, `schedule` and
  // `random` are injected - so node:test drives every branch with no browser.
  const PLACES_CONCURRENCY = 2;
  // A key the server could not serve (quota, upstream hiccup) is not cached -
  // it holds no Google content - but it must not be re-asked by the very next
  // re-render either, or a failing venue is a request per repaint. Ten minutes
  // is long enough to outlive a burst of renders and short enough that a
  // traveller who leaves a tab open gets the rating when capacity returns.
  const PLACES_DEFER_MS = 10 * 60000;
  const PLACES_MAX_ATTEMPTS = 3;

  const HOUR = 3600000;   // DAY is already defined at the top of the module

  // How long to stay quiet after a 429, by the scope the server names. The
  // point is to match the bucket that actually refills: the server's hour
  // bucket is floor(now / 3600000), so "wait an hour" from a request made at
  // 10:59 wastes 59 minutes of the 11:00 bucket. Retrying a monthly cap at all
  // is pointless, so that one parks for the session.
  function placesRetryDelay(scope, now, attempt = 1, random = Math.random) {
    const t = Number(now) || 0;
    switch (scope) {
      // The network buckets (audit F12) roll on exactly the same edges as the
      // client ones (lib/tp-places-quota.mjs resetAtFor), so waiting on a
      // different clock here would either waste the rest of an hour or re-ask
      // a day cap hourly - the two failures this scope-aware delay exists to
      // avoid.
      case 'client_hour':
      case 'network_hour': return HOUR - (t % HOUR);
      case 'client_day':
      case 'network_day':
      case 'global_day':
      case 'owner_day': return DAY - (t % DAY);
      // The monthly free-allowance budget (see MONTHLY_BUDGET server-side).
      // Nothing frees up until the billing month turns, so this parks rather
      // than retries; the 8h shift matches the server's boundary, which is
      // deliberately no earlier than Google's own reset.
      case 'global_month':
      case 'owner_month':
      case 'free_month': {
        const shift = 8 * HOUR;
        const d = new Date(t - shift);
        return (Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) + shift) - t;
      }
      // Contention is the one genuinely transient rejection (many writers on
      // one counter blob), so it backs off in seconds with jitter rather than
      // parking until a bucket rolls over.
      case 'contention': {
        const base = Math.min(8000, 1000 * Math.pow(2, Math.max(0, attempt - 1)));
        return Math.round(base * (0.5 + random() * 0.5));
      }
      default: return 15 * 60000;
    }
  }

  // The one line the traveller reads when ratings pause, keyed on the same
  // scope placesRetryDelay parks on. WHICH allowance ran out matters because
  // they are days apart and the line is read to decide whether to wait. Until
  // 2026-09-06 every pause said "the free lookup allowance is used up", which on
  // a daily cap was simply untrue: the day pool emptied with 411 of the 850
  // monthly lookups still unspent, and ratings were back the same evening.
  // Until 2026-09-15 that monthly claim was still the DEFAULT, so two more
  // pauses told it: owner_month (the owner tier's own sub-ceiling, hit with 89
  // of the shared 850 unspent) and a pause with no quota scope at all (a 5xx,
  // or a 429 with no body, which parks the default 15 minutes). Every quota
  // scope is named below, and the default blames no quota.
  function placesPauseReason(scope) {
    switch (scope) {
      case 'client_hour': return "this browser's hourly lookup allowance is used up";
      case 'client_day': return "this browser's daily lookup allowance is used up";
      // Named apart from the browser scopes on purpose: the traveller has not
      // done anything, and telling them their browser is at its limit when
      // somebody else on the same connection spent the share would send them
      // clearing storage for nothing.
      case 'network_hour': return "this connection's hourly lookup allowance is used up";
      case 'network_day': return "this connection's daily lookup allowance is used up";
      case 'global_day':
      case 'owner_day': return "today's lookup allowance is used up";
      // Only a browser holding the owner token can be refused this, and the
      // shared free budget may still have room for visitors, so it names the
      // owner's share rather than the month's free allowance.
      case 'owner_month': return "your owner share of this month's lookups is used up";
      case 'global_month':
      case 'free_month': return 'the free lookup allowance for this month is used up';
      default: return 'the ratings lookup is not answering right now';
    }
  }

  function createPlacesQueue(opts) {
    const o = opts || {};
    const send = o.send;
    const now = o.now || Date.now;
    const schedule = o.schedule || ((fn, ms) => setTimeout(fn, ms));
    const random = o.random || Math.random;
    const onUpdate = o.onUpdate || (() => {});
    const batchMax = o.batchMax || PLACES_BATCH_MAX;
    const concurrency = o.concurrency || PLACES_CONCURRENCY;
    const deferMs = o.deferMs == null ? PLACES_DEFER_MS : o.deferMs;
    const maxAttempts = o.maxAttempts || PLACES_MAX_ATTEMPTS;

    const cache = new Map();      // key -> { status:'ok', ... } | { status:'no_match' }
    // when this session last heard the hours, so get() can tell they aged out
    const stampHours = e => (e && e.hours ? { ...e, hoursAt: now() } : e);
    const entries = new Map();    // key -> { key, query, area, priority, gen, attempts }
    const inFlight = new Set();
    const deferred = new Map();   // key -> earliest retry timestamp
    let hi = [], lo = [];         // keys, urgent lane first
    let busy = 0;
    let gen = 0;
    let off = false;              // 503/403/400/405/501: no key configured at all
    let pausedUntil = 0;
    let pauseScope = '';
    let waking = false;
    let stats = { posts: 0, lookups: 0, batches429: 0 };

    const deferredNow = key => {
      const at = deferred.get(key);
      if (at == null) return false;
      if (at > now()) return true;
      deferred.delete(key);
      return false;
    };
    // What planPlacesLookup must treat as "already handled": resolved, on the
    // wire, waiting in the queue, or deliberately parked after a failure. This
    // is the reservation that closes the duplicate-batch hole.
    const known = { has: key => cache.has(key) || entries.has(key) || inFlight.has(key) || deferredNow(key) };
    // RATINGS ARE OPT-IN (2026-11-30). Does the cache already answer a lookup
    // that wants (or does not want) a rating? Only an `ok` entry fetched
    // WITHOUT one falls short of a rating request; a no_match is final either
    // way, and an entry from before the flag existed was always rated.
    const answers = (key, ratings) => {
      const c = cache.get(key);
      return !!c && (!ratings || c.status !== 'ok' || c.rated !== false);
    };
    const inFlightRated = new Set();
    // Rating requests that arrived while the same place was already on the
    // wire WITHOUT one: re-asked, with the rating, once that answer lands.
    const ratingAfter = new Map(); // key -> entry
    const knownRated = {
      has: key => {
        const e = entries.get(key);
        if (e) { e.ratings = true; return true; }   // unsent: it simply asks for one
        if (inFlight.has(key)) {
          if (!inFlightRated.has(key) && !ratingAfter.has(key)) ratingAfter.set(key, null);
          return true;
        }
        return deferredNow(key) || answers(key, true);
      },
    };

    function wake(ms) {
      if (waking) return;
      waking = true;
      schedule(() => { waking = false; pump(); }, Math.max(0, ms));
    }

    function paused() {
      if (off) return true;
      if (!pausedUntil) return false;
      if (now() < pausedUntil) return true;
      pausedUntil = 0;
      pauseScope = '';
      return false;
    }

    // Visible work first, and within a priority the order it was asked for.
    function take() {
      const batch = [];
      for (const list of [hi, lo]) {
        while (list.length && batch.length < batchMax) {
          const key = list.shift();
          const e = entries.get(key);
          // dropped by a generation change, or resolved by an overlapping batch
          if (!e || answers(key, e.ratings)) { entries.delete(key); continue; }
          entries.delete(key);
          inFlight.add(key);
          if (e.ratings) inFlightRated.add(key);
          batch.push(e);
        }
        if (batch.length >= batchMax) break;
      }
      return batch;
    }

    // Put a batch that was never served back where it came from, so a 429 or a
    // dropped connection costs the queue nothing but time. Bounded: a key that
    // has already failed maxAttempts times parks in `deferred` instead, which
    // is what stops a hard failure becoming a retry loop.
    function requeue(batch) {
      for (const e of batch) {
        inFlight.delete(e.key);
        inFlightRated.delete(e.key);
        if (answers(e.key, e.ratings)) continue;
        e.attempts += 1;
        if (e.attempts >= maxAttempts) { deferred.set(e.key, now() + deferMs); continue; }
        if (e.gen !== gen) continue;
        entries.set(e.key, e);
        (e.priority === 'urgent' ? hi : lo).push(e.key);
      }
    }

    function pump() {
      if (paused()) {
        if (!off && pausedUntil) wake(pausedUntil - now());
        return;
      }
      while (busy < concurrency && (hi.length || lo.length)) {
        const batch = take();
        if (!batch.length) break;
        busy += 1;
        stats.posts += 1;
        Promise.resolve()
          // The wire form carries the AREA, not just the text: two cities
          // asking about the same business name are two questions, and the
          // server answers each against its own geography.
          .then(() => send(batch.map(e => {
            const req = placeLookupRequest(e);
            if (!req) return e.query;
            if (e.ratings) req.ratings = true;
            return req;
          })))
          .then(res => settle(batch, res || {}))
          .catch(() => settle(batch, { ok: false, transient: true }))
          .then(() => { busy -= 1; pump(); });
      }
    }

    function settle(batch, res) {
      if (res.ok) {
        for (const e of batch) { inFlight.delete(e.key); inFlightRated.delete(e.key); }
        const results = Array.isArray(res.results) ? res.results : [];
        for (const u of placesCacheUpdates(results)) cache.set(u.key, stampHours(u.entry));
        // the rating asked for while this batch was on the wire
        for (const e of batch) {
          if (!ratingAfter.has(e.key)) continue;
          ratingAfter.delete(e.key);
          if (answers(e.key, true) || entries.has(e.key)) continue;
          entries.set(e.key, { ...e, ratings: true, priority: 'urgent', attempts: 0, gen });
          hi.push(e.key);
        }
        // `unavailable` holds no Google content and is never cached; it is
        // parked so the next repaint does not re-ask, and becomes eligible
        // again once the defer window passes.
        for (const r of results) {
          if (!r || r.status !== 'unavailable') continue;
          const key = resultKey(r);
          if (key && !cache.has(key)) deferred.set(key, now() + deferMs);
        }
        stats.lookups += results.filter(r => r && r.status === 'ok').length;
        onUpdate(results);
        return;
      }
      if (res.off) { off = true; hi = []; lo = []; entries.clear(); ratingAfter.clear(); for (const e of batch) { inFlight.delete(e.key); inFlightRated.delete(e.key); } onUpdate([]); return; }
      if (res.status === 429) stats.batches429 += 1;
      const attempt = Math.max(1, ...batch.map(e => e.attempts + 1));
      const ms = res.retryAfterMs != null
        ? Math.max(0, res.retryAfterMs)
        : placesRetryDelay(res.scope || (res.transient ? 'contention' : ''), now(), attempt, random);
      pausedUntil = Math.max(pausedUntil, now() + ms);
      pauseScope = res.scope || (res.transient ? 'network' : '');
      requeue(batch);
      onUpdate([]);
      wake(ms);
    }

    return {
      // `queries` is raw strings; planPlacesLookup normalizes, drops blanks and
      // collapses same-venue spellings, and `known` reserves every key it
      // returns so nothing here can be planned twice.
      request(queries, options) {
        const opt = options || {};
        // 'urgent' is a comparison the traveller is actively waiting on (an
        // assistant candidate set, a hotel they just picked); 'normal' is an
        // itinerary row that has scrolled into view. Both are on screen - the
        // difference is that a half-resolved candidate set makes its winner
        // badges wrong, while a row without a rating is just a plain link.
        const priority = opt.priority === 'urgent' ? 'urgent' : 'normal';
        // `ratings: true` only for an explicit request (a "Check rating" click
        // or a confirmed bulk load); everything else resolves without one.
        const ratings = opt.ratings === true;
        const { misses } = planPlacesLookup(queries, ratings ? knownRated : known);
        if (!misses.length) return 0;
        for (const m of misses) {
          entries.set(m.key, { key: m.key, query: m.query, area: m.area || null, ratings, priority, gen, attempts: 0 });
          (priority === 'urgent' ? hi : lo).push(m.key);
        }
        pump();
        return misses.length;
      },
      // A venue already queued at normal priority is promoted, not re-added,
      // when something urgent needs it too: same reservation, better place in
      // the line.
      promote(queries) {
        let moved = 0;
        for (const raw of Array.isArray(queries) ? queries : []) {
          const lookup = asPlaceLookup(raw);
          const key = lookup && lookup.key;
          const e = key && entries.get(key);
          if (!e || e.priority === 'urgent') continue;
          e.priority = 'urgent';
          const i = lo.indexOf(key);
          if (i >= 0) lo.splice(i, 1);
          hi.push(key);
          moved += 1;
        }
        if (moved) pump();
        return moved;
      },
      // Hours older than HOURS_FRESH_MS read as unknown: the line and the
      // closed-venue gate then treat the venue as unverified, never as checked.
      get: key => {
        const e = cache.get(key);
        if (!e || !e.hours || !(now() - e.hoursAt >= HOURS_FRESH_MS)) return e;
        const { hours, ...rest } = e;
        return { ...rest, hoursStale: true };
      },
      // FILE AN ALREADY-RESOLVED PLACE under the key a card will ask for.
      // Discovery replacements arrive fully resolved from the provider (the
      // search WAS the resolution), so re-asking for them by name would be a
      // second billed lookup - and worse, one the name gate could refuse,
      // because the model never named these places. Seeding is how a verified
      // replacement reaches the card that shows it.
      seed(key, entry) {
        if (!key || !entry || typeof entry !== 'object') return false;
        if (cache.has(key)) return false;
        cache.set(key, stampHours(entry));
        return true;
      },
      has: key => cache.has(key),
      // Consumed by the Photon top-up, which must not chase a venue whose
      // billed lookup is already going to answer with a better point.
      isPending: key => entries.has(key) || inFlight.has(key),
      // Parked after Google did not answer (an `unavailable` result or a
      // failed batch past its retries): asking again sends nothing until the
      // defer window passes, so a caller must not offer it as a lookup.
      isDeferred: key => deferredNow(key),
      // A trip switch invalidates work that has not been SENT. In-flight
      // batches are already paid for, so they are left to land in the shared
      // cache; only the queue is cleared.
      setGeneration(g) {
        gen = g;
        for (const key of [...entries.keys()]) {
          if (entries.get(key).gen !== gen) entries.delete(key);
        }
        hi = hi.filter(k => entries.has(k));
        lo = lo.filter(k => entries.has(k));
      },
      generation: () => gen,
      // Withdraw specific queued, UNSENT lookups (keys or lookups). This is
      // how a place the traveller clicked stops waiting behind a quota pause:
      // the app drops what it asked for rather than let it go out on its own
      // later. In-flight batches are already paid for and land in the cache
      // as usual. A dropped key is no longer known, so asking again plans it.
      drop(keys) {
        let dropped = 0;
        for (const raw of Array.isArray(keys) ? keys : []) {
          const key = typeof raw === 'string' ? raw : (asPlaceLookup(raw) || {}).key;
          if (!key || inFlight.has(key) || !entries.has(key)) continue;
          entries.delete(key);
          dropped += 1;
        }
        if (dropped) {
          hi = hi.filter(k => entries.has(k));
          lo = lo.filter(k => entries.has(k));
        }
        return dropped;
      },
      pump,
      status: () => ({
        off,
        pausedUntil,
        scope: pauseScope,
        paused: off || (pausedUntil > now()),
        queued: entries.size,
        inFlight: inFlight.size,
        cached: cache.size,
        deferred: deferred.size,
        busy,
        ...stats,
      }),
    };
  }

  // ---------- distances: venue coordinates, day chains, shortest route ----------
  // Every figure here is straight-line haversine math (distKm) over coordinates
  // the app ALREADY holds: the venue cache the Places lookup seeds, the Photon
  // fallback the hotel picker's service answers, and the city-level geocode
  // cache. Nothing in this section reaches the network, and nothing in the app
  // is allowed to look a place up merely to print a distance.

  // Google Maps Platform's Maps Service Specific Terms 14.3 expressly permit
  // caching latitude/longitude, and only for "up to 30 consecutive calendar
  // days, after which Customer must delete the cached latitude and longitude
  // values" (the same rule the server side notes in lib/tp-places-lookup.mjs).
  //
  // TWENTY-NINE, NOT THIRTY, AND THE MISSING DAY IS THE POINT. The permission
  // counts CALENDAR DAYS - dates - not 24-hour periods, and those are not the
  // same measurement. An entry written at 23:00 on 1 January and held for a
  // full 30 x 24h is still being served at 22:59 on 31 January, by which time
  // it has existed on thirty-ONE distinct dates. Only an entry written exactly
  // at midnight stays inside the limit. Holding it 29 x 24h instead is the
  // largest window that cannot exceed the permission from ANY starting time:
  // 1 January to 30 January is exactly thirty dates, which is the whole
  // allowance and not one date more.
  //
  // The day costs nothing. These coordinates arrive free on the Places call the
  // ratings already pay for (`location` is a lower billing tier than `rating`),
  // so an entry expiring a day earlier is re-seeded by a lookup that was going
  // to happen anyway - it does not buy a single extra billed call.
  //
  // The cap bounds a long trip's worth of venues; the oldest write goes first,
  // which is also the entry closest to expiring.
  const VENUE_TTL_MS = 29 * 86400000;
  const VENUE_CACHE_MAX = 300;

  // A coordinate pair only counts when BOTH halves are real numbers in range.
  // Number('') is 0, a genuine point in the Gulf of Guinea, so a missing value
  // has to become NaN before it is tested (the same trap normalizePlaceRow hit).
  function validCoord(lat, lon) {
    const a = numOrNaN(lat), b = numOrNaN(lon);
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180;
  }

  // A stamp a little AHEAD of the reader's clock is not junk, it is two
  // processes disagreeing about the time: an NTP correction, a VM or laptop
  // resume, or simply the tab that WROTE the entry reading a clock seconds
  // ahead of the tab now reading it. `age >= 0` treated every one of those as
  // corruption and dropped the WHOLE store, sending every venue on the trip
  // back to Photon - the free, shared, unpaid service the lookup queue exists
  // to go easy on. A stamp further ahead than a clock ever drifts is still
  // junk (hand-edited storage) and still goes: minutes are skew, a day is not.
  const VENUE_FUTURE_SLACK_MS = 5 * 60000;
  function venueFresh(rec, now) {
    if (!rec || typeof rec.at !== 'number' || !validCoord(rec.lat, rec.lon)) return false;
    const age = now - rec.at;
    return age > -VENUE_FUTURE_SLACK_MS && age < VENUE_TTL_MS;
  }

  // Applied when the persisted store is read: malformed and expired entries are
  // dropped rather than served, and only the newest VENUE_CACHE_MAX survive.
  //
  // A venue the traveller PICKED from the title list (2026-12-10) is theirs,
  // not a cache line: stored with `picked: true`, it never expires, never
  // counts toward or falls to the cap, and an automatic answer for the same
  // key never replaces it. The 29-day expiry exists for Google's coordinates
  // (Service Specific Terms 14.3); a pick is Photon's, which is OpenStreetMap
  // data, so keeping it is allowed. An entry written before the marker cannot
  // be told apart from Google's and keeps the 29-day rule, as it always had.
  function isPickedVenue(rec) {
    return !!rec && rec.picked === true && validCoord(rec.lat, rec.lon);
  }
  function normalizeVenueCache(cache, now) {
    const out = {};
    if (!cache || typeof cache !== 'object') return out;
    const auto = [];
    for (const k of Object.keys(cache)) {
      if (!k) continue;
      if (isPickedVenue(cache[k])) {
        out[k] = { lat: Number(cache[k].lat), lon: Number(cache[k].lon), at: cache[k].at, picked: true };
      } else if (venueFresh(cache[k], now)) auto.push(k);
    }
    auto.sort((a, b) => (cache[b].at - cache[a].at) || (a < b ? -1 : 1));
    for (const k of auto.slice(0, VENUE_CACHE_MAX)) {
      out[k] = { lat: Number(cache[k].lat), lon: Number(cache[k].lon), at: cache[k].at };
    }
    return out;
  }

  // `at` is the last time this venue was written, so the eviction below is
  // least-recently-refreshed first, and only among automatic entries.
  // Mutates and returns the same object: the caller persists it as one blob.
  function rememberVenue(cache, key, coord, now, picked = false) {
    const k = String(key == null ? '' : key).trim();
    if (!k || !coord || !validCoord(coord.lat, coord.lon)) return cache;
    if (!picked && isPickedVenue(cache[k])) return cache;
    cache[k] = picked
      ? { lat: Number(coord.lat), lon: Number(coord.lon), at: now, picked: true }
      : { lat: Number(coord.lat), lon: Number(coord.lon), at: now };
    const auto = Object.keys(cache).filter(x => !isPickedVenue(cache[x]));
    if (auto.length > VENUE_CACHE_MAX) {
      auto.sort((a, b) => (cache[a].at - cache[b].at) || (a < b ? -1 : 1));
      for (const old of auto.slice(0, auto.length - VENUE_CACHE_MAX)) delete cache[old];
    }
    return cache;
  }

  // The geocode store (`trip-planner:geo:v3`) holds the free geocoder's
  // answers AND the hotels and places the traveller picked from a list, under
  // the same keys every reader uses. A pick is written with `picked: true`.
  // Only an entry KNOWN to be automatic is ever trimmed: one carrying `kind`,
  // which every Nominatim answer has had since 2026-08-23 and no pick ever
  // has. Picks are older than `kind`, so an entry with neither marker may be
  // either; it is kept, never guessed at. Those can only shrink in number:
  // every new entry is written with one marker or the other.
  const GEO_AUTO_MAX = 500;
  function isAutoGeoEntry(rec) {
    return !!rec && typeof rec === 'object' && rec.picked !== true
      && Object.prototype.hasOwnProperty.call(rec, 'kind');
  }
  // Drops the oldest-inserted automatic entries past `max`. Mutates and
  // returns the same object, like rememberVenue.
  function trimGeoCache(cache, max = GEO_AUTO_MAX) {
    if (!cache || typeof cache !== 'object') return cache;
    const auto = Object.keys(cache).filter(k => isAutoGeoEntry(cache[k]));
    for (const k of auto.slice(0, Math.max(0, auto.length - max))) delete cache[k];
    return cache;
  }

  // How much an entry of a location store is worth keeping: 2 a pick, 1 a
  // geocode entry with neither marker (it may be an old pick), 0 automatic.
  function geoEntryRank(rec) {
    if (!rec || typeof rec !== 'object') return -1;
    if (rec.picked === true) return 2;
    return isAutoGeoEntry(rec) ? 0 : 1;
  }
  function venueEntryRank(rec) {
    if (!rec || typeof rec !== 'object') return -1;
    return isPickedVenue(rec) ? 2 : 0;
  }

  // Every open tab holds a whole location store in memory and writes it back
  // whole, so a tab that read the store earlier would write over whatever
  // another tab added since, a pick included. So every write merges with what
  // is stored NOW: the stored entry wins, except for the keys this write is
  // about (`changed`), and an entry never gives way to one of lower `rank`
  // (pick > possible pick > automatic) either way. A new object, stored
  // entries first in their stored order (the geocode trim reads that order).
  function mergeLocationStore(stored, mine, changed, rank) {
    const s = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
    const m = mine && typeof mine === 'object' ? mine : {};
    const ch = changed instanceof Set ? changed : new Set(changed || []);
    const out = {};
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    for (const k of [...Object.keys(s), ...Object.keys(m)]) {
      if (has(out, k)) continue;
      const a = has(s, k) ? s[k] : null, b = has(m, k) ? m[k] : null;
      if (a == null) out[k] = b;
      else if (b == null) out[k] = a;
      else if (ch.has(k)) out[k] = rank(b) >= rank(a) ? b : a;
      else out[k] = rank(a) >= rank(b) ? a : b;
    }
    return out;
  }

  // tp-places returns the resolved place's coordinates alongside its rating
  // (`location` is a lower billing tier than `rating`, so the response costs
  // exactly what it did before). Only the coordinates are read here: they are
  // the one part of a Places response the terms allow us to store.
  function placesLocationUpdates(results) {
    const out = [];
    for (const r of Array.isArray(results) ? results : []) {
      const key = resultKey(r);
      if (!key || !validCoord(r.lat, r.lon)) continue;
      // The coordinate of a place that RESOLVED, on the same reasoning as
      // placeRecordFrom: this is Google's own point for the entity the lookup
      // matched, and withholding it does not leave the row blank - it leaves
      // the row to a free global name search that answered Ko Phi Phi with
      // Ko Tao. What stops the 809 km chip is the area gate every READER
      // applies (plausiblePlacePoint against a vouched-for city anchor), which
      // is evidence rather than the absence of it.
      if (!r.placeId && r.verified !== true) continue;
      out.push({ key, lat: Number(r.lat), lon: Number(r.lon) });
    }
    return out;
  }

  // One Photon feature collection -> the venue's coordinates, or null. Photon
  // answers every query with SOMETHING, so an unchecked top hit would happily
  // pin "Ichiran Shibuya" on a random Shibuya street corner and print a
  // confident distance to it. The name has to account for the query (or the
  // query for the name) before the point is trusted.
  function pickVenueFeature(query, json) {
    const q = foldPlace(query);
    if (!q) return null;
    const head = foldPlace(q.split(',')[0]);
    const feats = (json && Array.isArray(json.features)) ? json.features : [];
    for (const f of feats) {
      const p = (f && f.properties) || null;
      const coords = (f && f.geometry && Array.isArray(f.geometry.coordinates)) ? f.geometry.coordinates : [];
      if (!p || !p.name || !validCoord(coords[1], coords[0])) continue;
      const name = foldPlace(p.name);
      if (!name) continue;
      if (!q.includes(name) && !name.includes(head)) continue;
      return { name: String(p.name).trim(), lat: Number(coords[1]), lon: Number(coords[0]) };
    }
    return null;
  }

  // ---------- OpenStreetMap locations (Nominatim), stored on the item ----------
  // WHY THIS EXISTS (owner report, 2026-12-09). On a long trip almost every
  // activity had no position, so most days read "X and 5 more not located".
  // An activity got a point only from (a) Google's answer to "Check rating",
  // persisted on the item, which Google's terms make us delete after 29 days,
  // and (b) Photon, which refused every connection that day and is offered
  // for "very occasional searches" only. Nominatim, which the app already uses
  // for city centres, finds the same places for free when it is asked for the
  // NAME and the city ("Kinkaku-ji, Kyoto"), and its answers are ODbL data
  // that may be kept and synced with attribution, so each place is looked up
  // once, ever, rather than once a month per device.
  //
  // The searches for one item, best first, at most three: a full street address
  // is the worst Nominatim query there is (Japanese street addresses mostly
  // find nothing), so the head of the Maps query (the place name before its
  // first comma) goes with the city, then that name alone, then the title's
  // first named place, stripped of descriptive text ('Grand Store 7F "Food
  // Hall"' is inside "Grand Store"; "Louvre + Tuileries/Palais Royal" is
  // anchored at the Louvre, the first place named).
  function osmPlaceName(text) {
    return String(text == null ? '' : text)
      .replace(/["“”][^"“”]*["“”]/g, ' ')             // quoted sub-venue: "Food Hall"
      .replace(/\([^)]*\)/g, ' ')                       // (notes)
      .replace(/\b(?:B?\d{1,2}F|floor \d{1,2})\b/gi, ' ') // 11F, B1F, floor 3
      .split(/\s+\+\s+|\s*\/\s*|\s+(?:and|&)\s+|\s+[-–—]\s+|:\s+/i)[0]
      .replace(/\s+/g, ' ').trim();
  }
  // A Maps query's address part, as EVIDENCE rather than as a search: the
  // postcode (a Japanese 123-4567 or a five-digit Thai/European one) and the
  // locality words of every segment after the name ("Ebisu", "Shibuya City",
  // "Ao Nang"), without house numbers and the generic words every address
  // carries. Searching an address finds nothing on Nominatim; comparing one
  // tells two branches of one chain apart.
  const OSM_ADDR_NOISE = new Set(['city', 'ward', 'ku', 'shi', 'cho', 'machi', 'chome', 'district', 'subdistrict', 'province',
    'prefecture', 'road', 'rd', 'street', 'st', 'soi', 'thanon', 'tambon', 'amphoe', 'mueang', 'muang', 'chang', 'wat', 'japan',
    'thailand', 'floor', 'fl', 'building', 'bldg', 'the', 'of', 'and', 'no',
    // words many unrelated place names share, so a match on one says nothing
    // about where a row is: Thai khlong (canal), nuea/tai (north/south), ban
    // (village), moo/mu (village number), khet/khwaeng (district); Japanese
    // compass words (Kita Ward is in Osaka and in Kyoto); English ones
    'khlong', 'nuea', 'tai', 'ban', 'moo', 'mu', 'khet', 'khwaeng', 'nai', 'nok', 'yai', 'noi',
    'kita', 'minami', 'higashi', 'nishi', 'naka', 'north', 'south', 'east', 'west', 'upper', 'lower', 'new', 'old']);
  function osmAddressEvidence(query) {
    const parts = String(query == null ? '' : query).split(',').slice(1).join(' ');
    const pc = /\b(\d{3}-\d{4})\b/.exec(parts) || /\b(\d{5})\b/.exec(parts);
    const words = new Set(osmWords(parts).filter(w => w.length > 2 && !/\d/.test(w) && !OSM_ADDR_NOISE.has(w)));
    return { postcode: pc ? pc[1] : '', words };
  }

  // The searches for one item, best first, at most four, each { q, role }:
  //   the venue's name with the city, the venue's name alone (the request is
  //   limited to the trip's country, so a name that already says where it is
  //   is not narrowed to nothing), the title's first named place with the
  //   city when it names something else, and the HOST venue (a restaurant
  //   inside a hotel, a mall or a station: "Name, Grand Store, Tokyo") when
  //   the Maps query's second segment is a name rather than an address.
  // Nothing from notes, booking fields or details is ever sent: only the
  // name part of the Maps query, the title's first place, and the city.
  // a segment that is a street, not a building a venue can be inside
  const OSM_STREET_RE = /\b(rue|street|st|road|rd|avenue|ave|av|boulevard|blvd|lane|ln|way|soi|thanon|dori|straße|strasse|calle|via|chome|platz|place|square|sq|highway|hwy|dori-dori)\b|-dori\b|-dōri\b/i;
  function osmQueriesFor(query, title, city) {
    const where = String(city == null ? '' : city).trim();
    const withCity = name => {
      const n = String(name || '').replace(/\s+/g, ' ').trim();
      if (n.length < 2) return '';
      return where && !foldPlace(n).includes(foldPlace(where)) ? `${n}, ${where}` : n;
    };
    const out = [];
    const add = (q, role) => { if (q && q.length >= 2 && !out.some(x => foldPlace(x.q) === foldPlace(q))) out.push({ q, role }); };
    const segs = String(query == null ? '' : query).split(',').map(x => x.trim()).filter(Boolean);
    const head = osmPlaceName(segs[0] || '');
    add(withCity(head), 'venue');
    add(head, 'venue');
    // the title only when the query is a bare name: a query that carries an
    // address already says which place it is, and a one-word title ("Ramen")
    // would find whichever ramen shop is called that
    if (segs.length < 2) add(withCity(osmPlaceName(stripTitlePrefixes(title))), 'venue');
    const host = segs[1] ? osmPlaceName(segs[1]) : '';
    if (host && !/\d/.test(host) && !OSM_STREET_RE.test(host) && foldPlace(host) !== foldPlace(where) && !OSM_ADDR_NOISE.has(foldPlace(host))) add(withCity(host), 'host');
    return out.slice(0, 4);
  }

  // Words, for comparing two spellings of one name: "Marsella Bar" is
  // "Bar Marsella", "Sainte-Chapelle" is "Sainte Chapelle", and a compact
  // form for transliterations that differ only in spacing ("Kinkakuji" is
  // "Kinkaku-ji").
  const osmWords = s => foldPlace(s).replace(/[^a-z0-9À-￿]+/g, ' ').trim().split(' ').filter(Boolean);
  const osmCompact = s => osmWords(s).join('');
  // Places that are areas, never a venue: an answer that is a city, a ward or
  // a country is the search failing, not succeeding; a road or a river is a
  // line, not a place anyone visits by name.
  const OSM_AREA_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'suburb', 'quarter', 'neighbourhood',
    'county', 'state', 'region', 'province', 'country', 'administrative', 'municipality', 'city_district', 'district', 'postcode',
    'road', 'continent', 'island', 'archipelago']);
  const OSM_LINE_CLASSES = new Set(['highway', 'waterway', 'railway', 'boundary']);
  const OSM_LODGING = new Set(['hotel', 'hostel', 'guest_house', 'motel', 'apartment', 'chalet', 'resort', 'camp_site', 'alpine_hut']);
  const isLodgingRow = r => (r.class === 'tourism' && OSM_LODGING.has(String(r.type))) || (r.class === 'building' && r.type === 'hotel')
    || (r.class === 'leisure' && r.type === 'resort');
  // every name a row is known by: its own, the localized and alternative
  // names namedetails=1 returns (name:en, name:ja-Latn, alt_name, brand...)
  function osmRowNames(r) {
    const out = [r.name, String(r.display_name || '').split(',')[0]];
    if (r.namedetails && typeof r.namedetails === 'object') {
      for (const [k, v] of Object.entries(r.namedetails)) if (/^(name|alt_name|old_name|official_name|short_name|int_name|loc_name|brand|name:[a-z-]+)$/i.test(k)) out.push(v);
    }
    return [...new Set(out.map(x => String(x || '').trim()).filter(Boolean))];
  }
  const sameNameWords = (a, b) => a.length === b.length && a.every(w => b.includes(w));

  // Nominatim rows -> what they say about ONE place:
  //   { status: 'ok', point, evidence }       one place the evidence supports
  //   { status: 'ambiguous', cands }          several do and nothing separates them
  //   { status: 'none' }                      none does
  // `want`: { search, city, cc, anchor, kind ('stay' | other), addr
  // (osmAddressEvidence), role ('venue' | 'host') }.
  //
  // A row must be the NAMED place: some name it is known by matches the
  // searched name word for word in either direction (or in compact form).
  // Then it must be in the right PLACE, and a distance is never the proof:
  //   - wrong country (address country_code vs the trip city's) is refused;
  //   - a postcode in the Maps query that differs from the row's is refused;
  //   - farther than PLACE_AREA_MAX_KM from a position the app vouches for
  //     is refused, unless the postcode matched;
  //   - ADDRESS EVIDENCE makes a row a candidate the app may accept on its
  //     own: the postcode matching, the address naming the city, or a
  //     locality word of the Maps query's address ("Ebisu") naming the row's
  //     district;
  //   - with none, an EXACT name match within PLACE_AREA_MAX_KM is only a
  //     candidate to CONFIRM: a far attraction listed under its base city is
  //     real, and so is a namesake in the next town, and nothing here can
  //     tell the two apart. A partial name with no address evidence is
  //     refused outright.
  // A stay must be lodging. Rows within 300 m of each other are one place
  // (OSM maps a venue as a point and a building). Among candidates with
  // evidence, the best supported wins (postcode, then a branch word of the
  // search found in the address, a district, the city, the exact name);
  // when the best are tied, or only candidates to confirm remain, the answer
  // is AMBIGUOUS: the traveller chooses, the app never does.
  const OSM_SAME_PLACE_KM = 0.3;
  function classifyOsmRows(want, rows) {
    const w = want || {};
    const head = osmWords(String(w.search == null ? '' : w.search).split(',')[0]);
    const cityWords = osmWords(w.city);
    const citySet = new Set(cityWords);
    const cc = String(w.cc || '').toLowerCase();
    const near = w.anchor && validCoord(w.anchor.lat, w.anchor.lon) ? w.anchor : null;
    const addr = w.addr || { postcode: '', words: new Set() };
    if (!head.length || !cityWords.length || head.every(x => citySet.has(x))) return { status: 'none' };
    const ok = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || !validCoord(r.lat, r.lon)) continue;
      const kind = String(r.addresstype || '').toLowerCase();
      if (OSM_LINE_CLASSES.has(r.class) || (r.class === 'place' && OSM_AREA_TYPES.has(String(r.type))) || OSM_AREA_TYPES.has(kind)) continue;
      const a = r.address && typeof r.address === 'object' ? r.address : {};
      if (cc && a.country_code && String(a.country_code).toLowerCase() !== cc) continue;
      if (w.kind === 'stay' && w.role !== 'host' && !isLodgingRow(r)) continue;
      const display = String(r.display_name || '');
      const addrWords = new Set(osmWords(display.split(',').slice(1).join(' ')));
      for (const v of Object.values(a)) for (const x of osmWords(v)) addrWords.add(x);
      // the name: a searched word the row's ADDRESS has and none of its names
      // do is where it is ("Sagrada Familia Barcelona"), set aside when at
      // least two words are left
      const names = osmRowNames(r).map(osmWords).filter(n => n.length && !n.every(x => citySet.has(x)));
      if (!names.length) continue;
      const nameUnion = new Set(names.flat());
      const placeWords = head.filter(x => addrWords.has(x) && !nameUnion.has(x));
      const core = head.length - placeWords.length >= 2 ? head.filter(x => !placeWords.includes(x)) : head;
      const coreSet = new Set(core);
      const compact = core.join('');
      let matched = false, exact = false;
      for (const n of names) {
        const nSet = new Set(n);
        const fits = n.every(x => coreSet.has(x) || citySet.has(x)) || core.every(x => nSet.has(x)) || n.join('') === compact;
        if (!fits) continue;
        matched = true;
        if (sameNameWords(n.filter(x => !citySet.has(x)), core.filter(x => !citySet.has(x))) || n.join('') === compact) exact = true;
      }
      if (!matched) continue;
      // the place
      const point = { lat: Number(r.lat), lon: Number(r.lon) };
      const km = near ? distKm(near, point) : null;
      const rowPc = String(a.postcode || '').replace(/\s+/g, '');
      const pcMatch = !!(addr.postcode && rowPc && rowPc === addr.postcode.replace(/\s+/g, ''));
      if (addr.postcode && rowPc && !pcMatch) continue;
      if (km != null && km > PLACE_AREA_MAX_KM && !pcMatch) continue;
      const cityNamed = cityWords.every(x => addrWords.has(x));
      // a district word of the Maps query found in the row's address; a word
      // of the row's own name or of the searched name is no evidence of where
      // it is ("1F Parklane, ..." against an estate called "Rasa Parklane")
      const localWords = [...addr.words].filter(x => !citySet.has(x) && addrWords.has(x) && !nameUnion.has(x) && !head.includes(x));
      // what separates two branches: the search's own words beyond the
      // chain's name ("Ichiran Kawaramachi") found in THIS row's address,
      // or a postcode or district word of the Maps query
      const branch = head.filter(x => !nameUnion.has(x) && !citySet.has(x));
      const branchHit = branch.length > 0 && branch.every(x => addrWords.has(x));
      // The city in the address vouches for the NAME only when the name is
      // exactly the one searched: a chain's other hotel in the same city
      // ("Sea Marina" for "Sea Marina - GARDEN - Palm Bay") is offered to
      // choose, never accepted on the city alone.
      const strong = pcMatch || localWords.length > 0 || branchHit || (cityNamed && exact);
      if (!strong && !cityNamed && !(exact && km != null && km <= PLACE_AREA_MAX_KM)) continue;
      const score = (pcMatch ? 8 : 0) + (branchHit ? 4 : 0) + (localWords.length ? 2 : 0) + (cityNamed ? 1 : 0) + (exact ? 1 : 0);
      ok.push({ point, score, strong, name: String(r.name || display.split(',')[0] || '').slice(0, 120),
        where: display.split(',').slice(1, 4).map(x => x.trim()).filter(Boolean).join(', ').slice(0, 160),
        evidence: [pcMatch && 'postcode', branchHit && 'branch', localWords.length && 'district', cityNamed && 'city', exact && 'exact name'].filter(Boolean) });
    }
    // one place mapped twice is one place
    const places = [];
    for (const c of ok.sort((x, y) => (y.strong - x.strong) || (y.score - x.score))) {
      if (!places.some(p => distKm(p.point, c.point) <= OSM_SAME_PLACE_KM)) places.push(c);
    }
    if (!places.length) return { status: 'none' };
    const cand = p => ({ name: p.name, where: p.where, lat: p.point.lat, lon: p.point.lon });
    const strongOnes = places.filter(p => p.strong);
    if (strongOnes.length && (strongOnes.length === 1 || strongOnes[0].score > strongOnes[1].score)) {
      const best = strongOnes[0];
      return { status: 'ok', point: { lat: best.point.lat, lon: best.point.lon, name: best.name }, evidence: best.evidence };
    }
    const top = strongOnes.length ? strongOnes.filter(p => p.score === strongOnes[0].score) : places;
    return { status: 'ambiguous', cands: top.slice(0, 3).map(cand) };
  }
  // The single-answer form the earlier code and its tests asked for: the
  // point when the rows name one place, else null.
  function pickOsmPoint(search, rows, city, anchor, cc) {
    const r = classifyOsmRows({ search, city, cc, anchor }, rows);
    return r.status === 'ok' ? r.point : null;
  }

  // ---------- the lookup service, and how hard it may be asked ----------
  // data/geo-provider.json, served by the site and read at run time, so the
  // service can be switched off or replaced without an app update (Nominatim
  // usage policy). Anything malformed falls back to the public instance at
  // its own limit; an interval below one request a second is never accepted.
  const GEO_DEFAULT_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
  const GEO_MIN_INTERVAL_MS = 1100;
  function normalizeGeoProvider(json) {
    const o = json && typeof json === 'object' ? json : {};
    const ep = typeof o.endpoint === 'string' ? o.endpoint.trim() : '';
    const endpoint = /^https:\/\/[^\s?#]+$/.test(ep) || /^\/[^\s?#]*$/.test(ep) ? ep : GEO_DEFAULT_ENDPOINT;
    const iv = Number(o.minIntervalMs);
    return { enabled: o.enabled !== false, endpoint, intervalMs: Number.isFinite(iv) ? Math.max(GEO_MIN_INTERVAL_MS, iv) : GEO_MIN_INTERVAL_MS };
  }
  // Retry-After as milliseconds from `now`: delta-seconds or an HTTP date,
  // capped at an hour; 0 when absent or unreadable.
  function retryAfterMs(value, now) {
    const v = String(value == null ? '' : value).trim();
    if (!v) return 0;
    let ms = /^\d+$/.test(v) ? Number(v) * 1000 : Date.parse(v) - Number(now);
    if (!Number.isFinite(ms) || ms < 0) ms = 0;
    return Math.min(ms, 3600000);
  }
  // A lookup job on another device holds the trip while its lease runs
  // (trip.geoJob = { by, until }, synced with the trip): a second device
  // does not start its own, so two devices never add up past the limit.
  function geoLeaseActive(lease, me, now) {
    return !!(lease && typeof lease === 'object' && typeof lease.until === 'number'
      && lease.until > Number(now) && lease.by !== me && lease.until - Number(now) <= 15 * 60000);
  }

  // ---------- where an item is, as stored on the item (`geo`) ----------
  // Separate from `place` (Google's record, which Google's terms limit to 29
  // days and which only an explicit rating lookup writes). Every form here is
  // data the app may keep:
  //   { src: 'osm', status: 'ok', lat, lon, key, at, host?, confirmed? }
  //       found on OpenStreetMap (ODbL) for the place key `key` (query@city);
  //       `host` when it is the building the venue is inside; `confirmed`
  //       when the traveller chose it among several
  //   { src: 'osm', status: 'ambiguous', key, at, cands: [{ name, where, lat, lon }] }
  //       several places fit and nothing separated them, or one fits by name
  //       and nothing in its address proves it: the traveller confirms
  //   { src: 'osm', status: 'notfound', key, at }
  //       asked, nothing fits: not asked again for this key (a synced miss,
  //       so another device does not repeat the search)
  //   { src: 'manual', lat, lon, at, key? }
  //       a point the traveller entered from a source they may use; never
  //       replaced by anything automatic
  //   { src: 'manual', status: 'none', at }
  //       the traveller says this is not a place (a free afternoon, "Pack")
  const GEO_STATUSES = new Set(['ok', 'ambiguous', 'notfound', 'none']);
  const round6 = x => Math.round(Number(x) * 1e6) / 1e6;
  function osmGeoRecord(point, key, now, extra) {
    if (!point || !validCoord(point.lat, point.lon) || !key) return null;
    const out = { src: 'osm', status: 'ok', lat: round6(point.lat), lon: round6(point.lon),
      key: String(key).slice(0, 300), at: Number(now) || Date.now() };
    if (extra && typeof extra.host === 'string' && extra.host.trim()) out.host = extra.host.trim().slice(0, 120);
    if (extra && extra.confirmed === true) out.confirmed = true;
    return out;
  }
  function normalizeGeoRecord(rec) {
    if (!rec || typeof rec !== 'object') return null;
    const at = typeof rec.at === 'number' && isFinite(rec.at) ? rec.at : 0;
    const key = typeof rec.key === 'string' ? rec.key.trim().slice(0, 300) : '';
    if (rec.src === 'manual') {
      if (rec.status === 'none') return { src: 'manual', status: 'none', at };
      if (!validCoord(rec.lat, rec.lon)) return null;
      const out = { src: 'manual', lat: round6(rec.lat), lon: round6(rec.lon), at };
      if (key) out.key = key;
      return out;
    }
    if (rec.src !== 'osm' || !key) return null;
    const status = rec.status === undefined ? 'ok' : rec.status;
    if (!GEO_STATUSES.has(status) || status === 'none') return null;
    if (status === 'notfound') return { src: 'osm', status, key, at };
    if (status === 'ambiguous') {
      const cands = (Array.isArray(rec.cands) ? rec.cands : [])
        .filter(c => c && validCoord(c.lat, c.lon))
        .slice(0, 3)
        .map(c => ({ name: String(c.name || '').slice(0, 120), where: String(c.where || '').slice(0, 160), lat: round6(c.lat), lon: round6(c.lon) }));
      return cands.length ? { src: 'osm', status, key, at, cands } : null;
    }
    if (!validCoord(rec.lat, rec.lon)) return null;
    const out = osmGeoRecord(rec, key, 1, { host: rec.host, confirmed: rec.confirmed });
    out.at = at;
    return out;
  }
  // Explicit (entered or chosen by the traveller): outranks every automatic
  // answer, Google's included, and is never replaced without being asked.
  const geoIsExplicit = rec => !!rec && (rec.src === 'manual' || (rec.src === 'osm' && rec.confirmed === true));
  // The item's stored point, or null:
  //   - an explicit point always (the traveller's word, whatever the key);
  //   - an automatic one only while it belongs to what the item says now
  //     (same key) and sits where its city is.
  function itemGeoPoint(it, key, cityPoint) {
    const rec = normalizeGeoRecord(it && it.geo);
    if (!rec || !validCoord(rec.lat, rec.lon)) return null;
    if (geoIsExplicit(rec)) return rec;
    if (!key || rec.key !== key) return null;
    return plausiblePlacePoint(rec, cityPoint) ? rec : null;
  }
  // What the stored record says about an item that has NO usable point, for
  // the strip and the places dialog: 'ambiguous' | 'notfound' | 'none' | ''.
  // A record for an older key says nothing about the item as it is now.
  function itemGeoState(it, key) {
    const rec = normalizeGeoRecord(it && it.geo);
    if (!rec) return '';
    if (rec.src === 'manual') return rec.status === 'none' ? 'none' : '';
    if (rec.key !== key) return '';
    return rec.status === 'ok' ? '' : rec.status;
  }
  const isNotAPlace = it => !!(it && it.geo && it.geo.src === 'manual' && it.geo.status === 'none');

  // A point typed or pasted by the traveller: "35.0116, 135.7681", or an
  // OpenStreetMap link (#map=17/35.0116/135.7681, or mlat=/mlon=). Anything
  // else is refused rather than guessed at. Google Maps links are refused on
  // purpose: a coordinate copied out of Google is Google's data, which its
  // terms do not let the app keep.
  function parseManualPoint(text) {
    const s = String(text == null ? '' : text).trim();
    if (!s) return null;
    if (/google\.|goo\.gl|maps\.app/i.test(s)) return { error: 'google' };
    let m = /#map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/.exec(s);
    if (!m) {
      const lat = /[?&]mlat=(-?\d+(?:\.\d+)?)/.exec(s), lon = /[?&]mlon=(-?\d+(?:\.\d+)?)/.exec(s);
      if (lat && lon) m = [null, lat[1], lon[1]];
    }
    if (!m) m = /^\s*\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?\s*$/.exec(s);
    if (!m) return null;
    const lat = Number(m[1]), lon = Number(m[2]);
    // 0,0 is a blank, not a place anyone is visiting (the Gulf of Guinea)
    if (lat === 0 && lon === 0) return null;
    return validCoord(lat, lon) ? { lat: round6(lat), lon: round6(lon) } : null;
  }

  // THE ZONE A COUNTRY IS IN, when it is in exactly one. Generated from the
  // IANA time zone database's zone.tab (public domain), release 2026f: every
  // country code that file lists with ONE zone. A country with several (the
  // US, Spain with the Canaries, Australia, Brazil) is absent on purpose: a
  // country cannot say which of its zones a city is in, so those keep the
  // zone Open-Meteo reports for the coordinates, or show no times at all.
  // tests/sun-times.test.js checks this against the system's zone.tab.
  const COUNTRY_ZONES = new Map((
    'AD:Europe/Andorra AE:Asia/Dubai AF:Asia/Kabul AG:America/Antigua AI:America/Anguilla AL:Europe/Tirane ' +
    'AM:Asia/Yerevan AO:Africa/Luanda AS:Pacific/Pago_Pago AT:Europe/Vienna AW:America/Aruba AX:Europe/Mariehamn ' +
    'AZ:Asia/Baku BA:Europe/Sarajevo BB:America/Barbados BD:Asia/Dhaka BE:Europe/Brussels BF:Africa/Ouagadougou ' +
    'BG:Europe/Sofia BH:Asia/Bahrain BI:Africa/Bujumbura BJ:Africa/Porto-Novo BL:America/St_Barthelemy ' +
    'BM:Atlantic/Bermuda BN:Asia/Brunei BO:America/La_Paz BQ:America/Kralendijk BS:America/Nassau BT:Asia/Thimphu ' +
    'BW:Africa/Gaborone BY:Europe/Minsk BZ:America/Belize CC:Indian/Cocos CF:Africa/Bangui CG:Africa/Brazzaville ' +
    'CH:Europe/Zurich CI:Africa/Abidjan CK:Pacific/Rarotonga CM:Africa/Douala CO:America/Bogota ' +
    'CR:America/Costa_Rica CU:America/Havana CV:Atlantic/Cape_Verde CW:America/Curacao CX:Indian/Christmas ' +
    'CZ:Europe/Prague DJ:Africa/Djibouti DK:Europe/Copenhagen DM:America/Dominica DO:America/Santo_Domingo ' +
    'DZ:Africa/Algiers EE:Europe/Tallinn EG:Africa/Cairo EH:Africa/El_Aaiun ER:Africa/Asmara ET:Africa/Addis_Ababa ' +
    'FI:Europe/Helsinki FJ:Pacific/Fiji FK:Atlantic/Stanley FO:Atlantic/Faroe FR:Europe/Paris GA:Africa/Libreville ' +
    'GB:Europe/London GD:America/Grenada GE:Asia/Tbilisi GF:America/Cayenne GG:Europe/Guernsey GH:Africa/Accra ' +
    'GI:Europe/Gibraltar GM:Africa/Banjul GN:Africa/Conakry GP:America/Guadeloupe GQ:Africa/Malabo ' +
    'GR:Europe/Athens GS:Atlantic/South_Georgia GT:America/Guatemala GU:Pacific/Guam GW:Africa/Bissau ' +
    'GY:America/Guyana HK:Asia/Hong_Kong HN:America/Tegucigalpa HR:Europe/Zagreb HT:America/Port-au-Prince ' +
    'HU:Europe/Budapest IE:Europe/Dublin IL:Asia/Jerusalem IM:Europe/Isle_of_Man IN:Asia/Kolkata IO:Indian/Chagos ' +
    'IQ:Asia/Baghdad IR:Asia/Tehran IS:Atlantic/Reykjavik IT:Europe/Rome JE:Europe/Jersey JM:America/Jamaica ' +
    'JO:Asia/Amman JP:Asia/Tokyo KE:Africa/Nairobi KG:Asia/Bishkek KH:Asia/Phnom_Penh KM:Indian/Comoro ' +
    'KN:America/St_Kitts KP:Asia/Pyongyang KR:Asia/Seoul KW:Asia/Kuwait KY:America/Cayman LA:Asia/Vientiane ' +
    'LB:Asia/Beirut LC:America/St_Lucia LI:Europe/Vaduz LK:Asia/Colombo LR:Africa/Monrovia LS:Africa/Maseru ' +
    'LT:Europe/Vilnius LU:Europe/Luxembourg LV:Europe/Riga LY:Africa/Tripoli MA:Africa/Casablanca MC:Europe/Monaco ' +
    'MD:Europe/Chisinau ME:Europe/Podgorica MF:America/Marigot MG:Indian/Antananarivo MK:Europe/Skopje ' +
    'ML:Africa/Bamako MM:Asia/Yangon MO:Asia/Macau MP:Pacific/Saipan MQ:America/Martinique MR:Africa/Nouakchott ' +
    'MS:America/Montserrat MT:Europe/Malta MU:Indian/Mauritius MV:Indian/Maldives MW:Africa/Blantyre ' +
    'MZ:Africa/Maputo NA:Africa/Windhoek NC:Pacific/Noumea NE:Africa/Niamey NF:Pacific/Norfolk NG:Africa/Lagos ' +
    'NI:America/Managua NL:Europe/Amsterdam NO:Europe/Oslo NP:Asia/Kathmandu NR:Pacific/Nauru NU:Pacific/Niue ' +
    'OM:Asia/Muscat PA:America/Panama PE:America/Lima PH:Asia/Manila PK:Asia/Karachi PL:Europe/Warsaw ' +
    'PM:America/Miquelon PN:Pacific/Pitcairn PR:America/Puerto_Rico PW:Pacific/Palau PY:America/Asuncion ' +
    'QA:Asia/Qatar RE:Indian/Reunion RO:Europe/Bucharest RS:Europe/Belgrade RW:Africa/Kigali SA:Asia/Riyadh ' +
    'SB:Pacific/Guadalcanal SC:Indian/Mahe SD:Africa/Khartoum SE:Europe/Stockholm SG:Asia/Singapore ' +
    'SH:Atlantic/St_Helena SI:Europe/Ljubljana SJ:Arctic/Longyearbyen SK:Europe/Bratislava SL:Africa/Freetown ' +
    'SM:Europe/San_Marino SN:Africa/Dakar SO:Africa/Mogadishu SR:America/Paramaribo SS:Africa/Juba ' +
    'ST:Africa/Sao_Tome SV:America/El_Salvador SX:America/Lower_Princes SY:Asia/Damascus SZ:Africa/Mbabane ' +
    'TC:America/Grand_Turk TD:Africa/Ndjamena TF:Indian/Kerguelen TG:Africa/Lome TH:Asia/Bangkok TJ:Asia/Dushanbe ' +
    'TK:Pacific/Fakaofo TL:Asia/Dili TM:Asia/Ashgabat TN:Africa/Tunis TO:Pacific/Tongatapu TR:Europe/Istanbul ' +
    'TT:America/Port_of_Spain TV:Pacific/Funafuti TW:Asia/Taipei TZ:Africa/Dar_es_Salaam UG:Africa/Kampala ' +
    'UY:America/Montevideo VA:Europe/Vatican VC:America/St_Vincent VE:America/Caracas VG:America/Tortola ' +
    'VI:America/St_Thomas VN:Asia/Ho_Chi_Minh VU:Pacific/Efate WF:Pacific/Wallis WS:Pacific/Apia YE:Asia/Aden ' +
    'YT:Indian/Mayotte ZA:Africa/Johannesburg ZM:Africa/Lusaka ZW:Africa/Harare '
  ).trim().split(/\s+/).map(x => x.split(':')));
  function countryZone(cc) {
    const z = COUNTRY_ZONES.get(String(cc || '').toUpperCase());
    return z && validTimeZone(z) ? z : '';
  }

  // ---------- sunrise and sunset (computed here, no service) ----------
  // NOAA's solar position equations (the "General Solar Position" spreadsheet,
  // after Meeus, Astronomical Algorithms): the times are worked out from the
  // date and the city's coordinates, so they cost nothing, work offline and
  // reach any date. The rise and set are when the upper edge of the sun meets
  // a flat horizon with standard refraction (zenith 90.833 degrees), the
  // definition almanacs use; terrain and elevation are not modelled, and NOAA
  // gives about a minute of accuracy below 72 degrees of latitude.
  const SUN_ZENITH = 90.833;
  const DAY_MS = 86400000;
  const sunRad = d => d * Math.PI / 180;
  const sunDeg = r => r * 180 / Math.PI;
  function solarAt(ms) {
    const T = (ms / DAY_MS + 2440587.5 - 2451545) / 36525;
    const L0 = sunRad(((280.46646 + T * (36000.76983 + T * 0.0003032)) % 360 + 360) % 360);
    const M = sunRad(357.52911 + T * (35999.05029 - 0.0001537 * T));
    const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
    const C = Math.sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T))
      + Math.sin(2 * M) * (0.019993 - 0.000101 * T) + Math.sin(3 * M) * 0.000289;
    const omega = sunRad(125.04 - 1934.136 * T);
    const lambda = sunRad(sunDeg(L0) + C - 0.00569 - 0.00478 * Math.sin(omega));
    const eps = sunRad(23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(omega));
    const y = Math.tan(eps / 2) ** 2;
    const eqTime = 4 * sunDeg(y * Math.sin(2 * L0) - 2 * e * Math.sin(M) + 4 * e * y * Math.sin(M) * Math.cos(2 * L0)
      - 0.5 * y * y * Math.sin(4 * L0) - 1.25 * e * e * Math.sin(2 * M));
    return { decl: Math.asin(Math.sin(eps) * Math.sin(lambda)), eqTime };
  }
  // cos of the hour angle at which the sun meets the horizon: past 1 it never
  // rises that day, below -1 it never sets
  const sunCosHA = (lat, decl) => Math.cos(sunRad(SUN_ZENITH)) / (Math.cos(sunRad(lat)) * Math.cos(decl)) - Math.tan(sunRad(lat)) * Math.tan(decl);
  // A zone the times can be shown in. Open-Meteo answers a point at sea with
  // a nautical "Etc/GMT+2"; that is a real offset but not a place's civil
  // time, so only Area/City zones count.
  function validTimeZone(tz) {
    if (typeof tz !== 'string' || !/^[A-Za-z]+\/[A-Za-z0-9_+\-/]+$/.test(tz) || /^Etc\//.test(tz)) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
  }
  const zoneFormats = new Map();
  function zoneParts(tz, ms) {
    let f = zoneFormats.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
      zoneFormats.set(tz, f);
    }
    const o = {};
    for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
    return { date: `${o.year}-${o.month}-${o.day}`, hm: `${o.hour}:${o.minute}`, h: Number(o.hour), m: Number(o.minute), s: Number(o.second), y: Number(o.year), mo: Number(o.month), d: Number(o.day) };
  }
  // minutes the zone's wall clock is ahead of UTC at instant `ms`
  function zoneOffsetMin(tz, ms) {
    const p = zoneParts(tz, ms);
    return Math.round((Date.UTC(p.y, p.mo - 1, p.d, p.h, p.m, p.s) - Math.floor(ms / 1000) * 1000) / 60000);
  }
  // Where the day's sun is calculated. The city's geocode only when the app
  // trusts it (`trusted`: conf 'confident'): a low-confidence one can be a
  // namesake hundreds of km away. Otherwise the first located place of that
  // day in that city (`dayPoints`, the stay first), whose position is real,
  // provided the zone's offset fits its longitude to within 3.5 hours (a
  // namesake abroad brings its own country, and so the wrong zone). Null: no
  // times, never a guess.
  function sunPointFor(cityPoint, trusted, dayPoints, tz, date) {
    if (trusted && cityPoint && validCoord(cityPoint.lat, cityPoint.lon)) return { lat: Number(cityPoint.lat), lon: Number(cityPoint.lon), from: '' };
    const p = (Array.isArray(dayPoints) ? dayPoints : []).find(x => x && validCoord(x.lat, x.lon));
    if (!p || !validTimeZone(tz) || !isIsoDate(date)) return null;
    const off = zoneOffsetMin(tz, Date.parse(date + 'T12:00:00Z')) / 60;
    if (Math.abs(off - Number(p.lon) / 15) > 3.5) return null;
    return { lat: Number(p.lat), lon: Number(p.lon), from: String(p.name || '') };
  }
  // The rise and set of `date` (YYYY-MM-DD) in the city at lat/lon, as wall
  // clock times in `tz`. The day is the solar day around that date's LOCAL
  // noon, so a sunset that falls after midnight (Reykjavik in June) is still
  // that day's, and carries shift +1 rather than being swapped for the
  // previous evening's. Polar day and night say so and carry no times. Null
  // when anything needed is missing; a time is never guessed.
  function sunTimes(date, lat, lon, tz) {
    if (!isIsoDate(date) || !validCoord(lat, lon) || !validTimeZone(tz)) return null;
    lat = Number(lat); lon = Number(lon);
    const [y, mo, d] = date.split('-').map(Number);
    const wallNoon = Date.UTC(y, mo - 1, d, 12);
    const noon = wallNoon - zoneOffsetMin(tz, wallNoon - zoneOffsetMin(tz, wallNoon) * 60000) * 60000;
    // the UTC day whose solar transit is nearest that local noon
    let day = Math.floor(noon / DAY_MS) * DAY_MS;
    const transitAt = base => {
      let t = base + 720 * 60000;
      for (let i = 0; i < 3; i++) t = base + (720 - 4 * lon - solarAt(t).eqTime) * 60000;
      return t;
    };
    let transit = transitAt(day);
    if (transit - noon > DAY_MS / 2) { day -= DAY_MS; transit = transitAt(day); }
    else if (noon - transit > DAY_MS / 2) { day += DAY_MS; transit = transitAt(day); }
    const x = sunCosHA(lat, solarAt(transit).decl);
    if (x > 1) return { polar: 'night', rise: null, set: null };
    if (x < -1) return { polar: 'day', rise: null, set: null };
    const event = sign => {
      let t = transit;
      for (let i = 0; i < 4; i++) {
        const sp = solarAt(t);
        const c = sunCosHA(lat, sp.decl);
        if (c > 1 || c < -1) return null;
        t = day + (720 - 4 * (lon + sign * sunDeg(Math.acos(c))) - sp.eqTime) * 60000;
      }
      return t;
    };
    const at = ms => {
      if (ms == null) return null;
      const p = zoneParts(tz, ms + 30000); // to the nearest minute
      return { hm: p.hm, shift: Math.round((Date.UTC(p.y, p.mo - 1, p.d) - Date.UTC(y, mo - 1, d)) / DAY_MS), ms: Math.round(ms) };
    };
    const rise = at(event(1)), set = at(event(-1));
    if (!rise || !set) return null;
    return { polar: null, rise, set };
  }

  // A point is only usable when it carries real coordinates; everything else
  // (an unlocated row, a proposal whose venue nothing resolved) is skipped
  // rather than guessed at.
  // `query` is the searchable form of the same place (the venue name, or its
  // city). Coordinates cannot build a directions link a human would recognise,
  // so a leg that wants to offer one needs this to ride along with the maths.
  // EVERY FIELD THE LEG RULES READ HAS TO SURVIVE THIS COPY (owner report,
  // 2026-09-06: a 258 m walk on Ko Phi Phi printed as 344 km). This function
  // rebuilds the point field by field, so a field it does not name is silently
  // dropped - and the 2026-09-05 round added two that it never named:
  //
  //   `standin` - the flag that says "this centroid is standing in for a place
  //     the row actually named". unmeasurableLeg tests `a.standin === true` to
  //     refuse a leg that STARTS on one, and the flag was gone by the time it
  //     looked, so that rule has never once fired in production. The Ko Phi Phi
  //     hotel fell back to the centroid of a name Nominatim answers with an
  //     islet in Trat Province, and the leg was drawn from it as a fact.
  //
  //   `placeId` - the canonical identity dayDistanceChain copies into
  //     `fromPlaceId`/`toPlaceId` so a directions link opens on the entities
  //     the chain measured. It read `prev.placeId` off a shape that had none,
  //     so both were always '' and every leg link degraded to a text query.
  //
  // A guard that is not carried is a guard that does not exist. Anything a
  // consumer of this shape reads MUST be named here.
  function distancePoint(p) {
    if (!p || !validCoord(p.lat, p.lon)) return null;
    return {
      id: p.id, key: p.key || '', label: p.label || '', query: p.query || '',
      lat: Number(p.lat), lon: Number(p.lon),
      // How exact this point is, and which city it belongs to. Both are set by
      // the resolver (app.js placePoint); a caller that supplies neither gets
      // the old behaviour, since an unknown precision can never suppress a leg.
      precision: p.precision === 'city' ? 'city' : (p.precision === 'venue' ? 'venue' : ''),
      cityKey: p.cityKey || '',
      // A centroid handed out IN PLACE OF a named place (see app.js placePoint).
      standin: p.standin === true,
      // The Google place ID of whatever this point is, when the row resolved
      // one. Identity, not position: it rides along so a leg can link at the
      // entity it measured rather than at a re-interpretable string.
      placeId: p.placeId || '',
    };
  }

  // A leg nobody can actually measure. A CITY point is a centroid - Nominatim
  // answers "Phuket" with the province - and a centroid cannot resolve
  // distances INSIDE its own city: the 450 m walk from Kata Ember Grill to the
  // Coral Lagoon printed as "~14 km by taxi" because the destination fell back
  // to that centroid (owner report, 2026-09-05).
  //
  // Only the DESTINATION is judged here, and the asymmetry is deliberate.
  //
  //   The ORIGIN is a day-level anchor. When nothing has located the hotel it
  //   is openly the city ("~4 mi from Tokyo"), which is a long-standing and
  //   honest coarse answer to "how far across town is this?", and suppressing
  //   it would strip the chips from every trip whose hotel was typed rather
  //   than picked from the picker.
  //
  //   The DESTINATION is the row's own subject. "Return to hotel - 14 km" is a
  //   claim about one named building, and answering it with the centroid of the
  //   province the building sits in is not a coarse answer, it is a wrong one.
  //
  // Same city only: between DIFFERENT cities a centroid destination is a
  // legitimate answer (a venue in Krabi is genuinely ~60 km from Phuket) and
  // nothing changes.
  // EITHER END IS ENOUGH TO MAKE IT MEANINGLESS. This asked only about the
  // destination, so a mid-day activity that fell back to the centroid became
  // the ORIGIN of the next leg and the same non-measurement was drawn with the
  // roles swapped: "Return to hotel, ~14 km" measured from the middle of the
  // province to the hotel's own front door. A centroid cannot resolve a
  // distance inside its own city in either direction.
  // WHICH COARSE ORIGIN IS HONEST, and which is a lie wearing a venue's name.
  //
  // A leg that ENDS on a centroid inside its own city was never a measurement,
  // and that has always been refused. The origin side is subtler, because two
  // different things reach it as `precision: 'city'`:
  //
  //   the day's ANCHOR when nothing located the hotel. It is LABELLED with the
  //     city ("Phuket"), the traveller can see that is what it is, and "14 km
  //     from Phuket" is a true if coarse answer. Suppressing it would strip the
  //     chip from every row of a trip whose hotel was typed rather than picked.
  //
  //   a STOP that failed to resolve. It is labelled with a venue's name, so
  //     "14 km from Kata Ember Grill" is a false statement about a specific
  //     building - the same non-measurement the destination rule refuses, with
  //     the roles swapped, and reachable whenever an unresolved activity
  //     precedes the ride home.
  //
  // `standin` is what separates them: it marks a centroid handed out in place
  // of a place the row actually named (see placePoint).
  //
  // AND A STAND-IN IS NEVER MEASURED, in any city (2026-12-10). Between two
  // cities a leg to a centroid that stands in for a VENUE was still drawn as
  // "partly to city centres": a number about a building the app had not
  // found. Now either end being a stand-in makes the leg no measurement, and
  // the stop shows as not located instead.
  function unmeasurableLeg(a, b) {
    if (!a || !b) return false;
    if ((a.precision === 'city' && a.standin === true) || (b.precision === 'city' && b.standin === true)) return true;
    const coarseEnd = b.precision === 'city';
    const coarseStandinStart = a.precision === 'city' && a.standin === true;
    if (!coarseEnd && !coarseStandinStart) return false;
    return !!a.cityKey && a.cityKey === b.cityKey;
  }

  // CAN THIS PAIR CARRY A WARNING? A stricter question than unmeasurableLeg,
  // because a warning is a claim ("216 km from your hotel", "cannot reach it in
  // time") where a chip is a labelled estimate (owner report, 2026-11-30: the
  // agenda import measured every unresolved Khao Lak stop from Nominatim's
  // "Khao Lak", a peak in Phatthalung 216 km away, and every Phi Phi stop from
  // the Trat islet 607 km away, and printed both as findings).
  //
  // Two venue points always qualify. A city centroid qualifies only when the
  // app's own classifier VOUCHED for it (conf 'confident', see cityAnchor in
  // app.js) and the two ends are in DIFFERENT cities: inside one city a
  // centroid resolves nothing, and a `low` centroid can sit in another
  // province. A point with no precision at all (a caller that predates the
  // field) is taken as before, so this can only ever remove a warning.
  function warnablePair(a, b) {
    if (!a || !b) return false;
    const coarseA = a.precision === 'city';
    const coarseB = b.precision === 'city';
    if (!coarseA && !coarseB) return true;
    if ((coarseA && a.conf !== 'confident') || (coarseB && b.conf !== 'confident')) return false;
    return !!a.cityKey && !!b.cityKey && a.cityKey !== b.cityKey;
  }

  // Two points close enough that a leg between them would be a lie: they came
  // from the same cache entry, or they are the same spot to within 50 m, which
  // is also where the rounding below starts printing "0.0 km".
  const SAME_SPOT_KM = 0.05;
  function sameSpot(a, b) {
    if (!a || !b) return false;
    if (a.key && b.key && a.key === b.key) return true;
    return distKm(a, b) < SAME_SPOT_KM;
  }

  // Where a day starts, as a SPEC rather than a point: the stay covering the
  // day (whose own coordinates the hotel picker may have recorded, else its
  // city), and failing that the city dayMorningCity already names on the chip.
  // The caller resolves it against its caches, which is why this stays pure.
  function dayAnchor(items, date, isResolved) {
    const stayAnchor = s => ({ source: 'stay', item: s, label: displayTitle(s), city: String(s.location || '').trim() });
    // WHERE THE TRAVELLER WOKE UP comes first (owner report, 2026-12-08: a
    // hotel-change day starts at the previous accommodation, flight days
    // included). That is the bed the previous day's route ended at
    // (dayEndStay), so two days meet at one hotel even when two check-ins
    // overlapped. A flight later that day is a break in the route (dayRoute),
    // a train or ferry a stop counted where it lands.
    if (isIsoDate(date)) {
      const slept = dayEndStay(items, addDays(date, -1));
      if (slept) return stayAnchor(slept);
    }
    // No bed last night (the first day, a night flight or train): the day
    // opens at the arrival and measures from where you LAND. An "(KEF)"-style
    // code is placed exactly by the bundled airports table (the caller
    // resolves `iata`); a code-less arrival falls back to its city.
    const arr = dayArrival(items, date);
    if (arr) return { source: 'arrival', item: arr.item, label: arr.label, city: arr.city, iata: arr.iata };
    // The MORNING bed, not the night's: on a day that checks out of one city
    // and into another, the chain starts where the traveller wakes up and hands
    // over at the leg between them (the leg is a stop on the chain, so
    // everything after it measures from where it lands). Reading the night's
    // stay here is what measured a Tokyo breakfast from a Kyoto hotel.
    const host = dayMorningStay(items, date);
    if (host) return stayAnchor(host);
    const m = dayMorningCity(items, date, isResolved);
    return m.city ? { source: 'city', item: null, label: m.city, city: m.city } : null;
  }

  // Where the Days view's ROUTE starts: dayAnchor, except an arrival that
  // happens TODAY on a day a flight also leaves. That flight's row is on the
  // card and dayRoute reaches it from its departure airport, so an anchor at
  // the flight's own arrival, or at a train or bus that lands after it
  // (dayArrival picks the day's LAST landing), would draw a ground leg back
  // across the flight. Such a day starts at its first located stop. A leg
  // that left yesterday landed before anything today, so it still anchors.
  // (The assistant answers its own question: proposalOrigin.)
  function routeAnchor(items, date, isResolved) {
    const a = dayAnchor(items, date, isResolved);
    if (a && a.source === 'arrival' && a.item && a.item.startDate === date
      && (Array.isArray(items) ? items : []).some(it => isRouteStop(it) && it.type === 'flight' && it.startDate === date)) return null;
    return a;
  }

  // Both ends claim the same city and the coordinates say otherwise, by more
  // than the radius the whole codebase already uses for "this cannot be the
  // same place" (PLACE_AREA_MAX_KM, the same 150 km the server's area gate and
  // normalizePlaceRecord apply). '' when the leg is ordinary: an intercity leg
  // has two different cityKeys and is never flagged, and a leg with no city on
  // one end cannot be checked at all.
  function contradictoryPair(a, b) {
    if (!a || !b) return '';
    if (!a.cityKey || a.cityKey !== b.cityKey) return '';
    return distKm(a, b) > PLACE_AREA_MAX_KM ? 'same-city-far' : '';
  }

  // THE DAY'S ROUTE, flights included (owner report, 2026-12-08). Ground legs
  // are measured stop to stop as always; a FLIGHT is a break between two
  // ground segments, never a leg (a "🚕 2,636 mi" Kyoto-to-Bangkok taxi ride is
  // what measuring across one produced). A flight stop carries its two
  // airports as points (`dep`, `arr`, from the bundled airports table, or
  // null when the title names no code the table knows: nothing is invented).
  // The ground route runs to the departure airport, stops, and resumes at the
  // arrival airport; a flight that lands on a later date (`lands`) ends the
  // day's ground route at the departure airport.
  //
  // The first located stop measures from the anchor, every later one from the
  // stop before it. Returns `legs` (ground only, each tagged with its segment
  // `seg`) and `path`, the whole journey in order:
  // { kind: 'pin', point, leg, seg } and
  // { kind: 'flight', id, from, to, dep, arr, lands, seg }. Other rules:
  //   - a `skip` stop (a check-OUT row, which repeats a booking that started
  //     earlier, exactly as the cost and Maps cells are suppressed there) is
  //     not a leg and does not become the next origin;
  //   - a stop with no coordinates is passed over, so the chain measures from
  //     the last stop that DID resolve rather than breaking;
  //   - a leg between two identical points (both ends fell back to the same
  //     city centroid, or to the same cached venue) is dropped, because
  //     "0.0 km" is a fake fact, not a distance;
  //   - a check-in sorts at an ASSUMED 15:00 (a stay has no time field, so
  //     this is never explicit; timed rows are never reordered), so on a day
  //     with flights it can sit before a flight it really follows. It is
  //     placed by the airports of the day: after the same-day flight whose
  //     arrival airport is nearest the hotel, or where it sorts when the next
  //     flight's departure airport (or an earlier arrival) is nearest, and
  //     never earlier than it sorts. When the hotel or any later flight's
  //     arrival airport is unknown, after the day's last same-day flight. When
  //     the nearest airport and the nearest one implying a DIFFERENT place in
  //     the day are both within the hotel's area (PLACE_AREA_MAX_KM: a short
  //     hop, or close airports), the side is unclear: the check-in is not
  //     placed at all (`unplaced`), and no way back to it is drawn;
  //   - two flights that overlap in time (the later one leaves before the
  //     earlier one lands: alternatives both left live) cannot both be flown,
  //     so no ground leg joins them;
  //   - after a flight, the way back (`implied`) is measured only when the
  //     bed was already reached in the current segment (checked into after
  //     landing), or on a same-day round trip by air: the bed is where the day
  //     started and the last flight lands in the city the first one left
  //     from (`sameCityAirports`). Otherwise the booking contradicts the
  //     flights and nothing is drawn; `returnBlocked` names the bed when the
  //     arrival airport is known, for the caller to say so. A way back that
  //     crosses a transfer (the bed was last reached before it) is a transfer;
  //   - a flight marked `isolated` (the caller's: a flight it cannot order) is
  //     reached by no ground leg;
  //   - a `transfer` stop (a between-city transport whose mode is unknown: a
  //     ferry, a train, a car) starts a new segment, and the leg that spans it
  //     (into its own landing point, or into the next stop when it has none)
  //     is marked `transfer` and carries the transfer's id: a distance, never
  //     a walk or a drive.
  // Two airports serve one city when the airports table says so: one city
  // field contains the other's ("Pendik, Istanbul" and "Istanbul"), or both
  // list the same metropolitan code (HND "TYO" and NRT "TYO Tokyo New").
  // Text the table holds, never distance.
  function sameCityAirports(a, b) {
    if (!a || !b) return false;
    const parts = x => String(x.city || '').toLowerCase().split(',').map(t => t.trim()).filter(Boolean);
    const metro = x => String(x.alt || '').match(/\b[A-Z]{3}\b/g) || [];
    const pb = parts(b), mb = metro(b);
    return parts(a).some(c => pb.includes(c)) || metro(a).some(m => mb.includes(m));
  }

  function dayRoute(anchor, stops) {
    const list = Array.isArray(stops) ? stops.filter(Boolean) : [];
    let lastSameDay = -1;
    list.forEach((f, j) => { if (f.flight && !f.lands) lastSameDay = j; });
    const UNPLACED = -2;
    const target = (st, i) => {
      if (!st.checkin || lastSameDay < 0) return -1;
      const p = distancePoint(st);
      const unknownLater = list.some((f, j) => j > i && f.flight && !f.lands && !distancePoint(f.arr));
      if (!p || unknownLater) return lastSameDay;
      // every airport of the day that says where in the day this hotel sits:
      // an arrival puts it after that flight (or where it sorts, for a flight
      // already behind it), the next departure keeps it where it sorts
      const cands = [];
      list.forEach((f, j) => {
        const a = f.flight && !f.lands && distancePoint(f.arr);
        if (a) cands.push({ pos: j > i ? j : -1, km: distKm(a, p) });
      });
      const next = list.find((f, j) => j > i && f.flight);
      const nextDep = next && distancePoint(next.dep);
      if (nextDep) cands.push({ pos: -1, km: distKm(nextDep, p) });
      if (!cands.length) return lastSameDay > i ? lastSameDay : -1;
      cands.sort((a, b) => a.km - b.km);
      const rival = cands.find(c => c.pos !== cands[0].pos);
      if (rival && rival.km <= PLACE_AREA_MAX_KM && cands[0].km <= PLACE_AREA_MAX_KM) return UNPLACED;
      return cands[0].pos;
    };
    const ordered = [];
    const held = new Map();
    const unplaced = [];
    list.forEach((st, i) => {
      const t = target(st, i);
      if (t === UNPLACED) { unplaced.push(st); return; }
      if (t > i) { held.set(t, [...(held.get(t) || []), st]); return; }
      ordered.push(st);
      if (held.has(i)) ordered.push(...held.get(i));
    });
    const isClock = t => /^\d{2}:\d{2}$/.test(String(t || ''));
    const legs = [];
    const path = [];
    let seg = 0;
    let lastFlight = null;
    let firstDep = null;
    let flightSeg = 0;
    let transferSeg = -1;
    let segStart = null;
    let segStartAirport = null;
    let returnBlocked = '';
    let transfer = null;
    const start = distancePoint(anchor);
    const seen = [];
    let prev = start;
    // THE ROUTE IN ORDER, located or not (owner report, 2026-12-09: "Open day
    // route in Google Maps" left out every venue nobody had rated). `legs`
    // need coordinates at both ends, because a distance does; a route link
    // and a directions origin need only something Google Maps can search for.
    // So every stop that has a query lands here in visit order, with `placed`
    // saying whether the app itself knows where it is. `rseg` breaks wherever
    // Google Maps cannot route through: at a flight, at a transfer of unknown
    // mode, and wherever the ground route itself breaks.
    const seq = [];
    let rseg = 0;
    const addSeq = (p, id, placed) => {
      if (!p || !String(p.query || '').trim()) return;
      seq.push({ id, rseg, query: String(p.query).trim(), placeId: p.placeId || '', label: p.label || '',
        placed: !!placed, approx: !!placed && p.precision === 'city', transfer: !!p.transfer });
    };
    if (prev) { path.push({ kind: 'pin', point: prev, leg: null, seg, anchor: true }); addSeq(anchor, 'anchor', true); }
    const measure = (here, id, extra) => {
      if (!prev || sameSpot(prev, here) || unmeasurableLeg(prev, here)) return null;
      const leg = {
        id, km: distKm(prev, here), seg,
        // THE APP CONTRADICTING ITSELF, named rather than hidden (owner
        // report, 2026-09-06). Nothing here changes what is drawn - a
        // suppressed number teaches a traveller nothing and hides the fault
        // from the next session - but a leg whose two ends the app itself
        // places in ONE city, and whose coordinates it then puts 344 km
        // apart, is not a long journey. It is two location models disagreeing,
        // and it is the shape every coordinate failure this app has had takes.
        suspect: contradictoryPair(prev, here),
        from: prev.label || '', to: here.label || '',
        // where the leg STARTS, as a place a map can search for: the label is
        // an item title ("Return to hotel") and routes nowhere
        fromQuery: prev.query || '', toQuery: here.query || '',
        // and the canonical form of the same two places, when they resolved.
        // A place ID cannot be reinterpreted; a query can, which is how a
        // route that MEASURED a doorstep still OPENED on a province centroid.
        fromPlaceId: prev.placeId || '', toPlaceId: here.placeId || '',
        // either end only placed at its city's centre: a coarse figure
        approx: prev.precision === 'city' || here.precision === 'city',
        ...extra,
      };
      legs.push(leg);
      return leg;
    };
    for (const stop of ordered) {
      if (stop.skip) continue;
      if (stop.flight) {
        const dep = distancePoint(stop.dep);
        const arr = distancePoint(stop.arr);
        // overlapping flights: no ground connection between them
        if (lastFlight && isClock(lastFlight.arrTime) && isClock(stop.depTime) && stop.depTime < lastFlight.arrTime) { prev = null; rseg++; }
        if (stop.isolated) { prev = null; rseg++; }
        if (!lastFlight) firstDep = stop.dep || null;
        lastFlight = stop;
        const via = transfer;
        transfer = null;
        if (dep) {
          // reached across a transport of unknown mode ("Kyoto to Kansai
          // Airport"): the leg to the airport is that transfer, not a drive
          const leg = via ? measure(dep, via.id, { toAirport: true, transfer: via.title || true }) : measure(dep, stop.id, { toAirport: true });
          path.push({ kind: 'pin', point: dep, leg, seg, airport: true });
          if (via) rseg++;
          addSeq(stop.dep, stop.id + ':dep', true);
          prev = dep;
        }
        rseg++;
        path.push({ kind: 'flight', id: stop.id, title: stop.title || '', from: stop.depLabel || '', to: stop.arrLabel || '',
          depCode: stop.depCode || '', arrCode: stop.arrCode || '', dep, arr, lands: stop.lands || '', seg });
        seg++;
        // never a ground leg across a flight: the next segment starts at the
        // arrival airport, or nowhere when it is unknown or lands another day
        prev = stop.lands ? null : arr;
        segStart = prev;
        segStartAirport = prev ? stop.arr : null;
        flightSeg = seg;
        if (prev) { path.push({ kind: 'pin', point: prev, leg: null, seg, airport: true }); addSeq(stop.arr, stop.id + ':arr', true); }
        continue;
      }
      if (stop.transfer) {
        seg++;
        rseg++;
        transferSeg = seg;
        transfer = stop;
        const here = distancePoint(stop);
        if (!here) continue;
        const leg = measure(here, stop.id, { transfer: stop.title || true });
        transfer = null;
        seen.push({ point: here, seg });
        path.push({ kind: 'pin', point: here, leg, seg, transfer: !!leg });
        addSeq(stop, stop.id, true);
        prev = here;
        continue;
      }
      const here = distancePoint(stop);
      if (!here) {
        // not located: no leg, never an origin, but still a stop on the route.
        // AND THE CHAIN BREAKS HERE (2026-12-10): measuring the stop before it
        // straight to the stop after it is a leg nobody travels, so the next
        // located stop starts a new stretch instead of borrowing this one's.
        if (!stop.implied) { addSeq(stop, stop.id, false); prev = null; }
        continue;
      }
      // THE WAY BACK: where was the bed last reached, since the last flight?
      // Not at all after a flight means the booking contradicts the flights
      // (unless the day is a round trip by air); reached before a transfer
      // means the way back crosses it, so it is a transfer too.
      let crosses = false;
      if (stop.implied) {
        const at = seen.filter(v => v.seg >= flightSeg && sameSpot(v.point, here)).map(v => v.seg);
        let reached = at.length ? Math.max(...at) : -1;
        if (reached < 0 && start && sameSpot(start, here)) {
          if (!lastFlight) reached = 0;
          else if (sameCityAirports(firstDep, segStartAirport)) reached = flightSeg;
        }
        // tonight's NEW bed, never reached before on a day with no flight: a
        // check-in with no time is reached at the end of the day (the caller
        // defers it there), so the way in is ground travel from the last stop,
        // not a transfer
        if (reached < 0 && !lastFlight && !(start && sameSpot(start, here))) reached = seg;
        if (reached < 0 && lastFlight) {
          if (segStart && !unplaced.some(u => { const q = distancePoint(u); return q && sameSpot(q, here); })) returnBlocked = here.label || '';
          continue;
        }
        crosses = transferSeg > reached;
      }
      seen.push({ point: here, seg });
      // the leg across a transfer belongs to the transfer's own row (the way
      // back keeps its own id, so the strip still knows it)
      const via = transfer || (crosses ? { title: '' } : null);
      const leg = via ? measure(here, stop.implied || !transfer ? stop.id : transfer.id, { transfer: via.title || true }) : measure(here, stop.id, {});
      transfer = null;
      path.push({ kind: 'pin', point: here, leg, seg, implied: stop.implied === true, transfer: !!(leg && leg.transfer) });
      if (crosses) rseg++;
      addSeq(stop, stop.id, true);
      prev = here;
    }
    return { legs, path, seq, unplaced: unplaced.map(u => u.id), returnBlocked };
  }

  // The ground legs alone: what every chip, total and directions link reads.
  function dayDistanceChain(anchor, stops) {
    return dayRoute(anchor, stops).legs;
  }

  // A flight's two airports, read from its title (the only place a flight
  // stores them: "Osaka (KIX) to Bangkok (BKK)"). The FIRST " to " splits off
  // the departure and the LAST one the arrival, as parseTravelOrigin and
  // parseTravelArrival do. A half with no three-letter code keeps its label
  // and no code, so nothing downstream can place it.
  function flightEnds(item) {
    const title = String((item && item.title) || '').trim();
    const m = /^(.*?)\s+to\s+(.+)$/i.exec(title);
    if (!m) return null;
    const arrRaw = /^.+\s+to\s+(.+)$/i.exec(title)[1].trim();
    const half = raw => {
      const code = /\(([A-Za-z]{3})\)/.exec(raw);
      return { label: raw.trim(), iata: code ? code[1].toUpperCase() : '' };
    };
    return { dep: half(m[1]), arr: half(arrRaw) };
  }

  // Above this many stops an exact answer stops being worth the wait: 8 stops
  // is 40,320 orders (a millisecond), 12 would be 479 million.
  const ROUTE_EXACT_MAX = 8;

  // Where a SUGGESTION starts from, which is a different question from the one
  // dayAnchor answers. dayAnchor says where a DAY opens; a suggestion lands at
  // a clock time, and what matters is where the traveller actually is by then.
  // In order:
  //   1. the last located thing already scheduled EARLIER the same day - the
  //      previous activity, or where a mid-day leg put them down (a leg is not
  //      a place: you end up where it LANDS, which is the same spec an arrival
  //      anchor produces, so the airports table can pin it exactly);
  //   2. failing that, the day's own anchor: on a day a FLIGHT lands, where it
  //      lands (an untimed Bangkok suggestion measured from the Kyoto hotel
  //      left that morning read ~2,600 mi), unless the suggestion is timed
  //      BEFORE the flight takes off, when the traveller is still where the
  //      day started; otherwise dayAnchor (last night's bed, else the
  //      arrival, else the morning stay or city).
  // Stays are skipped in (1) because (2) already answers with the hotel, and a
  // check-out row would otherwise claim the morning. null when nothing names an
  // origin at all, which renders as no chip rather than a guess. The shape
  // matches dayAnchor's, so ONE resolver in app.js serves both.
  function proposalOrigin(items, date, time, isResolved) {
    const list = Array.isArray(items) ? items : [];
    const at = isClockTime(time) ? String(time) : '';
    const stayHere = () => {
      const host = dayHostStay(list, date);
      return host ? { source: 'stay', item: host, label: displayTitle(host), city: String(host.location || '').trim() } : null;
    };
    // "Landed, then checked in." Once the day has a bed, a leg that arrived
    // EARLIER stops being where the traveller is standing: an 8pm drink on an
    // arrival day is a hop from the hotel, not from the gate. The airport is
    // the honest origin only until the traveller checks in.
    const afterLeg = (leg, arr) => stayHere()
      || { source: 'arrival', item: leg, label: arr.label, city: arr.city, iata: arr.iata };

    // When each already-planned thing actually puts the traveller somewhere. For
    // a LEG that is when it lands, never when it leaves: at 10:00 on a day whose
    // flight departs at 09:00 and lands at 13:30 the traveller is in the air,
    // and measuring an activity from the destination would be a fiction. An
    // overnight leg lands on a day it did not start on, which is why this reads
    // endDate rather than filtering on startDate up front.
    const placedAt = (it) => {
      if (it.type === 'flight' || it.type === 'transport') {
        if (it.endDate) return it.endDate === date ? String(it.endTime || '') : '';
        return it.startDate === date ? String(it.endTime || it.startTime || '') : '';
      }
      return it.startDate === date ? String(it.startTime || '') : '';
    };
    if (isIsoDate(date) && at) {
      // Route stops only: a timed note is not where the traveller is standing.
      const earlier = list
        .filter(it => isRouteStop(it) && !isStay(it))
        .map(it => ({ it, at: placedAt(it) }))
        .filter(x => isClockTime(x.at) && x.at < at)
        .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : bySortKey(a.it, b.it)));
      for (let i = earlier.length - 1; i >= 0; i--) {
        const prev = earlier[i].it;
        if (prev.type === 'flight' || prev.type === 'transport') {
          const arr = parseTravelArrival(prev.title);
          if (arr) return afterLeg(prev, arr);
          continue;
        }
        const city = String(prev.location || '').trim();
        if (itemMapsQuery(prev) || city) return { source: 'item', item: prev, label: displayTitle(prev), city };
      }
    }
    const landing = dayArrival(list, date);
    const fl = landing && landing.item.type === 'flight' ? landing.item : null;
    const beforeTakeoff = fl && at && fl.startDate === date && isClockTime(fl.startTime) && at < String(fl.startTime);
    const anchor = fl && !beforeTakeoff
      ? { source: 'arrival', item: fl, label: landing.label, city: landing.city, iata: landing.iata }
      : dayAnchor(list, date, isResolved);
    // Same rule for a leg the scan above could not order (it carries an arrival
    // time but no departure time, so dayAnchor sees it and the loop does not).
    if (at && anchor && anchor.source === 'arrival') {
      const arr = dayArrival(list, date);
      if (arr && arr.time && at > arr.time) return afterLeg(arr.item, arr);
    }
    return anchor;
  }

  const isClockTime = t => /^\d{2}:\d{2}$/.test(String(t == null ? '' : t));

  // Where the traveller is BASED on a day, which is the version of the question
  // the model needs and the chips do not. A chip answers about one hour and can
  // say "from Bangkok (BKK)" for the taxi in from the airport; a prompt has to
  // name one place to reason about a whole day's convenience from, and on any
  // day with a bed that place is the bed - including the arrival day, where the
  // airport is true only until check-in. With no bed it is the same answer
  // proposalOrigin gives with no hour: where the day opens.
  function dayBaseOrigin(items, date, isResolved) {
    const list = Array.isArray(items) ? items : [];
    const host = isIsoDate(date) ? dayHostStay(list, date) : null;
    if (host) return { source: 'stay', item: host, label: displayTitle(host), city: String(host.location || '').trim() };
    return proposalOrigin(list, date, '', isResolved);
  }

  // The origin for each card in a BATCH of pending suggestions, before any of
  // them is on the trip. A suggestion is measured from the last place the
  // traveller would already be at that hour, and an earlier suggestion in the
  // same batch counts: a "Return to hotel" at 21:30 is the leg home from the
  // 20:00 bar, not a zero-length hop from the hotel it ends at. That is also
  // what makes the pre-add chip agree with the post-add itinerary chip, since
  // the Days-view chain walks the same day in the same time order.
  //   cards:    [{ id, date, time, point }] - point is resolved coords or null
  //   fallback: (date, time) -> resolved origin point or null, for a card with
  //             nothing before it in the batch (the itinerary's own answer)
  // Candidates SHARING a time (the three dinners of one alternative set) never
  // become each other's origin: they are one decision about one slot.
  function suggestionOrigins(cards, fallback) {
    const list = (Array.isArray(cards) ? cards : []).filter(Boolean);
    const byDate = new Map();
    for (const c of list) {
      if (!byDate.has(c.date)) byDate.set(c.date, []);
      byDate.get(c.date).push(c);
    }
    const out = new Map();
    for (const group of byDate.values()) {
      const timed = group.filter(c => isClockTime(c.time)).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
      for (const c of group) {
        let origin = null;
        if (isClockTime(c.time)) {
          for (const other of timed) {
            if (other.id === c.id || !(other.time < c.time)) continue;
            if (other.point) origin = other.point;
          }
        }
        out.set(c.id, origin || (typeof fallback === 'function' ? fallback(c.date, c.time) : null));
      }
    }
    return out;
  }

  // The order to walk a day's recommendations in, always starting from the
  // anchor (the hotel, or the place just accepted) and visiting every located
  // stop once. Exact by exhaustive search up to ROUTE_EXACT_MAX, greedy
  // nearest-neighbour above it. Ties break toward the input order in both
  // branches, so the same set of cards always numbers the same way.
  function shortestRoute(anchor, stops) {
    const start = distancePoint(anchor);
    const pts = (Array.isArray(stops) ? stops : []).map(distancePoint).filter(Boolean);
    if (!start || !pts.length) return null;
    const nodes = [start, ...pts];
    const d = nodes.map(a => nodes.map(b => distKm(a, b)));
    const n = pts.length;
    let seq, km;
    if (n <= ROUTE_EXACT_MAX) {
      const best = { order: null, km: Infinity };
      const used = new Array(n).fill(false);
      const order = [];
      const walk = (at, sofar) => {
        // >=, not >: an order that only TIES the best one found so far is
        // abandoned, so the winner is the first one in input order.
        if (sofar >= best.km) return;
        if (order.length === n) { best.km = sofar; best.order = order.slice(); return; }
        for (let i = 0; i < n; i++) {
          if (used[i]) continue;
          used[i] = true; order.push(i);
          walk(i + 1, sofar + d[at][i + 1]);
          order.pop(); used[i] = false;
        }
      };
      walk(0, 0);
      seq = best.order || pts.map((_, i) => i);
      km = best.km === Infinity ? 0 : best.km;
    } else {
      const left = pts.map((_, i) => i);
      seq = []; km = 0;
      let at = 0;
      while (left.length) {
        let pick = 0;
        for (let i = 1; i < left.length; i++) {
          if (d[at][left[i] + 1] < d[at][left[pick] + 1]) pick = i;
        }
        km += d[at][left[pick] + 1];
        at = left[pick] + 1;
        seq.push(left[pick]);
        left.splice(pick, 1);
      }
    }
    return { stops: seq.map(i => pts[i]), km };
  }

  // One card, one stop. A plain proposal contributes its own place; an
  // alternative set is ONE decision about ONE slot (three dinners are not three
  // dinners to walk to), so it contributes the option currently selected in it,
  // which is the first option until the traveller picks another. Flipping that
  // selection re-runs this and can reorder the whole route, which is the point.
  //
  // A card whose SELECTED option has no coordinates drops out rather than
  // falling back to a sibling that does: the route would then name a venue the
  // traveller did not choose. `id` rides through so the caller can put the order
  // pill back on the card the stop came from.
  function routeStops(cards) {
    const out = [];
    for (const card of Array.isArray(cards) ? cards : []) {
      if (!card) continue;
      const opts = Array.isArray(card.options) ? card.options : [];
      if (!opts.length) continue;
      const i = Number.isInteger(card.selected) && card.selected >= 0 && card.selected < opts.length
        ? card.selected : 0;
      const p = distancePoint(opts[i]);
      if (p) out.push({ ...p, id: card.id });
    }
    return out;
  }

  // ---------- distance wording ----------
  // ONE unit at a time, chosen by the traveller (the "Miles / Kilometers"
  // preference), with one decimal below 10 so a walk across a neighbourhood
  // does not round to a useless whole number. This is the single formatter
  // every user-visible distance goes through: the old fmtKmMi printed
  // "0.9 km / 0.6 mi" on every chip, which doubled the noise on every card
  // for no decision anyone was making.
  //
  // The unit lives HERE (module state, set by the host via setDistanceUnit)
  // rather than being threaded through every call site, because the chips,
  // tooltips, route footers and totals all format in one pass and the unit is
  // a display preference, not data. Default 'mi', consistent with the app's
  // other display defaults (12-hour clock, en-US number formatting).
  const KM_TO_MI = 0.621371;
  let distanceUnit = 'mi';
  function setDistanceUnit(u) { distanceUnit = u === 'km' ? 'km' : 'mi'; }
  function getDistanceUnit() { return distanceUnit; }
  const oneDist = n => (n < 10 ? (Math.round(n * 10) / 10).toFixed(1) : Math.round(n).toLocaleString('en-US'));
  function fmtDist(km) {
    return distanceUnit === 'km' ? `${oneDist(km)} km` : `${oneDist(km * KM_TO_MI)} mi`;
  }
  // The chip itself is a tilde and the two units; the honesty (straight line,
  // and from WHERE) has no room there and rides in the tooltip, the same split
  // weatherRange and weatherLine already use.
  const distanceChipLabel = km => `~${fmtDist(km)}`;
  function distanceChipTitle(km, from) {
    const origin = String(from == null ? '' : from).trim();
    return `${fmtDist(km)} straight-line${origin ? ` from ${origin}` : ''}, not a walking route.`;
  }
  // "20m" is what fmtDur gives, and it is exactly the wrong word next to a
  // distance: "~20m · ~1.3 km" reads as twenty METRES. Minutes are spelled on
  // any chip that also carries a distance.
  function fmtMins(min) {
    const n = Math.round(min);
    if (n < 60) return `${n} min`;
    const h = Math.floor(n / 60), m = n % 60;
    return m ? `${h} hr ${m} min` : `${h} hr`;
  }

  // How the traveller would actually cover this hop, and how long it takes,
  // straight out of modeOptions so there is ONE set of speed assumptions in the
  // app (it pads a straight line by 25% for a real ground route, the same
  // padding the route dialog's figures use). Deliberately NOT a traffic or a
  // timetable claim: nothing here is looked up, and the wording keeps the "~".
  //
  // Which mode gets named is the whole judgement. Under WALKABLE_KM the walk is
  // the useful answer for an evening out; above it the walk is technically
  // computable and useless ("1 hr 3 min on foot" is not how anyone crosses a
  // city), so the ride is named instead and the walk moves to the tooltip.
  // Past every in-city mode there is nothing honest to say, so nothing is said.
  const WALKABLE_KM = 2;
  // A HOP TOO SHORT TO OFFER MODES IS STILL A WALK (owner report, 2026-09-06:
  // a 93 m walk home from dinner was totalled in the day's TAXI column).
  //
  // modeOptions refuses anything under 100 m on purpose - "two geocodes on the
  // same point are not a journey", which is the right answer for the route
  // modal, where the question is "how would you travel this?" and the honest
  // reply is that you would not. hopTravel asks a different question: this leg
  // EXISTS and the day total has to put it in a column. It inherited the refusal,
  // returned null, and dayTravelTotals buckets a null hop as a ride - so the
  // shortest legs on a trip, the ones that are unambiguously walks, were the
  // ones counted as taxi rides.
  const SHORT_HOP_KM = 0.1;
  function hopTravel(km) {
    if (!(km > 0)) return null;
    if (km < SHORT_HOP_KM) {
      // the same arithmetic modeOptions uses for a walk, applied below its floor
      return { key: 'walk', icon: '🚶', min: km * 1.25 * 12, text: `~${fmtMins(km * 1.25 * 12)} walk` };
    }
    const rows = modeOptions(km, false, false);
    const walk = rows.find(r => r.key === 'walk');
    const ride = rows.find(r => r.key === 'local');
    if (km <= WALKABLE_KM && walk && walk.durMin != null) {
      return { key: 'walk', icon: '🚶', min: walk.durMin, text: `~${fmtMins(walk.durMin)} walk` };
    }
    if (ride && ride.durMin != null) {
      return { key: 'ride', icon: '🚕', min: ride.durMin, text: `~${fmtMins(ride.durMin)} by taxi` };
    }
    if (walk && walk.durMin != null) {
      return { key: 'walk', icon: '🚶', min: walk.durMin, text: `~${fmtMins(walk.durMin)} walk` };
    }
    return null;
  }

  // A suggestion card has room the Days-view row does not, and two thirds of
  // what makes the figure actionable is not the figure: "~1.3 km" alone says
  // neither how long it takes nor that it is measured from the hotel you are
  // booked into. So the chip leads with the time (which is what a traveller
  // actually decides on), then the distance, then the origin:
  //   "🚶 ~20 min walk · ~0.8 mi from Hotel Borg"
  // Every part degrades on its own: no origin drops the "from", and a hop too
  // long for any in-city mode drops the time and reads as it used to.
  function assistDistanceChipLabel(km, from) {
    const origin = String(from == null ? '' : from).trim();
    const hop = hopTravel(km);
    const dist = `~${fmtDist(km)}${origin ? ` from ${origin}` : ''}`;
    return hop ? `${hop.icon} ${hop.text} · ${dist}` : dist;
  }

  // Whatever the chip could not fit: the straight-line caveat, and the mode the
  // chip did NOT name, so both figures are available without either crowding
  // the card.
  function shortHopHint(km) {
    if (!(km > 0)) return '';
    const rows = modeOptions(km, false, false);
    const parts = [];
    const walk = rows.find(r => r.key === 'walk');
    const ride = rows.find(r => r.key === 'local');
    if (walk && walk.durMin != null) parts.push(`${fmtMins(walk.durMin)} on foot`);
    if (ride && ride.durMin != null) parts.push(`${fmtMins(ride.durMin)} by taxi or local transit`);
    return parts.join(', or ');
  }

  function assistDistanceChipTitle(km, from) {
    const hint = shortHopHint(km);
    return distanceChipTitle(km, from) + (hint ? ` Roughly ${hint} - an estimate from the distance, not live traffic.` : '');
  }

  // "Shortest route: Hotel Gracery > teamLab > Ichiran · ~3.4 mi total"
  function routeFooterText(anchorLabel, labels, km) {
    const names = [String(anchorLabel == null ? '' : anchorLabel).trim() || 'Start',
      ...(Array.isArray(labels) ? labels : []).map(l => String(l == null ? '' : l).trim() || '(no title)')];
    return `Shortest route: ${names.join(' > ')} · ~${fmtDist(km)} total`;
  }

  // ---------- the day's route, summed and exported ----------
  // Everything below reads the SAME legs dayDistanceChain built for the chips
  // and the Directions links: one chain feeds every surface, so the per-card
  // figure, the day total and the external route can never disagree.

  // Per-mode totals for one day's chain. Each leg is classified by the same
  // hopTravel judgement its chip prints (walk under WALKABLE_KM, a ride
  // otherwise), so a day cannot say "9 min walk" on a card and file that leg
  // under transit in the total. A leg too long for any in-city mode (an
  // intercity hop that happens to sit inside one day) still counts, under
  // 'ride': it is travel the day contains, and dropping it would understate
  // the day.
  function dayTravelTotals(legs) {
    const byMode = { walk: 0, ride: 0 };
    let km = 0;
    for (const leg of Array.isArray(legs) ? legs : []) {
      if (!leg || !(leg.km > 0)) continue;
      const hop = hopTravel(leg.km);
      byMode[hop && hop.key === 'walk' ? 'walk' : 'ride'] += leg.km;
      km += leg.km;
    }
    return { byMode, km, legCount: (Array.isArray(legs) ? legs : []).filter(l => l && l.km > 0).length };
  }

  // Which travelmode ONE Google Maps URL for the whole day should open in.
  // Maps directions URLs accept a single travelmode for the whole waypoint
  // route. Walking is claimed only when every leg is a short walk. Anything
  // else returns '' and the URL carries NO travelmode: Google then "shows one
  // or more of the most relevant modes" (Maps URLs docs, checked 2026-12-09)
  // and the traveller switches there. It used to be 'driving', which told a
  // train-and-metro day in Tokyo to drive (owner review, 2026-12-09): the app
  // does not know the mode, so it does not pick one.
  function dayRouteMode(legs) {
    const real = (Array.isArray(legs) ? legs : []).filter(l => l && l.km > 0);
    if (!real.length) return 'walking';
    // a hop to or from a city-centre stand-in says nothing about the real
    // distance (a temple 15 km out measured 0.3 mi to its town's centre)
    return real.every(l => l.km <= WALKABLE_KM && !l.approx) ? 'walking' : '';
  }

  // A directions URL through ordered waypoints, same shape and guards as
  // directionsUrl. Google's URL API caps waypoints at 9; the caller chunks
  // (routeUrlChunks) rather than silently dropping stops.
  // `ids` ({ origin, destination, waypoints: [] }) are Google place IDs, which
  // may be stored indefinitely (Places policies), so a stop whose saved
  // coordinates expired still opens as that exact place. Waypoint IDs are sent
  // only when every waypoint has one, because Google pairs them by position.
  function directionsRouteUrl(origin, waypoints, destination, travelmode, ids) {
    const dest = normalizePlaceQuery(destination);
    const from = normalizePlaceQuery(origin);
    if (!dest || !from) return '';
    const viaRaw = Array.isArray(waypoints) ? waypoints : [];
    const via = viaRaw.map(normalizePlaceQuery).filter(Boolean);
    const id = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{10,}$/.test(v) ? v : '');
    const o = ids && typeof ids === 'object' ? ids : {};
    const wIds = Array.isArray(o.waypoints) && via.length === viaRaw.length && o.waypoints.length === via.length
      ? o.waypoints.map(id) : [];
    const idPart = (id(o.origin) ? `&origin_place_id=${id(o.origin)}` : '')
      + (wIds.length && wIds.every(Boolean) ? `&waypoint_place_ids=${encodeURIComponent(wIds.join('|'))}` : '')
      + (id(o.destination) ? `&destination_place_id=${id(o.destination)}` : '');
    // an unknown mode is left to Google (see dayRouteMode)
    const mode = travelmode === 'walking' || travelmode === 'driving' ? travelmode : '';
    return 'https://www.google.com/maps/dir/?api=1'
      + `&origin=${encodeURIComponent(from)}`
      + (via.length ? `&waypoints=${encodeURIComponent(via.join('|'))}` : '')
      + `&destination=${encodeURIComponent(dest)}${idPart}${mode ? `&travelmode=${mode}` : ''}`;
  }

  // Google's directions URL takes at most 9 waypoints between the origin and
  // the destination, and "up to three waypoints" on mobile browsers (Maps
  // URLs docs, checked 2026-12-09), so the caller passes 3 on a touch device.
  // A day with more stops is split into consecutive parts (each part starting
  // where the previous one ended) so every stop appears in exactly one link
  // and none is silently dropped.
  const ROUTE_URL_MAX_WAYPOINTS = 9;
  const ROUTE_URL_MAX_WAYPOINTS_MOBILE = 3;
  function routeUrlChunks(queries, maxWaypoints = ROUTE_URL_MAX_WAYPOINTS) {
    const q = (Array.isArray(queries) ? queries : []).map(normalizePlaceQuery).filter(Boolean);
    if (q.length < 2) return [];
    const perChunk = Math.max(2, maxWaypoints + 2); // origin + waypoints + destination
    const chunks = [];
    let start = 0;
    while (start < q.length - 1) {
      const end = Math.min(q.length - 1, start + perChunk - 1);
      chunks.push(q.slice(start, end + 1));
      start = end;
    }
    return chunks;
  }

  // ---------- pick-one candidate badges ----------
  // Objective winners inside ONE alternative set, so the traveller can scan
  // the choices without cross-reading three cards. Same discipline as the
  // route dialog's routeBadges: every badge is DERIVED from a number the app
  // already shows, ties break to the first candidate in rendered order so a
  // repaint can never migrate a badge, and a badge whose data has not
  // resolved is omitted rather than guessed.
  //   kms:     per-candidate leg distance from the set's shared origin (the
  //            same figure the chip prints and shortestRoute optimises), or
  //            null while unresolved. "Shortest route" is that distance: all
  //            candidates in a set share one origin, so this compares the
  //            straight-line leg length, the app's own route metric - it is
  //            deliberately NOT labelled "fastest", which would claim a
  //            duration nothing here computes.
  //   ratings: per-candidate { rating, count } from the resolved Places
  //            lookup, or null.
  //   closed:  per-candidate true when the candidate's VERIFIED opening hours
  //            refuse its own start time (hoursVerdict said 'closed'). A
  //            closed candidate is out of EVERY contention: a card the app
  //            has marked closed must never simultaneously be promoted as a
  //            winner, whatever its rating, review count or distance. Only a
  //            verified-closed verdict excludes - unknown hours are merely
  //            unverified and still compete.
  const CANDIDATE_BADGES = {
    fastest: { icon: '⚡', label: 'Shortest route', title: 'Shortest travel leg from where you will be before this slot' },
    rated: { icon: '⭐', label: 'Highest rated', title: 'Highest Google Maps rating of these options' },
    popular: { icon: '🔥', label: 'Most popular', title: 'Most Google Maps reviews of these options' },
  };
  function candidateBadges({ kms, ratings, closed }) {
    const n = Math.max(Array.isArray(kms) ? kms.length : 0, Array.isArray(ratings) ? ratings.length : 0);
    const out = Array.from({ length: n }, () => []);
    if (n < 2) return out; // one option is not a comparison
    const winner = (val) => {
      let best = -1, bestV = null, entrants = 0;
      for (let i = 0; i < n; i++) {
        const v = val(i);
        if (v == null) continue;
        entrants++;
        // strict comparison: a tie keeps the earlier candidate
        if (best < 0 || v < bestV) { best = i; bestV = v; }
      }
      // a "winner" among fewer than two resolved entrants is not a comparison,
      // it is missing data wearing a badge
      return entrants >= 2 ? best : -1;
    };
    // Verified-closed candidates are not entrants at all (see the note above
    // CANDIDATE_BADGES); dropping below two entrants then omits the badge,
    // exactly as unresolved data does.
    const shut = i => Array.isArray(closed) && closed[i] === true;
    const km = i => (!shut(i) && Array.isArray(kms) && typeof kms[i] === 'number' && kms[i] >= 0 ? kms[i] : null);
    const rating = i => {
      if (shut(i)) return null;
      const r = Array.isArray(ratings) ? ratings[i] : null;
      return r && typeof r.rating === 'number' ? -r.rating : null; // negated: winner() minimises
    };
    const count = i => {
      if (shut(i)) return null;
      const r = Array.isArray(ratings) ? ratings[i] : null;
      return r && typeof r.count === 'number' && r.count > 0 ? -r.count : null;
    };
    const f = winner(km);
    if (f >= 0) out[f].push(Object.assign({ id: 'fastest' }, CANDIDATE_BADGES.fastest));
    const r = winner(rating);
    if (r >= 0) out[r].push(Object.assign({ id: 'rated' }, CANDIDATE_BADGES.rated));
    const p = winner(count);
    if (p >= 0) out[p].push(Object.assign({ id: 'popular' }, CANDIDATE_BADGES.popular));
    return out;
  }

  // ---------- money: reading a price out of untrusted JSON ----------
  // Import, share links and the model all hand over arbitrary JSON, and a bare
  // `!isNaN(x) && x >= 0` check lets far too much through: `true` becomes $1.00
  // of invented money, `[]` becomes $0, and `1e999` becomes Infinity, which
  // renders as "Infinity" and then JSON.stringify writes it back as null, so
  // the number vanishes on the next load and the totals silently change. Only a
  // finite number (or a numeric string, which is what a CSV-ish export gives)
  // is a price. Negative is refused too, because the form's min=0 and
  // validateItem both say a cost is never negative, so keeping one would import
  // an item flagged as invalid that the modal then refuses to save.
  // Returns { ok, value, reason }; `reason` is what the import tells the user.
  function parseMoney(raw) {
    if (raw == null || raw === '') return { ok: true, value: null, reason: '' };
    if (typeof raw !== 'number' && typeof raw !== 'string') return { ok: false, value: null, reason: 'is not a number' };
    if (typeof raw === 'string' && raw.trim() === '') return { ok: true, value: null, reason: '' };
    const n = Number(raw);
    if (Number.isNaN(n)) return { ok: false, value: null, reason: 'is not a number' };
    if (!Number.isFinite(n)) return { ok: false, value: null, reason: 'is not a finite amount' };
    // A negative amount is a REFUND or a credit and is kept exactly as given.
    // The typeof guard above is what still refuses `true`, `[]` and `{}`:
    // Number(true) is 1 and Number([]) is 0, so allowing a sign must not be
    // allowed to reopen the "money invented from a boolean" hole.
    return { ok: true, value: roundMoney(n), reason: '' };
  }

  // A price is stored to the cent, because the row shows cents and the totals
  // are built from the same number: 12.12345678 rendered as $12.12 but summed
  // at full precision, so a handful of rows made the total disagree with the
  // rows a traveller can see. Rounding at every entry point keeps them equal.
  // Math.round is half-UP, which is half-away-from-zero for a charge but
  // half-TOWARDS-zero for a refund: 120.505 became 120.51 while -120.505 became
  // -120.50. Two rows that are each other's exact reverse then failed to cancel,
  // and a CSV SUM stopped matching the app. Rounding the magnitude and
  // reapplying the sign makes the two symmetric.
  const roundMoney = n => {
    const v = Number(n);
    return v < 0 ? -(Math.round(-v * 100) / 100) : Math.round(v * 100) / 100;
  };

  // The budget verdict is a claim about ALL the money, so it can only read
  // "within budget" when the total actually contains all of it. When some
  // amounts could not be converted (offline, or a currency with no rate) the
  // missing money is exactly what might push the trip over, so an incomplete
  // total gets 'partial' and never the green chip. Returns '' with no budget.
  function budgetVerdict(total, budget, unconvertedCount) {
    if (budget == null || budget === '') return '';
    const t = Number(total);
    if (t > Number(budget)) return 'over';
    // Refunds outweigh spend, so the money counted so far is money COMING BACK.
    // "Within budget" is technically true and completely uninformative there,
    // and a green tick over a negative number reads as a bug; the chip has to
    // name what actually happened instead.
    if (t < 0) return 'refund';
    return unconvertedCount > 0 ? 'partial' : 'ok';
  }

  // ---------- money: the budget range ----------
  // A budget is optional, and when there is one it is a CEILING. `trip.budget`
  // stays exactly that ceiling, so the verdict above, the fill bar and every
  // saved trip, share link and export from before ranges existed keep working
  // untouched and nothing migrates. A range only adds an optional floor
  // underneath it, `trip.budgetFrom`, present only when somebody set one. The
  // floor is display only: no total is ever judged for coming in UNDER it.
  //
  // The legal states, and nothing else:
  //   both blank -> no budget at all (no chip, no bar, no budget wording)
  //   only "to"  -> the plain ceiling this app has always had
  //   both       -> a range, floor <= ceiling
  // A floor with no ceiling is refused rather than quietly promoted to one: a
  // number typed as "at least" must never come back as "at most".
  function readBudgetRange(rawFrom, rawTo) {
    const from = parseMoney(rawFrom);
    const to = parseMoney(rawTo);
    if (!from.ok || !to.ok) return { ok: false, error: 'A budget must be a number.' };
    // parseMoney stopped rejecting negatives when refunds became legal. A
    // budget is a ceiling, not a transaction, so both ends are checked here.
    if ((from.value != null && from.value < 0) || (to.value != null && to.value < 0)) {
      return { ok: false, error: 'A budget cannot be negative.' };
    }
    if (to.value == null) {
      if (from.value != null) return { ok: false, error: 'A budget needs an upper figure. Fill "to", or leave both blank for no budget.' };
      return { ok: true, error: '', from: null, to: null };
    }
    if (from.value != null && from.value > to.value) {
      return { ok: false, error: 'The lower figure cannot be above the upper one.' };
    }
    return { ok: true, error: '', from: from.value, to: to.value };
  }

  // The same rule for data this app did not just watch somebody type: a trip
  // read back from storage, an imported file, a share link. Only the FLOOR is
  // ever dropped, never the ceiling everything else reads, and the caller is
  // handed a reason so an import can say what it refused.
  function normalizeBudgetFrom(rawFrom, budget) {
    if (rawFrom == null || rawFrom === '') return { value: null, reason: '' };
    const from = parseMoney(rawFrom);
    if (!from.ok) return { value: null, reason: from.reason };
    if (from.value < 0) return { value: null, reason: 'cannot be negative' };
    if (budget == null || budget === '') return { value: null, reason: 'has no upper figure to sit under' };
    if (from.value > Number(budget)) return { value: null, reason: 'is above the upper figure' };
    return { value: from.value, reason: '' };
  }

  // What the budget chip states after "of": nothing at all without a budget,
  // the ceiling alone for a plain ceiling (byte for byte what the chip said
  // before ranges existed), and "FROM-TO" for a range. The glued hyphen is the
  // app's own range separator (see tempSpan); both ends are non-negative by
  // then, so it cannot be read as a sign. `fmt` is the caller's currency
  // formatter, so this owns the wording and never a currency table.
  /**
   * The currency a trip's budget is expressed in. Absent MEANS the trip's own,
   * which is what every trip that never switched currency stores, so there is
   * no migration and nothing to rewrite.
   */
  function budgetCurrencyOf(trip) {
    const base = (trip && trip.currency) || 'USD';
    const c = trip && trip.budgetCurrency;
    return (typeof c === 'string' && /^[A-Z]{3}$/.test(c)) ? c : base;
  }

  /**
   * The budget in the currency the totals are printed in.
   *
   * A budget is a number the traveller typed while the trip was in some
   * currency, so it carries that currency exactly as an item's cost does.
   * Switching the trip currency used to RELABEL it: 6,000 dollars became 6,000
   * euros, the ceiling moved by hundreds, and the verdict then compared
   * converted spend against an unconverted limit with nothing on screen saying
   * so. Converting here, through the same convertAmount every total uses, is
   * the same answer the app already gives for costs.
   *
   * A rate that cannot be found is REPORTED (`unconverted`), never assumed: the
   * chip then prints the budget in its own currency and cannot read green over
   * a number it could not compare.
   */
  function tripBudgetIn(trip, ratesObj) {
    const base = (trip && trip.currency) || 'USD';
    const from = budgetCurrencyOf(trip);
    const conv = v => {
      if (v == null || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      return from === base ? n : convertAmount(n, from, base, ratesObj);
    };
    const has = !!(trip && trip.budget != null && trip.budget !== '');
    const top = conv(trip && trip.budget);
    return {
      top, low: conv(trip && trip.budgetFrom),
      currency: from, foreign: from !== base,
      unconverted: has && top === null,
    };
  }

  function budgetFigure(from, to, fmt) {
    if (to == null || to === '') return '';
    const top = fmt(to);
    return from == null || from === '' ? top : `${fmt(from)}-${top}`;
  }

  // ---------- money: refunds ----------
  // A negative amount is money coming BACK. It must never be mistakable for a
  // charge, and "-$120.00" is exactly that mistake waiting to happen: a hyphen
  // beside a currency symbol disappears at 11px and reads as a dash between
  // fields. So nothing in this app prints a signed amount to a human. The word
  // carries the direction and the number is always the magnitude:
  //   item row  ->  "Refund $120.00"
  //   a total   ->  "Net refund $120.00"
  // The STORED number, the CSV column, exports and every sum keep the sign;
  // this is display only.
  function refundParts(amount) {
    const n = Number(amount);
    const isRefund = Number.isFinite(n) && n < 0;
    return { isRefund, magnitude: isRefund ? -n : n };
  }

  // ---------- money: when a cost is worth showing ----------
  // A cost of 0 is a real, recorded value (a free museum, a comped room) and
  // must keep round-tripping as 0 through save, edit, export and every total.
  // But rendering it as a "$0.00" badge is noise: it looks like a price and
  // says nothing. DISPLAY ONLY: no sum, conversion or budget figure consults
  // this. A negative amount (a refund or credit) is information, so it shows.
  function showsCostBadge(cost) {
    if (cost == null || cost === '') return false;
    const n = Number(cost);
    return isFinite(n) && n !== 0;
  }

  // A meal or a drink is an `activity` carrying one of the literal title
  // prefixes the assistant contract mandates. The prefixes are NOT restated
  // here: they are read back out of ASSIST_KINDS, the exact string the prompt
  // sends, so the renderer cannot drift from the instruction. (ASSIST_KINDS is
  // declared further down, hence the lazy read; it is a const in the same IIFE.)
  // THE list, and the prompt is BUILT from it (see ASSIST_KINDS), which is the
  // same no-drift guarantee the old regex-over-the-prompt gave with none of its
  // fragility: ASSIST_KINDS now also NAMES the prefixes a model must not invent
  // ("Shopping: ", "Museum: "), and a regex scanning for quoted capitalised
  // words could not tell the mandate from the prohibition. The tests still
  // assert that every prefix here appears verbatim in the prompt.
  const ASSIST_MEAL_PREFIXES = ['Breakfast: ', 'Lunch: ', 'Dinner: ', 'Drinks: '];
  function mealTitlePrefixes() { return ASSIST_MEAL_PREFIXES.slice(); }
  // Matching rule: leading whitespace is ignored, case is ignored, and the
  // space after the colon is optional ("Dinner:Narisawa" counts). The colon is
  // required, so "Dinnerware shopping" is not a meal.
  function isFoodOrDrink(title) {
    const t = String(title == null ? '' : title).trimStart().toLowerCase();
    return mealTitlePrefixes().some(p => t.startsWith(p.trim().toLowerCase()));
  }

  // Which meal a TITLE announces, read off the SAME prefix list isFoodOrDrink
  // matches on. This is the LEGACY/CONTRACT reading: the assistant still
  // writes "Dinner: Narisawa" on the wire (its contract is unchanged), and
  // items saved before `meal` existed carry the prefix in storage. Returns ''
  // for anything else. Items themselves are read through itemMealKind below,
  // which prefers the structured field.
  function mealKind(title) {
    const t = String(title == null ? '' : title).trimStart().toLowerCase();
    const hit = mealTitlePrefixes().find(p => t.startsWith(p.trim().toLowerCase()));
    return hit ? hit.replace(/[:\s]+$/, '').toLowerCase() : '';
  }

  // ---------- food & drink: the structured category ----------
  // `item.meal` is the storage vocabulary behind the form's "Food & Drink"
  // type. STORAGE STAYS type:'activity' ON PURPOSE: every deployed version of
  // repairDb coerces an unknown TYPE to 'note' (and sync is whole-db LWW), so
  // a seventh storage type would be silently destroyed by any stale client -
  // while an unknown FIELD rides through old repairTrips, old saves and old
  // sync untouched. "Food & Drink" is therefore a FORM/DISPLAY type: the
  // picker offers it, the row look, filters and cost breakdown honour it, and
  // the db underneath says activity + meal.
  //
  // The first four are what the assistant contract can produce; the rest
  // exist only through the form. Keys are checked through isMealKind (own
  // property, never `in`): the vocabulary is data, and "__proto__" out of a
  // hand-edited import must read as not-a-meal.
  const MEAL_META = {
    breakfast: { label: 'Breakfast' },
    brunch: { label: 'Brunch' },
    lunch: { label: 'Lunch' },
    dinner: { label: 'Dinner' },
    drinks: { label: 'Drinks' },
    cafe: { label: 'Cafe' },
    snack: { label: 'Snack' },
    other: { label: 'Food & drink' },
  };
  const isMealKind = k => typeof k === 'string' && Object.prototype.hasOwnProperty.call(MEAL_META, k);
  const mealLabel = k => (isMealKind(k) ? MEAL_META[k].label : '');

  // The deterministic legacy split: a title carrying one of the FOUR contract
  // prefixes becomes { meal, title } with the prefix removed; anything else is
  // null and MUST be left exactly as typed ("Sunset dinner cruise",
  // "Dinnerware shopping" - no colon, not a meal). A title that is nothing
  // but the prefix keeps the kind word as its name rather than going blank,
  // because a blank title fails validation and destroys information.
  function splitMealTitle(title) {
    const kind = mealKind(title);
    if (!kind) return null;
    const rest = stripTitlePrefixes(title);
    return { meal: kind, title: rest || (kind[0].toUpperCase() + kind.slice(1)) };
  }

  // The one question every surface asks: is this ITEM food or drink, and which
  // kind? The structured field wins; the title prefix stays as the fallback so
  // data that has not passed through a repair (an old share link rendered
  // read-only, a fixture) still draws the right icon. Activities only - the
  // field is meaningless on any other type and repair deletes it there.
  function itemMealKind(item) {
    if (!item || item.type !== 'activity') return '';
    if (isMealKind(item.meal)) return item.meal;
    return mealKind(item.title);
  }

  // The repair-path normalizer, shared by repairTrips, the import sanitizer
  // and the sample expander so the three cannot drift. Two jobs, both
  // deterministic: drop a `meal` that is junk or sits on a non-activity, and
  // migrate a legacy prefixed title ("Dinner: Saba") into the structured shape
  // (meal:'dinner', title:'Saba'). The prefix list is exactly the assistant
  // contract's, so no free-form title that merely mentions a meal is touched,
  // and an item that already carries a valid `meal` keeps its title verbatim.
  function normalizeMealItem(it) {
    if (!it || typeof it !== 'object') return it;
    if (it.meal != null && (!isMealKind(it.meal) || it.type !== 'activity')) delete it.meal;
    if (it.type !== 'activity' || isMealKind(it.meal)) return it;
    const hit = splitMealTitle(it.title);
    if (hit) { it.meal = hit.meal; it.title = hit.title; }
    return it;
  }

  // Free text long enough to be worth clamping to a few lines behind a
  // "Show more" toggle. The threshold lives here so the renderer and the tests
  // agree on which rows get a toggle at all.
  const LONG_DETAILS_CHARS = 180;
  // Lines count too: a note of eight short lines is as tall as a long paragraph.
  const LONG_DETAILS_LINES = 4;
  function isLongDetails(text) {
    const t = String(text == null ? '' : text);
    return t.length > LONG_DETAILS_CHARS || t.split('\n').length > LONG_DETAILS_LINES;
  }

  // ---------- money: a guess and a price are different fields ----------
  // `cost` is a number the traveller typed. `estCost` is a number the assistant
  // guessed. The rule is source-based, not type-based: a hotel you typed counts
  // and a museum ticket you typed counts, while an assistant-suggested dinner
  // price never counts, whatever the item type. So estCost is shown (with a
  // tilde) but never summed, and nothing ever writes a guess into `cost` except
  // the traveller adopting it from the edit modal.
  function hasRealCost(item) {
    return !!item && item.cost != null && item.cost !== '' && !isNaN(item.cost);
  }
  function hasEstimate(item) {
    return !!item && item.estCost != null && item.estCost !== '' && !isNaN(item.estCost);
  }

  // A tilde means "estimate", and since the estimate now lives in its own field
  // that is a fact about the data rather than a guess from the title. A typed
  // cost always wins: an estimate only ever surfaces where the traveller has
  // not put a number of their own. DISPLAY ONLY.
  function isEstimatedCost(item) {
    return hasEstimate(item) && !hasRealCost(item);
  }

  // The one number a row shows, plus which field it came from. A typed 0 is a
  // real decision (a free museum), so it hides the badge instead of falling
  // through to a guess. Returns null when there is nothing worth showing.
  function displayCostOf(item) {
    if (hasRealCost(item)) {
      return showsCostBadge(item.cost)
        ? { amount: Number(item.cost), currency: item.costCurrency || '', est: false } : null;
    }
    if (hasEstimate(item) && showsCostBadge(item.estCost)) {
      return { amount: Number(item.estCost), currency: item.estCostCurrency || '', est: true };
    }
    return null;
  }

  // The tilde and the dropped cents are the same rule. An estimate is a guess,
  // so it reads as `~$45`, not `~$45.00`; a price the traveller actually paid
  // keeps every cent because the trip totals are built from it. `digits` is fed
  // straight to Intl, which rounds half-up rather than truncating, so $44.60
  // shows as ~$45. DISPLAY ONLY: the stored number, the totals, the CSV cost
  // column, the ICS export and the share link are untouched.
  function costDisplayParts(item) {
    const est = isEstimatedCost(item);
    return { est, tilde: est ? '~' : '', digits: est ? 0 : 2 };
  }

  // ---------- assistant: the Maps link on a proposal card ----------
  // A search URL is a guess: Google resolves "Roppongi sushi restaurants" to
  // whatever it likes, which is how "Verify on Google Maps" ended up opening the
  // wrong place. When the ratings lookup already resolved this query to a real
  // place we link straight at that place instead, and when the server told us
  // the query names no venue at all we stop calling the link "Verify".
  const mapsSearchUrl = q => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(normalizePlaceQuery(q));

  // `entry` is the places cache entry for this query, or undefined while the
  // lookup is pending / unavailable / switched off. Returns null when there is
  // no query to link at all.
  function assistMapsLink(mapsQuery, entry) {
    const q = normalizePlaceQuery(mapsQuery);
    if (!q) return null;
    const search = mapsSearchUrl(q);
    // A RESOLVED place is linked at the entity itself, and the link stops
    // saying "Verify". "Verify on Google Maps" is an instruction to go and
    // check because the app could not - printing it next to a rating and an
    // opening-hours line the app DID verify was the interface contradicting
    // itself, and it is exactly the state the traveller reported on
    // 2026-08-27. So the label now follows the evidence: verified places are
    // opened, unverified ones are verified.
    //
    // The href prefers the place ID, which is ours to keep and can only ever
    // point at the entity that was actually resolved; Google's own mapsUri is
    // the fallback for a session entry that has one but no ID.
    const resolved = placeEntryUrl(entry);
    const href = (entry && entry.placeId) ? resolved : (entry && entry.status === 'ok' ? resolved : '');
    if (href && entry && entry.verified) return { href, label: '📍 Open on Google Maps', resolved: true };
    if (href) return { href, label: '📍 Verify on Google Maps', resolved: true };
    if (entry && entry.status === 'no_match' && entry.reason === 'generic_query') {
      return { href: search, label: '📍 Search Google Maps', resolved: false };
    }
    return { href: search, label: '📍 Verify on Google Maps', resolved: false };
  }

  // ---------- what the rating slot says, and why ----------
  // THREE DIFFERENT ANSWERS WEARING ONE SENTENCE (owner report, 2026-09-05).
  //
  // "No rating match" was printed for all of these at once:
  //   A. nothing on Google matched this name          - genuinely unresolved
  //   B. a match was found but in the wrong city      - resolved, then refused
  //   C. the right place was found and Google has no  - resolved, and correct
  //      star for it
  // and, worst of all, for
  //   D. the right place was found, Google HAS a star, and the app threw the
  //      whole resolution away because it could not confirm the locality.
  //
  // D is fixed at its source (the area anchor no longer lies), but the wording
  // was wrong on its own terms: a traveller looking at "No rating match" beside
  // a Google Maps link that opens the correct restaurant is being told the app
  // failed at something it did not fail at. IDENTITY and METADATA are separate
  // claims and the copy now says which one is missing.
  //
  // Returns { text, why, resolved }. `resolved` is what the caller uses to
  // decide whether the row still deserves a link straight at the entity.
  function placeStateLabel(entry) {
    const e = entry && typeof entry === 'object' ? entry : null;
    if (!e || e.status !== 'no_match') return null;
    const reason = typeof e.reason === 'string' ? e.reason : '';
    // A place ID is proof of identity: the lookup found ONE Maps entity and the
    // name gate agreed it is the business the recommendation named. Whether the
    // branch could be confirmed is a different question, and a missing star is
    // a third one - neither of them makes this "no match".
    if (e.placeId) {
      return {
        text: 'No rating yet',
        why: 'This place is on Google Maps but has no star rating yet. Open it from the link beside this to see it.',
        resolved: true,
      };
    }
    if (reason === 'wrong_area') {
      return {
        text: 'Different city',
        why: 'The closest match on Google Maps is in a different city from this plan, so its rating and hours are not shown. The link beside it searches for the right one.',
        resolved: false,
      };
    }
    if (reason === 'type_mismatch') {
      return {
        text: 'Different kind of place',
        why: 'The closest match on Google Maps is a different kind of business from the one this suggests - usually a tour or booking desk named after the place itself - so its rating is not shown. The link beside it searches for the real one.',
        resolved: false,
      };
    }
    if (reason === 'unattributable') {
      return {
        text: 'Rating unavailable',
        why: 'Google returned a rating for this place without the link this app must show beside it, so the rating is not displayed. The link beside it searches for the place.',
        resolved: false,
      };
    }
    // Google DID return a place here; the app's name check refused it. Saying
    // "Not found" beside a Maps link that opens a result is the 2026-12-05
    // owner report's second half.
    if (reason === 'low_confidence') {
      return {
        text: 'No close match on Google',
        why: 'Google\'s closest result has a different name, so the app could not be sure it is this place and shows no rating. The Google Maps link beside it searches for it.',
        resolved: false,
      };
    }
    // No lookup was made at all: the query names a kind of place.
    if (reason === 'generic_query') {
      return {
        text: 'Too general to look up',
        why: 'This names a kind of place rather than one business, so it was not looked up on Google. The Google Maps link beside it searches for it.',
        resolved: false,
      };
    }
    return {
      text: 'Not found on Google',
      why: 'Google Maps search returned no place for this name. The Google Maps link beside it still searches for it.',
      resolved: false,
    };
  }

  // ---------- did this lookup SETTLE on "no, we cannot identify it"? --------
  // `placeStateLabel` already classifies every answer the resolver can give and
  // carries `resolved`, which is the one bit that matters here: a place with an
  // ID resolved (an unrated place is still a found place), and everything else
  // is the lookup saying it could not name this business.
  //
  // The distinction that matters for the UI is between "not resolved" and "not
  // asked yet". Only a LANDED answer may be reported to the traveller; silence
  // while a batch is in flight has to read as silence, or every stay flashes a
  // warning on load and the warning stops meaning anything.
  function placeUnresolved(entry) {
    const state = placeStateLabel(entry);
    return !!(state && state.resolved === false);
  }

  // "1 not located" is a true sentence that tells you nothing (owner report,
  // 2026-09-06: their hotel was unidentifiable for a whole session and the only
  // sign was that count, in small text, in a day footer). A count cannot be
  // acted on; a NAME can. The names come from the same chain the chips are
  // drawn from, so this can never disagree with what the day actually did.
  function unlocatedSummary(names) {
    const list = [...new Set((Array.isArray(names) ? names : []).map(n => String(n || '').trim()).filter(Boolean))];
    if (!list.length) return '';
    if (list.length === 1) return `${list[0]} not located`;
    if (list.length === 2) return `${list[0]} and ${list[1]} not located`;
    return `${list[0]} and ${list.length - 1} more not located`;
  }

  // ---------- itinerary: which query an item opens on Google Maps ----------
  // Every place a traveller can actually walk into deserves the same Maps
  // section: a hotel, a ryokan, a hostel or an apartment is a place the same way
  // a museum or a restaurant is, and a rating that only ever showed up on the
  // ones the assistant happened to tag read as a bug.
  //
  // `mapsQuery` is still the truth when it exists (the assistant writes it, an
  // edit carries it across). This fills the gap for everything else - anything
  // typed by hand, and any assistant item that omitted it - by asking for the
  // item's OWN words: its title plus its location, which is exactly what a
  // traveller would type into Maps themselves.
  //
  // Only `stay` and `activity` derive one. A flight, a between-cities leg, a
  // taxi hop and a note are not places you visit, and "Return to hotel Lisbon"
  // is the documented way to send someone to the wrong pin (see
  // ASSIST_MAPSQUERY). The server's own generic-query filter is the second net:
  // a derived query that names no venue is rejected there before it costs
  // anything, and the row keeps its plain "Google Maps" search button.
  const PLACE_TYPES = { stay: 1, activity: 1 };

  // A place is somewhere you go and might choose between; a LEG is how you get
  // there. The distinction is not cosmetic, and getting it wrong is what put a
  // "Return to hotel" card on screen carrying the hotel's own 4.8 (958) star
  // rating: a rating answers "is this worth going to", which is a question
  // about a venue you are picking, and nobody picks the ride home to a hotel
  // they have already booked. Same reason a leg wants DIRECTIONS rather than a
  // place listing - the useful action there is "how do I do this", not "what is
  // this place like". Note this asks about the item's TYPE, never about whether
  // it happens to carry a mapsQuery: a return leg carries the real hotel name
  // on purpose (see ASSIST_MAPSQUERY), which is exactly why the type has to be
  // what decides.
  const isPlaceType = item => !!(item && PLACE_TYPES[item.type]);
  const TRAVEL_TYPES = { flight: 1, transport: 1, local: 1 };
  const isTravelLeg = item => !!(item && TRAVEL_TYPES[item.type]);

  // IS THIS ITEM A STOP ON A ROUTE (owner report, 2026-12-08: a day footer
  // said "Gym: Railay Tidewater Resort & Spa not located" about a NOTE listing gyms).
  // The one rule every route surface asks: the Days-view chain (chips, the
  // day's total, its "not located" list, the Google Maps day route and the Day
  // route map), the trip Map view and its GPX export, the assistant's "where
  // is the traveller at this hour" and the agenda import's distance check.
  //
  // A stop is somewhere the traveller goes: a stay, an activity, or a leg,
  // which counts where it LANDS. A note is reference material, whatever its
  // Location field says, and a cancelled plan is not happening. Listed
  // positively, so a type added later is not a stop until someone decides it
  // is. A note's Location still labels its row and the day; it just never
  // places it on a route.
  // An off-plan activity (planStateOf, below) is not a stop until it is
  // activated or chosen: an optional bar or the boat trip not picked is not
  // somewhere the traveller is going.
  const ROUTE_STOP_TYPES = { stay: 1, activity: 1, flight: 1, transport: 1, local: 1 };
  // a row the traveller marked "not a place" (Places dialog: a free afternoon,
  // "Pack") is in the day but never a stop on its route
  const isRouteStop = item => !!(item && ROUTE_STOP_TYPES[item.type] && item.status !== 'cancelled' && isPlanOn(item) && !isNotAPlace(item));

  // ---------- planning state (2026-12-09) ----------
  // Whether a thing is going to HAPPEN is not whether it is BOOKED. `status`
  // answers the second; `plan` the first: absent means planned (every item
  // saved before the field existed), or one of PLAN_STATES. An optional or
  // conditional item is off the plan until `planActive: true`; an alternative
  // is off until chosen (`planActive: true`), and only one alternative per
  // group is ever chosen (normalizePlanFields). A group is `planGroup`, or,
  // left blank, the alternatives of the same day. Read on activities only (the
  // form offers it there alone); a stay, a leg or a note is always planned.
  const PLAN_STATES = ['optional', 'conditional', 'alternative'];
  const PLAN_LABELS = { optional: 'Optional', conditional: 'Conditional', alternative: 'Alternative' };
  const PLAN_GROUP_MAX = 40;
  function planStateOf(it) {
    return (it && it.type === 'activity' && PLAN_STATES.includes(it.plan)) ? it.plan : '';
  }
  function isPlanOn(it) {
    return !planStateOf(it) || it.planActive === true;
  }
  function planGroupKey(it) {
    const g = typeof it.planGroup === 'string' ? it.planGroup.trim().toLowerCase() : '';
    return g ? 'g:' + g : 'd:' + (it.startDate || '');
  }
  // Money already handed over is spent whatever the plan says: a booked
  // optional item counts in every total, an unbooked off-plan one in none.
  function countsTowardPlan(it) {
    return !!it && it.status !== 'cancelled' && (isPlanOn(it) || it.status === 'booked');
  }
  // "On the plan" / "Not on the plan" in words, for an exported line or a
  // tag; '' for a planned item.
  function planLabel(it) {
    const s = planStateOf(it);
    if (!s) return '';
    if (s === 'alternative') return isPlanOn(it) ? 'Alternative, chosen' : 'Alternative, not chosen';
    return `${PLAN_LABELS[s]}, ${isPlanOn(it) ? 'on the plan' : 'not on the plan'}`;
  }
  // The persistence boundary for the three fields (repair, import): junk goes,
  // and an alternative group keeps ONE chosen item, `keepId` if it names one,
  // else the first in list order. Returns how many items changed.
  function normalizePlanFields(items, keepId) {
    const list = Array.isArray(items) ? items.filter(it => it && typeof it === 'object') : [];
    let changed = 0;
    for (const it of list) {
      let touched = false;
      if (it.plan !== undefined && !PLAN_STATES.includes(it.plan)) { delete it.plan; touched = true; }
      if (it.planGroup !== undefined) {
        if (typeof it.planGroup !== 'string' || !it.planGroup.trim()) { delete it.planGroup; touched = true; }
        else if (it.planGroup.length > PLAN_GROUP_MAX) { it.planGroup = it.planGroup.slice(0, PLAN_GROUP_MAX); touched = true; }
      }
      if (it.planActive !== undefined && it.planActive !== true) { delete it.planActive; touched = true; }
      if (touched) changed++;
    }
    const chosen = new Map();
    const keep = keepId != null ? list.find(it => it.id === keepId) : null;
    if (keep && planStateOf(keep) === 'alternative' && keep.planActive === true) chosen.set(planGroupKey(keep), keep);
    for (const it of list) {
      if (planStateOf(it) !== 'alternative' || it.planActive !== true) continue;
      const key = planGroupKey(it);
      if (!chosen.has(key)) chosen.set(key, it);
      else if (chosen.get(key) !== it) { delete it.planActive; changed++; }
    }
    return changed;
  }

  // THE ONE CANONICAL LOCATION OF A "RETURN TO HOTEL" (owner report with the
  // Day Route map, 2026-09-05).
  //
  // A travel leg that ends at a stay is not an independent place, and it must
  // never be located as one: no separate geocode, no second Places lookup, no
  // city centroid, no coordinate from the model. It IS that stay, and it has
  // to resolve to the stay's own key, place ID and coordinates so the two rows
  // cannot disagree.
  //
  // They did disagree. The Day Route map drew stop 1 (the hotel) on its
  // doorstep and stop 3 ("Return to hotel", the same hotel) 14 km north, on the
  // centroid of the province, because only the stay row was offered the
  // hotel-picker rung. Every surface that measured the day - the card chip, the
  // day footer total and the route line - inherited that point.
  //
  // Matched on the leg's own maps query against the stay's title or its maps
  // query, which is the trip saying "that destination is my hotel". Returns
  // null for anything else, and the caller then treats the item as itself.
  //
  // THE DATE IS PART OF THE QUESTION (2026-09-05). This matched by NAME across
  // the whole trip and took the first hit in storage order, which is not the
  // same thing as "the hotel that hosts this day" and is wrong in two reachable
  // ways: a leg copied to another date (the app has a "copy to another date"
  // control) keeps the old hotel's name and pins the day in the old city, and a
  // chain booked twice under one title resolves to whichever row was saved
  // first. So the day's own host stay is consulted FIRST and the name match is
  // the fallback for a leg whose date nothing covers.
  const normalizeQueryText = s => String(s == null ? '' : s).trim().toLowerCase();
  // A HOTEL NAMED IN A LEG'S TITLE (owner report, 2026-12-09: a 09:00 "Old Inn
  // to Grand Bay Hotel" leg is where the bags are dropped, yet the 10:00
  // aquarium was measured from the Old Inn, because the leg had no
  // maps query and so ended nowhere). A ground leg written "A to B" names its
  // two ends, and when one end names a stay of this trip that is booked around
  // the leg's own date, that end IS the stay. `which` is 'to' (the arrival
  // half) or 'from' (the departure half). Matched on words, not spelling: every
  // word of the half must be a word of the stay's title ("Old Inn" in "Old
  // Inn Hotel", "Coral Reef Kata" in "Coral Reef Hotel - Kata Beach"), one of
  // them at least four letters long, and it must include the stay's first
  // distinctive word (its brand: "Coral", "Grand"), because a city is not a
  // hotel: "Tokyo to Kyoto" names a city that "Garden Hotel Kyoto" merely
  // contains, and "Islands to Kata" a beach the Kata hotel is named after. Exactly ONE candidate stay may match, or the leg
  // names nothing. Flights land at airports, never at a hotel, so they are not
  // read here.
  const titleWords = s => stripPlaceCode(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const GENERIC_STAY_WORDS = new Set(['the', 'a', 'an', 'le', 'la', 'les', 'el', 'il', 'hotel', 'hostel', 'resort', 'inn', 'guesthouse', 'guest', 'house']);
  function legTitleStay(item, items, which) {
    if (!item || isStay(item) || !isTravelLeg(item) || item.type === 'flight' || !isIsoDate(item.startDate)) return null;
    const title = String(item.title || '').trim();
    const half = which === 'from' ? parseTravelOrigin(title) : ((parseTravelArrival(title) || {}).city || '');
    const want = titleWords(half);
    if (!want.length || !want.some(w => w.length >= 4)) return null;
    // a half that is some item's Location is a PLACE ("Kyoto to Kansai
    // Airport" leaves the city, not the "Kyoto Inn")
    const placeName = want.join(' ');
    if ((Array.isArray(items) ? items : []).some(x => x && titleWords(x.location || '').join(' ') === placeName)) return null;
    const d = item.startDate;
    const hits = (Array.isArray(items) ? items : []).filter(s => isStay(s) && s.status !== 'cancelled'
      && isIsoDate(s.startDate) && isIsoDate(s.endDate) && s.startDate <= d && d <= s.endDate
      && (() => {
        const words = titleWords(displayTitle(s));
        const key = words.find(w => !GENERIC_STAY_WORDS.has(w));
        const have = new Set(words);
        return !!key && want.includes(key) && want.every(w => have.has(w));
      })());
    return hits.length === 1 ? hits[0] : null;
  }

  // The airport a ground leg lands at, read from its arrival half: "(HKT)" or a
  // terminal-qualified "(KIX T1)". The bundled airports table places it; '' when
  // the half carries no code. Flights have flightEnds.
  function legArrivalIata(item) {
    if (!item || !isTravelLeg(item) || item.type === 'flight') return '';
    const m = /^.+\s+to\s+(.+)$/i.exec(String(item.title || '').trim());
    const code = m && /\(([A-Za-z]{3})(?:\s+T\d+)?\)/.exec(m[1]);
    return code ? code[1].toUpperCase() : '';
  }

  // EXPLICIT ENDPOINTS (2026-12-09). A `local` or `transport` leg may name the
  // stay it leaves from (`fromStay`) and the stay it arrives at (`toStay`) by
  // id, chosen in the item form. An id survives a renamed hotel, an
  // abbreviation in the title and two hotels with similar names, none of which
  // the title match can tell apart, so it wins over the title and the Maps
  // query. An id naming no live stay (deleted, cancelled) is ignored and the
  // leg falls back to the title, which is how every older record still reads.
  const LEG_STAY_TYPES = { local: 1, transport: 1 };
  const legStayRef = v => (typeof v === 'string' && v.trim() && v.length <= 100 ? v : '');
  function explicitLegStay(item, items, field) {
    if (!item || !LEG_STAY_TYPES[item.type]) return null;
    const id = legStayRef(item[field]);
    if (!id) return null;
    return (Array.isArray(items) ? items : []).find(s => s && isStay(s) && s.id === id && s.status !== 'cancelled') || null;
  }
  function legOriginStay(item, items) {
    return explicitLegStay(item, items, 'fromStay') || legTitleStay(item, items, 'from');
  }
  // Ids are local to one trip, so a copy that gives its items new ids carries
  // the endpoints through `idMap` (old id to new id). `keepUnknown` keeps an id
  // the map does not hold (an import into a trip that may already have it);
  // otherwise it is dropped.
  function remapLegStayRefs(items, idMap, keepUnknown) {
    for (const it of Array.isArray(items) ? items : []) {
      for (const f of ['fromStay', 'toStay']) {
        if (!it || it[f] === undefined) continue;
        const next = idMap.has(it[f]) ? idMap.get(it[f]) : (keepUnknown ? it[f] : '');
        if (next) it[f] = next; else delete it[f];
      }
    }
    return items;
  }

  function legDestinationStay(item, items) {
    const list = Array.isArray(items) ? items : [];
    if (!item || isStay(item) || !isTravelLeg(item)) return null;
    const chosen = explicitLegStay(item, list, 'toStay');
    if (chosen) return chosen;
    const q = normalizeQueryText(itemMapsQuery(item));
    if (!q) return legTitleStay(item, list, 'to');
    const named = s => q === normalizeQueryText(displayTitle(s)) || q === normalizeQueryText(itemMapsQuery(s));
    // 1. the stay that actually hosts this leg's date. A "Return to hotel" on a
    //    day hosted by Hotel B returns to Hotel B, whatever name the model
    //    happened to write on it, PROVIDED the name still points at a stay at
    //    all - a leg that names a specific different hotel is a claim about
    //    that hotel and is answered below.
    if (isIsoDate(item.startDate)) {
      const host = dayHostStay(list, item.startDate);
      if (host && named(host)) return host;
    }
    // 2. otherwise the named stay, preferring one whose own dates cover the
    //    leg, so two bookings of one chain cannot resolve by insertion order.
    const matches = list.filter(s => isStay(s) && s.status !== 'cancelled' && named(s));
    if (!matches.length) return null;
    if (isIsoDate(item.startDate)) {
      const covering = matches.find(s => isIsoDate(s.startDate) && isIsoDate(s.endDate)
        && s.startDate <= item.startDate && item.startDate <= s.endDate);
      if (covering) return covering;
    }
    return matches[0];
  }

  // EVERY LEG THAT RETURNS TO THIS STAY, so a rename can carry them.
  //
  // legDestinationStay matches a leg to a stay BY NAME - the leg stores the
  // hotel's name as text, and that text is the only link between them. So
  // renaming a stay orphans every leg that returned to it: the name no longer
  // matches any stay in the trip, `named(host)` fails, and the leg falls back
  // to resolving a hotel that no longer exists (owner report, 2026-09-07,
  // found in their own synced trip - they corrected an unidentifiable hotel
  // name and their "Return to hotel" kept the old one, silently losing its
  // distance chip and its place).
  //
  // Loosening the MATCHER instead would be wrong: a leg naming a place that is
  // not a stay in this trip is a claim about that place, and the day's bed is
  // not a safe answer for it. The link is text, so the fix is to keep the text
  // in step at the moment it moves.
  //
  // Bounded by DATE. Two bookings of one chain share a name, and only the legs
  // on nights this booking actually covers belong to it.
  function legsBoundToStay(items, stay) {
    const list = Array.isArray(items) ? items : [];
    if (!stay || !isStay(stay)) return [];
    const names = new Set([
      normalizeQueryText(displayTitle(stay)),
      normalizeQueryText(itemMapsQuery(stay)),
    ].filter(Boolean));
    if (!names.size) return [];
    const covers = d => isIsoDate(d) && isIsoDate(stay.startDate) && isIsoDate(stay.endDate)
      && stay.startDate <= d && d <= stay.endDate;
    return list.filter(leg => leg && leg.id !== stay.id && !isStay(leg) && isTravelLeg(leg)
      && covers(leg.startDate)
      && names.has(normalizeQueryText(itemMapsQuery(leg))));
  }

  // The item whose PLACE a row is really about: itself, except for a travel leg
  // that ends at a stay, which is about that stay.
  const distanceTargetFor = (item, items) => legDestinationStay(item, items) || item;

  // Google Maps directions, the same URL shape travelLinks already builds for
  // the route dialog's transit and driving buttons. `origin` is optional:
  // Maps accepts a destination-only link and asks for the starting point,
  // which beats guessing one.
  const DIRECTION_MODES = { walking: 1, transit: 1, driving: 1 };
  // `ids` is the CANONICAL form of the same two endpoints, { origin, destination }
  // place IDs, and Google's own documented way to remove the ambiguity a text
  // query leaves: `origin`/`destination` stay in the URL as the human-readable
  // fallback and the *_place_id params decide which entity is actually meant.
  // Optional throughout - a row nobody resolved links exactly as it did before.
  function directionsUrl(origin, destination, travelmode, ids) {
    const dest = normalizePlaceQuery(destination);
    if (!dest) return '';
    const from = normalizePlaceQuery(origin);
    // '' is a deliberate "no mode": Google then shows the relevant ones (a
    // train leg is not a drive); anything else unknown stays transit
    const mode = travelmode === '' ? '' : (DIRECTION_MODES[travelmode] ? travelmode : 'transit');
    const id = k => {
      const v = ids && typeof ids[k] === 'string' ? ids[k].trim() : '';
      return v ? `&${k}_place_id=${encodeURIComponent(v)}` : '';
    };
    return 'https://www.google.com/maps/dir/?api=1'
      + (from ? `&origin=${encodeURIComponent(from)}${id('origin')}` : '')
      + `&destination=${encodeURIComponent(dest)}${id('destination')}${mode ? `&travelmode=${mode}` : ''}`;
  }

  // Which travelmode a leg's directions link should open in. A local hop is
  // walked when it is short enough to walk and ridden otherwise (the same
  // WALKABLE_KM judgement the chip makes, so the card cannot suggest a walk and
  // link a taxi). A flight or transport leg has no recorded mode (a train, a
  // ferry, a car), so it opens with none and Google offers the ones that fit;
  // it used to open in driving, so a train row linked a car route (real-trip
  // audit 2026-12-09). `km` may be null when nothing located the leg yet, and
  // transit is then the safe default for a city hop.
  function legTravelMode(type, km) {
    if (type !== 'local') return '';
    if (km == null) return 'transit';
    return km <= WALKABLE_KM ? 'walking' : 'transit';
  }

  // ---------- is the day the assistant wrote actually possible? ----------
  // THE GAP THIS CLOSES. The assistant schedules a day to the minute, and
  // nothing ever checked that the minutes work: 12:30 lunch and 12:45 at a
  // museum 6 km away rendered happily, with the card itself printing
  // "~18 min by taxi" beside two times 15 minutes apart. The traveller was
  // shown the contradiction and left to spot it.
  //
  // WHAT IS DELIBERATELY NOT CHECKED: how long anything takes once you are
  // there. This app never asks for durations and must not start guessing them
  // (the same reason sameTimeCollisions is exact-match only). So the test is
  // the one that needs no guess and cannot be argued with: if the TRAVEL ALONE
  // does not fit in the gap, the schedule is impossible whatever the traveller
  // does when they arrive. Anything tighter would be an opinion about lunch.
  //
  // `stops` are { time, label, lat, lon } in whatever order; only pairs where
  // both ends have a clock time AND a real coordinate can be judged, and
  // everything else is silently passed over - an unlocated stop is not
  // evidence of anything.
  // The quickest way the app believes two points can be joined. hopTravel
  // answers only for a hop short enough to be LOCAL and returns null past that,
  // which silently exempted exactly the biggest impossibilities - "09:00
  // breakfast on Phi Phi, 09:10 on Phuket" produced no warning at all because
  // 81 km is not a local hop. modeOptions is the same estimator one layer down
  // and has an answer at every distance, so the fastest of its rows is the
  // floor: if even that does not fit, nothing does.
  function fastestHop(km) {
    const local = hopTravel(km);
    if (local) return local;
    const rows = modeOptions(km, false, false).filter(r => r && r.durMin != null);
    if (!rows.length) return null;
    const best = rows.reduce((a, r) => (r.durMin < a.durMin ? r : a));
    return { key: best.key, min: best.durMin };
  }

  function impossibleHops(stops) {
    const rows = (Array.isArray(stops) ? stops : [])
      .filter(s => s && isClockTime(s.time) && validCoord(s.lat, s.lon))
      .map(s => ({ ...s, at: hhmmToMin(s.time) }))
      .sort((a, b) => a.at - b.at);
    const out = [];
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      const have = b.at - a.at;
      if (have < 0) continue;
      // a pair the app cannot honestly measure makes no claim either way
      if (!warnablePair(a, b)) continue;
      const hop = fastestHop(distKm(a, b));
      if (!hop) continue;
      // Compared at the precision the sentence is WRITTEN in. Using the raw
      // fractional estimate flagged "15 min away, scheduled 15 min after",
      // which reads as a bug in the warning rather than in the day.
      const need = Math.round(hop.min);
      if (need <= have) continue;
      out.push({
        from: a.label || '', to: b.label || '',
        needMin: need, haveMin: have, mode: hop.key,
        text: `${b.label || 'the next stop'} is about ${fmtMins(need)} away`
          + ` but is scheduled ${fmtMins(have)} after ${a.label || 'the stop before it'}.`,
      });
    }
    return out;
  }

  // ---------- titles: the app's categories, and the ones a model invents ----------
  // THE FAILURE (2026-08-27). Asked for chocolate shops, the assistant returned
  // items titled "Shopping: Royce' Chocolate (Tokyo Station)". The contract
  // tells it to carry a meal slot as a literal title prefix ("Dinner: "), and a
  // model generalises: it decided "Shopping" was a category too, invented a
  // prefix for it, and the app - which strips only the four contract prefixes -
  // stored and rendered the invented one verbatim. "Shopping" is not one of
  // this app's categories, has no icon, no filter and no cost bucket, so the
  // prefix was decoration in front of the venue's real name, and it travelled
  // into the derived Maps query as a word no business is called.
  //
  // The rule now: a category is STRUCTURED METADATA (item.type plus item.meal),
  // never text in the title. A prefix the app can honour is converted into that
  // metadata; a prefix it cannot is dropped; anything that is not a category
  // word at all is left exactly as the model wrote it, because "teamLab:
  // Borderless" and "Tokyo: A Walking Day" are titles, not prefixed categories.

  // Prefixes that MEAN something here, mapped to the meal vocabulary in
  // MEAL_META. Wider than the four the contract asks for (mealTitlePrefixes),
  // because recognising "Snack: " costs nothing and drops a traveller's
  // chocolate stop into the food-and-drink bucket it belongs in, with the
  // snack icon the form already offers.
  const RECOGNIZED_TITLE_PREFIXES = {
    breakfast: 'breakfast', brunch: 'brunch', lunch: 'lunch', dinner: 'dinner',
    supper: 'dinner', drinks: 'drinks', drink: 'drinks', cocktails: 'drinks',
    aperitif: 'drinks', nightcap: 'drinks',
    cafe: 'cafe', coffee: 'cafe', tea: 'cafe',
    snack: 'snack', snacks: 'snack', dessert: 'snack', desserts: 'snack',
    sweets: 'snack', treat: 'snack', treats: 'snack', pastry: 'snack',
  };

  // Category words a model puts in front of a venue name that this app has no
  // category for. A CLOSED list on purpose: anything not named here is treated
  // as part of the title, so the cleaner can never eat a real name. Time-of-day
  // words are here for the same reason - "Evening: Golden Gai" is a slot label,
  // and the item already carries its own startTime.
  const DROPPED_TITLE_PREFIXES = new Set([
    'shopping', 'shop', 'store', 'retail', 'souvenir', 'souvenirs', 'gift', 'gifts',
    'entertainment', 'nightlife', 'show', 'activity', 'activities', 'attraction',
    'attractions', 'sightseeing', 'sight', 'sights', 'landmark', 'landmarks',
    'culture', 'cultural', 'experience', 'experiences', 'tour', 'tours', 'visit',
    'explore', 'museum', 'gallery', 'temple', 'shrine', 'park', 'garden',
    'wellness', 'spa', 'relax', 'leisure', 'optional', 'free time', 'downtime',
    'morning', 'afternoon', 'evening', 'night', 'day trip', 'excursion',
    'food', 'drinks and food', 'dining', 'eat', 'eats', 'meal',
  ]);

  // The leading "Word: " or "Two Words: " of a title, or ''. Letters and spaces
  // only, at most two words: a prefix is a label, and anything longer or
  // punctuated is prose the traveller wrote. The tail may be empty - a title
  // that is NOTHING but its label ("Dinner:") is a real thing the model emits,
  // and callers that need visible text fall back to the original.
  const TITLE_LABEL_RE = /^\s*([\p{L}][\p{L}\s]{0,23}?)\s*:\s*/u;

  /**
   * Split a model-written title into the venue's own name plus the category the
   * prefix was standing in for. Returns { title, meal }: `meal` is a MEAL_META
   * key when the prefix mapped to one and '' otherwise, and `title` is what a
   * human should read on the card.
   *
   * Deliberately conservative in three ways: only a closed list of words is
   * ever removed, only two prefixes are peeled (a model that writes
   * "Shopping: Snack: X" is being odd, not creative), and a title that is
   * NOTHING but its prefix keeps the original text rather than becoming blank.
   */
  function cleanAssistTitle(raw) {
    let t = String(raw == null ? '' : raw).trim();
    let meal = '';
    for (let pass = 0; pass < 2 && t; pass++) {
      const m = TITLE_LABEL_RE.exec(t);
      if (!m) break;
      const label = m[1].trim().toLowerCase().replace(/\s+/g, ' ');
      const rest = t.slice(m[0].length).trim();
      if (Object.prototype.hasOwnProperty.call(RECOGNIZED_TITLE_PREFIXES, label)) {
        // A recognised slot: keep the FIRST one found (a meal is a fact about
        // the item, and the outermost label is the one the model meant) and
        // stop, because everything after it belongs to the venue's name.
        if (!meal) meal = RECOGNIZED_TITLE_PREFIXES[label];
        t = rest;
        break;
      }
      if (DROPPED_TITLE_PREFIXES.has(label)) { t = rest; continue; }
      break;
    }
    return { title: t, meal };
  }

  // A meal prefix is a slot label, not part of the venue's name: "Dinner:
  // Fiskfelagid" is searched as "Fiskfelagid". "Cancelled:" goes the same way,
  // since the status is now a badge of its own. An invented category prefix
  // ("Shopping: ") goes too, and for a sharper reason: it reaches the Google
  // Maps query, where "shopping" is a word no business is named after and every
  // extra one of those makes the search worse.
  const TITLE_PREFIX_RE = /^\s*cancelled\s*:\s*/i;
  function stripTitlePrefixes(title) {
    const t = String(title == null ? '' : title).replace(TITLE_PREFIX_RE, '');
    return cleanAssistTitle(t).title.trim();
  }

  // The title as a human should read it on a card: the status prefix goes,
  // because a "Cancelled" badge now says it, and a title that is nothing BUT
  // the prefix keeps its original text rather than becoming blank.
  function displayTitle(item) {
    const raw = String(item && item.title != null ? item.title : '');
    if (!item || item.status !== 'cancelled') return raw;
    const stripped = raw.replace(TITLE_PREFIX_RE, '').trim();
    return stripped || raw;
  }

  // The query this item opens on Google Maps: its own mapsQuery when it has
  // one, otherwise the derived "<venue> <location>" for place-like types, and
  // '' for everything that is not a place.
  function itemMapsQuery(item) {
    if (!item) return '';
    const own = normalizePlaceQuery(item.mapsQuery);
    if (own) return own;
    if (!PLACE_TYPES[item.type]) return '';
    const name = stripTitlePrefixes(item.title);
    if (name.length < 2) return '';
    const where = String(item.location == null ? '' : item.location).trim();
    // A location already spelled inside the title ("Godafoss and Lake Myvatn"
    // in Akureyri) is not repeated: a doubled place name is a worse search.
    const dup = where && name.toLowerCase().includes(where.toLowerCase());
    return normalizePlaceQuery(where && !dup ? `${name} ${where}` : name);
  }

  // ---------- the one place identity every surface reads ----------
  // `itemLike` is an ITEM or a proposal's fields - the same six keys either
  // way (type, title, location, mapsQuery, meal, place), which is what makes
  // the recommendation card and the itinerary row it becomes resolve to the
  // SAME entity instead of two independently-derived query strings.
  //
  // `ctx` carries the itinerary's own geography, injected the way isResolved
  // and resolveIata already are, so this function stays pure and never reaches
  // the network:
  //   ctx.city         the day's city, used when the item names none of its own
  //   ctx.country      the trip's country, the weakest area signal
  //   ctx.resolvePoint (cityName) -> {lat, lon} | null, a CACHE-ONLY geocode
  //
  // This answers WHICH PLACE, not "does this deserve a rating". A travel leg
  // named after a real destination ("Return to hotel" carries the hotel's own
  // name on purpose) is about a place, and its directions link and its end of
  // the day's distance chain both need that place's identity. Whether a row
  // may show a STAR is a separate question the renderers ask with isPlaceType /
  // isTravelLeg, exactly as they did before. Returns null only when there is no
  // place to name at all - which itemMapsQuery already decides, by refusing to
  // DERIVE a query for anything but a stay or an activity.
  function placeLookupFor(itemLike, ctx) {
    const it = itemLike && typeof itemLike === 'object' ? itemLike : null;
    if (!it) return null;
    const query = itemMapsQuery(it);
    if (!query) return null;
    const c = ctx && typeof ctx === 'object' ? ctx : {};

    // The recommendation's OWN stated city wins over the day's: when a model
    // says "Kyoto" on a day based in Osaka, Kyoto is the claim being checked.
    const city = String(it.location == null ? '' : it.location).trim()
      || String(c.city == null ? '' : c.city).trim();
    const country = String(c.country == null ? '' : c.country).trim();
    const point = (city && typeof c.resolvePoint === 'function') ? c.resolvePoint(city) : null;
    const area = (city || country || (point && validCoord(point.lat, point.lon)))
      ? {
        city,
        country,
        lat: point && validCoord(point.lat, point.lon) ? Number(point.lat) : null,
        lon: point && validCoord(point.lat, point.lon) ? Number(point.lon) : null,
      }
      : null;
    // The area's own hierarchy ("Ao Nang" -> "Mueang Krabi District", "Krabi
    // Province"), a CACHE-ONLY read like resolvePoint. The server reads these
    // as search hints, so a query naming the province is not refused as
    // naming a second business. Not part of the key.
    if (area && city && typeof c.resolveAreaNames === 'function') {
      const names = c.resolveAreaNames(city);
      const own = foldPlace(city);
      const list = Array.isArray(names)
        ? [...new Set(names.map(v => String(v == null ? '' : v).trim()).filter(v => v && foldPlace(v) !== own))].slice(0, 8)
        : [];
      if (list.length) area.names = list;
    }
    // The meal slot rides along but is deliberately NOT part of the key: it is
    // context for the resolver's type gate ("this query is asking for somewhere
    // to eat"), not part of the place's identity. Putting it in the key would
    // make one venue two cache entries and two billed lookups.
    const meal = String(it.meal == null ? '' : it.meal).trim();
    return { query, area, meal, key: placeCacheKey(query, area) };
  }

  // ---------- THE COORDINATE THE AREA GATE IS ALLOWED TO JUDGE WITH ----------
  // THE FAILURE (owner report, 2026-09-05). A whole Ko Phi Phi day came back
  // with "No rating match" on every card, including The Mango Garden - which
  // Google rates 4.8 from 3,770 reviews and had already returned, in full, in
  // the same response the app then threw away.
  //
  // Nothing was wrong with the lookup. The app told the resolver where Ko Phi
  // Phi is, and it was wrong by 570 km: Nominatim's top hit for that name is
  // Ko Phi, an islet in Trat Province on the other side of Thailand. Every real
  // Phi Phi venue was then correctly measured against it and correctly refused
  // as `wrong_area`. A wrong anchor does not reject the wrong venues - it
  // rejects the right ones, and it rejects ALL of them, which is how one bad
  // string emptied a day of a dozen recommendations.
  //
  // The app already knew: classifyGeoMatch scores that answer `low` (kind
  // `islet`, importance 0.13). Nothing read the score. Two rules follow, and
  // they are the whole of this function:
  //
  //   A CENTROID MAY ONLY BE EVIDENCE WHEN THE APP VOUCHED FOR IT. A geocode
  //   the classifier called `low` or `ambiguous` is a guess, and a guess may
  //   never REFUSE a real place. Without one the verdict is "could not check",
  //   which resolves the place and shows its rating - strictly better than a
  //   fabricated verdict that discards it. (It is still fine as a "roughly
  //   here" pin; that is placePoint's job, not this one.)
  //
  //   THE TRAVELLER'S OWN STAY OUTRANKS ANY CENTROID. It is a building, not a
  //   polygon's middle, they chose it, and it is where their day starts. It was
  //   the third rung and unreachable, because the city rung above it won
  //   whenever the geocoder had an answer of any quality at all.
  //
  // WHY ISLANDS AND BEACHES WERE HIT AND CITIES WERE NOT: settlements geocode
  // `confident` (Tokyo 0.83, Phuket 0.54, Ao Nang 0.28); sub-localities come
  // back as `islet` / `beach` / `hamlet` kinds with importance under
  // GEO_WEAK_IMPORTANCE, which is the definition of `low`. The bug was never
  // about islands - it was about every destination the geocoder is unsure of,
  // and islands are simply where that is the norm.
  //
  // Pure and injected, the same way placeLookupFor is, so this decision is
  // testable without a browser: `io.cityPoint(name)` reads the geocode cache
  // (returning `conf`), `io.venuePoint(key)` reads the venue-coordinate cache.
  const TRUSTED_GEO_CONF = 'confident';
  const vouchedFor = p => (p && p.conf === TRUSTED_GEO_CONF ? p : null);

  function areaAnchorFor(name, dayCity, items, date, io) {
    const cityPoint = (io && typeof io.cityPoint === 'function') ? io.cityPoint : () => null;
    const venuePoint = (io && typeof io.venuePoint === 'function') ? io.venuePoint : () => null;
    const n = String(name || '').trim().toLowerCase();
    const isDayCity = !!n && n === String(dayCity || '').trim().toLowerCase();
    // The stay rung is offered ONLY when the item named no city of its own: an
    // item that says "Nikko" on a Tokyo-based day is making a claim about
    // Nikko, and answering it with Tokyo's hotel would check the wrong place.
    const host = (isDayCity && isIsoDate(date) && Array.isArray(items)) ? dayHostStay(items, date) : null;
    if (host) {
      // Either service that can produce a doorstep: the hotel picker seeds the
      // geocode cache under the hotel's own name and marks it confident
      // (a human chose that row), and the venue cache holds whatever Photon or
      // an earlier Places resolution pinned.
      const hostKey = placeCacheKey(itemMapsQuery(host),
        { city: String(host.location || '').trim() || dayCity });
      // Two sources for one rung, best evidence first: a hotel the traveller
      // PICKED (a human chose that row), and a point an earlier lookup already
      // pinned. The second one only started filling on islands once a resolved
      // place's coordinate stopped waiting for a verification that could never
      // arrive there (see "identity without position is still a guess").
      const hotel = vouchedFor(cityPoint(displayTitle(host)))
        || venuePoint(hostKey);
      if (hotel) return hotel;
    }
    const own = vouchedFor(cityPoint(name));
    if (own) return own;
    if (!host) return null;
    return vouchedFor(cityPoint(String(host.location || '').trim()));
  }

  // The wire form of one lookup: what the batch POSTs for this place. `id` is
  // our own cache key and comes back untouched, so a response can never be
  // re-keyed onto a different card.
  function placeLookupRequest(lookup) {
    if (!lookup || !lookup.query) return null;
    const req = { id: lookup.key, q: lookup.query };
    if (lookup.meal) req.meal = String(lookup.meal).slice(0, 20);
    const a = lookup.area;
    if (a) {
      if (a.city) req.city = a.city;
      if (a.country) req.country = a.country;
      if (validCoord(a.lat, a.lon)) { req.lat = Number(a.lat); req.lon = Number(a.lon); }
      if (Array.isArray(a.names) && a.names.length) req.areaNames = a.names.slice(0, 8);
    }
    return req;
  }

  // ---------- the canonical place record that gets PERSISTED ----------
  // What an itinerary item keeps about the Maps entity it resolved to. Two
  // fields and a timestamp, and the shortness is the point:
  //   id   the Google place ID. Google's caching policy singles this out as
  //        the one value that may be stored indefinitely, and it is the stable
  //        identity - a name can be re-rendered, a rating changes hourly, but
  //        the ID is the place. Every later surface links and looks up from it.
  //   lat/lon  permitted for up to 30 consecutive CALENDAR days by Maps
  //        Service Specific Terms 14.3, which is why they expire here at all -
  //        and at 29 x 24h rather than 30, because a full 30 x 24h started at
  //        any time after midnight spans thirty-ONE dates. See
  //        PLACE_RECORD_TTL_MS just below.
  //   area the city this resolution was VERIFIED against, kept so a later
  //        change of the item's city can invalidate a record that was only ever
  //        correct for the old one.
  // Deliberately NOT stored: the display name, the rating, the review count,
  // the opening hours and Google's own mapsUri. Those are Google Maps content
  // with no caching exception; they live in the session cache and nowhere else,
  // and the Maps URL is rebuilt from the ID (see placeMapsUrl) rather than kept.
  // 29 days, for exactly the reason VENUE_TTL_MS is 29: Service Specific Terms
  // 14.3 grants "up to 30 consecutive calendar DAYS", and 30 x 24h spans
  // thirty-one dates for anything written after midnight. This is the second
  // place Google coordinates come to rest, so it takes the same boundary; the
  // place ID beside them has no expiry at all, because SST A.3 permits that
  // one indefinitely.
  const PLACE_RECORD_TTL_MS = 29 * 86400000;

  // IDENTITY AND POSITION ARE TWO DIFFERENT CLAIMS, and this used to demand
  // both or store neither (owner report, 2026-09-05).
  //
  // The old rule was `verified !== true -> return null`, so a place that
  // RESOLVED perfectly - Google returned one Maps entity, the name gate agreed
  // it is the business the recommendation named - was persisted as nothing at
  // all whenever the area could not be CHECKED. On any destination whose
  // locality Google spells differently from the traveller (every island, every
  // beach, every resort strip: see verifyArea's note) that is the normal case,
  // so Add to trip silently dropped the place ID of a correctly identified
  // venue. The row then had no identity to link, to dedupe or to exclude from
  // the next assistant turn, and re-resolved itself by name on every reload.
  //
  // The two claims are now stored on their own evidence:
  //   id     kept whenever the place RESOLVED. A place ID is an identity, not
  //          a position: it cannot be off by 809 km, it is the one value
  //          Google's terms allow us to keep indefinitely, and it is what makes
  //          the card and the saved row the same place.
  //   lat/lon kept only when the area was actually VERIFIED. A coordinate is
  //          the thing that can lie, and every failure this codebase has had
  //          with a wrong branch was a wrong coordinate rendered as a fact.
  //
  // `verified` rides along so later readers can tell a checked record from an
  // unchecked one without re-deriving the distinction.
  // AND THE POSITION FOLLOWS THE IDENTITY (owner report, 2026-09-06). Splitting
  // the two claims was right; making the coordinate wait for the AREA check was
  // not, and it is the whole of the 344 km failure.
  //
  // `verified` does not mean "Google returned a point". It means the resolved
  // place's locality could be CHECKED against the itinerary's own geography -
  // and on Ko Phi Phi nothing can check it, because the only anchor available
  // is a Nominatim answer the app itself scores `low`. So the coordinate of a
  // place that resolved perfectly (one Maps entity, the name gate agreed, 4.8
  // stars from 3,769 reviews) was thrown away for want of a second opinion
  // nobody could give.
  //
  // What filled the hole was strictly worse: a free global NAME search. Photon
  // answers "The Mango Garden Ko Phi Phi" with a cafe called exactly "The Mango
  // Garden" on Ko Tao, 286 km away, and the day drew a confident chip to it.
  // Discarding evidence does not produce silence - it produces a guess.
  //
  // So the point is kept whenever the place RESOLVED, and `verified` rides
  // along as what it actually is: a note on how well corroborated the point is,
  // not a licence for it to exist. The defence against a wrong branch stays
  // where it belongs and where it can never be a guess - normalizePlaceRecord
  // measures the point against a VOUCHED-FOR city anchor on every read, and
  // drops it beyond PLACE_AREA_MAX_KM. A trusted anchor still refuses a
  // Hokkaido point on a Tokyo row; an untrusted one refuses nothing, which is
  // the same rule the rest of this file already follows.
  function placeRecordFrom(entry, area, now) {
    if (!entry || typeof entry !== 'object') return null;
    if (!entry.placeId) return null;
    const rec = { id: String(entry.placeId).slice(0, 200), at: Number(now) || Date.now() };
    if (entry.verified === true) rec.verified = true;
    if (validCoord(entry.lat, entry.lon)) { rec.lat = Number(entry.lat); rec.lon = Number(entry.lon); }
    const city = area && area.city ? String(area.city).trim().slice(0, 80) : '';
    if (city) rec.city = city;
    return rec;
  }

  /**
   * THE PERSISTENCE BOUNDARY. Every path that writes an item runs its `place`
   * through here, so the combination the 2026-08-27 bug produced - a Tokyo
   * title next to Hokkaido coordinates - cannot be stored at all.
   *
   * Three refusals, in order of how badly they lie:
   *   - malformed record, or one with no place ID: dropped entirely.
   *   - coordinates older than the window Google's terms allow (29 days; see
   *     PLACE_RECORD_TTL_MS for why the grant of "30 consecutive calendar
   *     days" is not 30 x 24h): the ID survives, because SST A.3 permits a
   *     place ID indefinitely and the traveller picked that place. The point
   *     does not.
   *   - a point that does not agree with the item's own city, when that city
   *     resolves to a coordinate: dropped, because a distance drawn from it
   *     would be the 809 km chip again. The ID survives: it is still the place
   *     the traveller picked, and a fresh lookup can re-verify it.
   */
  // A saved place whose coordinates aged past the 29-day window: the ID is
  // still there (it may be kept indefinitely), the position is not. The Days
  // card says so by name, distinct from a place never located at all.
  // Coordinates already deleted on an earlier read leave `stale: true` (the
  // fact that they expired, never the coordinates themselves).
  function placeCoordsExpired(rec, opts) {
    if (!rec || typeof rec !== 'object') return false;
    if (!validCoord(rec.lat, rec.lon)) return rec.stale === true;
    const now = Number(opts && opts.now) || Date.now();
    const at = Number(rec.at);
    return Number.isFinite(at) && now - at >= PLACE_RECORD_TTL_MS;
  }

  function normalizePlaceRecord(rec, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const now = Number(o.now) || Date.now();
    if (!rec || typeof rec !== 'object') return null;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 200) : '';
    if (!id) return null;
    const out = { id, at: typeof rec.at === 'number' && isFinite(rec.at) ? rec.at : now };
    if (rec.verified === true) out.verified = true;
    if (typeof rec.city === 'string' && rec.city.trim()) out.city = rec.city.trim().slice(0, 80);

    if (!validCoord(rec.lat, rec.lon)) {
      if (rec.stale === true) out.stale = true;
      return out;
    }
    const age = now - out.at;
    // past Google's window the coordinates are deleted; `stale` keeps only
    // the fact, so the Days card can say "expired" rather than "not located"
    if (age >= PLACE_RECORD_TTL_MS) { out.stale = true; return out; }
    if (!(age > -VENUE_FUTURE_SLACK_MS)) return out;
    const at = { lat: Number(rec.lat), lon: Number(rec.lon) };
    const anchor = o.cityPoint && validCoord(o.cityPoint.lat, o.cityPoint.lon) ? o.cityPoint : null;
    if (anchor && distKm(anchor, at) > PLACE_AREA_MAX_KM) return out;
    out.lat = at.lat;
    out.lon = at.lon;
    return out;
  }

  // DOES THIS STAY NEED A PLACES LOOKUP TO ANCHOR ITS DAYS? (2026-09-28)
  //
  // Itinerary ratings are on demand, one place at a time (see
  // requestPlaceRating in app.js), but a stay is not a row like the others:
  // its point is the anchor every distance on its days, the Day route and
  // the "Location not verified" check are measured from, and the free
  // geocoders can put a typed hotel on a province centroid (the Ko Phi Phi
  // 344 km day). So a stay is resolved on load, without a click - but ONLY
  // when the item cannot answer for itself:
  //   - a stay (never an activity, a meal or a leg), not cancelled;
  //   - with no saved place record carrying a usable point. A record whose
  //     coordinates aged past the 29-day window, or that its own city refuses,
  //     answers "no point" exactly as normalizePlaceRecord does on every read.
  // A resolved stay is persisted by persistResolvedPlaces, so this answers
  // false for it on every later load until its coordinates age out: about one
  // billed call per typed hotel per 29 days, for trips that are opened.
  function stayNeedsAnchor(it, opts) {
    if (!it || typeof it !== 'object' || !isStay(it) || it.status === 'cancelled') return false;
    if (!it.place) return true;
    const rec = normalizePlaceRecord(it.place, opts);
    return !(rec && validCoord(rec.lat, rec.lon));
  }

  // THE URL FOR A RESOLVED PLACE, defined once. Three surfaces render a link to
  // the same resolved entity - the rating chip on a card, the card's own Maps
  // link, and the itinerary row - and before this each decided for itself: the
  // chip used Google's `mapsUri` while the other two preferred the place ID, so
  // one recommendation showed two different (both valid) URLs for one place.
  // That is the same "two surfaces, two answers" shape this whole round is
  // about, and the traveller was explicitly told the Maps URL should survive
  // from the card into the itinerary unchanged.
  //
  // The place ID wins because it is the one form we can ALWAYS produce: an
  // itinerary row rendering from its saved record has the ID and, by Google's
  // caching terms, may not have kept `mapsUri` at all. Both forms are documented
  // Google Maps URLs and both satisfy the attribution requirement.
  function placeEntryUrl(entry) {
    if (!entry || typeof entry !== 'object') return '';
    if (entry.placeId) return placeMapsUrl({ id: entry.placeId });
    const uri = typeof entry.mapsUri === 'string' && /^https?:\/\//i.test(entry.mapsUri) ? entry.mapsUri : '';
    return uri;
  }

  // The Maps link for a resolved place, built from the ID rather than kept from
  // the response. This is Google's own documented URL form for a place ID, it
  // needs no stored Google content, and it can never point somewhere other than
  // the entity the item actually resolved to - which a search URL, and the
  // cached mapsUri of a DIFFERENT branch, both could.
  function placeMapsUrl(rec) {
    const id = rec && typeof rec.id === 'string' ? rec.id.trim() : '';
    if (!id) return '';
    return 'https://www.google.com/maps/place/?q=place_id:' + encodeURIComponent(id);
  }

  // How far a resolved venue may sit from the city it claims to be in before
  // the app refuses to believe the resolution. The server applies the same
  // radius upstream (AREA_MAX_KM in tp-places-match.mjs); this is the client's
  // own net, so a stale cache, an old saved record or a response from a
  // pre-fix deploy cannot put a wrong point on a chip. Generous enough for any
  // metropolitan area on earth, tiny next to the failure it catches.
  const PLACE_AREA_MAX_KM = 150;

  // Is this resolved point plausible for a place claiming to be in this city?
  // `cityPoint` may be null (the city was never geocoded), and an unknown
  // anchor can never reject anything: silence is not evidence.
  function plausiblePlacePoint(point, cityPoint) {
    if (!point || !validCoord(point.lat, point.lon)) return false;
    if (!cityPoint || !validCoord(cityPoint.lat, cityPoint.lon)) return true;
    return distKm(cityPoint, point) <= PLACE_AREA_MAX_KM;
  }

  // ---------- assistant: DISCOVERY, and why it is a different mode ----------
  // "Find me 3 good places to get Nama chocolate" and "add Royce Tokyo Station
  // at 2pm" are different requests, and after the 2026-08-27 round they need
  // different answers when a place cannot be verified.
  //
  //   DISCOVERY - the traveller asked us to FIND places. They never named one,
  //     so an unverifiable candidate is not their input being preserved, it is
  //     a venue the model made up. Showing it as a normal recommendation spends
  //     one of their three slots on something that may not exist. Reject it,
  //     replace it, and only ever present verified places.
  //
  //   EXPLICIT PLACE - the traveller named a venue themselves. Their words are
  //     the point. If we cannot verify it we say so and keep it; silently
  //     swapping in a different business would be answering a question they did
  //     not ask.
  //
  // The distinction is drawn from THEIR message, not from the model's output:
  // it is our own text, it is available before the reply arrives, and it cannot
  // be hallucinated. The model's own hint (below) is a second, weaker signal.

  // Verbs and framings that mean "go and find some". Deliberately a closed
  // list: a false positive here silently deletes a venue the traveller typed.
  const DISCOVERY_RE = new RegExp([
    // verb, optional "me", then up to three filler words before the noun:
    // "find me some good ramen spots" has three ("some good ramen"), and a
    // fixed adjective slot could not reach past them.
    '\\b(find|recommend|suggest|show)\\s+(me\\s+)?(?:[\\w-]+\\s+){0,3}?(places?|spots?|options?|restaurants?|cafes?|bars?|shops?|museums?|hotels?|ideas?)\\b',
    '\\bwhere\\s+(can|should|could)\\s+(i|we)\\b',
    '\\bwhat(\'s| is| are)\\s+(the\\s+)?(best|good)\\b',
    '\\bany\\s+(good|nice|great)\\s+\\w+',
    '\\bideas?\\s+for\\b',
  ].join('|'), 'i');

  // Written numbers a traveller actually uses for "how many".
  const WORD_COUNTS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
  const DISCOVERY_COUNT_MAX = 8;

  /**
   * Does this message ask us to FIND places, and how many?
   * Returns { discovery, count } - count is null when they did not say.
   */
  function assistDiscoveryIntent(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return { discovery: false, count: null };
    const discovery = DISCOVERY_RE.test(t);
    if (!discovery) return { discovery: false, count: null };
    // "3 places", "three good spots", "a couple of bars"
    const m = /\b(\d{1,2}|a|an|one|two|three|four|five|six|seven|eight)\s+(?:\w+\s+){0,2}?(places?|spots?|options?|restaurants?|cafes?|bars?|shops?|museums?|hotels?|ideas?)\b/i.exec(t);
    let count = null;
    if (m) {
      const raw = m[1].toLowerCase();
      const n = /^\d+$/.test(raw) ? Number(raw) : WORD_COUNTS[raw];
      if (Number.isInteger(n) && n >= 1 && n <= DISCOVERY_COUNT_MAX) count = n;
    }
    return { discovery: true, count };
  }

  // The model may also declare the intent and hand us a SEARCH TERM, which is
  // the one part of discovery it is genuinely good at: turning "somewhere for
  // nama chocolate" into the words a search engine wants. It is a hint, never a
  // fact - the places themselves still come from the provider.
  function discoveryHintFrom(actions) {
    for (const a of Array.isArray(actions) ? actions : []) {
      const d = a && a.discovery;
      if (!d || typeof d !== 'object') continue;
      const q = clampStr(d.query, 120).trim();
      if (!q) continue;
      const n = Number(d.count);
      return { query: q, count: Number.isInteger(n) && n >= 1 && n <= DISCOVERY_COUNT_MAX ? n : null };
    }
    return null;
  }

  // The search term for a replacement, when the model gave none. Strips the
  // request framing down to the THING being looked for: "Find me 3 good places
  // to get Nama chocolate during my trip in Japan" -> "Nama chocolate".
  // Conservative by design - if it cannot find a clean subject it returns '',
  // and the caller simply does not attempt a deterministic replacement.
  function discoveryQueryFrom(text, city) {
    let t = String(text == null ? '' : text).trim();
    if (!t) return '';
    t = t.replace(/^\s*(please\s+)?/i, '');
    // drop the leading ask
    t = t.replace(new RegExp('^(find|recommend|suggest|show)\\s+(me\\s+)?'
      + '(a\\s+few|some|\\d{1,2}|a|an|one|two|three|four|five|six|seven|eight)?\\s*'
      + '(good|great|best|nice|top)?\\s*'
      + '(places?|spots?|options?)?\\s*'
      + '(to\\s+(get|eat|try|buy|visit|see)|for|to)?\\s*', 'i'), '');
    t = t.replace(/^where\s+(can|should|could)\s+(i|we)\s+(get|find|eat|buy|try|go\s+for)\s*/i, '');
    // drop trailing trip framing
    t = t.replace(/\s+(during|on|for)\s+(my|our)\s+(trip|stay|visit)\b.*$/i, '');
    t = t.replace(/\s+in\s+[A-Z][\w'-]*(\s+[A-Z][\w'-]*)?\s*[.?!]*$/i, '');
    t = t.replace(/[.?!]+\s*$/, '').trim();
    if (t.length < 3 || t.length > 80) return '';
    const where = String(city == null ? '' : city).trim();
    return where && !foldWords(t).includes(foldWords(where)) ? `${t} ${where}` : t;
  }

  // Punctuation-free folding, the client's mirror of the server's
  // normalizeQuery: "Royce' Chocolate (Tokyo Station)" and "Royce Chocolate at
  // Tokyo Station" have to meet on the same ground before either can be
  // matched against the other.
  const foldWords = s => foldPlace(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');

  // ---------- the first stop is a CONSTRAINT, not a hint to the model --------
  //
  // "I want to be at my first planned stop at 8:00 AM" used to exist only as a
  // sentence in the request, so whether the day actually began at 08:00 was
  // decided entirely by how the model felt about it. This is the deterministic
  // half: given the timed visits the model proposed for the day, say what has
  // to move for the traveller's own stated hour to be true.
  //
  // WHAT IT WILL NOT DO. It never moves a slot to accommodate a venue. Hours
  // play no part here at all - this runs BEFORE any hours are read, precisely
  // so that "the restaurant opens at 10:30" can never become a reason to call
  // the traveller's 08:00 negotiable. When a venue cannot serve the requested
  // hour the answer is a different venue, never a different hour.
  //
  // Travel legs are excluded by type: the request says "with any travel to it
  // before that time", so a 07:15 taxi is the contract being honoured, not the
  // first stop.
  //
  // `entries` are plain rows - { pid, type, startDate, startTime } - so this
  // stays pure and the caller owns the mutation of its own proposal objects.
  function firstStopShiftPlan(entries, constraints) {
    const c = constraints || {};
    const target = /^\d{2}:\d{2}$/.test(String(c.firstStopTime || '')) ? c.firstStopTime : '';
    const none = reason => ({ applied: false, reason, targetTime: target, from: '', shiftPids: [] });
    if (!target || !isIsoDate(c.date)) return none('no_constraint');
    const day = (Array.isArray(entries) ? entries : []).filter(e => e
      && e.startDate === c.date
      && /^\d{2}:\d{2}$/.test(String(e.startTime || ''))
      && e.type === 'activity');
    if (!day.length) return none('no_candidates');
    const times = [...new Set(day.map(e => e.startTime))].sort();
    const first = times[0];
    if (first === target) return none('already_met');
    // Moving the opening slot must not step on the one after it. A day whose
    // second stop is at or before the requested hour is a day the model built
    // to a different shape, and silently reordering it would be a worse answer
    // than leaving it alone and saying so.
    const next = times[1];
    if (next && next <= target) return none('would_collide');
    return {
      applied: true, reason: '', targetTime: target, from: first,
      shiftPids: day.filter(e => e.startTime === first).map(e => e.pid),
    };
  }

  // ---------- what a slot IS, and how to search for another one -------------
  //
  // A "slot" is one question the traveller asked ("breakfast", "the morning
  // activity"), and its candidates are the answers to that one question. The
  // model expresses it as a shared `group` id; a proposal with no group is its
  // own slot of one. Everything hours-related is decided per slot, because
  // "three breakfast options" is a promise about a slot, not about the reply.
  function proposalSlotKey(p) {
    const g = p && typeof p.group === 'string' ? p.group.trim() : '';
    if (g) return 'g:' + g;
    return 'p:' + ((p && p.pid) || '');
  }

  // The words to type into a maps search to find ANOTHER answer to the same
  // question. Category-first, because the model has already proved it cannot be
  // trusted to name a venue that is open, and a category is exactly what Text
  // Search is good at. The city is appended by the caller's discoveryQueryFrom
  // convention (and doubles as the weak area constraint when no rectangle is
  // available, see discoverPlaces).
  const SLOT_QUERY_TERMS = {
    breakfast: 'breakfast restaurant',
    brunch: 'brunch restaurant',
    lunch: 'lunch restaurant',
    dinner: 'dinner restaurant',
    cafe: 'cafe',
    snack: 'snack bar',
    drinks: 'bar',
    other: 'restaurant',
    activity: 'tourist attraction',
  };
  function slotDiscoveryQuery(kind, city) {
    const term = SLOT_QUERY_TERMS[String(kind || '').trim()] || '';
    if (!term) return '';
    const where = String(city == null ? '' : city).trim();
    return where && !foldWords(term).includes(foldWords(where)) ? `${term} ${where}` : term;
  }

  // ---------- how many more candidates does this slot need? -----------------
  //
  // The bounded-search policy, as one arithmetic rule rather than as conditions
  // scattered through the loop. Two independent reasons to go looking, added
  // rather than conflated:
  //
  //   SHORT     the slot has fewer candidates than the traveller asked for,
  //             whatever the reason (the model gave two, one failed identity).
  //   REFUSED   hours refused one of the candidates it does have, so the slot
  //             needs enough CONFIRMED-OPEN ones to make up the count.
  //
  // A slot whose candidates are merely hours-unknown asks for nothing. Nothing
  // was learned against them, and buying a replacement for a venue we have no
  // complaint about is exactly the cost the old design was right to avoid.
  function slotReplacementNeed({ want, kept, open, scheduleDropped }) {
    const w = Number(want) || 0;
    const short = w - (Number(kept) || 0);
    const needOpen = scheduleDropped ? w - (Number(open) || 0) : 0;
    return Math.max(0, Math.max(short, needOpen));
  }

  // ---------- which candidates the slot actually offers ---------------------
  //
  // THE RULE, and it is the whole point of the round: a verified-CLOSED
  // candidate never occupies a slot (it is not in `list` by the time this runs,
  // and is dropped here too if a caller hands one over), confirmed-open leads,
  // and hours-unknown fills only what open could not. Trimmed to what was
  // asked for, so a replacement that lands late cannot inflate "give me three"
  // into five.
  //
  // `list` is expected pre-ranked (rankVerifiedPlaces already puts open ahead
  // of unknown and quality within a tier); this is the promise about COUNT.
  function selectSlotCandidates(list, want) {
    const all = Array.isArray(list) ? list : [];
    const tier = c => (c && c.schedule && c.schedule.tier) || 'unknown';
    const usable = all.filter(c => tier(c) !== 'invalid');
    const refused = all.filter(c => tier(c) === 'invalid');
    const open = usable.filter(c => tier(c) === 'open');
    const unknown = usable.filter(c => tier(c) !== 'open');
    const keepN = Math.max(1, Number(want) || 0);
    const final = [...open, ...unknown].slice(0, keepN);
    const dropped = [...open, ...unknown].slice(keepN);
    return { final, dropped, refused };
  }

  // ---------- saying what the hours check actually cost ---------------------
  //
  // The traveller asked for three and is looking at two. The old count-fixing
  // sentence ("I could verify two good matches for this area") is the wrong
  // explanation now: the places were verified, they were just shut. This says
  // which, per slot, in the traveller's own time format.
  //
  // `slots` are { kind, time, requested, open, unknown }. Pure, formatter
  // injected, no HTML.
  function scheduleShortfallNote(slots, fmtTime) {
    const fmt = typeof fmtTime === 'function' ? fmtTime : (t => t);
    const label = k => (k === 'activity' ? 'activity' : String(k || '').trim() || 'this slot');
    const out = [];
    for (const s of Array.isArray(slots) ? slots : []) {
      if (!s) continue;
      const open = Number(s.open || 0);
      const unknown = Number(s.unknown || 0);
      const shown = open + unknown;
      const want = Number(s.requested || 0);
      // THIS NOTE ONLY EVER SPEAKS ABOUT HOURS, and only when hours actually
      // refused something in this slot. Two ways to get that wrong, both found
      // by tests:
      //   - a single beach with no business hours produced "I could confirm
      //     zero activity places open at 10:00", which is alarming, useless,
      //     and about nothing that went wrong;
      //   - a slot whose candidates failed IDENTITY (the venue does not exist)
      //     produced "I could not confirm any activity place open at 2:00 PM",
      //     which blames the clock for a hallucinated venue. That shortfall is
      //     rebuildAssistProse's sentence to write, and it says "verify",
      //     because existence is what was in question.
      if (!Number(s.closed || 0)) continue;
      const at = /^\d{2}:\d{2}$/.test(String(s.time || '')) ? ` open at ${fmt(s.time)}` : ' open at that time';
      if (want && open < want) {
        out.push(open === 0
          ? `I could not confirm any ${label(s.kind)} place${at}, so ${unknown ? 'what is offered here is unconfirmed' : 'none is offered for that slot'}.`
          : `I could confirm ${COUNT_WORDS[open] || open} ${label(s.kind)} ${open === 1 ? 'place' : 'places'}${at}, not ${COUNT_WORDS[want] || want}.`);
      }
      if (unknown) {
        out.push(`Google has no opening hours for ${COUNT_WORDS[unknown] || unknown} of the ${label(s.kind)} ${shown === 1 ? 'option' : 'options'} shown, so check before you go.`);
      }
    }
    return out.join(' ');
  }

  // ---------- discovery: how much replacing is allowed ----------
  // Bounded three ways, and every bound is about money or patience:
  //   ROUNDS      how many replacement passes run. One. A second pass asks the
  //               same restricted box the same question.
  //   PER_ROUND   billed Place Details calls one pass may make (the server caps
  //               this again at DISCOVERY_DETAILS_MAX).
  //   CANDIDATES  the total number of places one discovery answer may look at,
  //               model-named and replacement together.
  const DISCOVERY_REPLACEMENT_ROUNDS = 1;
  const DISCOVERY_REPLACEMENTS_PER_ROUND = 4;
  const DISCOVERY_CANDIDATE_MAX = 12;
  // AND the whole-turn ceiling on billed replacements, which the per-slot
  // numbers above cannot express. A guided day has five or six slots
  // (breakfast, lunch, dinner, two activity sets, drinks), and four
  // replacements each would be twenty-four extra Place Details calls for one
  // press of "Plan my day". Six is the budget the whole reply shares, spent
  // first-come by slot order, which is chronological: the morning the
  // traveller asked about is served before the evening.
  const SLOT_REPLACEMENT_BUDGET = 6;
  // ...and the number of replacement SEARCHES one reply may issue, which is the
  // other half of the cost. A search is cheap in itself (the ID page is the
  // free Essentials SKU) but each one may spend Place Details calls looking
  // past venues that are shut, so the turn caps how many slots may go shopping.
  // Slots are served in the order the day runs, so the morning the traveller
  // asked about is filled before the evening.
  const SLOT_REPLACEMENT_SEARCHES = 3;

  // ---------- discovery: dedupe by IDENTITY, never by display text ----------
  // Two names for one place is exactly what this round is about, so the key is
  // the resolved place ID where there is one and the area-aware lookup key
  // otherwise. `seen` accumulates BOTH kept and rejected identities, so a
  // replacement can never be a place we already offered or already refused.
  function placeIdentityOf(entry, lookup) {
    if (entry && entry.placeId) return 'id:' + entry.placeId;
    if (lookup && lookup.key) return 'key:' + lookup.key;
    return '';
  }

  function dedupeByIdentity(items, seen) {
    const known = seen instanceof Set ? seen : new Set();
    const out = [];
    for (const it of Array.isArray(items) ? items : []) {
      const id = it && it.identity;
      if (!id || known.has(id)) continue;
      known.add(id);
      out.push(it);
    }
    return out;
  }

  // ---------- discovery: which verified place to show first ----------
  // A replacement must not lead just because it resolved first. The score is
  // deliberately simple and readable: a rating is worth more when more people
  // gave it (a 4.9 from 6 reviews is not better than a 4.4 from 3,000), and
  // being near where the traveller actually is that day breaks ties.
  //
  // ORDER IS ONLY CHANGED WHEN IT IS FREE TO CHANGE. Proposals that carry
  // distinct start times are a schedule, and reordering a schedule by quality
  // would be a different bug; those keep their chronological order and this
  // ranking applies only within a tie.
  // ---------- is this place the right KIND of place for this meal? ----------
  //
  // THE GAP THIS CLOSES. Schedule validity answers "is it open at eight"; it
  // has no opinion about whether a steakhouse that happens to open at eight is
  // a breakfast recommendation. With rating as the only other term, a 4.8
  // steakhouse led a 4.6 brunch place for a breakfast slot, and the category
  // search that went looking for "breakfast restaurant" had its own relevance
  // ordering thrown away on arrival.
  //
  // The evidence is Google's Places TYPE (`foodType`, allowlisted server-side
  // in foodTypeOf), never a word read out of a venue's name. Names are where
  // this kind of logic goes wrong: "The Breakfast Club" is a nightclub in
  // Shoreditch, and "Bar Restaurant" is most of Italy.
  //
  // Two restraints, and both are the difference between a nudge and a filter:
  //
  //   ONLY POSITIVE EVIDENCE COUNTS. `restaurant` (and an absent type) is the
  //   broad-menu middle and scores exactly nothing either way. A place is only
  //   promoted when Google says it IS a breakfast place, and only demoted when
  //   Google says it is something the slot's hour contradicts outright - a
  //   night club at 08:00. A trattoria that serves a fine breakfast is neutral,
  //   which is the honest answer.
  //
  //   IT IS A SCORE, NOT A GATE. Nothing is excluded, and the nudge is sized to
  //   flip a close call and lose a clear one. Sizing it needs BOTH axes of the
  //   score, which is what the first attempt got wrong: it was calibrated
  //   against the star rating alone at 0.35, and the review-count weight ate it
  //   (4.6 from 640 reviews scores 0.4 below 4.8 from 2,000, not 0.16). The
  //   browser test caught that. Measured gaps it must and must not bridge:
  //
  //     4.8/2,000 steakhouse vs 4.6/640 bakery        0.40   flips  (the case)
  //     4.9/1,000 restaurant vs 4.3/1,000 breakfast   0.48   flips  (boundary)
  //     4.9/1,000 restaurant vs 4.0/1,000 breakfast   0.72   holds
  //     4.5/3,000 restaurant vs 4.4/150 cafe          1.04   holds
  //     4.9/5,000 institution vs 3.9/200 bakery       1.53   holds
  const MEAL_FIT_MORNING = ['breakfast_restaurant', 'brunch_restaurant', 'bakery', 'cafe',
    'coffee_shop', 'bagel_shop', 'donut_shop', 'tea_house', 'juice_shop', 'acai_shop',
    'diner', 'deli', 'sandwich_shop', 'cafeteria'];
  const MEAL_FIT_LIGHT = ['cafe', 'coffee_shop', 'bakery', 'tea_house', 'juice_shop',
    'ice_cream_shop', 'dessert_shop', 'dessert_restaurant', 'confectionery', 'candy_store',
    'chocolate_shop', 'donut_shop', 'bagel_shop', 'acai_shop'];
  const MEAL_FIT_MIDDAY = ['sandwich_shop', 'deli', 'food_court', 'cafeteria', 'diner',
    'fast_food_restaurant', 'buffet_restaurant', 'meal_takeaway'];
  const MEAL_FIT_EVENING = ['fine_dining_restaurant', 'steak_house', 'bar_and_grill'];
  const MEAL_FIT_NIGHT = ['bar', 'pub', 'wine_bar', 'night_club', 'bar_and_grill'];
  const MEAL_FIT_MORNING_ONLY = ['breakfast_restaurant', 'bakery', 'donut_shop', 'bagel_shop',
    'juice_shop', 'acai_shop', 'cafeteria'];
  // A slot with no entry here (an untyped activity, 'other') has no opinion at
  // all, which is why the table is sparse rather than exhaustive.
  const MEAL_FIT = {
    breakfast: { fit: MEAL_FIT_MORNING, poor: MEAL_FIT_NIGHT },
    brunch: { fit: MEAL_FIT_MORNING, poor: MEAL_FIT_NIGHT },
    lunch: { fit: MEAL_FIT_MIDDAY, poor: ['night_club', 'wine_bar'] },
    dinner: { fit: MEAL_FIT_EVENING, poor: MEAL_FIT_MORNING_ONLY },
    cafe: { fit: MEAL_FIT_LIGHT, poor: ['night_club', 'steak_house', 'fine_dining_restaurant'] },
    snack: { fit: MEAL_FIT_LIGHT, poor: ['night_club', 'steak_house', 'fine_dining_restaurant'] },
    drinks: { fit: MEAL_FIT_NIGHT, poor: ['breakfast_restaurant', 'bakery', 'cafeteria'] },
  };

  /**
   * 'fit', 'poor' or '' for a Google food type against a meal slot. '' is both
   * the no-evidence answer and the broad-menu answer, and they are deliberately
   * the same answer: neither is a reason to move a candidate.
   */
  function mealFitness(foodType, meal) {
    const t = String(foodType == null ? '' : foodType).trim();
    const rules = MEAL_FIT[String(meal == null ? '' : meal).trim()];
    if (!t || t === 'restaurant' || !rules) return '';
    if (rules.fit.includes(t)) return 'fit';
    if (rules.poor.includes(t)) return 'poor';
    return '';
  }

  const MEAL_FIT_NUDGE = 0.5;

  function placeQualityScore(entry, km, meal) {
    const rating = entry && typeof entry.rating === 'number' ? entry.rating : 0;
    const count = entry && typeof entry.userRatingCount === 'number' ? entry.userRatingCount : 0;
    // log-weighted confidence in the rating, capped so a mega-chain cannot
    // outrank a genuinely better place on volume alone
    const weight = Math.min(1, Math.log10(1 + Math.max(0, count)) / 3);
    const near = (typeof km === 'number' && isFinite(km) && km >= 0) ? Math.max(0, 1 - km / 25) : 0.5;
    const fit = meal ? mealFitness(entry && entry.foodType, meal) : '';
    const nudge = fit === 'fit' ? MEAL_FIT_NUDGE : (fit === 'poor' ? -MEAL_FIT_NUDGE : 0);
    return Math.round((rating * weight * 0.8 + near * 0.2 * 5 + nudge) * 1000) / 1000;
  }

  // SCHEDULE VALIDITY OUTRANKS QUALITY, INSIDE A SLOT. Two candidates for the
  // same slot share a start time, so the chronological rule below cannot
  // separate them and the tier does it first: a venue whose hours are confirmed
  // to cover the slot leads one whose hours nobody could check, however well
  // rated the unconfirmed one is. Across DIFFERENT times this never fires,
  // because a schedule keeps its clock order (reordering a day by hours quality
  // would be a different bug). Verified-invalid candidates never reach here at
  // all - they are rejected before ranking - but the tier is ordered anyway so
  // that a caller which does hand one over cannot have it lead.
  function rankVerifiedPlaces(list) {
    const items = (Array.isArray(list) ? list : []).map((x, i) => ({ ...x, _i: i }));
    const timed = items.filter(x => x.time).map(x => x.time);
    const scheduled = timed.length > 1 && new Set(timed).size > 1;
    const tierOf = x => SCHEDULE_TIER_ORDER[(x && x.schedule && x.schedule.tier) || 'unknown'];
    return items.sort((a, b) => {
      // a real schedule keeps its clock order; quality only breaks ties
      if (scheduled && a.time && b.time && a.time !== b.time) return a.time < b.time ? -1 : 1;
      const tier = tierOf(a) - tierOf(b);
      if (tier !== 0) return tier;
      const d = (b.score || 0) - (a.score || 0);
      return d !== 0 ? d : a._i - b._i;
    }).map(({ _i, ...rest }) => rest);
  }

  // ---------- discovery: the prose has to match the cards ----------
  // THE FAILURE THIS PREVENTS: the model writes "Royce' Chocolate at Tokyo
  // Station is a must" in its paragraph AND emits an add action for it. If the
  // card is dropped for failing verification but the paragraph survives, the
  // traveller reads a confident recommendation for a place that does not exist
  // and simply cannot find the card for it. Silently dropping the card is worse
  // than showing it, not better, unless the prose goes with it.
  //
  // The prose is SANITIZED rather than regenerated: regenerating would need
  // another model turn (cost, latency) to rewrite text that is mostly correct,
  // and the sentences about the surviving places are worth keeping as written.
  //
  // Two operations, both conservative:
  //   1. drop any block (paragraph or list item) that names a rejected venue
  //      and no surviving one. A block that mentions both is KEPT, because
  //      cutting it would take a good recommendation with it - the count line
  //      below is what stops the answer over-claiming.
  //   2. correct a count claim that is now wrong ("three excellent options" ->
  //      "two"), and prepend an honest lead when we found fewer than asked.

  const COUNT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

  // A venue name reduced to the words worth matching on, so "Royce' Chocolate
  // (Tokyo Station)" in an action matches "Royce' Chocolate at Tokyo Station"
  // in a sentence. Requires two distinctive tokens before it will match at all:
  // one shared word ("Chocolate") must never delete a paragraph about a
  // different shop.
  function proseNameTokens(name) {
    const t = foldWords(stripTitlePrefixes(String(name == null ? '' : name)))
      .split(' ')
      .filter(w => w.length > 2 && !PROSE_STOPWORDS.has(w));
    return t.slice(0, 4);
  }
  const PROSE_STOPWORDS = new Set(['the', 'and', 'for', 'shop', 'store', 'cafe', 'bar', 'chocolate',
    'restaurant', 'tokyo', 'kyoto', 'osaka', 'station', 'branch', 'main', 'near', 'best']);

  // WHOLE WORDS, not substrings. `hay.includes(w)` scored "star" against the
  // word "start", which is not a coincidence anyone can rely on: it is how
  // "Morning Star Kitchen" (a surviving recommendation) matched the sentence
  // "Only Noodles is a great start to the morning" and kept a REJECTED venue's
  // recommendation in the answer, card-less, on the 2026-09-06 schedule round.
  // The same shape gives "Anna" a hit inside "banana" and "bar" inside
  // "barber". foldWords already reduces both sides to space-separated words, so
  // membership is the honest test and costs one Set.
  function proseMentions(text, tokens) {
    if (!tokens.length) return false;
    const words = new Set(foldWords(text).split(' '));
    const hits = tokens.filter(w => words.has(w)).length;
    // two distinctive words, or one that is the whole (single-word) name
    return tokens.length === 1 ? hits === 1 : hits >= 2;
  }

  /**
   * Rebuild an assistant answer around the recommendations that actually
   * survived verification.
   *
   *   text      the model's prose, with its ```json block already removed
   *   kept      display names of the verified recommendations
   *   rejected  display names of the ones dropped
   *   requested how many the traveller asked for (null when they did not say)
   *
   * Returns { text, note } - `note` is the honest one-liner when fewer places
   * were verified than asked for, or '' when the answer is complete.
   */
  // `providerFailure` names a lookup that NEVER RAN - a timeout, a quota
  // rejection, an unreachable endpoint, an unconfigured key. It is the
  // difference between "I checked and this area has nothing" and "I could not
  // check", and telling a traveller the first when the second is true is how
  // the assistant described a dense tourist island as empty. Anything that did
  // not run produces a note about the check, never a verdict about the place.
  const PROVIDER_FAILURE_NOTE = {
    timeout: 'The Google Maps check timed out, so I could not confirm these places. They are shown as the assistant wrote them - open each one to check it yourself.',
    network: 'I could not reach Google Maps to check these places, so they are shown unconfirmed. Open each one to check it yourself.',
    upstream: 'Google Maps did not answer the check for these places, so they are shown unconfirmed. Open each one to check it yourself.',
    malformed: 'Google Maps did not answer the check for these places, so they are shown unconfirmed. Open each one to check it yourself.',
    quota: 'The free Google Maps lookup allowance is used up for now, so I could not confirm these places. They are shown unconfirmed - open each one to check it yourself.',
    off: 'Google Maps checking is not switched on for this site, so these places are shown as the assistant wrote them. Open each one to check it yourself.',
  };

  function rebuildAssistProse(text, { kept = [], rejected = [], requested = null, providerFailure = '' } = {}) {
    const keptTok = kept.map(proseNameTokens).filter(t => t.length);
    const rejTok = rejected.map(proseNameTokens).filter(t => t.length);
    const src = String(text == null ? '' : text);

    let out = src;
    if (rejTok.length) {
      // Blocks are paragraphs and list items - the units a recommendation is
      // actually written in. Splitting on sentences would leave dangling
      // fragments; splitting on the whole answer would throw away everything.
      const blocks = src.split(/\n{2,}/);
      const survived = blocks.map(block => {
        const lines = block.split('\n');
        const isList = lines.length > 1 && lines.every(l => /^\s*([-*+]|\d+[.)])\s+/.test(l) || !l.trim());
        if (isList) {
          const keptLines = lines.filter(l => !l.trim()
            || !rejTok.some(t => proseMentions(l, t))
            || keptTok.some(t => proseMentions(l, t)));
          return keptLines.join('\n');
        }
        const namesRejected = rejTok.some(t => proseMentions(block, t));
        const namesKept = keptTok.some(t => proseMentions(block, t));
        return (namesRejected && !namesKept) ? '' : block;
      }).filter(b => b.trim());
      out = survived.join('\n\n');
    }

    // A count claim that is now wrong is worse than no claim: it is the one
    // sentence a traveller reads as a promise about what follows.
    const n = kept.length;
    if (n >= 0 && n < COUNT_WORDS.length) {
      const wrong = COUNT_WORDS.filter((w, i) => i !== n && i > 0);
      for (const w of wrong) {
        out = out.replace(new RegExp(`\\b${w}\\b(?=\\s+\\w*\\s*(places?|spots?|options?|suggestions?|recommendations?|ideas?|picks?))`, 'gi'),
          COUNT_WORDS[n]);
      }
      out = out.replace(/\b(\d{1,2})\b(?=\s+\w*\s*(places?|spots?|options?|suggestions?|recommendations?|ideas?|picks?))/g,
        String(n));
    }

    // A failure to CHECK outranks any count claim: "I found only one" would be
    // a statement about the world, and nothing was learned about the world.
    const failed = String(providerFailure || '');
    const note = failed
      ? (PROVIDER_FAILURE_NOTE[failed] || PROVIDER_FAILURE_NOTE.upstream)
      : ((Number.isInteger(requested) && n < requested)
        ? (n === 0
          ? 'I could not verify any places for this on Google Maps, so I have not added any. Try naming a neighbourhood, or a specific venue.'
          : `I could verify ${COUNT_WORDS[n] || n} good ${n === 1 ? 'match' : 'matches'} for this area, not ${COUNT_WORDS[requested] || requested}. Only verified places are shown.`)
        : '');

    return { text: out.trim(), note };
  }

  // ---------- assistant: link segments ----------
  // Splits assistant prose into plain-text and URL segments. Returns DATA ONLY:
  // the caller renders and escapes, so nothing here produces or trusts HTML.
  const PLAN_URL_RE = /https?:\/\/[^\s<>"'`]+/g;
  // Sentence punctuation glued to the end of a URL belongs to the prose. This
  // also clips a genuine trailing ')' in wiki-style links; the far more common
  // case is "see https://x.example/a." and that one matters more.
  function trimUrlTail(url) {
    const trail = /[.,;:!?)\]]+$/.exec(url);
    return trail ? url.slice(0, url.length - trail[0].length) : url;
  }
  // Shared by linkifySegments and the Markdown inline scanner, so bare-URL
  // detection can never drift into two different answers.
  function matchUrlAt(src, index) {
    PLAN_URL_RE.lastIndex = index;
    const m = PLAN_URL_RE.exec(src);
    if (!m || m.index !== index) return '';
    return trimUrlTail(m[0]);
  }
  function linkifySegments(text) {
    const src = String(text == null ? '' : text);
    const segs = [];
    let cursor = 0, m;
    PLAN_URL_RE.lastIndex = 0;
    while ((m = PLAN_URL_RE.exec(src)) !== null) {
      const url = trimUrlTail(m[0]);
      if (!url) continue;
      if (m.index > cursor) segs.push({ text: src.slice(cursor, m.index) });
      segs.push({ href: url });
      cursor = m.index + url.length;
      PLAN_URL_RE.lastIndex = cursor;
    }
    if (cursor < src.length) segs.push({ text: src.slice(cursor) });
    if (!segs.length) segs.push({ text: src });
    return segs;
  }

  // ---------- assistant: markdown ----------
  // The assistant's reply is UNTRUSTED text, so this parser returns a DATA TREE
  // and never an HTML string: the caller builds elements with createElement and
  // puts every leaf in via textContent, which is the single, unavoidable escape
  // point. Raw HTML in the reply is therefore never markup, only characters.
  // Anything the subset does not cover degrades to literal text.
  //
  // Blocks: {type:'paragraph'|'heading'|'quote', inline:[...]}, heading adds
  //   level 1-6; {type:'list', ordered, start, items:[{inline:[...]}]};
  //   {type:'code', lang, text}.
  // Inline: {type:'text', text} | {type:'br'} | {type:'code', text}
  //   | {type:'strong'|'em', children:[...]} | {type:'link', href, children}.

  // Only absolute http(s) reaches an href. javascript:, data:, vbscript: and
  // protocol-relative //host all fail this and stay inert text.
  const mdSafeHref = url => (/^https?:\/\//i.test(String(url == null ? '' : url).trim())
    ? String(url).trim() : '');

  // [text](url) with an optional "title", which models emit often enough that
  // dropping the whole link back to literal text would be a visible failure.
  const MD_LINK_RE = /^\[([^\]\n]*)\]\(\s*([^()\s]*)(?:[ \t]+"[^"\n)]*")?\s*\)/;

  function mdPushText(nodes, str) {
    if (!str) return;
    const last = nodes[nodes.length - 1];
    if (last && last.type === 'text') last.text += str;
    else nodes.push({ type: 'text', text: str });
  }

  // Finds the closing run for an emphasis marker. A single '_' must not close
  // inside a word, so snake_case names survive as themselves.
  function mdFindClose(src, from, marker) {
    const ch = marker[0];
    for (let j = from; j < src.length; j++) {
      if (src[j] !== ch) continue;
      if (marker.length === 2) {
        if (src[j + 1] === ch) return j;
        continue;
      }
      if (src[j + 1] === ch || src[j - 1] === ch) continue;
      if (ch === '_' && /\w/.test(src[j + 1] || '')) continue;
      return j;
    }
    return -1;
  }

  function parseMarkdownInline(text) {
    const src = String(text == null ? '' : text);
    const out = [];
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\n') { out.push({ type: 'br' }); i++; continue; }
      if (ch === '`') {
        const m = /^(`+)([\s\S]*?)\1/.exec(src.slice(i));
        if (m && m[2]) { out.push({ type: 'code', text: m[2] }); i += m[0].length; continue; }
        mdPushText(out, ch); i++; continue;
      }
      if (ch === 'h' || ch === 'H') {
        const url = matchUrlAt(src, i);
        if (url) {
          out.push({ type: 'link', href: url, children: [{ type: 'text', text: url }] });
          i += url.length; continue;
        }
      }
      if (ch === '[') {
        const m = MD_LINK_RE.exec(src.slice(i));
        if (m) {
          const href = mdSafeHref(m[2]);
          // An unsafe or relative target is not a link: the whole [text](url)
          // stays on screen exactly as written, so nothing is silently dropped.
          if (href) out.push({ type: 'link', href, children: parseMarkdownInline(m[1]) });
          else mdPushText(out, m[0]);
          i += m[0].length; continue;
        }
        mdPushText(out, ch); i++; continue;
      }
      if (ch === '*' || ch === '_') {
        if (ch === '_' && /\w/.test(src[i - 1] || '')) { mdPushText(out, ch); i++; continue; }
        const marker = src[i + 1] === ch ? ch + ch : ch;
        const start = i + marker.length;
        const close = mdFindClose(src, start, marker);
        const inner = close > start ? src.slice(start, close) : '';
        // Whitespace-hugging markers are arithmetic or decoration, not emphasis,
        // and a pair on two different lines is two stray characters (a note's
        // "window.__x" on one line and "__init__" on the next lost both pairs).
        if (inner && !/^\s/.test(inner) && !/\s$/.test(inner) && !inner.includes('\n')) {
          out.push({ type: marker.length === 2 ? 'strong' : 'em', children: parseMarkdownInline(inner) });
          i = close + marker.length; continue;
        }
        mdPushText(out, ch); i++; continue;
      }
      mdPushText(out, ch); i++;
    }
    return out;
  }

  const MD_FENCE_RE = /^ {0,3}(```|~~~)[ \t]*([A-Za-z0-9+#._-]*)[ \t]*$/;
  const MD_HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*)$/;
  const MD_QUOTE_RE = /^ {0,3}>[ \t]?(.*)$/;
  const MD_UL_RE = /^\s*[-*+][ \t]+(.*)$/;
  const MD_OL_RE = /^\s*(\d{1,9})[.)][ \t]+(.*)$/;

  // ---------- item notes: the structure the traveller wrote ----------
  // OWNER REPORT, 2026-12-06. A gym note pasted into an item's details
  // ("#1 GOLD'S GYM HAMAMATSUCHO TOKYO", "- Distance: ...", wrapped lines, two
  // sections, a list of directions links) rendered as one wall of text: the
  // stored text kept every line break, but the row printed it as inline HTML,
  // which collapses them. Notes are now parsed into blocks. Markdown works as
  // Markdown; on top of it, the plain-text habits people actually type:
  //   - an unindented line that is a ranked entry ("#1 ...") or whose lead
  //     (before any parenthesis) is in capitals is a section heading;
  //   - a short line ending in a colon ("Directions:") labels what follows;
  //   - "Label: value" at the start of a line or list item shows its label;
  //   - a bare URL is shown as what it opens (describeLink), never as itself.
  // Pure data, like parseMarkdown: the renderer escapes every string.
  function isNoteHeadingLine(line) {
    if (!line || /^\s/.test(line)) return false;
    const t = line.trim();
    if (!t || t.length > 140 || MD_UL_RE.test(line) || MD_OL_RE.test(line)) return false;
    if (/https?:\/\//i.test(t)) return false;
    if (/^#\d+[ \t]+\S/.test(t)) return true;
    const lead = t.split('(')[0];
    const letters = lead.replace(/[^A-Za-z]/g, '');
    if (letters.length < 4) return false;
    const words = lead.split(/\s+/).filter(w => /[A-Za-z]/.test(w)).length;
    return words >= 2 && letters.replace(/[^A-Z]/g, '').length / letters.length >= 0.8;
  }
  function isNoteLabelLine(line) {
    if (!line || /^\s/.test(line)) return false;
    const t = line.trim();
    return /^[A-Za-z][^:]{0,38}:$/.test(t) && t.split(/\s+/).length <= 4;
  }
  const NOTE_LABEL_RE = /^([A-Z#][^:\n]{0,38}?):[ \t]+(?=\S|$)/;
  function labelInline(nodes) {
    const out = [];
    let lineStart = true;
    for (const n of nodes) {
      if (lineStart && n.type === 'text') {
        const m = NOTE_LABEL_RE.exec(n.text);
        if (m && m[1].trim().split(/\s+/).length <= 6) {
          out.push({ type: 'label', text: m[1] + ':' });
          out.push({ type: 'text', text: ' ' + n.text.slice(m[0].length) });
          lineStart = false;
          continue;
        }
      }
      if (n.type === 'link' && n.children.length === 1 && n.children[0].type === 'text' && n.children[0].text === n.href) {
        out.push({ type: 'link', href: n.href, children: [{ type: 'text', text: describeLink(n.href) }], bare: true });
      } else if (n.children) {
        out.push({ ...n, children: labelInline(n.children).map(c => (c.type === 'label' ? { type: 'text', text: c.text } : c)) });
      } else {
        out.push(n);
      }
      lineStart = n.type === 'br';
    }
    return out;
  }
  function parseNote(text) {
    const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let chunk = [];
    let fence = '';
    const flush = () => {
      if (chunk.length) blocks.push(...parseMarkdown(chunk.join('\n')));
      chunk = [];
    };
    for (const line of lines) {
      const f = MD_FENCE_RE.exec(line);
      if (f) fence = fence ? (line.trim().startsWith(fence) ? '' : fence) : f[1];
      if (!fence && !f && isNoteHeadingLine(line)) {
        flush();
        blocks.push({ type: 'heading', level: 3, inline: parseMarkdownInline(line.trim()) });
        continue;
      }
      if (!fence && !f && isNoteLabelLine(line)) {
        flush();
        blocks.push({ type: 'heading', level: 4, inline: [{ type: 'text', text: line.trim() }] });
        continue;
      }
      chunk.push(line);
    }
    flush();
    return blocks.map(b => {
      if (b.type === 'list') return { ...b, items: b.items.map(it => ({ inline: labelInline(it.inline) })) };
      if (b.type === 'paragraph' || b.type === 'quote') return { ...b, inline: labelInline(b.inline) };
      if (b.type === 'heading') return { ...b, inline: labelInline(b.inline).map(c => (c.type === 'label' ? { type: 'text', text: c.text } : c)) };
      return b;
    });
  }

  // What a URL OPENS, in words, so a note shows "Directions to Gold's Gym
  // Hamamatsucho Tokyo (transit)" rather than 300 characters of query string.
  // The full URL stays the link's target and its tooltip.
  function describeLink(url) {
    let u;
    try { u = new URL(String(url)); } catch { return String(url == null ? '' : url); }
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const first = s => String(s || '').split(',')[0].trim();
    const googleMaps = (/^google\.[a-z.]+$/.test(host) && u.pathname.startsWith('/maps'))
      || host === 'maps.google.com' || host === 'maps.app.goo.gl';
    if (googleMaps) {
      const p = u.searchParams;
      if (u.pathname.startsWith('/maps/dir')) {
        const segs = u.pathname.split('/').slice(3).filter(Boolean).map(x => { try { return decodeURIComponent(x.replace(/\+/g, ' ')); } catch { return x; } });
        const dest = first(p.get('destination') || segs[segs.length - 1] || '');
        const mode = (p.get('travelmode') || '').toLowerCase();
        return 'Directions' + (dest && !dest.startsWith('@') ? ' to ' + dest : '') + (/^(walking|driving|transit|bicycling|two-wheeler)$/.test(mode) ? ` (${mode})` : '');
      }
      const q = first(p.get('query') || p.get('q') || '');
      if (q && !/^place_id:/i.test(q)) return q + ' on Google Maps';
      return 'Open in Google Maps';
    }
    const path = u.pathname.replace(/\/+$/, '');
    const label = host + (path || '');
    return label.length > 48 ? label.slice(0, 47) + '\u2026' : label;
  }

  function parseMarkdown(text) {
    const lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    const blocks = [];
    let para = [];
    let list = null;
    const flushPara = () => {
      if (!para.length) return;
      blocks.push({ type: 'paragraph', inline: parseMarkdownInline(para.join('\n')) });
      para = [];
    };
    const flushList = () => {
      if (!list) return;
      blocks.push({
        type: 'list', ordered: list.ordered, start: list.start,
        items: list.items.map(t => ({ inline: parseMarkdownInline(t) })),
      });
      list = null;
    };
    const flushAll = () => { flushPara(); flushList(); };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let m = MD_FENCE_RE.exec(line);
      if (m) {
        flushAll();
        const marker = m[1];
        const body = [];
        i++;
        while (i < lines.length) {
          const t = lines[i].trim();
          if (t.startsWith(marker) && /^[`~]+$/.test(t)) break;
          body.push(lines[i]); i++;
        }
        blocks.push({ type: 'code', lang: m[2] || '', text: body.join('\n') });
        continue;
      }
      if (!line.trim()) { flushAll(); continue; }
      m = MD_HEADING_RE.exec(line);
      if (m) {
        flushAll();
        blocks.push({ type: 'heading', level: m[1].length, inline: parseMarkdownInline(m[2].trim()) });
        continue;
      }
      m = MD_QUOTE_RE.exec(line);
      if (m) {
        flushAll();
        const q = [m[1]];
        let next;
        while (i + 1 < lines.length && (next = MD_QUOTE_RE.exec(lines[i + 1]))) { q.push(next[1]); i++; }
        blocks.push({ type: 'quote', inline: parseMarkdownInline(q.join('\n')) });
        continue;
      }
      const ul = MD_UL_RE.exec(line);
      const ol = ul ? null : MD_OL_RE.exec(line);
      if (ul || ol) {
        flushPara();
        const ordered = !!ol;
        if (!list || list.ordered !== ordered) {
          flushList();
          list = { ordered, start: ordered ? Number(ol[1]) : 1, items: [] };
        }
        list.items.push(ordered ? ol[2] : ul[1]);
        continue;
      }
      // A loose line under a list is that item wrapping, not a new paragraph.
      if (list) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; }
      para.push(line);
    }
    flushAll();
    return blocks;
  }

  // ---------- assistant: validate one proposed action ----------
  const clampStr = (v, n) => String(v == null ? '' : v).slice(0, n);

  // Sanitizes the model's proposed fields the same way the import path does:
  // only keys the model actually supplied are returned, so an `update` never
  // silently blanks fields it didn't mention. Bad costs/currencies/dates drop.
  //
  // `opts.transcribed` marks fields that were READ OFF A DOCUMENT THE
  // TRAVELLER SUPPLIED (see extractBookings) rather than produced by a model.
  // That is a different kind of claim and it unlocks exactly two fields:
  // `confirmation` and a `booked` status. Both are refused from a model on
  // purpose - see the notes on each below - and neither refusal was about the
  // FIELD being dangerous, it was about a model being able to invent one.
  // Nothing else changes: a transcribed cost is still clamped, a transcribed
  // type must still be a real type, and every value still goes through the
  // same validation. A caller must opt in explicitly; the default is
  // unchanged, so every existing assistant path behaves exactly as before.
  function sanitizeActionFields(raw, opts = {}) {
    const transcribed = opts.transcribed === true;
    const f = {};
    if (typeof raw.type === 'string' && ASSIST_ACTION_TYPES.has(raw.type)) f.type = raw.type;
    // THE ONE BOUNDARY where a model's title becomes app data, so it is the one
    // place the category cleanup belongs. A prefix the app has a category for
    // becomes structured metadata (`meal`); one it does not is dropped from the
    // visible title; anything that is not a category word is left alone. See
    // cleanAssistTitle - "Shopping: Royce' Chocolate" is the failure it exists
    // for, and "teamLab: Borderless" is the title it must not touch.
    // Title, place and cost note are bounded here, not cut to the field: the
    // item builder keeps a shortened copy and moves the whole text into
    // details (app.js keepWholeText), as the bulk agenda import does.
    if (raw.title != null) {
      const written = clampStr(raw.title, DETAILS_MAX).trim();
      const cleaned = cleanAssistTitle(written);
      // A title that was NOTHING but a category word keeps what the model
      // wrote: blanking it would leave a card with no name at all, and the
      // validator below refuses an empty title anyway.
      f.title = cleaned.title || written;
      if (cleaned.meal) f.meal = cleaned.meal;
    }
    // A model may also name the kind directly. Accepted only when it is a key
    // the app actually has (MEAL_META), which is what stops "shopping" - or
    // "__proto__" out of a hand-rolled body - becoming a category.
    if (isMealKind(raw.meal)) f.meal = raw.meal;
    if (raw.location != null) f.location = clampStr(raw.location, DETAILS_MAX).trim();
    if (raw.startDate != null) f.startDate = isIsoDate(raw.startDate) ? raw.startDate : '';
    if (raw.endDate != null) f.endDate = isIsoDate(raw.endDate) ? raw.endDate : '';
    if (raw.startTime != null) f.startTime = /^\d{2}:\d{2}$/.test(raw.startTime) ? raw.startTime : '';
    if (raw.endTime != null) f.endTime = /^\d{2}:\d{2}$/.test(raw.endTime) ? raw.endTime : '';
    // A refund is a fact about a transaction the TRAVELLER made, so only the
    // traveller may enter one. A model-supplied negative is dropped rather than
    // stored: an assistant that can post credits can make any trip look as
    // cheap as it likes, and the number lands in the "Full plan" total with no
    // deliberate act by the person paying. Positive prices are unaffected, and
    // a traveller's own refund on an existing item is never touched (an update
    // reads that back off the item, not off the model).
    // The copy/paste package asks for a guessed price as `estCost`, the field
    // an item stores it in. A model's `cost` was always read as a guess here
    // anyway, so an estCost is the same number under its honest name.
    const priced = (raw.cost == null || raw.cost === '') && raw.estCost != null && raw.estCost !== '';
    const rawCost = priced ? raw.estCost : raw.cost;
    const rawCur = priced ? raw.estCostCurrency : raw.costCurrency;
    if (rawCost != null && rawCost !== '') {
      const parsed = parseMoney(rawCost).value;
      if (parsed != null && parsed >= 0) f.cost = parsed;
      else if (parsed == null) f.cost = null;
    }
    if (rawCur != null && /^[A-Z]{3}$/.test(rawCur)) f.costCurrency = rawCur;
    if (raw.costNote != null) f.costNote = clampStr(raw.costNote, DETAILS_MAX).trim();
    if (raw.details != null) f.details = clampStr(raw.details, DETAILS_MAX).trim();
    if (raw.mapsQuery != null) f.mapsQuery = clampStr(raw.mapsQuery, 200).trim();
    // `confirmation` is deliberately NOT read from a MODEL. A booking reference
    // is a fact only the traveller holds; a model can only guess one, and a
    // guessed code that looks real is worse at a check-in counter than an
    // empty field. An update never touches the traveller's own code either,
    // because the merge below only copies the keys this function returns.
    //
    // Transcribing one off the traveller's own confirmation is the opposite
    // situation: the code is not being invented, it is being copied, and the
    // reader shows the line it was copied from. So it is accepted when, and
    // only when, the caller says the fields were transcribed.
    if (transcribed && raw.confirmation != null) {
      f.confirmation = clampStr(raw.confirmation, 40).trim();
    }
    return f;
  }

  // Booked/cancelled never pass from an AI suggestion: a proposal is always
  // something the traveller still has to act on, so it lands as "to book"
  // unless the model explicitly said "decide" (decide later).
  //
  // A TRANSCRIBED item is not a suggestion. A booking confirmation is evidence
  // that the thing is already booked, so `booked` survives from that source
  // only. `cancelled` still never does: nothing in a confirmation says an item
  // is cancelled, so a reader claiming it would be reading something else.
  function forceProposalStatus(raw, transcribed) {
    if (transcribed && raw === 'booked') return 'booked';
    return raw === 'decide' ? 'decide' : 'to-book';
  }

  // A price the MODEL supplied is a guess, so the display bag carries it as an
  // estimate (estCost) and the card renders it with a tilde, exactly as the
  // accepted item will. But an `update` or a `remove` describes an item that
  // already exists, and its price is the traveller's OWN typed number: passing
  // that through estCost labelled a confirmed $800 as "~$800". So when the bag
  // is an existing item (modelPriced false) the real cost stays in `cost` and
  // only a pre-existing estimate stays an estimate.
  function displayFor(bag, status, mapsQuery, modelPriced = true) {
    const d = {
      title: bag.title || '', startDate: bag.startDate || '', startTime: bag.startTime || '',
      endDate: bag.endDate || '', estCost: null, estCostCurrency: '',
      mapsQuery: mapsQuery || '', status,
      // The category, as METADATA. The title used to carry it ("Drinks: Above
      // Eleven") and now does not - the venue's own name is the title, exactly
      // as it is on the itinerary row the card becomes - so the card renders
      // the kind beside the date and time instead, where the row shows its
      // icon. Losing it entirely would make a single drinks card unreadable as
      // a drinks card.
      meal: isMealKind(bag.meal) ? bag.meal : '',
    };
    if (modelPriced) {
      d.estCost = bag.cost != null ? bag.cost : null;
      d.estCostCurrency = bag.costCurrency || '';
      return d;
    }
    if (bag.cost != null && bag.cost !== '') {
      d.cost = bag.cost;
      d.costCurrency = bag.costCurrency || '';
    }
    if (bag.estCost != null && bag.estCost !== '') {
      d.estCost = bag.estCost;
      d.estCostCurrency = bag.estCostCurrency || '';
    }
    return d;
  }

  /**
   * The item this proposal would duplicate: same title (case-insensitive,
   * trimmed), same date, same clock time. Deliberately exact rather than fuzzy
   * - "Lunch" twice on one day at different hours is two lunches, and a near
   * match that guessed wrong would put a wrong warning on a good suggestion.
   * Cancelled items do not count: re-suggesting something you dropped is a
   * fresh suggestion.
   */
  function duplicateOfExisting(fields, items) {
    const title = String((fields && fields.title) || '').trim().toLowerCase();
    if (!title || !isIsoDate(fields.startDate)) return null;
    const time = String(fields.startTime || '');
    return (items || []).find(it => it && it.status !== 'cancelled'
      && String(it.title || '').trim().toLowerCase() === title
      && it.startDate === fields.startDate
      && String(it.startTime || '') === time) || null;
  }

  function validateTripAction(action, trip) {
    if (!action || typeof action !== 'object') return { ok: false, reason: 'This is not a valid action.' };
    const op = action.op;
    const items = (trip && Array.isArray(trip.items)) ? trip.items : [];

    if (op === 'add') {
      const item = action.item;
      if (!item || typeof item !== 'object') return { ok: false, reason: 'This add has no item details.' };
      const title = typeof item.title === 'string' ? item.title.trim() : '';
      if (!title) return { ok: false, reason: 'This add is missing a title.' };
      if (!ASSIST_ACTION_TYPES.has(item.type)) return { ok: false, reason: 'This add has an unknown type. Use flight, transport, local, activity, stay or note.' };
      if (!isIsoDate(item.startDate)) return { ok: false, reason: 'This add needs a valid start date (YYYY-MM-DD).' };
      if (item.type === 'stay') {
        if (!isIsoDate(item.endDate) || diffDays(item.startDate, item.endDate) <= 0) {
          return { ok: false, reason: 'A stay needs a check-out date after the check-in date.' };
        }
      } else if (item.endDate != null && item.endDate !== '') {
        if (!isIsoDate(item.endDate)) return { ok: false, reason: 'The end date is not a valid date.' };
        if (diffDays(item.startDate, item.endDate) < 0) return { ok: false, reason: 'The end date is before the start date.' };
      }
      // Only an action that says so carries transcription provenance, and
      // only the document reader sets it (see importBookingText in app.js).
      const transcribed = action.source === 'document';
      const status = forceProposalStatus(item.status, transcribed);
      const fields = sanitizeActionFields(item, { transcribed });
      // A transcribed price lands in `cost` (proposalToItem), so the card shows
      // it as the booked amount it becomes, not as a "~" guess.
      const proposal = { op: 'add', status, fields, display: displayFor(fields, status, fields.mapsQuery, !transcribed) };
      // The model is given the trip and still re-suggests what is on it, most
      // often when the traveller asks a second time. The add is not refused -
      // two dinners at the same place on the same night is a thing a person may
      // genuinely want, and refusing would be the app overruling them - but the
      // card says so, because "Add to trip" on something already added is the
      // one thing the card cannot show by itself.
      const dup = duplicateOfExisting(fields, items);
      if (dup) proposal.duplicateOf = dup.id;
      // What the AI agenda import would hold back (a clash with a stay or a
      // leg, a date outside the trip): the card says it and the add asks
      // first. A booking read from a document is the traveller's own fact,
      // not an AI suggestion, so the booking reader is not gated by it.
      if (!transcribed) {
        const stats = tripStats({ items });
        const range = isIsoDate(stats.start) && isIsoDate(stats.end) ? { start: stats.start, end: stats.end } : null;
        const clash = agendaClash(items.filter(it => it && it.status !== 'cancelled'), fields);
        const held = [clash ? clash.reason : '', agendaOutside(range, fields)].filter(Boolean);
        if (held.length) proposal.held = held;
      }
      // Carried so the item builder can tell a transcribed fact from a model's
      // guess: a price printed on a confirmation the traveller paid belongs in
      // `cost`, not in the estimate bag.
      if (transcribed) proposal.transcribed = true;
      // Alternative sets: the model has put the group on the action in some
      // replies and on the item in others, so accept either. Absent group means
      // a plain single proposal, exactly as before.
      const group = clampStr(action.group != null ? action.group : item.group, 60).trim();
      if (group) proposal.group = group;
      return { ok: true, proposal };
    }

    if (op === 'update' || op === 'remove') {
      const match = action.match || {};
      const id = match.id != null && String(match.id).trim() !== '' ? String(match.id) : '';
      const title = match.title != null && String(match.title).trim() !== '' ? String(match.title).trim() : '';
      if (!id && !title) return { ok: false, reason: 'An update or remove needs an id or a title to match.' };
      let found = id ? items.filter(it => it.id === id) : [];
      if (!found.length && title) {
        const t = title.toLowerCase();
        found = items.filter(it => (it.title || '').trim().toLowerCase() === t);
      }
      if (!found.length) return { ok: false, reason: 'No matching item found.' };
      if (found.length > 1) return { ok: false, reason: 'Multiple items match, name it more specifically.' };
      const target = found[0];

      if (op === 'remove') {
        return { ok: true, proposal: { op: 'remove', targetId: target.id, status: target.status, display: displayFor(target, target.status, '', false) } };
      }
      const raw = action.set || action.item || {};
      // AN UPDATE NEVER CHANGES STATUS. Whether something is booked is a fact
      // about what the traveller has done in the world, not a field a model can
      // observe: it cannot confirm a reservation, and it must not un-confirm
      // one. Running a model-supplied status through forceProposalStatus was
      // still a write - that function can never return 'booked', so an update
      // that so much as mentioned status demoted a Booked flight (and its
      // money) to "To book" over a change of address. Silence was already
      // handled; naming it is now handled the same way. forceProposalStatus
      // stays for ADDs, where it stops a model claiming a booking it invented.
      const status = target.status;
      const fields = sanitizeActionFields(raw);
      const merged = { ...target, ...fields };
      const display = displayFor(merged, status, fields.mapsQuery, 'cost' in fields);
      return { ok: true, proposal: { op: 'update', targetId: target.id, status, fields, display } };
    }

    return { ok: false, reason: 'Unknown operation. Use add, update or remove.' };
  }

  // ---------- bulk approval of assistant proposals ----------
  // A reply can hold a hundred proposals, and pressing each card's own button
  // a hundred times is not a review. A batch may apply only what one card
  // could apply with no question asked, and only on items an AI agenda is
  // already allowed to replace (isReplaceableAgendaItem: unbooked activities,
  // local legs and notes with no confirmation code). Everything else keeps its
  // own card and its own button, and says why.
  const BULK_TYPE_WORDS = { flight: 'a flight', stay: 'a stay', transport: 'a transport leg' };
  const hasPaymentFacts = it => (it.cost != null && it.cost !== '')
    || !!String(it.payment || '').trim() || !!String(it.paidBy || '').trim()
    || (!!it.splitAmounts && typeof it.splitAmounts === 'object' && Object.keys(it.splitAmounts).length > 0);
  const bulkTypeWord = t => BULK_TYPE_WORDS[t] || `a ${t || 'item'}`;

  /**
   * Why `p` (a validateTripAction proposal) has to be applied from its own
   * card, or '' when a batch may apply it. Reasons are sentence fragments
   * ("it is booked") for "Review on its own: ...".
   */
  function proposalAttention(p, trip) {
    const items = (trip && Array.isArray(trip.items)) ? trip.items : [];
    if (!p) return 'it is not a valid change';
    if (p.op === 'add') {
      const f = p.fields || {};
      if (p.duplicateOf) return 'it is already on your plan at this time';
      if (p.held && p.held.length) return `it ${p.held.join(' and ')}`;
      if (!AGENDA_REPLACEABLE_TYPES.includes(f.type)) return `it adds ${bulkTypeWord(f.type)}`;
      if (p.transcribed && (String(f.confirmation || '').trim() || f.cost != null || p.status === 'booked')) {
        return 'it carries booking details read from a document';
      }
      return '';
    }
    const target = items.find(it => it && it.id === p.targetId);
    if (!target) return 'its item is no longer on the trip';
    if (!AGENDA_REPLACEABLE_TYPES.includes(target.type)) return `it changes ${bulkTypeWord(target.type)}`;
    if (target.status === 'booked') return 'its item is booked';
    if (target.status === 'cancelled') return 'its item is cancelled';
    if (!AGENDA_REPLACEABLE_STATUSES.includes(target.status || 'to-book')) return 'its item has an unknown status';
    if (String(target.confirmation || '').trim()) return 'its item has a confirmation number';
    if (p.op === 'update' && p.fields && p.fields.type !== undefined && !AGENDA_REPLACEABLE_TYPES.includes(p.fields.type)) {
      return `it turns the item into ${bulkTypeWord(p.fields.type)}`;
    }
    // An update cannot reach a price (validateTripAction routes a model's
    // number to the estimate), but a removal takes the price with it.
    if (p.op === 'remove' && hasPaymentFacts(target)) return 'its item has a price or payment details';
    return '';
  }

  // What the card showed as "before" for the fields this change writes, so a
  // batch (and the card's own button) can tell that the item has changed since
  // and refuse rather than overwrite the newer text. A removal compares every
  // field the traveller can edit: deleting an item edited after the suggestion
  // was made would throw that edit away unseen.
  const BASE_KEYS_FOR = {
    cost: ['estCost', 'estCostCurrency'], costCurrency: ['estCostCurrency'],
    title: ['title', 'meal'], type: ['type', 'meal'],
  };
  const REMOVE_BASE_KEYS = ['type', 'title', 'location', 'startDate', 'endDate', 'startTime', 'endTime', 'status',
    'details', 'mapsQuery', 'meal', 'cost', 'costCurrency', 'costNote', 'estCost', 'estCostCurrency',
    'confirmation', 'bookBy', 'payment', 'paidBy'];
  function proposalBase(target, p) {
    if (!target || !p || (p.op !== 'update' && p.op !== 'remove')) return '';
    const keys = p.op === 'remove' ? REMOVE_BASE_KEYS
      : [...new Set(Object.keys(p.fields || {}).flatMap(k => BASE_KEYS_FOR[k] || [k]))].sort();
    return JSON.stringify(keys.map(k => [k, target[k] === undefined || target[k] === '' ? null : target[k]]));
  }

  const bulkAddKey = f => [f.type, String(f.title || '').trim().toLowerCase(), f.startDate || '', f.startTime || ''].join('|');

  /**
   * Sort a batch of proposals against the trip as it is NOW. `entries` are
   * `{ id, action, base }` (base: proposalBase as the card showed it, or '').
   * Every entry lands in exactly one list:
   *   apply     - `{ id, proposal }`, safe to write together
   *   stale     - no longer valid against the trip, or its item changed since
   *   conflicts - two or more entries change the same item, or add the same
   *               thing: NONE of them is applied, so neither silently wins
   *   attention - valid, but needs its own card (proposalAttention)
   */
  function planProposalBatch(entries, trip) {
    const items = (trip && Array.isArray(trip.items)) ? trip.items : [];
    const out = { apply: [], stale: [], conflicts: [], attention: [] };
    const valid = [];
    for (const e of entries || []) {
      const res = validateTripAction(e.action, trip);
      if (!res.ok) { out.stale.push({ id: e.id, reason: 'it no longer matches the trip' }); continue; }
      const p = res.proposal;
      if (e.base && proposalBase(items.find(it => it && it.id === p.targetId), p) !== e.base) {
        out.stale.push({ id: e.id, reason: 'its item changed after this suggestion was made' });
        continue;
      }
      valid.push({ id: e.id, p });
    }
    const keyOf = v => (v.p.op === 'add' ? 'add:' + bulkAddKey(v.p.fields || {}) : 'item:' + v.p.targetId);
    const seen = new Map();
    for (const v of valid) seen.set(keyOf(v), (seen.get(keyOf(v)) || 0) + 1);
    for (const v of valid) {
      if (seen.get(keyOf(v)) > 1) {
        out.conflicts.push({ id: v.id, reason: v.p.op === 'add'
          ? 'the same addition appears more than once in this batch'
          : 'another change in this batch also changes or removes this item' });
        continue;
      }
      const why = proposalAttention(v.p, trip);
      if (why) out.attention.push({ id: v.id, reason: why, proposal: v.p });
      else out.apply.push({ id: v.id, proposal: v.p });
    }
    return out;
  }

  // The fields an update card shows as before -> after, in reading order. The
  // estimate is shown because that is where a model's price lands; status,
  // confirmation and payment are absent because an update cannot write them.
  const DIFF_FIELDS = ['type', 'meal', 'title', 'location', 'startDate', 'startTime', 'endDate', 'endTime',
    'estCost', 'estCostCurrency', 'costNote', 'mapsQuery', 'details'];
  const diffText = v => (v == null ? '' : String(v));
  function itemFieldChanges(before, after) {
    const a = before || {}, b = after || {};
    return DIFF_FIELDS.filter(k => diffText(a[k]) !== diffText(b[k]))
      .map(k => ({ field: k, before: diffText(a[k]), after: diffText(b[k]) }));
  }

  // Word-level diff of two texts as `{ op: 'same'|'del'|'ins', text }` runs,
  // whitespace kept, so joining the 'same'+'del' runs gives `a` back and the
  // 'same'+'ins' runs give `b`. The common head and tail are cut first, which
  // is all a typical edit (one reference removed from a paragraph) needs; the
  // middle is an LCS, bounded so a rewritten 5,000-character note costs a
  // whole-middle replace instead of a 25-million-cell table.
  const DIFF_LCS_MAX = 250000;
  function wordDiff(a, b) {
    const ta = String(a == null ? '' : a).match(/\s+|[^\s]+/g) || [];
    const tb = String(b == null ? '' : b).match(/\s+|[^\s]+/g) || [];
    let head = 0;
    while (head < ta.length && head < tb.length && ta[head] === tb[head]) head++;
    let tail = 0;
    while (tail < ta.length - head && tail < tb.length - head
      && ta[ta.length - 1 - tail] === tb[tb.length - 1 - tail]) tail++;
    const ma = ta.slice(head, ta.length - tail), mb = tb.slice(head, tb.length - tail);
    const ops = [];
    const push = (op, text) => {
      if (!text) return;
      const last = ops[ops.length - 1];
      if (last && last.op === op) last.text += text; else ops.push({ op, text });
    };
    push('same', ta.slice(0, head).join(''));
    if (ma.length * mb.length > DIFF_LCS_MAX) {
      push('del', ma.join(''));
      push('ins', mb.join(''));
    } else {
      const n = ma.length, m = mb.length;
      const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
      for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) L[i][j] = ma[i] === mb[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      }
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (ma[i] === mb[j]) { push('same', ma[i]); i++; j++; }
        else if (L[i + 1][j] >= L[i][j + 1]) { push('del', ma[i]); i++; }
        else { push('ins', mb[j]); j++; }
      }
      while (i < n) push('del', ma[i++]);
      while (j < m) push('ins', mb[j++]);
    }
    push('same', ta.slice(ta.length - tail).join(''));
    // A word with punctuation stuck to it ("min (REF)." becoming "min.") is
    // one token, so the token diff would strike all of it. A replaced run
    // gives its shared characters back to the unchanged text, leaving only
    // what actually went (" (REF)") marked.
    const out = [];
    const add = (op, text) => {
      if (!text) return;
      const last = out[out.length - 1];
      if (last && last.op === op) last.text += text; else out.push({ op, text });
    };
    const high = c => c >= 0xd800 && c <= 0xdbff;
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i], n = ops[i + 1];
      if (o.op !== 'del' || !n || n.op !== 'ins') { add(o.op, o.text); continue; }
      const x = o.text, y = n.text;
      let p = 0;
      while (p < x.length && p < y.length && x[p] === y[p]) p++;
      if (p && high(x.charCodeAt(p - 1))) p--;
      let q = 0;
      while (q < x.length - p && q < y.length - p && x[x.length - 1 - q] === y[y.length - 1 - q]) q++;
      if (q && high(x.charCodeAt(x.length - 1 - q))) q--;
      add('same', x.slice(0, p));
      add('del', x.slice(p, x.length - q));
      add('ins', y.slice(p, y.length - q));
      add('same', x.slice(x.length - q));
      i++;
    }
    return out;
  }

  // The diff a card can show: an unchanged run longer than `ctx` words on each
  // side of a change keeps only those words, with an ellipsis where text was
  // left out, so the one removed reference in a long note sits in view.
  function diffExcerpt(ops, ctx = 8) {
    const words = s => s.match(/\s+|[^\s]+/g) || [];
    const keep = (toks, n, fromEnd) => {
      let seen = 0, k = fromEnd ? toks.length : 0;
      if (fromEnd) { while (k > 0 && seen < n) { k--; if (/\S/.test(toks[k])) seen++; } return toks.slice(k).join(''); }
      while (k < toks.length && seen < n) { if (/\S/.test(toks[k])) seen++; k++; }
      return toks.slice(0, k).join('');
    };
    return ops.map((o, i) => {
      if (o.op !== 'same') return o;
      const toks = words(o.text);
      const count = toks.filter(t => /\S/.test(t)).length;
      const first = i === 0, last = i === ops.length - 1;
      if (first && last) return o;
      if (first) return count > ctx ? { op: 'same', text: '… ' + keep(toks, ctx, true).trimStart(), elided: true } : o;
      if (last) return count > ctx ? { op: 'same', text: keep(toks, ctx, false).trimEnd() + ' …', elided: true } : o;
      if (count <= ctx * 2) return o;
      return { op: 'same', text: keep(toks, ctx, false).trimEnd() + ' … ' + keep(toks, ctx, true).trimStart(), elided: true };
    });
  }

  // ---------- assistant: prompt builders ----------
  const ASSIST_SCHEMA = 'Each item has: type (one of flight, transport, local, activity, stay, note), '
    + 'title, location, startDate (YYYY-MM-DD), startTime (HH:MM, 24h), endDate (YYYY-MM-DD, '
    + 'the check-out date for a stay or the arrival date for an overnight leg), endTime (HH:MM), '
    + 'cost (a number), costCurrency (a 3-letter code like USD), details, and mapsQuery '
    + '(the name of one specific venue plus its city, opened on Google Maps so the traveller '
    + 'can verify hours, prices and reviews).';

  const ASSIST_CONTRACT = 'When you want to add, change or remove items, include a JSON object '
    + 'in a ```json fenced block shaped exactly like '
    + '{"tripActions":[{"op":"add","item":{...}},{"op":"update","match":{"title":"..."},"set":{...}},'
    + '{"op":"remove","match":{"title":"..."}}]}. '
    + 'Use op "add" with a full item, optionally with a "group" string next to "op" when the add is '
    + 'one of several alternatives for the same slot, "update" with a match (by id or exact title) and the fields to set, '
    + 'or "remove" with a match. Never set status to booked or cancelled. '
    + 'Never introduce a slot type the traveller did not request. '
    + 'Write your normal explanation as plain prose around the JSON block.';

  // The importable agenda's contract: adds only. The general contract above
  // also offers update, remove and a "group" for alternatives, which the
  // agenda request then forbids two paragraphs later (found 2026-11-30); a
  // reply that follows the first instruction leaves the one-press import.
  const ASSIST_CONTRACT_AGENDA = 'Put every item in a ```json fenced block as {"tripActions":[{"op":"add","item":{...}}, ...]}: '
    + 'op "add" with a full item for every stop, and no "update", "remove" or "group". '
    + 'Never set status to booked or cancelled. '
    + 'Never introduce a slot type the traveller did not request. '
    + 'Write your normal explanation as plain prose around the JSON block.';

  // Fed to ALL THREE tiers from this one place, including the copy/paste package
  // handed to an external AI, so one edit covers every path a model reads.
  //
  // The entry-requirements clause is not decoration. Without it the model
  // answers "do I need a visa for Japan on a Korean passport?" fluently,
  // unhedged and ungrounded, and a traveller who believes it either buys an
  // authorization they do not need or, worse, is told they need nothing when
  // they do. It is the same class of harm the visa dialog's own confidence gate
  // exists to prevent, so the wording is deliberately absolute: refuse, then
  // point at the government source.
  const ASSIST_HONESTY = 'You cannot check live reviews, prices or availability. For anything you '
    + 'suggest, include a mapsQuery so the traveller can open Google Maps and verify hours, prices '
    + 'and reviews themselves. '
    + 'NEVER state entry requirements as fact. That includes visas, visa-free days, eTA or ESTA style '
    + 'authorizations, passport validity rules, onward-ticket rules, vaccination or health entry rules, '
    + 'international driving permits, and customs or currency limits. These change without notice, differ '
    + 'by nationality, and can differ again for a transit or a layover, and you have no way to check them. '
    + 'ONLY IF the traveller asks about one of them in their CURRENT message, say plainly that you cannot '
    + "confirm it and that they must check the destination government's official immigration site or its "
    + 'embassy for their own nationality before booking. Never guess, never quote a number of visa-free '
    + 'days, and never reassure them that nothing is required. '
    // The disclaimer used to arrive uninvited. The rule above reads as an
    // instruction to DELIVER a paragraph rather than a limit on what may be
    // asserted, and the model discharged it on turns that never mentioned the
    // subject: a "plan my day in Krabi" answer came back carrying "Regarding
    // your question about entry requirements, I cannot confirm visa, passport
    // or health-related entry rules for Thailand..." next to the restaurants
    // (owner report, 2026-09-05). Answer the message in front of you.
    + 'This is a limit on what you may ASSERT, not a disclaimer to volunteer. If the traveller has not '
    + 'raised entry requirements in their current message, do not mention visas, passports, vaccinations '
    + 'or entry rules at all, and never open a reply by referring to a question they did not ask. '
    + 'Earlier turns in this conversation are context for the CURRENT request only: never continue, '
    + 're-answer or append a previous topic to a new one.';

  // The agenda rules exist because of real failures in production replies: one
  // fat "New Year's Eve in Tokyo" item with the whole timetable stuffed into
  // details, meals dropped to two of three, no way home at night, and restaurant
  // names in the prose that no action ever created.
  const ASSIST_AGENDA = 'When you plan a day, emit ONE add action per agenda entry, each with its '
    + 'own startTime (and endTime where it helps). Never pack a timetable into a single item. '
    + 'WRONG: one activity titled "New Year\'s Eve in Tokyo" whose details read '
    + '"09:30 Breakfast. 10:15-12:00 Hie Shrine. 12:30-14:00 Lunch...". That is a broken answer: '
    + 'the traveller cannot move, cost or book any of those separately. '
    + 'RIGHT: a separate add action for breakfast, for Hie Shrine, for lunch, and so on. '
    + 'Plan exactly the slots the traveller asked for: never drop one they asked for, and never '
    + 'add one they did not. If they ask for breakfast and nothing else, the day has breakfast '
    + 'and no lunch, no dinner, no drinks and no activities. '
    + 'If the traveller gave a time to be back, add one local action per planned day titled '
    + '"Return to hotel" with a startTime no later than that time (type "local", never "transport": '
    + 'the ride home is inside the city and does not move the trip anywhere). '
    + 'Every venue you name in your prose must have a matching add action carrying a mapsQuery. '
    + 'Never name a restaurant, bar or sight in prose without the action that puts it on the trip.';

  // Every example below is a real mapsQuery from a production reply that sent
  // the traveller to the wrong place: a category cannot resolve to a venue, so
  // Google Maps lands wherever it likes and the "Verify" link lies.
  const ASSIST_MAPSQUERY = 'A mapsQuery must be the SPECIFIC, searchable name of ONE real venue '
    + 'plus its city or neighbourhood. Never a category, a cuisine, a meal, an area or a '
    + 'description: those cannot resolve to a place, so the traveller is sent somewhere you did '
    + 'not mean. '
    + 'WRONG: "Roppongi sushi restaurants". RIGHT: "Sukiyabashi Jiro Roppongi Tokyo". '
    + 'WRONG: "Breakfast near Akasaka Tokyo". RIGHT: "Bricolage Bread & Co Roppongi Tokyo". '
    + 'WRONG: mapsQuery "Shibuya Crossing Tokyo" on an item titled "New Year\'s Eve in Tokyo"; '
    + 'the item must be split per venue and each part carries the venue it is actually about. '
    + 'A "Return to hotel" action carries the actual hotel name taken from the trip JSON, for '
    + 'example "Hotel Okura Tokyo", never "hotel", "our hotel" or "back to the hotel". '
    + 'If an item has no single place (a travel leg, a note, a reminder), omit mapsQuery '
    + 'entirely. No link is better than a link to the wrong place.';

  // Defence-in-depth ONLY. The app verifies every timed suggestion against the
  // venue's Google opening hours deterministically (hoursVerdict) and marks the
  // closed ones; this paragraph exists so the model wastes fewer slots on
  // venues the check will flag, not because its knowledge of hours is trusted.
  // The 23:00-drinks-at-a-23:00-closing-bar failure is the shape it names.
  const ASSIST_HOURS = 'Think about opening hours and days. Never schedule a venue at or after the '
    + 'time it closes, and not before it opens: a start time equal to the closing time IS closed, '
    + 'because arriving as the staff lock up is not a visit. Mind the day of the week too - many '
    + 'museums close one weekday, many restaurants close between lunch and dinner, and bars often '
    + 'open only in the evening. For a late slot prefer venues known to stay open late. The app '
    + 'independently checks every timed suggestion against the venue\'s Google Maps opening hours '
    + 'for that exact date and visibly flags any that would be closed, so a suggestion at a closed '
    + 'hour is a wasted slot, never a harmless guess.';

  // HOW an alternative set is expressed is a permanent contract (the pick-one
  // card is built on the shared group id). HOW MANY candidates there are is
  // not: it belongs to whoever is asking. Conflating the two is exactly the bug
  // this split fixes - the guided picker's "exactly 3" lived in the SYSTEM
  // prompt, so it applied to every free-form turn of every conversation, and
  // the assistant answered "give me 5 options" with "my instructions require
  // exactly 3". The mechanic below ships in both modes; the counts do not.
  const ASSIST_GROUPS_MECHANIC = 'When you offer several alternatives for the SAME slot, give every '
    + 'candidate of that slot the same "group" value on its action, for example '
    + '{"op":"add","group":"dinner-2026-12-31","item":{...}}, so the traveller picks one of them. '
    + 'Use a distinct group per slot ("breakfast-2026-12-31", "lunch-2026-12-31", '
    + '"drinks-2026-12-31") and never reuse one group id across two different slots. '
    + 'Transport, local hops, stays and notes are NEVER grouped: each of those is a single proposal.';

  // GUIDED "Plan my day" only. The picker's own request text already asks for
  // these counts in words ("give me 3 options for each one"); this is the same
  // contract stated to the model as a rule so a busy day cannot quietly drop to
  // two dinners. It must never be sent on a free-form turn.
  const PLAN_MEAL_OPTIONS = 3;
  const PLAN_ACTIVITY_OPTIONS = 2;
  const ASSIST_OPTIONS_PLAN = 'For each meal slot and each drinks slot the traveller asked for (and only '
    + `those), propose EXACTLY ${PLAN_MEAL_OPTIONS} candidates grouped as above, so the traveller picks one of them. `
    + `For every OTHER activity you suggest (a sight, a museum, a walk, a tour), propose EXACTLY ${PLAN_ACTIVITY_OPTIONS} `
    + 'candidates for that one slot, grouped the same way under a group id of their own, for '
    + 'example "activity-2026-12-31-morning": one slot, two options, the traveller picks one. '
    // A preamble promising a plan and then nothing is worse than an error,
    // because the sentence claims the work was done. The app repairs it with
    // one follow-up turn; this line is the cheaper half of the defence. See
    // planReplyIncomplete for what is and is not known about how often the
    // model actually does this.
    + 'The tripActions block is NOT optional on a planning request. Never answer one with prose '
    + 'alone: if you describe a day, every item you describe must arrive as an add action in the '
    + 'fenced JSON block. A paragraph promising a plan with no block behind it is a failed answer.';

  // FREE-FORM chat only, and deliberately WITHOUT a number in it. An earlier
  // version of this capped chat at 8 per slot, which just replaced one
  // arbitrary product rule ("exactly 3") with a slightly larger one: a
  // traveller who asks for ten restaurants is not doing anything the app cannot
  // render, and being told "8 is the most I can show" is the same unexplained
  // refusal in a different costume.
  //
  // There IS a real ceiling, but it is a reply-size one, not a count: a Gemini
  // turn is capped at GENERATION_CONFIG.maxOutputTokens (netlify/functions/
  // tp-assist.mjs) and the ```json block sits at the END of the answer, so
  // overrunning it truncates exactly the part that becomes the cards. That is
  // handled where it actually lives - the server appends TRUNCATION_NOTE when
  // Gemini reports MAX_TOKENS - and stated here as the graceful degradation the
  // model should choose FIRST: cover what fits, say how much, offer the rest.
  // Splitting an answer is a much better failure than silently losing its tail.
  const ASSIST_OPTIONS_CHAT = 'How MANY options to offer is the traveller\'s call, never a fixed rule of yours. '
    + 'If they ask for a number ("give me 5 options", "show me 8 restaurants", "give me 10"), give exactly that many. '
    + 'If they ask for "more options", "other options" or "everything from my list that fits", give more than you gave '
    + 'last time and do not repeat what you already offered. '
    + `If they name no number at all, ${PLAN_MEAL_OPTIONS} candidates for a meal or drinks slot and ${PLAN_ACTIVITY_OPTIONS} for any other activity is a sensible default. `
    + 'You have no maximum and no minimum, so NEVER tell the traveller that your instructions fix, cap or require a '
    + 'particular number of options. '
    + 'The one real limit is that a single reply has to be complete: the fenced JSON block must be finished, because a '
    + 'cut-off answer loses the suggestions rather than shortening them. If what they asked for is genuinely too much '
    + 'for one answer, give as many as you can fully write out, say plainly how many that is, and offer to continue in '
    + 'the next message. Never silently drop the rest, and never refuse the request outright.';

  // The item types are the app's storage schema and cannot grow beyond these
  // six, so meals and drinks ride on `activity` with the kind spelled out in
  // the title prefix. The transport/local split is what keeps the night-coverage
  // and continuity warnings honest: only a between-cities leg can stand in for a
  // hotel or explain a change of city.
  const ASSIST_KINDS = 'The type field is limited to flight, transport, local, activity, stay and note, '
    + 'and never anything else. Use "transport" for travel BETWEEN cities (a train, bus, ferry or car '
    + 'leg from one city to the next) and "local" for getting around WITHIN one city (a metro hop, '
    + 'a taxi across town, the ride back to the hotel). '
    + 'Meals and drinks are type "activity". Carry the kind in the title '
    + 'as one of these literal prefixes: ' + ASSIST_MEAL_PREFIXES.map(p => `"${p}"`).join(', ') + ' '
    + 'followed by the venue name, for example "Dinner: Narisawa". '
    // The 2026-08-27 failure: asked for chocolate shops, the model generalised
    // the four prefixes above into a category system of its own and titled
    // every suggestion "Shopping: <venue>". There is no shopping category in
    // this app, so the words were decoration in front of the real name - and
    // they travelled into the Google Maps query, where "shopping" is a word no
    // business is called. The app now strips an invented prefix at the
    // boundary; this paragraph stops it being written in the first place.
    + `Those ${ASSIST_MEAL_PREFIXES.length} are the ONLY title prefixes that exist. Never invent another one. `
    + 'Do NOT write "Shopping: ", "Entertainment: ", "Activity: ", "Sightseeing: ", "Museum: ", '
    + '"Morning: " or any other category label in front of a title. '
    + 'Everything that is not one of those four meals is titled with the place or activity name '
    + 'ALONE. WRONG: "Shopping: Mary\'s Chocolate Shinjuku". RIGHT: "Mary\'s Chocolate Shinjuku". '
    + 'A snack, a dessert or a coffee stop that is not one of the four named meals is still just '
    + 'the venue name as the title; the app files it under its own categories.';

  // WHAT THE MODEL MAY ASSERT ABOUT A REAL PLACE, and what it must leave to
  // the app. Added 2026-08-27 after a reply whose three recommendations came
  // with a rating, a distance and a Maps link, one of which pointed 809 km
  // away. The model is a good source for WHICH place to consider and a bad one
  // for every fact about it: it cannot look one up, and a wrong fact wearing
  // the app's own chip styling is indistinguishable from a right one.
  //
  // The corresponding half of the deal is that the app now RESOLVES every
  // suggestion deterministically (tp-places -> a verified Google place ID,
  // coordinates, rating, hours), so nothing is lost by the model staying quiet
  // about the facts: they arrive anyway, and they arrive correct.
  const ASSIST_PLACE_FACTS = 'The app resolves every place you name against the Google Places API '
    + 'itself and renders the rating, the review count, the opening hours, the distance and the '
    + 'Google Maps link from what it gets back. So do not produce any of those yourself: never '
    + 'state a star rating or a number of reviews, never state opening or closing times as fact, '
    + 'never write a Google Maps URL, a place ID or a set of coordinates, and never claim a place '
    + 'is highly rated or popular as though you had checked. '
    + 'What the app needs from you instead is enough GEOGRAPHY to resolve the place without '
    + 'ambiguity, because many venues are chains: set "location" to the CITY the place is in '
    + '(just the city, for example "Tokyo" or "Kyoto"), and make mapsQuery name the specific '
    + 'branch plus its neighbourhood or landmark and that same city, for example '
    + '"Royce Chocolate Tokyo Station Marunouchi Tokyo" rather than "Royce Chocolate". '
    + 'If a place you have in mind cannot be pinned down to one branch in one city, suggest a '
    + 'different place you can name precisely rather than a vague one. '
    // The app REPLACES a suggestion it cannot verify with a real one it finds
    // itself, and to do that it needs the search words - which is the one part
    // of discovery a model is genuinely good at. Turning "somewhere for nama
    // chocolate" into "nama chocolate" is a language task; knowing which shops
    // exist is not.
    + 'When the traveller asks you to FIND or RECOMMEND places (rather than naming one '
    + 'themselves), add a "discovery" object next to "op" on the first add action, shaped '
    + '{"discovery":{"query":"nama chocolate","count":3}}: `query` is the few words you would '
    + 'type into a maps search for this kind of place (no city, no "best", no verbs), and '
    + '`count` is how many they asked for. The app verifies every place you name against '
    + 'Google Maps and, when one cannot be confirmed, uses that query to find a real '
    + 'replacement, so a suggestion it cannot verify is dropped rather than shown.';

  // The app is not the model. It holds cached coordinates for the trip's places
  // and draws a straight-line distance chip on every suggestion card it renders,
  // which is why "I do not have access to live GPS or real-time traffic data, so
  // I cannot calculate or display the specific travel distance" was both true of
  // the model and wrong about the product it was answering inside: the number
  // was already on screen, and the sentence talked the traveller out of reading
  // it. The other half of the rule matters just as much - knowing the card
  // carries a figure is not permission to invent one in prose.
  const ASSIST_DISTANCE = 'This app measures distance itself. Every venue you suggest is rendered on a '
    + 'card that already shows how far it is from where the traveller is starting, in km and miles, '
    + "computed from the app's own stored coordinates for those places. So NEVER say that you cannot "
    + 'give distances, and never explain that you lack GPS, live traffic, maps or location access: '
    + 'the traveller can see the figure. '
    + 'What you must not do is invent one. Do not state a distance, a walking time, a driving time, a '
    + 'fare or a journey time as a fact in your prose unless it is given to you above. Describe '
    + 'proximity only in words you can support from what you know of the city ("in Sukhumvit, close '
    + 'to your hotel", "the other side of the river"), and let the card carry the number.';

  // The origin is the fact a "which of these is most convenient" question turns
  // on, and the model had no way to know it: the trip JSON says where the
  // traveller sleeps but not where they are standing at 8pm on the day being
  // planned. This is the same origin the cards are measured from, so the prose
  // and the chips can never disagree about where the day starts.
  const ORIGIN_WHY = {
    stay: 'the place they are booked into that night',
    arrival: 'where they arrive that day',
    item: 'the last thing already on their plan before then',
    city: 'the city they are in that day',
  };
  function assistOriginNote(origin) {
    const o = origin && typeof origin === 'object' ? origin : null;
    const label = o ? String(o.label == null ? '' : o.label).trim() : '';
    if (!label) return '';
    const why = ORIGIN_WHY[o.source] || 'where they are that day';
    const city = String(o.city == null ? '' : o.city).trim();
    const when = isIsoDate(o.date) ? ` on ${o.date}` : '';
    return `The traveller is based${when} at ${label}${city && city !== label ? ` in ${city}` : ''} - ${why}. `
      + 'Measure convenience from there: prefer places that are genuinely near it, or near whatever you '
      + 'have already suggested earlier the same day, and say which one you are treating as the starting point. '
      + 'Each card is then measured from wherever the traveller will actually be at that hour, which is this '
      + 'place unless something you suggested earlier that day has moved them.';
  }

  // Guided "Plan my day" and free-form chat differ in exactly one paragraph, and
  // the default is `chat`: an unknown or missing mode must never inherit the
  // picker's fixed counts, which is the failure this whole split exists to stop.
  function assistOptionRules(mode) {
    return mode === 'plan' ? ASSIST_OPTIONS_PLAN : ASSIST_OPTIONS_CHAT;
  }

  // COPY/PASTE ONLY: what the paste box imports, stated from the SAME
  // constants the validator reads (AGENDA_TYPES, MEAL_META, AGENDA_TEXT_CAPS),
  // so the prompt and the importer cannot drift apart without a test noticing.
  // The worked example at the end is validated by agenda-import.test.js.
  const ASSIST_IMPORT_EXAMPLE = {
    tripActions: [
      { op: 'add', item: { type: 'activity', meal: 'breakfast', title: 'Smart Coffee', location: 'Kyoto', startDate: '2027-01-14', startTime: '08:00', endTime: '08:45', mapsQuery: 'Smart Coffee Teramachi Kyoto', estCost: 1500, estCostCurrency: 'JPY', details: 'Retro kissaten. Order the French toast. Hours to check: opens 8:00, closed Tuesdays.' } },
      { op: 'add', item: { type: 'activity', title: 'Zojo-ji New Year bell', location: 'Tokyo', startDate: '2026-12-31', startTime: '22:30', endDate: '2027-01-01', endTime: '00:45', mapsQuery: 'Zojo-ji Temple Minato Tokyo' } },
    ],
  };
  // [field names, what the prompt says about them]. The names are exported so
  // a test can hold them against AGENDA_FIELDS: a field the prompt offers that
  // the importer does not store would be dropped from every reply.
  function assistImportFields() {
    const caps = AGENDA_TEXT_CAPS;
    return [
      [['type'], `type (required: one of ${AGENDA_TYPES.join(', ')})`],
      [['title'], `title (required, ${caps.title} characters or shorter: the venue or activity name alone)`],
      [['startDate'], 'startDate (required, YYYY-MM-DD)'],
      [['endDate'], 'endDate (YYYY-MM-DD: required for a stay as the check-out date; the arrival date of an overnight flight or train; the next day for an activity that ends after midnight)'],
      [['startTime', 'endTime'], 'startTime and endTime (HH:MM, 24-hour; a stay takes no startTime)'],
      [['location'], `location (the city, ${caps.location} characters or shorter)`],
      [['mapsQuery'], `mapsQuery (one specific venue plus its neighbourhood and city, ${caps.mapsQuery} characters or shorter)`],
      [['meal'], `meal (activity only: one of ${Object.keys(MEAL_META).join(', ')})`],
      [['estCost', 'estCostCurrency'], 'estCost (a number) and estCostCurrency (a 3-letter code such as JPY)'],
      [['costNote'], `costNote (${caps.costNote} characters or shorter)`],
      [['details'], `details (${caps.details} characters or shorter: what it is, what to order, how to reserve, ticket and entry information, how to get there, the official website, useful advice, and the opening hours you planned around, written as "Hours to check: ...")`],
      [['status'], `status (optional, and only ${AGENDA_AI_STATUSES.map(v => `"${v}"`).join(' or ')}; leave it out and the app marks the item To book)`],
    ];
  }
  function assistImportFormat() {
    const fields = assistImportFields().map(f => f[1]);
    return [
      'IMPORT FORMAT. The traveller pastes your whole reply back into the app, which reads the JSON and adds every item in one step. '
        + 'Put ALL items in ONE ```json block shaped {"tripActions":[{"op":"add","item":{...}}, ...]} (a plain list of item objects is also accepted). '
        + 'Write your explanation as prose before or after the block, never inside it.',
      `Each item may carry only these fields, in any order, and may leave out any field that is not required: ${fields.join('; ')}.`,
      'Every date and time is the LOCAL date and clock time at that place, exactly as a traveller there would read it: no time zones, no UTC and no offsets.',
      'A multi-day agenda is one block: give every item its own startDate; days need not be consecutive. Cover every day the traveller asked for.',
      'Every price you give is an ESTIMATE: write it as estCost and estCostCurrency. Never write cost or costCurrency, which hold only money the traveller has actually paid.',
      'Never invent anything that only the traveller can know or that you cannot check: no booked status, no confirmation or reservation code, no Google place ID, no place field, no star rating or review count, no payment details.',
      'The trip JSON above already holds the traveller\'s stays, flights and transport. Do not add, repeat, move or replace them; plan around them, and never schedule anything while they are travelling.',
      'Check every venue is open at the exact date and time you schedule it, allowing for its weekly closing days, public holidays and seasonal hours on that date; if you are not sure it is open, choose another venue or another time, and say in your prose what the traveller should confirm.',
      'Leave realistic travel time between consecutive stops, for the real journey between those two places at that hour.',
      'Give ONE agenda: one item per stop, with no "group" field, no alternatives, no "option A / option B" and no second draft block. Alternatives belong in your prose, not in the JSON.',
      'Example of the exact shape (two items on two days, the second ending after midnight):\n```json\n'
        + JSON.stringify({ tripActions: ASSIST_IMPORT_EXAMPLE.tripActions.map(a => ({ ...a, item: canonicalItem(a.item) })) }) + '\n```',
    ].join(' ');
  }

  // The guided picker's copy/paste request asks for ONE agenda rather than
  // options per slot: its reply is meant to be imported in one press.
  const ASSIST_OPTIONS_AGENDA = 'This request is for a complete agenda the traveller will import as it is: '
    + 'plan exactly one stop for each slot they asked for, with no alternatives and no "group" on any action.';

  // `mode: 'agenda'` is the copy/paste tier's guided request: one importable
  // agenda, so the alternatives mechanic and the generic item schema (which
  // names `cost`) are replaced by the import format itself.
  function buildAssistPackage({ trip, focusDate, request, mode, origin }) {
    const agenda = mode === 'agenda';
    const parts = [];
    parts.push('You are a travel-planning assistant helping edit a trip itinerary.');
    parts.push(ASSIST_HONESTY);
    parts.push('Here is the current trip as JSON:');
    parts.push(JSON.stringify(slimTripForAssistant(trip)));
    if (!agenda) parts.push(ASSIST_SCHEMA);
    parts.push(agenda ? ASSIST_CONTRACT_AGENDA : ASSIST_CONTRACT);
    parts.push(ASSIST_KINDS);
    parts.push(ASSIST_PLACE_FACTS);
    parts.push(ASSIST_AGENDA);
    if (!agenda) parts.push(ASSIST_GROUPS_MECHANIC);
    parts.push(agenda ? ASSIST_OPTIONS_AGENDA : assistOptionRules(mode));
    parts.push(ASSIST_MAPSQUERY);
    parts.push(ASSIST_HOURS);
    parts.push(ASSIST_DISTANCE);
    parts.push(assistImportFormat());
    const originNote = assistOriginNote(origin);
    if (originNote) parts.push(originNote);
    if (focusDate && isIsoDate(focusDate)) parts.push(`The traveller is focused on this day: ${focusDate}.`);
    parts.push('The traveller asks:');
    parts.push(String(request == null ? '' : request).trim());
    return parts.join('\n\n');
  }

  // ---------- assistant: fitting a heavy trip into the request cap ----------
  // The Tier 3 request body is size-capped server-side. A trip of roughly forty
  // items carrying long descriptions exceeded it and the WHOLE request was
  // rejected with a bare 400, so the traveller saw the assistant fail with no
  // explanation and no way to act on it.
  //
  // Trimming beats rejecting, but only in this order. The model reasons over
  // the structural facts (dates, titles, types, locations, status, costs); free
  // text `details` is the only field that is both large (500 chars an item) and
  // not load-bearing, so it goes first and it goes alone. Structural facts are
  // never dropped: a trip missing items is a trip the assistant would give
  // wrong answers about, which is worse than no answer.
  //
  // Measurement is JSON.stringify of the WHOLE context, which is the same
  // quantity the server enforces, so there is one definition of "too big".
  const ASSIST_DETAILS_BUDGET = 120;

  function withAssistDetails(ctx, fn) {
    const items = ctx.trip.items.map(it => {
      const next = { ...it };
      const kept = fn(String(it.details == null ? '' : it.details));
      if (kept) next.details = kept; else delete next.details;
      return next;
    });
    return { ...ctx, trip: { ...ctx.trip, items } };
  }

  // Returns { ok, ctx, truncated, reason }. The two failures are NOT the same
  // thing and must not get the same answer:
  //   'untrimmable'  - oversize with no trip in it at all. That is a malformed
  //                    body, and the caller should answer as it always has.
  //   'still_too_big'- a real trip whose dates and titles alone exceed the cap.
  //                    Retrying can never succeed, so the caller has to say so
  //                    in its own words.
  function fitAssistContext(ctx, limit) {
    const size = o => JSON.stringify(o).length;
    if (!ctx || typeof ctx !== 'object') return { ok: false, ctx, truncated: false, reason: 'untrimmable' };
    if (size(ctx) <= limit) return { ok: true, ctx, truncated: false, reason: '' };
    if (!ctx.trip || !Array.isArray(ctx.trip.items) || !ctx.trip.items.length) {
      return { ok: false, ctx, truncated: false, reason: 'untrimmable' };
    }
    const clamped = withAssistDetails(ctx, d => d.slice(0, ASSIST_DETAILS_BUDGET));
    if (size(clamped) <= limit) return { ok: true, ctx: clamped, truncated: true, reason: '' };
    const stripped = withAssistDetails(ctx, () => '');
    if (size(stripped) <= limit) return { ok: true, ctx: stripped, truncated: true, reason: '' };
    return { ok: false, ctx: stripped, truncated: true, reason: 'still_too_big' };
  }

  // Whatever was dropped, the model MUST be told, or it reasons about a
  // shortened trip as if it were the whole trip: "you have no dinner plans"
  // when six were trimmed away is worse than the honest failure this replaced.
  const ASSIST_TRUNCATED_NOTE = 'IMPORTANT: the trip JSON below was SHORTENED to fit a size limit. '
    + 'Every item is present, and every date, title, type, location, status and cost is complete and accurate. '
    + 'What is missing is the free-text description on some or all items: those were cut short or removed. '
    + 'Never say or imply that an item has no notes, and never describe the trip as if the descriptions you can see are all that exist. '
    + 'If a description would change your answer, ask the traveller about that item instead of guessing.';

  function buildAssistSystemPrompt({ trip, focusDate, today, truncated, mode, origin }) {
    const parts = [];
    parts.push('You are a travel-planning assistant helping edit a trip itinerary.');
    parts.push(ASSIST_HONESTY);
    parts.push(ASSIST_SCHEMA);
    parts.push(ASSIST_CONTRACT);
    parts.push(ASSIST_KINDS);
    parts.push(ASSIST_PLACE_FACTS);
    parts.push(ASSIST_AGENDA);
    parts.push(ASSIST_GROUPS_MECHANIC);
    parts.push(assistOptionRules(mode));
    parts.push(ASSIST_MAPSQUERY);
    parts.push(ASSIST_HOURS);
    parts.push(ASSIST_DISTANCE);
    const originNote = assistOriginNote(origin);
    if (originNote) parts.push(originNote);
    if (today && isIsoDate(today)) parts.push(`Today is ${today}.`);
    if (focusDate && isIsoDate(focusDate)) parts.push(`The traveller is focused on this day: ${focusDate}.`);
    // The server (netlify/functions/tp-assist.mjs) builds this from a network
    // payload, so a trip may legitimately be missing here; the client always
    // has one.
    if (trip && Array.isArray(trip.items)) {
      // adjacent to the JSON on purpose: a caveat several paragraphs above the
      // data it qualifies is a caveat the model drops
      if (truncated) parts.push(ASSIST_TRUNCATED_NOTE);
      parts.push('Here is the current trip as JSON:');
      parts.push(JSON.stringify(slimTripForAssistant(trip)));
    }
    return parts.join('\n\n');
  }

  // ---------- example trips ----------
  // A small curated library of illustrative itineraries, one per destination.
  // These are SAMPLE DATA: every price is a rough round placeholder, never a
  // quote, a fare or live availability, and every named venue carries a
  // mapsQuery so the traveller can check it themselves. Nothing here claims
  // opening hours, ratings or "from" prices, because none of that can be kept
  // true in a static file.
  //
  // Each template runs 7 to 30 days and shares the same backbone: an inbound
  // international flight from ANOTHER country, a stay, an intercity leg by
  // whatever mode actually fits the country (rail, road, ferry or a domestic
  // flight) for every hop between stays, and the flight home. What varies on
  // purpose is the SHAPE: a seven day Iceland road trip carries a handful of
  // stops and long drives between them, Croatia leaves whole days deliberately
  // blank, Peru and Japan run four or five things a day, Thailand is packed in
  // the city half and near empty on the beach, and the USA runs a month coast
  // to coast through eighteen overnight stops rather than the two every other
  // template settles into. Budgets vary too, from a backpacker Vietnam to a
  // splurge Iceland, because the money formatting and the currency conversion
  // path deserve a spread as much as the itinerary does. The data is also the
  // app's regression fixture, so every template
  // deliberately contains an estimate, a foreign-currency cost, a long
  // description, an untimed item, a cancelled item and a `local` leg, while
  // deliberately containing NO uncovered nights, date collisions or continuity
  // gaps: those render as warnings and would read as bugs to someone opening
  // the app for the first time. Empty days are not warnings, because the nights
  // are still covered by a stay.
  //
  // Item spec keys (expanded by buildSampleTrip):
  //   d/end   day offsets from the trip's first day
  //   time/endTime  HH:MM
  //   cost + cur    a typed cost; `cur` omitted means the trip's own currency
  //   est           an assistant-style estimate (never counted in any total)
  //   note          costNote
  //   maps          mapsQuery
  //
  // Every template also carries its OWN `startOffset`: how many days after
  // today its first day falls. They are deliberately spread rather than shared,
  // so the library shows a trip that starts TODAY (mid-trip chips, "Day 1 of 7",
  // the near-term forecast chip), one a week out, one a fortnight out, one a
  // month out, and the rest fanned across the next half year. Everything stays
  // relative to the current date, so no sample ever rots into the past.
  // SAMPLE_START_OFFSET is only the fallback for a template that names none.
  const SAMPLE_START_OFFSET = 45;

  // THE CURRENCY EVERY SAMPLE AMOUNT IS WRITTEN IN. A spec may pin its own with
  // `cur` (one authentic local price per template, which is what makes the
  // mixed-currency handling visible), and everything else is this. It is
  // deliberately a constant rather than "whatever currency the trip is in":
  // sample numbers are USD-scale, so adopting the trip's code turned $310 into
  // ¥310. Every `cur` pin must be a code the rates provider actually quotes,
  // or the amount lands in no total at all.
  const SAMPLE_BASE_CURRENCY = 'USD';

  // Added to every template so the sample always says what it is. Untimed on
  // purpose: it is also the "No time set" fixture.
  const SAMPLE_NOTE = {
    d: 0, type: 'note', title: 'About this example trip',
    details: 'Illustrative sample data, not a recommendation and not live availability. '
      + 'Costs are rough round placeholders rather than quotes, and every venue carries a Maps link '
      + 'so you can check it yourself. Edit or delete anything here, or clear it all and start fresh.',
  };

  const SAMPLE_TRIPS = [
    {
      // 7 days, road trip, few stops and long drives. The splurge end of the
      // budget spread.
      id: 'iceland',
      startOffset: 0,
      label: 'Iceland (Reykjavik and Akureyri)',
      summary: 'Red-eye from Boston, three nights in Reykjavik, the long drive north to Akureyri',
      keywords: ['iceland', 'reykjavik', 'akureyri', 'keflavik'],
      localCurrency: 'ISK',
      items: [
        { d: 0, end: 1, type: 'flight', title: 'Boston (BOS) to Keflavik (KEF)', time: '21:30', endTime: '06:45', status: 'booked', cost: 780, details: 'Red-eye, lands at breakfast time.' },
        { d: 1, type: 'local', title: 'Flybus to Reykjavik', time: '08:00', status: 'booked', cost: 40 },
        { d: 1, end: 4, type: 'stay', title: 'Hotel Borg', location: 'Reykjavik', status: 'booked', cost: 1350, maps: 'Hotel Borg Reykjavik', details: 'Three nights on Austurvollur square.' },
        { d: 1, type: 'activity', title: 'Hallgrimskirkja tower', location: 'Reykjavik', cost: 12, maps: 'Hallgrimskirkja Reykjavik', details: 'No time set: the lift runs all day and this is a fill-in whenever the light looks right.' },
        { d: 1, type: 'activity', title: 'Dinner: Grillmarkadurinn', location: 'Reykjavik', time: '19:30', est: 95, maps: 'Grillmarkadurinn Reykjavik' },
        { d: 2, type: 'activity', title: 'Golden Circle self drive', location: 'Reykjavik', time: '08:30', cost: 240, maps: 'Thingvellir National Park Iceland', details: 'One long loop out of the city and back: the rift valley at Thingvellir, the geyser field at Haukadalur and the two-tier drop at Gullfoss, with roughly three hours of driving spread across the day. The rental car and its fuel are the whole cost here, since none of the three stops charges to walk in.' },
        { d: 2, type: 'activity', title: 'Dinner: Fiskfelagid', location: 'Reykjavik', time: '20:00', est: 110, maps: 'Fiskfelagid Reykjavik' },
        { d: 3, type: 'activity', title: 'Blue Lagoon', location: 'Grindavik', time: '10:00', status: 'booked', cost: 14000, cur: 'ISK', maps: 'Blue Lagoon Iceland', details: 'Entry is by timed slot and the site sits between the airport and the city, so it works as either a first day or a last day stop. Bring your own towel if you would rather not rent one, and the silica mask queue is shortest right at opening.' },
        { d: 3, type: 'activity', title: 'Lunch: Baejarins Beztu Pylsur', location: 'Reykjavik', time: '14:30', est: 12, maps: 'Baejarins Beztu Pylsur Reykjavik' },
        { d: 3, type: 'activity', title: 'Cancelled: Northern lights boat tour', location: 'Reykjavik', time: '21:00', status: 'cancelled', maps: 'Old Harbour Reykjavik', details: 'Called off for weather. Operators normally rebook, and this row stays as the reminder to claim that.' },
        { d: 4, type: 'transport', title: 'Reykjavik to Akureyri', time: '09:00', endTime: '16:30', status: 'booked', cost: 260, details: 'The drive north on Route 1, about four and a half hours of road plus stops at Hvitserkur and the Kolugljufur canyon. Iceland has no passenger railway, so the ring road or a domestic hop are the only two ways to do this leg.' },
        { d: 4, end: 6, type: 'stay', title: 'Hotel Kea', location: 'Akureyri', status: 'booked', cost: 720, maps: 'Hotel Kea Akureyri', details: 'Two nights by the church steps.' },
        { d: 4, type: 'activity', title: 'Dinner: Strikid', location: 'Akureyri', time: '19:30', est: 85, maps: 'Strikid Akureyri' },
        { d: 5, type: 'activity', title: 'Godafoss and Lake Myvatn', location: 'Akureyri', time: '09:00', cost: 40, maps: 'Godafoss Waterfall Iceland' },
        { d: 5, type: 'activity', title: 'Myvatn Nature Baths', location: 'Myvatn', time: '15:00', cost: 75, maps: 'Myvatn Nature Baths' },
        { d: 6, type: 'flight', title: 'Akureyri (AEY) to Boston (BOS)', time: '08:20', cost: 690, details: 'Domestic leg to Keflavik first, then the transatlantic flight.' },
      ],
    },
    {
      // 8 days, city and coast, an even moderate pace throughout.
      id: 'portugal',
      startOffset: 7,
      label: 'Portugal (Lisbon and Porto)',
      summary: 'Fly in from Dublin, four nights in Lisbon, train up to Porto',
      keywords: ['portugal', 'lisbon', 'lisboa', 'porto', 'oporto', 'sintra', 'algarve'],
      localCurrency: 'EUR',
      items: [
        { d: 0, type: 'flight', title: 'Dublin (DUB) to Lisbon (LIS)', time: '09:50', endTime: '13:00', status: 'booked', cost: 150 },
        { d: 0, type: 'local', title: 'Airport metro to Baixa', time: '14:00', status: 'booked', cost: 4 },
        { d: 0, end: 4, type: 'stay', title: 'Lisboa Pessoa Hotel', location: 'Lisbon', status: 'booked', cost: 560, maps: 'Lisboa Pessoa Hotel', details: 'Four nights between Baixa and Bairro Alto.' },
        { d: 0, type: 'activity', title: 'Dinner: Cervejaria Ramiro', location: 'Lisbon', time: '20:00', est: 45, maps: 'Cervejaria Ramiro Lisbon' },
        { d: 1, type: 'activity', title: 'Jeronimos Monastery and Belem Tower', location: 'Lisbon', time: '09:30', status: 'booked', cost: 18, cur: 'EUR', maps: 'Jeronimos Monastery Lisbon', details: 'Both sit in Belem, a tram ride west of the centre, and the cloister is the part worth the wait rather than the church itself. The pastel shop everyone queues at is two minutes away, so plan the order that suits your patience.' },
        { d: 1, type: 'activity', title: 'Lunch: Time Out Market Lisboa', location: 'Lisbon', time: '13:30', est: 20, maps: 'Time Out Market Lisboa' },
        { d: 1, type: 'activity', title: 'Drinks: Park rooftop bar', location: 'Lisbon', time: '18:30', est: 15, maps: 'Park Bar Lisbon' },
        { d: 2, type: 'activity', title: 'Day trip to Sintra: Pena Palace', location: 'Sintra', time: '08:30', cost: 35, maps: 'Pena Palace Sintra' },
        { d: 2, type: 'activity', title: 'Quinta da Regaleira and the initiation well', location: 'Sintra', time: '13:30', cost: 15, maps: 'Quinta da Regaleira Sintra' },
        { d: 2, type: 'local', title: 'Return to hotel', location: 'Lisbon', time: '19:30', maps: 'Lisboa Pessoa Hotel' },
        { d: 2, type: 'activity', title: 'Cancelled: Fado night in Alfama', location: 'Lisbon', time: '21:00', status: 'cancelled', maps: 'Clube de Fado Lisbon', details: 'Moved to the Porto half of the trip instead. Left here rather than deleted so the idea is not lost.' },
        { d: 3, type: 'activity', title: 'Tram 28 and the Alfama lanes', location: 'Lisbon', cost: 4, maps: 'Praca Martim Moniz Lisbon', details: 'No time set on purpose: the queue at Martim Moniz decides this one, not the plan.' },
        { d: 3, type: 'activity', title: 'Lunch: Taberna da Rua das Flores', location: 'Lisbon', time: '13:00', est: 30, maps: 'Taberna da Rua das Flores Lisbon' },
        { d: 4, type: 'transport', title: 'Lisbon to Porto', time: '10:00', endTime: '13:00', status: 'booked', cost: 40, details: 'Alfa Pendular from Santa Apolonia. Every seat is reserved, so book ahead.' },
        { d: 4, end: 7, type: 'stay', title: 'Torel Avantgarde', location: 'Porto', status: 'booked', cost: 480, maps: 'Torel Avantgarde Porto', details: 'Three nights above the river.' },
        { d: 4, type: 'activity', title: 'Dinner: Cantina 32', location: 'Porto', time: '19:30', est: 30, maps: 'Cantina 32 Porto' },
        { d: 5, type: 'activity', title: 'Livraria Lello', location: 'Porto', time: '09:30', cost: 8, maps: 'Livraria Lello Porto' },
        { d: 5, type: 'activity', title: 'Port cellar visit in Vila Nova de Gaia', location: 'Porto', time: '15:00', cost: 25, maps: 'Taylors Port Cellar Vila Nova de Gaia' },
        { d: 5, type: 'activity', title: 'Dinner: Casa Guedes', location: 'Porto', time: '19:00', est: 12, maps: 'Casa Guedes Porto' },
        { d: 6, type: 'activity', title: 'Douro river cruise, six bridges', location: 'Porto', time: '11:00', cost: 20, maps: 'Cais da Ribeira Porto' },
        { d: 6, type: 'activity', title: 'Serralves museum and park', location: 'Porto', time: '15:00', cost: 22, maps: 'Serralves Porto' },
        { d: 6, type: 'activity', title: 'Drinks: Capela Incomum', location: 'Porto', time: '19:00', est: 15, maps: 'Capela Incomum Porto' },
        { d: 7, type: 'flight', title: 'Porto (OPO) to Dublin (DUB)', time: '13:25', cost: 140 },
      ],
    },
    {
      // 8 days, medina and desert. The desert is a day out rather than an
      // overnight camp: the fixture keeps exactly two stays so the intercity
      // leg and the night coverage stay unambiguous.
      id: 'morocco',
      startOffset: 14,
      label: 'Morocco (Marrakesh and Fez)',
      summary: 'Fly in from Paris, four nights in Marrakesh, train across to Fez',
      keywords: ['morocco', 'marrakesh', 'marrakech', 'fez', 'fes', 'casablanca', 'tangier'],
      localCurrency: 'MAD',
      items: [
        { d: 0, type: 'flight', title: 'Paris (ORY) to Marrakesh (RAK)', time: '10:25', endTime: '12:45', status: 'booked', cost: 175, cur: 'EUR' },
        { d: 0, type: 'local', title: 'Airport taxi to the medina gate', time: '13:30', status: 'booked', cost: 15, details: 'Cars cannot reach most riads, so the last stretch is on foot.' },
        { d: 0, end: 4, type: 'stay', title: 'Riad Yasmine', location: 'Marrakesh', status: 'booked', cost: 460, maps: 'Riad Yasmine Marrakech', details: 'Four nights inside the medina walls.' },
        { d: 0, type: 'activity', title: 'Dinner: Nomad', location: 'Marrakesh', time: '19:30', est: 35, maps: 'Nomad Marrakech' },
        { d: 1, type: 'activity', title: 'Bahia Palace', location: 'Marrakesh', time: '09:00', status: 'booked', cost: 10, maps: 'Bahia Palace Marrakech', details: 'A nineteenth century palace built around courtyards rather than corridors, which is the whole point of it: the rooms are arranged so that no two open onto each other. Early is cooler and the light in the painted ceilings is better before midday.' },
        { d: 1, type: 'activity', title: 'Lunch: Cafe des Epices', location: 'Marrakesh', time: '13:00', est: 15, maps: 'Cafe des Epices Marrakech' },
        { d: 1, type: 'activity', title: 'Jemaa el-Fnaa at dusk', location: 'Marrakesh', maps: 'Jemaa el-Fnaa Marrakech', details: 'Left untimed: the square fills when it fills, somewhere between the late afternoon call to prayer and full dark.' },
        { d: 2, type: 'activity', title: 'Agafay desert day: camel ride and dinner under canvas', location: 'Agafay', time: '15:00', cost: 120, maps: 'Agafay Desert Morocco', details: 'The stony desert an hour outside the city rather than the dunes, which are a long way south and not a day trip from here. Camps run an afternoon ride, dinner and a drive back, so this is a late evening rather than an overnight.' },
        { d: 2, type: 'local', title: 'Return to the riad', location: 'Marrakesh', time: '23:00', maps: 'Riad Yasmine Marrakech' },
        { d: 2, type: 'activity', title: 'Cancelled: Hammam and spa afternoon', location: 'Marrakesh', time: '15:00', status: 'cancelled', maps: 'Les Bains de Marrakech', details: 'Bumped to make room for the desert day. Kept on the plan so it can be slotted back in.' },
        { d: 3, type: 'activity', title: 'Jardin Majorelle and the Yves Saint Laurent museum', location: 'Marrakesh', time: '09:30', cost: 30, maps: 'Jardin Majorelle Marrakech' },
        { d: 3, type: 'activity', title: 'Souks of the Mellah and the spice market', location: 'Marrakesh', time: '15:00', maps: 'Mellah Marrakech' },
        { d: 3, type: 'activity', title: 'Dinner: Le Jardin', location: 'Marrakesh', time: '20:00', est: 30, maps: 'Le Jardin Marrakech' },
        { d: 4, type: 'activity', title: 'Breakfast: Bacha Coffee Marrakech', location: 'Marrakesh', time: '08:00', est: 20, maps: 'Bacha Coffee Marrakech' },
        { d: 4, type: 'transport', title: 'Marrakesh to Fez', time: '10:00', endTime: '17:30', status: 'booked', cost: 45, details: 'ONCF train, a long daytime run across the country. Book the seat rather than turning up.' },
        { d: 4, end: 7, type: 'stay', title: 'Riad Fes', location: 'Fez', status: 'booked', cost: 520, maps: 'Riad Fes Morocco', details: 'Three nights above the old city.' },
        { d: 4, type: 'activity', title: 'Dinner: The Ruined Garden', location: 'Fez', time: '20:00', est: 25, maps: 'The Ruined Garden Fez' },
        { d: 5, type: 'activity', title: 'Fes el-Bali medina walk with a guide', location: 'Fez', time: '09:00', cost: 45, maps: 'Bab Boujloud Fez' },
        { d: 5, type: 'activity', title: 'Chouara tannery viewpoint', location: 'Fez', time: '11:30', maps: 'Chouara Tannery Fez' },
        { d: 5, type: 'activity', title: 'Drinks: mint tea at Cafe Clock', location: 'Fez', time: '17:00', est: 10, maps: 'Cafe Clock Fez' },
        { d: 6, type: 'activity', title: 'Al-Attarine Madrasa', location: 'Fez', time: '09:00', cost: 8, maps: 'Al-Attarine Madrasa Fez' },
        { d: 6, type: 'activity', title: 'Volubilis Roman ruins and Meknes', location: 'Volubilis', time: '12:00', cost: 70, maps: 'Volubilis Morocco' },
        { d: 6, type: 'activity', title: 'Dinner: Nur', location: 'Fez', time: '20:30', est: 55, maps: 'Nur Restaurant Fez' },
        { d: 7, type: 'flight', title: 'Fez (FEZ) to Paris (ORY)', time: '14:20', cost: 175 },
      ],
    },
    {
      // 9 days, mainland then island, moderate throughout.
      id: 'greece',
      startOffset: 21,
      label: 'Greece (Athens and Santorini)',
      summary: 'Fly in from London, four nights in Athens, ferry out to Santorini',
      keywords: ['greece', 'athens', 'santorini', 'oia', 'mykonos', 'crete'],
      localCurrency: 'EUR',
      items: [
        { d: 0, type: 'flight', title: 'London (LHR) to Athens (ATH)', time: '07:35', endTime: '13:20', status: 'booked', cost: 220 },
        { d: 0, type: 'local', title: 'Metro line 3 to Syntagma', time: '14:15', status: 'booked', cost: 9 },
        { d: 0, end: 4, type: 'stay', title: 'Electra Metropolis Athens', location: 'Athens', status: 'booked', cost: 620, maps: 'Electra Metropolis Athens', details: 'Four nights off Syntagma square.' },
        { d: 0, type: 'activity', title: 'Dinner: Kuzina', location: 'Athens', time: '20:00', est: 45, maps: 'Kuzina Athens' },
        { d: 1, type: 'activity', title: 'Acropolis and the Parthenon', location: 'Athens', time: '08:00', status: 'booked', cost: 30, cur: 'EUR', maps: 'Acropolis of Athens', details: 'The rock opens early and the marble underfoot is polished slippery by two thousand years of feet, so shoes with some grip matter more than you would expect. Go up first and come down into the museum, not the other way around.' },
        { d: 1, type: 'activity', title: 'Acropolis Museum', location: 'Athens', time: '11:30', cost: 15, maps: 'Acropolis Museum Athens' },
        { d: 1, type: 'activity', title: 'Lunch: Karamanlidika tou Fani', location: 'Athens', time: '14:00', est: 25, maps: 'Karamanlidika tou Fani Athens' },
        { d: 1, type: 'activity', title: 'Drinks: A for Athens rooftop', location: 'Athens', time: '19:30', est: 20, maps: 'A for Athens Cocktail Bar' },
        { d: 2, type: 'activity', title: 'Ancient Agora and the Stoa of Attalos', location: 'Athens', time: '09:30', cost: 10, maps: 'Ancient Agora of Athens' },
        { d: 2, type: 'activity', title: 'Dinner: Ta Karamanlidika', location: 'Athens', time: '20:30', est: 30, maps: 'Ta Karamanlidika tou Fani Athens' },
        { d: 2, type: 'activity', title: 'Cancelled: Cape Sounion sunset tour', location: 'Athens', time: '16:00', status: 'cancelled', maps: 'Temple of Poseidon Cape Sounion', details: 'Dropped in favour of a slower evening in Plaka. Left here so the alternative is easy to bring back.' },
        { d: 3, type: 'activity', title: 'Day trip to Delphi', location: 'Delphi', time: '07:30', cost: 110, maps: 'Archaeological Site of Delphi' },
        { d: 3, type: 'local', title: 'Return to hotel', location: 'Athens', time: '21:00', maps: 'Electra Metropolis Athens' },
        { d: 4, type: 'transport', title: 'Athens to Santorini', time: '07:25', endTime: '12:35', status: 'booked', cost: 85, details: 'High-speed ferry from Piraeus. Boats stop running earlier than you expect, so check the last sailing before planning a late arrival.' },
        { d: 4, end: 8, type: 'stay', title: 'Aressana Spa Hotel', location: 'Santorini', status: 'booked', cost: 900, maps: 'Aressana Spa Hotel and Suites Fira Santorini', details: 'Four nights in Fira.' },
        { d: 4, type: 'activity', title: 'Dinner: Naoussa Restaurant Fira', location: 'Santorini', time: '20:00', est: 35, maps: 'Naoussa Restaurant Fira Santorini' },
        { d: 5, type: 'activity', title: 'Akrotiri excavation site', location: 'Santorini', time: '09:30', cost: 12, maps: 'Akrotiri Archaeological Site Santorini' },
        { d: 5, type: 'activity', title: "Lunch: Lucky's Souvlakis", location: 'Santorini', time: '13:00', est: 8, maps: "Lucky's Souvlakis Fira Santorini" },
        { d: 5, type: 'activity', title: 'Caldera boat to Nea Kameni and the hot springs', location: 'Santorini', time: '15:30', cost: 45, maps: 'Nea Kameni Volcano Santorini' },
        { d: 6, type: 'activity', title: 'Fira to Oia clifftop walk', location: 'Santorini', maps: 'Oia Santorini', details: 'Untimed on purpose: three hours of exposed ridge, so the hour depends on the wind and the heat on the day.' },
        { d: 6, type: 'activity', title: 'Dinner: Ammoudi Fish Tavern', location: 'Santorini', time: '20:30', est: 40, maps: 'Ammoudi Fish Tavern Oia Santorini' },
        { d: 7, type: 'activity', title: 'Santo Wines tasting above the caldera', location: 'Santorini', time: '12:00', cost: 30, maps: 'Santo Wines Santorini' },
        { d: 7, type: 'activity', title: 'Lunch: Metaxi Mas', location: 'Santorini', time: '15:00', est: 30, maps: 'Metaxi Mas Restaurant Santorini' },
        { d: 7, type: 'activity', title: 'Perissa black sand beach', location: 'Santorini', time: '17:30', maps: 'Perissa Beach Santorini' },
        { d: 8, type: 'flight', title: 'Santorini (JTR) to London (LHR)', time: '15:45', cost: 240, details: 'Seasonal direct service. Off season this routes through Athens.' },
      ],
    },
    {
      // 9 days, two bases and two rail day trips. Utrecht and Leiden are day
      // trips rather than stays: both are about half an hour out, and nobody
      // moves hotels for that.
      id: 'netherlands',
      startOffset: 30,
      label: 'Netherlands (Amsterdam and Rotterdam)',
      summary: 'Overnight from Toronto, four nights in Amsterdam, rail day trips to Utrecht and Leiden',
      keywords: ['netherlands', 'amsterdam', 'rotterdam', 'utrecht', 'leiden', 'the hague'],
      localCurrency: 'EUR',
      items: [
        { d: 0, end: 1, type: 'flight', title: 'Toronto (YYZ) to Amsterdam (AMS)', time: '21:10', endTime: '10:35', status: 'booked', cost: 590, details: 'Overnight, lands mid-morning.' },
        { d: 1, type: 'local', title: 'Schiphol train to Amsterdam Centraal', time: '11:30', status: 'booked', cost: 6 },
        { d: 1, end: 5, type: 'stay', title: 'Hotel Estherea', location: 'Amsterdam', status: 'booked', cost: 760, maps: 'Hotel Estherea Amsterdam', details: 'Four nights on the Singel canal.' },
        { d: 1, type: 'activity', title: 'Dinner: Moeders', location: 'Amsterdam', time: '19:30', est: 35, maps: 'Restaurant Moeders Amsterdam' },
        { d: 2, type: 'activity', title: 'Rijksmuseum', location: 'Amsterdam', time: '09:00', status: 'booked', cost: 25, cur: 'EUR', maps: 'Rijksmuseum Amsterdam', details: 'Tickets are timed and the building is big enough that picking two or three wings beats trying to walk all of it. The Gallery of Honour on the second floor holds the paintings most people come for, and it is quietest in the first hour after opening.' },
        { d: 2, type: 'activity', title: 'Lunch: Foodhallen', location: 'Amsterdam', time: '13:00', est: 20, maps: 'Foodhallen Amsterdam' },
        { d: 2, type: 'activity', title: 'Vondelpark and the Museumplein', location: 'Amsterdam', maps: 'Vondelpark Amsterdam', details: 'No time set: this is the filler between the museum and dinner, whenever that lands.' },
        { d: 2, type: 'activity', title: 'Drinks: Cafe Papeneiland', location: 'Amsterdam', time: '19:00', est: 15, maps: 'Cafe Papeneiland Amsterdam' },
        { d: 3, type: 'transport', title: 'Amsterdam to Utrecht', time: '09:10', endTime: '09:37', status: 'booked', cost: 18, details: 'Intercity from Centraal, about half an hour each way, which is why Utrecht is a day out and not a second hotel.' },
        { d: 3, type: 'activity', title: 'Domtoren climb and the Oudegracht wharf cellars', location: 'Utrecht', time: '10:30', cost: 15, maps: 'Domtoren Utrecht' },
        { d: 3, type: 'activity', title: 'Lunch: Broei Utrecht', location: 'Utrecht', time: '13:30', est: 18, maps: 'Broei Utrecht' },
        { d: 3, type: 'transport', title: 'Utrecht to Amsterdam', time: '18:20', endTime: '18:47', status: 'booked', cost: 18 },
        { d: 4, type: 'activity', title: 'Anne Frank House', location: 'Amsterdam', time: '09:15', status: 'booked', cost: 16, maps: 'Anne Frank House Amsterdam', details: 'Entry is online only and slots open on a fixed schedule ahead of the date.' },
        { d: 4, type: 'activity', title: 'Canal boat tour from the Jordaan', location: 'Amsterdam', time: '14:00', cost: 18, maps: 'Jordaan Amsterdam' },
        { d: 4, type: 'activity', title: 'Dinner: De Kas', location: 'Amsterdam', time: '19:30', est: 60, maps: 'Restaurant De Kas Amsterdam' },
        { d: 4, type: 'activity', title: 'Cancelled: Keukenhof gardens', location: 'Lisse', time: '11:00', status: 'cancelled', maps: 'Keukenhof Lisse Netherlands', details: 'The gardens are shut outside the spring season these dates fall in. Left on the plan for a version of this trip in April.' },
        { d: 5, type: 'activity', title: 'Breakfast: Winkel 43', location: 'Amsterdam', time: '08:30', est: 12, maps: 'Winkel 43 Amsterdam' },
        { d: 5, type: 'transport', title: 'Amsterdam to Rotterdam', time: '10:45', endTime: '11:30', status: 'booked', cost: 20, details: 'Intercity from Centraal. The direct service carries a small supplement over the ordinary one.' },
        { d: 5, end: 8, type: 'stay', title: 'Hotel New York', location: 'Rotterdam', status: 'booked', cost: 430, maps: 'Hotel New York Rotterdam', details: 'Three nights in the old shipping line terminal on the Kop van Zuid.' },
        { d: 5, type: 'activity', title: 'Dinner: Fenix Food Factory', location: 'Rotterdam', time: '19:00', est: 25, maps: 'Fenix Food Factory Rotterdam' },
        { d: 6, type: 'transport', title: 'Rotterdam to Leiden', time: '09:05', endTime: '09:32', status: 'booked', cost: 16, details: 'Intercity up the old line. Leiden sits between Rotterdam and Schiphol, so this is the same half hour Utrecht was.' },
        { d: 6, type: 'activity', title: 'Hortus Botanicus and the Rapenburg canal', location: 'Leiden', time: '10:15', cost: 12, maps: 'Hortus Botanicus Leiden' },
        { d: 6, type: 'activity', title: 'Lunch: Meelfabriek Leiden', location: 'Leiden', time: '13:30', est: 20, maps: 'De Meelfabriek Leiden' },
        { d: 6, type: 'transport', title: 'Leiden to Rotterdam', time: '17:40', endTime: '18:07', status: 'booked', cost: 16 },
        { d: 7, type: 'activity', title: 'Markthal and the cube houses', location: 'Rotterdam', time: '10:00', maps: 'Markthal Rotterdam' },
        { d: 7, type: 'activity', title: 'Depot Boijmans Van Beuningen', location: 'Rotterdam', time: '14:00', cost: 20, maps: 'Depot Boijmans Van Beuningen Rotterdam' },
        { d: 7, type: 'activity', title: 'Drinks: Bar Bebek', location: 'Rotterdam', time: '18:00', est: 18, maps: 'Bar Bebek Rotterdam' },
        { d: 8, type: 'transport', title: 'Rotterdam to Amsterdam', time: '07:20', endTime: '08:05', status: 'booked', cost: 20, details: 'Back up the line for the flight: Schiphol sits on the same route.' },
        { d: 8, type: 'flight', title: 'Amsterdam (AMS) to Toronto (YYZ)', time: '11:40', cost: 610 },
      ],
    },
    {
      // 10 days, art and food, moderate with one heavy museum day.
      id: 'italy',
      startOffset: 45,
      label: 'Italy (Rome and Florence)',
      summary: 'Overnight from New York, four nights in Rome, fast train to Florence',
      keywords: ['italy', 'rome', 'roma', 'florence', 'firenze', 'tuscany', 'venice'],
      localCurrency: 'EUR',
      items: [
        { d: 0, end: 1, type: 'flight', title: 'New York (JFK) to Rome (FCO)', time: '20:15', endTime: '10:40', status: 'booked', cost: 640, details: 'Overnight, lands the next morning.' },
        { d: 1, type: 'local', title: 'Leonardo Express to Roma Termini', time: '11:30', status: 'booked', cost: 16 },
        { d: 1, end: 5, type: 'stay', title: 'Hotel Artemide', location: 'Rome', status: 'booked', cost: 720, maps: 'Hotel Artemide Rome', details: 'Four nights on Via Nazionale, breakfast included.' },
        { d: 1, type: 'activity', title: 'Dinner: Roscioli Salumeria con Cucina', location: 'Rome', time: '20:00', est: 55, maps: 'Roscioli Salumeria con Cucina Rome' },
        { d: 2, type: 'activity', title: 'Colosseum, Forum and Palatine', location: 'Rome', time: '09:00', status: 'booked', cost: 24, cur: 'EUR', maps: 'Colosseum Rome', details: 'One combined ticket covers all three, and it is worth walking them in that order: the Forum makes far more sense once you have seen the arena it was built beside. The Palatine has the shade and the best view back over the Forum.' },
        { d: 2, type: 'activity', title: 'Lunch: Armando al Pantheon', location: 'Rome', time: '13:30', est: 40, maps: 'Armando al Pantheon Rome' },
        { d: 2, type: 'activity', title: 'Pantheon and Piazza Navona', location: 'Rome', maps: 'Pantheon Rome', details: 'Untimed: both are a walk-past on the way to dinner rather than a booking.' },
        { d: 2, type: 'activity', title: 'Drinks: Salotto 42', location: 'Rome', time: '19:00', est: 25, maps: 'Salotto 42 Rome' },
        { d: 3, type: 'activity', title: 'Vatican Museums and Sistine Chapel', location: 'Rome', time: '08:30', status: 'booked', cost: 40, maps: 'Vatican Museums Rome' },
        { d: 3, type: 'activity', title: 'Lunch: Bonci Pizzarium', location: 'Rome', time: '13:30', est: 18, maps: 'Bonci Pizzarium Rome' },
        { d: 3, type: 'activity', title: 'Dinner: Trattoria Da Enzo al 29', location: 'Rome', time: '19:30', est: 45, maps: 'Trattoria Da Enzo al 29 Rome' },
        { d: 3, type: 'activity', title: 'Cancelled: Borghese Gallery', location: 'Rome', time: '15:00', status: 'cancelled', maps: 'Galleria Borghese Rome', details: 'Timed entry was gone for these dates. Kept as a reminder to book this one first next time.' },
        { d: 4, type: 'activity', title: 'Mercato di Testaccio', location: 'Rome', time: '10:00', maps: 'Mercato di Testaccio Rome' },
        { d: 4, type: 'activity', title: 'Pasta making class in Trastevere', location: 'Rome', time: '17:00', cost: 85, maps: 'Trastevere Rome' },
        { d: 4, type: 'local', title: 'Return to hotel', location: 'Rome', time: '22:00', maps: 'Hotel Artemide Rome' },
        { d: 5, type: 'transport', title: 'Rome to Florence', time: '10:20', endTime: '11:52', status: 'booked', cost: 45, details: 'Frecciarossa from Roma Termini. Two operators run this line, so it is worth comparing both.' },
        { d: 5, end: 9, type: 'stay', title: 'Hotel Davanzati', location: 'Florence', status: 'booked', cost: 700, maps: 'Hotel Davanzati Florence', details: 'Four nights, a couple of streets from the Duomo.' },
        { d: 5, type: 'activity', title: 'Dinner: Trattoria Sostanza', location: 'Florence', time: '19:30', est: 45, maps: 'Trattoria Sostanza Florence' },
        { d: 6, type: 'activity', title: 'Uffizi Gallery', location: 'Florence', time: '09:00', status: 'booked', cost: 30, maps: 'Uffizi Gallery Florence' },
        { d: 6, type: 'activity', title: "Lunch: All'Antico Vinaio", location: 'Florence', time: '13:00', est: 12, maps: "All'Antico Vinaio Florence" },
        { d: 6, type: 'activity', title: 'Ponte Vecchio and the Oltrarno workshops', location: 'Florence', time: '16:00', maps: 'Ponte Vecchio Florence' },
        { d: 7, type: 'activity', title: 'Accademia and the David', location: 'Florence', time: '08:30', cost: 20, maps: 'Galleria dell Accademia Florence' },
        { d: 7, type: 'activity', title: "Climb Brunelleschi's dome", location: 'Florence', time: '11:30', cost: 30, maps: 'Cattedrale di Santa Maria del Fiore Florence' },
        { d: 7, type: 'activity', title: 'Dinner: Il Santo Bevitore', location: 'Florence', time: '20:00', est: 50, maps: 'Il Santo Bevitore Florence' },
        { d: 8, type: 'activity', title: 'Siena and a Chianti wine stop', location: 'Siena', time: '08:00', cost: 130, maps: 'Piazza del Campo Siena' },
        { d: 8, type: 'local', title: 'Return to hotel', location: 'Florence', time: '20:30', maps: 'Hotel Davanzati Florence' },
        { d: 9, type: 'flight', title: 'Florence (FLR) to New York (JFK)', time: '11:05', note: 'Award ticket, taxes only', details: 'One stop, usually through Paris or Amsterdam.' },
      ],
    },
    {
      // 10 days, deliberately RELAXED: two whole days with nothing scheduled at
      // all, still covered by the Hvar stay, so the coverage bar stays full and
      // the app shows no warning for an empty day.
      id: 'croatia',
      startOffset: 60,
      label: 'Croatia (Split and Hvar)',
      summary: 'Fly in from Vienna, four nights in Split, catamaran to Hvar for five slow nights',
      keywords: ['croatia', 'split', 'hvar', 'dubrovnik', 'dalmatia', 'zagreb'],
      localCurrency: 'EUR',
      items: [
        { d: 0, type: 'flight', title: 'Vienna (VIE) to Split (SPU)', time: '11:15', endTime: '12:35', status: 'booked', cost: 160 },
        { d: 0, type: 'local', title: 'Airport bus to the Riva', time: '13:30', status: 'booked', cost: 8 },
        { d: 0, end: 4, type: 'stay', title: 'Hotel Park Split', location: 'Split', status: 'booked', cost: 540, maps: 'Hotel Park Split', details: 'Four nights above Bacvice beach.' },
        { d: 0, type: 'activity', title: 'Dinner: Bokeria Kitchen and Wine', location: 'Split', time: '20:00', est: 40, maps: 'Bokeria Kitchen and Wine Split' },
        { d: 1, type: 'activity', title: "Diocletian's Palace and the cellars", location: 'Split', time: '09:30', status: 'booked', cost: 15, cur: 'EUR', maps: "Diocletian's Palace Split", details: 'Less a ruin than a neighbourhood: the palace walls are still the old town, with flats and bars built into the Roman structure. The substructures underneath give you the floor plan of the halls that stood above them.' },
        { d: 1, type: 'activity', title: 'Lunch: Konoba Fetivi', location: 'Split', time: '13:30', est: 25, maps: 'Konoba Fetivi Split' },
        { d: 1, type: 'activity', title: 'Cancelled: Blue Cave speedboat tour', location: 'Split', time: '08:30', status: 'cancelled', maps: 'Blue Cave Bisevo Croatia', details: 'The sea was forecast to be rough, so this came off the plan. Left here as the first thing to rebook if it settles.' },
        { d: 2, type: 'activity', title: 'Krka National Park', location: 'Sibenik', time: '08:00', cost: 45, maps: 'Krka National Park Croatia' },
        { d: 2, type: 'local', title: 'Return to hotel', location: 'Split', time: '19:30', maps: 'Hotel Park Split' },
        { d: 4, type: 'transport', title: 'Split to Hvar', time: '11:30', endTime: '12:35', status: 'booked', cost: 20, details: 'Jadrolinija catamaran to Hvar town. The island has no airport, so the boat is the way in.' },
        { d: 4, end: 9, type: 'stay', title: 'Hotel Adriana Hvar', location: 'Hvar', status: 'booked', cost: 900, maps: 'Hotel Adriana Hvar Spa Beach', details: 'Five nights on the harbour front, and two of them are days with nothing planned at all.' },
        { d: 4, type: 'activity', title: 'Dinner: Gariful', location: 'Hvar', time: '20:00', est: 60, maps: 'Gariful Restaurant Hvar' },
        { d: 5, type: 'activity', title: 'Fortica fortress above the town', location: 'Hvar', time: '09:00', cost: 12, maps: 'Fortica Spanjola Hvar' },
        { d: 5, type: 'activity', title: 'Lunch: Konoba Menego', location: 'Hvar', time: '13:00', est: 25, maps: 'Konoba Menego Hvar' },
        { d: 7, type: 'local', title: 'Water taxi to the Pakleni islands', location: 'Hvar', time: '10:30', cost: 15, maps: 'Palmizana Pakleni Islands' },
        { d: 7, type: 'activity', title: 'Lunch: Laganini Palmizana', location: 'Palmizana', time: '13:30', est: 35, maps: 'Laganini Lounge Bar Palmizana' },
        { d: 8, type: 'activity', title: 'Stari Grad plain and the old town', location: 'Stari Grad', cost: 15, maps: 'Stari Grad Plain Hvar', details: 'No time on this one. The bus across the island runs a handful of times a day, so the timetable at the stop decides the morning.' },
        { d: 9, type: 'transport', title: 'Hvar to Split', time: '06:20', endTime: '07:25', status: 'booked', cost: 20, details: 'First catamaran back, timed for the flight.' },
        { d: 9, type: 'flight', title: 'Split (SPU) to Vienna (VIE)', time: '11:40', cost: 160 },
      ],
    },
    {
      // 11 days, deliberately PACKED: several days carry four or five things.
      id: 'peru',
      startOffset: 75,
      label: 'Peru (Lima and Cusco)',
      summary: 'Fly in from Miami, three busy nights in Lima, then a week of ruins out of Cusco',
      keywords: ['peru', 'lima', 'cusco', 'cuzco', 'machu picchu', 'andes'],
      localCurrency: 'PEN',
      items: [
        { d: 0, type: 'flight', title: 'Miami (MIA) to Lima (LIM)', time: '16:40', endTime: '22:10', status: 'booked', cost: 480 },
        { d: 0, type: 'local', title: 'Airport transfer to Barranco', time: '23:00', status: 'booked', cost: 25 },
        { d: 0, end: 3, type: 'stay', title: 'Hotel B Lima', location: 'Lima', status: 'booked', cost: 690, maps: 'Hotel B Lima Barranco', details: 'Three nights in Barranco.' },
        { d: 1, type: 'activity', title: 'Larco Museum', location: 'Lima', time: '09:00', status: 'booked', cost: 12, maps: 'Museo Larco Lima', details: 'A private collection of pre-Columbian pottery laid out chronologically, which is what makes it worth doing before anything in Cusco: the objects arrive with the cultures that made them in an order that actually explains the Inca rather than starting there.' },
        { d: 1, type: 'activity', title: 'Huaca Pucllana adobe pyramid', location: 'Lima', time: '11:30', cost: 15, maps: 'Huaca Pucllana Lima' },
        { d: 1, type: 'activity', title: 'Lunch: La Mar Cebicheria', location: 'Lima', time: '13:30', est: 45, maps: 'La Mar Cebicheria Lima' },
        { d: 1, type: 'activity', title: 'Malecon clifftop walk in Miraflores', location: 'Lima', time: '17:00', maps: 'Malecon de Miraflores Lima' },
        { d: 1, type: 'activity', title: 'Drinks: Ayahuasca Bar', location: 'Lima', time: '20:30', est: 25, maps: 'Ayahuasca Bar Barranco Lima' },
        { d: 2, type: 'activity', title: 'Historic centre and the Basilica of San Francisco', location: 'Lima', time: '09:30', cost: 12, maps: 'Basilica of San Francisco Lima' },
        { d: 2, type: 'activity', title: 'Lunch: Isolina Taberna Peruana', location: 'Lima', time: '13:00', est: 50, maps: 'Isolina Taberna Peruana Lima' },
        { d: 2, type: 'activity', title: 'Barranco bridge and the street art lanes', location: 'Lima', time: '16:00', maps: 'Puente de los Suspiros Barranco Lima' },
        { d: 2, type: 'activity', title: 'Circuito Magico del Agua', location: 'Lima', time: '19:30', cost: 8, maps: 'Circuito Magico del Agua Lima' },
        { d: 2, type: 'local', title: 'Return to hotel', location: 'Lima', time: '22:30', maps: 'Hotel B Lima Barranco' },
        { d: 2, type: 'activity', title: 'Cancelled: Paracas and Ballestas day trip', location: 'Paracas', time: '06:00', status: 'cancelled', maps: 'Ballestas Islands Paracas Peru', details: 'Too much of the day on a bus for a three night stay. Kept here in case the Lima half gets longer.' },
        { d: 3, type: 'flight', title: 'Lima to Cusco', time: '09:15', endTime: '10:40', status: 'booked', cost: 120, details: 'Short hop over the Andes. There is no rail link between the two cities.' },
        { d: 3, end: 10, type: 'stay', title: 'Casa Andina Standard Cusco Koricancha', location: 'Cusco', status: 'booked', cost: 700, maps: 'Casa Andina Standard Cusco Koricancha', details: 'Seven nights a few blocks from the Plaza de Armas.' },
        { d: 3, type: 'activity', title: 'Coricancha temple and the Santo Domingo cloister', location: 'Cusco', time: '15:00', cost: 12, maps: 'Coricancha Cusco' },
        { d: 3, type: 'activity', title: 'Slow first evening at 3,400 metres', location: 'Cusco', maps: 'Plaza de Armas Cusco', details: 'Deliberately untimed and deliberately nothing: the altitude here is roughly twice Denver, and the first evening is not the time to book anything you would be sorry to miss.' },
        { d: 3, type: 'activity', title: 'Dinner: Cicciolina', location: 'Cusco', time: '20:00', est: 40, maps: 'Cicciolina Cusco' },
        { d: 4, type: 'activity', title: 'Sacsayhuaman, Qenqo and Tambomachay', location: 'Cusco', time: '09:00', cost: 25, maps: 'Sacsayhuaman Cusco' },
        { d: 4, type: 'activity', title: 'Lunch: Pachapapa', location: 'Cusco', time: '13:30', est: 25, maps: 'Pachapapa Restaurant San Blas Cusco' },
        { d: 4, type: 'activity', title: 'San Blas lanes and the Cusco cathedral', location: 'Cusco', time: '16:00', cost: 15, maps: 'Cusco Cathedral' },
        { d: 4, type: 'activity', title: 'Dinner: Chicha por Gaston Acurio', location: 'Cusco', time: '20:30', est: 45, maps: 'Chicha por Gaston Acurio Cusco' },
        { d: 5, type: 'activity', title: 'Sacred Valley: Pisac market and ruins', location: 'Pisac', time: '08:00', cost: 70, maps: 'Pisac Archaeological Park Peru' },
        { d: 5, type: 'activity', title: 'Moray terraces and the Maras salt pans', location: 'Maras', time: '13:00', cost: 25, maps: 'Maras Salt Mines Peru' },
        { d: 5, type: 'activity', title: 'Ollantaytambo terraces', location: 'Ollantaytambo', time: '16:30', maps: 'Ollantaytambo Archaeological Site' },
        { d: 5, type: 'activity', title: 'Dinner: Chuncho Ollantaytambo', location: 'Ollantaytambo', time: '19:00', est: 30, maps: 'Chuncho Restaurant Ollantaytambo' },
        { d: 6, type: 'activity', title: 'Machu Picchu by train from Ollantaytambo', location: 'Machu Picchu', time: '05:30', status: 'booked', cost: 310, cur: 'EUR', maps: 'Machu Picchu Sanctuary Peru', details: 'Entry is by timed circuit and the train seat is booked separately from the site ticket.' },
        { d: 6, type: 'activity', title: 'Lunch: Indio Feliz Aguas Calientes', location: 'Aguas Calientes', time: '14:00', est: 30, maps: 'Indio Feliz Aguas Calientes' },
        { d: 6, type: 'activity', title: 'Dinner: Limbus Restobar', location: 'Cusco', time: '21:30', est: 35, maps: 'Limbus Restobar Cusco' },
        { d: 7, type: 'activity', title: 'Rainbow Mountain at Vinicunca', location: 'Vinicunca', time: '04:30', cost: 60, maps: 'Vinicunca Rainbow Mountain Peru' },
        { d: 7, type: 'activity', title: 'Dinner: Morena Peruvian Kitchen', location: 'Cusco', time: '20:00', est: 35, maps: 'Morena Peruvian Kitchen Cusco' },
        { d: 8, type: 'activity', title: 'San Pedro market', location: 'Cusco', time: '09:00', maps: 'Mercado San Pedro Cusco' },
        { d: 8, type: 'activity', title: 'Museo Inka', location: 'Cusco', time: '11:00', cost: 10, maps: 'Museo Inka Cusco' },
        { d: 8, type: 'activity', title: 'Lunch: Green Point', location: 'Cusco', time: '13:30', est: 20, maps: 'Green Point Cusco' },
        { d: 8, type: 'activity', title: 'Chocolate workshop at the ChocoMuseo', location: 'Cusco', time: '16:00', cost: 30, maps: 'ChocoMuseo Cusco' },
        { d: 8, type: 'activity', title: 'Drinks: Museo del Pisco', location: 'Cusco', time: '20:00', est: 25, maps: 'Museo del Pisco Cusco' },
        { d: 9, type: 'activity', title: 'Humantay Lake day hike', location: 'Soraypampa', time: '05:00', cost: 55, maps: 'Humantay Lake Peru' },
        { d: 9, type: 'activity', title: 'Dinner: Kion Cusco', location: 'Cusco', time: '20:00', est: 25, maps: 'Kion Cusco' },
        { d: 10, type: 'flight', title: 'Cusco (CUZ) to Miami (MIA)', time: '11:50', cost: 520, details: 'Connects in Lima. Morning departures from Cusco are the reliable ones.' },
      ],
    },
    {
      // 12 days, PACKED, and the rail is the spine of it.
      id: 'japan',
      startOffset: 90,
      label: 'Japan (Tokyo and Kyoto)',
      summary: 'Fly in from Seoul, five nights in Tokyo, Shinkansen to Kyoto for six more',
      keywords: ['japan', 'tokyo', 'kyoto', 'osaka', 'nippon'],
      localCurrency: 'JPY',
      items: [
        { d: 0, type: 'flight', title: 'Seoul (ICN) to Tokyo (HND)', time: '09:20', endTime: '11:45', status: 'booked', cost: 310, details: 'Carry-on only, seats picked at check-in.' },
        { d: 0, type: 'local', title: 'Haneda Airport to Nihonbashi', time: '12:30', status: 'booked', cost: 12, details: 'Monorail to Hamamatsucho, then one metro change.' },
        { d: 0, end: 5, type: 'stay', title: 'Hotel Ryumeikan Tokyo', location: 'Tokyo', status: 'booked', cost: 980, maps: 'Hotel Ryumeikan Tokyo', details: 'Five nights, a few minutes from Tokyo Station.' },
        { d: 0, type: 'activity', title: 'Dinner: Tonkatsu Maisen Aoyama', location: 'Tokyo', time: '19:00', est: 30, maps: 'Tonkatsu Maisen Aoyama Honten Tokyo' },
        { d: 1, type: 'activity', title: 'Senso-ji and Nakamise street', location: 'Tokyo', time: '09:00', maps: 'Senso-ji Temple Tokyo', details: 'The oldest temple in the city, and the approach street is a market in its own right. Mornings are quieter than afternoons, and the side lanes east of the pagoda are where the older shops sit. Two hours is a comfortable wander.' },
        { d: 1, type: 'activity', title: 'Lunch: Asakusa Imahan', location: 'Tokyo', time: '12:30', est: 45, maps: 'Asakusa Imahan Kokusaidori Tokyo' },
        { d: 1, type: 'activity', title: 'teamLab Planets TOKYO', location: 'Tokyo', time: '15:00', status: 'booked', cost: 3800, cur: 'JPY', maps: 'teamLab Planets TOKYO', details: 'Timed entry, so the slot is picked when you book.' },
        { d: 1, type: 'activity', title: 'Drinks: New York Bar, Park Hyatt Tokyo', location: 'Tokyo', time: '20:30', est: 40, maps: 'New York Bar Park Hyatt Tokyo' },
        { d: 2, type: 'activity', title: 'Tsukiji Outer Market walk', location: 'Tokyo', time: '08:30', maps: 'Tsukiji Outer Market Tokyo' },
        { d: 2, type: 'activity', title: 'Hamarikyu Gardens and the tea house', location: 'Tokyo', time: '10:30', cost: 3, maps: 'Hamarikyu Gardens Tokyo' },
        { d: 2, type: 'activity', title: 'Lunch: Sushizanmai Tsukiji', location: 'Tokyo', time: '12:30', est: 35, maps: 'Sushizanmai Honten Tsukiji Tokyo' },
        { d: 2, type: 'activity', title: 'Dinner: Ichiran Shibuya', location: 'Tokyo', time: '19:30', est: 20, maps: 'Ichiran Shibuya Tokyo' },
        { d: 2, type: 'activity', title: 'Cancelled: Sumo morning practice visit', location: 'Tokyo', time: '07:00', status: 'cancelled', maps: 'Ryogoku Kokugikan Tokyo', details: 'Dropped when the tournament dates moved. Left on the plan as a record of what was considered.' },
        { d: 3, type: 'activity', title: 'Day trip to Nikko: Toshogu shrine', location: 'Nikko', time: '07:40', cost: 95, maps: 'Nikko Toshogu Shrine', details: 'Limited express from Asakusa, then a short bus up to the shrines.' },
        { d: 3, type: 'activity', title: 'Kegon Falls and Lake Chuzenji', location: 'Nikko', time: '13:30', cost: 6, maps: 'Kegon Falls Nikko' },
        { d: 3, type: 'local', title: 'Return to hotel', location: 'Tokyo', time: '21:30', maps: 'Hotel Ryumeikan Tokyo' },
        { d: 3, type: 'activity', title: 'Dinner: Tonki Meguro', location: 'Tokyo', time: '22:00', est: 22, maps: 'Tonki Meguro Tokyo' },
        { d: 4, type: 'activity', title: 'Meiji Jingu and the Harajuku lanes', location: 'Tokyo', time: '09:00', maps: 'Meiji Jingu Tokyo' },
        { d: 4, type: 'activity', title: 'Lunch: Afuri Harajuku', location: 'Tokyo', time: '12:30', est: 16, maps: 'Afuri Harajuku Tokyo' },
        { d: 4, type: 'activity', title: 'Shibuya crossing and Shibuya Sky', location: 'Tokyo', time: '16:00', cost: 18, maps: 'Shibuya Sky Tokyo' },
        { d: 4, type: 'activity', title: 'Omoide Yokocho after dark', location: 'Tokyo', maps: 'Omoide Yokocho Shinjuku Tokyo', details: 'No time set: this is wherever the evening ends up, and the lanes stay busy late.' },
        { d: 5, type: 'activity', title: 'Breakfast: Kimuraya Ginza', location: 'Tokyo', time: '08:00', est: 15, maps: 'Kimuraya Sohonten Ginza Tokyo' },
        { d: 5, type: 'transport', title: 'Tokyo to Kyoto', time: '10:30', endTime: '12:50', status: 'booked', cost: 110, details: 'Tokaido Shinkansen, reserved seat. The right-hand side is the Mount Fuji side.' },
        { d: 5, end: 11, type: 'stay', title: 'Hotel Kanra Kyoto', location: 'Kyoto', status: 'booked', cost: 1180, maps: 'Hotel Kanra Kyoto', details: 'Six nights, walkable from Kyoto Station.' },
        { d: 5, type: 'activity', title: 'Dinner: Katsukura Sanjo Honten', location: 'Kyoto', time: '19:00', est: 28, maps: 'Katsukura Sanjo Honten Kyoto' },
        { d: 6, type: 'activity', title: 'Fushimi Inari Taisha before the crowds', location: 'Kyoto', time: '06:30', maps: 'Fushimi Inari Taisha Kyoto' },
        { d: 6, type: 'activity', title: 'Lunch: Nishiki Market', location: 'Kyoto', time: '12:30', est: 22, maps: 'Nishiki Market Kyoto' },
        { d: 6, type: 'activity', title: 'Kiyomizu-dera and the Higashiyama slopes', location: 'Kyoto', time: '15:00', cost: 4, maps: 'Kiyomizu-dera Kyoto' },
        { d: 6, type: 'activity', title: 'Gion evening walk', location: 'Kyoto', time: '18:30', maps: 'Gion Kyoto' },
        { d: 7, type: 'activity', title: 'Kinkaku-ji golden pavilion', location: 'Kyoto', time: '08:30', cost: 5, maps: 'Kinkaku-ji Kyoto' },
        { d: 7, type: 'activity', title: 'Ryoan-ji rock garden', location: 'Kyoto', time: '10:30', cost: 4, maps: 'Ryoan-ji Kyoto' },
        { d: 7, type: 'activity', title: 'Lunch: Ippudo Nishikikoji', location: 'Kyoto', time: '13:00', est: 24, maps: 'Ippudo Nishikikoji Kyoto' },
        { d: 7, type: 'activity', title: 'Nijo Castle and the nightingale floors', location: 'Kyoto', time: '15:30', cost: 8, maps: 'Nijo Castle Kyoto' },
        { d: 8, type: 'activity', title: 'Arashiyama bamboo grove and Tenryu-ji', location: 'Kyoto', time: '08:30', cost: 6, maps: 'Tenryu-ji Temple Kyoto' },
        { d: 8, type: 'activity', title: 'Iwatayama monkey park', location: 'Kyoto', time: '11:00', cost: 5, maps: 'Iwatayama Monkey Park Kyoto' },
        { d: 8, type: 'activity', title: 'Lunch: Yoshida-ya Arashiyama', location: 'Kyoto', time: '13:30', est: 18, maps: 'Arashiyama Yoshimura Kyoto' },
        { d: 9, type: 'activity', title: 'Day trip to Nara: Todai-ji and the deer park', location: 'Nara', time: '08:30', cost: 40, maps: 'Todai-ji Nara' },
        { d: 9, type: 'activity', title: 'Lunch: Nakatanidou mochi in Nara', location: 'Nara', time: '13:00', est: 10, maps: 'Nakatanidou Nara' },
        { d: 9, type: 'activity', title: 'Dinner: Menbaka Fire Ramen', location: 'Kyoto', time: '19:30', est: 20, maps: 'Menbaka Fire Ramen Kyoto' },
        { d: 10, type: 'activity', title: 'Day trip to Osaka: Osaka Castle and Dotonbori', location: 'Osaka', time: '09:00', cost: 35, maps: 'Osaka Castle' },
        { d: 10, type: 'activity', title: 'Lunch: Kuromon Ichiba Market', location: 'Osaka', time: '12:30', est: 25, maps: 'Kuromon Ichiba Market Osaka' },
        { d: 10, type: 'activity', title: 'Drinks: a Pontocho alley bar', location: 'Kyoto', time: '20:30', est: 30, maps: 'Pontocho Kyoto' },
        { d: 11, type: 'flight', title: 'Osaka (KIX) to Seoul (ICN)', time: '13:40', cost: 290, details: 'Kyoto has no airport of its own. The Haruka express runs from Kyoto Station to KIX.' },
      ],
    },
    {
      // 12 days, coast then city then desert. Ramat Gan is a `local` hop
      // because it is the next municipality over, while Beer Sheva is a real
      // intercity `transport` leg: the two travel types side by side, each for
      // the reason the type exists.
      id: 'israel',
      startOffset: 120,
      label: 'Israel (Tel Aviv and Jerusalem)',
      summary: 'Fly in from Athens, five nights in Tel Aviv, fast train up to Jerusalem',
      keywords: ['israel', 'tel aviv', 'jerusalem', 'haifa', 'ramat gan', 'beer sheva'],
      localCurrency: 'ILS',
      items: [
        { d: 0, type: 'flight', title: 'Athens (ATH) to Tel Aviv (TLV)', time: '08:50', endTime: '11:35', status: 'booked', cost: 230 },
        { d: 0, type: 'local', title: 'Ben Gurion train to Tel Aviv Savidor', time: '12:30', status: 'booked', cost: 5 },
        { d: 0, end: 5, type: 'stay', title: 'The Norman Tel Aviv', location: 'Tel Aviv', status: 'booked', cost: 1100, maps: 'The Norman Tel Aviv', details: 'Five nights a block off Rothschild Boulevard.' },
        { d: 0, type: 'activity', title: 'Dinner: Miznon Ibn Gabirol', location: 'Tel Aviv', time: '19:00', est: 20, maps: 'Miznon Ibn Gabirol Tel Aviv' },
        { d: 1, type: 'activity', title: 'Old Jaffa and the flea market', location: 'Tel Aviv', time: '09:00', maps: 'Old Jaffa Tel Aviv' },
        { d: 1, type: 'activity', title: 'Lunch: Abu Hassan', location: 'Tel Aviv', time: '12:30', est: 12, maps: 'Abu Hassan Ali Karavan Jaffa' },
        { d: 1, type: 'activity', title: 'Carmel Market and the Nahalat Binyamin lanes', location: 'Tel Aviv', time: '16:00', maps: 'Carmel Market Tel Aviv' },
        { d: 1, type: 'activity', title: 'Drinks: Port Said', location: 'Tel Aviv', time: '20:30', est: 18, maps: 'Port Said Tel Aviv' },
        { d: 2, type: 'activity', title: 'Tel Aviv Museum of Art', location: 'Tel Aviv', time: '10:00', status: 'booked', cost: 50, cur: 'ILS', maps: 'Tel Aviv Museum of Art', details: 'Two connected buildings, and the newer wing is the reason to come: the galleries spiral down around a daylit well rather than sitting in a row. Allow a couple of hours, and check the closing day before you plan around it.' },
        { d: 2, type: 'activity', title: 'Dinner: Shila', location: 'Tel Aviv', time: '20:00', est: 55, maps: 'Shila Restaurant Tel Aviv' },
        { d: 2, type: 'activity', title: 'Cancelled: Timna Park and two nights in Eilat', location: 'Eilat', time: '07:00', status: 'cancelled', maps: 'Timna Park Israel', details: 'Four hours each way for a trip already going to the Dead Sea. Kept here for a version of this trip that flies south.' },
        { d: 3, type: 'local', title: 'Tel Aviv to Ramat Gan', time: '09:30', cost: 2, details: 'Local, not intercity: Ramat Gan is the next municipality over and the city bus crosses in about twenty minutes on the same fare as any ride inside Tel Aviv. No ticket to book and nothing to plan around.' },
        { d: 3, type: 'activity', title: 'Ramat Gan Safari open park', location: 'Ramat Gan', time: '10:15', cost: 20, maps: 'Ramat Gan Safari Zoological Center' },
        { d: 3, type: 'activity', title: 'Lunch: Shipudei Hatikva in Ramat Gan', location: 'Ramat Gan', time: '13:30', est: 18, maps: 'Ramat Gan Israel' },
        { d: 4, type: 'activity', title: 'Bauhaus walking tour of the White City', location: 'Tel Aviv', time: '10:00', cost: 25, maps: 'Bauhaus Center Tel Aviv' },
        { d: 4, type: 'activity', title: 'Beach afternoon on the Tayelet promenade', location: 'Tel Aviv', maps: 'Tel Aviv Promenade', details: 'Untimed: whatever is left of the afternoon after the walking tour runs over.' },
        { d: 4, type: 'activity', title: 'Dinner: Tzfon Abraxas', location: 'Tel Aviv', time: '20:00', est: 45, maps: 'Tzfon Abraxas Tel Aviv' },
        { d: 5, type: 'activity', title: 'Breakfast: Benedict Rothschild', location: 'Tel Aviv', time: '08:00', est: 18, maps: 'Benedict Rothschild Tel Aviv' },
        { d: 5, type: 'transport', title: 'Tel Aviv to Jerusalem', time: '10:24', endTime: '10:56', status: 'booked', cost: 6, details: 'Fast train from Savidor to Yitzhak Navon, then the light rail into the centre. The line runs on a reduced timetable over the weekend.' },
        { d: 5, end: 11, type: 'stay', title: 'YMCA Three Arches Hotel', location: 'Jerusalem', status: 'booked', cost: 840, maps: 'YMCA Three Arches Hotel Jerusalem', details: 'Six nights on King David Street.' },
        { d: 5, type: 'activity', title: 'Dinner: Machneyuda', location: 'Jerusalem', time: '19:30', est: 60, maps: 'Machneyuda Jerusalem' },
        { d: 6, type: 'activity', title: 'Old City walk through the four quarters', location: 'Jerusalem', time: '08:30', cost: 40, maps: 'Jaffa Gate Jerusalem', details: 'A walled square kilometre that takes a morning at a slow pace, and a guide is worth it simply for the layout. Dress is conservative at the religious sites, several of which close early in the afternoon, so the order you walk them in matters.' },
        { d: 6, type: 'activity', title: 'Lunch: Mahane Yehuda Market', location: 'Jerusalem', time: '13:00', est: 15, maps: 'Mahane Yehuda Market Jerusalem' },
        { d: 6, type: 'activity', title: 'Tower of David museum', location: 'Jerusalem', time: '16:00', cost: 20, maps: 'Tower of David Museum Jerusalem' },
        { d: 7, type: 'activity', title: 'Yad Vashem', location: 'Jerusalem', time: '09:30', maps: 'Yad Vashem Jerusalem', details: 'Free entry, and the light rail stops at the foot of the hill.' },
        { d: 7, type: 'activity', title: 'Mount of Olives viewpoint', location: 'Jerusalem', time: '15:00', maps: 'Mount of Olives Jerusalem' },
        { d: 7, type: 'activity', title: 'Dinner: Anna Italian Cafe', location: 'Jerusalem', time: '19:30', est: 30, maps: 'Anna Italian Cafe Jerusalem' },
        { d: 8, type: 'transport', title: 'Jerusalem to Beer Sheva', time: '08:05', endTime: '09:20', status: 'booked', cost: 8, details: 'Intercity train south, a bit over an hour each way, so this one is a real ticket rather than a city fare.' },
        { d: 8, type: 'activity', title: "Abraham's Well visitor centre", location: 'Beer Sheva', time: '10:00', cost: 12, maps: "Abraham's Well Beer Sheva" },
        { d: 8, type: 'activity', title: 'Lunch: the Bedouin market stalls', location: 'Beer Sheva', time: '13:00', est: 14, maps: 'Beer Sheva Bedouin Market' },
        { d: 8, type: 'transport', title: 'Beer Sheva to Jerusalem', time: '17:10', endTime: '18:25', status: 'booked', cost: 8 },
        { d: 9, type: 'activity', title: 'Masada sunrise and the Dead Sea', location: 'Masada', time: '03:30', cost: 95, maps: 'Masada National Park Israel', details: 'The cable car does not run that early, so the sunrise version is the Snake Path on foot. The Dead Sea shore stops are on the way back, and the salt finds every scratch you have.' },
        { d: 9, type: 'activity', title: 'Dinner: Hamotzi Jerusalem', location: 'Jerusalem', time: '19:30', est: 35, maps: 'Hamotzi Restaurant Jerusalem' },
        { d: 10, type: 'activity', title: 'Israel Museum and the Shrine of the Book', location: 'Jerusalem', time: '10:00', cost: 25, maps: 'Israel Museum Jerusalem' },
        { d: 10, type: 'activity', title: 'Lunch: Azura in Mahane Yehuda', location: 'Jerusalem', time: '13:30', est: 20, maps: 'Azura Restaurant Jerusalem' },
        { d: 10, type: 'activity', title: 'Ramparts walk on the Old City walls', location: 'Jerusalem', time: '16:00', cost: 6, maps: 'Jerusalem Ramparts Walk' },
        { d: 11, type: 'transport', title: 'Jerusalem to Tel Aviv', time: '09:30', endTime: '10:05', status: 'booked', cost: 6, details: 'Same fast line back, timed for the flight.' },
        { d: 11, type: 'flight', title: 'Tel Aviv (TLV) to Athens (ATH)', time: '14:20', cost: 245, details: 'Departure screening takes longer than most airports, so allow three hours.' },
      ],
    },
    {
      // 13 days, street food and coast, and the cheap end of the budget spread:
      // guesthouses, single-figure meals and a domestic hop that costs less
      // than one Iceland dinner.
      id: 'vietnam',
      startOffset: 150,
      label: 'Vietnam (Hanoi and Da Nang)',
      summary: 'Fly in from Hong Kong, five nights in Hanoi, down the coast to Da Nang on a backpacker budget',
      keywords: ['vietnam', 'hanoi', 'da nang', 'danang', 'hoi an', 'saigon', 'ho chi minh'],
      localCurrency: 'VND',
      items: [
        { d: 0, type: 'flight', title: 'Hong Kong (HKG) to Hanoi (HAN)', time: '10:40', endTime: '12:20', status: 'booked', cost: 740, cur: 'HKD' },
        { d: 0, type: 'local', title: 'Airport bus 86 to the Old Quarter', time: '13:15', status: 'booked', cost: 2 },
        { d: 0, end: 5, type: 'stay', title: 'Hanoi La Siesta Premium Hang Be', location: 'Hanoi', status: 'booked', cost: 175, maps: 'Hanoi La Siesta Premium Hang Be', details: 'Five nights in the Old Quarter, about thirty five a night.' },
        { d: 0, type: 'activity', title: 'Dinner: Cha Ca Thang Long', location: 'Hanoi', time: '19:00', est: 8, maps: 'Cha Ca Thang Long Hanoi' },
        { d: 1, type: 'activity', title: 'Temple of Literature', location: 'Hanoi', time: '08:30', status: 'booked', cost: 3, maps: 'Temple of Literature Hanoi', details: 'The oldest university in the country, laid out as five courtyards that get quieter the further in you walk. The stone stelae on their tortoises in the third courtyard are the part people miss because they are looking for the pavilion on the banknote.' },
        { d: 1, type: 'activity', title: 'Lunch: Bun Cha Huong Lien', location: 'Hanoi', time: '12:00', est: 4, maps: 'Bun Cha Huong Lien Hanoi' },
        { d: 1, type: 'activity', title: 'Hoan Kiem lake and Ngoc Son temple', location: 'Hanoi', time: '16:00', cost: 2, maps: 'Ngoc Son Temple Hanoi' },
        { d: 1, type: 'activity', title: 'Drinks: bia hoi on Ta Hien', location: 'Hanoi', time: '20:30', est: 3, maps: 'Ta Hien Street Hanoi' },
        { d: 2, type: 'activity', title: 'Ha Long Bay day cruise', location: 'Ha Long', time: '07:30', cost: 55, maps: 'Ha Long Bay Vietnam' },
        { d: 2, type: 'local', title: 'Return to the guesthouse', location: 'Hanoi', time: '20:30', maps: 'Hanoi La Siesta Premium Hang Be' },
        { d: 3, type: 'activity', title: 'Train Street coffee and the Long Bien bridge', location: 'Hanoi', maps: 'Long Bien Bridge Hanoi', details: 'No time set: the trains come through twice in the evening and the cafes only let you sit when one is due.' },
        { d: 3, type: 'activity', title: 'Hoa Lo Prison museum', location: 'Hanoi', time: '10:00', cost: 2, maps: 'Hoa Lo Prison Hanoi' },
        { d: 3, type: 'activity', title: 'Dinner: Quan An Ngon', location: 'Hanoi', time: '19:30', est: 6, maps: 'Quan An Ngon Hanoi' },
        { d: 3, type: 'activity', title: 'Cancelled: Water puppet theatre', location: 'Hanoi', time: '18:00', status: 'cancelled', maps: 'Thang Long Water Puppet Theatre Hanoi', details: 'Sold out for the evening we wanted. Left on the plan in case a later slot opens up.' },
        { d: 4, type: 'activity', title: 'Ninh Binh: Trang An boat ride and Mua Cave', location: 'Ninh Binh', time: '07:00', cost: 45, maps: 'Trang An Ninh Binh Vietnam' },
        { d: 5, type: 'flight', title: 'Hanoi to Da Nang', time: '11:05', endTime: '12:25', status: 'booked', cost: 38, details: 'The Reunification Express covers this overland, but it is a long ride against a short flight.' },
        { d: 5, end: 12, type: 'stay', title: 'Fusion Suites Da Nang Beach', location: 'Da Nang', status: 'booked', cost: 315, maps: 'Fusion Suites Da Nang Beach', details: 'Seven nights on My Khe beach, about forty five a night.' },
        { d: 5, type: 'activity', title: 'Dinner: Madame Lan', location: 'Da Nang', time: '19:00', est: 7, maps: 'Madame Lan Restaurant Da Nang' },
        { d: 6, type: 'activity', title: 'Hoi An ancient town', location: 'Hoi An', time: '10:00', cost: 5, maps: 'Hoi An Ancient Town' },
        { d: 6, type: 'activity', title: 'Lunch: Banh Mi Phuong', location: 'Hoi An', time: '13:00', est: 2, maps: 'Banh Mi Phuong Hoi An' },
        { d: 6, type: 'activity', title: 'Lantern boats on the Thu Bon at dusk', location: 'Hoi An', time: '18:30', cost: 3, maps: 'Thu Bon River Hoi An' },
        { d: 7, type: 'activity', title: 'Marble Mountains', location: 'Da Nang', time: '08:30', cost: 4, maps: 'Marble Mountains Da Nang' },
        { d: 7, type: 'activity', title: 'My Khe beach afternoon', location: 'Da Nang', time: '14:00', maps: 'My Khe Beach Da Nang' },
        { d: 7, type: 'activity', title: 'Dinner: Bo Ne Ba Hoa', location: 'Da Nang', time: '19:30', est: 5, maps: 'Bo Ne Ba Hoa Da Nang' },
        { d: 8, type: 'activity', title: 'Hai Van Pass with a rider', location: 'Da Nang', time: '08:00', cost: 25, maps: 'Hai Van Pass Vietnam' },
        { d: 8, type: 'activity', title: 'Lunch: An Cu seafood in Lang Co', location: 'Lang Co, Vietnam', time: '13:00', est: 4, maps: 'Lang Co Vietnam' },
        { d: 9, type: 'activity', title: 'Hue: the Citadel and the royal tombs', location: 'Hue', time: '07:30', cost: 20, maps: 'Imperial City Hue' },
        { d: 9, type: 'activity', title: 'Dinner: Bun Cha Ca 109', location: 'Da Nang', time: '20:00', est: 4, maps: 'Bun Cha Ca 109 Da Nang' },
        { d: 10, type: 'activity', title: 'Ba Na Hills and the Golden Bridge', location: 'Da Nang', time: '08:30', cost: 40, maps: 'Golden Bridge Ba Na Hills Vietnam' },
        { d: 10, type: 'activity', title: 'Drinks: Sky36 rooftop', location: 'Da Nang', time: '21:00', est: 8, maps: 'Sky36 Da Nang' },
        { d: 11, type: 'activity', title: 'Museum of Cham Sculpture', location: 'Da Nang', time: '09:00', cost: 3, maps: 'Museum of Cham Sculpture Da Nang' },
        { d: 11, type: 'activity', title: 'Cooking class in Hoi An', location: 'Hoi An', time: '13:00', cost: 30, maps: 'Hoi An Cooking Class Vietnam' },
        { d: 11, type: 'activity', title: 'Lunch: Morning Glory Hoi An', location: 'Hoi An', time: '11:30', est: 6, maps: 'Morning Glory Restaurant Hoi An' },
        { d: 12, type: 'flight', title: 'Da Nang (DAD) to Hong Kong (HKG)', time: '13:50', cost: 110 },
      ],
    },
    {
      // 14 days, and the clearest split in the library: seven packed city days
      // followed by seven that are mostly beach, two of them with nothing
      // scheduled at all.
      id: 'thailand',
      startOffset: 180,
      label: 'Thailand (Bangkok and Krabi)',
      summary: 'Fly in from Singapore, a packed week in Bangkok, then a slow week on the Krabi coast',
      keywords: ['thailand', 'bangkok', 'chiang mai', 'phuket', 'krabi', 'railay', 'siam'],
      localCurrency: 'THB',
      items: [
        { d: 0, type: 'flight', title: 'Singapore (SIN) to Bangkok (BKK)', time: '08:45', endTime: '10:15', status: 'booked', cost: 180 },
        { d: 0, type: 'local', title: 'Airport Rail Link to Phaya Thai', time: '11:15', status: 'booked', cost: 5 },
        { d: 0, end: 7, type: 'stay', title: 'Riva Surya Bangkok', location: 'Bangkok', status: 'booked', cost: 700, maps: 'Riva Surya Bangkok', details: 'Seven nights on the river side of the old town.' },
        { d: 0, type: 'activity', title: 'Dinner: Thipsamai', location: 'Bangkok', time: '19:00', est: 12, maps: 'Thipsamai Pad Thai Bangkok' },
        { d: 1, type: 'activity', title: 'Grand Palace and Wat Phra Kaew', location: 'Bangkok', time: '08:30', status: 'booked', cost: 500, cur: 'THB', maps: 'Grand Palace Bangkok', details: 'The dress code is enforced at the gate: shoulders and knees covered for everyone, no sheer fabric. Going early is worth it for the heat as much as the crowds, and Wat Pho is a ten minute walk south when you are done.' },
        { d: 1, type: 'activity', title: 'Wat Pho reclining Buddha', location: 'Bangkok', time: '11:30', cost: 10, maps: 'Wat Pho Bangkok' },
        { d: 1, type: 'activity', title: 'Lunch: Err Urban Rustic Thai', location: 'Bangkok', time: '13:30', est: 18, maps: 'Err Urban Rustic Thai Bangkok' },
        { d: 1, type: 'activity', title: 'Drinks: Sky Bar at Lebua', location: 'Bangkok', time: '18:30', est: 30, maps: 'Sky Bar Lebua Bangkok' },
        { d: 2, type: 'activity', title: 'Chatuchak Weekend Market', location: 'Bangkok', time: '10:00', maps: 'Chatuchak Weekend Market Bangkok' },
        { d: 2, type: 'activity', title: 'Lunch: Or Tor Kor Market', location: 'Bangkok', time: '13:00', est: 10, maps: 'Or Tor Kor Market Bangkok' },
        { d: 2, type: 'activity', title: 'Jim Thompson House', location: 'Bangkok', time: '15:30', cost: 6, maps: 'Jim Thompson House Bangkok' },
        { d: 2, type: 'activity', title: 'Dinner: Jay Fai', location: 'Bangkok', time: '19:30', est: 60, maps: 'Jay Fai Bangkok' },
        { d: 3, type: 'activity', title: 'Chao Phraya river boat to Wat Arun', location: 'Bangkok', time: '09:30', cost: 4, maps: 'Wat Arun Bangkok' },
        { d: 3, type: 'activity', title: 'Wat Saket and the Golden Mount', location: 'Bangkok', time: '14:00', cost: 3, maps: 'Wat Saket Bangkok' },
        { d: 3, type: 'activity', title: 'Yaowarat street food crawl', location: 'Bangkok', maps: 'Yaowarat Road Bangkok', details: 'Untimed: Chinatown gets going somewhere after dark and there is nothing to book, so this floats to whenever the day runs out.' },
        { d: 3, type: 'local', title: 'Return to hotel', location: 'Bangkok', time: '23:30', maps: 'Riva Surya Bangkok' },
        { d: 4, type: 'activity', title: 'Ayutthaya day trip', location: 'Ayutthaya', time: '07:00', cost: 45, maps: 'Ayutthaya Historical Park' },
        { d: 4, type: 'activity', title: 'Dinner: Supanniga Eating Room', location: 'Bangkok', time: '20:00', est: 25, maps: 'Supanniga Eating Room Bangkok' },
        { d: 5, type: 'activity', title: 'Thai cooking class, half day', location: 'Bangkok', time: '09:00', cost: 40, maps: 'Silom Thai Cooking School Bangkok' },
        { d: 5, type: 'activity', title: 'Lumphini Park in the late afternoon', location: 'Bangkok', time: '16:30', maps: 'Lumphini Park Bangkok' },
        { d: 5, type: 'activity', title: 'Drinks: Octave rooftop', location: 'Bangkok', time: '20:00', est: 22, maps: 'Octave Rooftop Bar Bangkok' },
        { d: 5, type: 'activity', title: 'Cancelled: Erawan Museum and Ancient City', location: 'Samut Prakan', time: '10:00', status: 'cancelled', maps: 'Ancient City Muang Boran Samut Prakan', details: 'A whole day out of an already full week. Left on the plan for a trip that skips the cooking class.' },
        { d: 6, type: 'activity', title: 'Maeklong railway market and Damnoen Saduak', location: 'Samut Songkhram', time: '06:30', cost: 35, maps: 'Maeklong Railway Market Thailand' },
        { d: 6, type: 'activity', title: 'Muay Thai at Rajadamnern Stadium', location: 'Bangkok', time: '18:30', cost: 55, maps: 'Rajadamnern Stadium Bangkok' },
        { d: 6, type: 'activity', title: 'Dinner: Nai Ek Roll Noodle', location: 'Bangkok', time: '22:00', est: 8, maps: 'Nai Ek Roll Noodle Bangkok' },
        { d: 7, type: 'flight', title: 'Bangkok to Krabi', time: '11:20', endTime: '12:40', status: 'booked', cost: 60, details: 'Domestic hop from Don Mueang. The overnight bus and the sleeper train are the slow, cheaper alternatives.' },
        { d: 7, end: 13, type: 'stay', title: 'Rayavadee Krabi', location: 'Krabi', status: 'booked', cost: 1150, maps: 'Rayavadee Krabi', details: 'Six nights on Phranang beach. Two of these days have nothing planned on purpose.' },
        { d: 7, type: 'activity', title: 'Dinner: The Raya Dining', location: 'Krabi', time: '19:30', est: 45, maps: 'Rayavadee Krabi' },
        { d: 8, type: 'activity', title: 'Railay and Phranang beach by longtail', location: 'Railay', time: '10:00', cost: 10, maps: 'Railay Beach Krabi' },
        { d: 8, type: 'activity', title: 'Lunch: Railay beach shack', location: 'Railay', time: '13:00', est: 9, maps: 'Railay Beach Krabi' },
        { d: 10, type: 'activity', title: 'Four Islands longtail tour', location: 'Krabi', time: '09:00', cost: 25, maps: 'Four Islands Tour Krabi Thailand' },
        { d: 12, type: 'activity', title: 'Ao Nang beach afternoon', location: 'Ao Nang', maps: 'Ao Nang Beach Krabi', details: 'Nothing booked and no time set. This is the last full day and it is meant to stay that way.' },
        { d: 12, type: 'activity', title: 'Dinner: Krua Thara Ao Nang', location: 'Ao Nang', time: '19:30', est: 20, maps: 'Krua Thara Restaurant Ao Nang' },
        { d: 13, type: 'flight', title: 'Krabi (KBV) to Singapore (SIN)', time: '14:10', cost: 200 },
      ],
    },
    {
      // 30 days, and the one that is not a two-city trip: a coast-to-coast
      // drive with eighteen overnight stops, so the day this template exists
      // to exercise is the DRIVING day. Long legs carry a light load and a
      // couple of roadside stops; city days carry a full one. It is also the
      // only template with a foreign-currency FLIGHT rather than a foreign
      // -currency attraction, because the ticket is the only thing on a
      // domestic road trip that gets bought abroad.
      id: 'usa',
      startOffset: 210,
      label: 'USA (New York to San Francisco road trip)',
      summary: 'Fly in from London, drive coast to coast in thirty days, eighteen overnight stops and a lot of roadside America',
      keywords: ['usa', 'united states', 'america', 'route 66', 'new york', 'nyc', 'washington dc',
        'nashville', 'memphis', 'new orleans', 'austin', 'san antonio', 'santa fe',
        'las vegas', 'vegas', 'los angeles', 'san francisco', 'grand canyon'],
      localCurrency: 'USD',
      items: [
        // ---- New York, three nights ----
        { d: 0, type: 'flight', title: 'London (LHR) to New York (JFK)', time: '09:15', endTime: '12:20', status: 'booked', cost: 505, cur: 'GBP', details: 'Open jaw: in to New York, home out of San Francisco, booked as one ticket. Seven hours out and five time zones back, so it is still lunchtime when you land.' },
        { d: 0, type: 'local', title: 'AirTrain and the subway into Manhattan', time: '13:30', status: 'booked', cost: 12 },
        { d: 0, end: 3, type: 'stay', title: 'Pod 51 Hotel', location: 'New York', status: 'booked', cost: 780, maps: 'Pod 51 Hotel New York', details: 'Three nights in Midtown East. Small rooms on purpose: the car is not collected until day four and nothing here needs parking.' },
        { d: 0, type: 'activity', title: "Dinner: Katz's Delicatessen", location: 'New York', time: '18:30', est: 32, maps: "Katz's Delicatessen New York" },
        { d: 0, type: 'activity', title: 'The whispering gallery under Grand Central', location: 'New York', maps: 'Grand Central Terminal New York', details: 'No time set: it is four minutes from the hotel, it is free, and the tiled arches outside the Oyster Bar carry a whisper diagonally across the corner at any hour the station is open.' },

        { d: 1, type: 'activity', title: 'Staten Island Ferry past the Statue of Liberty', location: 'New York', time: '08:30', maps: 'Staten Island Ferry Whitehall Terminal New York', details: 'The best view of the harbour in the city is on a commuter boat that costs nothing, runs every half hour and does not sell tickets because there is nothing to sell. Stay on the west rail going out, walk straight back on at St George, and the whole round trip takes about fifty minutes.' },
        { d: 1, type: 'activity', title: 'The High Line and Chelsea Market', location: 'New York', time: '11:00', maps: 'The High Line New York' },
        { d: 1, type: 'activity', title: "Lunch: Joe's Pizza on Carmine Street", location: 'New York', time: '13:00', est: 7, maps: "Joe's Pizza Carmine Street New York" },
        { d: 1, type: 'activity', title: 'The City Reliquary, Williamsburg', location: 'New York', time: '15:30', cost: 8, maps: 'City Reliquary Museum Brooklyn', details: 'A shopfront museum of New York rubbish held as though it were treasure: seltzer bottles, subway tokens, a chunk of the old Penn Station, a shrine to Jackie Robinson. It opens a few afternoons a week, so check before crossing the river.' },
        { d: 1, type: 'activity', title: "Drinks: Please Don't Tell", location: 'New York', time: '21:00', est: 45, maps: "Please Don't Tell PDT New York", details: 'Entered through the phone box inside a hot dog shop on St Marks Place. You pick up the receiver, somebody answers, and the back wall opens.' },

        { d: 2, type: 'activity', title: 'Coney Island: the Cyclone and the boardwalk', location: 'New York', time: '11:00', cost: 15, maps: 'Luna Park Coney Island Brooklyn' },
        { d: 2, type: 'activity', title: "Lunch: Nathan's Famous on Surf Avenue", location: 'New York', time: '13:00', est: 14, maps: "Nathan's Famous Coney Island" },
        { d: 2, type: 'activity', title: 'Coney Island Circus Sideshow', location: 'New York', time: '15:00', cost: 15, maps: 'Coney Island USA Sideshow Brooklyn', details: 'Sword swallowing, fire eating and a snake charmer, in what is billed as the last permanently housed ten-in-one sideshow in the country. The building upstairs is a museum about itself.' },
        { d: 2, type: 'local', title: 'Q train back to the hotel', location: 'New York', time: '17:30', cost: 3, maps: 'Pod 51 Hotel New York' },
        { d: 2, type: 'activity', title: 'Dinner: Grand Central Oyster Bar', location: 'New York', time: '19:30', est: 60, maps: 'Grand Central Oyster Bar New York' },
        { d: 2, type: 'activity', title: 'Cancelled: Broadway evening show', location: 'New York', time: '20:00', status: 'cancelled', maps: 'Richard Rodgers Theatre New York', details: 'Nothing left under three hundred dollars a seat on these dates. Left on the plan in case a day-of lottery comes through.' },

        // ---- collect the car, Philadelphia on the way, two nights in Washington ----
        { d: 3, type: 'activity', title: 'Collect the rental car, Midtown West', location: 'New York', time: '08:00', status: 'booked', cost: 1980, maps: 'Hertz West 43rd Street New York', details: 'Twenty-six days one way, New York to San Francisco. The one-way drop charge is most of what makes this number look like that, and it is worth pricing an airport pickup against a Manhattan one before booking: the garage rate here is high and the traffic getting out is worse.' },
        { d: 3, type: 'transport', title: 'New York to Washington DC', time: '09:00', endTime: '17:00', status: 'booked', cost: 62, details: 'About four and a half hours of actual driving on the New Jersey Turnpike and I-95, split by three hours in Philadelphia. Tolls are the whole cost of this leg; the fuel is barely a third of it.' },
        { d: 3, type: 'activity', title: 'Run the Rocky steps at the Art Museum', location: 'Philadelphia', time: '11:30', maps: 'Rocky Steps Philadelphia Museum of Art' },
        { d: 3, type: 'activity', title: "Lunch: Jim's South St cheesesteak", location: 'Philadelphia', time: '12:45', est: 15, maps: "Jim's South Street Philadelphia", details: 'Order it the local way or hold the queue up: the cheese first, then whether you want onions. Whiz wit, provolone witout, and so on.' },
        { d: 3, type: 'activity', title: "Philadelphia's Magic Gardens", location: 'Philadelphia', time: '14:00', cost: 15, maps: "Philadelphia's Magic Gardens", details: 'Half a city block of tunnels and terraces mosaicked out of broken bottles, bicycle wheels and dinner plates by one man over three decades. He tiled most of the neighbourhood too, so look at the walls on the walk back to the car.' },
        { d: 3, end: 5, type: 'stay', title: 'Kimpton Hotel Monaco Washington DC', location: 'Washington DC', status: 'booked', cost: 520, maps: 'Kimpton Hotel Monaco Washington DC', details: 'Two nights in Penn Quarter, ten minutes walk from the Mall.' },
        { d: 3, type: 'activity', title: "Dinner: Ben's Chili Bowl", location: 'Washington DC', time: '19:30', est: 18, maps: "Ben's Chili Bowl Washington DC" },

        { d: 4, type: 'activity', title: 'The Mall monuments by bike', location: 'Washington DC', time: '09:00', cost: 25, maps: 'Lincoln Memorial Washington DC', details: 'The Mall is two miles end to end and everybody underestimates it on foot. A docked bike costs less than a coffee for the morning.' },
        { d: 4, type: 'activity', title: 'National Air and Space Museum', location: 'Washington DC', time: '11:30', maps: 'National Air and Space Museum Washington DC', details: 'Free, like every Smithsonian, but entry runs on a timed pass you have to claim online first.' },
        { d: 4, type: 'activity', title: 'Lunch: Union Market', location: 'Washington DC', time: '14:00', est: 20, maps: 'Union Market Washington DC' },
        { d: 4, type: 'activity', title: 'The Exorcist steps, Georgetown', location: 'Washington DC', time: '16:30', maps: 'The Exorcist Steps Georgetown Washington DC', details: 'Seventy-five near-vertical steps between M Street and Prospect Street, padded with rubber for the film and now an official city landmark. Locals run them for exercise, which is its own kind of horror.' },
        { d: 4, type: 'activity', title: 'Dinner: Old Ebbitt Grill', location: 'Washington DC', time: '19:30', est: 55, maps: 'Old Ebbitt Grill Washington DC' },

        // ---- the longest drive of the trip: down the Shenandoah Valley ----
        { d: 5, type: 'transport', title: 'Washington DC to Asheville', time: '07:30', endTime: '18:30', status: 'booked', cost: 78, details: 'Eight hours of road, the longest single leg of the trip: I-81 the whole length of the Shenandoah Valley, then I-26 over the Blue Ridge into North Carolina. Nothing else is booked into this day on purpose, and the one stop in the middle of it is deliberately ridiculous.' },
        { d: 5, type: 'activity', title: 'Dinosaur Kingdom II, Natural Bridge', location: 'Natural Bridge, Virginia', time: '11:30', cost: 16, maps: 'Dinosaur Kingdom II Natural Bridge Virginia', details: 'A hillside of hand-built dinosaurs fighting Union soldiers, on the premise that the army tried to weaponise them in 1863. Built by the sculptor who also made the full-size polystyrene Stonehenge that used to sit down the road, and every bit as committed to the bit as that sounds.' },
        { d: 5, type: 'activity', title: 'Lunch: Pink Cadillac Diner, Natural Bridge', location: 'Natural Bridge, Virginia', time: '13:15', est: 16, maps: 'Pink Cadillac Diner Natural Bridge Virginia' },
        { d: 5, end: 6, type: 'stay', title: 'The Foundry Hotel Asheville', location: 'Asheville', status: 'booked', cost: 215, maps: 'The Foundry Hotel Asheville', details: 'One night downtown, in the old steel works that supplied the Biltmore.' },
        { d: 5, type: 'activity', title: 'Dinner: Buxton Hall Barbecue', location: 'Asheville', time: '19:45', est: 32, maps: 'Buxton Hall Barbecue Asheville' },

        // ---- over the Smokies to Nashville ----
        { d: 6, type: 'transport', title: 'Asheville to Nashville', time: '08:00', endTime: '17:45', status: 'booked', cost: 58, details: 'Six and a half hours if you drove it straight, which nobody does: the road crosses Great Smoky Mountains National Park on Newfound Gap Road and comes out the other side in Gatlinburg.' },
        { d: 6, type: 'activity', title: 'Newfound Gap Road over the Smokies', location: 'Great Smoky Mountains National Park', time: '09:30', maps: 'Newfound Gap Great Smoky Mountains National Park', details: 'The most visited national park in the country and it charges nothing to drive through it. The gap sits at 5,046 feet on the state line, and the pull-off at Morton Overlook is the one worth stopping at.' },
        { d: 6, type: 'activity', title: 'The Salt and Pepper Shaker Museum, Gatlinburg', location: 'Gatlinburg', time: '12:00', cost: 3, maps: 'Salt and Pepper Shaker Museum Gatlinburg Tennessee', details: 'Twenty thousand sets of salt and pepper shakers in a building off the parkway, assembled by an archaeologist who started collecting pepper mills and could not stop. The three dollars comes off anything you buy.' },
        { d: 6, type: 'activity', title: 'Lunch: Pancake Pantry, Gatlinburg', location: 'Gatlinburg', time: '13:15', est: 16, maps: 'Pancake Pantry Gatlinburg Tennessee' },
        { d: 6, end: 8, type: 'stay', title: 'Noelle Nashville', location: 'Nashville', status: 'booked', cost: 470, maps: 'Noelle Nashville', details: 'Two nights on Fourth Avenue, one block off Lower Broadway.' },
        { d: 6, type: 'activity', title: 'The honky-tonks on Lower Broadway', location: 'Nashville', maps: "Robert's Western World Nashville", details: 'Untimed on purpose. Bands start in the early afternoon and change every couple of hours, nobody charges at the door, and the whole point is walking in and out of four of them until one holds you. Robert\'s is the one that still books proper honky-tonk.' },

        { d: 7, type: 'activity', title: 'The full-size Parthenon in Centennial Park', location: 'Nashville', time: '09:30', cost: 10, maps: 'Parthenon Centennial Park Nashville', details: 'An exact concrete replica of the Parthenon, built for a fair in 1897 and never taken down, with a gilded forty-two foot Athena standing inside it. Nashville has called itself the Athens of the South ever since, and this is the receipt.' },
        { d: 7, type: 'activity', title: "Lunch: Hattie B's Hot Chicken", location: 'Nashville', time: '12:30', est: 17, maps: "Hattie B's Hot Chicken Nashville", details: 'Order one step below whatever heat you think you can handle. Shut the Cluck Up is not a name they chose lightly.' },
        { d: 7, type: 'activity', title: 'RCA Studio B on Music Row', location: 'Nashville', time: '15:00', cost: 56, maps: 'RCA Studio B Nashville', details: 'The room where Elvis cut over two hundred sides and Dolly Parton cut Jolene. Tours leave from the Country Music Hall of Fame and the ticket covers both.' },
        { d: 7, type: 'activity', title: 'Grand Ole Opry', location: 'Nashville', time: '19:00', status: 'booked', cost: 92, maps: 'Grand Ole Opry Nashville' },
        { d: 7, type: 'local', title: 'Ride back to the hotel from Opryland', location: 'Nashville', time: '22:15', cost: 32, maps: 'Noelle Nashville' },

        // ---- Memphis ----
        { d: 8, type: 'transport', title: 'Nashville to Memphis', time: '08:30', endTime: '11:45', status: 'booked', cost: 34, details: 'Three hours west on I-40. Casey Jones Village at Jackson is signposted off it if the day needs padding, and it is exactly as odd as it sounds.' },
        { d: 8, end: 10, type: 'stay', title: 'Central Station Memphis', location: 'Memphis', status: 'booked', cost: 385, maps: 'Central Station Memphis Hotel', details: 'Two nights in the old Illinois Central railway station in South Main, with the Amtrak platform still working underneath.' },
        { d: 8, type: 'activity', title: 'Graceland', location: 'Memphis', time: '13:30', cost: 85, maps: 'Graceland Memphis', details: 'Kept exactly as it was in 1977, which turns out to be the reason to go: the Jungle Room with green shag carpet on the ceiling, a mirrored stairwell, three televisions set into one wall. The house is smaller than the myth and the taste is louder.' },
        { d: 8, type: 'activity', title: 'Drinks: live blues at the Rum Boogie Cafe', location: 'Memphis', time: '18:30', est: 26, maps: 'Rum Boogie Cafe Beale Street Memphis' },
        { d: 8, type: 'activity', title: 'Dinner: Charlie Vergos Rendezvous', location: 'Memphis', time: '20:30', est: 38, maps: 'Charlie Vergos Rendezvous Memphis' },

        { d: 9, type: 'activity', title: 'Sun Studio', location: 'Memphis', time: '09:30', cost: 19, maps: 'Sun Studio Memphis' },
        { d: 9, type: 'activity', title: 'The Peabody duck march', location: 'Memphis', time: '11:00', maps: 'The Peabody Memphis', details: 'Five mallards take the lift down from a rooftop palace at eleven every morning, walk a red carpet to the lobby fountain to a Sousa march, and ride back up at five. The ducks have been doing it since 1933 and the hotel has employed a Duckmaster to walk them since 1940. Free, and the lobby is three deep by 10:45.' },
        { d: 9, type: 'activity', title: "Lunch: Gus's World Famous Fried Chicken", location: 'Memphis', time: '13:00', est: 16, maps: "Gus's World Famous Fried Chicken Memphis" },
        { d: 9, type: 'activity', title: 'National Civil Rights Museum at the Lorraine Motel', location: 'Memphis', time: '15:00', cost: 20, maps: 'National Civil Rights Museum Memphis' },
        { d: 9, type: 'activity', title: "Dinner: Payne's Bar-B-Q", location: 'Memphis', time: '19:00', est: 15, maps: "Payne's Bar-B-Que Memphis" },

        // ---- one night in the Delta ----
        { d: 10, type: 'transport', title: 'Memphis to Clarksdale, Mississippi', time: '11:00', endTime: '12:30', status: 'booked', cost: 18, details: 'Ninety minutes south on Highway 61, flat and straight and nearly empty. Deliberately the shortest leg of the trip: the Delta is the point of the day, not the driving.' },
        { d: 10, end: 11, type: 'stay', title: 'Shack Up Inn', location: 'Clarksdale, Mississippi', status: 'booked', cost: 115, maps: 'Shack Up Inn Clarksdale Mississippi', details: 'One night in a restored sharecropper shack on the old Hopson plantation: tin roof, screen door, a porch swing and a cotton gin next door that is now the bar.' },
        { d: 10, type: 'activity', title: 'The Crossroads at Highways 61 and 49', location: 'Clarksdale, Mississippi', time: '14:00', maps: 'Crossroads Clarksdale Mississippi', details: 'Three blue guitars on a pole above a petrol station junction, marking where Robert Johnson is supposed to have sold his soul. It is a traffic light with a legend bolted to it, and it is worth the five minutes.' },
        { d: 10, type: 'activity', title: 'Delta Blues Museum', location: 'Clarksdale, Mississippi', time: '15:00', cost: 10, maps: 'Delta Blues Museum Clarksdale Mississippi' },
        { d: 10, type: 'activity', title: "Dinner: Abe's Bar-B-Q at the crossroads", location: 'Clarksdale, Mississippi', time: '18:30', est: 15, maps: "Abe's Bar-B-Q Clarksdale Mississippi" },
        { d: 10, type: 'activity', title: "Drinks: live blues at Red's Lounge", location: 'Clarksdale, Mississippi', time: '21:00', est: 12, maps: "Red's Lounge Clarksdale Mississippi", details: 'A juke joint in the proper sense: red bulbs, mismatched chairs, a space heater, and whoever is playing sets up on the floor rather than a stage. Cash, and it opens when it opens.' },

        // ---- New Orleans, three nights ----
        { d: 11, type: 'transport', title: 'Clarksdale, Mississippi to New Orleans', time: '08:30', endTime: '15:00', status: 'booked', cost: 56, details: 'Five and a half hours down US-49 and I-55 through Jackson, out of the Delta and into Louisiana. The last half hour crosses the Bonnet Carre spillway on five miles of bridge over open swamp.' },
        { d: 11, type: 'activity', title: "Lunch: Bully's Restaurant, Jackson", location: 'Jackson, Mississippi', time: '11:45', est: 15, maps: "Bully's Restaurant Jackson Mississippi" },
        { d: 11, end: 14, type: 'stay', title: 'Hotel Peter and Paul', location: 'New Orleans', status: 'booked', cost: 690, maps: 'Hotel Peter and Paul New Orleans', details: 'Three nights in the Marigny, in a converted church, school, rectory and convent that are still recognisably all four.' },
        { d: 11, type: 'activity', title: 'Beignets at Cafe du Monde', location: 'New Orleans', time: '17:30', est: 9, maps: 'Cafe du Monde New Orleans' },
        { d: 11, type: 'activity', title: 'Dinner: Cochon', location: 'New Orleans', time: '20:00', est: 62, maps: 'Cochon Restaurant New Orleans' },

        { d: 12, type: 'activity', title: 'St Louis Cemetery No. 1 and the French Quarter', location: 'New Orleans', time: '09:30', cost: 25, maps: 'St Louis Cemetery No 1 New Orleans', details: 'The cemetery can only be entered with a licensed guide, which is a rule worth knowing before you turn up at the gate. Everything is above ground because the water table is; the tombs are ovens that get reused across generations.' },
        { d: 12, type: 'activity', title: 'Lunch: Parkway Bakery po-boy', location: 'New Orleans', time: '12:45', est: 17, maps: 'Parkway Bakery and Tavern New Orleans' },
        { d: 12, type: 'activity', title: 'The Museum of Death, French Quarter', location: 'New Orleans', time: '15:00', cost: 20, maps: 'Museum of Death New Orleans', details: 'Exactly what the sign says, and not remotely a joke: mortician instruments, crime scene photographs, letters from people you would rather not think about. Nobody minds if you leave early, and a fair number do.' },
        { d: 12, type: 'activity', title: "Dinner: Commander's Palace", location: 'New Orleans', time: '19:00', est: 95, maps: "Commander's Palace New Orleans", details: 'Book weeks out and wear a collar. Lunch here is a third of the price and has twenty-five cent martinis, if the schedule can be bent.' },
        { d: 12, type: 'activity', title: 'Jazz at Preservation Hall', location: 'New Orleans', time: '21:30', status: 'booked', cost: 50, maps: 'Preservation Hall New Orleans' },

        { d: 13, type: 'activity', title: 'Swamp tour on the Manchac wetlands', location: 'New Orleans', time: '09:00', cost: 58, maps: 'Manchac Swamp Louisiana' },
        { d: 13, type: 'activity', title: "Lunch: Willie Mae's Scotch House", location: 'New Orleans', time: '14:00', est: 22, maps: "Willie Mae's Scotch House New Orleans" },
        { d: 13, type: 'activity', title: 'The St Charles streetcar to the Garden District', location: 'New Orleans', time: '16:00', cost: 3, maps: 'St Charles Avenue Streetcar New Orleans', details: 'The oldest continuously running street railway in the world, in olive green cars from 1923 with wooden seats and no air conditioning. A single fare buys the whole length of it.' },
        { d: 13, type: 'activity', title: 'Dinner: Turkey and the Wolf', location: 'New Orleans', time: '18:30', est: 28, maps: 'Turkey and the Wolf New Orleans' },
        { d: 13, type: 'activity', title: 'Drinks: Frenchmen Street', location: 'New Orleans', time: '21:00', est: 32, maps: 'Frenchmen Street New Orleans', details: 'Three blocks of live music with no cover at most doors: the Spotted Cat, d.b.a., the Apple Barrel. This is where the city goes when Bourbon Street fills up with everybody else.' },

        // ---- Cajun country, a deliberately short day ----
        { d: 14, type: 'transport', title: 'New Orleans to Lafayette, Louisiana', time: '09:00', endTime: '15:30', status: 'booked', cost: 32, details: 'Two and a half hours of actual driving stretched across a whole day, and the shortest hop west of the Mississippi. Part of it runs on the Atchafalaya Basin Bridge, eighteen miles of elevated interstate over cypress swamp.' },
        { d: 14, type: 'activity', title: 'Tabasco factory and Jungle Gardens, Avery Island', location: 'Avery Island, Louisiana', time: '11:30', cost: 16, maps: 'Tabasco Factory Avery Island Louisiana', details: 'The whole world supply comes off a salt dome in a swamp, aged three years in oak. The same family also keeps a bird sanctuary next door with a centuries-old Buddha in it, which nobody involved has ever fully explained.' },
        { d: 14, type: 'activity', title: 'Lunch: boudin and cracklins at the Best Stop, Scott', location: 'Scott, Louisiana', time: '13:30', est: 11, maps: 'Best Stop Supermarket Scott Louisiana' },
        { d: 14, end: 15, type: 'stay', title: 'Juliet Hotel Lafayette', location: 'Lafayette, Louisiana', status: 'booked', cost: 135, maps: 'Juliet Hotel Lafayette Louisiana', details: 'One night on Jefferson Street, in the middle of downtown.' },
        { d: 14, type: 'activity', title: "Dinner: Prejean's", location: 'Lafayette, Louisiana', time: '18:00', est: 34, maps: "Prejean's Restaurant Lafayette Louisiana", details: 'Cajun cooking with a band on most nights and a fourteen-foot alligator in the lobby, which is not a decorating choice anywhere else.' },
        { d: 14, type: 'activity', title: 'Drinks: Cajun jam at the Blue Moon Saloon', location: 'Lafayette, Louisiana', time: '20:00', est: 14, maps: 'Blue Moon Saloon Lafayette Louisiana', details: 'A back porch behind a guesthouse where the band plays in French and people two-step on the boards. Somebody will show you the step if you look like you want to be shown.' },

        // ---- across Texas: Houston on the way, two nights in Austin ----
        { d: 15, type: 'transport', title: 'Lafayette, Louisiana to Austin', time: '07:30', endTime: '18:30', status: 'booked', cost: 74, details: 'Six and a half hours of I-10 west across the coastal plain, broken in Houston. The stretch either side of Beaumont is refinery country and looks like nothing else on the trip, especially after dark.' },
        { d: 15, type: 'activity', title: 'The Beer Can House, Houston', location: 'Houston', time: '11:00', cost: 5, maps: 'Beer Can House Houston', details: 'A bungalow sided, roofed and fenced in flattened beer cans, about fifty thousand of them, by one retired upholsterer who said he just got tired of mowing the lawn. The garlands of pull tabs across the porch move in the wind and the whole house rustles.' },
        { d: 15, type: 'activity', title: 'Lunch: Truth BBQ, Houston', location: 'Houston', time: '12:30', est: 28, maps: 'Truth Barbeque Houston' },
        { d: 15, type: 'activity', title: "Buc-ee's, Luling", location: 'Luling, Texas', time: '15:45', est: 12, maps: "Buc-ee's Luling Texas", details: 'A petrol station with over a hundred pumps, a brisket counter, a wall of jerky, a beaver mascot and a national reputation for its lavatories. It is not an ironic stop; it is a genuine Texan institution and the scale of it has to be seen.' },
        { d: 15, end: 17, type: 'stay', title: 'Hotel San Jose', location: 'Austin', status: 'booked', cost: 480, maps: 'Hotel San Jose Austin', details: 'Two nights on South Congress, a converted 1930s motor court with the rooms opening onto the courtyard.' },
        { d: 15, type: 'activity', title: 'Dinner: Veracruz All Natural', location: 'Austin', time: '20:30', est: 15, maps: 'Veracruz All Natural Austin' },

        { d: 16, type: 'activity', title: 'Barton Springs Pool', location: 'Austin', time: '09:30', cost: 10, maps: 'Barton Springs Pool Austin', details: 'A three-acre spring-fed pool in the middle of the city that sits at about 20C every day of the year, which is bracing in August and merciful in February.' },
        { d: 16, type: 'activity', title: 'Cathedral of Junk', location: 'Austin', cost: 10, maps: 'Cathedral of Junk Austin', details: 'Sixty tons of salvage welded into towers, arches and a throne room in a suburban back garden in south Austin. No time set because there are no opening hours: you ring the number, Vince tells you when to come, and that is the booking system.' },
        { d: 16, type: 'activity', title: 'Lunch: Franklin Barbecue', location: 'Austin', time: '12:30', est: 32, maps: 'Franklin Barbecue Austin', details: 'The queue is the experience and it forms before opening. They sell out most days, so this is a stand-in-line-with-a-folding-chair plan rather than a lunch plan.' },
        { d: 16, type: 'activity', title: 'The bats under Congress Avenue Bridge', location: 'Austin', time: '20:00', maps: 'Congress Avenue Bridge Austin', details: 'Around a million and a half Mexican free-tailed bats live in the expansion joints under the bridge and pour out at dusk in a column you can see for a mile. Free, from the bridge itself or the lawn on the east bank.' },
        { d: 16, type: 'activity', title: 'Drinks: the Rainey Street bungalow bars', location: 'Austin', time: '21:30', est: 35, maps: 'Rainey Street Austin' },

        // ---- San Antonio, one night ----
        { d: 17, type: 'transport', title: 'Austin to San Antonio', time: '10:00', endTime: '11:30', status: 'booked', cost: 18, details: 'Ninety minutes down I-35, the shortest hop of the trip and the last easy one before west Texas.' },
        { d: 17, end: 18, type: 'stay', title: 'Hotel Havana', location: 'San Antonio', status: 'booked', cost: 195, maps: 'Hotel Havana San Antonio', details: 'One night on the quiet north end of the River Walk, in a 1914 building above the water.' },
        { d: 17, type: 'activity', title: 'Lunch: Mi Tierra Cafe y Panaderia', location: 'San Antonio', time: '12:30', est: 24, maps: 'Mi Tierra Cafe y Panaderia San Antonio', details: 'Open twenty-four hours since 1941 and decorated for Christmas every day of the year: tinsel, a thousand paper flowers, a mural of every famous Mexican-American the family could think of, and a bakery counter at the front.' },
        { d: 17, type: 'activity', title: 'The Alamo', location: 'San Antonio', time: '15:00', maps: 'The Alamo San Antonio', details: 'Free, and much smaller than the story: what survives is the chapel and part of the long barrack, in the middle of a downtown that grew up around it.' },
        { d: 17, type: 'activity', title: 'River Walk barge to the Pearl', location: 'San Antonio', time: '17:30', cost: 16, maps: 'San Antonio River Walk' },
        { d: 17, type: 'activity', title: 'Drinks: Esquire Tavern', location: 'San Antonio', time: '21:00', est: 22, maps: 'Esquire Tavern San Antonio', details: 'Opened the day Prohibition ended and it has the longest wooden bar in Texas, about a hundred feet of it along the river wall.' },

        // ---- west Texas ----
        { d: 18, type: 'transport', title: 'San Antonio to Marfa', time: '08:00', endTime: '15:00', status: 'booked', cost: 68, details: 'Six hours on I-10 and then US-90, and the emptiest driving of the whole trip. Past Fort Stockton the towns are an hour apart, the phone signal is not reliable, and it is worth filling the tank before you think you need to. Balmorhea State Park and its spring-fed pool sit just off the interstate at Toyahvale if the day wants a swim in it.' },
        { d: 18, type: 'activity', title: "Lunch: Cooper's Old Time Pit Bar-B-Que, Junction", location: 'Junction, Texas', time: '11:00', est: 26, maps: "Cooper's Old Time Pit Bar-B-Que Junction Texas", details: 'An early lunch on purpose: this is the last proper barbecue pit before the Davis Mountains, and you order off the pit outside rather than a menu.' },
        { d: 18, type: 'activity', title: 'Prada Marfa, out towards Valentine', location: 'Valentine, Texas', time: '16:15', maps: 'Prada Marfa Valentine Texas', details: 'A permanently sealed replica of a Prada shop standing alone beside US-90 with real bags in the window, forty minutes west of Marfa and about as far from anything else. It was built to be left to the desert and it has been fighting the desert since 2005.' },
        { d: 18, end: 19, type: 'stay', title: 'El Cosmico', location: 'Marfa', status: 'booked', cost: 185, maps: 'El Cosmico Marfa Texas', details: 'One night in a restored 1950s trailer on the scrub at the edge of town, with a wood-fired tub and no television anywhere on site.' },
        { d: 18, type: 'activity', title: 'Dinner: Cochineal', location: 'Marfa', time: '19:00', est: 58, maps: 'Cochineal Marfa Texas' },
        { d: 18, type: 'activity', title: 'The Marfa Lights viewing area', location: 'Marfa', time: '21:30', maps: 'Marfa Lights Viewing Area Texas', details: 'A purpose-built roadside platform nine miles east of town, pointed at the Chinati foothills, where people have reported unexplained lights since the 1880s. The state built toilets and a car park for it, which is the most Texan part of the story.' },

        // ---- into New Mexico ----
        { d: 19, type: 'activity', title: 'Breakfast: Marfa Burrito', location: 'Marfa', time: '08:00', est: 9, maps: 'Marfa Burrito Marfa Texas' },
        { d: 19, type: 'transport', title: 'Marfa to Alamogordo', time: '09:00', endTime: '15:00', status: 'booked', cost: 52, details: 'Four and a half hours through Van Horn and El Paso and up the Tularosa Basin. There is a Border Patrol checkpoint on US-54 north of El Paso; have passports where you can reach them.' },
        { d: 19, type: 'activity', title: 'White Sands National Park', location: 'White Sands National Park', time: '16:30', cost: 25, maps: 'White Sands National Park New Mexico', details: 'Two hundred and seventy-five square miles of gypsum dune, white as snow and cool underfoot even in high summer. The visitor centre sells plastic sleds for the dunes and buys them back off you on the way out, which is a resale market the National Park Service did not plan for.' },
        { d: 19, end: 20, type: 'stay', title: 'Hampton Inn Alamogordo', location: 'Alamogordo', status: 'booked', cost: 128, maps: 'Hampton Inn Alamogordo New Mexico', details: 'One night, picked for being fifteen minutes from the dunes rather than for itself.' },
        { d: 19, type: 'activity', title: "Dinner: Rockin' BZ Burgers", location: 'Alamogordo', time: '19:30', est: 16, maps: "Rockin' BZ Burgers Alamogordo New Mexico", details: 'Green chile cheeseburger, which from here to Arizona is less a dish than a civic obligation.' },

        { d: 20, type: 'transport', title: 'Alamogordo to Santa Fe', time: '08:30', endTime: '12:45', status: 'booked', cost: 44, details: 'Four hours north up the Tularosa Basin, past the Valley of Fires lava flow, climbing about four thousand feet by the end of it. Santa Fe is the highest state capital in the country and the air tells you so.' },
        { d: 20, end: 21, type: 'stay', title: 'Hotel Chimayo de Santa Fe', location: 'Santa Fe', status: 'booked', cost: 225, maps: 'Hotel Chimayo de Santa Fe', details: 'One night half a block off the Plaza.' },
        { d: 20, type: 'activity', title: "Lunch: Tia Sophia's", location: 'Santa Fe', time: '13:15', est: 20, maps: "Tia Sophia's Santa Fe" },
        { d: 20, type: 'activity', title: 'Meow Wolf: House of Eternal Return', location: 'Santa Fe', time: '14:30', status: 'booked', cost: 45, maps: 'Meow Wolf Santa Fe', details: 'A Victorian house you are supposed to climb through: the fridge is a door, so is the fireplace, and behind them are a neon forest, a mastodon rib cage you can play like a harp and a laundromat that opens onto somewhere else. An arts collective built it inside a bowling alley that George R. R. Martin bought for them.' },
        { d: 20, type: 'activity', title: 'Canyon Road galleries at dusk', location: 'Santa Fe', time: '18:00', maps: 'Canyon Road Santa Fe' },
        { d: 20, type: 'activity', title: 'Dinner: The Shed', location: 'Santa Fe', time: '20:00', est: 38, maps: 'The Shed Restaurant Santa Fe', details: 'Red or green is the only question anybody will ask you. Christmas means both.' },

        // ---- Route 66 across Arizona ----
        { d: 21, type: 'transport', title: 'Santa Fe to Flagstaff', time: '07:00', endTime: '17:30', status: 'booked', cost: 82, details: 'Six hours of I-40 if you drive it straight, and it is the old Route 66 alignment for most of that. Two long stops make it the whole day. Arizona keeps its own time and does not move its clocks, so depending on the month you either gain an hour at the state line or you do not.' },
        { d: 21, type: 'activity', title: 'Petrified Forest and the Painted Desert', location: 'Petrified Forest National Park', time: '11:30', cost: 30, maps: 'Petrified Forest National Park Arizona', details: 'The park road runs twenty-eight miles between two interstate exits, so it is a drive-through rather than a detour. It is also the only national park with a section of Route 66 inside it, marked by a rusted 1932 Studebaker in the scrub.' },
        { d: 21, type: 'activity', title: "Standin' on the Corner Park, Winslow", location: 'Winslow, Arizona', time: '14:30', maps: "Standin' on the Corner Park Winslow Arizona", details: 'A corner, a trompe-l\'oeil mural, a bronze man with a guitar and a flatbed Ford permanently parked at the kerb, all of it built because of one line in one Eagles song. The town was dying when it put this up and it is not dying now.' },
        { d: 21, type: 'activity', title: 'Lunch: the Turquoise Room at La Posada, Winslow', location: 'Winslow, Arizona', time: '15:15', est: 38, maps: 'La Posada Hotel Winslow Arizona' },
        { d: 21, end: 22, type: 'stay', title: 'Hotel Monte Vista', location: 'Flagstaff', status: 'booked', cost: 125, maps: 'Hotel Monte Vista Flagstaff Arizona', details: 'One night in a 1927 Route 66 hotel that names its rooms after the film stars who slept in them and insists several of them never left.' },
        { d: 21, type: 'activity', title: 'Drinks: the Museum Club, Route 66', location: 'Flagstaff', time: '20:30', est: 18, maps: 'Museum Club Flagstaff Arizona', details: 'A 1931 log cabin roadhouse built around five ponderosa pines, hung with the taxidermy collection it was originally built to display, with a dance floor underneath it all.' },

        { d: 22, type: 'transport', title: 'Flagstaff to Las Vegas', time: '07:30', endTime: '19:30', status: 'booked', cost: 72, details: 'Five and a half hours of driving stretched over twelve by the Grand Canyon in the middle of it. The last stretch drops off the Colorado Plateau and crosses the Hoover Dam bypass bridge, which is worth pulling over for.' },
        { d: 22, type: 'activity', title: 'Grand Canyon South Rim: Mather Point and the Rim Trail', location: 'Grand Canyon National Park', time: '09:15', status: 'booked', cost: 35, maps: 'Mather Point Grand Canyon National Park', details: 'The entrance fee is per car and covers seven days, so nobody counts heads. Mather Point is the first view past the gate and therefore the busiest; walking twenty minutes west along the Rim Trail loses most of the crowd and none of the canyon.' },
        { d: 22, type: 'activity', title: "Lunch: Delgadillo's Snow Cap Drive-In, Seligman", location: 'Seligman, Arizona', time: '13:45', est: 15, maps: "Delgadillo's Snow Cap Drive-In Seligman Arizona", details: 'A 1953 drive-in built out of scrap lumber, with a menu offering dead chicken and a staff who have been pulling the same practical jokes on customers for seventy years. Seligman is where the campaign to save Route 66 started, and it is the reason the Cars films look the way they do.' },
        { d: 22, end: 24, type: 'stay', title: 'The LINQ Hotel and Casino', location: 'Las Vegas', status: 'booked', cost: 265, maps: 'The LINQ Hotel and Casino Las Vegas', details: 'Two nights mid-Strip. The nightly resort fee is not in the room rate and is not optional, which is the local custom.' },
        { d: 22, type: 'activity', title: 'The Strip after dark, on foot', location: 'Las Vegas', time: '21:30', maps: 'Las Vegas Strip' },

        { d: 23, type: 'activity', title: 'The Neon Museum boneyard', location: 'Las Vegas', time: '10:00', cost: 30, maps: 'Neon Museum Las Vegas', details: 'Two acres of dead casino signs laid out in the dirt: the Stardust script, the Moulin Rouge, a silver slipper the size of a car. Book the evening slot if you can, when about a dozen of them are lit.' },
        { d: 23, type: 'activity', title: 'Lunch: Lotus of Siam', location: 'Las Vegas', time: '12:30', est: 34, maps: 'Lotus of Siam Las Vegas' },
        { d: 23, type: 'activity', title: 'The Pinball Hall of Fame', location: 'Las Vegas', time: '15:00', est: 20, maps: 'Pinball Hall of Fame Las Vegas', details: 'Ten thousand square feet of working machines from the 1950s onward, at their original coin price, in a warehouse off the Strip. No bar, no queue, and the profits go to charity.' },
        { d: 23, type: 'activity', title: 'Dinner: Peppermill Fireside Lounge', location: 'Las Vegas', time: '18:30', est: 42, maps: 'Peppermill Restaurant and Fireside Lounge Las Vegas', details: 'Unchanged since 1972: neon cherry blossom, mirrored ceilings, a fire pit in a pool of water and cocktails served in vessels you need both hands for.' },
        { d: 23, type: 'activity', title: 'Fremont Street and the old downtown casinos', location: 'Las Vegas', time: '21:00', est: 28, maps: 'Fremont Street Experience Las Vegas' },

        // ---- across the Mojave: the roadside-attraction day ----
        { d: 24, type: 'transport', title: 'Las Vegas to Los Angeles', time: '08:30', endTime: '18:00', status: 'booked', cost: 58, details: 'Four and a half hours of I-15 across the Mojave, and the best-stocked stretch of roadside America on the whole route. The last hour is not desert, it is traffic, and it is worth timing to miss the worst of it.' },
        { d: 24, type: 'activity', title: 'Seven Magic Mountains', location: 'Jean, Nevada', time: '09:15', maps: 'Seven Magic Mountains Nevada', details: 'Seven stacks of fluorescent boulders thirty feet high, dropped in the desert twenty minutes south of the Strip. Free, and there is nothing else there at all, which is most of the effect.' },
        { d: 24, type: 'activity', title: 'Calico Ghost Town', location: 'Yermo, California', time: '11:30', cost: 10, maps: 'Calico Ghost Town Yermo California', details: 'A silver mining town that emptied out in the 1890s, bought and part-rebuilt by the man who went on to found Knott\'s Berry Farm. A third of it is original, the rest is a theme park, and it does not pretend otherwise.' },
        { d: 24, type: 'activity', title: "Lunch: Peggy Sue's 50s Diner, Yermo", location: 'Yermo, California', time: '13:00', est: 19, maps: "Peggy Sue's 50's Diner Yermo California" },
        { d: 24, type: 'activity', title: "Elmer's Bottle Tree Ranch, Oro Grande", location: 'Oro Grande, California', time: '14:45', maps: "Elmer's Bottle Tree Ranch Oro Grande California", details: 'Two hundred welded steel trees hung with old glass bottles on a surviving stretch of Route 66, planted one at a time by a retired man out of his father\'s bottle collection. Free, no gate, and the whole thing rings when the wind gets up.' },
        { d: 24, end: 26, type: 'stay', title: 'Hotel Normandie', location: 'Los Angeles', status: 'booked', cost: 390, maps: 'Hotel Normandie Los Angeles', details: 'Two nights in Koreatown, on the Metro, which is the one part of Los Angeles where the car can stay parked.' },
        { d: 24, type: 'activity', title: 'Dinner: Guisados, Echo Park', location: 'Los Angeles', time: '20:00', est: 16, maps: 'Guisados Echo Park Los Angeles' },

        { d: 25, type: 'activity', title: 'Venice Beach boardwalk and Muscle Beach', location: 'Los Angeles', time: '09:00', maps: 'Venice Beach Boardwalk Los Angeles' },
        { d: 25, type: 'activity', title: 'The Museum of Jurassic Technology, Culver City', location: 'Los Angeles', time: '11:30', cost: 12, maps: 'Museum of Jurassic Technology Culver City', details: 'A museum that will not tell you which of its exhibits are true. Somewhere between the horn that grew out of a woman\'s head and the bat that flies through walls you stop trying to work it out, and that is the exhibit.' },
        { d: 25, type: 'activity', title: 'Lunch: Grand Central Market, downtown', location: 'Los Angeles', time: '13:30', est: 19, maps: 'Grand Central Market Los Angeles' },
        { d: 25, type: 'activity', title: 'Griffith Observatory at sunset', location: 'Los Angeles', time: '16:30', maps: 'Griffith Observatory Los Angeles', details: 'Free to enter, and the terrace holds both the best view of the Hollywood sign and the best view of the whole basin lighting up. Parking is the hard part; the shuttle from the Greek Theatre is the answer.' },
        { d: 25, type: 'activity', title: 'Drinks: the Frolic Room, Hollywood Boulevard', location: 'Los Angeles', time: '20:30', est: 22, maps: 'Frolic Room Los Angeles' },

        // ---- up the coast ----
        { d: 26, type: 'transport', title: 'Los Angeles to Cambria, California', time: '08:00', endTime: '17:00', status: 'booked', cost: 46, details: 'Four and a half hours up US-101 with the ocean on the left from Ventura onward. Hearst Castle is ten minutes past the hotel if you would rather spend the afternoon on a tour than on a beach; it books out days ahead either way.' },
        { d: 26, type: 'activity', title: 'Santa Barbara: the Funk Zone and the harbour', location: 'Santa Barbara', time: '10:30', maps: 'Funk Zone Santa Barbara' },
        { d: 26, type: 'activity', title: 'Lunch: La Super-Rica Taqueria, Santa Barbara', location: 'Santa Barbara', time: '12:15', est: 17, maps: 'La Super-Rica Taqueria Santa Barbara' },
        { d: 26, type: 'activity', title: 'The elephant seal rookery at Piedras Blancas', location: 'San Simeon, California', time: '15:30', maps: 'Piedras Blancas Elephant Seal Rookery California', details: 'A free boardwalk straight off Highway 1 where several thousand elephant seals lie in the sand throwing it over themselves, bellowing and occasionally fighting. No fence, no ticket, no warden, and they are enormous.' },
        { d: 26, end: 27, type: 'stay', title: 'Cambria Pines Lodge', location: 'Cambria, California', status: 'booked', cost: 195, maps: 'Cambria Pines Lodge California', details: 'One night in the pines above the village, a short walk down to Moonstone Beach.' },
        { d: 26, type: 'activity', title: "Dinner: Linn's Restaurant, Cambria", location: 'Cambria, California', time: '19:00', est: 32, maps: "Linn's Restaurant Cambria California" },

        { d: 27, type: 'transport', title: 'Cambria, California to San Francisco', time: '08:00', endTime: '18:00', status: 'booked', cost: 48, details: 'The Big Sur run: ninety miles of Highway 1 between Ragged Point and Carmel that take three hours because you keep stopping, then two more up through Monterey and over the hills into the city. Check the road is open before you set off, because landslides close it for months at a time and the inland detour is long.' },
        { d: 27, type: 'activity', title: 'McWay Falls and Bixby Creek Bridge', location: 'Big Sur, California', time: '09:45', maps: 'McWay Falls Big Sur California' },
        { d: 27, type: 'activity', title: 'Lunch: Nepenthe, Big Sur', location: 'Big Sur, California', time: '12:30', est: 40, maps: 'Nepenthe Big Sur California' },
        { d: 27, type: 'activity', title: 'Cannery Row and the 17-Mile Drive', location: 'Monterey', time: '15:00', cost: 12, maps: '17-Mile Drive Pebble Beach California' },
        { d: 27, end: 29, type: 'stay', title: 'Hotel Zeppelin San Francisco', location: 'San Francisco', status: 'booked', cost: 495, maps: 'Hotel Zeppelin San Francisco', details: 'Two nights off Union Square. Overnight parking is charged separately and is not cheap, which is normal here.' },
        { d: 27, type: 'activity', title: "Dinner: Tommy's Joynt", location: 'San Francisco', time: '20:30', est: 24, maps: "Tommy's Joynt San Francisco" },

        { d: 28, type: 'activity', title: 'Powell-Hyde cable car over Nob Hill', location: 'San Francisco', time: '09:00', cost: 8, maps: 'Powell Hyde Cable Car Turnaround San Francisco' },
        { d: 28, type: 'activity', title: 'The Musee Mecanique at Fisherman\'s Wharf', location: 'San Francisco', time: '10:30', est: 10, maps: 'Musee Mecanique San Francisco', details: 'Three hundred working penny-arcade machines from the 1880s onward, still taking coins: fortune tellers, mechanical carnivals, a laughing woman in a glass box who has frightened four generations of children. Free to walk in, and everything costs a quarter.' },
        { d: 28, type: 'activity', title: 'Lunch: La Taqueria, Mission District', location: 'San Francisco', time: '12:45', est: 15, maps: 'La Taqueria San Francisco' },
        { d: 28, type: 'activity', title: 'The Wave Organ and the Palace of Fine Arts', location: 'San Francisco', time: '15:00', maps: 'Wave Organ San Francisco', details: 'A wave-activated acoustic sculpture on a jetty in the Marina, built out of marble salvaged from a demolished cemetery. You put your ear to the pipes and the bay plays them, quietly and badly, and it is better at high tide.' },
        { d: 28, type: 'activity', title: 'Walk the Golden Gate Bridge', location: 'San Francisco', time: '17:00', maps: 'Golden Gate Bridge San Francisco' },
        { d: 28, type: 'activity', title: 'Dinner: Tadich Grill', location: 'San Francisco', time: '20:00', est: 58, maps: 'Tadich Grill San Francisco', details: 'Running since 1849, which makes it older than the state, and it still does not take bookings.' },

        { d: 29, type: 'activity', title: 'Breakfast: the Ferry Building marketplace', location: 'San Francisco', time: '08:30', est: 19, maps: 'Ferry Building Marketplace San Francisco' },
        { d: 29, type: 'local', title: 'Drive out to SFO and drop the car', location: 'San Francisco', time: '11:30', status: 'booked', cost: 40, maps: 'San Francisco International Airport', details: 'Fill it before the airport: the return-it-empty rate is roughly double the pump. Four thousand two hundred miles, coast to coast, ends here.' },
        { d: 29, type: 'flight', title: 'San Francisco (SFO) to London (LHR)', time: '15:20', note: 'Return half of the open-jaw ticket', details: 'Ten and a half hours over the pole, landing the following morning.' },
      ],
    },
  ];

  // Name -> template. Deliberately forgiving: case, punctuation, accents, years
  // and extra words all wash out, and any keyword can appear anywhere in the
  // name. Matching is WHOLE WORD only, so "Japanese garden tour" is not Japan
  // and "Thai food festival" is not Thailand. When a name names two
  // destinations ("Japan and Thailand 2027") the earliest one in the name wins,
  // and a longer keyword beats a shorter one starting at the same place.
  function normalizeTripName(name) {
    const flat = String(name == null ? '' : name)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return ` ${flat} `;
  }

  function matchSampleTrip(name) {
    const hay = normalizeTripName(name);
    if (hay.trim() === '') return '';
    let best = null;
    for (const tpl of SAMPLE_TRIPS) {
      for (const kw of tpl.keywords) {
        const idx = hay.indexOf(` ${kw} `);
        if (idx < 0) continue;
        if (!best || idx < best.idx || (idx === best.idx && kw.length > best.len)) {
          best = { id: tpl.id, idx, len: kw.length };
        }
      }
    }
    return best ? best.id : '';
  }

  const sampleTrip = id => SAMPLE_TRIPS.find(t => t.id === id) || null;

  // `place` is the label without its "(city and city)" tail: the short form the
  // trip-name datalist offers, which is also a name the matcher resolves.
  // Sorted by label for the dropdown/datalist; SAMPLE_TRIPS itself stays in
  // its deliberate short-to-long order (see SAMPLE_SHAPES in the tests).
  const sampleTripOptions = () => SAMPLE_TRIPS.map(t => ({
    id: t.id, label: t.label, place: t.label.replace(/\s*\(.*$/, ''), summary: t.summary,
    startOffset: sampleStartOffset(t),
  })).sort((a, b) => a.label.localeCompare(b.label));

  // A template's own offset, or the shared fallback for one that names none.
  const sampleStartOffset = tpl => (tpl && Number.isInteger(tpl.startOffset) && tpl.startOffset >= 0)
    ? tpl.startOffset : SAMPLE_START_OFFSET;

  function expandSampleItem(spec, tplId, base, index, createdAt) {
    const it = {
      id: `sample-${tplId}-${String(index + 1).padStart(2, '0')}`,
      type: spec.type,
      title: spec.title,
      location: spec.location || '',
      startDate: addDays(base, spec.d),
      endDate: spec.end != null ? addDays(base, spec.end) : '',
      startTime: spec.time || '',
      endTime: spec.endTime || '',
      status: spec.status || 'to-book',
      cost: spec.cost != null ? spec.cost : null,
      costNote: spec.note || '',
      details: spec.details || '',
      createdAt,
    };
    // The authored currency, never the trip's. Every unpinned sample amount is
    // written in SAMPLE_BASE_CURRENCY, so stamping the trip's currency on it
    // reinterpreted the NUMBER: loading the Japan example into a JPY trip
    // produced a ¥310 international flight and a ¥980 five-night hotel sitting
    // beside the one item that really is JPY (teamLab, ¥3,800). Storing what
    // was authored lets the app's own conversion do the rest, exactly as it
    // does for any real mixed-currency trip.
    if (spec.cost != null) it.costCurrency = spec.cur || SAMPLE_BASE_CURRENCY;
    if (spec.est != null) { it.estCost = spec.est; it.estCostCurrency = spec.estCur || SAMPLE_BASE_CURRENCY; }
    if (spec.maps) it.mapsQuery = spec.maps;
    // The templates are still AUTHORED with the "Dinner: Narisawa" shorthand
    // (145 items across 13 trips; the prefix reads well as authoring notation),
    // but what they BUILD is the structured shape every other entry path now
    // produces: meal:'dinner', title:'Narisawa'. Same normalizer as repair and
    // import, so the shop window models exactly what the form saves.
    return normalizeMealItem(it);
  }

  // Builds one template into a real item list. Every date is relative to
  // `today` (shifted by the template's own startOffset) so a sample never rots
  // into the past, and the ids are deterministic so a regression run can name a
  // row. Returns null for an unknown id.
  function buildSampleTrip(id, opts) {
    const tpl = sampleTrip(id);
    if (!tpl) return null;
    const o = opts || {};
    const today = isIsoDate(o.today) ? o.today : new Date().toISOString().slice(0, 10);
    const currency = /^[A-Z]{3}$/.test(o.currency || '') ? o.currency : 'USD';
    const createdAt = o.createdAt || `${today}T00:00:00.000Z`;
    const base = addDays(today, sampleStartOffset(tpl));
    const specs = [SAMPLE_NOTE, ...tpl.items];
    return {
      id: tpl.id,
      label: tpl.label,
      name: `Example: ${tpl.label}`,
      currency,
      items: specs.map((spec, i) => expandSampleItem(spec, tpl.id, base, i, createdAt)),
    };
  }

  // ---------- what is on right now, and what is next ----------
  // The one input behind the "Up next" summary chip. It compares a wall-clock
  // stamp ("YYYY-MM-DDTHH:MM", read off the DEVICE clock) to every item that
  // carries BOTH a date and a typed clock time.
  //
  // Stays and untimed rows never take part. The day view assumes a check-in and
  // a check-out time (see ASSUMED_CHECKIN_TIME) purely to ORDER rows, and those
  // assumptions are never rendered as times; announcing one on the summary bar
  // as "up next in 40m" would turn a sorting convenience into a claim about the
  // traveller's afternoon.
  //
  // Past this window the chip has nothing useful left to say: "in 3 days" is
  // what the Countdown chip already reads, so repeating it here would only be a
  // second copy of the same number in a different unit.
  const NEXT_UP_WINDOW_MIN = 36 * 60;

  const clockStamp = (date, time) => (isIsoDate(date) && TIME_RE.test(time || '')) ? stampMin(date, time) : null;

  function nextUpEvent(items, nowIso) {
    const raw = String(nowIso || '');
    const now = clockStamp(raw.slice(0, 10), raw.slice(11, 16));
    if (now == null) return null;
    let onNow = null, soonest = null;
    for (const it of (items || [])) {
      // an optional bar or the boat trip not chosen is not what is "up next"
      if (!it || it.status === 'cancelled' || !isPlanOn(it) || isStay(it)) continue;
      const dep = clockStamp(it.startDate, it.startTime);
      if (dep == null) continue;
      // Only a leg with an arrival time the traveller actually typed has a span
      // to be INSIDE of. legArrival's fallback to the departure time is right
      // for a connection check and wrong here: it would give every timed row a
      // zero-length span, and "Now" could never fire.
      const arr = TRAVEL_TYPE[it.type]
        ? clockStamp(isIsoDate(it.endDate) ? it.endDate : it.startDate, it.endTime)
        : null;
      if (arr != null && dep <= now && now < arr) {
        // two overlapping legs are already reported as a collision; between
        // them, the one that started most recently is the one you are on
        if (!onNow || dep > onNow.at) onNow = { it, at: dep };
      } else if (dep >= now && (!soonest || dep < soonest.at)) {
        soonest = { it, at: dep };
      }
    }
    if (onNow) return { mode: 'now', id: onNow.it.id, title: onNow.it.title || '', minutes: null, dur: '' };
    if (!soonest) return null;
    const minutes = soonest.at - now;
    if (minutes > NEXT_UP_WINDOW_MIN) return null;
    return { mode: 'next', id: soonest.it.id, title: soonest.it.title || '', minutes, dur: fmtDur(minutes) };
  }

  // ---------- packing checklist ----------
  // What a trip's list is seeded with, ONCE, the first time it is opened. Two
  // of these rows are facts about THIS itinerary rather than generic advice: the
  // boarding-pass row only appears when the trip actually contains a flight, and
  // the warm layer only when a leg sleeps in transit. Nothing here guesses at a
  // destination or a season (adapters, swimwear, thermals), because the app
  // knows the plan, not the weather or the sockets.
  const PACKING_BASICS = [
    'Passport or photo ID',
    'Phone, charger and cable',
    'Medication and toiletries',
    'Cards, cash and a backup card',
    'Travel insurance and booking details',
  ];

  function defaultPackingItems(trip) {
    const items = (trip && Array.isArray(trip.items)) ? trip.items.filter(Boolean) : [];
    const out = [...PACKING_BASICS];
    if (items.some(it => it.type === 'flight' && it.status !== 'cancelled')) {
      out.push('Boarding passes downloaded or mobile wallet ready');
    }
    // isTransitSpan is the same "the plane is that night's bed" test night
    // coverage uses: a flight or transport leg, not cancelled, arriving on a
    // later date than it left.
    if (items.some(isTransitSpan)) out.push('Something warm to sleep in transit');
    return out;
  }

  // ---------- per-traveller packing rows ----------
  // A packing row may say who it is for, exactly the way an item says who a cost
  // is for (see assignedTravelers): the tag is a list of roster names on `who`,
  // and an EMPTY tag means Everyone. The control is only ever offered on a trip
  // that names two or more travellers, so on a solo trip every row reads as
  // Everyone and the list is byte for byte the list it was before this existed.
  //
  // Canonicalised against the roster on every read, so a name the trip no longer
  // carries cannot keep a row hidden from the person actually packing it.
  function packingWho(row, names) {
    const canon = new Map((Array.isArray(names) ? names : []).map(n => [n.toLowerCase(), n]));
    const out = [];
    if (Array.isArray(row && row.who)) {
      for (const raw of row.who) {
        const c = canon.get(String(raw == null ? '' : raw).trim().toLowerCase());
        if (c && !out.includes(c)) out.push(c);
      }
    }
    return out;
  }

  // Which rows a filter shows. No filter is the whole trip's list; a name shows
  // that person's rows AND every Everyone row, because the shared toothpaste is
  // on their list too. A filter naming somebody off the roster falls back to the
  // whole list rather than to an empty one.
  function packingRowsFor(rows, who, names) {
    const list = (Array.isArray(rows) ? rows : []).filter(Boolean);
    const key = String(who == null ? '' : who).trim().toLowerCase();
    if (!key || !(Array.isArray(names) ? names : []).some(n => n.toLowerCase() === key)) return list;
    return list.filter(r => {
      const tag = packingWho(r, names);
      return !tag.length || tag.some(n => n.toLowerCase() === key);
    });
  }

  // "{done} of {total} packed" counts the rows the filter is showing, so asking
  // for one person answers "am I packed", not "is the trip packed".
  function packingProgress(rows, who, names) {
    const list = packingRowsFor(rows, who, names);
    return { done: list.filter(r => r.done === true).length, total: list.length };
  }

  // Taking a name off the roster costs the same on the packing list as it does
  // on "paid by", so the dialog has to say so before it is saved: which names
  // the rows still spell, how many rows the save would DELETE, and how many it
  // would only retag.
  //
  // Both counts are measured by RUNNING the edit on a copy, so neither can
  // drift from what saving does. `untagged` therefore also counts a row that
  // merely loses a tag which has stopped meaning anything (a roster falling to
  // one person leaves nobody to tag a row for). `names` is what the sentence
  // names, and an empty `names` is the dialog saying nothing at all: a
  // respelling carries every row over and is not worth a warning.
  function packingRosterDrops(rows, names) {
    const keep = new Set((Array.isArray(names) ? names : []).map(n => n.toLowerCase()));
    const tagged = (Array.isArray(rows) ? rows : []).filter(r => r && Array.isArray(r.who));
    const dropped = new Map();
    for (const r of tagged) {
      for (const raw of r.who) {
        const who = String(raw == null ? '' : raw).trim();
        if (!who || keep.has(who.toLowerCase())) continue;
        const rec = dropped.get(who.toLowerCase()) || { name: who, count: 0 };
        rec.count++;
        dropped.set(who.toLowerCase(), rec);
      }
    }
    const copy = tagged.map(r => ({ who: r.who.slice() }));
    return { ...applyPackingRoster(copy, names), names: [...dropped.values()] };
  }

  // And then applies it, in place - to the array as well as to the rows, so the
  // caller must hand over the trip's own packing array and not a filtered copy
  // of it. A respelling (case, or a rename that keeps the person) follows the
  // roster; anyone dropped from it takes their tag with them.
  //
  // A row that named ONLY people who are gone GOES with them: it was their row,
  // not the trip's, and keeping it as an Everyone row quietly hands one
  // person's retainer to whoever is left. A row that still names somebody keeps
  // those names, and one left naming everybody (or naming nobody to begin with)
  // falls back to Everyone rather than disappearing off every filter.
  function applyPackingRoster(rows, names) {
    const roster = Array.isArray(names) ? names : [];
    const canon = new Map(roster.map(n => [n.toLowerCase(), n]));
    const list = Array.isArray(rows) ? rows : [];
    let removed = 0;
    let untagged = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const r = list[i];
      if (!r || !Array.isArray(r.who)) continue;
      const before = r.who.join('\n');
      const named = r.who.some(raw => String(raw == null ? '' : raw).trim());
      const next = [];
      for (const raw of r.who) {
        const c = canon.get(String(raw == null ? '' : raw).trim().toLowerCase());
        if (c && !next.includes(c)) next.push(c);
      }
      // it was somebody's row, and that somebody is off the trip
      if (named && !next.length) { list.splice(i, 1); removed++; continue; }
      if (next.length && next.length < roster.length) r.who = next;
      else delete r.who;
      if ((r.who || []).join('\n') !== before) untagged++;
    }
    return { removed, untagged };
  }

  // ---------- reusable trip templates ----------
  // "Duplicate as template" keeps the SHAPE of a trip - what happens, in what
  // order, how many days apart - and drops every fact that was true of the
  // BOOKING rather than of the plan. Anything left behind is a lie the next time
  // round: last year's price, last year's confirmation code, a deadline that has
  // already passed, and a bill split with whoever came that time.
  //
  // Dates are deliberately NOT cleared here. A template with no dates has no
  // shape left, so the copy keeps the source's dates and the trip dialog offers
  // to move all of them at once (see startDateShift).
  const TEMPLATE_CLEARED = [
    'cost', 'costCurrency', 'costNote', 'estCost', 'estCostCurrency',
    'confirmation', 'bookBy', 'payment', 'paidBy', 'travelers', 'splitAmounts',
  ];

  function templateItem(item) {
    const out = {};
    for (const k of Object.keys(item || {})) {
      if (TEMPLATE_CLEARED.includes(k)) continue;
      out[k] = item[k];
    }
    // every row is a thing to arrange again, so the whole template opens as work
    // to do rather than as a trip that is somehow already booked
    out.status = 'to-book';
    return out;
  }

  // Ids are left exactly as they are: the app hands out fresh ones (which is
  // also what leaves the copy's attached documents behind, since those are
  // stored against the item id), and a pure function that minted them could not
  // be tested twice.
  function tripAsTemplate(trip) {
    const copy = JSON.parse(JSON.stringify(trip));
    copy.items = (Array.isArray(copy.items) ? copy.items : []).filter(Boolean).map(templateItem);
    // The packing LIST is part of the shape and is kept, tags and all. Which
    // boxes were TICKED is a fact about the trip that was taken, not about the
    // plan, so it goes the same way the prices and the codes do: a template
    // opening with the passport already packed is exactly the kind of lie the
    // rule above exists to prevent, and it is the one that could send somebody
    // to the airport without it.
    if (Array.isArray(copy.packing)) {
      for (const row of copy.packing) if (row && typeof row === 'object') row.done = false;
    }
    return copy;
  }

  // ---------- booking-confirmation extraction ----------
  // Reads trip items out of the TEXT of a flight or hotel confirmation. No
  // model and no network: this is the deterministic half of PDF import, and
  // the assistant is only asked about what this cannot settle.
  //
  // Everything here is pure. The browser side (turning a PDF into text, and
  // turning these proposals into reviewable cards) lives in app.js.
  //
  // Output matches the app's own item fields plus provenance:
  //   { item, kind, confidence, evidence: [{field, raw, line}], warnings, signals }
  // Provenance is the point: a wrong read has to be VISIBLE next to the line
  // it came from rather than merely plausible in a form field.

  const MONTHS = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
    may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
    september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  };

  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

  /** Real calendar check, so "31 Feb" is rejected rather than normalised. */
  function validYmd(y, m, d) {
    if (!(y >= 2000 && y <= 2100) || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /**
   * Parses the date formats airlines and hotels actually print.
   * Returns { iso, raw, ambiguous } or null.
   *
   * `ambiguous` matters more than it looks: "08/12/2027" is August 12th to a US
   * carrier and 12th August to a European one, and there is NO way to tell from
   * the string alone. Guessing silently is the single easiest way for this
   * feature to put a traveller at an airport on the wrong day, so an ambiguous
   * date is flagged and the proposal it feeds is downgraded rather than trusted.
   *
   * THE DEFAULT IS MONTH-FIRST (owner decision): "08/12/2027" reads as
   * 12 August 2027. Pass `{ dayFirst: true }` to read the same string as
   * 8 December. The default only ever decides the AMBIGUOUS cases - a date where
   * one number is above 12 is resolved from the number itself and ignores this
   * setting entirely.
   *
   * `{ orderKnown: true }` says the CALLER has established this document's date
   * order (see inferDateOrder). An otherwise-ambiguous date is then reported as
   * resolved rather than ambiguous, and carries `resolvedByDocument` so the
   * caller can still say out loud how it was settled.
   */
  function parseDate(s, opts = {}) {
    const text = String(s || '').trim();

    let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
    if (m) {
      const [y, mo, d] = [+m[1], +m[2], +m[3]];
      return validYmd(y, mo, d) ? { iso: iso(y, mo, d), raw: m[0], ambiguous: false } : null;
    }

    // 12 Aug 2027 / 12 August 2027 / 12-Aug-2027
    m = /\b(\d{1,2})[\s\-]+([A-Za-z]{3,9})\.?[\s\-,]+(\d{4})\b/.exec(text);
    if (m && MONTHS[m[2].toLowerCase()]) {
      const [d, mo, y] = [+m[1], MONTHS[m[2].toLowerCase()], +m[3]];
      return validYmd(y, mo, d) ? { iso: iso(y, mo, d), raw: m[0], ambiguous: false } : null;
    }

    // Aug 12, 2027 / August 12 2027
    m = /\b([A-Za-z]{3,9})\.?[\s\-]+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{4})\b/.exec(text);
    if (m && MONTHS[m[1].toLowerCase()]) {
      const [mo, d, y] = [MONTHS[m[1].toLowerCase()], +m[2], +m[3]];
      return validYmd(y, mo, d) ? { iso: iso(y, mo, d), raw: m[0], ambiguous: false } : null;
    }

    // All-numeric. Month-first by default (see the note above); unambiguous only
    // when one of the two numbers cannot be a month, in which case the numbers
    // decide and the default is not consulted.
    m = /\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})\b/.exec(text);
    if (m) {
      const a = +m[1], b = +m[2], y = +m[3];
      const dayFirst = opts.dayFirst === true;
      let d = dayFirst ? a : b;
      let mo = dayFirst ? b : a;
      let ambiguous = a <= 12 && b <= 12 && a !== b;
      if (a > 12 && b <= 12) { d = a; mo = b; ambiguous = false; }
      else if (b > 12 && a <= 12) { d = b; mo = a; ambiguous = false; }
      if (!validYmd(y, mo, d)) return null;
      const out = { iso: iso(y, mo, d), raw: m[0], ambiguous };
      // When the string alone is ambiguous both numbers are 1-12, so the other
      // reading is always a real date too. Carrying it lets the caller name both
      // instead of vaguely saying "or the other way round".
      if (ambiguous) {
        out.altIso = iso(y, d, mo);
        // The document has already settled which order it uses, so this one is
        // no longer a guess. It still says so, because "resolved from elsewhere
        // in the document" is a different claim from "unambiguous on its face".
        if (opts.orderKnown === true) {
          out.ambiguous = false;
          out.resolvedByDocument = true;
        }
      }
      return out;
    }
    return null;
  }

  const NUMERIC_DATE = /\b(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})\b/g;

  /**
   * Works out which order THIS DOCUMENT writes its all-numeric dates in, so the
   * ambiguous ones can be read the same way as the decisive ones.
   *
   * A confirmation is written by one system in one locale, so its dates are all
   * the same shape. If any of them carries a number above 12 it can only be read
   * one way, and that settles the rest: a page holding both "25/12/2027" and
   * "08/12/2027" is day-first throughout, so the second is 8 December and not a
   * coin toss. This is what makes a global default mostly unnecessary - it is
   * only consulted when the document itself offers no evidence at all.
   *
   * Returns { dayFirst, source: 'document'|'default'|'conflict', evidence, conflict }.
   *
   * Conflicting evidence (one date that can only be day-first AND another that
   * can only be month-first) is NOT averaged or won by majority. Such a document
   * is not trustworthy on dates at all, so it falls back to the default and says
   * so, and every date it produced stays flagged.
   */
  function inferDateOrder(lines, opts = {}) {
    const fallback = opts.dayFirst === true;
    const votes = [];
    (lines || []).forEach((ln, i) => {
      for (const m of String(ln).matchAll(NUMERIC_DATE)) {
        const a = +m[1], b = +m[2], y = +m[3];
        // A vote only counts if the reading it forces is a real calendar date;
        // "31/02/2027" forces day-first on its face but is not a date at all.
        if (a > 12 && b <= 12 && validYmd(y, b, a)) votes.push({ dayFirst: true, raw: m[0], line: i });
        else if (b > 12 && a <= 12 && validYmd(y, a, b)) votes.push({ dayFirst: false, raw: m[0], line: i });
      }
    });

    if (!votes.length) return { dayFirst: fallback, source: 'default', evidence: [], conflict: false };
    const dmy = votes.filter(v => v.dayFirst);
    const mdy = votes.filter(v => !v.dayFirst);
    if (dmy.length && mdy.length) {
      return { dayFirst: fallback, source: 'conflict', evidence: [dmy[0], mdy[0]], conflict: true };
    }
    return { dayFirst: dmy.length > 0, source: 'document', evidence: votes.slice(0, 2), conflict: false };
  }

  // A dotted DATE is never a time. "Departs 12.08.2027 at 21:30" read 12.08 as
  // 12:08, and because 12:08 is earlier than the 21:30 that followed it, the
  // wrapped-clock rule in readFlight then landed a same-day flight the next
  // morning. Struck out before anything else looks at the line.
  const DOTTED_DATE = /\b\d{1,2}\.\d{1,2}\.\d{2,4}\b/g;
  // "21.30" is a real European clock and "GBP 12.40" is a real price, and the
  // two are the same string. The dot form is therefore only read next to
  // something that says it is a clock ("at 21.30", "kl. 21.30", "21.30 Uhr");
  // a bare dotted number is dropped. A lost optional time costs one blank
  // field, whereas a price read as an arrival clock invented a whole night.
  const DOT_TIME_BEFORE = /\b(?:at|kl|um|ab)\.?\s*([01]?\d|2[0-3])\.([0-5]\d)\b/i;
  const DOT_TIME_AFTER = /\b([01]?\d|2[0-3])\.([0-5]\d)\s*(?:h|hrs|hours|uhr)\b/i;

  /** "21:30", "9:30 PM", "at 09.30" -> "21:30". Returns null when there is no time. */
  function parseTime(s) {
    const text = String(s || '').replace(DOTTED_DATE, ' ');
    let m = /\b(\d{1,2})[:.](\d{2})\s*([AaPp])\.?[Mm]\.?\b/.exec(text);
    if (m) {
      let h = +m[1] % 12;
      if (m[3].toLowerCase() === 'p') h += 12;
      return +m[2] < 60 ? `${pad(h)}:${m[2]}` : null;
    }
    m = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
    if (m) return `${pad(+m[1])}:${m[2]}`;
    // Money is not a clock. Only the dot form is refused here: a genuine
    // "21:30" printed on a line that also carries a total is still a time.
    if (parseDocMoney(text) && /\b(total|fare|price|amount|paid|cost|charge)\b/i.test(text)) return null;
    m = DOT_TIME_BEFORE.exec(text) || DOT_TIME_AFTER.exec(text);
    return m ? `${pad(+m[1])}:${m[2]}` : null;
  }

  // A booking reference is only accepted next to a label. An unlabelled
  // six-character token is far more often a fare class, an aircraft type or a
  // terminal than a PNR, and a wrong code printed confidently is worse at a
  // check-in desk than a blank field.
  // "Confirmation" and "Reservation" on their own are a HEADING as often as a
  // field, so they need a qualifier or a colon after them: a hotel voucher
  // printing "Reservation" above "GRAND HOTEL ASTORIA" handed back "GRAND" as
  // the booking code. The unambiguous labels below need no such help.
  const PNR_LABEL = /(booking\s*(reference|ref|code|id|number)|(confirmation|reservation)\s*(number|code|no\.?|#|reference|:)|record\s*locator|\bPNR\b|airline\s*reference)/i;
  // At least one LETTER, and the requirement has to fall on the token itself:
  // a trailing `(?=.*[A-Z])` ranged over the rest of the line, so "Booking
  // reference: 12345678 KEEP THIS SAFE" passed on the strength of "KEEP" and
  // a date stamp like 20270812 read as a PNR.
  const PNR_TOKEN = /\b(?=[A-Z0-9]{5,8}\b)(?=[A-Z0-9]{0,7}[A-Z])[A-Z0-9]{5,8}\b/g;
  const PNR_NOT_A_CODE = /^(FLIGHT|TICKET|BOOKING|NUMBER|AIRLINE|HOTEL)$/;

  // Hotels and rail print numbers the PNR rule refuses: all digits, hyphen
  // groups, lower case, up to 20 characters ("1234-5678-9012"). Such a token is
  // read only when it is the FIRST thing after a confirmation, booking or
  // reservation label, carries a digit (so "Pending" is not a code), and is not
  // shaped like a date or a phone number. A leading "+" or "(" fails the match.
  const LABELLED_NUMBER = /^[\s:#.]*([A-Za-z0-9][A-Za-z0-9-]{4,18}[A-Za-z0-9])(?![A-Za-z0-9-])/;
  function labelledNumber(text) {
    const m = LABELLED_NUMBER.exec(text);
    const tok = m ? m[1] : '';
    if (!/\d/.test(tok) || parseDate(tok)) return '';
    if (/^\d{1,4}-\d{1,2}-\d{1,4}$/.test(tok)) return '';
    if (/^(1-)?\d{3}-\d{3}-\d{4}$/.test(tok)) return '';
    if (/^\d{8}$/.test(tok)) {
      const n = (a, b) => +tok.slice(a, b);
      if (validYmd(n(0, 4), n(4, 6), n(6, 8)) || validYmd(n(4, 8), n(2, 4), n(0, 2)) || validYmd(n(4, 8), n(0, 2), n(2, 4))) return '';
    }
    return tok;
  }

  function findConfirmation(lines) {
    for (let i = 0; i < lines.length; i++) {
      const label = PNR_LABEL.exec(lines[i]);
      if (!label) continue;
      const rest = lines[i].slice(label.index + label[0].length);
      if (/^(booking|confirmation|reservation)/i.test(label[0])) {
        const at = rest.trim() ? i : i + 1;
        const num = at < lines.length ? labelledNumber(at === i ? rest : lines[at]) : '';
        if (num) return { code: num, line: at, raw: lines[at].trim() };
      }
      // the code usually sits on the label's line, occasionally on the next one
      for (const j of [i, i + 1]) {
        if (j >= lines.length) continue;
        const after = j === i ? lines[j].replace(PNR_LABEL, ' ') : lines[j];
        // EVERY token on the line, not just the first: "Confirmation number:
        // AIRLINE XYZ123" rejected the whole line on "AIRLINE" and returned
        // nothing at all. All-digit tokens cannot reach here (see PNR_TOKEN).
        for (const m of after.matchAll(PNR_TOKEN)) {
          if (PNR_NOT_A_CODE.test(m[0])) continue;
          return { code: m[0], line: j, raw: lines[j].trim() };
        }
      }
    }
    return null;
  }

  const CUR_SYMBOL = { '£': 'GBP', '$': 'USD', '€': 'EUR', '¥': 'JPY' };

  // Any run of digits with grouping marks inside it; the ends must be digits so
  // a trailing full stop or comma is not swallowed.
  const MONEY_NUM = '(\\d[\\d.,]*\\d|\\d)';
  const MONEY_SYMBOL_FIRST = new RegExp('([£$€¥])\\s?' + MONEY_NUM);
  const MONEY_CODE_FIRST = new RegExp('\\b([A-Z]{3})\\s?' + MONEY_NUM);
  const MONEY_CODE_LAST = new RegExp('\\b' + MONEY_NUM + '\\s?([A-Z]{3})\\b');

  /**
   * "1.234,56" is what most of Europe prints and it is the SAME amount as
   * "1,234.56". Reading the comma as a thousands mark turned "Total EUR 148,00"
   * into 14800 and "1.234,56 EUR" into 23456, which is the kind of wrong that
   * survives a glance at a budget screen.
   *
   * A comma followed by exactly two digits at the end of the number is a
   * decimal point, and dots in front of it are then thousands marks. Anything
   * else keeps the dot-decimal reading, so a bare "1,234" stays 1234: it could
   * be either, and that is the reading this app has always used.
   */
  function moneyValue(raw) {
    const s = String(raw);
    if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s) || /^\d+,\d{2}$/.test(s)) {
      return +s.replace(/\./g, '').replace(',', '.');
    }
    return +s.replace(/,/g, '');
  }

  /** "£1,234.56", "EUR 220.00", "220.00 USD", "EUR 148,00" -> { value, currency }. */
  function parseDocMoney(s) {
    const text = String(s || '');
    let m = MONEY_SYMBOL_FIRST.exec(text);
    if (m) return { value: moneyValue(m[2]), currency: CUR_SYMBOL[m[1]] };
    m = MONEY_CODE_FIRST.exec(text);
    if (m) return { value: moneyValue(m[2]), currency: m[1] };
    m = MONEY_CODE_LAST.exec(text);
    if (m) return { value: moneyValue(m[1]), currency: m[2] };
    return null;
  }

  // Flight designator: 2-character airline code (which may contain a digit, as
  // in U2 or 3K) followed by 1-4 digits.
  const FLIGHT_NO = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b(?!\d)/;

  /**
   * Three-letter tokens that are also ordinary words or currencies. Every one of
   * these IS a real IATA code, so the airport table alone cannot reject them:
   * ALL is Albenga, ARE is Arecibo, CAR is Caruaru, ONE is Onepusu, VAT is
   * Vatomandry. Accepting them turns any sentence into a route.
   */
  const CODE_STOPWORDS = new Set([
    'ALL', 'AND', 'ANY', 'ARE', 'BUS', 'CAR', 'FOR', 'GBP', 'EUR', 'USD', 'JPY',
    'NEW', 'NOT', 'ONE', 'OUT', 'PDF', 'PER', 'PNR', 'TAX', 'THE', 'TWO', 'VAT',
    'YOU', 'MAY', 'DAY', 'AGE', 'FEE', 'NET', 'SUM', 'TOP', 'END', 'ETA', 'ETD',
    // Day and month abbreviations, which an all-caps ticket prints exactly the
    // way it prints an airport code. "OPEN SAT - SUN 10:00" read as San Antonio
    // to Hailey, and "DEPARTS SAT ... / ARRIVES SUN ... JFK" beat the real
    // airports to the route. Checked against data/airports.json: THU, SAT, SUN,
    // JAN, MAR, JUL, AUG, NOV and DEC ARE codes (Pituffik, San Antonio, Hailey,
    // Jackson, Maracaibo, Juliaca, Augusta, Huambo, Decatur); the rest are not
    // in the table today and are listed so the set reads as one idea.
    'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN',
    'JAN', 'FEB', 'MAR', 'APR', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
  ]);

  /**
   * A code written in PARENTHESES is written as a code. "Houston (IAH) to San
   * Antonio (SAT)" cannot be a weekday, so the stopword list is not applied to
   * it and a traveller genuinely flying to San Antonio still gets the route.
   *
   * The BARE form is refused in both passes, and that is the deliberate trade:
   * "IAH to SAT" now finds no route rather than a possibly-wrong one, because
   * relaxing the bare form for an explicit separator brings back the failures
   * above (a shouty ticket writes "DEPARTS SAT 21:30 ... to JFK" just as
   * readily as a real one writes "IAH to SAT"). No proposal beats a
   * confidently wrong one, which is the trade the rest of this module makes.
   */
  const inParens = (line, at) => line[at - 1] === '(' && line[at + 3] === ')';

  /**
   * A separator sitting between two airport codes: "to", an arrow, a slash or a
   * dash. Anchored on non-letters so a hyphen inside a word is not a separator.
   */
  const ROUTE_SEP = /(?:^|[^A-Za-z])(?:-->|->|→|>|—|–|-|\/|to)(?:[^A-Za-z]|$)/i;

  // How much text may sit between the two codes and still read as one route.
  // "(LHR) to New York JFK" is 14 characters of gap; a whole paragraph is not a
  // route, it is two codes that happen to share a line.
  const ROUTE_GAP_MAX = 40;

  function codeIsAirport(code, byIata, parenthesised) {
    return byIata.has(code) && (parenthesised === true || !CODE_STOPWORDS.has(code));
  }

  /**
   * Finds the origin/destination pair. An EXPLICIT route pattern is trusted;
   * otherwise bare codes are collected in reading order and only used when
   * exactly two survive, because "two codes somewhere on the page" is a much
   * weaker claim than "A to B written as a route".
   */
  function findRoute(lines, byIata) {
    // Pass 1: an explicit route on a single line. Matching is done on the
    // POSITIONS of valid codes rather than on one regex, because the real
    // layouts put text between them: "London Heathrow (LHR) to New York JFK
    // (JFK)" and "London LHR to New York JFK" both defeated an adjacency
    // pattern, and between them they cover most airline confirmations.
    for (let i = 0; i < lines.length; i++) {
      const codes = [...lines[i].matchAll(/\b([A-Z]{3})\b/g)]
        .filter(m => codeIsAirport(m[1], byIata, inParens(lines[i], m.index)));
      for (let k = 0; k + 1 < codes.length; k++) {
        const a = codes[k], b = codes[k + 1];
        if (a[1] === b[1]) continue;
        const gap = lines[i].slice(a.index + a[0].length, b.index);
        if (gap.length <= ROUTE_GAP_MAX && ROUTE_SEP.test(gap)) {
          return { from: a[1], to: b[1], line: i, raw: lines[i].trim(), explicit: true };
        }
      }
    }
    const hits = [];
    for (let i = 0; i < lines.length; i++) {
      for (const m of lines[i].matchAll(/\b([A-Z]{3})\b/g)) {
        if (codeIsAirport(m[1], byIata, inParens(lines[i], m.index)) && !hits.some(h => h.code === m[1])) {
          hits.push({ code: m[1], line: i });
        }
      }
    }
    if (hits.length === 2) {
      return { from: hits[0].code, to: hits[1].code, line: hits[0].line, raw: lines[hits[0].line].trim(), explicit: false };
    }
    return null;
  }

  /**
   * What to say about how a date's order was decided. Three cases, and each one
   * is a different claim, so each gets its own wording:
   *   - the document settled it  -> say which line settled it, informational
   *   - the document contradicts itself -> warn, and it is still a guess
   *   - no evidence either way   -> warn, name both readings
   */
  function dateOrderNotes(d, ctx) {
    if (!d) return [];
    const order = ctx.order || {};
    if (d.resolvedByDocument) {
      if (order.source === 'plausibility') {
        const other = order.rejected && order.rejected.dayFirst ? 'day-first' : 'month-first';
        return [`"${d.raw}" could be read either way on its own; taken as ${d.iso} because reading this document ${other} produces an itinerary that could not happen. That is a judgement about what is likely, not something the page states - check it.`];
      }
      const src = (order.evidence || [])[0];
      const how = src
        ? `"${src.raw}" on line ${src.line + 1} can only be read that way`
        : 'another date in this document can only be read that way';
      return [`"${d.raw}" could be read either way on its own; taken as ${d.iso} because ${how}.`];
    }
    if (!d.ambiguous) return [];
    const conflict = order.conflict
      ? ' This document also contains dates in BOTH orders, so it cannot be trusted on dates at all.'
      : '';
    return [`"${d.raw}" is an all-numeric date with no way to tell the order from the string. Read as ${d.iso}; it could equally be ${d.altIso}.${conflict} Confirm before saving.`];
  }


  /**
   * Reads a flight confirmation. Returns a proposal or null.
   *
   * Times: the FIRST time on or after the route line is treated as departure and
   * the second as arrival, which is the layout every confirmation uses. An
   * arrival earlier than the departure means the leg lands the next day, and
   * that is set explicitly rather than left for the app to guess, because an
   * overnight flight with no end date silently loses a night of coverage.
   */
  function readFlight(lines, byIata, ctx) {
    const route = findRoute(lines, byIata);
    if (!route) return null;

    const warnings = [];
    const evidence = [];
    const from = byIata.get(route.from);
    const to = byIata.get(route.to);
    evidence.push({ field: 'route', raw: route.raw, line: route.line });
    if (!route.explicit) {
      warnings.push(`Route was inferred from two airport codes on the page ("${route.from}", "${route.to}"), not from an explicit "A to B" line. Check the direction.`);
    }

    // WHICH date is the departure. Taking the first date on the page is wrong
    // on any confirmation that prints an issue or "booked on" date above the
    // itinerary, and plenty do. So the line a date sits on decides, in order:
    //   1. a line labelled as a departure ("Departs", "Outbound", "Travel date")
    //   2. the route line itself, which often carries the date too
    //   3. the nearest remaining date to the route line, preferring one below it
    //   4. anything left, which is reported as a guess
    // Lines labelled as an issue, invoice or payment date are struck out first
    // and can never win, whatever their position.
    const dated = [];
    lines.forEach((ln, i) => {
      const d = parseDate(ln, ctx);
      if (d) dated.push({ ...d, line: i, ln });
    });
    const travel = dated.filter(d => !NOT_TRAVEL.test(d.ln));
    const skipped = dated.filter(d => NOT_TRAVEL.test(d.ln));

    let dep = travel.find(d => DEP_LABEL.test(d.ln))
      || travel.find(d => d.line === route.line)
      || travel.slice().sort((a, b) => {
        // nearest to the route line; a date BELOW the route beats one the same
        // distance above it, because itineraries read downwards
        const da = (a.line >= route.line ? 0 : 0.5) + Math.abs(a.line - route.line);
        const db = (b.line >= route.line ? 0 : 0.5) + Math.abs(b.line - route.line);
        return da - db;
      })[0]
      || null;
    let depGuessed = false;
    if (!dep && dated.length) { dep = dated[0]; depGuessed = true; }

    if (dep) {
      // full line, not just the matched substring: provenance is only useful
      // if the traveller can see the context the value came out of
      evidence.push({ field: 'startDate', raw: lines[dep.line].trim(), line: dep.line });
      warnings.push(...dateOrderNotes(dep, ctx));
      if (depGuessed || !DEP_LABEL.test(dep.ln)) {
        warnings.push(`No line is labelled as the departure, so "${lines[dep.line].trim().slice(0, 60)}" was used for the date. Check it is not an issue or booking date.`);
      }
      if (skipped.length) {
        warnings.push(`Ignored ${skipped.length} date${skipped.length > 1 ? 's' : ''} on issue/booking/invoice lines (e.g. "${skipped[0].ln.trim().slice(0, 48)}").`);
      }
    } else {
      warnings.push('No departure date could be read.');
    }

    const times = [];
    lines.forEach((ln, i) => {
      if (i < route.line) return;
      const t = parseTime(ln);
      if (t) times.push({ t, line: i, raw: ln.trim() });
    });
    const depTime = times[0] || null;
    const arrTime = times[1] || null;
    if (depTime) evidence.push({ field: 'startTime', raw: depTime.raw, line: depTime.line });
    if (arrTime) evidence.push({ field: 'endTime', raw: arrTime.raw, line: arrTime.line });

    // Landing date. A date printed on an ARRIVAL line is authoritative and beats
    // inferring one; the "+1" inference is only for confirmations that print no
    // arrival date at all.
    let endDate = '';
    let contradicted = false;
    const arr = dep ? travel.find(d => d !== dep && ARR_LABEL.test(d.ln)) : null;
    if (arr && arr.iso > dep.iso) {
      endDate = arr.iso;
      evidence.push({ field: 'endDate', raw: lines[arr.line].trim(), line: arr.line });
      const days = Math.round((Date.parse(arr.iso) - Date.parse(dep.iso)) / 86400000);
      warnings.push(`Overnight leg: lands ${endDate}, read from "${lines[arr.line].trim().slice(0, 50)}".`);
      if (days > 2) {
        warnings.push(`That is ${days} days after departure, which is not a plausible flight. If these dates are all-numeric, the day/month order is probably being read the wrong way round.`);
      }
    } else {
      if (arr && arr.iso < dep.iso) {
        // Independent evidence disagrees with itself. The clock is still worth
        // believing (it is a separate reading from the date), so the +1 below
        // still runs, but the document is no longer trustworthy and the
        // proposal says so by dropping a confidence step.
        contradicted = true;
        warnings.push(`An arrival line reads ${arr.iso}, which is BEFORE the departure date ${dep.iso}. It was ignored, but one of the two dates is being read wrongly - most likely the day/month order.`);
      }
      // Overnight: an explicit "+1" marker, or an arrival clock earlier than the
      // departure clock. A "+1" only counts when nothing numeric follows it: a
      // customer-service footer reading "+1 800 221 1212" marked every American
      // ticket as landing the next day, while the airline's own "(+1)" notation
      // has nothing after it. The scan starts at the route line for the same
      // reason - the marker belongs to the itinerary, not to the letterhead.
      const plusOne = lines.some((ln, i) => i >= route.line && /\+\s?1(?![-.\s()]*\d)|\bnext day\b/i.test(ln));
      const wrapped = !!(depTime && arrTime && arrTime.t < depTime.t);
      if (dep && (plusOne || wrapped)) {
        const d = new Date(Date.UTC(+dep.iso.slice(0, 4), +dep.iso.slice(5, 7) - 1, +dep.iso.slice(8, 10) + 1));
        endDate = iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
        warnings.push(`Read as an overnight leg landing ${endDate} (${plusOne ? 'a "+1" marker was printed' : 'the arrival time is earlier than the departure time'}); no arrival date was printed.`);
      }
    }

    const flightNo = (() => {
      for (let i = 0; i < lines.length; i++) {
        // "Departure Gate B12" is shaped exactly like a designator, so the LINE
        // has to rule it out; the pattern never can.
        if (/\b(gate|terminal|seat|door)\b/i.test(lines[i])) continue;
        const m = FLIGHT_NO.exec(lines[i]);
        if (m && !codeIsAirport(m[1] + m[2].slice(0, 1), byIata)) return { code: `${m[1]}${m[2]}`, line: i, raw: lines[i].trim() };
      }
      return null;
    })();
    if (flightNo) evidence.push({ field: 'details', raw: flightNo.raw, line: flightNo.line });

    const pnr = findConfirmation(lines);
    if (pnr) evidence.push({ field: 'confirmation', raw: pnr.raw, line: pnr.line });

    const moneyLine = lines.findIndex(ln => /total|fare|price|amount|paid/i.test(ln) && parseDocMoney(ln));
    const money = moneyLine >= 0 ? parseDocMoney(lines[moneyLine]) : null;
    if (money) evidence.push({ field: 'cost', raw: lines[moneyLine].trim(), line: moneyLine });

    const item = {
      type: 'flight',
      title: `${(from ? airportLabel(from) : route.from)} to ${(to ? airportLabel(to) : route.to)}`,
      location: '',
      startDate: dep ? dep.iso : '',
      endDate,
      startTime: depTime ? depTime.t : '',
      endTime: arrTime ? arrTime.t : '',
      status: 'booked',
    };
    if (money) { item.cost = money.value; item.costCurrency = money.currency; }
    if (pnr) item.confirmation = pnr.code;
    if (flightNo) item.details = `Flight ${flightNo.code}`;

    let confidence = 'high';
    if (!dep || !route.explicit) confidence = 'low';
    else if (!depTime || dep.ambiguous || depGuessed || contradicted) confidence = 'medium';
    // A date order settled by plausibility rather than by a decisive number is
    // strong evidence but still an inference, so it caps the claim.
    else if (dep.resolvedByDocument && (ctx.order || {}).source === 'plausibility') confidence = 'medium';

    // How many days the document CLAIMS this leg takes, before any refusal.
    // Scored by the plausibility tiebreak: a flight is a day, not a month, so a
    // reading that produces a 31-day leg is evidence about the date order.
    const spanDays = (dep && arr) ? Math.round((Date.parse(arr.iso) - Date.parse(dep.iso)) / 86400000)
      : (dep && endDate ? Math.round((Date.parse(endDate) - Date.parse(dep.iso)) / 86400000) : null);

    return { kind: 'flight', item, confidence, evidence, warnings, signals: { spanDays } };
  }

  // Which line a date sits on decides what it means.
  const DEP_LABEL = /\b(depart\w*|outbound|leaves?|leaving|flight date|travel date|date of travel)\b/i;
  const ARR_LABEL = /\b(arriv\w*|inbound|lands?|landing)\b/i;
  // These can never be the travel date, wherever they appear on the page.
  const NOT_TRAVEL = /\b(issued?|issue date|booked on|booking date|invoice|printed|purchased?|payment date|valid (until|through)|expir\w*)\b/i;

  const CHECKIN = /check[\s\-]?in/i;
  const CHECKOUT = /check[\s\-]?out|departure date/i;

  /**
   * Reads a hotel confirmation. Weaker than the flight reader by nature: a
   * property name is free text with no code to anchor it, so the name is a
   * heuristic and always lands as medium confidence at best.
   */
  function readStay(lines, ctx) {
    const inLine = lines.findIndex(l => CHECKIN.test(l) && parseDate(l, ctx));
    const outLine = lines.findIndex(l => CHECKOUT.test(l) && parseDate(l, ctx));
    if (inLine < 0 || outLine < 0) return null;

    const warnings = [];
    const evidence = [];
    const start = parseDate(lines[inLine], ctx);
    const end = parseDate(lines[outLine], ctx);
    evidence.push({ field: 'startDate', raw: lines[inLine].trim(), line: inLine });
    evidence.push({ field: 'endDate', raw: lines[outLine].trim(), line: outLine });
    for (const d of [start, end]) warnings.push(...dateOrderNotes(d, ctx));
    if (end.iso <= start.iso) warnings.push('Check-out is not after check-in; the dates may have been read in the wrong order.');

    // Property name: the first line that looks like a name rather than a label.
    // Deliberately crude, and reported as such.
    const nameLine = lines.findIndex((l, i) => i < inLine && l.trim().length > 3
      && !/reservation|confirmation|booking|guest|address|total|nights?|room|invoice|tax|www\.|@/i.test(l)
      && !parseDate(l, ctx) && !/^\d/.test(l.trim()));
    // "Hotel: Grand Plaza" is a label and a name; only the name is the title.
    const name = nameLine >= 0
      ? lines[nameLine].trim().replace(/^(?:hotel|property|accommodation)(?:\s+name)?\s*:\s*/i, '') : '';
    if (name) evidence.push({ field: 'title', raw: lines[nameLine].trim(), line: nameLine });
    else warnings.push('No property name could be identified; fill the title in by hand.');

    // A City or Location line names the place; an Address line is the fallback.
    let cityLine = lines.findIndex(l => /^(city|location)\b/i.test(l));
    if (cityLine < 0) cityLine = lines.findIndex(l => /^address\b/i.test(l));
    // not cut here: a longer name or address is kept whole by the item builder
    const city = cityLine >= 0 ? lines[cityLine].replace(/^[a-z]+\s*:?\s*/i, '').trim() : '';
    if (city) evidence.push({ field: 'location', raw: lines[cityLine].trim(), line: cityLine });

    const pnr = findConfirmation(lines);
    if (pnr) evidence.push({ field: 'confirmation', raw: pnr.raw, line: pnr.line });

    const moneyLine = lines.findIndex(l => /total|amount|price|rate/i.test(l) && parseDocMoney(l));
    const money = moneyLine >= 0 ? parseDocMoney(lines[moneyLine]) : null;
    if (money) evidence.push({ field: 'cost', raw: lines[moneyLine].trim(), line: moneyLine });

    const item = {
      type: 'stay',
      title: name || 'Hotel booking',
      location: city,
      startDate: start.iso,
      endDate: end.iso,
      startTime: '',
      endTime: '',
      status: 'booked',
    };
    if (money) { item.cost = money.value; item.costCurrency = money.currency; }
    if (pnr) item.confirmation = pnr.code;

    return {
      kind: 'stay',
      item,
      confidence: name && !start.ambiguous && !end.ambiguous ? 'medium' : 'low',
      evidence,
      warnings,
      signals: { nights: Math.round((Date.parse(end.iso) - Date.parse(start.iso)) / 86400000) },
    };
  }

  // ---------- multi-leg itineraries (Depart / Arrive blocks) ----------
  // Airline sites and e-tickets print connections as repeated blocks:
  //
  //   Depart              Arrive
  //   Tue, Dec 29         Tue, Dec 29
  //   6:00 AM             8:50 AM
  //   Omaha (OMA)    Atlanta, GA (ATL)
  //
  // readFlight above reads ONE route per document, which on a six-leg
  // itinerary silently dropped five flights (and worse: the one it kept came
  // from an upgrade-offer banner, not from the itinerary). These blocks are
  // stronger evidence than anything readFlight infers, so when they exist
  // they take over entirely.

  const MONTH_NAME_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

  // "Tue, Dec 29" / "WED, DEC 30" / "29 Dec": a date printed WITHOUT a year,
  // which is how itinerary pages label each leg. The lookahead keeps these
  // from double-reading full dates like "December 29, 2026".
  const YEARLESS_MD = new RegExp('\\b' + MONTH_NAME_RE + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*,?\\s*\\d{4})', 'i');
  const YEARLESS_DM = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+' + MONTH_NAME_RE + '\\b(?!\\s*,?\\s*\\d{4})', 'i');

  function parseDayMonthNoYear(s) {
    const text = String(s || '');
    let m = YEARLESS_MD.exec(text);
    if (m && MONTHS[m[1].toLowerCase()]) return { m: MONTHS[m[1].toLowerCase()], d: +m[2], raw: m[0] };
    m = YEARLESS_DM.exec(text);
    if (m && MONTHS[m[2].toLowerCase()]) return { m: MONTHS[m[2].toLowerCase()], d: +m[1], raw: m[0] };
    return null;
  }

  /**
   * Every fully-dated line in the document (month spelled out, year printed),
   * for anchoring the year of the year-less leg dates. Issue/expiry lines are
   * excluded: "Ticket Expiration: July 16, 2027" is not part of the journey
   * and would stretch the plausible-range test below for no reason.
   */
  function collectDateAnchors(lines) {
    const anchors = [];
    const mdY = new RegExp('\\b' + MONTH_NAME_RE + '\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b', 'gi');
    const dMy = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+' + MONTH_NAME_RE + '\\.?,?\\s+(\\d{4})\\b', 'gi');
    (lines || []).forEach((ln, i) => {
      if (NOT_TRAVEL.test(ln)) return;
      for (const m of String(ln).matchAll(mdY)) {
        const mo = MONTHS[m[1].toLowerCase()], d = +m[2], y = +m[3];
        if (mo && validYmd(y, mo, d)) anchors.push({ y, m: mo, d, iso: iso(y, mo, d), raw: m[0], line: i });
      }
      for (const m of String(ln).matchAll(dMy)) {
        const d = +m[1], mo = MONTHS[m[2].toLowerCase()], y = +m[3];
        if (mo && validYmd(y, mo, d)) anchors.push({ y, m: mo, d, iso: iso(y, mo, d), raw: m[0], line: i });
      }
    });
    return anchors;
  }

  /**
   * Decides which year a year-less "Dec 29" belongs to.
   *
   * Two rules, in order of strength. EXACT: a full date elsewhere in the
   * document names the same month and day ("Tue, December 29, 2026" in the
   * header settles every "Tue, Dec 29" leg label). RANGE: only one candidate
   * year places the date inside the document's own dated span, padded a few
   * days for legs that land just past the printed end. A date that neither
   * rule can settle stays unresolved rather than guessed: a flight silently
   * filed under the wrong year is exactly the failure this feature must not
   * produce.
   */
  const YEAR_RANGE_PAD_DAYS = 3;
  function resolveYear(mo, d, anchors) {
    if (!anchors.length) return null;
    const exactYears = [...new Set(anchors.filter(a => a.m === mo && a.d === d).map(a => a.y))];
    if (exactYears.length === 1 && validYmd(exactYears[0], mo, d)) {
      return { iso: iso(exactYears[0], mo, d), how: 'exact' };
    }
    const isos = anchors.map(a => a.iso).sort();
    const pad = YEAR_RANGE_PAD_DAYS * 86400000;
    const min = Date.parse(isos[0]) - pad;
    const max = Date.parse(isos[isos.length - 1]) + pad;
    const years = [...new Set(anchors.map(a => a.y))];
    const fits = years.filter(y => {
      if (!validYmd(y, mo, d)) return false;
      const t = Date.parse(iso(y, mo, d));
      return t >= min && t <= max;
    });
    if (fits.length === 1) return { iso: iso(fits[0], mo, d), how: 'range' };
    return null;
  }

  const LEG_DEP = /\bdepart\w*\b/i;
  const LEG_ARR = /\barriv\w*\b/i;
  // Aircraft-name lines defeat the flight-number regex ("Airbus A330-300"
  // reads as flight A3 330), so they are skipped wholesale.
  const AIRCRAFT_LINE = /\b(airbus|boeing|embraer|bombardier|canadair|dreamliner|winglets|md-\d)\b/i;
  // Like FLIGHT_NO but tolerant of text glued straight onto the digits, which
  // is how copied web pages print "DL7311Operated byKorean Air".
  const LEG_FLIGHT_NO = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{2,4})(?!\d)/;
  // A seat only counts on a line of its own: "13B" inside prose is a postcode
  // fragment or a paragraph label as often as it is a seat.
  const SEAT_LINE = /^\s*(\d{1,3}[A-HJ-NP-Z])\s*$/;

  /**
   * Reads one endpoint (the departure or arrival half of a leg) from the
   * lines between `start` and `end`: the first airport code, the first date
   * (full or year-less) and the first clock time found there.
   */
  function readLegEndpoint(lines, start, end, byIata, anchors, ctx) {
    const out = { code: null, codeLine: -1, date: null, time: null, timeLine: -1, pending: null };
    for (let i = start; i < end && i < lines.length; i++) {
      const ln = lines[i];
      if (!out.code) {
        const paren = /\(([A-Z]{3})\)/.exec(ln);
        if (paren && codeIsAirport(paren[1], byIata, true)) { out.code = paren[1]; out.codeLine = i; }
        else {
          const bare = /^\s*([A-Z]{3})\s*$/.exec(ln);
          if (bare && codeIsAirport(bare[1], byIata)) { out.code = bare[1]; out.codeLine = i; }
        }
      }
      if (!out.date && !out.pending && !NOT_TRAVEL.test(ln)) {
        const full = parseDate(ln, ctx);
        if (full) out.date = { iso: full.iso, how: 'full', raw: full.raw, line: i };
        else {
          const md = parseDayMonthNoYear(ln);
          if (md) {
            const y = resolveYear(md.m, md.d, anchors);
            if (y) out.date = { iso: y.iso, how: y.how, raw: md.raw, line: i };
            else out.pending = { raw: md.raw, line: i };   // seen but unresolvable
          }
        }
      }
      if (!out.time) {
        const t = parseTime(ln);
        if (t) { out.time = t; out.timeLine = i; }
      }
    }
    return out;
  }

  /**
   * Reads EVERY leg printed as a Depart/Arrive block pair. Returns [] when
   * the document has none, and the caller falls back to the one-route reader.
   * A block only becomes a leg when BOTH endpoints carry a recognised airport
   * code, so prose that merely mentions departing never manufactures one.
   */
  function readFlightLegs(lines, byIata, ctx) {
    const anchors = collectDateAnchors(lines);
    const pnr = findConfirmation(lines);
    const depIdx = [];
    for (let i = 0; i < lines.length; i++) {
      if (LEG_DEP.test(lines[i]) && lines[i].length <= 80) depIdx.push(i);
    }

    const legs = [];
    let consumedTo = -1;
    let prevArrLine = -1;
    for (let k = 0; k < depIdx.length; k++) {
      const i = depIdx[k];
      if (i <= consumedTo) continue;
      let j = -1;
      for (let n = i + 1; n <= i + 14 && n < lines.length; n++) {
        if (LEG_ARR.test(lines[n]) && lines[n].length <= 80) { j = n; break; }
      }
      if (j < 0) continue;
      const nextDep = depIdx.find(x => x > j);
      const blockEnd = Math.min(nextDep == null ? lines.length : nextDep, j + 14);

      const dep = readLegEndpoint(lines, i, j, byIata, anchors, ctx);
      const arr = readLegEndpoint(lines, j, blockEnd, byIata, anchors, ctx);
      if (!dep.code || !arr.code || dep.code === arr.code) continue;
      consumedTo = j;

      const warnings = [];
      const evidence = [];
      const from = byIata.get(dep.code);
      const to = byIata.get(arr.code);
      evidence.push({ field: 'route', raw: lines[dep.codeLine].trim(), line: dep.codeLine });
      evidence.push({ field: 'route', raw: lines[arr.codeLine].trim(), line: arr.codeLine });

      if (dep.date) {
        evidence.push({ field: 'startDate', raw: lines[dep.date.line].trim(), line: dep.date.line });
        if (dep.date.how === 'range') {
          warnings.push(`No year is printed next to "${dep.date.raw}"; taken as ${dep.date.iso} because only that year fits between the document's dated span. Check it.`);
        }
      } else if (dep.pending) {
        warnings.push(`"${dep.pending.raw}" is printed without a year and nothing else on the page settles which year it is. Set the date by hand.`);
      } else {
        warnings.push('No departure date could be read for this leg.');
      }
      if (dep.time) evidence.push({ field: 'startTime', raw: lines[dep.timeLine].trim(), line: dep.timeLine });
      if (arr.time) evidence.push({ field: 'endTime', raw: lines[arr.timeLine].trim(), line: arr.timeLine });

      // Landing date: an explicit arrival date wins; an arrival date equal to
      // the departure date is a normal same-day leg (including eastbound
      // date-line crossings where the clock lands EARLIER than it took off,
      // so the wrapped-clock inference must not fire); only a missing arrival
      // date leaves the overnight question to the clocks.
      let endDate = '';
      if (dep.date && arr.date) {
        if (arr.date.iso > dep.date.iso) {
          endDate = arr.date.iso;
          evidence.push({ field: 'endDate', raw: lines[arr.date.line].trim(), line: arr.date.line });
          warnings.push(`Overnight leg: lands ${endDate}, read from "${lines[arr.date.line].trim().slice(0, 50)}".`);
          if (arr.date.how === 'range') {
            warnings.push(`No year is printed next to "${arr.date.raw}"; taken as ${arr.date.iso} because only that year fits between the document's dated span. Check it.`);
          }
        } else if (arr.date.iso < dep.date.iso) {
          warnings.push(`An arrival line reads ${arr.date.iso}, which is BEFORE the departure date ${dep.date.iso}. It was ignored; check both dates.`);
        }
      } else if (dep.date && dep.time && arr.time && arr.time < dep.time) {
        const d = new Date(Date.UTC(+dep.date.iso.slice(0, 4), +dep.date.iso.slice(5, 7) - 1, +dep.date.iso.slice(8, 10) + 1));
        endDate = iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
        warnings.push(`Read as an overnight leg landing ${endDate} (the arrival time is earlier than the departure time); no arrival date was printed.`);
      }

      // Flight number: the nearest preceding designator, skipping aircraft
      // names, bounded so it cannot poach the previous leg's number.
      let flightNo = null;
      const backStop = Math.max(i - 18, prevArrLine);
      for (let n = i - 1; n > backStop; n--) {
        if (AIRCRAFT_LINE.test(lines[n])) continue;
        const m = LEG_FLIGHT_NO.exec(lines[n]);
        if (m && !codeIsAirport(m[1] + m[2].slice(0, 1), byIata)) {
          flightNo = { code: `${m[1]}${m[2]}`, line: n };
          break;
        }
      }
      if (flightNo) evidence.push({ field: 'details', raw: lines[flightNo.line].trim(), line: flightNo.line });

      // Seat: a bare "13B" line shortly after the arrival block, which is
      // where itinerary pages print the passenger's seat for the leg.
      let seat = null;
      for (let n = j; n < blockEnd; n++) {
        const m = SEAT_LINE.exec(lines[n]);
        if (m) { seat = m[1]; break; }
      }

      const item = {
        type: 'flight',
        title: `${from ? airportLabel(from) : dep.code} to ${to ? airportLabel(to) : arr.code}`,
        location: '',
        startDate: dep.date ? dep.date.iso : '',
        endDate,
        startTime: dep.time || '',
        endTime: arr.time || '',
        status: 'booked',
      };
      if (pnr) item.confirmation = pnr.code;
      const details = [];
      if (flightNo) details.push(`Flight ${flightNo.code}`);
      if (seat) details.push(`Seat ${seat}`);
      if (details.length) item.details = details.join(', ');
      if (pnr && !evidence.some(e => e.field === 'confirmation')) {
        evidence.push({ field: 'confirmation', raw: pnr.raw, line: pnr.line });
      }

      let confidence = 'high';
      if (!dep.date) confidence = 'low';
      else if (dep.date.how === 'range' || !dep.time || !arr.time) confidence = 'medium';

      const spanDays = (dep.date && endDate)
        ? Math.round((Date.parse(endDate) - Date.parse(dep.date.iso)) / 86400000)
        : (dep.date ? 0 : null);

      legs.push({ kind: 'flight', item, confidence, evidence, warnings, signals: { spanDays } });
      prevArrLine = j;
    }
    return legs;
  }

  /** Splits to trimmed non-empty lines, preserving original indexing. */
  function toLines(text) {
    return String(text || '').replace(/\r/g, '').split('\n').map(l => l.replace(/\s+/g, ' ').trim());
  }

  /**
   * Main entry. `airports` is the rows array from airportIndex(); pass [] to run
   * without airport validation (routes will then not be found).
   */
  // A flight is a day, not a month. A stay is a fortnight, not a season. These
  // are the bounds the plausibility tiebreak scores against; anything inside
  // them costs nothing.
  const MAX_PLAUSIBLE_FLIGHT_DAYS = 2;
  const MAX_PLAUSIBLE_STAY_NIGHTS = 30;
  // A backwards itinerary is not merely unlikely, it is impossible, so it
  // outweighs any amount of ordinary length.
  const IMPOSSIBLE_PENALTY = 60;
  // How much better the alternative has to be before it overturns the caller's
  // default. One or two days of difference is noise; a month is not.
  const PLAUSIBILITY_MARGIN = 3;

  /**
   * Scores how unlikely a set of proposals is as a real itinerary. Zero means
   * nothing looks wrong. Only used to compare the SAME document read two ways.
   */
  function implausibility(proposals) {
    let score = 0;
    for (const p of (proposals || [])) {
      const s = p.signals || {};
      if (p.kind === 'flight' && s.spanDays != null) {
        if (s.spanDays < 0) score += IMPOSSIBLE_PENALTY + Math.abs(s.spanDays);
        else score += Math.max(0, s.spanDays - MAX_PLAUSIBLE_FLIGHT_DAYS);
      }
      if (p.kind === 'stay' && s.nights != null) {
        if (s.nights <= 0) score += IMPOSSIBLE_PENALTY + Math.abs(s.nights);
        else score += Math.max(0, s.nights - MAX_PLAUSIBLE_STAY_NIGHTS);
      }
    }
    return score;
  }

  /**
   * Main entry. `airports` is the rows array from airportIndex(); pass [] to run
   * without airport validation (routes will then not be found).
   */
  function extractBookings(text, opts = {}) {
    const lines = toLines(text);
    const byIata = new Map((opts.airports || []).map(a => [a.iata, a]));

    // Ask the document which order it writes dates in before reading any of
    // them; the caller's default is only the fallback when it stays silent.
    const fallbackDayFirst = opts.dayFirst === true;
    const base = inferDateOrder(lines, { dayFirst: fallbackDayFirst });

    const readAll = (order) => {
      const ctx = { dayFirst: order.dayFirst, orderKnown: order.source === 'document' || order.source === 'plausibility', order };
      const out = [];
      // Depart/Arrive blocks first: they carry a code, date and time PER LEG,
      // which beats anything the one-route reader can infer, and they are the
      // only reading that keeps a connection from collapsing to one flight.
      const legs = readFlightLegs(lines, byIata, ctx);
      if (legs.length) {
        out.push(...legs);
      } else {
        const flight = readFlight(lines, byIata, ctx);
        if (flight) out.push(flight);
      }
      const stay = readStay(lines, ctx);
      if (stay) out.push(stay);
      return out;
    };

    let order = base;
    let proposals = readAll(order);

    // PLAUSIBILITY TIEBREAK. Only when the page offered no decisive date: read
    // it the other way too and see which produces an itinerary that could
    // actually happen. A confirmation whose dates say the flight takes 31 days
    // is not describing a 31-day flight, it is being read in the wrong order.
    //
    // This is weaker evidence than a number above 12 - it is a claim about the
    // world rather than a fact on the page - so it needs a clear margin before
    // it overturns the default, and it never restores full confidence.
    if (base.source === 'default' && lines.some(ln => (parseDate(ln, { dayFirst: fallbackDayFirst }) || {}).ambiguous)) {
      const altOrder = { dayFirst: !base.dayFirst, source: 'default', evidence: [], conflict: false };
      const altProposals = readAll(altOrder);
      const here = implausibility(proposals);
      const there = implausibility(altProposals);
      // A clear margin is the test, NOT a spotless winner. Requiring the
      // alternative to score zero meant a reading that made the flight 122 days
      // long beat one that made it 4, because 4 is still a day over the bound.
      // The less-bad reading wins, and anything still odd about it is warned
      // about downstream as usual.
      if (here - there >= PLAUSIBILITY_MARGIN) {
        order = {
          dayFirst: altOrder.dayFirst,
          source: 'plausibility',
          conflict: false,
          evidence: [],
          rejected: { dayFirst: base.dayFirst, score: here },
        };
        proposals = readAll(order);
      }
    }

    return {
      proposals,
      lines,
      order,
      stats: {
        lines: lines.filter(Boolean).length,
        found: proposals.length,
        unreadable: !proposals.length,
      },
    };
  }

  // ---------- calendar-file import (.ics) ----------
  // The other half of buildIcs: a calendar file the traveller already holds (a
  // conference programme, a shared trip calendar, the .ics an airline attaches)
  // read back into the same reviewable proposals the PDF reader produces. No
  // network and no model - an .ics has labelled fields, so nothing here guesses.
  //
  // Times are the WALL CLOCK AS WRITTEN, whatever the file says about zones.
  // The app stores no time zone at all, so converting a Z-stamped or TZID'd
  // stamp would move the event by an amount nothing in the app can name back,
  // and 09:00 in the file is what the traveller reads off their own calendar.

  const ICS_UNESCAPE = { n: '\n', N: '\n', '\\': '\\', ';': ';', ',': ',' };
  const icsUnescape = s => String(s).replace(/\\([nN\\;,])/g, (_, c) => ICS_UNESCAPE[c]);

  // RFC 5545 folding: a CRLF followed by one space or tab continues the line
  // before it. Bare LF is accepted too, because plenty of real files use it.
  function icsUnfold(text) {
    return String(text == null ? '' : text)
      .replace(/\r\n|\r/g, '\n')
      .replace(/\n[ \t]/g, '')
      .split('\n');
  }

  // "DTSTART;TZID=Europe/Paris:20270112T090000" -> name, params, value. The
  // value starts at the first colon OUTSIDE quotes, because a quoted parameter
  // is allowed to contain one ("TZID=\"GMT+05:00\"").
  function icsProp(line) {
    let quoted = false;
    let colon = -1;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') quoted = !quoted;
      else if (c === ':' && !quoted) { colon = i; break; }
    }
    if (colon < 0) return null;
    const head = line.slice(0, colon).split(';');
    return { name: head[0].trim().toUpperCase(), value: line.slice(colon + 1) };
  }

  // 20270112 (all-day) or 20270112T090000 with an optional trailing Z. Anything
  // else returns null, which is what makes an event countable as unread rather
  // than half-imported onto a made-up day.
  function icsDateTime(value) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?Z?)?$/.exec(String(value).trim());
    if (!m) return null;
    const date = `${m[1]}-${m[2]}-${m[3]}`;
    if (!isIsoDate(date)) return null;
    if (!m[4]) return { date, time: '' };
    if (Number(m[4]) > 23 || Number(m[5]) > 59) return null;
    return { date, time: `${m[4]}:${m[5]}` };
  }

  /**
   * The same, but tolerant of an UNQUOTED parameter that smuggled a colon into
   * the value: Outlook writes "DTSTART;TZID=GMT+05:00:20270112T090000", which
   * splits into a value of "00:20270112T090000" and skipped the event as
   * unreadable. Retrying after the LAST colon recovers the stamp, and a value
   * that is simply junk ("not-a-date") still returns null.
   */
  function icsDateTimeLoose(value) {
    const direct = icsDateTime(value);
    if (direct) return direct;
    const s = String(value);
    const cut = s.lastIndexOf(':');
    return cut >= 0 ? icsDateTime(s.slice(cut + 1)) : null;
  }

  /**
   * "PT2H", "PT1H30M", "P1D": the other legal way an .ics says when an event
   * ends. Without it the end was dropped in silence, so a two-hour tour
   * imported with no end time at all. Returns whole minutes, or null.
   */
  function icsDuration(value) {
    const m = /^P(?!$)(?:(\d+)W)?(?:(\d+)D)?(?:T(?!$)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/
      .exec(String(value).trim().toUpperCase());
    if (!m) return null;
    const mins = (+m[1] || 0) * 10080 + (+m[2] || 0) * 1440
      + (+m[3] || 0) * 60 + (+m[4] || 0) + Math.floor((+m[5] || 0) / 60);
    return mins > 0 ? mins : null;
  }

  function icsEndFromDuration(start, value) {
    const mins = icsDuration(value);
    if (!mins) return null;
    // An all-day event's duration is whole days, and the DTEND it stands in for
    // is EXCLUSIVE, which is the convention the caller already unwinds.
    if (!start.time) return { date: addDays(start.date, Math.max(1, Math.round(mins / 1440))), time: '' };
    const d = new Date(Date.parse(`${start.date}T${start.time}:00Z`) + mins * 60000);
    return {
      date: iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()),
      time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
    };
  }

  function icsProposal(evLines) {
    const props = new Map();
    for (const line of evLines) {
      const p = icsProp(line);
      // First wins: a VEVENT is not supposed to repeat these properties, and a
      // calendar app shows the first when one does.
      if (p && !props.has(p.name)) props.set(p.name, p.value);
    }
    const start = props.has('DTSTART') ? icsDateTimeLoose(props.get('DTSTART')) : null;
    if (!start) return null;
    const end = (props.has('DTEND') ? icsDateTimeLoose(props.get('DTEND')) : null)
      || (props.has('DURATION') ? icsEndFromDuration(start, props.get('DURATION')) : null);
    const text = name => (props.has(name) ? icsUnescape(props.get(name)).trim() : '');

    const item = {
      // Everything lands as an activity. An .ics says what an event is CALLED,
      // never what kind of thing it is, and the type is one click to change on
      // a card the traveller is reviewing anyway; inferring "flight" from a
      // summary line would be the one guess this reader gets to make.
      type: 'activity',
      // A VEVENT with no SUMMARY is legal. Without a placeholder the proposal
      // would fail validation and render as an unexplained "Cannot apply".
      title: text('SUMMARY') || 'Calendar event',
      location: text('LOCATION'),
      startDate: start.date,
      startTime: start.time,
      endDate: '',
      endTime: '',
    };
    const details = text('DESCRIPTION');
    if (details) item.details = details;
    if (end) {
      if (!start.time && !end.time) {
        // An all-day DTEND is EXCLUSIVE (the convention buildIcs writes), so
        // the app's inclusive last day is the day before it. A one-day event
        // therefore keeps an empty endDate rather than repeating its start.
        const last = addDays(end.date, -1);
        if (diffDays(item.startDate, last) > 0) item.endDate = last;
      } else if (diffDays(item.startDate, end.date) > 0) {
        item.endDate = end.date;
      }
      if (end.time) item.endTime = end.time;
    }
    // RRULE is read as a flag, not expanded: DTSTART is the first occurrence,
    // and importing 52 weekly copies of a standing meeting into a trip is never
    // what anyone wanted. The caller says so out loud in its summary line.
    return { item, recurring: props.has('RRULE') };
  }

  function parseIcsToProposals(text) {
    // Pasted (not file-picked) calendars often arrive uniformly indented:
    // email clients, chat apps and docs add a leading margin to every line
    // of a quoted block. RFC 5545 says a line starting with whitespace is a
    // CONTINUATION of the previous line, so the unfolder glues an indented
    // paste into one long line and the strict parse finds zero events, and
    // the traveller is told their perfectly good calendar is empty. When
    // that happens AND every non-blank line shares a common indent, strip
    // the indent once and re-parse. Genuine folding is untouched: a real
    // fold's continuation lines are indented while its property lines are
    // not, so such text has no COMMON indent and never takes this path.
    const first = parseIcsStrict(text);
    if (first.stats.events > 0) return first;
    const lines = String(text || '').split(/\r\n|\r|\n/);
    const nonBlank = lines.filter(l => l.trim());
    if (!nonBlank.length || !nonBlank.every(l => /^[ \t]/.test(l))) return first;
    return parseIcsStrict(lines.map(l => l.replace(/^[ \t]+/, '')).join('\n'));
  }

  function parseIcsStrict(text) {
    const events = [];
    let current = null;
    // How deep inside a component NESTED in the event we are. A VALARM's own
    // DESCRIPTION and SUMMARY sat in the same first-wins map as the event's,
    // so "Reminder: 30 minutes before" became the trip item's details and the
    // alarm's title could replace the event's.
    let nested = 0;
    for (const line of icsUnfold(text)) {
      const flat = line.trim();
      if (/^BEGIN:VEVENT$/i.test(flat)) { current = []; nested = 0; continue; }
      if (/^END:VEVENT$/i.test(flat)) { if (current) events.push(current); current = null; nested = 0; continue; }
      if (current && /^BEGIN:/i.test(flat)) { nested++; continue; }
      if (current && /^END:/i.test(flat)) { nested = Math.max(0, nested - 1); continue; }
      if (current && !nested && flat) current.push(line);
    }
    // A file that stops mid-event is not an empty calendar, and saying "no
    // events" sent the traveller looking for the fault in their own file.
    const unclosed = current ? 1 : 0;
    const proposals = [];
    let recurring = 0;
    for (const ev of events) {
      const p = icsProposal(ev);
      if (!p) continue;
      if (p.recurring) recurring++;
      proposals.push(p);
    }
    return {
      proposals,
      stats: {
        events: events.length + unclosed,
        read: proposals.length,
        skipped: events.length + unclosed - proposals.length,
        recurring,
      },
    };
  }

  // ---------- one day as plain text ----------
  // What a traveller pastes into a message: the day, then the day card's own
  // rows in the order the card draws them. The two formatters are injected
  // rather than rebuilt here (the same shape budgetFigure takes), so the text
  // prints the very date and clock format the screen beside it is printing.
  //
  // The stay is ONE "Staying at" line rather than the card's check-in and
  // check-out rows: a day pasted into a chat should say where you are sleeping,
  // not name the same hotel twice.
  //
  // Trip essentials can never reach this text, and that is structural rather
  // than a filter: this is handed the day's ITEMS, and the emergency contact,
  // the insurer and the medical note live on the trip (see readEssentials).
  // dayHostStay minus its location requirement; see the call site below for
  // why the two must differ. Night wins, checkout morning still answers.
  function shareHostStay(items, date) {
    const stays = (items || []).filter(it => isStay(it) && it.status !== 'cancelled'
      && ((it.title || '').trim() || (it.location || '').trim())
      && isIsoDate(it.startDate) && isIsoDate(it.endDate));
    return stays.find(s => s.startDate <= date && date < s.endDate)
      || stays.find(s => s.endDate === date)
      || null;
  }

  // The same icons the on-screen cards use (app.js TYPE_META); duplicated
  // here rather than injected because this module is the pure layer and the
  // set is as stable as the type list itself.
  const TYPE_ICONS = {
    flight: '✈️', transport: '🚆', local: '🚕',
    activity: '🎟️', stay: '🏨', note: '📝',
  };
  // the pasted-text twin of the app's MEAL_ICONS: a copied day has no colour
  // or class to say "this row is dinner", so the icon carries it alone
  const MEAL_TEXT_ICONS = {
    breakfast: '🥐', brunch: '🥞', lunch: '🥗', dinner: '🍽️',
    drinks: '🍸', cafe: '☕', snack: '🍰', other: '🍽️',
  };

  function dayShareText(card, items, fmtDate, fmtTime) {
    // Built as SECTIONS joined by blank lines, not a flat list: the text is
    // pasted into messages, where an unbroken run of lines made the note
    // items read like headings and the stay line like just another event.
    // Owner-directed format: date header, timed rows with the card's own
    // type icon, untimed rows as a bulleted block, the stay set apart last.
    const row = ev => {
      const it = ev.item;
      const time = ev.time ? fmtTime(ev.time) + ' ' : (ev.daypart ? DAYPART_LABELS[ev.daypart] + ': ' : '');
      const mk = itemMealKind(it);
      const icon = (mk && MEAL_TEXT_ICONS[mk]) || TYPE_ICONS[it.type] || '';
      const where = String(it.location == null ? '' : it.location).trim();
      // The "Cancelled" badge the card puts beside the title, in words:
      // displayTitle strips the "Cancelled:" prefix, so without this the row
      // reads in a message as a plan that is still on.
      const off = it.status === 'cancelled' ? ' (Cancelled)' : (planLabel(it) ? ` (${planLabel(it)})` : '');
      const line = `${time}${icon ? icon + ' ' : ''}${displayTitle(it)}${where ? ', ' + where : ''}${off}`;
      // Same rule the .ics export follows: the confirmation code travels with
      // the item, because a pasted day is read at a counter or a gate.
      const ref = String(it.confirmation == null ? '' : it.confirmation).trim();
      return ref ? [line, 'Ref: ' + ref] : [line];
    };

    const sections = [['📅 ' + fmtDate(card.date)]];
    const timed = [];
    for (const ev of card.events) if (ev.kind === 'item') timed.push(...row(ev));
    if (timed.length) sections.push(timed);
    if (card.untimed.length) {
      const untimed = ['No time set:'];
      for (const ev of card.untimed) untimed.push(...row(ev).map(l => l.startsWith('Ref: ') ? l : '• ' + l));
      sections.push(untimed);
    }
    // NOT dayHostStay: that helper answers "which CITY does this date belong
    // to" and therefore requires a location, which weather chips and day
    // headers depend on. For the copy the hotel NAME is the value and Place
    // is optional (people skip it when the title already names the hotel),
    // so this lookup keeps the same date windows and drops the location gate.
    const host = shareHostStay(items, card.date);
    if (host) {
      const stay = [`🏨 Staying at: ${(host.title || host.location).trim()}`];
      // The hotel's code, on the day you check in and no other - which is both
      // where the card prints it (the check-in row) and where the .ics puts it
      // (one event, starting here). Repeating it under every night of the stay
      // would bury the day's own rows.
      const stayRef = host.startDate === card.date ? String(host.confirmation == null ? '' : host.confirmation).trim() : '';
      if (stayRef) stay.push('Ref: ' + stayRef);
      sections.push(stay);
    }
    return sections.map(s => s.join('\n')).join('\n\n');
  }

  /**
   * The WHOLE trip as one message. Sending a ten-day itinerary to someone who
   * will not open a web app used to mean opening ten day menus and pasting ten
   * fragments together in the right order.
   *
   * This is COMPOSITION and nothing else: every day is dayShareText's output
   * verbatim, in dayCards order, under a title and the span the day cards
   * themselves cover. Nothing here re-reads an itinerary, so the pasted trip
   * and the pasted day can never describe the same day differently.
   *
   * The span comes from renderStart/renderEnd rather than start/end for the
   * same reason every other per-day view walks those: one mistyped year must
   * not print a header claiming the trip runs to 2913 while the days below it
   * stop at the cap.
   *
   * A day with nothing on it is DROPPED. Ten bare date headers is precisely
   * what makes a pasted itinerary unreadable, and the three things dayShareText
   * can print under one - timed rows, untimed rows, the night's bed - are the
   * three things checked here.
   *
   * Trip essentials cannot reach this text for the same structural reason they
   * cannot reach a day's: dayShareText is handed ITEMS, and the emergency
   * contact, the insurer and the medical note live on the trip.
   */
  function tripShareText(trip, fmtDate, fmtTime) {
    const safe = Object.assign({}, trip || {}, { items: Array.isArray(trip && trip.items) ? trip.items : [] });
    const items = safe.items;
    const stats = tripStats(safe);
    const head = ['🧳 ' + (String(safe.name == null ? '' : safe.name).trim() || 'Trip')];
    if (isIsoDate(stats.renderStart) && isIsoDate(stats.renderEnd)) {
      head.push(stats.renderStart === stats.renderEnd
        ? fmtDate(stats.renderStart)
        : `${fmtDate(stats.renderStart)} - ${fmtDate(stats.renderEnd)}`);
    }
    const sections = [head.join('\n')];
    for (const card of dayCards(safe)) {
      const has = card.events.some(ev => ev.kind === 'item') || card.untimed.length > 0
        || !!shareHostStay(items, card.date);
      if (!has) continue;
      sections.push(dayShareText(card, items, fmtDate, fmtTime));
    }
    // A title on its own reads like a truncated message, so a plan with no
    // dated item says what it is rather than trailing off.
    if (sections.length === 1) sections.push('Nothing scheduled yet.');
    return sections.join('\n\n');
  }

  // ---------- spend over time ----------
  // Monday on or before this date. ISO weeks run Monday..Sunday and
  // getUTCDay() calls Sunday 0, so Sunday walks back six days, not none.
  function weekStart(date) {
    return addDays(date, -((toUtc(date).getUTCDay() + 6) % 7));
  }

  // "When did the money land", one bucket per ISO week of a BOOKED costed
  // item's start date. Booked-only and unconverted-aside are exactly the
  // filters costsByType and the Confirmed total use, so these buckets add up to
  // the number the totals bar already prints rather than to a third figure.
  //
  // A spend-free week BETWEEN two that hold money still gets a zero bucket:
  // this is a time series, and closing the gap would draw a quiet week as if it
  // never happened. Weeks before the first and after the last spend are not
  // buckets at all, because there is nothing between them to distort.
  const MAX_SPEND_WEEKS = Math.ceil(MAX_TRIP_DAYS / 7) + 1;
  function spendByWeek(trip, ratesObj) {
    const base = (trip && trip.currency) || 'USD';
    const weeks = new Map();
    for (const it of ((trip && trip.items) || [])) {
      if (it.status !== 'booked') continue;
      if (it.cost == null || it.cost === '' || isNaN(it.cost)) continue;
      if (!isIsoDate(it.startDate)) continue;
      const start = weekStart(it.startDate);
      let row = weeks.get(start);
      if (!row) { row = { start, total: 0, unconverted: [] }; weeks.set(start, row); }
      const conv = convertAmount(Number(it.cost), it.costCurrency || base, base, ratesObj);
      if (conv === null) row.unconverted.push(it);
      else row.total += conv;
    }
    if (!weeks.size) return [];
    const keys = [...weeks.keys()].sort();
    const first = keys[0], last = keys[keys.length - 1];
    // One mistyped year dates an item millions of days out (the hazard dayCards
    // caps with renderEnd), and filling every empty week to it would build
    // hundreds of thousands of rows. Past the cap the buckets stay sparse: every
    // week holding money is still there and they still add up to the same total.
    if (diffDays(first, last) / 7 + 1 > MAX_SPEND_WEEKS) return keys.map(k => weeks.get(k));
    const out = [];
    for (let d = first; d <= last; d = addDays(d, 7)) {
      out.push(weeks.get(d) || { start: d, total: 0, unconverted: [] });
    }
    return out;
  }

  return {
    isIsoDate, toUtc, diffDays, addDays, localDateIso,
    shiftFits, applyDayShift, firstItemDate, startDateShift,
    isStay, nights, sortKey, bySortKey, sortedItems, tripLegs,
    tieKey, tieGroups, tieGroupOf, reorderableIds, applyManualOrder, normalizeOrders, moveInTie, ORDER_MAX,
    stayPrefillForGap, firstStayPrefill, transportPrefillForGap,
    newItemCity, newItemDate, newItemType, newItemDefaults, stayDatesFrom,
    flightOriginCode, routeSuggestion, stayCheckoutFor, PLACE_DEFAULT_TYPES,
    nextUpEvent, NEXT_UP_WINDOW_MIN, defaultPackingItems,
    packingWho, packingRowsFor, packingProgress, packingRosterDrops, applyPackingRoster,
    templateItem, tripAsTemplate, TEMPLATE_CLEARED,
    isTransitType, isTransitSpan, overnightTransit, arrivalConflicts,
    validateItem, carryHiddenEnd, coverageGaps, tripStats, overlappingTrips, MAX_TRIP_DAYS, DATE_MIN, DATE_MAX, isDateInRange,
    ISLANDISH, ISLAND_NAMES, isIslandPlace, FERRY_MAX_KM, NO_LAND_LINK, seaCrossing, distKm, flagEmoji, compass, fmtDur, modeOptions,
    modeCost, modeCo2, routeBadges, corridorFacts, routeFlags, routeTips,
    routeLinks, modeLink, ROUTE_HONESTY,
    classifyGeoMatch, geoInputIsQualified, geoMatchNote, geoAdminNames,
    GEO_RIVAL_GAP, GEO_WEAK_IMPORTANCE, GEO_SETTLEMENT_KINDS, GEO_MATCH_RANK, GEO_MATCH_TEXT,
    foldPlace, normalizePlaceRow, placeScore, rankPlaceResults, PLACE_FEATURE_RE, PLACE_POP_WEIGHT, PLACE_PREFIX_BONUS, PLACE_EXACT_BONUS,
    HOTEL_TAGS, normalizeHotelRow, hotelScore, rankHotelResults,
    HOTEL_POSITION_WEIGHT, HOTEL_CITY_BONUS, HOTEL_PREFIX_BONUS, HOTEL_EXACT_BONUS, HOTEL_KIND_BONUS,
    VENUE_CLASSES, VENUE_EXCLUDE_KEYS, venueKindLabel, normalizeVenueRow, venueRowScore, rankVenueResults,
    VENUE_POSITION_WEIGHT, VENUE_CITY_BONUS, VENUE_PREFIX_BONUS, VENUE_EXACT_BONUS, VENUE_KEY_BONUS, VENUE_AREA_BONUS,
    airportIndex, airportLabel, airportDetail, airportScore, searchAirports, PRIMARY_HUBS,
    parseBookingDate: parseDate, parseBookingTime: parseTime, parseDocMoney,
    findConfirmation, findRoute, inferDateOrder, implausibility,
    readFlightLegs, parseDayMonthNoYear, collectDateAnchors, resolveYear,
    extractBookings, bookingTextToLines: toLines,
    parseIcsToProposals,
    flightTitleFromAirports, parseFlightAirports,
    classifyVisa, parseVisaMatrix, visaCountryUsable, visaUnconfirmedNames, visaVintageNote,
    passportExpiryStatus, PASSPORT_VALIDITY_DAYS,
    slimTripForShare, slimTripForAssistant, hasFastRail, viewFromHash, hashForView,
    buildIcs, buildGpx, buildCsv, csvColumns, convertAmount, sumInCurrency,
    normalizeTravelers, travelerTotals,
    assignedTravelers, evenSplitAmounts, splitAmountsSum, splitAmountsMatch, customSplitShares,
    settlements, costsByType, typeBarShares, cashNeeded,
    dayShareText, tripShareText, shareHostStay, weekStart, spendByWeek, MAX_SPEND_WEEKS,
    bytesToBase64url, base64urlToBytes,
    transportGaps, connectionWarnings, legArrival, sameTimeCollisions, TIGHT_CONNECTION_MIN, tripPhase, isPastRow,
    bookingDeadlines, openBookingDeadline, BOOKING_LEAD_DAYS,
    PLAN_STATES, PLAN_LABELS, PLAN_GROUP_MAX, planStateOf, isPlanOn, planGroupKey, countsTowardPlan, planLabel, normalizePlanFields, statusLabel,
    paceAdvisory, PACE_MIN_STAYS, PACE_FAST_AVG_NIGHTS,
    dayCards, itemDaypart, stayArriveTime, stayLeaveTime, DAYPARTS, DAYPART_LABELS, DAYPART_WINDOWS, dayHostStay, dayMorningStay, dayItemsInOrder, emptyDayNote, stripPlaceCode, parseTravelOrigin, dayMorningCity,
    departureOrigin, suggestedPassport, passportAssumptionParts,
    coveringStay, timelineGroups,
    defaultPlanDay, planDayGroups, weatherKey, summarizeClimate, weatherLine, weatherRange, pickMonthSamples, docGuard,
    byokErrorMessage,
    FORECAST_DAYS, FORECAST_TTL_MS, forecastEligible, climateEndYear, forecastKey, forecastFresh, freshForecasts, summarizeForecast, forecastLine,
    FORECAST_CONDITIONS, forecastConditionKey, forecastCondition, forecastChipParts,
    setTempUnit, getTempUnit, tempSpan,
    extractTripActions, validateTripAction, buildAssistPackage, buildAssistSystemPrompt,
    proposalAttention, proposalBase, planProposalBatch, itemFieldChanges, wordDiff, diffExcerpt,
    findAgendaPayloads, combineAgendaPayloads, agendaNeedsReview, validateAgendaItem, planAgendaImport,
    assistImportFormat, assistImportFields, ASSIST_IMPORT_EXAMPLE,
    sameAgendaEntry, agendaMatch, isReplaceableAgendaItem, agendaApprovalKey, agendaScheduleClashes,
    AGENDA_MAX_CHARS, AGENDA_MAX_ITEMS, AGENDA_TYPES, AGENDA_STATUSES, AGENDA_AI_STATUSES, AGENDA_FIELDS, AGENDA_TEXT_CAPS, TEXT_KEPT_WHOLE, DETAILS_MAX,
    packDetailsForStorage, unpackDetailsFromStorage, LEGACY_DETAILS_MAX, DETAILS_STORE_MAX,
    isQuotaError, setItemMakingRoom, reclaimableKeys, newestByAt, DEAD_CACHE_KEYS, RETIRED_TOOL_KEYS, OWN_CACHE_KEYS, SHARED_CACHE_PREFIXES,
    canonicalItem, canonicalTrip, canonicalTripFile, canonicalKey,
    CANONICAL_ITEM_FIELDS, CANONICAL_TRIP_FIELDS, CANONICAL_PLACE_FIELDS, CANONICAL_ESSENTIAL_FIELDS, CANONICAL_PACKING_FIELDS, CANONICAL_FILE_FIELDS,
    textHash,
    fitAssistContext, ASSIST_DETAILS_BUDGET, ASSIST_TRUNCATED_NOTE,
    assistOptionRules, assistOriginNote, PLAN_MEAL_OPTIONS, PLAN_ACTIVITY_OPTIONS,
    planReplyIncomplete, PLAN_REPAIR_REQUEST,
    buildPlanRequest, groupProposals, linkifySegments,
    parseMarkdown, parseMarkdownInline, parseNote, describeLink,
    normalizePlaceQuery, placeCacheKey, placeAreaKey, planPlacesLookup, placesCacheUpdates,
    placeLookupFor, placeLookupRequest, asPlaceLookup, placeIdentity,
    areaAnchorFor, TRUSTED_GEO_CONF,
    ROUTE_URL_MAX_WAYPOINTS_MOBILE, placeRecordFrom, normalizePlaceRecord, placeCoordsExpired, stayNeedsAnchor, placeMapsUrl, placeEntryUrl, plausiblePlacePoint,
    assistDiscoveryIntent, discoveryHintFrom, discoveryQueryFrom, rebuildAssistProse,
    placeIdentityOf, dedupeByIdentity, placeQualityScore, rankVerifiedPlaces,
    mealFitness, MEAL_FIT_NUDGE,
    planConstraintsFrom, firstStopShiftPlan, proposalSlotKey, slotDiscoveryQuery,
    SLOT_QUERY_TERMS, scheduleShortfallNote, slotReplacementNeed, selectSlotCandidates,
    DISCOVERY_REPLACEMENT_ROUNDS, DISCOVERY_REPLACEMENTS_PER_ROUND, DISCOVERY_CANDIDATE_MAX,
    SLOT_REPLACEMENT_BUDGET, SLOT_REPLACEMENT_SEARCHES,
    PLACE_AREA_MAX_KM, PLACE_RECORD_TTL_MS, cleanAssistTitle, stripTitlePrefixes,
    createPlacesQueue, placesRetryDelay, placesPauseReason,
    sanitizeHours, normalizeGoogleHours, hoursVerdict, nextOpeningMin, hoursIntervalsForDate, hoursLineText,
    HOURS_CLOSING_SOON_MIN, HOURS_FRESH_MS, RECOMMEND_HOURS_WINDOWS, recommendWindowMin,
    HOURS_SCHEDULING_FIELDS, hoursSchedulingChanged, hoursVenueSig, normalizeHoursOverride, hoursOverrideFor, hoursOverrideMatches,
    scheduleEligibility, candidateScheduleTier, SCHEDULE_REASONS, SCHEDULE_TIER_ORDER,
    PLACES_BATCH_MAX, PLACES_CONCURRENCY, PLACES_DEFER_MS, PLACES_MAX_ATTEMPTS,
    VENUE_TTL_MS, VENUE_CACHE_MAX, venueFresh, normalizeVenueCache, rememberVenue, isPickedVenue,
    GEO_AUTO_MAX, isAutoGeoEntry, trimGeoCache, geoEntryRank, venueEntryRank, mergeLocationStore, MIXED_LOCATION_STORES,
    placesLocationUpdates, pickVenueFeature, validCoord, resultKey,
    osmPlaceName, osmQueriesFor, osmAddressEvidence, classifyOsmRows, pickOsmPoint, osmGeoRecord, normalizeGeoRecord, itemGeoPoint,
    itemGeoState, geoIsExplicit, isNotAPlace, parseManualPoint, countryZone, normalizeGeoProvider, retryAfterMs, geoLeaseActive,
    sunTimes, validTimeZone, sunPointFor,
    placeUnresolved, unlocatedSummary, legsBoundToStay,
    SAME_SPOT_KM, sameSpot, unmeasurableLeg, warnablePair, distancePoint, dayAnchor, dayDistanceChain, contradictoryPair,
    parseTravelArrival, dayArrival, proposalOrigin, dayBaseOrigin, suggestionOrigins,
    ROUTE_EXACT_MAX, shortestRoute, routeStops, setDistanceUnit, getDistanceUnit, fmtDist, distanceChipLabel, distanceChipTitle, routeFooterText,
    assistDistanceChipLabel, assistDistanceChipTitle, shortHopHint, hopTravel, fmtMins, WALKABLE_KM,
    isPlaceType, isTravelLeg, isRouteStop, dayEndStay, dayRoute, routeAnchor, flightEnds, legDestinationStay, legOriginStay, legStayRef, remapLegStayRefs, legTitleStay, legArrivalIata, distanceTargetFor, directionsUrl, legTravelMode,
    impossibleHops,
    dayTravelTotals, dayRouteMode, directionsRouteUrl, routeUrlChunks, candidateBadges,
    mapsSearchUrl, assistMapsLink, placeStateLabel, itemMapsQuery, displayTitle, showsCostBadge, isFoodOrDrink, isEstimatedCost, costDisplayParts, mealTitlePrefixes,
    hasEstimate, displayCostOf, parseMoney, roundMoney, budgetVerdict, refundParts,
    readBudgetRange, normalizeBudgetFrom, budgetFigure, budgetCurrencyOf, tripBudgetIn,
    mealKind, isLongDetails,
    MEAL_META, isMealKind, mealLabel, splitMealTitle, itemMealKind, normalizeMealItem,
    matchSampleTrip, normalizeTripName, sampleTrip, sampleTripOptions, buildSampleTrip,
    SAMPLE_START_OFFSET, sampleStartOffset, SAMPLE_BASE_CURRENCY,
  };
})();

if (typeof window !== 'undefined') window.TripLogic = TripLogic;
if (typeof module !== 'undefined' && module.exports) module.exports = TripLogic;
