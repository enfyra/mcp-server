import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { initAuth, resetTokens } from '../dist/lib/auth.js';
import { clearRuntimeCache } from '../dist/lib/runtime-cache.js';
import { registerRouteDefinitionTools } from '../dist/lib/route-definition-tools.js';
import { enrichRoute, invalidateMethodMap } from '../dist/lib/tool-route-inspection.js';
import { getToolContract } from '../dist/lib/tool-contracts.js';
import { discoverWorkflowRoutes } from '../dist/lib/workflow-planner.js';
import { GLOBAL_RULES_ACK_KEY, DYNAMIC_CODE_KNOWLEDGE_ACK_KEY, resetRequiredKnowledgeSession } from '../dist/lib/required-knowledge.js';

const API = 'https://hook-binding.test/api';
const ack = { globalRulesAckKey: GLOBAL_RULES_ACK_KEY, knowledgeAckKey: DYNAMIC_CODE_KNOWLEDGE_ACK_KEY };

function fixture(t, options = {}) {
  const original = globalThis.fetch;
  resetTokens();
  resetRequiredKnowledgeSession();
  initAuth(API, 'fixture-token');
  clearRuntimeCache();
  invalidateMethodMap();
  const tools = new Map();
  registerRouteDefinitionTools({ tool(name, description, schema, handler) { tools.set(name, { description, schema, handler }); } }, API);
  const writes = [];
  const primary = options.mongo ? '_id' : 'id';
  let hook = options.existing ? {
    [primary]: '21', name: 'scope-orders', version: '1.0.0', sourceCode: 'return;', scriptLanguage: 'javascript',
    route: { [primary]: options.otherRoute ? '8' : '7' }, isGlobal: !!options.global, isSystem: !!options.system,
    isEnabled: !options.hookDisabled, priority: 10, methods: [{ id: '10', name: 'GET' }], routeMethodConfigs: options.bound ? [{ id: '31' }] : [],
  } : null;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/api', '');
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const json = (value) => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
    if (path === '/metadata') return json({ dbType: options.mongo ? 'mongodb' : 'postgresql' });
    if (path === '/enfyra_method') return json({ data: [{ id: '10', name: 'GET' }, { id: '11', name: 'POST' }, { id: '12', name: 'PUT' }] });
    if (path === '/enfyra_route') return json({ data: options.noRoute ? [] : [{ [primary]: '7', path: '/orders', isEnabled: true }] });
    if (path === '/enfyra_route_method_config') {
      return json({ data: ['GET', 'POST', 'PUT'].map((name, index) => ({
        [primary]: String(31 + index), route: { [primary]: '7' }, method: { id: String(10 + index), name }, available: !(options.disabled && name === 'PUT'),
        preHooks: !options.missingInverse && hook?.routeMethodConfigs?.some((item) => String(item.id || item._id) === String(31 + index)) ? [{ [primary]: '21' }] : [],
        postHooks: !options.missingInverse && hook?.routeMethodConfigs?.some((item) => String(item.id || item._id) === String(31 + index)) ? [{ [primary]: '21' }] : [],
      })) });
    }
    if (path === '/admin/script/validate') return json({ valid: !options.invalidSource });
    if (path === '/admin/reload/routes') return json({ success: true });
    if (/^\/enfyra_(pre|post)_hook$/.test(path)) {
      if (method === 'POST') {
        writes.push(body);
        hook = { ...body, [primary]: '21', version: '1.0.0' };
        if (options.dropBinding) hook.routeMethodConfigs = [];
        if (options.dropSource) hook.sourceCode = 'return "wrong";';
        return json({ data: [{ [primary]: '21' }] });
      }
      const filter = JSON.parse(url.searchParams.get('filter') || '{}');
      if (filter[primary]) return json({ data: hook ? [hook] : [] });
      return json({ data: options.existing && hook ? [hook] : [] });
    }
    if (/^\/enfyra_(pre|post)_hook\/21$/.test(path) && method === 'PATCH') {
      writes.push(body);
      hook = { ...hook, ...body };
      return json({ data: [{ [primary]: '21' }] });
    }
    throw new Error(`Unexpected fixture request ${method} ${path}`);
  };
  t.after(() => { globalThis.fetch = original; resetTokens(); resetRequiredKnowledgeSession(); clearRuntimeCache(); invalidateMethodMap(); });
  return {
    tools, writes,
    async call(name, input) {
      const tool = tools.get(name);
      assert.ok(tool, `${name} must be registered`);
      const parsed = z.object(tool.schema).parse(input);
      const result = await tool.handler(parsed);
      return JSON.parse(result.content[0].text);
    },
  };
}

for (const kind of ['pre', 'post']) {
  for (const mongo of [false, true]) {
    test(`create_${kind}_hook binds exact method configurations and verifies both directions (${mongo ? 'Mongo' : 'SQL'})`, async (t) => {
      const f = fixture(t, { mongo });
      const result = await f.call(`create_${kind}_hook`, { ...ack, routeId: '7', name: 'scope-orders', methods: ['put', 'PUT'], priority: 10, sourceCode: 'return;' });
      assert.deepEqual(f.writes[0].routeMethodConfigs, [{ id: '33' }]);
      assert.equal(f.writes[0].isGlobal, false);
      assert.equal(result.attachment.verified, true);
      assert.deepEqual(result.attachment.methods, ['PUT']);
      assert.equal(result.attachment.routeId, '7');
      assert.equal(result.verification.runtimeTest, 'not_run');
      assert.equal(JSON.stringify(result).includes('"sourceCode":"return;"'), false);
    });
  }
  test(`create_${kind}_hook requires explicit nonempty methods`, async (t) => {
    const f = fixture(t);
    for (const methods of [undefined, [], [' ']]) {
      await assert.rejects(() => f.call(`create_${kind}_hook`, { ...ack, routeId: '7', name: 'scope-orders', sourceCode: 'return;', methods }));
    }
    assert.equal(f.writes.length, 0);
  });
  test(`create_${kind}_hook rejects duplicate names without creating another hook`, async (t) => {
    const f = fixture(t, { existing: true });
    await assert.rejects(() => f.call(`create_${kind}_hook`, { ...ack, routeId: '7', name: 'scope-orders', methods: ['GET'], sourceCode: 'return;' }), /already exists.*attach_route_hook/i);
    assert.equal(f.writes.length, 0);
  });
}

