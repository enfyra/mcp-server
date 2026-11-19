import assert from 'node:assert/strict';
import test from 'node:test';
import { registerAuthOriginTools } from '../dist/lib/auth-origin-tools.js';

const base = 'https://enfyra.example/api';
const origin = 'https://dashboard.example';
const endpoint = '/enfyra_auth_origin';

function fixture(responses, { ack = () => {} } = {}) {
  const calls = [];
  let invoke;
  registerAuthOriginTools({ tool(name, _description, _schema, handler) {
    assert.equal(name, 'ensure_auth_origin');
    invoke = handler;
  } }, base, {
    assertGlobalRulesAck: ack,
    async fetchApi(target, path, options) {
      assert.equal(target, base);
      calls.push({ path, method: options?.method ?? 'GET', body: options?.body && JSON.parse(options.body) });
      assert.ok(responses.length, `Unexpected request: ${path}`);
      const response = responses.shift();
      if (response instanceof Error) throw response;
      return response;
    },
  });
  return { calls, invoke };
}

function assertLookup({ path, method }) {
  assert.equal(method, 'GET');
  const url = new URL(path, base);
  assert.equal(url.pathname, endpoint);
  assert.deepEqual(JSON.parse(url.searchParams.get('filter')), { value: { _eq: origin } });
  assert.equal(url.searchParams.get('limit'), '2');
}

const row = { id: 7, value: origin, isEnabled: true };

test('creates the canonical origin on the Auth Origins route and verifies persisted state', async () => {
  const { calls, invoke } = fixture([{ data: [] }, {}, { data: [row] }]);
  const { structuredContent } = await invoke({ origin: ' HTTPS://Dashboard.Example:443/ ' });
  assert.equal(structuredContent.action, 'auth_origin_ensured');
  assert.equal(structuredContent.operation, 'created');
  assert.deepEqual(structuredContent.origin, row);
  assert.equal(structuredContent.verified, true);
  assertLookup(calls[0]);
  assert.deepEqual(calls[1], { path: endpoint, method: 'POST', body: { value: origin, isEnabled: true } });
  assertLookup(calls[2]);
});

test('does not rewrite an already enabled origin, including columnar Mongo readback', async () => {
  const id = '65f299b3412ce73ae9d82a00';
  const { calls, invoke } = fixture([{ data: { format: 'columnar-v1', columns: ['_id', 'value', 'isEnabled'], rows: [[id, origin, true]], rowCount: 1 } }]);
  const { structuredContent } = await invoke({ origin });
  assert.equal(structuredContent.operation, 'unchanged');
  assert.deepEqual(structuredContent.origin, { ...row, id });
  assert.equal(calls.length, 1);
});

test('requires explicit re-enable for an existing disabled entry and changes only its enabled flag', async () => {
  const disabled = { ...row, isEnabled: false };
  const blocked = fixture([{ data: [disabled] }]);
  await assert.rejects(blocked.invoke({ origin }), /disabled.*reenable/i);
  assert.equal(blocked.calls.length, 1);

  const id = '65f299b3412ce73ae9d82a00';
  const { calls, invoke } = fixture([{ data: [{ _id: id, value: origin, isEnabled: false }] }, {}, { data: [{ _id: id, value: origin, isEnabled: true }] }]);
  const { structuredContent } = await invoke({ origin, reenable: true });
  assert.equal(structuredContent.operation, 'reenabled');
  assert.deepEqual(calls[1], { path: `${endpoint}/${id}`, method: 'PATCH', body: { isEnabled: true } });
  assertLookup(calls[2]);
});

test('rejects malformed or broadened origins and missing acknowledgement before any API request', async () => {
  for (const value of ['https://*.example', 'https://user:pass@dashboard.example', 'https://@dashboard.example', 'https://dashboard.example/path', 'https://dashboard.example/.', 'https://dashboard.example?', 'https://dashboard.example#', 'https://dash\tboard.example', 'https:\\dashboard.example', 'javascript:alert(1)', '//dashboard.example']) {
    const { calls, invoke } = fixture([]);
    await assert.rejects(invoke({ origin: value }), /exact HTTP or HTTPS origin/i);
    assert.deepEqual(calls, []);
  }
  const { calls, invoke } = fixture([], { ack: () => { throw new Error('missing acknowledgement'); } });
  await assert.rejects(invoke({ origin }), /missing acknowledgement/);
  assert.deepEqual(calls, []);
});

test('fails closed on malformed, duplicate, or non-exact lookup records instead of creating', async () => {
  for (const result of [{}, { data: { rows: [] } }, { data: [row, row] }, { data: [{ ...row, value: 'https://other.example' }] }, { data: [{ ...row, isEnabled: null }] }, { data: [{ ...row, id: '..' }] }]) {
    const { calls, invoke } = fixture([result]);
    await assert.rejects(invoke({ origin }), /readback/i);
    assert.equal(calls.length, 1);
  }
});

test('does not report success on failed write or unverified readback and never retries a write', async () => {
  for (const responses of [
    [{ data: [] }, new Error('API error (403)')],
    [{ data: [] }, {}, { data: [] }],
    [{ data: [{ ...row, isEnabled: false }] }, {}, { data: [{ ...row, id: 8 }] }],
  ]) {
    const { calls, invoke } = fixture(responses);
    await assert.rejects(invoke({ origin, reenable: true }), /403|verify/i);
    assert.equal(calls.filter(({ method }) => method !== 'GET').length, 1);
  }
});
