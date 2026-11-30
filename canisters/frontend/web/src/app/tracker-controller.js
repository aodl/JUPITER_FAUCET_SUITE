import { Principal } from '@icp-sdk/core/principal';
import {
  normalizeError,
  loadTrackerData,
  loadRawIcpCanisterTrackerData,
  loadNeuronStakeTrackerData,
  RAW_ICP_TRACKER_TRANSFER_LIMIT,
} from '../dashboard-data.js';
import { readOpt } from '../candid-opt.js';
import { principalToText } from '../data/dashboard-transforms.js';
import { escapeHtml } from '../followee-links.js';
import { renderAmountBarChart, renderEmptyChart, renderLineChart, renderStackedAmountBarChart } from '../chart-rendering.js';
import { cycleSamplesForBurnEstimate, estimateCyclesBurnedPerDay, sortedCycleSamples } from '../tracker-cycles.js';
import { parseJupiterMemo } from '../memo-policy.js';
import { classifyTransferItem, relayInstanceSourceMap } from '../data/transfer-source-classification.js';
import { normalizeTrackerRange, trackerHashForMemo, trackerHashForPrincipal, trackerStateFromHash } from './hash-routes.js';
import { formatDailyBurnInputFromCyclesPerDay, formatIcpCommitmentInputRoundedUp } from './simulator-controller.js';
import {
  DASH,
  formatCycles,
  formatDurationSeconds,
  formatIcpE8s,
  formatInteger,
  formatTimestampNanos,
  formatTimestampSeconds,
  formatTrillionCycles,
  renderCanisterDashboardLink,
  renderCanisterTrackerLink,
  renderNeuronDashboardLink,
} from './view-formatters.js';

const TRACKER_REGISTRATION_URL = '#how-it-works';
const NANOS_PER_SECOND = 1_000_000_000n;
const SECONDS_PER_MINUTE = 60n;
const SECONDS_PER_HOUR = 60n * SECONDS_PER_MINUTE;
const SECONDS_PER_DAY = 24n * SECONDS_PER_HOUR;
const TRACKER_RANGE_LABELS = {
  month: 'last month',
  year: 'last year',
  all: 'all currently loaded history',
};
const TRACKER_DEFAULT_RANGE = 'month';
const FAUCET_SOURCE_SEGMENT = {
  key: 'faucetAmountE8s',
  countKey: 'faucetTransferCount',
  className: 'tracker-chart-bar--source-faucet',
  label: 'Jupiter Faucet',
  legendKey: 'faucet',
};
const RELAY_SOURCE_SEGMENT = {
  key: 'relayAmountE8s',
  countKey: 'relayTransferCount',
  className: 'tracker-chart-bar--source-relay',
  label: 'Jupiter Relay',
  legendKey: 'relay',
};
const PROTOCOL_SOURCE_SEGMENT = {
  key: 'protocolAmountE8s',
  countKey: 'protocolTransferCount',
  className: 'tracker-chart-bar--source-protocol',
  label: 'Protocol canister',
  legendKey: 'protocol',
};
const OTHER_SOURCE_SEGMENT = {
  key: 'otherAmountE8s',
  countKey: 'otherTransferCount',
  className: 'tracker-chart-bar--source-other',
  label: 'Other',
  legendKey: 'other',
};
const SOURCE_SEGMENTS = [
  FAUCET_SOURCE_SEGMENT,
  RELAY_SOURCE_SEGMENT,
  PROTOCOL_SOURCE_SEGMENT,
  OTHER_SOURCE_SEGMENT,
];
const RAW_FAUCET_MATCHING_MEMO_SOURCE_SEGMENT = {
  key: 'faucetMatchingMemoAmountE8s',
  countKey: 'faucetMatchingMemoTransferCount',
  className: 'tracker-chart-bar--source-faucet-matching-memo',
  label: 'Jupiter Faucet · matching memo',
  legendKey: 'faucet-matching-memo',
};
const RAW_FAUCET_OTHER_MEMO_SOURCE_SEGMENT = {
  key: 'faucetOtherMemoAmountE8s',
  countKey: 'faucetOtherMemoTransferCount',
  className: 'tracker-chart-bar--source-faucet-other-memo',
  label: 'Jupiter Faucet · other memo',
  legendKey: 'faucet-other-memo',
};
const RAW_SOURCE_SEGMENTS = [
  RAW_FAUCET_MATCHING_MEMO_SOURCE_SEGMENT,
  RAW_FAUCET_OTHER_MEMO_SOURCE_SEGMENT,
  RELAY_SOURCE_SEGMENT,
  PROTOCOL_SOURCE_SEGMENT,
  OTHER_SOURCE_SEGMENT,
];
const RAW_MEMO_SEGMENT_LIMIT = 5;
const RAW_MEMO_SEGMENT_CLASSES = [
  'tracker-chart-bar--source-faucet-memo-1',
  'tracker-chart-bar--source-faucet-memo-2',
  'tracker-chart-bar--source-faucet-memo-3',
  'tracker-chart-bar--source-faucet-memo-4',
  'tracker-chart-bar--source-faucet-memo-5',
];
const OBSERVED_CMC_RELAY_SEGMENT_LIMIT = 6;
const OBSERVED_CMC_RELAY_SEGMENT_CLASSES = [
  'tracker-chart-bar--source-relay-1',
  'tracker-chart-bar--source-relay-2',
  'tracker-chart-bar--source-relay-3',
  'tracker-chart-bar--source-relay-4',
  'tracker-chart-bar--source-relay-5',
  'tracker-chart-bar--source-relay-6',
];

function optValue(value) {
  return readOpt(value);
}

function timestampNanosToDate(value) {
  if (value === null || value === undefined) return null;
  const nanos = typeof value === 'bigint' ? value : BigInt(value);
  const millis = nanos / 1_000_000n;
  const asNumber = Number(millis);
  if (!Number.isFinite(asNumber)) return null;
  return new Date(asNumber);
}

function trackingReasonNames(trackingReasons) {
  if (!Array.isArray(trackingReasons)) return [];
  return trackingReasons
    .map((reason) => reason && typeof reason === 'object' && !Array.isArray(reason) ? Object.keys(reason)[0] : '')
    .filter(Boolean);
}

function variantNameFromValue(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return '';
  return Object.keys(value)[0] || '';
}

function itemAmountE8s(item) {
  return typeof item?.amount_e8s === 'bigint' ? item.amount_e8s : BigInt(item?.amount_e8s || 0);
}

function itemTransactionId(item) {
  try {
    return typeof item?.tx_id === 'bigint' ? item.tx_id : BigInt(item?.tx_id ?? -1);
  } catch {
    return -1n;
  }
}

function relayLegendLabel(relayCanisterId) {
  return `${RELAY_SOURCE_SEGMENT.label} · ${String(relayCanisterId || '').slice(0, 5)}…`;
}

function observedCmcRelaySegmentPlan(items) {
  const newestByRelayCanisterId = new Map();
  let hasUnattributedRelay = false;
  for (const item of items || []) {
    if (item?.source_category !== 'relay') continue;
    const relayCanisterId = String(item?.source_relay_canister_id || '').trim();
    if (!relayCanisterId) {
      hasUnattributedRelay = true;
      continue;
    }
    const txId = itemTransactionId(item);
    const current = newestByRelayCanisterId.get(relayCanisterId);
    if (current === undefined || txId > current) {
      newestByRelayCanisterId.set(relayCanisterId, txId);
    }
  }

  const rankedRelayCanisterIds = Array.from(newestByRelayCanisterId.entries())
    .sort(([leftId, leftTxId], [rightId, rightTxId]) => {
      if (leftTxId !== rightTxId) return leftTxId > rightTxId ? -1 : 1;
      return leftId.localeCompare(rightId);
    })
    .map(([relayCanisterId]) => relayCanisterId);
  const explicitRelayCanisterIds = rankedRelayCanisterIds.slice(0, OBSERVED_CMC_RELAY_SEGMENT_LIMIT);
  const overflowRelayCanisterIds = rankedRelayCanisterIds.slice(OBSERVED_CMC_RELAY_SEGMENT_LIMIT);
  const relaySlotByCanisterId = new Map(
    explicitRelayCanisterIds.map((relayCanisterId, index) => [relayCanisterId, index + 1]),
  );
  const explicitSegments = explicitRelayCanisterIds.map((relayCanisterId, index) => {
    const slot = index + 1;
    return {
      key: `relayInstance${slot}AmountE8s`,
      countKey: `relayInstance${slot}TransferCount`,
      className: OBSERVED_CMC_RELAY_SEGMENT_CLASSES[index],
      label: relayLegendLabel(relayCanisterId),
      tooltipLabel: `Relay ${relayCanisterId}`,
      legendKey: `relay-instance-${slot}`,
      relayCanisterId,
      trackerMemo: `${relayCanisterId}.`,
    };
  });
  const needsGenericRelaySegment = hasUnattributedRelay || overflowRelayCanisterIds.length > 0;
  const genericRelaySegment = {
    ...RELAY_SOURCE_SEGMENT,
    label: overflowRelayCanisterIds.length > 0 ? 'Other Relay instances' : RELAY_SOURCE_SEGMENT.label,
  };
  return {
    relaySlotByCanisterId,
    explicitSegments,
    overflowRelayCanisterIds,
    genericRelaySegment,
    needsGenericRelaySegment,
  };
}

function observedCmcSourceSegments(relayPlan) {
  return [
    FAUCET_SOURCE_SEGMENT,
    ...(relayPlan?.explicitSegments || []),
    ...(relayPlan?.needsGenericRelaySegment ? [relayPlan.genericRelaySegment] : []),
    PROTOCOL_SOURCE_SEGMENT,
    OTHER_SOURCE_SEGMENT,
  ];
}

function renderCyclesHelpIcon() {
  return `
    <button
      class="pane-inline-tooltip-icon"
      type="button"
      data-tooltip-id="blackhole-controller-help"
      aria-label="Cycles observability help"
    >i</button>`;
}

function renderBurnEstimateHelpIcon() {
  return `
    <button
      class="pane-inline-tooltip-icon"
      type="button"
      data-tooltip-id="tracker-burn-estimate-help"
      aria-label="About the estimated cycles burn rate"
    >i</button>`;
}

function renderCyclesStatusCell(label = 'unavailable') {
  return `
    <span class="pane-inline-tooltip-fallback">
      <span>${escapeHtml(label)}</span>
      ${renderCyclesHelpIcon()}
    </span>`;
}

function cyclesProbeStatusInfo(data) {
  const meta = data?.overview?.meta || {};
  const probeResult = optValue(meta.last_cycles_probe_result);
  const probeTs = optValue(meta.last_cycles_probe_ts);

  if (!probeTs && !probeResult) {
    return {
      label: 'pending first sweep',
      chartMessage: 'Cycles data pending first historian sweep.',
      note: 'Cycles data is pending: historian has registered this canister, but the first cycles sweep has not recorded a balance yet.',
    };
  }

  const resultName = variantNameFromValue(probeResult);
  if (resultName === 'Error') {
    const errorText = typeof probeResult.Error === 'string' ? probeResult.Error : 'unknown error';
    const when = formatTimestampSeconds(probeTs);
    return {
      kind: 'error',
      label: 'probe failed',
      chartMessage: 'Cycles probe failed.',
      note: `Cycles data is unavailable because the last historian cycles probe failed${when !== DASH ? ` at ${when}` : ''}: ${errorText}`,
    };
  }

  if (resultName === 'NotAvailable') {
    const when = formatTimestampSeconds(probeTs);
    return {
      kind: 'notAvailable',
      label: 'not available',
      chartMessage: 'Cycles data not available.',
      note: `Cycles data is unavailable because historian could not obtain a balance${when !== DASH ? ` during the last probe at ${when}` : ''}. Historian probes local self, protocol-native direct status, recognized blackhole, NNS Root, and authenticated SNS fallback routes automatically.`,
    };
  }

  const when = formatTimestampSeconds(probeTs);
  return {
    kind: resultName === 'Ok' ? 'ok' : 'pending',
    label: 'pending update',
    chartMessage: 'Cycles data pending update.',
    note: `Cycles data has not been recorded for this tracker view yet${when !== DASH ? `; the last probe was at ${when}` : ''}.`,
  };
}

