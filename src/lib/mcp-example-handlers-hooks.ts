export const handlersHooksExamples = {
    title: 'Custom handlers, pre-hooks, post-hooks, and script macros',
    useWhen: 'Use when writing Enfyra dynamic JavaScript for REST behavior.',
    examples: [
      {
        name: 'Create a route handler with current script fields',
        code: `create_handler({
  routeId: "<route_id>",
  method: "POST",
  scriptLanguage: "javascript",
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>",
  sourceCode: \`const email = @BODY.email
if (!email) @THROW400("Email is required")

return { ok: true, email }\`
})`,
        notes: [
          'Use sourceCode, not logic. The server generates compiledCode.',
          'Call get_enfyra_required_knowledge before saving dynamic code, pass globalRulesAckKey as globalRulesAckKey, and pass dynamicCodeAckKey as knowledgeAckKey.',
          'Use method for one handler, or methods only when the same sourceCode should be saved for multiple methods.',
          'Do not pass name to enfyra_route_handler; one handler is identified by route + method.',
        ],
      },
      {
        name: 'Third-party create endpoint with server-owned identity',
        code: `api_endpoint_workflow({
  path: "/integrations/orders",
  method: "POST",
  anonymousAccess: "private",
  roleName: "user",
  applyAll: true,
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>",
  sourceCode: \`const title = @BODY.title
if (!title) @THROW400("title is required")

const result = await #secure.orders.create({
  data: {
    ...@BODY,
    owner: @USER.id
  },
  fields: ["id", "title", "owner"]
})

const order = result.data?.[0] ?? null
if (!order) @THROW500("Order was not returned after create")
return {
  id: order.id,
  title: order.title,
  owner: order.owner?.id || order.owner
}\`
})`,
        notes: [
          'Custom routes have no main table, so explicit user-facing access uses #secure.orders rather than @REPOS.main.',
          'data: @BODY is valid TypeORM-style repository usage. Put ...@BODY first and server-owned fields afterward so caller input cannot override them.',
          'Custom handlers do not inherit canonical column-rule/Zod middleware; validate the endpoint-specific business payload in the handler.',
          'Replace orders, owner, fields, role, and path only after inspecting live metadata and the intended external contract.',
        ],
      },
      {
        name: 'Third-party scoped update endpoint',
        code: `const found = await #secure.orders.find({
  filter: {
    _and: [
      { id: { _eq: @PARAMS.id } },
      { owner: { id: { _eq: @USER.id } } }
    ]
  },
  fields: ["id", "title", "owner"],
  limit: 1
})

const order = found.data?.[0]
if (!order) @THROW404("Order not found")

const result = await #secure.orders.update({
  id: order.id,
  data: {
    ...@BODY,
    owner: @USER.id
  },
  fields: ["id", "title", "owner"]
})

const updated = result.data?.[0] ?? null
return updated
  ? { id: updated.id, title: updated.title, owner: updated.owner?.id || updated.owner }
  : null`,
        notes: [
          'The scoped lookup proves the current row belongs to the caller before mutation; route permission and secure repository selection do not prove ownership.',
          'The update keeps owner server-controlled instead of allowing @BODY to reassign it.',
          'If ownership can change concurrently, make it immutable or use the transaction/business invariant appropriate to the application.',
        ],
      },
      {
        name: 'Third-party action updates a non-updatable server field',
        code: `const found = await #secure.orders.find({
  filter: {
    _and: [
      { id: { _eq: @PARAMS.id } },
      { owner: { id: { _eq: @USER.id } } }
    ]
  },
  fields: ["id", "status", "owner"],
  limit: 1
})

const order = found.data?.[0]
if (!order) @THROW404("Order not found")
if (order.status !== "pending") @THROW409("Order is not pending")

const result = await #orders.update({
  id: order.id,
  data: { status: "cancelled" },
  fields: ["id", "status"]
})

const updated = result.data?.[0] ?? null
return updated ? { id: updated.id, status: updated.status } : null`,
        notes: [
          'The secure lookup proves caller scope before the privileged mutation.',
          'The trusted write is intentional because status is server-owned and non-updatable through normal CRUD. It writes an exact literal object, never raw @BODY.',
          'Do not change status.isUpdatable to make this action work; that would broaden canonical CRUD for eApp and every other consumer.',
          'Return an explicit response shape and never the raw trusted row.',
        ],
      },
      {
        name: 'Custom register handler',
        code: `const email = @BODY.email
const password = @BODY.password

if (!email || !password) @THROW400("Email and password are required")

const existing = await #enfyra_user.find({
  filter: { email: { _eq: email } },
  limit: 1
})
if (existing.data[0]) @THROW409("Email is already registered")

const result = await #enfyra_user.create({
  data: {
    email,
    password: await @HELPERS.$bcrypt.hash(password)
  }
})

const user = result.data?.[0] ?? null
if (!user) @THROW500("User was not returned after create")
return { id: user.id, email: user.email }`,
        notes: [
          'create/update return { data: [...] }, not a bare row.',
          'The trusted user repository is intentional for registration internals. Shape the response explicitly and never return the raw trusted row.',
          'Use a fixed-status helper such as @THROW404(message), or @THROW.http(statusCode, message?) when the status is dynamic. Both use the generic Enfyra error envelope. For custom error fields, status, and headers, use @THROW.json(body, { statusCode, headers }); ESV writes root success=false and root statusCode equal to the HTTP status, removes error.statusCode, and merges server-owned timestamp, pathname-only path, method, and correlationId into body.error. Use return await @RES.json(...) only for a complete custom success response.',
          'Prefer macros over raw $ctx when a macro exists.',
        ],
      },
      {
        name: 'Workflow handler with relation read and side effects',
        code: `const requestId = @BODY.requestId
if (!requestId) @THROW400("requestId is required")

const found = await #secure.app_requests.find({
  filter: { id: { _eq: requestId } },
  fields: ["id", "title", "status", "requester"],
  deep: {
    requester: { fields: ["id", "email"] }
  },
  limit: 1
})

const request = found.data?.[0]
if (!request) @THROW404("Request not found")
if (request.status !== "pending") @THROW409("Request is not pending")

await #secure.app_requests.update({
  id: request.id,
  data: { status: "approved" }
})

await #app_audit_log.create({
  data: {
    action: "request_approved",
    request: request.id,
    actor: @USER?.id || undefined
  }
})

await #app_notifications.create({
  data: {
    kind: "request_approved",
    recipient: request.requester?.id || request.requester,
    request: request.id,
    isRead: false
  }
})

return { ok: true, id: request.id, status: "approved" }`,
        notes: [
          'This is a shape example, not a table template: replace app_requests/app_audit_log/app_notifications and relation names with live metadata.',
          'In dynamic scripts, top-level fields controls which parent properties appear. When using deep requester, also include requester in top-level fields.',
          'Inside deep.requester.fields, choose fields from the related requester row.',
          'Use #secure.table for user-facing reads and writes so field permissions stay enabled. The audit/notification writes above are trusted internal side effects and must return only the shaped response.',
          'Create/update return { data: [...] }; use result.data?.[0] when the script needs the saved object.',
        ],
      },
      {
        name: 'Find one record by id in a handler',
        code: `const reportId = @BODY.reportId
if (!reportId) @THROW400("reportId is required")

const found = await #secure.app_reports.find({
  filter: { id: { _eq: reportId } },
  fields: ["id", "status", "owner"],
  limit: 1
})

const report = found.data?.[0]
if (!report) @THROW404("Report not found")

return {
  id: report.id,
  status: report.status
}`,
        notes: [
          'Use #secure.table_name with explicit fields and limit:1 for user-facing dynamic-script lookups.',
          'Use id filters when they work in the live runtime, but do not keep retrying @REPOS.<table>.find id filter shapes if a runtime reports undefined SQL bindings.',
          'If primary-key filtering fails in a runtime, pivot to a unique business field, the route main-table context, or a bounded query that you can verify, then update the contract/example for that runtime.',
          'Never return raw trusted repository rows; shape the response explicitly.',
        ],
      },
      {
        name: 'Buffered fetch, preflighted streaming, and bounded package consumption',
        code: `// Buffered JSON/text/ArrayBuffer request: use the bounded helper.
const response = await @HELPERS.$fetch("https://api.example.test/data", {
  method: "GET",
  responseType: "json"
})
return { data: response }

// For a streaming client that must retry a no-byte upstream before commit:
// const upstream = await @PKGS.undici.request(upstreamUrl, requestOptions)
// const guarded = await $ctx.$streams.preflight(upstream.body, {
//   timeoutMs: 15_000
// })
// await @RES.stream(guarded.stream, {
//   statusCode: upstream.statusCode,
//   mimetype: upstream.headers["content-type"],
//   observer: async (fragment, kind) => {
//     // A fragment is not a complete SSE/JSON message; buffer before parsing.
//   }
// })

// For a buffered client that must validate the complete package stream first:
// const upstream = await @PKGS.undici.request(upstreamUrl, requestOptions)
// const text = await $ctx.$streams.readText(upstream.body, {
//   timeoutMs: 60_000,
//   maxBytes: 8 * 1024 * 1024
// })
// return { data: JSON.parse(text) }
`,
        notes: [
          '@HELPERS.$fetch is bounded and buffered; use it for JSON, text, or ArrayBuffer responses only.',
          '$ctx.$streams.preflight pulls the first non-empty raw chunk before response commit and returns a replay stream. Reasoning-only SSE bytes count as activity.',
          'ERR_PACKAGE_STREAM_TIMEOUT and ERR_PACKAGE_STREAM_EMPTY can be caught before commit so application code can issue a new upstream request in the same task. Kernel never retries the request.',
          '$ctx.$streams.readText/readBytes consume without starting a response, default to an 8 MiB raw-byte limit, and honor the enclosing task deadline.',
          '@RES.stream is the HTTP response commit boundary and must be awaited. Do not return another payload after starting it.',
          'observer and transform run after commit; they are not readiness primitives. Their text values are fragments, so buffer message framing before parsing.',
          'Each package body is single-consumer. Never preflight or collect a body and then relay the original body; relay guarded.stream or create a new upstream request.',
          'The sandbox does not expose native fetch/Readable/AbortController as a portable script API.',
          'A Server package must be inspected and both selected package-readable flow and its timeout/error path must pass a non-saving test before the handler is persisted.',
          'Never forward Authorization or other secret-bearing request headers to the client; allowlist response headers and keep provider keys server-side.',
        ],
      },
      {
        name: 'Canonical route pre-hook RLS filter merge',
        code: `const incoming = @QUERY.filter || {}
const scope = {
  memberships: {
    member: { id: { _eq: @USER.id } }
  }
}

@QUERY.filter = Object.keys(incoming).length
  ? { _and: [incoming, scope] }
  : scope`,
        notes: [
          '@QUERY.filter is initialized as an object for REST pre-hooks.',
          'Mutate @QUERY.filter before canonical CRUD runs.',
          'This policy affects every consumer of the canonical route, including eApp. Use a separate custom endpoint handler when the scope is third-party-only.',
          'Do not override @QUERY.fields, @QUERY.deep, @QUERY.sort, @QUERY.limit, @QUERY.page, @QUERY.meta, or debugMode in RLS; keep projection and pagination client-owned. Grouped analytics are a separate repository.aggregate call.',
        ],
      },
      {
        name: 'Split hook layers instead of one god script',
        code: `create_pre_hook({
  routeId: "<canonical_orders_route_id>",
  name: "scope_orders_to_current_user",
  methods: ["GET"],
  priority: -20,
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>",
  sourceCode: \`const incoming = @QUERY.filter || {}
const scope = { owner: { id: { _eq: @USER.id } } }
@QUERY.filter = Object.keys(incoming).length
  ? { _and: [incoming, scope] }
  : scope\`
})

create_handler({
  routeId: "<custom_order_action_route_id>",
  method: "POST",
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>",
  sourceCode: \`const title = @BODY.title
if (!title) @THROW400("title is required")

const result = await #secure.orders.create({
  data: { ...@BODY, owner: @USER.id },
  fields: ["id", "title", "owner"]
})
const order = result.data?.[0]
if (!order) @THROW500("Order was not returned after create")
return { id: order.id, title: order.title, owner: order.owner?.id || order.owner }\`
})

create_post_hook({
  routeId: "<canonical_orders_route_id>",
  name: "add_display_title",
  methods: ["GET"],
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>",
  sourceCode: \`if (@ERROR) {
  @LOGS("Orders read failed", @ERROR.message)
  return
}
const payload = @DATA
const rows = Array.isArray(payload?.data) ? payload.data : [payload]
for (const row of rows) {
  if (row) row.displayTitle = row.title || String(row.id)
}
return payload\`
})`,
        notes: [
          'This is a layering pattern, not a copy-paste table contract: inspect the real route, methods, columns, and ownership relation first.',
          'The pre-hook owns canonical shared row scope. An early return skips only that hook; throw to stop the request before the handler. Post-hooks still observe ordinary pre-hook/handler errors through @ERROR. Keep endpoint-specific validation and writes in the handler.',
          'When hooks share a decision, assign explicit method scopes and distinct priorities, initialize @SHARE in the earliest hook, refine it only in matching later hooks and consume it in the handler. Unrelated hooks return immediately.',
          'The post-hook owns response-only or best-effort work. It can observe @ERROR; post-hook failures are isolated, so required delivery belongs in a flow or the synchronous handler boundary.',
          'Put rate limits/IP allow-deny in Guard Engine, deterministic body checks in column rules, and field visibility in field permissions instead of adding more script code.',
          'Do not duplicate one invariant in all three scripts. If two checks remain for defense-in-depth, document that they protect different boundaries.',
        ],
      },
      {
        name: 'Encrypted field table definition',
        code: `create_tables({
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  items: [
    {
      name: "integrations",
      columns: [
        { name: "name", type: "varchar", isNullable: false },
        {
          name: "api_token",
          type: "varchar",
          isNullable: false,
          isPublished: false,
          isEncrypted: true
        }
      ]
    }
  ]
})`,
        notes: [
          'Use isEncrypted=true for values that must be encrypted at rest.',
          'Scripts and REST callers read and write plaintext values; Enfyra encrypts on write and decrypts after select.',
          'Set isPublished=false for secret fields that should not be exposed by default.',
          'isEncrypted does not imply immutability; add isUpdatable=false separately only when the value must not change.',
          'Do not generate manual $encrypt hooks or accept caller-supplied enc:v1: ciphertext for normal app data.',
          'Encrypted fields cannot be filtered or sorted.',
        ],
      },
      {
        name: 'Pre-hook strips protected body fields silently',
        code: `create_pre_hook({
  routeId: "<enfyra_user_patch_route_id>",
  name: "strip_email_verification_fields",
  methods: ["PATCH"],
  priority: -10,
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>",
  code: \`delete @BODY.emailVerifiedAt
delete @BODY.emailVerificationStatus
delete @BODY.emailVerificationSentAt\`
})`,
        notes: [
          'Use this pattern when clients may send protected user fields through /me or enfyra_user PATCH.',
          'Strip fields instead of throwing when the product wants a permissive client contract with server-owned fields.',
          'Use native macros such as @BODY instead of raw $ctx when a macro exists.',
        ],
      },
      {
        name: 'Attach an existing hook to available route methods',
        code: `attach_route_hook({
  hookType: "pre",
  hookId: "<inspected_hook_id>",
  routeId: "<inspected_parent_route_id>",
  methods: ["GET"],
  mode: "merge",
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>"
})`,
        notes: [
          'Read dynamic-code required knowledge and inspect the route/hook first. These are internal operations: discover the exact name and execute through the public enfyra gateway.',
          'create_pre_hook/create_post_hook creates AND attaches a new hook in one call; do not attach it again. Use attach_route_hook only for an existing hook.',
          'The tool resolves canonical routeMethodConfigs and verifies both binding directions. Do not patch route.preHooks/postHooks or guess method-config ids.',
          'merge preserves existing canonical methods; replace intentionally sets the exact method scope. Source, priority and enabled state stay unchanged. Global/system hooks and cross-route moves are rejected.',
          'Saved attachment is not runtime proof. Test the composed route with test_rest_endpoint; an isolated admin script test cannot prove wiring.',
        ],
      },
      {
        name: 'Post-hook response shaping',
        code: `create_post_hook({
  routeId: "<route_id>",
  name: "shape_display_title",
  methods: ["GET"],
  priority: 0,
  globalRulesAckKey: "<globalRulesAckKey from get_enfyra_required_knowledge>",
  knowledgeAckKey: "<dynamicCodeAckKey from get_enfyra_required_knowledge>",
  sourceCode: \`if (@ERROR) {
  @LOGS("Request failed", @ERROR.message)
  return
}

const row = Array.isArray(@DATA?.data) ? @DATA.data[0] : @DATA
if (row) {
  row.displayTitle = row.title || row.email || String(row.id)
}

return @DATA\`
})`,
        notes: [
          'MCP hook tools accept sourceCode as the inline tool argument, then persist sourceCode/scriptLanguage to Enfyra.',
          'Post-hooks run after success and error paths.',
          'Return non-undefined only when replacing the response body.',
        ],
      },
    ],
  };
