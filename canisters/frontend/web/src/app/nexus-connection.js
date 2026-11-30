import { Principal } from '@icp-sdk/core/principal';

export const canisterSelection = Object.freeze({ id: 'urn:ic:canister-selection', major: 1 });
const protocol = 'network-nexus/0.1';
const encoder = new TextEncoder();

export function canonicalCanister(text) {
  if (typeof text !== 'string' || text.length > 63) return undefined;
  try {
    const value = Principal.fromText(text);
    return value.toText() === text && value.toUint8Array().at(-1) === 1 ? text : undefined;
  } catch { return undefined; }
}

export function selectedCanister(input) {
  if (input?.kind !== 'ready' || input.profile?.id !== canisterSelection.id || input.profile.major !== canisterSelection.major
      || !input.value || Object.keys(input.value).length !== 1) return undefined;
  return canonicalCanister(input.value.canister);
}

function within(value, limit) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  let remaining = limit;
  const valid = (item, depth = 0) => {
    if (depth > 32 || --remaining < 0) return false;
    if (typeof item === 'string') return (remaining -= item.length) >= 0;
    if (typeof item === 'number') return Number.isFinite(item);
    if (item === null || typeof item === 'boolean') return true;
    if (typeof item !== 'object') return false;
    if (Array.isArray(item) ? item.length > remaining : ![Object.prototype, null].includes(Object.getPrototypeOf(item))) return false;
    for (const key in item) {
      if (!Object.hasOwn(item, key) || (remaining -= key.length) < 0 || !valid(item[key], depth + 1)) return false;
    }
    return true;
  };
  return valid(value) && encoder.encode(JSON.stringify(value)).length <= limit;
}

export function acceptNexus(parentOrigin, configure, clear, view = window, present = () => {}) {
  const { parent } = view;
  if (parent === view) return;
  let session, instance, channel;
  const receive = event => {
    const row = event.data;
    if (event.source !== parent || event.origin !== parentOrigin || !within(row, 4096) || row.protocol !== protocol
        || typeof row.session !== 'string' || !row.session || typeof row.instance !== 'string' || !row.instance) return;
    if (row.type === 'hello') {
      if (row.session !== session || row.instance !== instance) {
        channel?.close();
        channel = undefined;
        ({ session, instance } = row);
        clear();
      }
      if (!channel) parent.postMessage({ protocol, type: 'ready', session, instance }, parentOrigin);
      return;
    }
    if (row.type !== 'channel' || channel || row.session !== session || row.instance !== instance || event.ports.length !== 1) return;
    const port = channel = event.ports[0];
    let generation = 0, sequence = 0, presentationSequence = 0;
    port.onmessage = ({ data }) => {
      if (port !== channel || !within(data, 65536) || data.protocol !== protocol
          || data.session !== session || data.instance !== instance || !Number.isSafeInteger(data.generation)
          ) return;
      if (data.type === 'presentation') {
        if (generation === 0 || data.generation !== generation || data.version !== 1
            || !['full', 'thumbnail'].includes(data.mode) || !Number.isSafeInteger(data.sequence)
            || data.sequence <= presentationSequence) return;
        presentationSequence = data.sequence;
        present(data.mode);
        return;
      }
      if (data.type !== 'configure' || data.generation <= generation) return;
      presentationSequence = 0;
      generation = data.generation;
      sequence = 0;
      configure(data, values => {
        if (port !== channel || generation !== data.generation || !within(values, 16384)) return;
        port.postMessage({ protocol, type: 'outputs.replace', session, instance, generation, sequence: ++sequence, values });
      });
    };
  };
  view.addEventListener('message', receive);
}
