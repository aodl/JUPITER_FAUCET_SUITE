import { Principal } from '@icp-sdk/core/principal';
import { createTrackerController, renderTrackerBalanceThumbnail, trackerRangeCutoffNanos } from './app/tracker-controller.js';
import { setPaneValueTrustedHtml } from './dom-helpers.js';
import { loadTrackerBalance, loadTrackerData } from './data/tracker-history.js';
import { normalizeTrackerRange, simulatorHashForPrefill, trackerHashForMemo } from './app/hash-routes.js';
import { acceptNexus, canonicalCanister, selectedCanister } from './app/nexus-connection.js';

const config = __JUPITER_FRONTEND_CONFIG__;
const parentOrigin = 'https://5i3qr-tyaaa-aaaar-qcjaq-cai.icp.net';
const local = config.network === 'local' && ['localhost', '127.0.0.1'].includes(location.hostname.replace(/^[-a-z0-9]+\.localhost$/, 'localhost'));
const fullSite = 'https://www.jupiter-faucet.com/';
const embedded = parent !== window;
const get = id => document.getElementById(id);
const input = get('tracker-principal-input');
const fullTracker = get('open-full-tracker');
let selected, balanceRequest, subject = 0;
let mode = 'full';
let fullStarted = false;

const tracker = createTrackerController({
  frontendConfig: config,
  isLocalHost: () => local,
  simulatorHashForPrefill,
  canisterWidget: true,
  async loadData(options) {
    const current = subject;
    const month = tracker.state.range === 'month';
    const balance = month && balanceRequest ? await balanceRequest.catch(() => null) : null;
    if (current !== subject) throw new Error('Selection changed');
    return loadTrackerData(balance ? { ...options, balance, minTimestampNanos: balance.minTimestampNanos } : options);
  },
});
tracker.bindPane();

function updateLink() {
  fullTracker.href = fullSite + trackerHashForMemo({ memo: selected || '', range: tracker.state.range });
}

function showBalance() {
  if (balanceRequest || !selected) return;
  const status = get('thumbnail-status');
  status.textContent = 'Loading balance history.';
  const request = loadTrackerBalance({
    historianCanisterId: config.historianCanisterId, host: location.origin, local,
    canisterId: Principal.fromText(selected), minTimestampNanos: trackerRangeCutoffNanos('month'),
  });
  balanceRequest = request;
  void request.then(data => {
    if (balanceRequest !== request) return;
    const result = renderTrackerBalanceThumbnail(data);
    setPaneValueTrustedHtml('thumbnail-chart', { value: result.chart });
    status.textContent = result.status;
  }).catch(() => {
    if (balanceRequest !== request) return;
    status.textContent = 'Balance history unavailable. Expand to retry.';
  });
}

function present(nextMode) {
  mode = nextMode;
  const thumbnail = mode === 'thumbnail';
  document.body.classList.toggle('thumbnail-mode', thumbnail);
  get('tracker-full').hidden = thumbnail;
  get('tracker-thumbnail').hidden = !thumbnail;
  if (thumbnail) showBalance();
  else if (selected && !fullStarted) {
    fullStarted = true;
    void tracker.submitPrincipal();
  }
}

function reset(canister) {
  subject++;
  selected = canister;
  balanceRequest = undefined;
  fullStarted = false;
  tracker.clear();
  input.value = canister || '';
  get('refresh-tracker').disabled = !canister;
  get('thumbnail-chart').replaceChildren();
  get('thumbnail-status').textContent = canister ? '' : 'No canister selected.';
  updateLink();
}

get('tracker-form').addEventListener('submit', event => {
  event.preventDefault();
  event.stopImmediatePropagation();
  const canister = canonicalCanister(input.value);
  reset(canister);
  present(mode);
  if (!canister) {
    const status = get('tracker-status');
    status.hidden = false;
    status.textContent = 'Enter a canonical canister principal.';
    input.focus();
  }
}, true);
get('refresh-tracker').addEventListener('click', () => {
  if (selected) {
    reset(selected);
    present(mode);
  }
});
fullTracker.addEventListener('click', updateLink);
get('tracker-result').addEventListener('click', event => {
  const link = event.target instanceof Element ? event.target.closest('a[href^="#"], a[href^="/#"]') : null;
  if (!link) return;
  link.href = new URL(link.getAttribute('href'), fullSite).href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
}, true);
if (embedded) {
  // The host configures embedded subjects. Standalone trackers retain manual entry.
  input.readOnly = true;
  get('tracker-submit').hidden = true;
  acceptNexus(parentOrigin, ({ configuration, values, presentation }) => {
    const linked = values?.canister;
    const canister = linked?.kind === 'unbound' && configuration?.version === 1
      ? canonicalCanister(configuration.value?.initial) : selectedCanister(linked);
    if (canister !== selected) reset(canister);
    present(presentation?.version === 1 && presentation.mode === 'thumbnail' ? 'thumbnail' : 'full');
  }, () => reset(undefined), window, present);
} else {
  const initial = new URLSearchParams(location.search);
  tracker.setRange(normalizeTrackerRange(initial.get('range')));
  reset(canonicalCanister(initial.get('canister')));
  present('full');
}