function trackerRangeCutoffMs(range, anchorMs = Date.now()) {
  if (range === 'all') return null;
  const dayMs = 24 * 60 * 60 * 1000;
  return anchorMs - (range === 'year' ? 365 : 30) * dayMs;
}

function trackerItemTimestampMs(item) {
  const timestamp = optValue(item?.timestamp_nanos);
  const date = timestampNanosToDate(timestamp);
  return date ? date.getTime() : null;
}

function trackerAllDatedItems(data) {
  return [
    ...(data?.commitments?.items || []),
    ...(data?.cycles?.items || []),
    ...(data?.cmcTransfers?.items || []),
    ...(data?.logs?.items || []),
  ];
}

function rawHistoryTimestampMs(item) {
  const timestamp = optValue(item?.timestamp_nanos);
  const date = timestampNanosToDate(timestamp);
  return date ? date.getTime() : null;
}

function latestTrackerTimestampMs(data) {
  return trackerAllDatedItems(data).reduce((latest, item) => {
    const timestampMs = trackerItemTimestampMs(item);
    return timestampMs !== null && timestampMs > latest ? timestampMs : latest;
  }, 0);
}

function trackerHasAnyDatedItems(data) {
  return trackerAllDatedItems(data).some((item) => trackerItemTimestampMs(item) !== null);
}

function filterTrackerPageAfterCutoff(page, cutoffMs) {
  const items = page?.items || [];
  if (cutoffMs === null) return { ...(page || { items: [] }), items };
  return {
    ...(page || { items: [] }),
    items: items.filter((item) => {
      const timestampMs = trackerItemTimestampMs(item);
      return timestampMs !== null && timestampMs >= cutoffMs;
    }),
  };
}

function filterTrackerDataByRange(data, range) {
  if (!data || range === 'all') return data;
  const anchorMs = latestTrackerTimestampMs(data) || Date.now();
  const cutoffMs = trackerRangeCutoffMs(range, anchorMs);
  return {
    ...data,
    commitments: filterTrackerPageAfterCutoff(data.commitments, cutoffMs),
    cycles: filterTrackerPageAfterCutoff(data.cycles, cutoffMs),
    logs: filterTrackerPageAfterCutoff(data.logs, cutoffMs),
    cmcTransfers: filterTrackerPageAfterCutoff(data.cmcTransfers, cutoffMs),
  };
}

function latestRawTrackerTimestampMs(data) {
  return [
    ...(data?.commitments?.items || []),
    ...(data?.transfers?.items || []),
  ].reduce((latest, item) => {
    const timestampMs = rawHistoryTimestampMs(item);
    return timestampMs !== null && timestampMs > latest ? timestampMs : latest;
  }, 0);
}

function filterRawTrackerPageAfterCutoff(page, cutoffMs) {
  const items = page?.items || [];
  if (cutoffMs === null) return { ...(page || { items: [] }), items };
  return {
    ...(page || { items: [] }),
    items: items.filter((item) => {
      const timestampMs = rawHistoryTimestampMs(item);
      return timestampMs !== null && timestampMs >= cutoffMs;
    }),
  };
}

function filterRawTrackerDataByRange(data, range) {
  if (!data || range === 'all') return data;
  const anchorMs = latestRawTrackerTimestampMs(data) || Date.now();
  const cutoffMs = trackerRangeCutoffMs(range, anchorMs);
  return {
    ...data,
    commitments: filterRawTrackerPageAfterCutoff(data.commitments, cutoffMs),
    transfers: filterRawTrackerPageAfterCutoff(data.transfers, cutoffMs),
  };
}

function trackerPeriod(date, range) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  return {
    key: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    label: `${date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: range === 'month' ? undefined : '2-digit', timeZone: 'UTC' })} UTC`,
    startMs: Date.UTC(year, month, day),
    endMs: Date.UTC(year, month, day + 1),
  };
}

function nextTrackerPeriod(period, range) {
  const date = new Date(period.startMs);
  return trackerPeriod(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)), range);
}

function trackerTimelineBounds(data, range) {
  const timestampMs = trackerAllDatedItems(data)
    .map(trackerItemTimestampMs)
    .filter((value) => value !== null);
  if (timestampMs.length === 0) return null;
  const maxMs = timestampMs.reduce((max, value) => value > max ? value : max, timestampMs[0]);
  const minMs = range === 'all'
    ? timestampMs.reduce((min, value) => value < min ? value : min, timestampMs[0])
    : trackerRangeCutoffMs(range, maxMs);
  if (minMs === null) return null;
  return {
    start: trackerPeriod(new Date(minMs), range),
    end: trackerPeriod(new Date(maxMs), range),
  };
}

function emptyTrackerBucket(period) {
  return {
    ...period,
    commitmentAmountE8s: 0n,
    qualifyingCommitmentAmountE8s: 0n,
    commitmentCount: 0,
    qualifyingCommitmentCount: 0,
    observedCmcAmountE8s: 0n,
    observedCmcTransferCount: 0,
    faucetAmountE8s: 0n,
    faucetTransferCount: 0,
    relayAmountE8s: 0n,
    relayTransferCount: 0,
    protocolAmountE8s: 0n,
    protocolTransferCount: 0,
    otherAmountE8s: 0n,
    otherTransferCount: 0,
    cycles: null,
    cyclesTs: null,
  };
}

function addSourceAmount(bucket, item, amount, relayPlan = null) {
  let prefix = 'other';
  if (item?.source_category === 'faucet' || item?.source_category === 'protocol') {
    prefix = item.source_category;
  } else if (item?.source_category === 'relay') {
    const relayCanisterId = String(item?.source_relay_canister_id || '').trim();
    const relaySlot = relayPlan?.relaySlotByCanisterId?.get(relayCanisterId);
    prefix = relaySlot ? `relayInstance${relaySlot}` : 'relay';
  }
  const amountKey = `${prefix}AmountE8s`;
  const countKey = `${prefix}TransferCount`;
  bucket[amountKey] = bucket[amountKey] || 0n;
  bucket[countKey] = bucket[countKey] || 0;
  bucket[amountKey] += amount;
  bucket[countKey] += 1;
}

function aggregateTrackerData(data, range, { relayPlan = null } = {}) {
  const buckets = new Map();
  const ensureBucket = (period) => {
    const existing = buckets.get(period.key);
    if (existing) return existing;
    const created = emptyTrackerBucket(period);
    buckets.set(period.key, created);
    return created;
  };

  for (const item of data?.commitments?.items || []) {
    const timestamp = optValue(item.timestamp_nanos);
    const date = timestampNanosToDate(timestamp);
    if (!date) continue;
    const bucket = ensureBucket(trackerPeriod(date, range));
    const amount = itemAmountE8s(item);
    bucket.commitmentAmountE8s += amount;
    bucket.commitmentCount += 1;
    if (item.counts_toward_faucet) {
      bucket.qualifyingCommitmentAmountE8s += amount;
      bucket.qualifyingCommitmentCount += 1;
    }
  }

  for (const item of data?.cmcTransfers?.items || []) {
    const timestamp = optValue(item.timestamp_nanos);
    const date = timestampNanosToDate(timestamp);
    if (!date) continue;
    const bucket = ensureBucket(trackerPeriod(date, range));
    bucket.observedCmcAmountE8s += itemAmountE8s(item);
    bucket.observedCmcTransferCount += 1;
    addSourceAmount(bucket, item, itemAmountE8s(item), relayPlan);
  }

  for (const item of data?.cycles?.items || []) {
    const date = timestampNanosToDate(item?.timestamp_nanos);
    if (!date || item?.cycles === undefined || item?.cycles === null) continue;
    const bucket = ensureBucket(trackerPeriod(date, range));
    const timestamp = typeof item.timestamp_nanos === 'bigint' ? item.timestamp_nanos : BigInt(item.timestamp_nanos);
    if (bucket.cyclesTs === null || timestamp >= bucket.cyclesTs) {
      bucket.cycles = typeof item.cycles === 'bigint' ? item.cycles : BigInt(item.cycles);
      bucket.cyclesTs = timestamp;
    }
  }

  const bounds = trackerTimelineBounds(data, range);
  if (bounds) {
    for (let period = bounds.start; period.startMs <= bounds.end.startMs; period = nextTrackerPeriod(period, range)) {
      ensureBucket(period);
    }
  }

  return Array.from(buckets.values()).sort((left, right) => left.startMs - right.startMs);
}

function aggregateCommitmentsOnly(items, range) {
  return aggregateTrackerData({ commitments: { items: items || [] } }, range);
}

function rawTimelineBounds(items, range) {
  const timestamps = (items || []).map(rawHistoryTimestampMs).filter((value) => value !== null);
  if (timestamps.length === 0) return null;
  const maxMs = Math.max(...timestamps);
  const minMs = range === 'all' ? Math.min(...timestamps) : trackerRangeCutoffMs(range, maxMs);
  if (minMs === null) return null;
  return { start: trackerPeriod(new Date(minMs), range), end: trackerPeriod(new Date(maxMs), range) };
}

function emptyRawBucket(period) {
  return {
    ...period,
    totalIcpE8s: 0n,
    totalTransferCount: 0,
    faucetAmountE8s: 0n,
    faucetTransferCount: 0,
    faucetMatchingMemoAmountE8s: 0n,
    faucetMatchingMemoTransferCount: 0,
    faucetOtherMemoAmountE8s: 0n,
    faucetOtherMemoTransferCount: 0,
    relayAmountE8s: 0n,
    relayTransferCount: 0,
    protocolAmountE8s: 0n,
    protocolTransferCount: 0,
    otherAmountE8s: 0n,
    otherTransferCount: 0,
  };
}

function rawTransferMemoText(item) {
  if (item?.icrc1_memo_text === null || item?.icrc1_memo_text === undefined) return '(missing memo)';
  return String(item.icrc1_memo_text);
}

function rawTransferSourceSegment(item, memoSegmentByText = null) {
  if (item?.source_category === 'faucet' && memoSegmentByText) {
    return memoSegmentByText.get(rawTransferMemoText(item)) || 'faucetOtherMemo';
  }
  if (item?.source_category === 'faucet' && item?.is_matching_memo) return 'faucetMatchingMemo';
  if (item?.source_category === 'faucet') return 'faucetOtherMemo';
  if (item?.source_category === 'relay') return 'relay';
  if (item?.source_category === 'protocol') return 'protocol';
  return 'other';
}

