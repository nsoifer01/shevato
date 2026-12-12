// Development only. Each departure from the broad arm changes one factor.
// All arms reuse the same production shortlisting when choosing the initial
// incumbent. Price signals are absent from the historical corpus.
const arm = (name, overrides = {}) => ({
  name, opts: { fixtureLead: 0, availability: null, planOptions: { futureTransfers: true, transferTiming: true, ...overrides } },
});
export default {
  name: 'Transfer timing components',
  instrument: 'paired',
  seasons: ['2023-24', '2024-25', '2025-26'],
  windows: [[1, 13], [14, 26], [27, 38]],
  arms: [
    arm('control', { transferTiming: false }),
    arm('broad'),
    arm('strict', { transferTiming: 'strict' }),
    { name: 'lead-three', opts: { fixtureLead: 3, availability: null, planOptions: { futureTransfers: true } } },
    arm('no-terminal-value', { timingTerminalValue: false }),
    arm('incumbent-only', { timingIncumbentOnly: true }),
    arm('no-continuation', { timingKeepContinuation: false }),
  ],
};
