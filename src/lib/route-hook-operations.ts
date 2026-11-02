import { readCodeRecord } from './code-version.js';
import { fetchAPI } from './fetch.js';
import { fetchRecords } from './platform-data-operations.js';
import { firstDataRecord, getId, refId, sameId, unwrapData } from './tool-metadata-operations.js';
import { normalizeMethodNames, sameIdSet } from './route-permission-tools.js';
import { getMethodMap, resolveMethodIds } from './tool-route-inspection.js';
import { validateScriptSourceIfPresent } from './mutation-guards.js';
import { assertDynamicCodeKnowledgeAck, assertGlobalRulesAck } from './required-knowledge.js';
import { reloadRoutesResult } from './tool-record-operations.js';
import type { AttachRouteHookInput, CreateRouteHookInput, RouteHookType } from '../types/route-hook.types.js';

const hookFields = 'id,_id,name,version,sourceCode,scriptLanguage,route.id,route._id,isGlobal,isSystem,isEnabled,priority,methods.id,methods.name,routeMethodConfigs.id,routeMethodConfigs._id';

async function readHook(apiUrl: string, table: string, id: string | number) {
  const result = await readCodeRecord(table, String(id), hookFields, (path) => fetchAPI(apiUrl, path.startsWith(`/${table}?`) ? `${path}&deep=${encodeURIComponent(JSON.stringify({ methods: { limit: -1 }, routeMethodConfigs: { limit: -1 } }))}` : path));
  return unwrapData(result)[0];
}

async function hookTarget(apiUrl: string, routeId: string | number, methods: string[], kind: RouteHookType) {
  if (!Array.isArray(methods) || !methods.length || methods.some((method) => typeof method !== 'string' || !method.trim())) {
    throw new Error('Provide a non-empty methods array explicitly, for example ["GET"]. Inspect the route first; hook scope is never inferred.');
  }
  const names = normalizeMethodNames(methods);
  const route = unwrapData(await readCodeRecord('enfyra_route', String(routeId), 'id,_id,path,isEnabled', (path) => fetchAPI(apiUrl, path)))[0];
  if (!route) throw new Error(`Route not found: ${routeId}. Use inspect_route before creating or attaching hooks.`);
  const methodMap = await getMethodMap();
  resolveMethodIds(methodMap, names);
  const field = kind === 'pre' ? 'preHooks' : 'postHooks';
  const query = new URLSearchParams({
    filter: JSON.stringify({ route: { id: { _eq: routeId } } }), limit: '1001',
    fields: `id,_id,route.id,route._id,method.id,method.name,available,${field}.id,${field}._id`,
    deep: JSON.stringify({ [field]: { limit: -1 } }),
  });
  const configs = unwrapData(await fetchAPI(apiUrl, `/enfyra_route_method_config?${query}`));
  if (configs.length > 1000) throw new Error('Route method configuration limit exceeded.');
  const selected = names.map((method) => {
    const matches = configs.filter((config) => sameId(refId(config.route), routeId) && config.available === true
      && (config.method?.name === method || sameId(refId(config.method), methodMap[method])));
    if (matches.length !== 1 || getId(matches[0]) == null) {
      throw new Error(`Expected one available route method configuration for ${method}; found ${matches.length}. Inspect the route and enable the method deliberately before attaching a hook.`);
    }
    return matches[0];
  });
  return { route, configs, selected, names, methodMap, field };
}

async function verifyHook(apiUrl: string, kind: RouteHookType, id: string | number, target: Awaited<ReturnType<typeof hookTarget>>, expected: Record<string, any>) {
  const fail = () => new Error(`Hook binding verification failed for ${kind} hook ${id}. The write may already be saved; inspect_route and inspect the exact hook before retrying. Do not create a duplicate.`);
  const saved = await readHook(apiUrl, `enfyra_${kind}_hook`, id);
  if (!saved || !sameId(getId(saved), id) || saved.isGlobal !== false || !sameId(refId(saved.route), getId(target.route))
    || !sameIdSet(saved.routeMethodConfigs || [], target.selected)
    || !sameIdSet(saved.methods || [], resolveMethodIds(target.methodMap, target.names))
    || Object.entries(expected).some(([key, value]) => saved[key] !== value)) throw fail();
  const inverse = await hookTarget(apiUrl, getId(target.route), target.names, kind);
  if (!sameIdSet(inverse.selected, target.selected) || inverse.selected.some((config) => !(config[target.field] || []).some((hook) => sameId(refId(hook), id)))) throw fail();
  return {
    saved,
    attachment: {
      verified: true, routeId: getId(target.route), path: target.route.path, methods: target.names,
      routeMethodConfigs: target.selected.map((config) => ({ id: getId(config) })),
      verificationMethod: 'saved_hook_and_inverse_method_configs',
    },
  };
}