function addRawSourceAmount(bucket, item, amount, memoSegmentByText = null) {
  if (item?.source_category === 'faucet') {
    bucket.faucetAmountE8s += amount;
    bucket.faucetTransferCount += 1;
  }
  const prefix = rawTransferSourceSegment(item, memoSegmentByText);
  bucket[`${prefix}AmountE8s`] = bucket[`${prefix}AmountE8s`] || 0n;
  bucket[`${prefix}TransferCount`] = bucket[`${prefix}TransferCount`] || 0;
  bucket[`${prefix}AmountE8s`] += amount;
  bucket[`${prefix}TransferCount`] += 1;
}

function aggregateRawTransfers(items, range, { memoSegmentByText = null } = {}) {
  const buckets = new Map();
  const ensureBucket = (period) => {
    const existing = buckets.get(period.key);
    if (existing) return existing;
    const created = emptyRawBucket(period);
    buckets.set(period.key, created);
    return created;
  };
  for (const item of items || []) {
    const date = timestampNanosToDate(optValue(item.timestamp_nanos));
    if (!date) continue;
    const bucket = ensureBucket(trackerPeriod(date, range));
    const amount = itemAmountE8s(item);
    bucket.totalIcpE8s += amount;
    bucket.totalTransferCount += 1;
    addRawSourceAmount(bucket, item, amount, memoSegmentByText);
  }
  const bounds = rawTimelineBounds(items, range);
  if (bounds) {
    for (let period = bounds.start; period.startMs <= bounds.end.startMs; period = nextTrackerPeriod(period, range)) {
      ensureBucket(period);
    }
  }
  return Array.from(buckets.values()).sort((left, right) => left.startMs - right.startMs);
}

function rawMemoDisplayLabel(memoText, outgoingMemoText) {
  if (memoText === outgoingMemoText) return 'Jupiter Faucet · matching memo';
  if (memoText === '') return 'Jupiter Faucet · empty memo';
  if (memoText === '(missing memo)') return 'Jupiter Faucet · missing memo';
  return `Jupiter Faucet · ${memoText}`;
}

function rawMemoSegmentPlan(items, outgoingMemoText) {
  const byMemo = new Map();
  for (const item of items || []) {
    if (item?.source_category !== 'faucet') continue;
    const memoText = rawTransferMemoText(item);
    const existing = byMemo.get(memoText) || { memoText, amountE8s: 0n, transferCount: 0 };
    existing.amountE8s += itemAmountE8s(item);
    existing.transferCount += 1;
    byMemo.set(memoText, existing);
  }
  const ranked = Array.from(byMemo.values()).sort((left, right) => {
    if (left.memoText === outgoingMemoText) return -1;
    if (right.memoText === outgoingMemoText) return 1;
    if (left.amountE8s !== right.amountE8s) return left.amountE8s > right.amountE8s ? -1 : 1;
    return left.memoText.localeCompare(right.memoText);
  });
  const explicit = ranked.slice(0, RAW_MEMO_SEGMENT_LIMIT);
  const memoSegmentByText = new Map(explicit.map((entry, index) => [entry.memoText, `faucetMemo${index + 1}`]));
  const memoSegments = explicit.map((entry, index) => ({
    key: `faucetMemo${index + 1}AmountE8s`,
    countKey: `faucetMemo${index + 1}TransferCount`,
    className: RAW_MEMO_SEGMENT_CLASSES[index],
    label: rawMemoDisplayLabel(entry.memoText, outgoingMemoText),
    legendKey: `faucet-memo-${index + 1}`,
  }));
  const overflowSegments = ranked.length > RAW_MEMO_SEGMENT_LIMIT ? [RAW_FAUCET_OTHER_MEMO_SOURCE_SEGMENT] : [];
  return { memoSegmentByText, memoSegments: [...memoSegments, ...overflowSegments] };
}

function formatTrillionCyclesPerDay(value) {
  if (value === null || value === undefined) return DASH;
  return `${formatTrillionCycles(value).replace(' cycles', '')} cycles/day`;
}

function formatBurnObservationDuration(samples) {
  if (samples.length < 2) return null;
  const elapsedNanos = samples[samples.length - 1].timestampNanos - samples[0].timestampNanos;
  if (elapsedNanos <= 0n) return null;
  const elapsedSeconds = elapsedNanos / NANOS_PER_SECOND;
  if (elapsedSeconds >= SECONDS_PER_DAY) {
    return formatDurationSeconds((elapsedSeconds / SECONDS_PER_DAY) * SECONDS_PER_DAY);
  }
  if (elapsedSeconds >= SECONDS_PER_HOUR) {
    return formatDurationSeconds((elapsedSeconds / SECONDS_PER_HOUR) * SECONDS_PER_HOUR);
  }
  if (elapsedSeconds >= SECONDS_PER_MINUTE) {
    return formatDurationSeconds((elapsedSeconds / SECONDS_PER_MINUTE) * SECONDS_PER_MINUTE);
  }
  return formatDurationSeconds(elapsedSeconds);
}

function renderBurnEstimateSummary(data, estimatedCyclesBurnHtml) {
  if (estimatedCyclesBurnHtml === null) return '';
  const samples = cycleSamplesForBurnEstimate(data);
  const observationDuration = formatBurnObservationDuration(samples);
  if (observationDuration === null) return '';
  return `<div>
    <dt>
      <span class="tracker-burn-estimate-label">
        <span>Estimated observed cycles burned/day</span>
        ${renderBurnEstimateHelpIcon()}
      </span>
    </dt>
    <dd class="pane-detail-value tracker-burn-estimate-value">
      <span>${estimatedCyclesBurnHtml}</span>
      <span class="tracker-burn-observation">Observation window: ${escapeHtml(observationDuration)} · ${escapeHtml(pluralize(samples.length, 'sample'))}</span>
    </dd>
  </div>`;
}

function sumE8s(items) {
  return (items || []).reduce((sum, item) => sum + itemAmountE8s(item), 0n);
}

function trackerMetricSummary(data) {
  const commitmentItems = data?.commitments?.items || [];
  const qualifyingCommitments = commitmentItems.filter((item) => item.counts_toward_faucet);
  const transferItems = data?.cmcTransfers?.items || [];
  const cyclesSamples = sortedCycleSamples(data);
  const latestCycles = cyclesSamples.length ? cyclesSamples[cyclesSamples.length - 1]?.cycles : null;
  return {
    commitmentCount: commitmentItems.length,
    qualifyingCommitmentCount: qualifyingCommitments.length,
    totalCommittedE8s: sumE8s(commitmentItems),
    qualifyingCommittedE8s: sumE8s(qualifyingCommitments),
    observedCmcTransferCount: transferItems.length,
    observedCmcE8s: sumE8s(transferItems),
    latestCycles,
  };
}

function classifyTrackerData(data, protocolCanisterId = null) {
  if (!data) return data;
  const relaySourceMap = relayInstanceSourceMap(data.relayInstances?.items || []);
  return {
    ...data,
    cmcTransfers: {
      ...(data.cmcTransfers || { items: [] }),
      items: (data.cmcTransfers?.items || []).map((item) => classifyTransferItem(item, {
        status: data.status,
        protocolCanisterId,
        relaySourceMap,
      })),
    },
  };
}

function rawSummary(items) {
  return (items || []).reduce((summary, item) => {
    const amount = itemAmountE8s(item);
    summary.totalTransferCount += 1;
    summary.totalIcpE8s += amount;
    if (item.source_category === 'faucet') {
      summary.faucetTransferCount += 1;
      summary.faucetIcpE8s += amount;
      if (item.is_matching_memo) {
        summary.faucetMatchingMemoTransferCount += 1;
        summary.faucetMatchingMemoIcpE8s += amount;
      }
    }
    return summary;
  }, {
    totalTransferCount: 0,
    totalIcpE8s: 0n,
    faucetTransferCount: 0,
    faucetIcpE8s: 0n,
    faucetMatchingMemoTransferCount: 0,
    faucetMatchingMemoIcpE8s: 0n,
  });
}

function renderTrackerLogs(data) {
  const logs = data?.logs?.items || [];
  const logsError = data?.errors?.logs;
  const body = data?.logs?.loading
    ? '<p class="tracker-log-empty">Loading canister logs…</p>'
    : logs.length === 0
    ? `<p class="tracker-log-empty">${escapeHtml(logsError ? `Canister logs unavailable: ${logsError}` : 'No canister logs are currently available for this principal.')}</p>`
    : `<pre class="tracker-log-output">${escapeHtml(logs.map((item) => {
        const idx = item?.idx === undefined || item?.idx === null ? '?' : item.idx.toString();
        const timestamp = formatTimestampNanos(item?.timestamp_nanos);
        return `[${idx}. ${timestamp}]: ${String(item?.text || '').trim()}`;
      }).join('\n'))}</pre>`;
  return `
    <details class="tracker-log-details">
      <summary>Canister logs</summary>
      ${body}
    </details>`;
}

function renderSimulatorPrefillLink({ data, dailyBurnCycles, simulatorHashForPrefill }) {
  const summary = data.commitmentRouteSummary;
  if (summary?.loading) return 'Indexed lifetime capital is loading; manual simulator input remains available.';
  const item = summary?.items?.[0];
  const routeCanister = item?.route?.CyclesTopUp?.canister_id;
  const exactRoute = principalToText(routeCanister) === principalToText(data.canisterId);
  if (!summary || summary.complete_from_genesis !== true || summary.truncated !== false
      || optValue(summary.commitment_index_fault) !== null || summary.items?.length !== 1 || !routeCanister || !exactRoute
      || typeof item.total_qualifying_committed_e8s !== 'bigint' || item.total_qualifying_committed_e8s < 0n) {
    return 'Indexed lifetime capital unavailable or incomplete; enter capital manually in the simulator.';
  }
  if (item.total_qualifying_committed_e8s === 0n) return 'No qualifying indexed endowment; enter capital manually in the simulator.';
  const dailyBurnInput = formatDailyBurnInputFromCyclesPerDay(dailyBurnCycles);
  const commitmentInput = formatIcpCommitmentInputRoundedUp(item.total_qualifying_committed_e8s);
  if (!dailyBurnInput || !commitmentInput) return DASH;
  const observed = `Indexed through staking transaction ${optValue(summary.indexed_through_staking_tx_id)?.toString() ?? 'unavailable'}; last index scan ${formatTimestampSeconds(optValue(summary.last_index_run_ts))}. Indexed snapshot, not the live Ledger tip.`;
  return `<a href="${escapeHtml(simulatorHashForPrefill({ dailyBurn: dailyBurnInput, icpCommitment: commitmentInput }))}" class="pane-external-link" data-simulator-prefill="true" title="${escapeHtml(observed)}">Open simulator</a>`;
}

function renderCyclesProbeInfoNote(cyclesStatus, usingLogCycles) {
  if (cyclesStatus.kind !== 'error' && cyclesStatus.kind !== 'notAvailable') return '';
  const label = usingLogCycles
    ? 'Historian cycle probe unavailable; using canister log cycles.'
    : cyclesStatus.kind === 'error'
      ? 'Historian cycle probe failed.'
      : 'Historian cycle probe unavailable.';
  return `<p class="pane-status-note tracker-status-note tracker-status-note--info" title="${escapeHtml(cyclesStatus.note)}">${escapeHtml(label)}</p>`;
}

function pluralize(count, singular, plural = `${singular}s`) {
  return `${formatInteger(count)} ${count === 1 ? singular : plural}`;
}

function trackerRangeRank(range) {
  if (range === 'all') return 3;
  if (range === 'year') return 2;
  return 1;
}

