import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { initAuth, resetTokens } from '../dist/lib/auth.js';
import { clearRuntimeCache } from '../dist/lib/runtime-cache.js';
import { registerPlatformPolicyTools } from '../dist/lib/platform-policy-tools.js';
import { GLOBAL_RULES_ACK_KEY } from '../dist/lib/required-knowledge.js';

function fixture(t) {
  const original = globalThis.fetch;
  resetTokens(); clearRuntimeCache(); initAuth('https://guard-contract.test/api', 'fixture-token');
  const tools = new Map();
  registerPlatformPolicyTools({ tool(name, _description, schema, handler) { tools.set(name, { schema, handler }); } }, 'https://guard-contract.test/api');
  const writes = [];
  const saved = new Map();
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api', '');
    const json = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (path === '/metadata') return json({ dbType: 'postgresql' });
    if (path === '/enfyra_route') return json({ data: [{ id: 7, path: '/orders', isEnabled: true, methodConfigs: [{ id: 31, method: { id: 10, name: 'GET' }, available: true }] }] });
    if (path === '/enfyra_method') return json({ data: [{ id: 10, name: 'GET' }, { id: 11, name: 'POST' }] });
    if (path === '/enfyra_route_method_config') return json({ data: [{ id: 31, route: { id: 7 }, method: { id: 10, name: 'GET' }, available: true }] });
    if (path.startsWith('/admin/reload/')) return json({ success: true });
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body));
      writes.push({ path, body });
      const row = { ...body, id: path.endsWith('_rule') ? 22 : 21 };
      saved.set(path, row);
      return json({ data: [row] });
    }
    if (path === '/enfyra_guard' || path === '/enfyra_guard_rule') {
      const filter = JSON.parse(url.searchParams.get('filter') || '{}');
      return json({ data: filter.id ? (saved.has(path) ? [saved.get(path)] : []) : [] });
    }
    throw new Error(`Unexpected ${init.method || 'GET'} ${path}`);
  };
  t.after(() => { globalThis.fetch = original; resetTokens(); clearRuntimeCache(); });
  return { writes, async call(name, input) { const tool = tools.get(name); return tool.handler(z.object(tool.schema).parse({ globalRulesAckKey: GLOBAL_RULES_ACK_KEY, ...input })); } };
}

for (const name of ['ensure_guard', 'ensure_route_rate_limit']) {
  test(`${name} writes canonical scoped method bindings rather than legacy methods`, async (t) => {
    const f = fixture(t);
    await f.call(name, { name: 'orders-limit', routeId: 7, methods: ['GET'], maxRequests: 5, perSeconds: 60 });
    const body = f.writes.find((item) => item.path === '/enfyra_guard').body;
    assert.deepEqual(body.routeMethodConfigs, [{ id: 31 }]);
    assert.deepEqual(body.methods, []);
    assert.equal(body.appliesToAllRouteMethods, false);
  });
  test(`${name} rejects unavailable methods before any guard/rule write`, async (t) => {
    const f = fixture(t);
    await assert.rejects(() => f.call(name, { name: 'orders-limit', routeId: 7, methods: ['POST'], maxRequests: 5, perSeconds: 60 }), /available|configuration/i);
    assert.equal(f.writes.length, 0);
  });
}

test('route guard requires explicit methods or explicit all-method scope', async (t) => {
  const f = fixture(t);
  await assert.rejects(() => f.call('ensure_guard', { name: 'orders-limit', routeId: 7 }), /methods|scope/i);
  assert.equal(f.writes.length, 0);
});

test('GraphQL rejects local all-method scope before writes', async (t) => {
  const f = fixture(t);
  await assert.rejects(() => f.call('ensure_guard', { name: 'graphql', type: 'graphql', appliesToAllRouteMethods: true }), /graphql.*appliesToAllRouteMethods/i);
  assert.equal(f.writes.length, 0);
});

test('route guards support deliberate all-method scope without implicit methods', async (t) => {
  const f = fixture(t);
  await f.call('ensure_guard', { name: 'all-orders', routeId: 7, appliesToAllRouteMethods: true });
  assert.equal(f.writes[0].body.appliesToAllRouteMethods, true);
  assert.deepEqual(f.writes[0].body.routeMethodConfigs, []);
});

test('global guards keep HTTP method selectors instead of local bindings', async (t) => {
  const f = fixture(t);
  await f.call('ensure_guard', { name: 'global', isGlobal: true, methods: ['GET'] });
  const body = f.writes[0].body;
  assert.deepEqual(body.methods, [{ id: 10 }]);
  assert.deepEqual(body.routeMethodConfigs || [], []);
});
