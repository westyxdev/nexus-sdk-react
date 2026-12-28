import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  NexusClosedError,
  type NexusConnectionState,
  type NexusHaltReason,
  type NexusStreamState,
  type NexusSyncError,
} from './core';
import { configSignature } from './config-signature';
import { sameValue } from './equality';
import { NexusClient, type NexusConfig } from './nexus-client';
import { NexusNotInitializedError } from './nexus-errors';

// ── Context ───────────────────────────────────────────────────────────────────

const NexusContext = createContext<NexusClient | null>(null);

// ── Provider status ───────────────────────────────────────────────────────────

/** The provider's initialisation state. */
export type NexusProviderStatus =
  | { status: 'loading' }
  | { status: 'ready'; client: NexusClient }
  | { status: 'error'; error: Error };

export interface NexusProviderProps {
  /** Client configuration. */
  readonly config: NexusConfig;
  /** Children, rendered once the initial sync has completed. */
  readonly children?: ReactNode;
  /** Rendered while the initial sync is in flight. Defaults to nothing. */
  readonly loadingFallback?: ReactNode;
  /**
   * Rendered if the initial sync fails. When absent the error is re-thrown so a
   * React error boundary can handle it.
   */
  readonly onError?: (error: Error) => ReactNode;
}

/**
 * Creates the Nexus client and provides it to the component tree.
 *
 * The initial sync blocks rendering of `children`: `loadingFallback` shows until
 * the cache is populated, so a component never reads a default value it will
 * immediately re-render away from.
 *
 * The provider owns the client. On unmount it closes it, which releases the
 * event stream, every pending timer and every listener, the retry timer of a
 * failed sync included.
 *
 * The client is created in an effect, so nothing is created and no value is read
 * during a server render: this package is client-only, and a server render
 * produces `loadingFallback`.
 *
 * @example
 * ```tsx
 * export function App() {
 *   return (
 *     <NexusProvider
 *       config={{ baseUrl: 'https://blue-ocean-a5rx7.westyx.dev', apiKey: 'wxp_...' }}
 *       loadingFallback={<Spinner />}
 *       onError={(err) => <ConfigError error={err} />}
 *     >
 *       <Router />
 *     </NexusProvider>
 *   );
 * }
 * ```
 */
export function NexusProvider({
  config,
  children,
  loadingFallback = null,
  onError,
}: NexusProviderProps) {
  const [state, setState] = useState<NexusProviderStatus>({ status: 'loading' });
  const signature = configSignature(config);
  const [activeSignature, setActiveSignature] = useState(signature);

  // Adjusting state during render is React's own answer to "a prop changed, so
  // the derived state is stale". Doing it in the effect instead would render
  // the previous client's values once before the reset landed.
  if (activeSignature !== signature) {
    setActiveSignature(signature);
    setState({ status: 'loading' });
  }

  useEffect(() => {
    const controller = new AbortController();
    let created: NexusClient | null = null;

    NexusClient.create(config, controller.signal)
      .then((client) => {
        // Strict Mode runs the effect, tears it down, and runs it again. A client
        // that lands after its own teardown is closed rather than left holding a
        // stream nothing will ever close.
        if (controller.signal.aborted) {
          client.close();
          return;
        }
        created = client;
        client.connectStream();
        setState({ status: 'ready', client });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          status: 'error',
          error: err instanceof Error ? err : new Error(String(err)),
        });
      });

    return () => {
      // Cancels a bootstrap still in flight: the developer-session fetch and the initial sync.
      controller.abort();
      const closing = created;
      if (closing === null) return;
      closing.close();
      // React 19 <Activity mode="hidden"> runs this cleanup but keeps the state, and may reveal
      // the tree without re-rendering the provider: drop the closed client here, not in render.
      setState((current) =>
        current.status === 'ready' && current.client === closing ? { status: 'loading' } : current,
      );
    };
    // `config` is read inside the effect; the signature is what decides when a
    // new client is needed. See configSignature.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  // Defence in depth for the same case: a closed client is never handed to children.
  if (state.status === 'loading' || (state.status === 'ready' && state.client.isClosed)) {
    return <>{loadingFallback}</>;
  }

  if (state.status === 'error') {
    if (onError) return <>{onError(state.error)}</>;
    throw state.error;
  }

  return <NexusContext.Provider value={state.client}>{children}</NexusContext.Provider>;
}

