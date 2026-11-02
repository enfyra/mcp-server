import test from 'node:test';
import assert from 'node:assert/strict';
import { initAuth, resetTokens } from '../dist/lib/auth.js';
import { clearRuntimeCache } from '../dist/lib/runtime-cache.js';
import { createOrPatch } from '../dist/lib/platform-data-operations.js';

const cases = [
  ['enfyra_flow', { name: 'orders', isEnabled: false, timeout: 5000 }],
  ['enfyra_flow_step', { flow: { id: 7 }, key: 'process', type: 'script', sourceCode: 'return 1;', scriptLanguage: 'javascript', stepOrder: 1, isEnabled: true }],
  ['enfyra_flow_trigger', { flow: { id: 7 }, route: { id: 8 }, table: null, type: 'webhook', config: {}, isEnabled: true }],
  ['enfyra_websocket', { path: '/chat', isEnabled: false, sourceCode: 'return;', scriptLanguage: 'javascript' }],
  ['enfyra_websocket_event', { gateway: { id: 7 }, eventName: 'ping', sourceCode: 'return 1;', isEnabled: true }],
  ['enfyra_menu_permission', { menu: { id: 7 }, role: { id: 8 }, isEnabled: true }],
  ['enfyra_column_rule', { column: { id: 7 }, ruleType: 'min', value: { v: 1 }, isEnabled: true }],
  ['enfyra_field_permission', { column: { id: 7 }, role: { id: 8 }, allowedUsers: [{ id: 9 }], action: 'read', effect: 'deny', condition: { id: { _eq: '@USER.id' } }, isEnabled: true }],
  ['enfyra_graphql', { table: { id: 7 }, isEnabled: true }],
  ['enfyra_guard', { route: { id: 7 }, type: 'route', isGlobal: false, methods: [], routeMethodConfigs: [{ id: 8 }], appliesToAllRouteMethods: false, isEnabled: false }],
  ['enfyra_guard_rule', { guard: { id: 7 }, type: 'ip_blacklist', config: { ips: ['192.0.2.1'] }, isEnabled: true }],
];

function fixture(t, table, body, drop, mongo = false) {
  const original = globalThis.fetch;
  resetTokens(); clearRuntimeCache(); initAuth('https://runtime-contract.test/api', 'fixture-token');
  let saved;
  const writes = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api', '');
    const json = (data) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
    if (path === '/metadata') return json({ dbType: mongo ? 'mongodb' : 'postgresql' });
    if (path === `/${table}` && url.searchParams.get('fields') === 'version') return json({ data: [{ version: '1.0.0' }] });
    if ((path === `/${table}` && init.method === 'POST') || (path === `/${table}/21` && init.method === 'PATCH')) {
      writes.push(JSON.parse(String(init.body)));
      saved = { ...body, [mongo ? '_id' : 'id']: 21 };
      if (drop) delete saved[drop];
      return json({ data: [{ [mongo ? '_id' : 'id']: 21 }] });
    }
    if (path === `/${table}`) {
      assert.ok(url.searchParams.get('fields'));
      assert.equal(url.searchParams.get('limit'), '1');
      assert.deepEqual(JSON.parse(url.searchParams.get('filter')), { [mongo ? '_id' : 'id']: { _eq: '21' } });
      return json({ data: saved ? [saved] : [] });
    }
    throw new Error(`Unexpected request ${init.method || 'GET'} ${path}`);
  };
  t.after(() => { globalThis.fetch = original; resetTokens(); clearRuntimeCache(); });
  return writes;
}

test('covered writes reject new unchecked fields before mutation', async (t) => {
  const writes = fixture(t, 'enfyra_flow', { name: 'orders' });
  await assert.rejects(() => createOrPatch('https://runtime-contract.test/api', 'enfyra_flow', null, { name: 'orders', uncheckedSelector: 'all' }), /does not cover every supplied field/i);
  assert.equal(writes.length, 0);
});

for (const [table, body] of cases) {
  for (const mongo of [false, true]) {
    for (const update of [false, true]) {
      test(`${table} ${update ? 'update' : 'create'} verifies exact saved fields and bindings (${mongo ? 'Mongo' : 'SQL'})`, async (t) => {
        fixture(t, table, body, null, mongo);
        const result = await createOrPatch('https://runtime-contract.test/api', table, update ? { id: 21 } : null, body);
        assert.equal(result.verification.savedState, 'verified');
        assert.equal(result.verification.runtimeTest, 'not_run');
        assert.equal(JSON.stringify(result.verification).includes('sourceCode'), false);
      });
    }
  }
  const target = Object.keys(body)[0];
  test(`${table} rejects dropped saved ${target} instead of reporting ensured`, async (t) => {
    const writes = fixture(t, table, body, target);
    await assert.rejects(() => createOrPatch('https://runtime-contract.test/api', table, null, body), /verification failed.*21.*inspect/i);
    assert.equal(writes.length, 1);
  });
}
