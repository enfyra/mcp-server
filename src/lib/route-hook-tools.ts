import { z } from 'zod';
import { attachRouteHook } from './route-hook-operations.js';
import { dynamicCodeKnowledgeAckParam, globalRulesAckParam } from './required-knowledge.js';

export function registerRouteHookTools(server, apiUrl: string) {
  server.tool('attach_route_hook', [
    'Attach an EXISTING route-scoped pre/post hook to explicit HTTP methods on its own route, or repair missing canonical bindings. New hooks use create_pre_hook/create_post_hook, which create AND attach in one call; no second attachment is needed.',
    'Inspect the exact route and hook first. The operation resolves routeMethodConfigs itself; never guess config ids or patch route.preHooks/postHooks.',
    'Default mode=merge preserves existing canonical method bindings; mode=replace intentionally replaces them with exactly methods. Source, priority and enabled state are unchanged. Global/system hooks and moves to another route are rejected.',
    'Success verifies the saved hook and inverse method bindings, not runtime execution. Test the composed endpoint afterward.',
  ].join(' '), {
    hookType: z.enum(['pre', 'post']).describe('Select the pre-hook or post-hook table; ids can overlap between them.'),
    hookId: z.union([z.string(), z.number()]).describe('Existing hook id returned by runtime search/inspection.'),
    routeId: z.union([z.string(), z.number()]).describe('Existing parent route id from inspect_route. This tool does not move hooks between routes.'),
    methods: z.array(z.string().trim().min(1)).min(1).describe('Explicit available HTTP methods, e.g. ["GET"]. No implicit all-method scope.'),
    mode: z.enum(['merge', 'replace']).optional().default('merge').describe('merge adds methods while preserving canonical bindings; replace sets exactly methods.'),
    globalRulesAckKey: globalRulesAckParam(z),
    knowledgeAckKey: dynamicCodeKnowledgeAckParam(z),
  }, async (input) => ({ content: [{ type: 'text', text: JSON.stringify(await attachRouteHook(apiUrl, input), null, 2) }] }));
}
