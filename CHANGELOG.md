# Changelog

## [0.24.0] - 2026-12-28

Shared core `@westyx-nexus/sdk-internal` `0.25.0`. Both packages share the version (`@westyx-nexus/openfeature-provider-react` requires `@westyx-nexus/sdk-react` `>=0.24.0`).

### Added
- Transport sync error observability: `useNexusLastSyncError()`, `useNexusConnectionState()`, and re-exported `NexusConnectionState` (`'online' | 'offline' | 'degraded'`). Note: an unreachable dev-session broker in a keyless dev session raises `NexusDevSessionError` (recorded as a halt / `'degraded'`), and plain 429/4xx refusals also report `'degraded'`.

### Changed
- Transport and oversized-response sync failures now notify `subscribe()` listeners.
- Read-driven refreshes wait during transport retry backoff (`syncRetryAfter`) and for 5 minutes after an oversized response.

### Fixed
- `sameValue()` now treats distinct `Error` instances as unequal so consecutive distinct sync errors trigger re-renders for `useNexusLastSyncError()`.

## [0.23.0] - 2026-12-23

Shared core `@westyx-nexus/sdk-internal` `0.24.0`.

### Added
- Keyless developer sessions accept the relative `/__westyx/api` endpoint, for `westyx dev run` against a `wxnet`-tunneled Nexus instance.

## [0.22.3] - 2026-12-10

### Changed
- Publish to npmjs.com through OIDC Trusted Publishing; no runtime changes.

## [0.22.2] - 2026-12-03

### Fixed
- `useNexus()` and the hooks built on it now throw the exported `NexusNotInitializedError` (a `NexusError`) instead of a plain `Error` when called outside `<NexusProvider>`.

## [0.22.1] - 2026-11-30

### Changed
- Migrated repository to GitHub (`westyxdev/nexus-sdk-react`) and published `@westyx-nexus/sdk-react` and `@westyx-nexus/openfeature-provider-react` to npmjs.com.

## [0.22.0] - 2026-11-28

### Added
- Reactive `useNexusQuarantinedUntil` hook.

## [0.21.2] - 2026-11-27

Shared core `sdk-internal` `0.22.3` (final tagged release). Both packages share the version.

### Changed
- Re-sync vendored shared core from tagged `@westyx-nexus/sdk-internal` `v0.22.3`.

## [0.21.1] - 2026-11-27

Shared core `sdk-internal` `0.22.3`. Both packages share the version.

### Added
- Send `X-Nexus-SDK: react/<version>` telemetry header on `/v1/sync`, `/v1/flags/evaluate-ab`, and `/v1/stream` requests.

## [0.21.0] - 2026-11-25

Shared core `sdk-internal` `0.22.2`. Both packages share the version.

### Breaking

- `http:` is accepted only for loopback hosts (`localhost`, `*.localhost`, `127.0.0.0/8`, `[::1]`),
  and the keyless developer session only on a loopback origin.
- Config values are deeply frozen: mutating an object or array from `useConfig` / `getConfig` throws
  a `TypeError` in strict mode.
- `@westyx-nexus/openfeature-provider-react`: `@openfeature/web-sdk` is a peer dependency, `^1.10.0`
  (the first release whose core enforces `domainScoped`); `@westyx-nexus/sdk-react` `>=0.21.0`.
- The OpenFeature provider reports `FLAG_NOT_FOUND` with reason `ERROR`, and every successful
  resolution as `STALE` while the client is degraded.

### Added

- `useNexusDegraded()`, `useNexusHaltReason()` and `useNexusSyncErrors()`; the `NexusHaltReason` and
  `NexusSyncError` types.
- `useEvaluateAB()` accepts an `AbortSignal` as its fourth argument.
- `NexusClient.create(config, signal?)`: aborting the signal cancels the developer-session fetch and
  the initial sync.
- OpenFeature provider: `domainScoped`, `Stale` / `Ready` events that follow the client's degraded
  state, and `ConfigurationChanged` once per snapshot revision, after the targeted values are in
  place.

### Fixed

- An object or array config holding an integer above 2^53 no longer crashes the render
  (`Do not know how to serialize a BigInt`); value equality is structural and key-order independent.
- `NexusProvider` aborts its bootstrap on unmount, under Strict Mode and when the configuration
  changes, and never hands its children a client closed under React 19 `<Activity mode="hidden">`.
- A `null`, non-object or array `config` fails with `NexusConfigError` and makes no request.
- The provider's configuration signature never throws during render, tells `NaN`, `Infinity` and
  `undefined` apart, keeps an inline `sseReconnectCooldown` array stable, and digests the API key
  into 64 bits.
