import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  getToolOutputSchema,
  installToolOutputContracts,
  validateStructuredToolOutput,
} from '../dist/lib/tool-output-contracts.js';
import { destructivePreviewContent } from '../dist/lib/destructive-preview.js';
import { formatJsonPayload } from '../dist/lib/response-format.js';

test('core workflow tools receive formal output schemas', () => {
  for (const name of [
    'discover_enfyra_workflows',
    'enfyra',
    'get_enfyra_api_context',
    'setup_oauth_provider',
    'ensure_auth_origin',
    'get_permission_profile',
    'search_runtime_zone',
    'search_admin_extensions',
    'inspect_table',
    'inspect_route',
    'inspect_rest_projection',
    'api_endpoint_workflow',
    'extension_workflow',
    'flow_workflow',
    'verify_extension_runtime',
    'get_code_history',
    'inspect_code_revision',
    'restore_code_revision',
  ]) {
    assert.ok(getToolOutputSchema(name), `${name} has no output schema`);
  }
});

test('code history output contracts require exact targets and verified restore versions', () => {
  const target = { tableName: 'enfyra_helper', recordId: '7', auditId: '2' };
  assert.equal(validateStructuredToolOutput('get_code_history', { responseFormat: 'json-v1', data: [] }).success, true);
  assert.equal(validateStructuredToolOutput('get_code_history', { responseFormat: 'json-v1' }).success, false);
  assert.equal(validateStructuredToolOutput('inspect_code_revision', { responseFormat: 'json-v1', ...target, action: 'update', restorable: true }).success, true);
  assert.equal(validateStructuredToolOutput('inspect_code_revision', { responseFormat: 'json-v1', ...target }).success, false);
  const restored = { responseFormat: 'json-v1', ...target, action: 'code_revision_restored', version: '1.0.2', verified: true };
  assert.equal(validateStructuredToolOutput('restore_code_revision', restored).success, true);
  assert.equal(validateStructuredToolOutput('restore_code_revision', { ...restored, verified: false }).success, false);
});

test('output contract wrapper migrates contracted legacy calls to registerTool', () => {
  const registrations = [];
  const server = {
    tool() { throw new Error('contracted tool should use registerTool'); },
    registerTool(name, config, handler) {
      registrations.push({ name, config, handler });
      return { enabled: true };
    },
  };
  installToolOutputContracts(server);
  server.tool('discover_enfyra_workflows', '', {}, async () => null);
  assert.equal(registrations[0].name, 'discover_enfyra_workflows');
  assert.ok(registrations[0].config.outputSchema instanceof z.ZodType);
  assert.equal(registrations[0].config.outputSchema.safeParse({
    responseFormat: 'json+columnar-v1',
    action: 'enfyra_workflows_discovered',
    profile: 'all',
    workflows: [],
    guidance: [],
    extra: true,
  }).success, true);
});

test('structured output validation accepts matching contracts and rejects drift', () => {
  assert.equal(validateStructuredToolOutput('discover_enfyra_workflows', {
    responseFormat: 'json+columnar-v1',
    action: 'enfyra_workflows_discovered',
    profile: 'all',
    workflows: [],
    guidance: [],
  }).success, true);
  const invalid = validateStructuredToolOutput('discover_enfyra_workflows', {
    responseFormat: 'json+columnar-v1',
    action: 'wrong_action',
  });
  assert.equal(invalid.success, false);
});

test('record read and delete output contracts require deterministic receipts', () => {
  assert.equal(validateStructuredToolOutput('query_table', {
    responseFormat: 'json-v1',
    schemaReceipt: {
      tableName: 'tasks',
      primaryKey: 'id',
      metadataChecked: true,
      requestedFieldsValidated: true,
      deepValidated: true,
      requestedTopLevelFields: ['id'],
      validatedPaths: ['id'],
      pathMetadata: [{
        path: 'id',
        tableName: 'tasks',
        fieldName: 'id',
        kind: 'column',
        isPublished: true,
        isEncrypted: false,
      }],
      resolvedRelations: [],
      metadataTablesChecked: ['tasks'],
    },
  }).success, true);
  assert.equal(validateStructuredToolOutput('query_table', {
    responseFormat: 'json-v1',
  }).success, false);

  assert.equal(validateStructuredToolOutput('inspect_rest_projection', {
    responseFormat: 'json-v1',
    action: 'rest_projection_inspected',
    verdict: 'projections_match',
    requestExecuted: true,
  }).success, true);
  assert.equal(validateStructuredToolOutput('inspect_rest_projection', {
    responseFormat: 'json-v1',
    action: 'rest_projection_inspected',
  }).success, false);

  assert.equal(validateStructuredToolOutput('delete_records', {
    responseFormat: 'json-v1',
    action: 'deleted_records',
    postcondition: {
      verificationMethod: 'route_read_by_primary_keys',
      requestedIds: ['1'],
      remainingIds: [],
      confirmedAbsent: true,
    },
  }).success, true);
  assert.equal(validateStructuredToolOutput('delete_records', {
    responseFormat: 'json-v1',
    action: 'deleted_records',
  }).success, false);

  for (const toolName of ['delete_tables', 'delete_columns', 'delete_relations', 'delete_method', 'delete_route', 'delete_route_handler', 'delete_route_hook', 'delete_route_permission', 'delete_flow', 'delete_flow_step', 'delete_extension', 'delete_menu', 'uninstall_package']) {
    assert.equal(validateStructuredToolOutput(toolName, {
      responseFormat: 'json-v1',
      action: `${toolName}_preview`,
      previewReceipt: {
        version: 1,
        valid: true,
        toolName,
        action: `${toolName}_preview`,
        targetCount: 1,
      },
      postcondition: {
        verificationMethod: 'not_run_preview',
        confirmedAbsent: false,
      },
    }).success, true, `${toolName} preview receipt should validate`);
    assert.equal(validateStructuredToolOutput(toolName, {
      responseFormat: 'json-v1',
      action: `${toolName}_deleted`,
    }).success, false, `${toolName} must include a postcondition`);
  }

  const fallbackPreview = destructivePreviewContent('uninstall_package', {
    action: 'package_uninstall_preview',
  }, 1);
  assert.equal(
    validateStructuredToolOutput('uninstall_package', fallbackPreview.structuredContent).success,
    true,
    'destructivePreviewContent should synthesize a valid preview postcondition when omitted',
  );
});

