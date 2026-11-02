import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectRootMcp } from './support/root-mcp-client.mjs';

const path = `/mcp-hook-check-${randomUUID()}`;
const projectRoot = await mkdtemp(join(tmpdir(), 'enfyra-hook-check-'));
let connection;
let routeId;
let primaryError;
let cleanupError;
try {
  connection = await connectRootMcp('runtime');
  const { execute, discover, client } = connection;
  await execute('prepare_enfyra_workspace', { projectRoot, artifacts: [] });
  await execute('get_enfyra_required_knowledge', { scope: 'dynamic-code' });
  for (const name of ['create_pre_hook', 'create_post_hook', 'attach_route_hook', 'ensure_guard']) {
    assert.equal((await discover(name)).tools[0].name, name);
  }
  assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name), ['enfyra']);
  const created = await execute('api_endpoint_workflow', {
    path, method: 'GET', anonymousAccess: 'private', sourceCode: 'return { hookCheck: @SHARE.hookCheck || null };', applyAll: true,
  });
  routeId = created.endpoint.routeId;
  assert.ok(routeId);
  assert.equal(created.complete, true);
  const pre = await execute('create_pre_hook', {
    routeId, name: 'initialize-check', methods: ['GET'], priority: 10,
    sourceCode: 'if (@QUERY.reject === "1") @THROW400("hook-check-rejected"); @SHARE.hookCheck = "pre-ran";',
  });
  assert.equal(pre.attachment.verified, true);
  const post = await execute('create_post_hook', {
    routeId, name: 'finish-check', methods: ['GET'], priority: 20,
    sourceCode: 'if (@ERROR) return; @DATA.postCheck = "post-ran";',
  });
  assert.equal(post.attachment.verified, true);
  const attached = await execute('attach_route_hook', { hookType: 'pre', hookId: pre.id, routeId, methods: ['GET'], mode: 'merge' });
  assert.equal(attached.attachment.verified, true);
  const inspected = await execute('inspect_route', { routeId });
  assert.equal(inspected.route.preHooks.find((hook) => String(hook.id) === String(pre.id)).attachment.status, 'bound');
  const success = await execute('test_rest_endpoint', { path, method: 'GET', timeout: 10000 });
  assert.equal(success.response.status, 200);
  assert.match(JSON.stringify(success.response.body), /pre-ran/);
  assert.match(JSON.stringify(success.response.body), /post-ran/);
  const rejection = await execute('test_rest_endpoint', { path, method: 'GET', query: JSON.stringify({ reject: '1' }), timeout: 10000 });
  assert.equal(rejection.response.status, 400);
  assert.match(JSON.stringify(rejection.response.body), /hook-check-rejected/);
  const guard = await execute('ensure_guard', {
    name: `hook-check-${randomUUID()}`, routeId, methods: ['GET'], position: 'pre_auth', isEnabled: false, rulesMode: 'none',
  });
  assert.equal(guard.guardOperation.verification.savedState, 'verified');
  console.log(JSON.stringify({ status: 'passed', hookAttachment: true, preHookExecution: true, postHookExecution: true, preHookRejection: true, disabledGuardBinding: true, publicToolCount: 1 }));
} catch (error) {
  primaryError = error;
} finally {
  if (connection) {
    try {
      if (!routeId) {
        const found = await connection.execute('query_table', { tableName: 'enfyra_route', fields: ['id', 'path'], filter: { path: { _eq: path } }, limit: 1 });
        routeId = (found.data || found.rows || [])[0]?.id;
      }
      if (routeId) {
        await connection.execute('delete_route', { routeId, confirm: false });
        const deleted = await connection.execute('delete_route', { routeId, expectedRouteId: routeId, expectedPath: path, confirm: true });
        assert.equal(deleted.postcondition.confirmedAbsent, true);
        console.log(JSON.stringify({ cleanup: 'verified', routeId }));
      }
    } catch (error) { cleanupError = error; }
    await connection.client.close();
  }
  await rm(projectRoot, { recursive: true, force: true });
}
if (primaryError || cleanupError) {
  console.error(JSON.stringify({ status: 'failed', error: primaryError?.message, cleanupError: cleanupError?.message }));
  process.exitCode = 1;
}