- `useEvaluateAB()` makes no request for an already-aborted signal or after its component unmounted.
- The freshening timer ignores a clock stepped back and is clamped to the 32-bit timer limit.
- OpenFeature provider: targeted answers match the targeting key and the string attributes they were
  fetched for, `onContextChange` returns nothing when no fetch is needed, and `onClose()` aborts an
  in-flight `evaluate-ab`.
- From the shared core: background sync and the stream halt on 401, 404, 410, 423 and non-disabled
  403 (one attempt per five minutes), bounded body reads, clamped quarantine windows,
  `credentials: 'omit'` on every request, strict payload validation, backend v0.4.1 typed config
  values and `service_kind`.

### Changed

- CI: both publishes need every check, a Trivy job (HIGH/CRITICAL, dev dependencies included) and,
  for the bridge, a peer-floor job; Vitest 4 and jsdom 29.

## [0.20.0] - 2026-11-19

- **HTTP 423 `service_locked`:** exports `NexusServiceLockedError` and `FALLBACK_REASON_SERVICE_LOCKED`; stops SSE reconnects immediately and halts background sync retries until an explicit sync succeeds.
- **OpenFeature provider:** suppresses repeated `evaluate-ab` requests while the service is locked down, serving the cached snapshot as `STALE`.

## [v0.19.2] - 2026-11-12

### Fixed

- While the environment is switched off, the OpenFeature provider stops calling `evaluate-ab`: a 403
  `environment_disabled` keeps the targeted values it already had, logs one warning, and holds every
  further request - for any identity - for the `addonSuppressionMs` window; a successful evaluation
  clears it. It sent a new request for every new identity or context (shared core `0.20.1`).

### Changed

- CI images pinned to patch tags; the default image is Node 26.
- `@westyx-nexus/openfeature-provider-react` requires `@westyx-nexus/sdk-react` `>=0.19.2`

## [v0.19.1] - 2026-11-11

### Fixed

- While the live stream is down, the client refreshes on the TTL with no component rendering:
  `connectStream()` starts a freshening timer that reads the cache once the snapshot reaches the TTL,
  and `close()` stops it. Previously an idle page waited for a render.

### Added

- `NexusClient.ttlMs`, the resolved cache lifetime
- `@westyx-nexus/openfeature-provider-react` requires `@westyx-nexus/sdk-react` `>=0.19.1`

## [v0.19.0] - 2026-11-11

### Added

- `NexusEnvironmentDisabledError` for HTTP 403 `environment_disabled`; while it holds, the refresh
  waits five minutes between attempts and the stream moves to the polling schedule with
  `onFallback('environment-disabled')` (`FALLBACK_REASON_ENVIRONMENT_DISABLED`), counting no failure
- `NexusApiError` with `status` and `code` for any status with no dedicated class
- The `client ready` log record carries `config_keys` and `flag_keys` (names, never values)
- CI runs the suite on Node 20, 22, 24 and 26

### Changed

- A 403 outside AB evaluation, and any other unmapped non-5xx status, throws `NexusApiError` instead
  of a plain `NexusError`
- `@westyx-nexus/openfeature-provider-react` requires `@westyx-nexus/sdk-react` `>=0.19.0`

## [v0.18.0] - 2026-10-21

### Fixed

- The build starts with `'use client'`, so `NexusProvider` and the hooks can be imported from a
  React Server Component; `next build` failed with `createContext is not a function`

### Changed

- `@westyx-nexus/openfeature-provider-react` requires `@westyx-nexus/sdk-react` `>=0.18.0`

## [v0.17.0] - 2026-10-02

### Added

- A configuration with neither `baseUrl` nor `apiKey` uses the developer session `westyx dev run`
  serves at `/__westyx/session`
- `NexusDevSessionError`

### Changed

- `baseUrl` and `apiKey` are optional together; exactly one of them is still a `NexusConfigError`

## [v0.16.0] - 2026-08-30

### Removed

- **Breaking: `getSecret()` removed**, along with `NexusPublicKeyError` and
  `NexusSecretNotFoundError`. This SDK only ever holds a public key, and the backend
  never sends a secret to one, so the method could only ever throw. Configs and
  flags are unaffected; secrets belong in a backend SDK.

## [v0.15.0] - 2026-08-11

Shared browser core `v0.17.0`. Two changes to how the live stream behaves when it
cannot be established.

### Added

