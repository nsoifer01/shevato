// Pre-registered gate: positive mean with paired t >= 2, no season below
// -15 points per window, no material degradation in hits or plan duration.
// Both arms generate the same incumbent continuation. Only the challenger
// can replace a free immediate move with a matched, affordable wait path.
export default {
  name: 'Matched transfer timing',
  question: 'Does comparing fixed transfer timings improve realized points?',
  instrument: 'paired',
  exposure: { seasons: ['2023-24', '2024-25', '2025-26'] },
  arms: [
    { name: 'control', opts: { planOptions: { futureTransfers: true } } },
    { name: 'timing', opts: { planOptions: { futureTransfers: true, transferTiming: true } } },
  ],
};
