// Development only. These seasons were exposed in earlier timing experiments.
// Release gate for a future independent panel: positive paired net points,
// no season or risk/chip stratum materially worse, no materially worse hits
// or tail runtime, and a season-clustered interval supporting improvement.
// This panel cannot meet the independent validation requirement by design.
export default {
  name: 'Transfer timing with corrected deadline inputs',
  instrument: 'paired',
  seasons: ['2023-24', '2024-25', '2025-26'],
  arms: [
    { name: 'control', opts: { availability: null, fixtureLead: 0, planOptions: { futureTransfers: true } } },
    { name: 'broad', opts: { availability: null, fixtureLead: 0, planOptions: { futureTransfers: true, transferTiming: true } } },
    { name: 'strict', opts: { availability: null, fixtureLead: 0, planOptions: { futureTransfers: true, transferTiming: 'strict' } } },
    { name: 'lead-three', opts: { availability: null, fixtureLead: 3, planOptions: { futureTransfers: true } } },
  ],
};