function resultSummary(kind: RouteHookType, id: string | number, verification: Awaited<ReturnType<typeof verifyHook>>) {
  return {
    kind: `${kind}_hook`, id, name: verification.saved.name, routeId: verification.attachment.routeId,
    isEnabled: verification.saved.isEnabled, priority: verification.saved.priority,
    attachment: verification.attachment,
    verification: { savedState: 'verified', runtimeTest: 'not_run' },
    next: {
      tool: 'enfyra', arguments: { action: 'execute', name: 'test_rest_endpoint', arguments: { path: verification.attachment.path, method: verification.attachment.methods[0] } },
      purpose: 'Verify composed route behavior, including rejection/error paths. Saved attachment is not proof of execution.',
    },
  };
}

export async function createRouteHook(apiUrl: string, kind: RouteHookType, input: CreateRouteHookInput) {
  assertGlobalRulesAck(input.globalRulesAckKey);
  assertDynamicCodeKnowledgeAck(input.knowledgeAckKey);
  const target = await hookTarget(apiUrl, input.routeId, input.methods, kind);
  const name = input.name.trim();
  if (!name) throw new Error('Hook name must not be empty.');
  const table = `enfyra_${kind}_hook`;
  const duplicates = await fetchRecords(apiUrl, table, { route: { id: { _eq: input.routeId } }, name: { _eq: name } }, 'id,_id,name', 2);
  if (duplicates.length) throw new Error(`Hook "${name}" already exists on this route. Inspect it and use attach_route_hook for method bindings or patch_script_source for code; do not create a duplicate.`);
  const validation = await validateScriptSourceIfPresent(fetchAPI, apiUrl, table, input);
  if (!validation.validated) throw new Error('Provide exactly one of sourceCode, sourceFile, or sourceResourceUri for the new hook.');
  const body = {
    route: { id: input.routeId }, name, isGlobal: false,
    sourceCode: validation.sourceCode, scriptLanguage: input.scriptLanguage ?? 'javascript',
    methods: resolveMethodIds(target.methodMap, target.names), routeMethodConfigs: target.selected.map((config) => ({ id: getId(config) })),
    priority: input.priority ?? 0, isEnabled: input.isEnabled ?? true,
  };
  const created = firstDataRecord(await fetchAPI(apiUrl, `/${table}`, { method: 'POST', body: JSON.stringify(body) }));
  const id = getId(created);
  if (id == null) throw new Error('Hook creation returned no id. Inspect the route before retrying; the write may already be saved.');
  const verified = await verifyHook(apiUrl, kind, id, target, {
    name, sourceCode: body.sourceCode, scriptLanguage: body.scriptLanguage, priority: body.priority, isEnabled: body.isEnabled,
  });
  return {
    action: 'created', ...resultSummary(kind, id, verified),
    scriptValidation: { validated: true }, sourceArtifact: validation.sourceArtifact,
    routeReload: await reloadRoutesResult(),
  };
}

export async function attachRouteHook(apiUrl: string, input: AttachRouteHookInput) {
  assertGlobalRulesAck(input.globalRulesAckKey);
  assertDynamicCodeKnowledgeAck(input.knowledgeAckKey);
  const table = `enfyra_${input.hookType}_hook`;
  const hook = await readHook(apiUrl, table, input.hookId);
  if (!hook) throw new Error(`Hook not found: ${input.hookId}. Locate and inspect the exact pre/post hook first.`);
  if (hook.isSystem) throw new Error('Cannot change a system-owned hook attachment.');
  if (hook.isGlobal) throw new Error('Cannot attach a global hook to one route. Create a separate route-scoped hook; global scope is not changed implicitly.');
  if (refId(hook.route) != null && !sameId(refId(hook.route), input.routeId)) throw new Error('Hook belongs to another route. Moving or sharing it across routes is not supported by attach_route_hook.');
  let target = await hookTarget(apiUrl, input.routeId, input.methods, input.hookType);
  if (input.mode !== 'replace') {
    const existingIds = hook.routeMethodConfigs || [];
    const retained = target.configs.filter((config) => existingIds.some((ref) => sameId(refId(ref), getId(config))));
    if (!sameIdSet(existingIds, retained)) throw new Error('Existing hook bindings include an unknown or another route configuration. Inspect them before replacing scope.');
    const retainedNames = retained.map((config) => config.method?.name || Object.keys(target.methodMap).find((name) => sameId(target.methodMap[name], refId(config.method))));
    target = await hookTarget(apiUrl, input.routeId, normalizeMethodNames([...retainedNames, ...target.names]), input.hookType);
  }
  await fetchAPI(apiUrl, `/${table}/${encodeURIComponent(String(input.hookId))}`, {
    method: 'PATCH', body: JSON.stringify({
      route: { id: input.routeId }, isGlobal: false, methods: resolveMethodIds(target.methodMap, target.names),
      routeMethodConfigs: target.selected.map((config) => ({ id: getId(config) })),
    }),
  });
  const verified = await verifyHook(apiUrl, input.hookType, input.hookId, target, {
    name: hook.name, sourceCode: hook.sourceCode, scriptLanguage: hook.scriptLanguage, priority: hook.priority, isEnabled: hook.isEnabled,
  });
  return { action: 'attached', mode: input.mode ?? 'merge', ...resultSummary(input.hookType, input.hookId, verified), routeReload: await reloadRoutesResult() };
}