// ── Client access ─────────────────────────────────────────────────────────────

/**
 * The `NexusClient` from the nearest `<NexusProvider>`.
 *
 * @throws {NexusNotInitializedError} When called outside a `<NexusProvider>`.
 */
export function useNexus(): NexusClient {
  const client = useContext(NexusContext);
  if (!client) {
    throw new NexusNotInitializedError();
  }
  return client;
}

/**
 * Reads a value from the client and re-renders when it changes.
 *
 * Built on `useSyncExternalStore`, which is the API React provides for exactly
 * this: it keeps concurrent renders from tearing - showing one flag's old value
 * beside another's new one within a single commit - which a version counter in
 * `useState` cannot.
 *
 * `getSnapshot` reads through the client, and a read past the TTL starts the
 * core's background refresh - a deliberate departure from React's purity rule,
 * kept because the core has no read that does not age the cache. It never sets
 * React state, and it is bounded by the TTL, the halt, quarantine and billing
 * holds and the core's in-flight coalescing. What keeps an idle page fresh is
 * the client's freshening timer, not the render.
 *
 * Each sync parses a fresh snapshot, so a composite value changes identity even
 * when the data is unchanged, and `useSyncExternalStore` compares with
 * `Object.is`. The last value returned is therefore cached per client and
 * selector and returned again while the new one is equal by value.
 */
/** The last value a selector returned, handed back while the next read is equal by value. */
class HeldRead<T> {
  private held: { value: T } | null = null;

  constructor(
    private readonly client: NexusClient,
    private readonly select: (client: NexusClient) => T,
  ) {}

  readonly read = (): T => {
    const next = this.select(this.client);
    if (this.held !== null && sameValue(this.held.value, next)) return this.held.value;
    this.held = { value: next };
    return next;
  };
}

