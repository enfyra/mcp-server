import { resolveRoutePermissionBindings } from './route-access-operations.js';
import { normalizeMethodNames } from './route-permission-tools.js';
import type { GuardBindingInput } from '../types/guard-binding.types.js';

export async function resolveGuardBinding(apiUrl: string, {
  route, isGlobal, methods, appliesToAllRouteMethods,
}: GuardBindingInput, methodMap: Record<string, string | number>) {
  if (isGlobal) {
    if (route || appliesToAllRouteMethods) throw new Error('Global guards use methods only; do not combine a global guard with a route or appliesToAllRouteMethods.');
    const names = normalizeMethodNames(methods || []);
    const unknown = names.filter((name) => methodMap[name] == null);
    if (unknown.length) throw new Error(`Unknown methods: ${unknown.join(', ')}`);
    return { route: null, methods: names.map((name) => ({ id: methodMap[name] })), routeMethodConfigs: [], appliesToAllRouteMethods: false };
  }
  const routeId = route?.id ?? route?._id;
  if (routeId == null) throw new Error('Route-scoped guards require an exact route. Provide routeId/path, or deliberately choose isGlobal=true.');
  if (appliesToAllRouteMethods) {
    if (methods !== undefined) throw new Error('Choose explicit methods OR appliesToAllRouteMethods=true, not both.');
    return { methods: [], routeMethodConfigs: [], appliesToAllRouteMethods: true };
  }
  if (!Array.isArray(methods) || !methods.length || methods.some((name) => !name.trim())) {
    throw new Error('Route-scoped guards require explicit non-empty methods or appliesToAllRouteMethods=true. Scope is never inferred.');
  }
  const normalized = normalizeMethodNames(methods);
  const unknown = normalized.filter((name) => methodMap[name] == null);
  if (unknown.length) throw new Error(`Unknown methods: ${unknown.join(', ')}`);
  const idNames = Object.fromEntries(Object.entries(methodMap).map(([name, id]) => [String(id), name]));
  const configs = await resolveRoutePermissionBindings(apiUrl, routeId, normalized, idNames);
  return { methods: [], routeMethodConfigs: configs.map((config) => ({ id: config.id ?? config._id })), appliesToAllRouteMethods: false };
}
