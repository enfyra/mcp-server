export const oauthSetupExamples = {
    title: 'OAuth provider setup',
    useWhen: 'Use only after the third app follows the connect contract and the user is ready to supply Google, Facebook, or GitHub client credentials.',
    examples: [
      {
        name: 'Configure the provider and hand off its callback',
        code: `setup_oauth_provider({
  provider: "google",
  clientId: "<user-supplied-client-id>",
  clientSecret: "<user-supplied-client-secret>",
  appConnectionVerified: true,
  globalRulesAckKey: "<globalRulesAckKey>",
})`,
        notes: [
          'Connect the third app before asking for provider credentials. Load category=connect, inspect its framework, and verify the proxy, OAuth start action, cookieBridgePrefix, and /me flow first.',
          'After the connection is verified, stop and ask the user to supply provider, clientId, and clientSecret. Never read or reuse stored credential values, never infer credentials, and never ask the user for a callback URI.',
          'Do not present callbackUri or ask the user to configure the provider console before setup_oauth_provider returns its receipt. If credentials are missing, ask only for clientId and clientSecret and stop.',
          'appConnectionVerified=true is required and may be sent only after that app connection check.',
          'setup_oauth_provider derives callbackUri from the connected Enfyra API target, upserts enfyra_oauth_config, enables autoSetCookies, verifies runtime activation, and returns no credentials.',
          'The receipt has setupComplete=false. Present providerConsole.value exactly as returned, ask the user to add it to providerConsole.field, then stop and wait for confirmation.',
          'After confirmation, verify the external app Auth Origin, then use the OAuth button in the already connected app and verify /me before reporting setup success.',
        ],
      },
      {
        name: 'Provider console handoff',
        code: `// Use the successful setup_oauth_provider receipt.
const callback = result.callbackUri

// Google: Authorized redirect URIs
// Facebook: Valid OAuth Redirect URIs
// GitHub: Authorization callback URL`,
        notes: [
          'The provider callback is an Enfyra API URL, not the third-app return page.',
          'If runtimeProviderActive is false, resolve verification before sending the user to the provider console.',
          'Neither /auth/providers nor an existing linked OAuth account proves the provider console callback or current credentials work; complete a real browser login after confirmation.',
          'Never echo clientId or clientSecret in the handoff.',
        ],
      },
      {
        name: 'Register a trusted Auth Origin',
        code: `ensure_auth_origin({ origin: "https://dashboard.example.com" })`,
        notes: [
          'Confirm the Enfyra target and load required knowledge first. Use the exact user-approved origin of the browser app that receives the login redirect, not the proxy upstream, provider-console callback, or a URL with a path.',
          'For full OAuth setup, do this after provider-console confirmation and before testing the app login. For an Auth Origins-only request, use this operation directly; no OAuth credentials or CORS change is needed.',
          'An enabled match is unchanged. Set reenable=true only if the user explicitly authorized restoring trust to a disabled origin. The receipt verifies saved metadata, not browser login.',
        ],
      },
      {
        name: 'Transactional OAuth lifecycle source',
        code: `if (@DATA.oauth.event === 'user_created') {
  await @REPOS.enfyra_user.update({
    id: @USER.id,
    data: {
      name: @DATA.oauth.profile.name,
      avatar: @DATA.oauth.profile.avatarUrl,
    },
  })
}`,
        notes: [
          'This example assumes non-system name and avatar columns exist on enfyra_user. Inspect the live schema before using those fields.',
          'The same source runs for user_created and login across both browser OAuth callbacks and native POST /auth/google/id-token logins. @USER is persisted; @DATA.oauth.profile is provider-independent and claims contains provider-specific extras.',
          'For native ID-token logins, @DATA.oauth.token.type is "id_token" and @DATA.oauth.accessToken is "".',
          'Do not return a value. Repository mutations share the server-owned OAuth transaction and roll back when the script throws.',
          'Use update_script_source only after locating and inspecting the exact enfyra_oauth_config record and acknowledging dynamic-code knowledge.',
          'Never log @DATA.oauth.accessToken. Direct fetch, storage, cache, socket, and flow-trigger effects are not rolled back.',
        ],
      },
      {
        name: 'Native mobile Google ID-token sign-in',
        code: `// Mobile app (Android Credential Manager / iOS Google Sign-In)
// Configure GetGoogleIdOption / GIDSignIn with serverClientId = the Web clientId stored in enfyra_oauth_config.
const res = await fetch("https://your-enfyra-api/auth/google/id-token", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    idToken: googleIdToken,
    nonce: optionalExpectedNonce, // exact string passed to Google Sign-In if used
  }),
});
const { accessToken, refreshToken, expTime, loginProvider } = await res.json();

// Authenticate subsequent API calls with Authorization: Bearer <accessToken>
// and rotate expired sessions with POST /auth/refresh-token.`,
        notes: [
          'Enfyra verifies the RS256 signature against Google JWKS, checks iss, aud === enfyra_oauth_config.clientId, exp, email_verified === true, and optional exact nonce.',
          'Reuse the existing Web OAuth clientId in enfyra_oauth_config as serverClientId on mobile. In Google Cloud Console, add an Android (package name + SHA-1) or iOS (bundle ID) OAuth Client ID inside the same Google Cloud Project—no clientSecret in the mobile app and no extra Enfyra schema columns.',
          'The endpoint executes the exact same transactional findOrCreateUser (preserving the 409 no-auto-link conflict check), enfyra_oauth_config.sourceCode lifecycle script (for example default role assignment), session creation, and role-cache priming as browser OAuth.',
          'Native ID-token login does not use browser redirects or Auth Origins. Keep the browser OAuth flow (GET /auth/google?redirect=...) as a fallback on devices without Google Play Services.',
        ],
      },
    ],
  };