- **A stream that never connects is announced once.** A client that gives up before
  its first successful connection reports it through the configured logger, or on
  `console.warn` when no logger was supplied. Reads keep succeeding on the TTL and
  the default logger discards every level, so this state previously left no trace:
  the component tree looked healthy and its values never changed. A connection lost
  *after* connecting is not announced this way - `useNexusStreamStatus()` and the
  stream observer report that.

### Changed

- **The OpenFeature provider moves to `v0.15.0`**, with its peer range on this
  package raised to `>=0.15.0`. A provider paired with an older SDK would resolve
  a client that does not report an unestablished stream.
- **The stream request sends only the API key and `Accept`.** It also sent
  `Cache-Control: no-cache`, which is not a CORS-safelisted request header, so a
  browser sends it only when the deployment's `Access-Control-Allow-Headers` names
  it - while the response's own `Cache-Control: no-cache` is what keeps the stream
  uncached. One fewer name a CORS configuration has to allow, and no change to what
  the server does.

## [v0.14.0] - 2026-08-11

The round-3 audit of this SDK. No API changes; a type-level fix on the React major
the peer range promises, one re-render removed, and three documentation surfaces
corrected.

### Fixed

- **The package type-checks under React 18's types.** `useRef<Set<AbortController>>(null)`
  gives a readonly `current` under `@types/react@18` and a mutable one under 19, so
  two assignments in `useEvaluateAB` were type errors for anyone on the floor the peer
  range promises. Runtime behaviour was unaffected. The matrix now runs the compiler
  in each leg as well as the test suite, which strips types.
- **An object- or array-valued config no longer re-renders its consumers on a sync
  that changed nothing.** Each sync parses a fresh snapshot, so the value's identity
  changed while its contents did not, and `useSyncExternalStore` compares with
  `Object.is`. The last committed value is held and returned again when the new one is
  equal by value; it is written from an effect, never during render.
- **The API key is no longer stringified into React state.** The provider's
  configuration signature - which a component inspector displays - carries a short
  digest of the key rather than the key. It is a public `wxp_` key that the bundle
  already contains, so nothing was exposed that a visitor could not read; a
  credential does not belong in component state regardless.

### Changed

- **The documentation says what the package does on a server.** `NexusProvider`
  creates its client in an effect, which a server render does not run, so a server
  render produces `loadingFallback`: no sync, no read, no connection. The README, both
  wiki pages and the public documentation said the opposite.
- The bridge and the build scripts are inside the linter's scope, and the bridge
  compiles under the SDK's own strict compiler settings rather than a weaker set.
- Coverage is measured at 97.02 % of statements and 100 % of functions, and the
  thresholds move with it.

## [v0.13.0] - 2026-08-06

A numeric-exactness fix in the OpenFeature bridge; the SDK package is unchanged
apart from the version.

### Changed

- **An object or array evaluation carries an integer beyond `Number.MAX_SAFE_INTEGER`
  as its exact decimal string.** The client decodes such an integer losslessly as a
  `bigint`, and OpenFeature's `JsonValue` has no `bigint` member, so a resolved value
  holding one threw from `JSON.stringify`. Inside a composite resolution the field is
  now the string of its digits - at any depth, in objects and arrays alike; parse it
  with `BigInt(value)` where the magnitude matters. Everything else is untouched:
  ordinary numbers stay numbers, and a config without such an integer resolves to the
  identical object as before. The scalar number resolution still answers
  `TYPE_MISMATCH` for the same value, deliberately - there the caller asked for a
  `number` and cannot have one exactly, while the object exists and failing the whole
  structure over one field would lose the rest of it.

## [v0.12.1] - 2026-08-04

A targeting fix in the OpenFeature bridge, and the accessor the bridge needs to
make it.

### Fixed

- **The bridge no longer re-fetches targeted values, or announces a configuration
  change, for a client notification that changed no configuration.** `subscribe`
  fires for everything observable - a stream state transition, a 304, the billing
  and quarantine flags - as a status indicator needs. The bridge acted on all of
  them, so every stream connect, reconnect and fall-back-to-polling cost one
  `evaluate-ab` round trip per user and re-rendered every component bound to a flag,
  for a change that had not happened.
- **`TargetingStore.clear()` now voids a refresh that was requested but has not yet
  issued its request**, so a provider closed immediately after triggering one holds
  no identity afterwards. The refresh runs its request from a microtask, so the clear
  landed first and the run then wrote a targeting key into a store that had just been
  emptied.

### Added

- `NexusClient.snapshotRevision` - how many times the snapshot's *contents* have been
  replaced. `subscribe` cannot answer whether the configuration changed, and this is
  what distinguishes that from a stream state transition or a 304.
