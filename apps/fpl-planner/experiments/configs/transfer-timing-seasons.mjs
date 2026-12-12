// Previously exposed seasons. Use one complete trajectory per season/profile
// as a development stress check, with historical chip rules.
export default {
  name: 'Strict timing complete chip seasons',
  instrument: 'seasons',
  seasons: ['2023-24', '2024-25', '2025-26'],
  chips: true,
  arms: ['balanced', 'aggressive', 'conservative'].flatMap(risk => [false, true].map(strict => ({
    name: risk === 'balanced' && !strict ? 'control' : `${risk}-${strict ? 'strict' : 'control'}`,
    opts: { risk, fixtureLead: 0, availability: null, planOptions: { futureTransfers: true, transferTiming: strict ? 'strict' : false } },
  }))),
};