for (const [label, options, methods] of [
  ['missing route', { noRoute: true }, ['GET']],
  ['unavailable method', { disabled: true }, ['PUT']],
  ['unknown method', {}, ['TRACE']],
  ['invalid source', { invalidSource: true }, ['GET']],
]) {
  test(`hook creation fails before write for ${label}`, async (t) => {
    const f = fixture(t, options);
    await assert.rejects(() => f.call('create_pre_hook', { ...ack, routeId: '7', name: 'scope-orders', sourceCode: 'return;', methods }));
    assert.equal(f.writes.length, 0);
  });
}

for (const options of [{ dropBinding: true }, { missingInverse: true }, { dropSource: true }]) {
  test(`hook creation does not claim success with incomplete saved state ${JSON.stringify(options)}`, async (t) => {
    const f = fixture(t, options);
    await assert.rejects(() => f.call('create_pre_hook', { ...ack, routeId: '7', name: 'scope-orders', methods: ['GET'], sourceCode: 'return;' }), /verification failed.*21.*inspect/i);
    assert.equal(f.writes.length, 1);
  });
}

for (const kind of ['pre', 'post']) {
  test(`attach_route_hook repairs an existing ${kind}-hook without rewriting source`, async (t) => {
    const f = fixture(t, { existing: true });
    const result = await f.call('attach_route_hook', { ...ack, hookType: kind, hookId: '21', routeId: '7', methods: ['PUT'] });
    assert.deepEqual(f.writes[0].routeMethodConfigs, [{ id: '33' }]);
    assert.equal(f.writes[0].sourceCode, undefined);
    assert.equal(result.attachment.verified, true);
    assert.deepEqual(result.attachment.methods, ['PUT']);
  });
}

for (const options of [{ global: true }, { system: true }, { otherRoute: true }]) {
  test(`attachment rejects unsafe target ${JSON.stringify(options)}`, async (t) => {
    const f = fixture(t, { existing: true, ...options });
    await assert.rejects(() => f.call('attach_route_hook', { ...ack, hookType: 'pre', hookId: '21', routeId: '7', methods: ['GET'] }), /global|system|another route/i);
    assert.equal(f.writes.length, 0);
  });
}

for (const mode of ['merge', 'replace']) {
  test(`attachment ${mode} has explicit method-set semantics and preserves disabled state`, async (t) => {
    const f = fixture(t, { existing: true, bound: true, hookDisabled: true });
    const result = await f.call('attach_route_hook', { ...ack, hookType: 'pre', hookId: '21', routeId: '7', methods: ['PUT'], mode });
    assert.deepEqual(result.attachment.methods, mode === 'merge' ? ['GET', 'PUT'] : ['PUT']);
    assert.equal(result.isEnabled, false);
    assert.equal(result.priority, 10);
    assert.equal(f.writes[0].sourceCode, undefined);
  });
}

test('route inspection distinguishes legacy-only hooks from canonical attachment and bounds source output', () => {
  const state = {
    handlers: [], postHooks: [], routePermissions: [], guards: [], guardRules: [], methodIdNameMap: { 10: 'GET' },
    preHooks: [
      { id: 1, route: { id: 7 }, methods: [{ id: 10 }], sourceCode: 'return 1;', compiledCode: 'return 1;' },
      { id: 2, routeMethodConfigs: [{ id: 31, route: { id: 7 }, method: { id: 10 }, available: true }], sourceCode: 'return 2;' },
    ],
  };
  const result = enrichRoute({ id: 7, path: '/orders', methodConfigs: [] }, state);
  assert.equal(result.preHooks[0].attachment.status, 'missing_available_method_bindings');
  assert.deepEqual(result.preHooks[0].attachment.methods, []);
  assert.equal(result.preHooks[1].attachment.status, 'bound');
  assert.deepEqual(result.preHooks[1].attachment.methods, ['GET']);
  assert.equal(typeof result.preHooks[0].sourceCode, 'object');
  assert.equal(typeof result.preHooks[0].compiledCode, 'object');
});

test('attachment is classified as a mutation and included in hook discovery', () => {
  assert.equal(getToolContract('attach_route_hook').annotations.readOnlyHint, false);
  assert.equal(getToolContract('attach_route_hook').catalogExecutable, true);
  const plan = discoverWorkflowRoutes({ intent: 'attach hook to route', detail: 'plan' });
  assert.match(JSON.stringify(plan), /attach_route_hook/);
});

test('hook mutation retains required-knowledge gates', async (t) => {
  const f = fixture(t);
  await assert.rejects(() => f.call('create_pre_hook', { routeId: '7', name: 'scope-orders', methods: ['GET'], sourceCode: 'return;' }), /knowledge|required|ack/i);
  assert.equal(f.writes.length, 0);
});
