import test from 'node:test';
import assert from 'node:assert/strict';

import { EXAMPLE_CATEGORIES } from '../dist/lib/mcp-examples.js';
import { validateExtensionCodeLocally } from '../dist/lib/platform-operation-tools.js';

const WRITE_TOOLS = [
  'api_endpoint_workflow',
  'ensure_route_access',
  'public_route_methods',
  'private_route_methods',
  'ensure_route_rate_limit',
  'ensure_guard',
  'ensure_column_rule',
  'ensure_field_permission',
  'remove_field_permission',
  'set_table_graphql',
  'create_records',
  'update_records',
  'delete_records',
  'create_tables',
  'update_tables',
  'create_columns',
  'update_columns',
  'create_relations',
  'create_inverse_relation',
  'update_relation_constraints',
  'delete_relations',
  'create_pre_hook',
  'create_post_hook',
  'attach_route_hook',
  'ensure_menu',
  'ensure_menu_access',
  'ensure_page_extension',
  'ensure_global_extension',
  'ensure_widget_extension',
  'install_package',
];

function allExamples() {
  return Object.entries(EXAMPLE_CATEGORIES).flatMap(([category, value]) => (
    value.examples.map((example) => ({ category, ...example }))
  ));
}

function embeddedVueBlocks(source) {
  const blocks = [];
  const tick = String.fromCharCode(96);
  let index = 0;
  while ((index = source.indexOf(tick, index)) >= 0) {
    const end = source.indexOf(tick, index + 1);
    if (end < 0) break;
    const block = source.slice(index + 1, end);
    if (block.includes('<template') || block.includes('<script setup')) blocks.push(block);
    index = end + 1;
  }
  return blocks;
}

test('mutation examples include the required global acknowledgement', () => {
  for (const example of allExamples()) {
    const used = WRITE_TOOLS.filter((tool) => example.code.includes(`${tool}(`));
    if (!used.length) continue;
    assert.match(
      example.code,
      /globalRulesAckKey/,
      `${example.category}/${example.name} calls ${used.join(', ')} without globalRulesAckKey`,
    );
  }
});

test('field permission examples cover user scopes, relation property names, and removal', () => {
  const permissions = JSON.stringify(EXAMPLE_CATEGORIES['permissions-rls']);
  assert.match(permissions, /allowedUserIds/);
  assert.match(permissions, /relationName/);
  assert.match(permissions, /remove_field_permission/);
  assert.match(permissions, /@USER\.id/);
});

test('connect examples contain app wiring but no provider credential or callback configuration', () => {
  const connect = JSON.stringify(EXAMPLE_CATEGORIES.connect);
  assert.match(connect, /cookieBridgePrefix/);
  assert.match(connect, /\/enfyra\/me/);
  assert.doesNotMatch(connect, /clientSecret/);
  assert.doesNotMatch(connect, /enfyra_oauth_config/);
  assert.doesNotMatch(connect, /Authorized redirect URIs/);
});

test('embedded extension examples pass the local extension validator', () => {
  for (const example of EXAMPLE_CATEGORIES.extensions.examples) {
    const direct = example.code.trim();
    const blocks = [
      ...(direct.startsWith('<template') || direct.startsWith('<script') ? [direct] : []),
      ...embeddedVueBlocks(example.code),
    ];
    for (const block of blocks) {
      assert.doesNotThrow(
        () => validateExtensionCodeLocally(block),
        `${example.name} contains invalid extension code`,
      );
    }
  }
});

test('file and websocket examples use current runtime routes and lifecycle', () => {
  const fileExamples = JSON.stringify(EXAMPLE_CATEGORIES.files);
  const websocketExamples = JSON.stringify(EXAMPLE_CATEGORIES.websocket);
  assert.match(fileExamples, /\/enfyra\/enfyra_file/);
  assert.doesNotMatch(fileExamples, /\/enfyra\/files\/upload/);
  assert.doesNotMatch(websocketExamples, /@SOCKET\.join\(`user_/);
});

test('GraphQL has focused enablement and execution examples', () => {
  assert.ok(EXAMPLE_CATEGORIES.graphql);
  const content = JSON.stringify(EXAMPLE_CATEGORIES.graphql);
  assert.match(content, /set_table_graphql/);
  assert.match(content, /isEnabled/);
  assert.doesNotMatch(content, /set_table_graphql\(\{[^}]*\benabled:/s);
  assert.match(content, /test_graphql/);
});

test('schema examples cover JSON-safe rich-text column metadata', () => {
  const schema = JSON.stringify(EXAMPLE_CATEGORIES['schema-relations']);
  assert.match(schema, /metadata\.richText/);
  assert.match(schema, /type:\s*\\?"richtext\\?"/);
  assert.match(schema, /function callbacks.*cannot be serialized|Function callbacks.*cannot be serialized/i);
});

test('dynamic endpoint examples preserve TypeORM body usage and shape trusted output', () => {
  const examples = EXAMPLE_CATEGORIES['handlers-hooks'].examples;
  const thirdPartyCreate = examples.find((example) => example.name === 'Third-party create endpoint with server-owned identity');
  const scopedUpdate = examples.find((example) => example.name === 'Third-party scoped update endpoint');
  const serverAction = examples.find((example) => example.name === 'Third-party action updates a non-updatable server field');
  const registration = examples.find((example) => example.name === 'Custom register handler');
  const canonicalRls = examples.find((example) => example.name === 'Canonical route pre-hook RLS filter merge');
  const layeredHooks = examples.find((example) => example.name === 'Split hook layers instead of one god script');

  assert.ok(thirdPartyCreate);
  assert.match(thirdPartyCreate.code, /#secure\.orders\.create/);
  assert.match(thirdPartyCreate.code, /\.\.\.@BODY[\s\S]*owner: @USER\.id/);
  assert.ok(scopedUpdate);
  assert.match(scopedUpdate.code, /owner: \{ id: \{ _eq: @USER\.id \} \}/);
  assert.match(scopedUpdate.code, /#secure\.orders\.update/);
  assert.ok(serverAction);
  assert.match(serverAction.code, /#secure\.orders\.find/);
  assert.match(serverAction.code, /#orders\.update/);
  assert.doesNotMatch(serverAction.code, /data:\s*@BODY|\.\.\.@BODY/);
  assert.match(serverAction.notes.join(' '), /Do not change status\.isUpdatable/i);
  assert.ok(registration);
  assert.doesNotMatch(registration.code, /return result\.data/);
  assert.match(registration.code, /return \{ id: user\.id, email: user\.email \}/);
  assert.ok(canonicalRls);
  assert.match(canonicalRls.notes.join(' '), /every consumer.*eApp/i);
  assert.ok(layeredHooks);
  assert.match(layeredHooks.code, /create_pre_hook/);
  assert.match(layeredHooks.code, /create_handler/);
  assert.match(layeredHooks.code, /create_post_hook/);
  assert.match(layeredHooks.code, /sourceCode:/);
  assert.doesNotMatch(layeredHooks.code, /(?:create_pre_hook|create_post_hook)\(\{[\s\S]*?\n\s+code:/);
  assert.match(layeredHooks.notes.join(' '), /rate limits\/IP allow-deny.*Guard Engine/i);
});
