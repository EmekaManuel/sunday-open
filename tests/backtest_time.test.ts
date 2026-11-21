import assert from 'node:assert/strict';
import { etToUtcMs } from '../src/backtest/time.ts';

// Friday 20:00 ET is 00:00 UTC Saturday in daylight time (EDT), 01:00 UTC in standard time (EST)
assert.equal(new Date(etToUtcMs(2026, 10, 23, 20)).toISOString(), '2026-10-24T00:00:00.000Z');
assert.equal(new Date(etToUtcMs(2026, 11, 27, 20)).toISOString(), '2026-11-28T01:00:00.000Z');
assert.equal(new Date(etToUtcMs(2026, 11, 28, 12)).toISOString(), '2026-11-28T17:00:00.000Z'); // Saturday noon ET
console.log('backtest time tests PASS');