test('OAuth provider output contract requires a callback handoff and runtime verification', () => {
  assert.equal(validateStructuredToolOutput('setup_oauth_provider', {
    responseFormat: 'json-v1',
    action: 'oauth_provider_enfyra_config_saved',
    status: 'provider_console_action_required',
    setupComplete: false,
    provider: 'google',
    operation: 'created',
    callbackUri: 'https://demo.enfyra.io/api/auth/google/callback',
    providerConsole: {
      field: 'Authorized redirect URIs',
      value: 'https://demo.enfyra.io/api/auth/google/callback',
      instruction: 'Add this exact URI.',
      confirmationRequired: true,
    },
    verification: {
      configPersisted: true,
      runtimeProviderActive: true,
      providerConsoleConfirmed: false,
    },
    next: {
      instruction: 'Present callbackUri and stop for confirmation.',
      requiresUserConfirmation: true,
      afterConfirmation: 'Verify the existing OAuth button and /me.',
    },
  }).success, true);
  assert.equal(validateStructuredToolOutput('setup_oauth_provider', {
    responseFormat: 'json-v1',
    action: 'oauth_provider_enfyra_config_saved',
  }).success, false);
});

test('structured output validation accepts record arrays after columnar formatting', () => {
  const workflowOutput = formatJsonPayload({
    action: 'enfyra_workflows_discovered',
    profile: 'all',
    workflows: Array.from({ length: 12 }, (_, index) => ({
      key: `surface-${index}`,
      title: `Workflow surface ${index}`,
      score: 12 - index,
      recommendedScope: `scope-${index}`,
    })),
    guidance: [],
  });
  assert.equal(workflowOutput.workflows.format, 'columnar-v1');
  assert.equal(validateStructuredToolOutput('discover_enfyra_workflows', workflowOutput).success, true);

  const catalogOutput = formatJsonPayload({
    action: 'enfyra_tools_searched',
    resultCount: 2,
    page: {},
    tools: Array.from({ length: 12 }, (_, index) => ({
      name: `tool_${index}`,
      risk: 'read',
      description: `Read-only catalog tool number ${index}`,
      availability: 'visible',
    })),
    guidance: [],
  });
  assert.equal(catalogOutput.tools.format, 'columnar-v1');
  assert.equal(validateStructuredToolOutput('search_enfyra_tools', catalogOutput).success, true);
});

test('query_table output validation accepts columnar schema receipt collections', () => {
  const output = formatJsonPayload({
    schemaReceipt: {
      tableName: 'tasks',
      primaryKey: 'id',
      metadataChecked: true,
      requestedFieldsValidated: true,
      deepValidated: true,
      requestedTopLevelFields: ['id'],
      validatedPaths: ['id'],
      pathMetadata: Array.from({ length: 12 }, (_, index) => ({
        path: `relation_${index}.id`,
        tableName: `table_${index}`,
        fieldName: 'id',
        kind: 'column',
        isPublished: true,
        isEncrypted: false,
      })),
      resolvedRelations: Array.from({ length: 12 }, (_, index) => ({
        path: `relation_${index}`,
        sourceTable: 'tasks',
        targetTable: `table_${index}`,
        type: 'many-to-one',
      })),
      metadataTablesChecked: ['tasks'],
    },
  });

  assert.equal(output.schemaReceipt.pathMetadata.format, 'columnar-v1');
  assert.equal(output.schemaReceipt.resolvedRelations.format, 'columnar-v1');
  assert.equal(validateStructuredToolOutput('query_table', output).success, true);
});
