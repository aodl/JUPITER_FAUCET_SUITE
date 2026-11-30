import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptNexus, canonicalCanister, canisterSelection, selectedCanister } from '../src/app/nexus-connection.js';

const id = 'ss2fx-dyaaa-aaaar-qacoq-cai';
const origin = 'https://5i3qr-tyaaa-aaaar-qcjaq-cai.icp.net';
const ready = { kind: 'ready', profile: canisterSelection, value: { canister: id } };

test('canister selection accepts only the exact profile and canonical canister principals', () => {
  assert.equal(selectedCanister(ready), id);
  for (const value of [id.toUpperCase(), id.replaceAll('-', ''), 'aaaaa-aa', '2vxsx-fae', id + '.', ['bad']]) {
    assert.equal(canonicalCanister(value), undefined);
  }
  assert.equal(selectedCanister({ ...ready, profile: { ...canisterSelection, major: 2 } }), undefined);
  assert.equal(selectedCanister({ ...ready, value: { canister: id, other: true } }), undefined);
  assert.equal(selectedCanister({ kind: 'waiting' }), undefined);
});

test('Nexus connection requires exact parent, session, and advancing generation', () => {
  const replies = [], seen = [], sent = [];
  let listener, cleared = 0, sends;
  const parent = { postMessage: (...args) => replies.push(args) };
  const view = { parent, addEventListener: (_, receive) => { listener = receive; } };
  const port = { postMessage: value => sent.push(value), close: () => {} };
  acceptNexus(origin, (data, send) => { seen.push(data.generation); sends = send; }, () => { cleared++; }, view);
  const base = { protocol: 'network-nexus/0.1', instance: 'tracker', session: 'accepted' };
  const msg = (type, ports = [], more = {}) => listener({ origin, source: parent, ports, data: { ...base, type }, ...more });
  msg('hello', [], { origin: 'https://nested.invalid' });
  msg('hello', [], { source: {} });
  assert.equal(replies.length, 0);
  msg('hello'); msg('channel', [port]);
  const configure = data => port.onmessage({ data: { ...base, type: 'configure', ...data } });
  configure({ session: 'other', generation: 1 });
  configure({ generation: 1 });
  const stale = sends;
  configure({ generation: 2 });
  configure({ generation: 1 });
  configure({ generation: 3, values: { canister: 'x'.repeat(70000) } });
  configure({ generation: 4, values: { canister: new Array(1_000_000_000) } });
  stale({ canister: ready });
  sends({ canister: ready });
  sends({});
  assert.deepEqual(seen, [1, 2]);
  assert.equal(cleared, 1);
  assert.deepEqual(sent.map(row => [row.generation, row.sequence, Object.keys(row.values)]), [[2, 1, ['canister']], [2, 2, []]]);
});

test('presentation is separately sequenced and cannot change the accepted configuration generation', () => {
  let receive;
  const presented = [];
  const parent = { postMessage() {} };
  const view = { parent, addEventListener: (_, listener) => { receive = listener; } };
  const port = { close() {} };
  const base = { protocol: 'network-nexus/0.1', instance: 'tracker', session: 'active' };
  const event = type => ({ origin, source: parent, ports: [port], data: { ...base, type } });
  acceptNexus(origin, () => {}, () => {}, view, mode => presented.push(mode));
  receive(event('hello'));
  receive(event('channel'));
  const send = (type, data) => port.onmessage({ data: { ...base, type, ...data } });
  const thumb = { generation: 1, version: 1, sequence: 1, mode: 'thumbnail' };
  send('presentation', thumb);
  send('configure', { generation: 1 });
  send('presentation', { ...thumb, session: 'other' });
  send('presentation', { ...thumb, version: 2 });
  send('presentation', thumb);
  send('presentation', { ...thumb, mode: 'full' });
  send('presentation', { ...thumb, sequence: 2, generation: 2 });
  send('presentation', { ...thumb, sequence: 2, mode: 'full' });
  send('configure', { generation: 2 });
  send('presentation', { ...thumb, sequence: 3 });
  send('presentation', { ...thumb, generation: 2 });
  assert.deepEqual(presented, ['thumbnail', 'full', 'thumbnail']);
});
