import test from 'node:test';
import assert from 'node:assert/strict';
import { Principal } from '@icp-sdk/core/principal';
import { loadTrackerBalance, loadTrackerData } from '../src/data/tracker-history.js';
import { renderTrackerBalanceThumbnail } from '../src/app/tracker-controller.js';

const id = Principal.fromText('ss2fx-dyaaa-aaaar-qacoq-cai');
const day = 86400000;
const nanos = millis => BigInt(millis) * 1_000_000n;
const now = Date.UTC(2026, 10, 30);
const cutoff = nanos(now - 30 * day);
const sample = { timestamp_nanos: nanos(now - 15 * day), cycles: 2_000_000_000_000n };
const overview = { canister_id: id, cycles_points: 1, tracking_reasons: [],
  meta: { last_cycles_probe_result: [{ NotAvailable: null }] } };

test('only reads overview and a single balance page, then reuses matching complete observations', async () => {
  const reads = [];
  const historianActor = {
    async get_canister_overview() { reads.push('overview'); return [overview]; },
    async get_cycles_history() { reads.push('cycles'); return { items: [sample], next_start_after_ts: [] }; },
    async get_public_status() { reads.push('status'); return {}; },
  };
  const options = { agent: {}, historianActor, canisterId: id, minTimestampNanos: cutoff, canisterLogsLoader: async () => ({ items: [] }) };
  const balance = await loadTrackerBalance(options);
  assert.deepEqual(reads, ['overview', 'cycles']);
  assert.equal(balance.cycles.complete, true);
  const result = await loadTrackerData({ ...options, balance });
  assert.deepEqual(result.cycles.items, [sample]);
  assert.deepEqual(reads, ['overview', 'cycles', 'status']);
  assert.match(renderTrackerBalanceThumbnail(balance, now).chart, /Cycles balance in last month/);
  assert.match(renderTrackerBalanceThumbnail(balance, now).status, /Stale sample.*Last probe unavailable/);
  await loadTrackerData({ ...options, minTimestampNanos: null, balance });
  assert.deepEqual(reads.slice(3), ['overview', 'cycles', 'status']);
});

test('distinguishes untracked, no samples, failed source and an incomplete page', async () => {
  const options = { agent: {}, canisterId: id, minTimestampNanos: cutoff };
  const untracked = await loadTrackerBalance({ ...options, historianActor: { get_canister_overview: async () => [] } });
  assert.equal(renderTrackerBalanceThumbnail(untracked, now).status, 'Not tracked by Jupiter Historian.');
  assert.match(renderTrackerBalanceThumbnail({ overview: { cycles_points: 0 }, cycles: { items: [] } }, now).status, /Tracked.*No retained balance samples/);
  await assert.rejects(loadTrackerBalance({ ...options, historianActor: { get_canister_overview: async () => { throw Error('source failed'); } } }), /source failed/);
  let pages = 0;
  const incomplete = await loadTrackerBalance({ ...options, historianActor: {
    get_canister_overview: async () => [overview],
    get_cycles_history: async () => { pages++; return { items: [sample], next_start_after_ts: [sample.timestamp_nanos] }; },
  } });
  assert.equal(pages, 1);
  assert.equal(incomplete.cycles.complete, false);
  assert.match(renderTrackerBalanceThumbnail(incomplete, now).status, /newest available page/);
});
