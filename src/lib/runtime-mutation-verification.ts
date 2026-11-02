import { isDeepStrictEqual } from 'node:util';
import { readCodeRecord } from './code-version.js';
import { fetchAPI } from './fetch.js';
import { getReferenceId, sameRecordId, sortedIdStrings } from './route-permission-tools.js';
import { unwrapData } from './tool-metadata-operations.js';

const contracts = {
  enfyra_flow: { fields: ['name', 'timeout', 'maxExecutions', 'isEnabled', 'description'] },
  enfyra_flow_step: { fields: ['key', 'type', 'stepOrder', 'timeout', 'isEnabled', 'sourceCode', 'scriptLanguage'], refs: ['flow', 'parent'] },
  enfyra_flow_trigger: { fields: ['type', 'config', 'tableEvent', 'isEnabled'], refs: ['flow', 'route', 'table'] },
  enfyra_websocket: { fields: ['path', 'isEnabled', 'description', 'sourceCode', 'scriptLanguage'] },
  enfyra_websocket_event: { fields: ['eventName', 'isEnabled', 'description', 'sourceCode', 'scriptLanguage'], refs: ['gateway'] },
  enfyra_menu_permission: { fields: ['isEnabled'], refs: ['menu', 'role'] },
  enfyra_column_rule: { fields: ['ruleType', 'value', 'message', 'description', 'isEnabled'], refs: ['column'] },
  enfyra_field_permission: { fields: ['action', 'effect', 'condition', 'isEnabled', 'description'], refs: ['column', 'relation', 'role'], sets: ['allowedUsers'] },
  enfyra_graphql: { fields: ['isEnabled'], refs: ['table'] },
  enfyra_guard: { fields: ['name', 'type', 'position', 'combinator', 'priority', 'isGlobal', 'isEnabled', 'description', 'gqlOperation', 'appliesToAllRouteMethods'], refs: ['route', 'table'], sets: ['methods', 'routeMethodConfigs', 'excludeRoutes'] },
  enfyra_guard_rule: { fields: ['type', 'config', 'priority', 'isEnabled', 'description'], refs: ['guard'], sets: ['users'] },
} satisfies Record<string, { fields: string[]; refs?: string[]; sets?: string[] }>;

export function assertRuntimeMutationContract(table: string, expected: Record<string, any>) {
  const contract: { fields: string[]; refs?: string[]; sets?: string[] } = Object.hasOwn(contracts, table) ? contracts[table] : undefined;
  if (!contract) return;
  const supported = new Set([...contract.fields, ...(contract.refs || []), ...(contract.sets || [])]);
  if (Object.keys(expected).some((key) => expected[key] !== undefined && !supported.has(key))) {
    throw new Error(`Saved-state contract for ${table} does not cover every supplied field. Extend the owning verifier and regression before writing.`);
  }
}

export async function verifyRuntimeMutation(apiUrl: string, table: string, id: string | number, expected: Record<string, any>) {
  const contract: { fields: string[]; refs?: string[]; sets?: string[] } = Object.hasOwn(contracts, table) ? contracts[table] : undefined;
  if (!contract) return undefined;
  const fail = () => new Error(`Saved-state verification failed for ${table} ${id}. The write may already be saved; inspect this exact record before retrying.`);
  if (id == null) throw fail();
  const fields = contract.fields.filter((key) => expected[key] !== undefined);
  const refs = (contract.refs || []).filter((key) => expected[key] !== undefined);
  const sets = (contract.sets || []).filter((key) => expected[key] !== undefined);
  const projection = ['id', '_id', ...fields, ...refs.flatMap((key) => [`${key}.id`, `${key}._id`]), ...sets.flatMap((key) => [`${key}.id`, `${key}._id`])].join(',');
  const deep = Object.fromEntries(sets.map((key) => [key, { limit: -1 }]));
  const response = await readCodeRecord(table, String(id), projection, (path) => fetchAPI(apiUrl,
    path.startsWith(`/${table}?`) ? `${path}&deep=${encodeURIComponent(JSON.stringify(deep))}` : path));
  const saved = unwrapData(response)[0];
  if (!saved || !sameRecordId(getReferenceId(saved), id)) throw fail();
  if (fields.some((key) => !isDeepStrictEqual(saved[key], expected[key]))) throw fail();
  if (refs.some((key) => expected[key] === null
    ? saved[key] !== null
    : !sameRecordId(getReferenceId(saved[key]), getReferenceId(expected[key])))) throw fail();
  if (sets.some((key) => !Array.isArray(saved[key]) || !isDeepStrictEqual(sortedIdStrings(saved[key]), sortedIdStrings(expected[key])))) throw fail();
  return { savedState: 'verified' as const, verificationMethod: 'exact_record_readback' as const, runtimeTest: 'not_run' as const };
}