- `@westyx-nexus/openfeature-provider-react` now exports `NexusProviderOptions`, so a caller can name the type of
  the options object it passes.

### Changed

- The bridge's `require` and `import` conditions in the export map name their own type
  entry points, so types resolve correctly for a CommonJS consumer. `engines.node`
  and `sideEffects` are declared, and the published package shape is checked in CI.
- The bridge's peer range on this SDK is `>=0.12.1`: it reads `snapshotRevision`,
  which earlier versions do not carry. A CI job now asserts that the peer floor is the
  version being released.
- The bridge's targeting store and provider options are compiled in from the
  repository where they are written and tested, rather than kept as a copy here. Four
  provider packages resolve one contract against that store; three of them held
  byte-identical hand-kept copies with nothing checking that they stayed identical.

## [v0.12.0] - 2026-08-03

Per-user targeting in the OpenFeature provider, and a set of resolution fixes in
it. The SDK itself gains the two accessors the provider needed.

### Added

- **Per-user targeting in `@westyx-nexus/openfeature-provider-react`.** When the
  evaluation context carries a `targetingKey`, a boolean evaluation answers with
  the flag's value for that user - AB tests, cohort rules and percentage rollouts
  apply - and reports `TARGETING_MATCH`. The provider fetches when the context
  changes and when the client reports a configuration change, so an evaluation
  stays a synchronous local read; one round trip covers every flag in the
  snapshot. An evaluation with no targeting key is unchanged.
- `NexusProviderOptions` for the provider: `logger` (where its diagnostics go) and
  `addonSuppressionMs` (how long it stops asking after the service reports the AB
  Testing add-on inactive).
- `NexusClient.hasFlag(key)` - whether the service defines a flag at all, which
  `getFlag` cannot express, and `NexusClient.getFlagKeys()` - every flag key in the
  current snapshot.

### Changed

- **Breaking:** `evaluateAB()` and `useEvaluateAB()` take `Record<string, string>`
  attributes rather than `Record<string, unknown>`. The endpoint's request type has
  always been string-to-string and answers anything else with a 400, so a call
  passing a number or a boolean was already failing at runtime; it is now a compile
  error.
- The provider's peer range on this SDK is `>=0.12.0`, because it uses the two new
  accessors.

### Fixed

- An error resolution reports `DEFAULT` for a missing key and `ERROR` for a type
  mismatch, and carries a message. All six error paths returned `STATIC` alongside
  the error code, so a consumer switching on `reason` saw a successful static
  resolution and treated the default value as a configured one.
- A boolean evaluation of a flag the service does not define reports `DEFAULT` with
  `FLAG_NOT_FOUND` instead of the caller's default with a `STATIC` reason, which was
  indistinguishable from a flag that exists and is off.
- Every scalar resolution carries `variant` - the string form of the value, `true`
  and `false` in lowercase - which the boolean, string and number paths did not.
- A number resolution rejects a value that is not a number with `TYPE_MISMATCH`. A
  boolean, a numeric string, an empty string and an empty array were converted:
  `Number(true)` is 1 and `Number("")` and `Number([])` are both 0, so a
  confident-looking value came back as a successful resolution.
- A config value of JSON `null` is reported as `FLAG_NOT_FOUND` rather than
  converted to 0 by the number path.
- A config integer above 2^53 - decoded as a `bigint`, losslessly - is reported as
  `TYPE_MISMATCH` on a number resolution rather than rounded into a `number`.
- A type mismatch names the type that arrived, so the message is actionable without
  opening the configuration.

## [v0.11.0] - 2026-07-30

Rebuilt on a core shared with the Angular and Vue SDKs. The core is compiled into
this package, so installation is unchanged: one package, one registry.

### Added

- `useNexusStreamStatus()` reports `{ connected, state }` and re-renders on every
  stream transition; `useNexusBillingOverdue()` re-renders when the billing state
  changes.
- `requestTimeoutMs`, `streamConnectTimeoutMs` and `streamIdleTimeoutMs` options.
- `NexusConfigError`, `NexusResponseTooLargeError` and `NexusClosedError`.
- `NexusClient.close()`, which is final: it releases the stream, every timer and
  every listener.

### Changed

- Value hooks are built on `useSyncExternalStore`, which prevents tearing across a
  concurrent render.
- Configuration is validated once at construction. `ttlMs: 0` and an empty
  `sseReconnectCooldown` array are rejected rather than coerced into a zero delay.
- `NexusLogger` methods take `(message, fields?)`; values travel in `fields`. A
  `warn` level was added.