function useNexusValue<T>(select: (client: NexusClient) => T): T {
  const client = useNexus();

  const subscribe = useCallback(
    (onStoreChange: () => void) => client.subscribe(onStoreChange),
    [client],
  );
  const getSnapshot = useMemo(() => new HeldRead(client, select).read, [client, select]);

  // The server snapshot is the same read. The provider creates its client in an
  // effect, which does not run on the server, so no tree reaches this hook there.
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

// ── Value hooks ───────────────────────────────────────────────────────────────

/**
 * The resolved value of a config key, or `undefined` when absent.
 *
 * @example
 * ```tsx
 * const apiUrl = useConfig<string>('api.url');
 * ```
 */
export function useConfig<T = unknown>(key: string): T | undefined {
  const select = useCallback((client: NexusClient) => client.getConfigAs<T>(key), [key]);
  return useNexusValue(select);
}

/**
 * The `is_active` state of a feature flag, or `defaultValue` when absent.
 *
 * @example
 * ```tsx
 * const showBanner = useFlag('banner.enabled');
 * ```
 */
export function useFlag(key: string, defaultValue = false): boolean {
  const select = useCallback(
    (client: NexusClient) => client.getFlag(key, defaultValue),
    [key, defaultValue],
  );
  return useNexusValue(select);
}

/**
 * The timestamp of the last successful sync, as an epoch value in milliseconds.
 *
 * A number rather than a `Date`, because a hook must return a stable value for
 * an unchanged snapshot and a fresh `Date` is a new reference every read.
 *
 * @example
 * ```tsx
 * const syncedAt = useNexusSyncedAt();
 * return <small>Updated {new Date(syncedAt).toLocaleTimeString()}</small>;
 * ```
 */
export function useNexusSyncedAt(): number {
  return useNexusValue(selectSyncedAt);
}

/** The service kind the server reported: `"backend"`, `"frontend"` or `""`. */
export function useNexusKind(): string {
  return useNexusValue(selectKind);
}

/**
 * `true` while the server is answering HTTP 402 for this tenant.
 *
 * Reads keep working from the cache; the refresh loop slows down rather than
 * stopping, so the banner clears on its own once the invoice is settled.
 *
 * @example
 * ```tsx
 * const overdue = useNexusBillingOverdue();
 * return overdue ? <BillingBanner /> : null;
 * ```
 */
export function useNexusBillingOverdue(): boolean {
  return useNexusValue(selectBillingOverdue);
}

/**
 * `true` while reads are served from a snapshot the client cannot currently refresh: a halt,
 * a quarantine, an overdue invoice or a switched-off environment.
 */
export function useNexusDegraded(): boolean {
  return useNexusValue(selectDegraded);
}

/** Why background refresh has stopped (`'service_locked'`, `'unauthorized'`, ...), or `null`. */
export function useNexusHaltReason(): NexusHaltReason | null {
  return useNexusValue(selectHaltReason);
}

/**
 * Epoch timestamp in milliseconds until which HTTP 429 quarantine holds background refresh,
 * or `null` when not quarantined.
 *
 * Returns a number rather than a `Date` so `useSyncExternalStore` snapshots stay stable.
 */
export function useNexusQuarantinedUntil(): number | null {
  return useNexusValue(selectQuarantinedUntil);
}

/**
 * What the server left out of the last payload - a config whose secret reference did not
 * resolve, for one. Never carries a value. Kept across a 304.
 */
export function useNexusSyncErrors(): readonly NexusSyncError[] {
  return useNexusValue(selectSyncErrors);
}

/** Most recent transport, timeout, 5xx, oversized, or invalid-JSON sync error, or `null`. */
export function useNexusLastSyncError(): Error | null {
  return useNexusValue(selectLastSyncError);
}

/**
 * Overall sync connectivity state:
 * - `'online'`: last sync succeeded and no server refusal hold is active.
 * - `'offline'`: last sync failed with a transport, timeout, 5xx, oversized, or invalid-JSON error
 *   and no server refusal hold is active.
 * - `'degraded'`: server refused the sync (402, 423, 429, 4xx, quarantine, environment disabled, or halt);
 *   broader than `useNexusDegraded()` (which excludes plain 429 and unmapped 4xx). Takes precedence
 *   over `'offline'` while a hold is active, so `lastSyncError` may be non-null. Refusals clear `lastSyncError`.
 */
export function useNexusConnectionState(): NexusConnectionState {
  return useNexusValue(selectConnectionState);
}

/** The live stream's status. */
export interface NexusStreamStatus {
  /** `true` while the stream is connected and delivering updates. */
  readonly connected: boolean;
  /** The stream's lifecycle state. */
  readonly state: NexusStreamState;
}

/**
 * The live stream's status, updated as the stream connects, drops and recovers.
 *
 * @example
 * ```tsx
 * const { connected } = useNexusStreamStatus();
 * return <span>{connected ? 'Live' : 'Polling'}</span>;
 * ```
 */
export function useNexusStreamStatus(): NexusStreamStatus {
  const state = useNexusValue(selectStreamState);
  return useMemo(() => ({ connected: state === 'connected', state }), [state]);
}

// ── Actions ───────────────────────────────────────────────────────────────────

/**
 * A stable callback that refreshes the cache.
 *
 * Concurrent calls share a single request, so wiring it to a button that a user
 * can hold down cannot produce a request per click.
 */
export function useNexusSync(): () => Promise<void> {
  const client = useNexus();
  return useCallback(() => client.sync(), [client]);
}

/**
 * A stable callback that evaluates flags through the AB Testing endpoint.
 *
 * Always a live call - targeting rules and rollout buckets depend on the
 * identity you pass, so a cached answer would be the wrong answer. Pass a
 * `signal` to cancel a request the caller no longer needs, such as one for the
 * previous user; every in-flight request is also aborted when the component
 * unmounts, and a call after that is refused without a request.
 *
 * Attribute values are strings, because that is what the service's cohort matcher
 * compares; see `NexusClient.evaluateAB`.
 *
 * @example
 * ```tsx
 * const evaluateAB = useEvaluateAB();
 *
 * useEffect(() => {
 *   const controller = new AbortController();
 *   evaluateAB(['checkout-v2'], user.id, { plan: user.plan }, controller.signal)
 *     .then((results) => setNewCheckout(results['checkout-v2'] === true))
 *     .catch(() => setNewCheckout(false));
 *   // A slow answer for the previous user cannot land after this one's.
 *   return () => controller.abort();
 * }, [evaluateAB, user.id, user.plan]);
 * ```
 */
export function useEvaluateAB(): (
  keys: string[],
  userId: string,
  attributes?: Record<string, string>,
  signal?: AbortSignal,
) => Promise<Record<string, boolean>> {
  const client = useNexus();
  // The union is explicit because React 18's types give `useRef<T>(null)` a
  // readonly `current`, and the peer range admits 18.
  const controllers = useRef<Set<AbortController> | null>(null);
  controllers.current ??= new Set<AbortController>();
  const disposed = useRef(false);

  useEffect(() => {
    disposed.current = false;
    const pending = (controllers.current ??= new Set<AbortController>());
    return () => {
      disposed.current = true;
      for (const controller of pending) controller.abort();
      pending.clear();
    };
  }, []);

  // `client` belongs in the dependency list: the body reads it. The
  // `react-hooks/memo-dependencies` rule - not part of `recommended` - infers an
  // empty list here and is wrong; do not act on it.
  return useCallback(
    async (keys, userId, attributes, signal) => {
      // Refused here: the client would still resolve credentials and reach fetch for an aborted signal.
      if (signal?.aborted) throw signal.reason;
      if (disposed.current) {
        // A child's effect runs before this hook's own on mount and on a Strict Mode re-mount;
        // the commit's remaining effects, the re-arm included, flush before this microtask.
        await Promise.resolve();
        if (disposed.current) throw new NexusClosedError();
        if (signal?.aborted) throw signal.reason;
      }

      const pending = (controllers.current ??= new Set<AbortController>());
      const controller = new AbortController();
      const forward = (): void => {
        controller.abort(signal?.reason);
      };
      signal?.addEventListener('abort', forward, { once: true });
      pending.add(controller);
      try {
        return await client.evaluateAB(keys, userId, attributes ?? {}, controller.signal);
      } finally {
        signal?.removeEventListener('abort', forward);
        pending.delete(controller);
      }
    },
    [client],
  );
}

// ── Selectors ─────────────────────────────────────────────────────────────────
// Declared at module scope so their identity is stable across renders, which is
// what keeps useSyncExternalStore from resubscribing on every commit.

const selectSyncedAt = (client: NexusClient): number => client.syncedAt.getTime();
const selectKind = (client: NexusClient): string => client.kind;
const selectBillingOverdue = (client: NexusClient): boolean => client.billingOverdue;
const selectStreamState = (client: NexusClient): NexusStreamState => client.streamState;
const selectDegraded = (client: NexusClient): boolean => client.degraded;
const selectHaltReason = (client: NexusClient): NexusHaltReason | null => client.haltReason;
const selectQuarantinedUntil = (client: NexusClient): number | null =>
  client.quarantinedUntil ? client.quarantinedUntil.getTime() : null;
const selectSyncErrors = (client: NexusClient): readonly NexusSyncError[] => client.syncErrors;
const selectLastSyncError = (client: NexusClient): Error | null => client.lastSyncError;
const selectConnectionState = (client: NexusClient): NexusConnectionState => client.connectionState;
