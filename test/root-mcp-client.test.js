import test from 'node:test';
import assert from 'node:assert/strict';
import { parseToolResult } from '../scripts/support/root-mcp-client.mjs';

test('root MCP harness decodes nested columnar collections without changing JSON schemas', () => {
  const schema = { type: 'object', properties: { methods: { type: 'array', items: { type: 'string' } } }, required: ['methods'] };
  const parsed = parseToolResult({ structuredContent: {
    result: { workflows: { format: 'columnar-v1', columns: ['key', 'steps'], rows: [['dynamic-script', { format: 'columnar-v1', columns: ['name'], rows: [['attach_route_hook']], rowCount: 1 }]], rowCount: 1 } },
    tools: [{ inputSchema: schema }],
  } });
  assert.deepEqual(parsed.result.workflows, [{ key: 'dynamic-script', steps: [{ name: 'attach_route_hook' }] }]);
  assert.deepEqual(parsed.tools[0].inputSchema, schema);
});

test('root MCP harness keeps text fallback and inner operation errors', () => {
  assert.deepEqual(parseToolResult({ content: [{ type: 'text', text: '{"result":{"ok":true}}' }] }), { result: { ok: true } });
  assert.throws(() => parseToolResult({ isError: true, content: [{ type: 'text', text: 'denied' }] }), /denied/);
});
