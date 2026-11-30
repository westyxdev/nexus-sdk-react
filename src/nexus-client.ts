import {
  NexusConfigError,
  NexusCoreClient,
  type NexusCoreConfig,
  type ResolvedConfig,
  type SyncSnapshot,
  hasBrowserGlobals,
  hasStreamingPrimitives,
} from './core';
import { clampTimerMs } from './core/backoff';

declare const __NEXUS_SDK_VERSION__: string;
const SDK_HEADER = `react/${__NEXUS_SDK_VERSION__}`;

/**
 * Configuration for the Westyx Nexus React SDK.
 *
 * Every option is validated once, when the client is created; an invalid option
 * is rejected with `NexusConfigError` naming the option, the reason and the
 * value, rather than being coerced into something that misbehaves later.
 */
export type NexusConfig = NexusCoreConfig;

/**
 * The Westyx Nexus React SDK client.
 *
 * Holds a TTL cache of the service's configs and feature flags, populated by a
 * single bulk `GET /v1/sync` and kept current by a live event stream, with TTL
 * polling as the fallback.
 *
 * Create it with `NexusClient.create()`, or let `<NexusProvider>` do it and
 * reach it through `useNexus()` and the value hooks. The provider owns the
 * client's lifecycle and closes it when it unmounts.
 *
 * @example
 * ```tsx
 * const client = await NexusClient.create({
 *   baseUrl: 'https://blue-ocean-a5rx7.westyx.dev',
 *   apiKey: 'wxp_...',
 * });
 * const showBanner = client.getFlag('banner.enabled', false);
 * ```
 */
export class NexusClient extends NexusCoreClient {
  /**
   * Validates the configuration, performs the blocking initial sync, and
   * returns a ready client.
   *
   * The event stream is not opened here. `<NexusProvider>` opens it once the
   * component tree has mounted and closes it on unmount; a client created
   * directly opens it with `connectStream()`.
   *
   * `signal` belongs to the caller: aborting it cancels the developer-session fetch and the
   * initial sync. It has no effect once this resolves.
   *
   * @throws {NexusConfigError} On any invalid configuration option.
   * @throws {NexusClosedError} When `signal` aborted before the initial sync completed.
   * @throws {NexusInitError} When the initial sync cannot be completed.
   */
  static async create(config: NexusConfig, signal?: AbortSignal): Promise<NexusClient> {
    // A non-object config would otherwise read as "no baseUrl, no apiKey" and enter the developer session.
    if (config === null || typeof config !== 'object' || Array.isArray(config)) {
      // Only the type is named: a key passed in place of the config must not reach the message.
      throw new NexusConfigError('config', `must be an object, got ${describeKind(config)}`);
    }
    const { resolved, snapshot } = await NexusCoreClient.bootstrap(
      { ...config, sdkHeader: SDK_HEADER },
      undefined,
      signal,
    );
    return new NexusClient(resolved, snapshot);
  }

  private freshenTimer: ReturnType<typeof setTimeout> | undefined;

  private constructor(resolved: ResolvedConfig, snapshot: SyncSnapshot) {
    super(resolved, snapshot);
  }

  /** The resolved cache lifetime in milliseconds. */
  get ttlMs(): number {
    return this.resolved.ttlMs;
  }

  /**
   * Opens the live stream and starts the freshening timer, which keeps the cache
   * refreshing on the TTL while the stream is down, without a component having to
   * render.
   */
  override connectStream(): void {
    super.connectStream();
    this.armFreshening();
  }

  override close(): void {
    if (this.freshenTimer !== undefined) clearTimeout(this.freshenTimer);
    this.freshenTimer = undefined;
    super.close();
  }

  private armFreshening(): void {
    // A server render is a single pass with no teardown hook to release a timer.
    if (this.freshenTimer !== undefined || this.isClosed || !hasBrowserGlobals()) return;
    this.scheduleFreshening();
  }

  /** The next tick lands when the snapshot reaches the TTL, or a TTL away while a refresh is pending. */
  private scheduleFreshening(): void {
    const ttl = this.resolved.ttlMs;
    // A clock stepped back would otherwise read as a snapshot from the future and stretch the wait.
    const age = Math.max(0, Date.now() - this.syncedAt.getTime());
    this.freshenTimer = setTimeout(
      () => {
        // No closed check: close() clears this timer before it closes the core.
        this.freshenTimer = undefined;
        // A read past the TTL starts the core's background refresh; a connected
        // stream pushes its own changes.
        if (!this.streamConnected) this.getFlagKeys();
        this.scheduleFreshening();
      },
      clampTimerMs(age < ttl ? ttl - age : ttl),
    );
  }

  /**
   * A long-lived connection is never opened during server-side rendering. The
   * server has no teardown hook that would close it, so it would hold the
   * response open and leak one connection per rendered request.
   */
  protected override isStreamingSupported(): boolean {
    return hasStreamingPrimitives() && hasBrowserGlobals();
  }
}

function describeKind(value: unknown): string {
  if (value === null) return 'null';
  return Array.isArray(value) ? 'an array' : typeof value;
}
