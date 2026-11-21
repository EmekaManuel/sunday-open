/**
 * Stress scenarios applied to today's real book. These are hypothetical shocks, not historical data:
 * the UI and CLI label them "scenario". Real on-chain history belongs to the (separate) backtest.
 */
export interface GapScenarioPreset {
  id: string;
  label: string;
  description: string;
  targetTicker: string | 'ALL';
  gapPercent: number;
}

export const GAP_SCENARIO_PRESETS: GapScenarioPreset[] = [
  { id: 'nvda_-7', label: 'NVDAc -7%', description: 'Single-stock gap down at the open', targetTicker: 'NVDAc', gapPercent: -7 },
  { id: 'tsla_-9', label: 'TSLAc -9%', description: 'Single-stock gap down at the open', targetTicker: 'TSLAc', gapPercent: -9 },
  { id: 'meta_-10', label: 'METAc -10%', description: 'Single-stock gap down at the open', targetTicker: 'METAc', gapPercent: -10 },
  { id: 'all_-3', label: 'All stocks -3%', description: 'Broad market gap down', targetTicker: 'ALL', gapPercent: -3 },
  { id: 'all_-5', label: 'All stocks -5%', description: 'Broad market gap down', targetTicker: 'ALL', gapPercent: -5 },
  { id: 'all_-10', label: 'All stocks -10%', description: 'Severe broad market gap down', targetTicker: 'ALL', gapPercent: -10 },
];
