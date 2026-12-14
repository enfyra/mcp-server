import test from 'node:test';
import assert from 'node:assert/strict';

import { buildRequiredKnowledgePayload } from '../dist/lib/required-knowledge.js';
import { buildExtensionUiSnippet, reviewExtensionUiContract, validateExtensionCodeLocally } from '../dist/lib/platform-operation-tools.js';

function asExtension(template) {
  return `<template><section class="eapp-page-constrained-wide">${template}</section></template>`;
}

test('extension knowledge requires DataTable for information lists and describes its current footer contract', () => {
  const knowledge = JSON.stringify(buildRequiredKnowledgePayload('extension'));
  assert.match(knowledge, /must use DataTable/);
  assert.match(knowledge, /paginationConfig/);
  assert.match(knowledge, /load-more.*not supported/);
  assert.match(knowledge, /built-in DataTable footer owns its mobile-only separator/);
  assert.match(knowledge, /raw UPagination outside DataTable keeps Nuxt UI defaults/);
  assert.match(knowledge, /main footer stays in-flow/);
  assert.match(knowledge, /mini keeps controls left and range right on one line/);
  assert.match(knowledge, /paginationConfig\.floating=false/);
  assert.match(knowledge, /table on every device, never cards/);
  assert.match(knowledge, /showColumnVisibility/);
  assert.match(knowledge, /10\/20\/50\/100/);
  assert.doesNotMatch(knowledge, /Reserve build_extension_ui kind=resource_list and CommonResourceListFrame\/Item/);
});

test('resource_list builder generates DataTable with server pagination inside its footer', () => {
  const result = buildExtensionUiSnippet('resource_list', {
    itemsExpression: 'orders',
    columnsExpression: 'orderColumns',
    loadingExpression: 'pending',
    pageExpression: 'currentPage',
    totalExpression: 'filteredTotal',
    itemsPerPageExpression: 'pageSize',
  });
  assert.match(result.snippet, /<DataTable/);
  assert.match(result.snippet, /:data="orders"/);
  assert.match(result.snippet, /:columns="orderColumns"/);
  assert.match(result.snippet, /:loading="pending"/);
  assert.match(result.snippet, /:pagination-config="\{ total: filteredTotal, itemsPerPage: pageSize, showPageSize: true, loading: pending \}"/);
  assert.match(result.snippet, /@page-size-change="pageSize = \$event; currentPage = 1"/);
  assert.match(result.snippet, /v-model:page="currentPage"/);
  assert.doesNotMatch(result.snippet, /<USelect|<UPagination|border-t|max-md:!hidden/);
  assert.doesNotMatch(result.snippet, /CommonResourceList(?:Frame|Item)|<UTable/);
  assert.equal(reviewExtensionUiContract(asExtension(result.snippet), { pattern: 'resource_list' }).valid, true);
  assert.doesNotThrow(() => validateExtensionCodeLocally(asExtension(result.snippet), { uiPattern: 'resource_list' }));
});

test('resource_list cursor mode keeps page size and commits requested pages through the owner', () => {
  const result = buildExtensionUiSnippet('resource_list', { paginationMode: 'cursor', itemsExpression: 'orders', hasNextPageExpression: 'canGoNext', pageChangeExpression: 'fetchPage', pageSizeChangeExpression: 'resetCursorSize' });
  assert.match(result.snippet, /mode: 'cursor'/);
  assert.match(result.snippet, /hasNextPage: canGoNext/);
  assert.match(result.snippet, /:page="page"/);
  assert.match(result.snippet, /@update:page="fetchPage"/);
  assert.doesNotMatch(result.snippet, /@load-more|loadedCount|hasMore/);
  assert.match(result.snippet, /@page-size-change="resetCursorSize"/);
  assert.doesNotMatch(result.snippet, /v-model:page|<UPagination|<USelect/);
  assert.equal(reviewExtensionUiContract(asExtension(result.snippet), { pattern: 'resource_list' }).valid, true);
});

test('resource_list always renders the heading and never emits count props', () => {
  const result = buildExtensionUiSnippet('resource_list', { headerName: 'Orders', headerDescription: 'All orders' });
  assert.match(result.snippet, /header-name="Orders"/);
  assert.match(result.snippet, /header-description="All orders"/);
  assert.doesNotMatch(result.snippet, /show-record-count|record-count|<UBadge/);
  assert.doesNotThrow(() => validateExtensionCodeLocally(asExtension(result.snippet), { uiPattern: 'resource_list' }));

  const fallback = buildExtensionUiSnippet('resource_list', {});
  assert.match(fallback.snippet, /header-name="Records"/);
});

test('resource_list rejects record rows even when they use the shared non-tabular frame', () => {
  const code = asExtension('<CommonResourceListFrame :loading="pending" :has-items="orders.length > 0" empty-title="No orders"><CommonResourceListItem v-for="order in orders" :key="order.id" :title="order.name" /></CommonResourceListFrame>');
  const review = reviewExtensionUiContract(code, { pattern: 'resource_list' });
  assert.equal(review.valid, false);
  assert.ok(review.issues.some((issue) => issue.rule === 'resource-list-table-required'));
  assert.throws(() => validateExtensionCodeLocally(code, { uiPattern: 'resource_list' }), /resource-list-table-required/);
});

test('DataTable list validation requires data, columns, loading and a header', () => {
  const template = '<DataTable header-name="Orders" :data="orders" :columns="columns" :loading="pending" />';
  for (const prop of ['header-name', 'data', 'columns', 'loading']) {
    const code = asExtension(template.replace(new RegExp(` ?:?${prop}="[^"]*"`), ''));
    assert.equal(reviewExtensionUiContract(code, { pattern: 'resource_list' }).valid, false);
  }
  assert.equal(reviewExtensionUiContract(asExtension(template), { pattern: 'resource_list' }).valid, true);
});

test('DataTable list validation rejects count props', () => {
  for (const prop of [':show-record-count="true"', ':record-count="total"']) {
    const code = asExtension(`<DataTable header-name="Orders" :data="orders" :columns="columns" :loading="pending" ${prop} />`);
    const review = reviewExtensionUiContract(code, { pattern: 'resource_list' });
    assert.equal(review.valid, false);
    assert.ok(review.issues.some((issue) => issue.rule === 'resource-list-table-count-prop'));
  }
});

test('bounded non-paginated lists still use DataTable without a pagination footer', () => {
  const result = buildExtensionUiSnippet('resource_list', { itemsPerPageExpression: '0' });
  assert.match(result.snippet, /<DataTable/);
  assert.doesNotMatch(result.snippet, /<template #footer>|<UPagination/);
});

test('resource_list supports flush Panel bordered=false, syncUrlPage=false, and current bulk-actions contract', () => {
  const result = buildExtensionUiSnippet('resource_list', {
    headerName: 'Logs',
    bordered: false,
    syncUrlPage: false,
    constrained: false,
  });
  assert.match(result.snippet, /:bordered="false"/);
  assert.match(result.snippet, /:sync-url-page="false"/);
  assert.match(result.contract.join(' '), /DataTableBulkActions/);
  assert.match(result.contract.join(' '), /Clear search/);
  assert.doesNotMatch(result.contract.join(' '), /no Clear button and no selected-count text/);
  assert.equal(reviewExtensionUiContract(asExtension(result.snippet), { pattern: 'resource_list' }).valid, true);
});