export function trackerRangeCutoffNanos(range, anchorMs = Date.now()) {
  const cutoffMs = trackerRangeCutoffMs(range, anchorMs);
  return cutoffMs === null ? null : BigInt(cutoffMs) * 1_000_000n;
}

const trackerCyclesChartPoints = (data) => sortedCycleSamples(data).map((sample) => {
  const millis = Number(sample.timestampNanos / 1_000_000n);
  const date = new Date(millis);
  return {
    label: `${date.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })} UTC`,
    timestampNanos: sample.timestampNanos,
    startMs: millis,
    endMs: millis + 1,
    cycles: sample.cycles,
  };
});

const trackerCyclesPointLabel = (point) => `${formatTimestampNanos(point.timestampNanos)}: ${formatCycles(point.cycles)}`;


function renderCyclesBalanceChart(points, rangeLabel, timelineBuckets, compact = false) {
  return renderLineChart({
    buckets: points,
    valueKey: 'cycles',
    emptyMessage: `No cycles samples are available in ${rangeLabel}.`,
    ariaLabel: `Cycles balance in ${rangeLabel}`,
    valueFormatter: formatCycles,
    pointLabelBuilder: trackerCyclesPointLabel,
    xAxis: 'time',
    xDomainBuckets: timelineBuckets,
    xTickBuckets: timelineBuckets,
    compact,
  });
}

export function renderTrackerBalanceThumbnail(data, now = Date.now()) {
  if (!data.overview) return { status: 'Not tracked by Jupiter Historian.' };
  const points = trackerCyclesChartPoints(data);
  const probe = optValue(data.overview.meta?.last_cycles_probe_result);
  const probeUnavailable = probe && !probe.Ok;
  if (!points.length) return { status: [
    data.overview.cycles_points ? 'No retained balance samples in the last month.' : 'Tracked. No retained balance samples.',
    ...(probeUnavailable ? ['Last probe unavailable.'] : []),
  ].join(' ') };
  const latest = points.at(-1);
  const stale = now - latest.startMs > 14 * 86400000;
  const status = [
    `${stale ? 'Stale sample' : 'Latest sample'}: ${formatTimestampNanos(latest.timestampNanos)}`,
    ...(probeUnavailable ? ['Last probe unavailable.'] : []),
    ...(!data.cycles.complete ? ['Showing the newest available page.'] : []),
  ].join(' ');
  const monthStart = data.minTimestampNanos == null ? trackerRangeCutoffMs('month', now) : Number(data.minTimestampNanos / 1_000_000n);
  const ticks = [monthStart, monthStart + 15 * 86400000, Math.max(now, latest.startMs)].map(startMs => ({
    startMs, endMs: startMs + 1,
    label: new Date(startMs).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
  }));
  return { chart: renderCyclesBalanceChart(points, TRACKER_RANGE_LABELS.month, ticks, true), status };
}