- `useNexusSyncedAt()` returns epoch milliseconds rather than a `Date`.
- Reconnection backoff is jittered.
- Tested against React 18 and 19, on Node 20, 22 and 24.

### Removed

- `useSecret()`. A browser client holds a public key, so it could only return
  `undefined`.

### Fixed

- Every HTTP request carries a deadline. A request that never settles no longer
  holds the in-flight guard, which previously stopped background refresh for the
  life of the page.
- Refreshes are coalesced and ordered. Concurrent triggers share one request, and
  a slow response is never applied over a newer snapshot.
- A successful sync clears the billing state, including a `304 Not Modified`.
- Integers above 2^53 are decoded losslessly as `bigint`. Values of that size were
  previously rounded; check any config value holding an id, an amount in minor
  units, or a nanosecond timestamp.
- Teardown releases the retry timer of a failed sync along with the stream.
- The response body is bounded; exceeding the cap raises
  `NexusResponseTooLargeError` rather than parsing a truncated document.
- HTTP 429 is handled identically on every endpoint, including `evaluate-ab`,
  honouring `Retry-After` and quarantine windows.
- The stream carries a connect deadline and a liveness deadline that every
  received byte resets.

### Security

- A public key (`wxp_`) is required; any other key is rejected at construction,
  and the rejection message carries the key's prefix rather than its material.
- Requests are issued with `redirect: 'error'`, so a credential-bearing request is
  never replayed against an endpoint the caller did not address.

## [v0.10.0] - 2026-07-05

- Version alignment across the Westyx Nexus SDK suite.

## [v0.8.0] - 2026-06-16

### Added
- `openfeature/` sub-package (`@westyx-nexus/openfeature-provider-react`): OpenFeature bridge provider wrapping an existing `NexusClient`. Emits `ConfigurationChanged` on every cache update. Boolean evaluations delegate to `getFlag()`; string/number/object evaluations delegate to `getConfig()` with `FLAG_NOT_FOUND` / `TYPE_MISMATCH` error codes.

## [v0.4.1] - 2026-06-03

### Security
- Response bodies are no longer embedded in exception messages. `evaluateAB` and `fetchSnapshot` error paths now report HTTP status codes only.
- `NexusServerError` message no longer includes the server response body snippet. Constructor simplified to `NexusServerError(status)`.
- Secret-key rejection now throws `NexusError` (was plain `Error`), consistent with the typed error hierarchy.

### Changed
- **SSE streaming switched from `EventSource` to `fetch`-based streaming.** The API key is now sent as `X-Nexus-API-Key` header; it no longer appears in the stream URL as `?key=`. This removes the key from server access logs and browser history.
- `baseUrl` is now normalised to `protocol + host` only. Any path, query, or fragment in the supplied URL is stripped.
- CI: test stage added (`npm test` runs on every MR and `main` push). Trigger regex hardened with `$` end anchor. Main-branch ancestry check on publish.

### Fixed
- `NexusSecretNotFoundError` message now truncates the key to 128 characters.

## [v0.4.0] - 2026-05-28

### Changed
- All API path prefixes changed from `/api/v1/` to `/v1/` (`/v1/sync`, `/v1/stream`, `/v1/flags/evaluate-ab`).
- `ConfigEntry` internal interface no longer includes `is_public` - public/private filtering is handled server-side.

### Added
- `NexusQuarantinedError` - thrown by `sync()` when the server returns HTTP 429 with `{"error":"quarantined"}` body. Carries `reason: string` and `expiresAt: Date`.
- `onQuarantined(reason, expiresAt)` callback on `NexusStreamObserver` - fires on quarantine 429 for both sync and SSE pre-flight responses.
- Quarantine guard in `ensureFresh()` - background sync is paused while `Date.now() < expiresAt` after a quarantine response.
- SSE pre-flight now detects quarantine 429 separately from rate-limit 429 - emits `onQuarantined` instead of `onFallback(FALLBACK_REASON_RATE_LIMITED)` and schedules reconnect at `expiresAt` (minimum 5 s).

## [v0.3.1] - 2026-05-12

### Added
- 5xx sync responses now retry with exponential backoff (1 to 30 s) and emit `FALLBACK_REASON_TRANSPORT` instead of failing silently.
- 429 responses on the SSE stream pre-flight now emit `FALLBACK_REASON_RATE_LIMITED` with `Retry-After`-honoring reconnect (clamped 5-300 s).

### Changed
- `FALLBACK_REASON_TRANSPORT` is now exported alongside `FALLBACK_REASON_MAX_ERRORS` and `FALLBACK_REASON_RATE_LIMITED`.
