import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { fetchAPI } from './fetch.js';
import { assertGlobalRulesAck, globalRulesAckParam } from './required-knowledge.js';
import { jsonContent } from './response-format.js';
import type { AuthOriginInput, AuthOriginToolDependencies } from '../types/auth-origin.types.js';

const endpoint = '/enfyra_auth_origin';
const idSchema = z.union([z.number().int().positive().safe(), z.string().regex(/^[\w-]+$/)]);
const rowSchema = z.object({ id: idSchema.optional(), _id: idSchema.optional(), value: z.string(), isEnabled: z.boolean() });
const columnarSchema = z.object({
  format: z.literal('columnar-v1'),
  columns: z.array(z.string()),
  rows: z.array(z.array(z.unknown())).max(2),
  rowCount: z.number().int().nonnegative(),
});

function normalizeOrigin(raw: string): string {
  const value = raw.trim();
  const invalid = () => new Error('An exact HTTP or HTTPS origin is required (scheme, host, optional port; no wildcard, credentials, path, query or fragment).');
  if (/[\u0000-\u001f\u007f]/u.test(raw) || !/^https?:\/\/[^/?#\\@%\s*]+\/?$/iu.test(value)) throw invalid();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw invalid();
  }
  if (!url.hostname || url.hostname.includes('*')) throw invalid();
  return url.origin;
}

function readOrigin(response: { data?: unknown } | null, origin: string) {
  const invalid = () => new Error('Auth Origin readback did not return one unambiguous exact record or an empty list. Inspect the target before retrying.');
  const data = response?.data;
  let rows: unknown[];
  if (Array.isArray(data)) {
    rows = data;
  } else {
    const decoded = columnarSchema.safeParse(data);
    if (!decoded.success) throw invalid();
    const { columns, rows: tuples, rowCount } = decoded.data;
    if (rowCount !== tuples.length || new Set(columns).size !== columns.length || tuples.some((row) => row.length !== columns.length)) throw invalid();
    rows = tuples.map((row) => Object.fromEntries(columns.map((key, index) => [key, row[index]])));
  }
  if (rows.length === 0) return null;
  if (rows.length !== 1) throw invalid();
  const record = rowSchema.safeParse(rows[0]);
  if (!record.success || record.data.value !== origin) throw invalid();
  const { isEnabled } = record.data;
  const id = record.data.id ?? record.data._id;
  if (id === undefined) throw invalid();
  return { id, value: origin, isEnabled };
}

export function registerAuthOriginTools(server: Pick<McpServer, 'tool'>, apiUrl: string, dependencies: AuthOriginToolDependencies = {}) {
  const fetchApi = dependencies.fetchApi ?? fetchAPI;
  const requireGlobalRulesAck = dependencies.assertGlobalRulesAck ?? assertGlobalRulesAck;
  server.tool(
    'ensure_auth_origin',
    'Register one trusted application origin for Enfyra authentication redirects (Settings → OAuth → Auth Origins). Does not change API CORS, OAuth provider credentials, or the provider-console callback. Supply the exact user-approved HTTP(S) application origin, not a return-page URL. An enabled match is unchanged; an existing disabled match requires reenable=true. Verifies the saved record; does not test OAuth login.',
    {
      origin: z.string().min(1).describe('Exact user-approved application origin, e.g. https://app.example.com; no path, wildcard, query, fragment, or credentials.'),
      reenable: z.boolean().optional().describe('Set true only when explicitly authorized to re-enable an existing disabled origin.'),
      globalRulesAckKey: globalRulesAckParam(z),
    },
    async ({ origin: input, reenable, globalRulesAckKey }: AuthOriginInput) => {
      requireGlobalRulesAck(globalRulesAckKey);
      const origin = normalizeOrigin(input);
      const params = new URLSearchParams({ fields: 'id,_id,value,isEnabled', filter: JSON.stringify({ value: { _eq: origin } }), limit: '2' });
      const read = async () => readOrigin(await fetchApi(apiUrl, `${endpoint}?${params}`), origin);
      const existing = await read();
      let operation: 'created' | 'reenabled' | 'unchanged' = 'unchanged';
      let saved = existing;
      if (existing?.isEnabled !== true) {
        if (existing && !reenable) throw new Error('This Auth Origin is disabled. Use reenable=true only with explicit authorization.');
        operation = existing ? 'reenabled' : 'created';
        await fetchApi(apiUrl, existing ? `${endpoint}/${encodeURIComponent(String(existing.id))}` : endpoint, {
          method: existing ? 'PATCH' : 'POST',
          body: JSON.stringify(existing ? { isEnabled: true } : { value: origin, isEnabled: true }),
        });
        saved = await read();
        if (!saved?.isEnabled || (existing && saved.id !== existing.id)) {
          throw new Error('Could not verify the saved Auth Origin. Inspect the exact record before retrying.');
        }
      }
      return jsonContent({ action: 'auth_origin_ensured', operation, origin: saved, verified: true });
    },
  );
}