export function createTrackerController({
  frontendConfig,
  isLocalHost,
  loadData = loadTrackerData,
  loadRawCanisterData = loadRawIcpCanisterTrackerData,
  loadNeuronData = loadNeuronStakeTrackerData,
  normalizeLoadError = normalizeError,
  simulatorHashForPrefill,
  canisterWidget = false,
  onSimulatorPrefillHash = () => {},
}) {
  const state = {
    memoText: '',
    principalText: '',
    parsedMemo: null,
    protocolCanisterText: '',
    protocolCanisterId: null,
    viewMode: '',
    data: null,
    range: TRACKER_DEFAULT_RANGE,
    loadedRange: null,
    loading: false,
    error: null,
  };
  let lastHashSubmitMemo = '';

  const trackerRangeLabel = (range = state.range) => TRACKER_RANGE_LABELS[range] || TRACKER_RANGE_LABELS.month;

  const trackerHasLoadingPages = (data = state.data) => [
    data?.commitments,
    data?.cycles,
    data?.logs,
    data?.cmcTransfers,
    data?.transfers,
    data?.candidates,
  ].some((page) => Boolean(page?.loading));

  const rawHistoryLoading = () => (state.viewMode === 'rawIcpCanister' || state.viewMode === 'neuronStake')
    && (Boolean(state.data?.transfers?.loading) || Boolean(state.data?.commitments?.loading));

  const trackerControlsDisabled = () => state.loading || rawHistoryLoading();

  const renderTrackerRangeControls = () => {
    const disabled = trackerControlsDisabled();
    const button = (range, label) => {
      const active = state.range === range;
      return `<button class="pane-page-button${active ? ' is-active' : ''}" type="button" data-tracker-range="${range}" aria-pressed="${active ? 'true' : 'false'}"${disabled ? ' disabled aria-disabled="true"' : ''}>${label}</button>`;
    };
    return `
      <div class="tracker-controls tracker-controls--charts" aria-label="Tracker chart range">
        ${button('month', 'Latest Month')}
        ${button('year', 'Latest Year')}
        ${button('all', 'All')}
      </div>`;
  };

  const renderTrackerLoadingChart = (message) => `
    <div class="tracker-chart-loading" role="status" aria-live="polite">
      <span>${escapeHtml(message)}</span>
      <div class="tracker-chart-loading-bars" aria-hidden="true">
        <i></i><i></i><i></i><i></i><i></i><i></i>
      </div>
    </div>`;

  const renderTrackerLoadingCard = ({ title, subtitle, message }) => `
    <div class="tracker-chart-card">
      <div class="tracker-chart-header">
        <h3>${escapeHtml(title)}</h3>
        <span>${escapeHtml(subtitle)}</span>
      </div>
      ${renderTrackerLoadingChart(message)}
    </div>`;

  const renderInitialTrackerLoadingState = (parsed) => {
    const result = document.getElementById('tracker-result');
    if (!result) return;
    const isRaw = parsed.kind === 'rawIcpCanister' || parsed.kind === 'neuronStake';
    const transferTitle = parsed.kind === 'neuronStake' ? 'Raw ICP neuron memo' : 'Raw ICP canister memo';
    result.innerHTML = `
      ${renderTrackerRangeControls()}
      <div class="tracker-chart-wrapper tracker-chart-wrapper--loading" aria-busy="true">
        ${renderTrackerLoadingCard({
          title: 'ICP endowments',
          subtitle: isRaw
            ? 'Retained qualifying Jupiter Faucet endowments recorded by Historian for this destination target.'
            : 'Memo-registered endowment history from historian.',
          message: 'Loading ICP endowment history…',
        })}
        ${isRaw
          ? renderTrackerLoadingCard({
              title: transferTitle,
              subtitle: `Observed incoming ICP transfers into the ${parsed.kind === 'neuronStake' ? 'staking' : 'canister'} account, color-coded by source.`,
              message: 'Loading incoming ICP transfer history…',
            })
          : `${renderTrackerLoadingCard({
              title: 'Observed CMC top-ups',
              subtitle: 'Distinct ICP-ledger transfers to the canister\'s CMC deposit account in the selected range, color-coded by source. Relay canister IDs open the corresponding raw ICP tracker; direct non-Jupiter top-ups may appear.',
              message: 'Loading observed CMC top-up history…',
            })}
            ${renderTrackerLoadingCard({
              title: 'Cycles balance',
              subtitle: 'Historian cycles balance samples in the selected range.',
              message: 'Loading cycles balance history…',
            })}`}
      </div>
      <p class="pane-status-note tracker-status-note tracker-status-note--loading">Tracker charts are loading. Available data will appear as each source completes.</p>`;
  };

  const trackerBucketDescription = () => 'daily buckets';

  const renderTrackerCadenceNote = (data) => {
    const status = data?.status;
    if (!status) {
      if (trackerHasLoadingPages(data)) {
        return '<p class="pane-status-note tracker-status-note tracker-status-note--loading">Loading historian update cadence…</p>';
      }
      return '<p class="pane-status-note tracker-status-note">Cycles balances are sampled by historian cycles sweeps; cadence is unavailable because historian public status could not be loaded.</p>';
    }

    const indexCadence = formatDurationSeconds(status.index_interval_seconds);
    const lastIndex = formatTimestampSeconds(optValue(status.last_index_run_ts));
    const cyclesCadence = formatDurationSeconds(status.cycles_interval_seconds);
    const lastSweep = formatTimestampSeconds(optValue(status.last_completed_cycles_sweep_ts));
    const lastCanisterProbe = formatTimestampSeconds(optValue(data?.overview?.meta?.last_cycles_probe_ts));
    const indexText = indexCadence === DASH
      ? 'Endowment history is updated by historian ledger/index scans.'
      : `Endowment history is updated by historian ledger/index scans about every ${indexCadence}${lastIndex !== DASH ? `; last scan ${lastIndex}` : ''}.`;
    const cyclesText = cyclesCadence === DASH
      ? `Cycles balances are sampled by historian cycles sweeps${lastCanisterProbe !== DASH ? `; this canister was last probed ${lastCanisterProbe}` : ''}.`
      : `Cycles balances are sampled by historian cycles sweeps about every ${cyclesCadence}${lastSweep !== DASH ? `; last completed sweep ${lastSweep}` : ''}${lastCanisterProbe !== DASH ? `; this canister was last probed ${lastCanisterProbe}` : ''}.`;
    if (!data?.isCommitmentBeneficiary) {
      return `<p class="pane-status-note tracker-status-note">${escapeHtml(cyclesText)}</p>`;
    }
    return `<p class="pane-status-note tracker-status-note">${escapeHtml(`${indexText} Observed CMC top-ups are queried from the ICP index when this pane loads. ${cyclesText}`)}</p>`;
  };

  const renderTrackerEmptyChart = (message) => renderEmptyChart(message);
  const renderTrackerSummaryValue = (loading, value) => loading
    ? '<span class="tracker-summary-loading">Loading…</span>'
    : escapeHtml(value);

  const trackerRangeEmptyMessage = ({ rangeMessage, emptyMessage }) => {
    if (state.range !== 'all') {
      return `${rangeMessage} Select All to view older loaded history.`;
    }
    return emptyMessage;
  };

  const renderTrackerAmountBarChart = ({ buckets, amountKey, countKey, emptyMessage, ariaLabel, barClass = '', labelBuilder }) => renderAmountBarChart({
    buckets,
    amountKey,
    countKey,
    emptyMessage,
    ariaLabel,
    barClass,
    labelBuilder,
    valueFormatter: formatIcpE8s,
    xAxis: 'time',
    minBarWidth: 2,
    maxBarWidth: 28,
    allowMinBarOverflow: true,
  });

  const renderTrackerCommitmentsChart = (buckets, fullData = null) => {
    if (fullData?.commitments?.loading && (fullData?.commitments?.items || []).length === 0) {
      return renderTrackerLoadingChart('Loading ICP endowment history…');
    }
    return renderTrackerAmountBarChart({
      buckets,
      amountKey: 'commitmentAmountE8s',
      countKey: 'commitmentCount',
      barClass: 'tracker-chart-bar--commitment',
      emptyMessage: trackerRangeEmptyMessage({
        rangeMessage: 'No dated endowments are available within the selected time range.',
        emptyMessage: 'No dated endowments are available for this beneficiary yet.',
      }),
      ariaLabel: `ICP endowments in ${trackerRangeLabel()}`,
      labelBuilder: (bucket) => `${bucket.label}: ${formatIcpE8s(bucket.commitmentAmountE8s)} across ${pluralize(bucket.commitmentCount, 'endowment')}; ${formatIcpE8s(bucket.qualifyingCommitmentAmountE8s)} qualifying across ${pluralize(bucket.qualifyingCommitmentCount, 'qualifying endowment')}`,
    });
  };

  const renderRawCommitmentsChart = (buckets, visibleData, fullData) => {
    const commitmentError = fullData?.errors?.commitments;
    if (commitmentError) {
      return renderTrackerEmptyChart(`Endowment history unavailable: ${commitmentError}`);
    }
    const rawCommitmentEmptyMessage = () => {
      if (visibleData?.commitments?.loading) return 'Loading ICP endowment history...';
      if (state.range === 'all') return 'No dated retained qualifying endowments are available for this target.';
      const rangeLabel = trackerRangeLabel();
      if ((fullData?.commitments?.items || []).length > 0) {
        return `No retained qualifying endowments are loaded for ${rangeLabel}. Select All to view older loaded history.`;
      }
      return `No retained qualifying endowments are loaded for ${rangeLabel}. The loader may not have loaded older retained rows; select All to request the full retained target history.`;
    };
    return renderTrackerAmountBarChart({
      buckets,
      amountKey: 'commitmentAmountE8s',
      countKey: 'commitmentCount',
      barClass: 'tracker-chart-bar--commitment',
      emptyMessage: rawCommitmentEmptyMessage(),
      ariaLabel: `ICP endowments in ${trackerRangeLabel()}`,
      labelBuilder: (bucket) => `${bucket.label}: ${formatIcpE8s(bucket.commitmentAmountE8s)} across ${pluralize(bucket.commitmentCount, 'endowment')}`,
    });
  };

  const legendSegments = (segments, includeProtocol) => segments
    .filter((segment) => includeProtocol || segment.legendKey !== 'protocol')
    .map((segment) => {
      const legendKey = segment.legendKey || segment.key;
      if (segment.trackerMemo) {
        const relayCanisterId = String(segment.relayCanisterId || segment.label || '').trim();
        const href = trackerHashForMemo({ memo: segment.trackerMemo, range: state.range });
        return `
          <a
            class="tracker-source-legend-item tracker-source-legend-item--link tracker-source-legend-item--relay ${escapeHtml(segment.className)} pane-external-link mono"
            data-source-segment="${escapeHtml(legendKey)}"
            data-tracker-memo="${escapeHtml(segment.trackerMemo)}"
            href="${escapeHtml(href)}"
            aria-label="${escapeHtml(`Track raw ICP received by Relay canister ${relayCanisterId}`)}"
            title="${escapeHtml(`Jupiter Relay ${relayCanisterId}`)}"
          >
            <i></i>${escapeHtml(segment.label)}
          </a>`;
      }
      return `
        <span class="tracker-source-legend-item ${escapeHtml(segment.className)}" data-source-segment="${escapeHtml(legendKey)}" tabindex="0">
          <i></i>${escapeHtml(segment.label)}
        </span>`;
    })
    .join('');

  const renderSourceLegend = ({ includeProtocol = false, segments = SOURCE_SEGMENTS } = {}) => `
    <div class="tracker-source-legend" aria-label="Transfer source legend">
      ${legendSegments(segments, includeProtocol)}
    </div>`;

  const activeSourceSegments = (segments, buckets) => {
    const rows = Array.isArray(buckets) ? buckets : [];
    return segments.filter((segment) => rows.some((bucket) => {
      const value = bucket?.[segment.key];
      return (typeof value === 'bigint' ? value : BigInt(value || 0)) > 0n;
    }));
  };

  const renderActiveSourceLegend = ({ includeProtocol = false, segments = SOURCE_SEGMENTS, buckets = [] } = {}) => {
    const activeSegments = activeSourceSegments(segments, buckets);
    if (activeSegments.length === 0) return '';
    return renderSourceLegend({ includeProtocol, segments: activeSegments });
  };

  const renderRelayOverflowDisclosure = (relayPlan, visibleItems) => {
    const visibleRelayCanisterIds = new Set(
      (visibleItems || [])
        .filter((item) => item?.source_category === 'relay')
        .map((item) => String(item?.source_relay_canister_id || '').trim())
        .filter(Boolean),
    );
    const visibleOverflowRelayCanisterIds = (relayPlan?.overflowRelayCanisterIds || [])
      .filter((relayCanisterId) => visibleRelayCanisterIds.has(relayCanisterId));
    if (visibleOverflowRelayCanisterIds.length === 0) return '';
    const groupedSegments = visibleOverflowRelayCanisterIds.map((relayCanisterId) => ({
      ...relayPlan.genericRelaySegment,
      label: relayLegendLabel(relayCanisterId),
      relayCanisterId,
      trackerMemo: `${relayCanisterId}.`,
    }));
    return `
      <details class="tracker-relay-overflow-details">
        <summary>Additional Relay canisters grouped in “Other Relay instances” (${escapeHtml(formatInteger(visibleOverflowRelayCanisterIds.length))})</summary>
        <p>These Relay canister IDs share one grouped graph color.</p>
        <div class="tracker-source-legend tracker-relay-overflow-list">
          ${legendSegments(groupedSegments, true)}
        </div>
      </details>`;
  };

  const renderTrackerObservedCmcChart = (buckets, segments, fullData = null) => {
    if (fullData?.cmcTransfers?.loading && (fullData?.cmcTransfers?.items || []).length === 0) {
      return renderTrackerLoadingChart('Loading observed CMC top-up history…');
    }
    return renderStackedAmountBarChart({
      buckets,
      segments: activeSourceSegments(segments, buckets),
      emptyMessage: trackerRangeEmptyMessage({
        rangeMessage: `No dated ICP transfers to the canister’s CMC top-up account are available in ${trackerRangeLabel()}.`,
        emptyMessage: 'No dated ICP transfers to the canister’s CMC top-up account are available yet.',
      }),
      ariaLabel: `Observed CMC top-up transfers in ${trackerRangeLabel()}`,
      labelBuilder: (bucket, segment, amount, count) => `${bucket.label}: ${segment.tooltipLabel || segment.label} ${formatIcpE8s(amount)} across ${pluralize(count, 'observed CMC transfer')}`,
      valueFormatter: formatIcpE8s,
      xAxis: 'time',
      minBarWidth: 2,
      maxBarWidth: 28,
      allowMinBarOverflow: true,
    });
  };

  const renderTrackerCyclesChart = (data, timelineBuckets, fullData = data) => {
    const points = trackerCyclesChartPoints(data);
    if (points.length === 0) {
      if (fullData?.cycles?.loading) {
        return renderTrackerLoadingChart('Loading cycles balance history…');
      }
      if ((fullData?.cycles?.items || []).length > 0) {
        return renderTrackerEmptyChart(`No cycles samples are available in ${trackerRangeLabel()}.`);
      }
      const status = cyclesProbeStatusInfo(fullData);
      return `<div class="tracker-chart-empty">${escapeHtml(status.chartMessage)} ${renderCyclesHelpIcon()}</div>`;
    }

    return renderCyclesBalanceChart(points, trackerRangeLabel(), timelineBuckets);
  };

  const renderTrackerCharts = (data, fullData = data) => {
    const wrapper = document.getElementById('tracker-chart-wrapper');
    if (!wrapper) return;
    const relayPlan = observedCmcRelaySegmentPlan(fullData?.cmcTransfers?.items || []);
    const sourceSegments = observedCmcSourceSegments(relayPlan);
    const buckets = aggregateTrackerData(data, state.range, { relayPlan });
    const hasObservedCmcTopUps = Boolean(fullData?.cmcTransfers?.loading)
      || (fullData?.cmcTransfers?.items || []).length > 0;
    if (buckets.length === 0 && !trackerHasLoadingPages(fullData)) {
      const hasOlderLoadedData = state.range !== 'all' && trackerHasAnyDatedItems(fullData);
      const message = state.range === 'all'
        ? 'No dated tracker data is available for this canister yet.'
        : `No dated tracker data is available in ${trackerRangeLabel()}.${hasOlderLoadedData ? ' Select All to view older loaded history.' : ''}`;
      wrapper.innerHTML = renderTrackerEmptyChart(message);
      return;
    }

    wrapper.innerHTML = `
      <div class="tracker-chart-card">
        <div class="tracker-chart-header">
          <h3>ICP endowments</h3>
          <span>Memo-registered endowment history from historian.</span>
        </div>
        ${renderTrackerCommitmentsChart(buckets, fullData)}
      </div>
      ${hasObservedCmcTopUps ? `<div class="tracker-chart-card">
        <div class="tracker-chart-header">
          <h3>Observed CMC top-ups</h3>
          <span>Distinct ICP-ledger transfers to the canister's CMC deposit account in the selected range, color-coded by source. Relay canister IDs open the corresponding raw ICP tracker; direct non-Jupiter top-ups may appear.</span>
        </div>
        ${renderActiveSourceLegend({ includeProtocol: Boolean(state.protocolCanisterText), segments: sourceSegments, buckets })}
        ${renderRelayOverflowDisclosure(relayPlan, data?.cmcTransfers?.items || [])}
        ${renderTrackerObservedCmcChart(buckets, sourceSegments, fullData)}
      </div>` : ''}
      <div class="tracker-chart-card">
        <div class="tracker-chart-header">
          <h3>Cycles balance</h3>
        </div>
        ${renderTrackerCyclesChart(data, buckets, fullData)}
      </div>`;
  };

  const renderCyclesOnlyCharts = (data, fullData = data) => {
    const wrapper = document.getElementById('tracker-chart-wrapper');
    if (!wrapper) return;
    const buckets = aggregateTrackerData(data, state.range);
    if (buckets.length === 0 && !fullData?.cycles?.loading) {
      const hasOlderLoadedData = state.range !== 'all' && trackerHasAnyDatedItems(fullData);
      const message = state.range === 'all'
        ? 'No dated cycles data is available for this tracked canister yet.'
        : `No dated cycles data is available in ${trackerRangeLabel()}.${hasOlderLoadedData ? ' Select All to view older loaded history.' : ''}`;
      wrapper.innerHTML = renderTrackerEmptyChart(message);
      return;
    }

    wrapper.innerHTML = `
      <div class="tracker-chart-card">
        <div class="tracker-chart-header">
          <h3>Cycles balance</h3>
        </div>
        ${renderTrackerCyclesChart(data, buckets, fullData)}
      </div>`;
  };

  const renderRecognitionMessage = (data, principalText) => {
    const result = document.getElementById('tracker-result');
    if (!result) return;
    if (canisterWidget) {
      const message = document.createElement('div');
      message.className = 'tracker-empty-state';
      message.textContent = 'This canister is not tracked by Jupiter Historian. No cycle balance is available.';
      result.replaceChildren(message);
      return;
    }
    const detail = data?.isRecognized
      ? 'Historian recognizes this principal, but not as a memo-registered endowment beneficiary.'
      : 'This principal is not a recognized endowment beneficiary.';
    result.innerHTML = `
      <div class="tracker-empty-state">
        <p>${escapeHtml(detail)}</p>
        <p>Register the canister for perpetual top-ups from the <a class="pane-external-link" href="${TRACKER_REGISTRATION_URL}" data-panel="how-it-works">How it works guide</a>.</p>
        <p>${renderCanisterTrackerLink(principalText)}</p>
        <p>${renderCanisterDashboardLink(principalText)}</p>
      </div>`;
  };

  const renderWidgetObservation = (data) => {
    if (!canisterWidget) return '';
    const latest = data.cycles?.items?.at(-1);
    const probe = formatTimestampSeconds(optValue(data.overview?.meta?.last_cycles_probe_ts));
    const result = optValue(data.overview?.meta?.last_cycles_probe_result);
    const outcome = result?.Ok ? variantNameFromValue(result.Ok) : variantNameFromValue(result);
    const sample = latest ? `${formatTimestampNanos(latest.timestamp_nanos)} (${variantNameFromValue(latest.source) || 'Historian probe'})` : 'Unavailable in loaded history';
    return `<dl class="pane-detail-grid widget-observations">
      <div><dt>Latest retained balance sample</dt><dd>${escapeHtml(sample)}</dd></div>
      <div><dt>Last probe</dt><dd>${escapeHtml(probe)}${outcome ? ` (${escapeHtml(outcome)})` : ''}</dd></div>
    </dl>`;
  };

  const renderCyclesOnlyData = (data, principalText) => {
    const result = document.getElementById('tracker-result');
    if (!result) return;
    const visibleData = filterTrackerDataByRange(data, state.range);
    const summary = trackerMetricSummary(visibleData);
    const cycleSamples = sortedCycleSamples(data);
    const rangeLabel = trackerRangeLabel();
    const cyclesLoading = Boolean(data?.cycles?.loading);
    const trackingReasons = trackingReasonNames(data.overview?.tracking_reasons).join(', ') || DASH;
    const firstSeen = formatTimestampSeconds(optValue(data.overview?.meta?.first_seen_ts));
    const cyclesStatus = cyclesProbeStatusInfo(data);
    const usingLogCycles = cycleSamples[0]?.source === 'log';
    const latestCyclesHtml = cyclesLoading
      ? '<span class="tracker-summary-loading">Loading…</span>'
      : summary.latestCycles !== null && summary.latestCycles !== undefined
      ? escapeHtml(formatCycles(summary.latestCycles))
      : renderCyclesStatusCell(cyclesStatus.label);
    const estimatedObservedCyclesBurnedPerDay = estimateCyclesBurnedPerDay(data);
    const estimatedCyclesBurnHtml = estimatedObservedCyclesBurnedPerDay === null
      ? null
      : escapeHtml(formatTrillionCyclesPerDay(estimatedObservedCyclesBurnedPerDay));
    const cyclesError = data.errors?.cycles ? `<p class="pane-status-note tracker-status-note">Cycles history unavailable: ${escapeHtml(data.errors.cycles)}</p>` : '';
    const hasCyclesOutsideRange = (data?.cycles?.items || []).length > 0 && (visibleData?.cycles?.items || []).length === 0;
    const cyclesStatusNote = summary.latestCycles === null || summary.latestCycles === undefined
      ? `<p class="pane-status-note tracker-status-note">${escapeHtml(hasCyclesOutsideRange ? `No cycles samples are available in ${rangeLabel}.` : cyclesStatus.note)}</p>`
      : '';
    const cyclesProbeIssueNote = summary.latestCycles !== null && summary.latestCycles !== undefined
      ? renderCyclesProbeInfoNote(cyclesStatus, usingLogCycles)
      : '';

    result.innerHTML = `
      ${renderTrackerRangeControls()}
      <div class="tracker-chart-wrapper" id="tracker-chart-wrapper"></div>
      ${trackerHasLoadingPages(data) ? '<p class="pane-status-note tracker-status-note tracker-status-note--loading">Tracker charts are still loading. Available data is shown as each source completes.</p>' : ''}
      ${cyclesProbeIssueNote}
      ${renderTrackerLogs(data)}
      ${renderWidgetObservation(data)}
      <dl class="pane-detail-grid tracker-summary-grid">
        <div><dt>Canister</dt><dd class="pane-detail-value">${renderCanisterTrackerLink(principalText)}</dd></div>
        <div><dt>Dashboard</dt><dd class="pane-detail-value">${renderCanisterDashboardLink(principalText)}</dd></div>
        <div><dt>Tracking reasons</dt><dd class="pane-detail-value">${escapeHtml(trackingReasons)}</dd></div>
        <div><dt>First seen</dt><dd class="pane-detail-value">${escapeHtml(firstSeen)}</dd></div>
        <div><dt>Latest cycles shown</dt><dd class="pane-detail-value">${latestCyclesHtml}</dd></div>
        ${renderBurnEstimateSummary(data, estimatedCyclesBurnHtml)}
      </dl>
      <p class="pane-status-note tracker-status-note">Showing ${escapeHtml(rangeLabel)} using ${escapeHtml(trackerBucketDescription())}. This canister is tracked by historian for cycles observability, not memo-registered endowment history.</p>
      ${cyclesStatusNote}
      ${cyclesError}
      ${renderTrackerCadenceNote(data)}`;
    renderCyclesOnlyCharts(visibleData, data);
  };

  const renderData = (data, principalText) => {
    const result = document.getElementById('tracker-result');
    if (!result) return;
    const classifiedData = classifyTrackerData(data, state.protocolCanisterId);
    if (!classifiedData?.isCommitmentBeneficiary) {
      if (classifiedData?.isRecognized) {
        renderCyclesOnlyData(classifiedData, principalText);
      } else {
        renderRecognitionMessage(classifiedData, principalText);
      }
      return;
    }

    const visibleData = filterTrackerDataByRange(classifiedData, state.range);
    const summary = trackerMetricSummary(visibleData);
    const commitmentLoading = Boolean(classifiedData?.commitments?.loading);
    const cyclesLoading = Boolean(classifiedData?.cycles?.loading);
    const cmcLoading = Boolean(classifiedData?.cmcTransfers?.loading);
    const trackerHistoryLoading = trackerHasLoadingPages(classifiedData);
    const cycleSamples = sortedCycleSamples(classifiedData);
    const rangeLabel = trackerRangeLabel();
    const trackingReasons = trackingReasonNames(classifiedData.overview?.tracking_reasons).join(', ') || DASH;
    const firstSeen = formatTimestampSeconds(optValue(classifiedData.overview?.meta?.first_seen_ts));
    const lastCommitment = formatTimestampSeconds(optValue(classifiedData.overview?.meta?.last_commitment_ts));
    const cyclesStatus = cyclesProbeStatusInfo(classifiedData);
    const usingLogCycles = cycleSamples[0]?.source === 'log';
    const latestCyclesHtml = cyclesLoading
      ? renderTrackerSummaryValue(true, '')
      : summary.latestCycles !== null && summary.latestCycles !== undefined
      ? escapeHtml(formatCycles(summary.latestCycles))
      : renderCyclesStatusCell(cyclesStatus.label);
    const estimatedObservedCyclesBurnedPerDay = estimateCyclesBurnedPerDay(classifiedData);
    const estimatedCyclesBurnHtml = estimatedObservedCyclesBurnedPerDay === null
      ? null
      : escapeHtml(formatTrillionCyclesPerDay(estimatedObservedCyclesBurnedPerDay));
    const simulatorPrefillHtml = renderSimulatorPrefillLink({
      dailyBurnCycles: estimatedObservedCyclesBurnedPerDay,
      data: classifiedData,
      simulatorHashForPrefill,
    });
    const commitmentError = classifiedData.errors?.commitments ? `<p class="pane-status-note tracker-status-note">Endowment history unavailable: ${escapeHtml(classifiedData.errors.commitments)}</p>` : '';
    const cyclesError = classifiedData.errors?.cycles ? `<p class="pane-status-note tracker-status-note">Cycles history unavailable: ${escapeHtml(classifiedData.errors.cycles)}</p>` : '';
    const hasCyclesOutsideRange = (classifiedData?.cycles?.items || []).length > 0 && (visibleData?.cycles?.items || []).length === 0;
    const cyclesStatusNote = summary.latestCycles === null || summary.latestCycles === undefined
      ? `<p class="pane-status-note tracker-status-note">${escapeHtml(hasCyclesOutsideRange ? `No cycles samples are available in ${rangeLabel}.` : cyclesStatus.note)}</p>`
      : '';
    const cyclesProbeIssueNote = summary.latestCycles !== null && summary.latestCycles !== undefined
      ? renderCyclesProbeInfoNote(cyclesStatus, usingLogCycles)
      : '';
    const cmcError = classifiedData.errors?.cmcTransfers ? `<p class="pane-status-note tracker-status-note">Observed CMC top-up history unavailable: ${escapeHtml(classifiedData.errors.cmcTransfers)}</p>` : '';
    const protocolHtml = state.protocolCanisterText
      ? `<div><dt>Protocol canister</dt><dd class="pane-detail-value">${renderCanisterDashboardLink(state.protocolCanisterText)}</dd></div>`
      : '';
    result.innerHTML = `
      ${renderTrackerRangeControls()}
      <div class="tracker-chart-wrapper" id="tracker-chart-wrapper"></div>
      ${trackerHistoryLoading ? '<p class="pane-status-note tracker-status-note tracker-status-note--loading">Tracker charts are still loading. Available data is shown as each source completes.</p>' : ''}
      ${cyclesProbeIssueNote}
      ${renderTrackerLogs(data)}
      ${renderWidgetObservation(data)}
      <dl class="pane-detail-grid tracker-summary-grid">
        <div><dt>Canister</dt><dd class="pane-detail-value">${renderCanisterTrackerLink(principalText)}</dd></div>
        <div><dt>Dashboard</dt><dd class="pane-detail-value">${renderCanisterDashboardLink(principalText)}</dd></div>
        ${protocolHtml}
        <div><dt>Tracking reasons</dt><dd class="pane-detail-value">${escapeHtml(trackingReasons)}</dd></div>
        <div><dt>First seen</dt><dd class="pane-detail-value">${escapeHtml(firstSeen)}</dd></div>
        <div><dt>Last endowment</dt><dd class="pane-detail-value">${escapeHtml(lastCommitment)}</dd></div>
        <div><dt>Patron endowments shown</dt><dd class="pane-detail-value">${renderTrackerSummaryValue(commitmentLoading, formatInteger(summary.commitmentCount))}</dd></div>
        <div><dt>Total ICP endowed shown</dt><dd class="pane-detail-value">${renderTrackerSummaryValue(commitmentLoading, formatIcpE8s(summary.totalCommittedE8s))}</dd></div>
        <div><dt>Qualifying endowments shown</dt><dd class="pane-detail-value">${renderTrackerSummaryValue(commitmentLoading, `${formatInteger(summary.qualifyingCommitmentCount)} · ${formatIcpE8s(summary.qualifyingCommittedE8s)}`)}</dd></div>
        <div><dt>Observed CMC transfers shown</dt><dd class="pane-detail-value">${renderTrackerSummaryValue(cmcLoading, formatInteger(summary.observedCmcTransferCount))}</dd></div>
        <div><dt>Observed ICP to CMC shown</dt><dd class="pane-detail-value">${renderTrackerSummaryValue(cmcLoading, formatIcpE8s(summary.observedCmcE8s))}</dd></div>
        <div><dt>Latest cycles shown</dt><dd class="pane-detail-value">${latestCyclesHtml}</dd></div>
        ${renderBurnEstimateSummary(classifiedData, estimatedCyclesBurnHtml)}
        ${estimatedCyclesBurnHtml === null ? '' : `<div><dt>Simulator prefill</dt><dd class="pane-detail-value">${simulatorPrefillHtml}</dd></div>`}
      </dl>
      <p class="pane-status-note tracker-status-note">Showing ${escapeHtml(rangeLabel)} using ${escapeHtml(trackerBucketDescription())}. Patron endowments are memo-registered ICP endowments associated with this beneficiary. Observed CMC top-ups are ICP transfers into the canister’s CMC top-up account and may include direct non-Jupiter top-ups.</p>
      ${renderTrackerCadenceNote(classifiedData)}
      ${commitmentError}
      ${cyclesStatusNote}
      ${cyclesError}
      ${cmcError}`;
    renderTrackerCharts(visibleData, classifiedData);
  };

  const setLoading = (loading) => {
    state.loading = loading;
    const submit = document.getElementById('tracker-submit');
    const input = document.getElementById('tracker-principal-input');
    if (submit) submit.disabled = loading;
    if (input) input.disabled = loading;
    document.querySelectorAll('[data-tracker-range]').forEach((button) => {
      const disabled = loading || rawHistoryLoading();
      button.disabled = disabled;
      button.setAttribute('aria-disabled', disabled ? 'true' : 'false');
    });
  };

  const setStatus = (message = '', kind = '') => {
    const status = document.getElementById('tracker-status');
    if (!status) return;
    status.textContent = message;
    status.hidden = !message;
    status.className = kind ? `pane-status-note tracker-status-note tracker-status-note--${kind}` : 'pane-status-note tracker-status-note';
  };

  const classifyRawTransfers = (data) => ({
    ...data,
    transfers: {
      ...(data?.transfers || { items: [] }),
      items: (data?.transfers?.items || []).map((item) => classifyTransferItem(item, {
        status: data?.status,
        protocolCanisterId: state.protocolCanisterId,
        relaySourceMap: relayInstanceSourceMap(data?.relayInstances?.items || []),
      })),
    },
  });

  const renderRawIcpChart = ({ buckets, emptyMessage, ariaLabel, segments = RAW_SOURCE_SEGMENTS }) => {
    if (buckets.length === 0) return renderEmptyChart(emptyMessage);
    const activeSegments = activeSourceSegments(segments, buckets);
    return renderStackedAmountBarChart({
      buckets,
      segments: activeSegments,
      emptyMessage,
      ariaLabel,
      labelBuilder: (bucket, segment, amount, count) => `${bucket.label}: ${segment.label} ${formatIcpE8s(amount)} across ${pluralize(count, 'transfer')}`,
      valueFormatter: formatIcpE8s,
      xAxis: 'time',
      minBarWidth: 2,
      maxBarWidth: 28,
      allowMinBarOverflow: true,
    });
  };

  const renderCandidateLinks = (data, parsed) => {
    const prefix = parsed.outgoingMemoText || '';
    if (prefix.length < 4) {
      return '<p class="pane-status-note tracker-status-note">Prefix matching is skipped for short outgoing memos; use at least four compact-principal characters for candidate search.</p>';
    }
    if (data?.candidates?.loading) {
      return '<p class="pane-status-note tracker-status-note">Matching tracked canisters are still loading.</p>';
    }
    const items = data?.candidates?.items || [];
    if (items.length === 0) {
      return '<p class="pane-status-note tracker-status-note">If the right-hand side of the memo identifies another canister then it is not yet known to Jupiter Faucet through a direct cycle top-up endowment memo. You can track that canister directly by endowing 1 ICP with that canister&#39;s full ID in the memo (see <a class="pane-external-link" href="#how-it-works">How it Works</a>).</p>';
    }
    const links = items.map((item) => {
      const canisterText = item.canister_id.toText();
      const href = trackerHashForMemo({ memo: canisterText, protocolCanister: parsed.canisterText });
      return `<li><a class="pane-external-link mono" href="${escapeHtml(href)}" data-tracker-memo="${escapeHtml(canisterText)}" data-protocol-canister="${escapeHtml(parsed.canisterText)}">${escapeHtml(canisterText)}</a> <span>${escapeHtml(formatIcpE8s(item.total_qualifying_committed_e8s))} qualifying</span></li>`;
    }).join('');
    return `
      <div class="tracker-candidate-section">
        <h3>Tracked canisters matching the memo&#39;s &#39;.&#39; suffix</h3>
        <ul>${links}</ul>
        ${data?.candidates?.truncated ? '<p class="pane-status-note tracker-status-note">More possible matches exist than are shown.</p>' : ''}
      </div>`;
  };

  const renderRawIcpData = (data, parsed) => {
    const result = document.getElementById('tracker-result');
    if (!result) return;
    const classified = classifyRawTransfers(data);
    const visibleData = filterRawTrackerDataByRange(classified, state.range);
    const visibleCommitments = visibleData?.commitments?.items || [];
    const visibleItems = visibleData?.transfers?.items || [];
    const summary = rawSummary(visibleItems);
    const commitmentError = classified.errors?.commitments;
    const commitmentLoading = Boolean(classified.commitments?.loading);
    const commitmentCount = commitmentError ? null : visibleCommitments.length;
    const committedE8s = commitmentError ? null : sumE8s(visibleCommitments);
    const isNeuron = parsed.kind === 'neuronStake';
    const title = isNeuron ? 'Raw ICP neuron memo' : 'Raw ICP canister memo';
    const target = isNeuron ? parsed.neuronId.toString() : parsed.canisterText;
    const targetHtml = isNeuron ? renderNeuronDashboardLink(target) : escapeHtml(target);
    const destinationLabel = isNeuron
      ? 'Neuron staking account'
      : parsed.destinationSubaccountNumberText
        ? `Subaccount ${parsed.destinationSubaccountNumberText}`
        : 'Default subaccount';
    const hasOutgoingMemo = parsed.outgoingMemoText !== null && parsed.outgoingMemoText !== undefined;
    const rawMemoSegments = hasOutgoingMemo ? rawMemoSegmentPlan(visibleItems, parsed.outgoingMemoText || '') : null;
    const sourceSegments = hasOutgoingMemo
      ? [
        ...rawMemoSegments.memoSegments,
        RELAY_SOURCE_SEGMENT,
        PROTOCOL_SOURCE_SEGMENT,
        OTHER_SOURCE_SEGMENT,
      ]
      : SOURCE_SEGMENTS;
    const buckets = aggregateRawTransfers(visibleItems, state.range, {
      memoSegmentByText: rawMemoSegments?.memoSegmentByText || null,
    });
    const commitmentBuckets = aggregateCommitmentsOnly(visibleCommitments, state.range);
    const transferLoadingNote = classified.transfers?.loading
      ? `<p class="pane-status-note tracker-status-note tracker-status-note--loading tracker-chart-note">Chart still loading incoming ICP history… ${escapeHtml(formatInteger((classified.transfers.items || []).length))} transfers loaded${classified.transfers.pages_loaded ? ` across ${escapeHtml(formatInteger(classified.transfers.pages_loaded))} index pages` : ''}. The bars update as records arrive.</p>`
      : '';
    const commitmentScopeNote = !hasOutgoingMemo
      ? ''
      : '<p class="pane-status-note tracker-status-note">Retained qualifying endowment history covers the selected destination account across outgoing memos. The chart shows retained qualifying endowments in the selected range. The transfer chart separately identifies matching and other payout memos.</p>';
    const matchingNote = !hasOutgoingMemo
      ? ''
      : `<p class="pane-status-note tracker-status-note">Visible Jupiter Faucet transfers matching the outgoing memo: ${escapeHtml(formatInteger(summary.faucetMatchingMemoTransferCount))} · ${escapeHtml(formatIcpE8s(summary.faucetMatchingMemoIcpE8s))}. If no transfers match, the top-up may not have been indexed yet, may be outside the loaded range, or may not have been paid through Jupiter Faucet yet.</p>`;
    const transferLimitNote = classified.transfers?.truncated
      ? `<p class="pane-status-note tracker-status-note tracker-status-note--info tracker-chart-note">Chart display is limited to the newest ${escapeHtml(formatInteger(classified.transfers.limit || (classified.transfers.items || []).length))} incoming ICP transfers loaded for this tracker view. Older transfers are omitted from the chart and summary.</p>`
      : '';
    result.innerHTML = `
      ${renderTrackerRangeControls()}
      <div class="tracker-chart-wrapper" id="tracker-chart-wrapper">
        <div class="tracker-chart-card">
          <div class="tracker-chart-header">
            <h3>ICP endowments</h3>
            <span>Retained qualifying Jupiter Faucet endowments recorded by Historian for this destination account.</span>
          </div>
          ${renderRawCommitmentsChart(commitmentBuckets, visibleData, classified)}
        </div>
        <div class="tracker-chart-card">
          <div class="tracker-chart-header">
            <h3>${escapeHtml(title)}</h3>
            <span>Observed incoming ICP transfers into the selected ${isNeuron ? 'staking' : 'canister'} account, color-coded by source.</span>
          </div>
          ${transferLoadingNote}
          ${transferLimitNote}
          ${renderActiveSourceLegend({ includeProtocol: Boolean(state.protocolCanisterText), segments: sourceSegments, buckets })}
          ${renderRawIcpChart({
            buckets,
            emptyMessage: classified.transfers?.loading
              ? 'Loading incoming ICP transfer history…'
              : `No dated incoming ICP transfers are available in ${trackerRangeLabel()}.`,
            ariaLabel: `${title} incoming transfers in ${trackerRangeLabel()}`,
            segments: sourceSegments,
          })}
        </div>
      </div>
      <dl class="pane-detail-grid tracker-summary-grid">
        <div><dt>Memo type</dt><dd class="pane-detail-value">${escapeHtml(title)}</dd></div>
        <div><dt>Tracked target</dt><dd class="pane-detail-value mono">${targetHtml}</dd></div>
        <div><dt>Destination account</dt><dd class="pane-detail-value">${escapeHtml(destinationLabel)}</dd></div>
        <div><dt>Endowments shown</dt><dd class="pane-detail-value">${commitmentError ? '-' : renderTrackerSummaryValue(commitmentLoading, formatInteger(commitmentCount))}</dd></div>
        <div><dt>ICP endowed shown</dt><dd class="pane-detail-value">${commitmentError ? '-' : renderTrackerSummaryValue(commitmentLoading, formatIcpE8s(committedE8s))}</dd></div>
        <div><dt>Incoming transfers shown</dt><dd class="pane-detail-value">${escapeHtml(formatInteger(summary.totalTransferCount))}</dd></div>
        <div><dt>Incoming ICP shown</dt><dd class="pane-detail-value">${escapeHtml(formatIcpE8s(summary.totalIcpE8s))}</dd></div>
        <div><dt>Jupiter Faucet inflow shown</dt><dd class="pane-detail-value">${escapeHtml(`${formatInteger(summary.faucetTransferCount)} · ${formatIcpE8s(summary.faucetIcpE8s)}`)}</dd></div>
        ${!hasOutgoingMemo ? '' : `<div><dt>Outgoing memo</dt><dd class="pane-detail-value mono">${escapeHtml(parsed.outgoingMemoText)}</dd></div>`}
      </dl>
      ${commitmentScopeNote}
      ${matchingNote}
      ${!isNeuron ? renderCandidateLinks(classified, parsed) : ''}
      ${classified.errors?.transfers ? `<p class="pane-status-note tracker-status-note">Raw ICP transfer history unavailable: ${escapeHtml(classified.errors.transfers)}</p>` : ''}
      ${classified.errors?.candidates ? `<p class="pane-status-note tracker-status-note">Possible matching canisters unavailable: ${escapeHtml(classified.errors.candidates)}</p>` : ''}`;
  };

  const renderPrompt = () => {
    const result = document.getElementById('tracker-result');
    if (!result || result.innerHTML.trim()) return;
    result.innerHTML = `
      <div class="tracker-empty-state">
        <p>${canisterWidget ? 'Select a canister to see its retained Jupiter history.' : 'Paste a memo to inspect Jupiter Faucet tracking history. Plain canister memos open cycle top-up tracking; dotted canister memos show raw ICP endowment history and incoming transfers for the selected destination account; numeric memos show public neuron endowment history and staking-account inflows.'}</p>
      </div>`;
  };

  const replaceLocationHash = (memoText, protocolCanister = state.protocolCanisterText, range = state.range) => {
    const hash = trackerHashForMemo({ memo: memoText, protocolCanister, range });
    if (window.location.hash !== hash) {
      history.replaceState(null, '', hash);
    }
  };

  const pushLocationHash = (memoText, protocolCanister = state.protocolCanisterText, range = state.range) => {
    const hash = trackerHashForMemo({ memo: memoText, protocolCanister, range });
    if (window.location.hash !== hash) {
      history.pushState(null, '', hash);
    }
  };

  const replaceRangeLocationHash = () => {
    const route = trackerStateFromHash();
    const memoText = state.memoText || route.memo || '';
    const protocolCanister = state.protocolCanisterText || route.protocolCanister || '';
    replaceLocationHash(memoText, protocolCanister, state.range);
  };

  const setRange = (range, { syncHash = false } = {}) => {
    state.range = normalizeTrackerRange(range);
    document.querySelectorAll('[data-tracker-range]').forEach((button) => {
      const active = button.getAttribute('data-tracker-range') === state.range;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (syncHash && window.location.hash.startsWith('#metric-tracker')) {
      replaceRangeLocationHash();
    }
    if (
      state.data
      && state.parsedMemo
      && !state.loading
      && state.loadedRange !== null
      && trackerRangeRank(state.range) > trackerRangeRank(state.loadedRange)
    ) {
      void submitMemo();
      return;
    }
    if (state.viewMode === 'cyclesTopUp' && (canisterWidget ? state.data : state.data?.isCommitmentBeneficiary)) {
      renderData(state.data, state.principalText);
    } else if ((state.viewMode === 'rawIcpCanister' || state.viewMode === 'neuronStake') && state.data && state.parsedMemo) {
      renderRawIcpData(state.data, state.parsedMemo);
    }
  };

  const parseProtocolCanister = (text) => {
    const trimmed = String(text || '').trim();
    if (!trimmed) return null;
    try {
      return Principal.fromText(trimmed);
    } catch {
      return null;
    }
  };

  const trackerSubmissionKey = (
    memoText,
    protocolCanister = state.protocolCanisterText,
    range = state.range,
  ) => `${memoText}|${protocolCanister}|${range}`;

  const submitMemo = async () => {
    const input = document.getElementById('tracker-principal-input');
    const result = document.getElementById('tracker-result');
    const raw = input?.value || '';
    state.memoText = raw;
    state.error = null;

    const parsed = parseJupiterMemo(raw);
    state.parsedMemo = parsed;
    if (parsed.kind === 'invalid' || (canisterWidget && parsed.kind !== 'cyclesTopUp')) {
      state.progressRequestId = null;
      state.data = null;
      state.loadedRange = null;
      state.viewMode = '';
      state.principalText = '';
      state.protocolCanisterId = null;
      lastHashSubmitMemo = '';
      setLoading(false);
      result?.replaceChildren();
      renderPrompt();
      setStatus(parsed.reason || 'Enter a canister principal for cycles tracking.', 'error');
      input?.focus?.();
      return;
    }

    lastHashSubmitMemo = trackerSubmissionKey(raw);
    state.data = null;
    state.loadedRange = null;
    state.viewMode = parsed.kind;
    state.principalText = parsed.canisterText || '';
    state.protocolCanisterId = parseProtocolCanister(state.protocolCanisterText);
    if (!canisterWidget) replaceLocationHash(raw);
    setLoading(true);
    setStatus('Loading tracker data…', 'loading');
    const historyLimit = RAW_ICP_TRACKER_TRANSFER_LIMIT;
    const minTimestampNanos = trackerRangeCutoffNanos(state.range);
    renderInitialTrackerLoadingState(parsed);

    const progressRequestId = `${Date.now()}-${Math.random()}`;
    state.progressRequestId = progressRequestId;
    try {
      const common = {
        historianCanisterId: frontendConfig?.historianCanisterId,
        host: window.location.origin,
        local: isLocalHost(),
      };
      const onProgress = (partialData) => {
        if (state.progressRequestId !== progressRequestId || state.viewMode !== parsed.kind) return;
        state.data = partialData;
        if (parsed.kind === 'cyclesTopUp') renderData(partialData, parsed.canisterText);
        else renderRawIcpData(partialData, parsed);
      };
      const data = parsed.kind === 'cyclesTopUp'
        ? await loadData({ ...common, canisterId: parsed.canisterId, historyLimit, minTimestampNanos, onProgress })
        : parsed.kind === 'rawIcpCanister'
          ? await loadRawCanisterData({ ...common, canisterId: parsed.canisterId, destinationSubaccount: parsed.destinationSubaccount, outgoingMemoText: parsed.outgoingMemoText, historyLimit, minTimestampNanos, onProgress })
          : await loadNeuronData({ ...common, neuronId: parsed.neuronId, outgoingMemoText: parsed.outgoingMemoText, historyLimit, minTimestampNanos, onProgress });
      if (state.progressRequestId !== progressRequestId) return;
      state.data = data;
      state.loadedRange = state.range;
      setLoading(false);
      setStatus('', '');
      if (parsed.kind === 'cyclesTopUp') renderData(data, parsed.canisterText);
      else renderRawIcpData(data, parsed);
    } catch (error) {
      if (state.progressRequestId !== progressRequestId) return;
      state.data = null;
      state.error = normalizeLoadError(error);
      setLoading(false);
      setStatus(`Tracker unavailable: ${state.error}`, 'error');
      if (result) {
        result.innerHTML = '<div class="tracker-empty-state"><p>Tracker data could not be loaded right now.</p></div>';
      }
    } finally {
      if (state.progressRequestId === progressRequestId) {
        setLoading(false);
      }
    }
  };

  const submitPrincipal = submitMemo;

  const hydrateFromLocationHash = ({ submit = false } = {}) => {
    const route = trackerStateFromHash();
    setRange(route.range);
    const memoText = route.memo;
    if (!memoText) return false;
    state.memoText = memoText;
    state.protocolCanisterText = route.protocolCanister || '';
    const input = document.getElementById('tracker-principal-input');
    if (input) input.value = memoText;
    const submissionKey = trackerSubmissionKey(memoText);
    if (submit && lastHashSubmitMemo !== submissionKey) {
      lastHashSubmitMemo = submissionKey;
      window.setTimeout(() => {
        const refreshedInput = document.getElementById('tracker-principal-input');
        if (refreshedInput) refreshedInput.value = memoText;
        void submitMemo();
      }, 0);
    }
    return true;
  };

  const openPanelForLinkedPrincipal = (principalText = '', { memoRoute = false } = {}) => {
    const trackerSection = document.querySelector('.nav-panel-section[data-panel="metric-tracker"]');
    const trackerAlreadyOpen = document.body.classList.contains('nav-panel-open')
      && trackerSection?.classList.contains('nav-panel-section--active');
    if (trackerAlreadyOpen) {
      if (principalText) pushLocationHash(principalText);
      return;
    }
    const trigger = document.querySelector('a[data-panel="metric-tracker"]');
    if (trigger) {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      if (principalText) replaceLocationHash(principalText);
      return;
    }
    window.location.hash = principalText
      ? memoRoute ? trackerHashForMemo({ memo: principalText }) : trackerHashForPrincipal(principalText)
      : '#metric-tracker';
  };

  const trackLinkedMemo = ({ memo, protocolCanister = '' } = {}) => {
    const text = String(memo || '');
    if (!text.trim()) return;
    state.memoText = text;
    state.protocolCanisterText = String(protocolCanister || '').trim();
    const input = document.getElementById('tracker-principal-input');
    if (input) input.value = text;
    openPanelForLinkedPrincipal(text, { memoRoute: true });
    window.setTimeout(() => {
      const refreshedInput = document.getElementById('tracker-principal-input');
      if (refreshedInput) refreshedInput.value = text;
      replaceLocationHash(text, state.protocolCanisterText);
      void submitMemo();
    }, 0);
  };

  const trackLinkedPrincipal = (principalText) => trackLinkedMemo({ memo: principalText });

  const bindLinks = () => {
    if (document.documentElement.dataset.trackerLinksBound === 'true') return;
    document.documentElement.dataset.trackerLinksBound = 'true';
    document.addEventListener('click', (event) => {
      const trigger = event.target instanceof Element ? event.target.closest('[data-tracker-principal]') : null;
      const memoTrigger = event.target instanceof Element ? event.target.closest('[data-tracker-memo]') : null;
      if (!trigger && !memoTrigger) return;
      if (memoTrigger) {
        const memo = memoTrigger.getAttribute('data-tracker-memo') || '';
        const protocolCanister = memoTrigger.getAttribute('data-protocol-canister') || '';
        if (!memo) return;
        event.preventDefault();
        event.stopPropagation();
        trackLinkedMemo({ memo, protocolCanister });
        return;
      }
      const principalText = trigger.getAttribute('data-tracker-principal') || '';
      if (!principalText) return;
      event.preventDefault();
      event.stopPropagation();
      trackLinkedPrincipal(principalText);
    }, true);
  };

  const bindPane = () => {
    const form = document.getElementById('tracker-form');
    if (form && form.dataset.bound !== 'true') {
      form.dataset.bound = 'true';
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void submitPrincipal();
      });
    }
    const result = document.getElementById('tracker-result');
    if (result && result.dataset.rangeBound !== 'true') {
      result.dataset.rangeBound = 'true';
      result.addEventListener('click', (event) => {
        const simulatorLink = event.target instanceof Element ? event.target.closest('[data-simulator-prefill]') : null;
        if (!canisterWidget && simulatorLink && result.contains(simulatorLink)) {
          event.preventDefault();
          const href = simulatorLink.getAttribute('href') || '#simulator';
          if (window.location.hash !== href) {
            history.pushState(null, '', href);
          }
          onSimulatorPrefillHash(href);
          return;
        }
        const button = event.target instanceof Element ? event.target.closest('[data-tracker-range]') : null;
        if (!button || !result.contains(button)) return;
        event.preventDefault();
        if (button.disabled || button.getAttribute('aria-disabled') === 'true' || rawHistoryLoading()) return;
        setRange(button.getAttribute('data-tracker-range') || 'month', { syncHash: !canisterWidget });
      });
    }
    setRange(state.range);
    renderPrompt();
  };

  const clear = () => {
    state.progressRequestId = null;
    state.memoText = '';
    state.principalText = '';
    state.parsedMemo = null;
    state.viewMode = '';
    state.data = null;
    state.loadedRange = null;
    state.error = null;
    setLoading(false);
    setStatus();
    document.getElementById('tracker-result')?.replaceChildren();
    renderPrompt();
  };

  return {
    state,
    clear,
    bindLinks,
    bindPane,
    hydrateFromLocationHash,
    renderPrompt,
    setRange,
    submitPrincipal,
    trackLinkedMemo,
    trackLinkedPrincipal,
  };
}
