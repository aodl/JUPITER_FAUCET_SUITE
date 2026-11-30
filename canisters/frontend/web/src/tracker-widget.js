import { createTrackerController } from './app/tracker-controller.js';
import { normalizeTrackerRange, simulatorHashForPrefill, trackerHashForMemo } from './app/hash-routes.js';
import { acceptNexus, canisterSelection, canonicalCanister, selectedCanister } from './app/nexus-connection.js';

const config = __JUPITER_FRONTEND_CONFIG__;
const parentOrigin = 'https://5i3qr-tyaaa-aaaar-qcjaq-cai.icp.net';
const local = config.network === 'local' && ['localhost', '127.0.0.1'].includes(location.hostname.replace(/^[-a-z0-9]+\.localhost$/, 'localhost'));
const fullSite = 'https://www.jupiter-faucet.com/';
const embedded = parent !== window;
const get = id => document.getElementById(id);

if (document.body.dataset.widget === 'selector') {
  const select = get('watchlist');
  let publish = () => {};
  const send = () => {
    const canister = canonicalCanister(select.value);
    publish(canister ? { canister: { kind: 'ready', profile: canisterSelection, value: { canister }, revision: canister } } : {});
  };
  select.addEventListener('change', send);
  acceptNexus(parentOrigin, ({ configuration }, replace) => {
    publish = replace;
    const previous = select.value;
    const rows = configuration?.version === 1 ? configuration.value?.watchlist : undefined;
    select.replaceChildren(new Option('Choose a canister', ''));
    const seen = new Set();
    if (Array.isArray(rows) && rows.length <= 32) for (const row of rows) {
      const canister = canonicalCanister(row?.canister);
      if (!canister || seen.has(canister) || typeof row.label !== 'string' || row.label.length > 100) continue;
      seen.add(canister);
      select.add(new Option(row.label || canister, canister));
    }
    const initial = canonicalCanister(configuration?.value?.initial);
    select.value = seen.has(previous) ? previous : seen.has(initial) ? initial : '';
    send();
  }, () => { publish = () => {}; select.value = ''; });
} else {
  const tracker = createTrackerController({ frontendConfig: config, isLocalHost: () => local, simulatorHashForPrefill, canisterWidget: true });
  const input = get('tracker-principal-input');
  let selected;
  tracker.bindPane();
  const fullTracker = get('open-full-tracker');
  const updateLink = () => {
    fullTracker.href = fullSite + trackerHashForMemo({ memo: selected || '', range: tracker.state.range });
  };
  const load = canister => {
    selected = canister;
    tracker.clear();
    input.value = canister || '';
    get('refresh-tracker').disabled = !canister;
    updateLink();
    if (canister) void tracker.submitPrincipal();
  };
  // Manual and refresh submissions go through the same controller as typed selections.
  get('tracker-form').addEventListener('submit', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const canister = canonicalCanister(input.value);
    if (canister) load(canister);
    else {
      load(undefined);
      const status = get('tracker-status');
      status.hidden = false;
      status.textContent = 'Enter a canonical canister principal.';
      input.focus();
    }
  }, true);
  get('refresh-tracker').addEventListener('click', () => { if (selected) load(selected); });
  fullTracker.addEventListener('click', updateLink);
  get('tracker-result').addEventListener('click', event => {
    const link = event.target instanceof Element ? event.target.closest('a[href^="#"], a[href^="/#"]') : null;
    if (!link) return;
    link.href = new URL(link.getAttribute('href'), fullSite).href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }, true);
  if (embedded) {
    acceptNexus(parentOrigin, ({ configuration, values }) => {
      const linked = values?.canister;
      const canister = linked?.kind === 'unbound' && configuration?.version === 1
        ? canonicalCanister(configuration.value?.initial) : selectedCanister(linked);
      if (canister !== selected) load(canister);
    }, () => load(undefined));
  } else {
    const initial = new URLSearchParams(location.search);
    tracker.setRange(normalizeTrackerRange(initial.get('range')));
    load(canonicalCanister(initial.get('canister')));
  }
}
