import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { NexusConfigError } from '../src/core';
import {
  NexusError,
  NexusNotInitializedError,
  NexusProvider,
  useConfig,
  useEvaluateAB,
  useFlag,
  useNexus,
  useNexusBillingOverdue,
  useNexusKind,
  useNexusStreamStatus,
  useNexusSyncedAt,
  useNexusSync,
} from '../src/index';
import {
  type FetchMock,
  installFetch,
  jsonResponse,
  sleep,
  streamResponse,
  syncBody,
  testConfig,
} from './support';

let mock: FetchMock | undefined;

afterEach(() => {
  // Vitest runs with `globals: false`, so Testing Library does not register its
  // own cleanup. Without this, a provider from an earlier test keeps its client
  // alive and its timers land in the next test's fetch mock.
  cleanup();
  mock?.restore();
  mock = undefined;
});

function respondSyncOnly(handler: (url: string) => Response | Promise<Response>): FetchMock {
  return installFetch((url) => {
    if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
    return handler(url);
  });
}

// ── Provider ─────────────────────────────────────────────────────────────────

describe('NexusProvider', () => {
  it('shows the loading fallback until the cache is populated, then the children', async () => {
    mock = respondSyncOnly(async () => {
      await sleep(30);
      return jsonResponse(syncBody());
    });

    function Child(): React.ReactElement {
      return <span>flag: {String(useFlag('banner.enabled'))}</span>;
    }

    render(
      <NexusProvider config={testConfig} loadingFallback={<span>loading</span>}>
        <Child />
      </NexusProvider>,
    );

    expect(screen.getByText('loading')).toBeDefined();
    await waitFor(() => { expect(screen.getByText(/flag: true/)).toBeDefined(); });
  });

  it('renders the error branch when the initial sync fails', async () => {
    mock = respondSyncOnly(() => jsonResponse({}, 500));

    render(
      <NexusProvider config={testConfig} onError={(err) => <span>failed: {err.name}</span>}>
        <span>never</span>
      </NexusProvider>,
    );

    await waitFor(() => { expect(screen.getByText(/failed: NexusInitError/)).toBeDefined(); });
  });

  it('surfaces a configuration mistake instead of coercing it', async () => {
    mock = respondSyncOnly(() => jsonResponse(syncBody()));

    let captured: Error | undefined;
    render(
      <NexusProvider
        config={{ ...testConfig, sseReconnectCooldown: [] }}
        onError={(err) => {
          captured = err;
          return <span>rejected</span>;
        }}
      >
        <span>never</span>
      </NexusProvider>,
    );

    await waitFor(() => { expect(screen.getByText('rejected')).toBeDefined(); });
    expect(captured).toBeInstanceOf(NexusConfigError);
    expect(captured?.message).toContain('sseReconnectCooldown');
  });

  /**
   * The provider owns the client, so unmounting releases everything it holds -
   * the retry timer of a failed sync included.
   */
  it('issues no request after it unmounts, including a scheduled retry', async () => {
    let syncCalls = 0;
    mock = respondSyncOnly(() => {
      syncCalls += 1;
      return syncCalls === 1 ? jsonResponse(syncBody()) : jsonResponse({}, 503);
    });

    function Child(): React.ReactElement {
      const sync = useNexusSync();
      return <button onClick={() => void sync().catch(() => undefined)}>sync</button>;
    }

    const view = render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText('sync')).toBeDefined(); });

    screen.getByText('sync').click();
    await sleep(30);
    view.unmount();

    const before = mock.calls.length;
    await sleep(1500);
    expect(mock.calls).toHaveLength(before);
  });

  it('closes a client that arrives after its own teardown, under Strict Mode', async () => {
    mock = respondSyncOnly(async () => {
      await sleep(20);
      return jsonResponse(syncBody());
    });

    function Child(): React.ReactElement {
      return <span>ready</span>;
    }

    const view = render(
      <StrictMode>
        <NexusProvider config={testConfig}>
          <Child />
        </NexusProvider>
      </StrictMode>,
    );

    await waitFor(() => { expect(screen.getByText('ready')).toBeDefined(); });
    view.unmount();

    const before = mock.calls.length;
    await sleep(200);
    expect(mock.calls).toHaveLength(before);
  });
});

// ── Value hooks ──────────────────────────────────────────────────────────────

describe('value hooks', () => {
  it('re-render when the snapshot changes', async () => {
    let call = 0;
    mock = respondSyncOnly(() => {
      call += 1;
      return jsonResponse(
        syncBody({ flags: { 'banner.enabled': { is_active: call > 1, source: 's' } } }),
      );
    });

    function Child(): React.ReactElement {
      const flag = useFlag('banner.enabled');
      const sync = useNexusSync();
      return (
        <button onClick={() => void sync().catch(() => undefined)}>{String(flag)}</button>
      );
    }

    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );

    await waitFor(() => { expect(screen.getByText('false')).toBeDefined(); });
    screen.getByText('false').click();
    await waitFor(() => { expect(screen.getByText('true')).toBeDefined(); });
  });

  it('reads a config value', async () => {
    mock = respondSyncOnly(() => jsonResponse(syncBody()));

    function Child(): React.ReactElement {
      return <span>{useConfig<string>('api.url') ?? 'none'}</span>;
    }

    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText('https://api.example.com')).toBeDefined(); });
  });

  it('does not re-render an object-valued config across a sync that changed nothing', async () => {
    mock = respondSyncOnly(() =>
      jsonResponse(
        syncBody({ configs: { 'ui.theme': { value: { dark: true, accent: 'blue' }, source: 's' } } }),
      ),
    );

    // Every value the component was rendered with, which is what the assertion is
    // about: a render count is not, because the provider's own transition to
    // "ready" can still commit after `waitFor` has seen the text.
    const seen: unknown[] = [];
    function Child(): React.ReactElement {
      const theme = useConfig<{ dark: boolean }>('ui.theme');
      const sync = useNexusSync();
      seen.push(theme);
      return (
        <button onClick={() => void sync().catch(() => undefined)}>
          {String(theme?.dark)}
        </button>
      );
    }

    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText('true')).toBeDefined(); });

    screen.getByText('true').click();
    await waitFor(() => { expect(mock!.syncCalls.length).toBeGreaterThan(1); });
    screen.getByText('true').click();
    await waitFor(() => { expect(mock!.syncCalls.length).toBeGreaterThan(2); });
    await sleep(50);

    // Two syncs returning identical data: each parses a fresh snapshot, so the
    // value's identity changes while its contents do not. Held, there is one.
    expect(new Set(seen).size).toBe(1);
    expect(seen.length).toBeGreaterThan(0);
  });

  it('reads the sync timestamp and the service kind', async () => {
    mock = respondSyncOnly(() => jsonResponse(syncBody()));

    function Child(): React.ReactElement {
      const syncedAt = useNexusSyncedAt();
      const kind = useNexusKind();
      return <span>{kind}: {syncedAt > 0 ? 'stamped' : 'unset'}</span>;
    }

    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText(/frontend: stamped/)).toBeDefined(); });
  });

  it('recreates the client when the API key changes', async () => {
    let created = 0;
    mock = respondSyncOnly(() => {
      created += 1;
      return jsonResponse(syncBody());
    });

    function Child(): React.ReactElement {
      return <span>{String(useFlag('banner.enabled'))}</span>;
    }

    const view = render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText('true')).toBeDefined(); });
    const after = created;

    // The signature carries a digest of the key rather than the key, so a
    // different key still has to reach the effect as a different signature.
    view.rerender(
      <NexusProvider config={{ ...testConfig, apiKey: 'wxp_a_different_key' }}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(created).toBeGreaterThan(after); });
  });

  it('keeps the API key out of the component state React DevTools shows', async () => {
    mock = respondSyncOnly(() => jsonResponse(syncBody()));

    render(
      <NexusProvider config={testConfig}>
        <span>ready</span>
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText('ready')).toBeDefined(); });

    // The strings a hook holds directly. The client itself is held in hook state
    // and carries its own resolved configuration - that is inherent and is the
    // same reachability every framework's inspector has - so the walk stops
    // before it, and what is asserted is the signature the provider computes.
    const strings: string[] = [];
    const collect = (value: unknown, seen: Set<unknown>, depth: number): void => {
      if (depth > 2 || value === null || typeof value === 'function') return;
      if (typeof value === 'string') {
        strings.push(value);
        return;
      }
      if (typeof value !== 'object' || seen.has(value)) return;
      seen.add(value);
      for (const nested of Object.values(value)) collect(nested, seen, depth + 1);
    };

    const element = screen.getByText('ready');
    const fiberKey = Object.keys(element).find((k) => k.startsWith('__reactFiber$'));
    expect(fiberKey).toBeDefined();
    let fiber = (element as unknown as Record<string, unknown>)[fiberKey!] as {
      memoizedState?: unknown;
      return?: unknown;
    } | null;
    for (let depth = 0; fiber && depth < 20; depth += 1) {
      collect(fiber.memoizedState, new Set(), 0);
      fiber = fiber.return as typeof fiber;
    }

    expect(strings.some((s) => s.includes(testConfig.baseUrl))).toBe(true);
    expect(strings.some((s) => s.includes(testConfig.apiKey))).toBe(false);
  });

  /**
   * Stream state changes on its own schedule, with no sync involved. A status
   * indicator that only re-renders on snapshot replacement shows the wrong
   * state for as long as nothing else happens - which is exactly when an
   * operator is looking at it.
   */
  it('useNexusStreamStatus re-renders when the stream connects', async () => {
    mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return streamResponse([': keepalive\n\n']);
      return jsonResponse(syncBody());
    });

    function Child(): React.ReactElement {
      const { connected, state } = useNexusStreamStatus();
      return <span>{connected ? 'live' : state}</span>;
    }

    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );

    await waitFor(() => { expect(screen.getByText('live')).toBeDefined(); });
  });

  /**
   * The same argument for the billing banner: a 402 arrives on a sync that
   * fails, so nothing replaces the snapshot and nothing else will happen until
   * the next TTL tick.
   */
  it('useNexusBillingOverdue re-renders when the server answers 402', async () => {
    let call = 0;
    mock = respondSyncOnly(() => {
      call += 1;
      return call === 1 ? jsonResponse(syncBody()) : jsonResponse({}, 402);
    });

    function Child(): React.ReactElement {
      const overdue = useNexusBillingOverdue();
      const sync = useNexusSync();
      return (
        <button onClick={() => void sync().catch(() => undefined)}>
          {overdue ? 'overdue' : 'current'}
        </button>
      );
    }

    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );

    await waitFor(() => { expect(screen.getByText('current')).toBeDefined(); });
    screen.getByText('current').click();
    await waitFor(() => { expect(screen.getByText('overdue')).toBeDefined(); });
  });

  it('useNexus throws NexusNotInitializedError outside a provider', () => {
    function Orphan(): React.ReactElement {
      useNexus();
      return <span>never</span>;
    }
    let caught: unknown;
    try {
      render(<Orphan />);
    } catch (err: unknown) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NexusError);
    expect(caught).toBeInstanceOf(NexusNotInitializedError);
    expect((caught as Error).message).toMatch(/must be called inside a <NexusProvider>/);
  });
});

// ── AB evaluation ────────────────────────────────────────────────────────────

describe('useEvaluateAB', () => {
  it('posts the identity and returns the results map', async () => {
    mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
      if (url.endsWith('/v1/flags/evaluate-ab')) {
        return jsonResponse({ results: { 'checkout-v2': true } });
      }
      return jsonResponse(syncBody());
    });

    let results: Record<string, boolean> | undefined;
    function Child(): React.ReactElement {
      const evaluateAB = useEvaluateAB();
      return (
        <button
          onClick={() => {
            void evaluateAB(['checkout-v2'], 'user-1', { plan: 'pro' }).then((r) => {
              results = r;
            });
          }}
        >
          go
        </button>
      );
    }

    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText('go')).toBeDefined(); });
    screen.getByText('go').click();

    await waitFor(() => { expect(results).toEqual({ 'checkout-v2': true }); });

    const call = mock.calls.find((c) => c.url.endsWith('/v1/flags/evaluate-ab'));
    expect(JSON.parse(call?.init?.body as string)).toEqual({
      keys: ['checkout-v2'],
      user_id: 'user-1',
      attributes: { plan: 'pro' },
    });
  });

  it('aborts an in-flight evaluation when the component unmounts', async () => {
    let aborted = false;
    mock = installFetch(async (url, init) => {
      if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
      if (url.endsWith('/v1/flags/evaluate-ab')) {
        init?.signal?.addEventListener('abort', () => { aborted = true; });
        await sleep(2_000);
        return jsonResponse({ results: {} });
      }
      return jsonResponse(syncBody());
    });

    function Child(): React.ReactElement {
      const evaluateAB = useEvaluateAB();
      return (
        <button
          onClick={() => { void evaluateAB(['x'], 'u', {}).catch(() => undefined); }}
        >
          go
        </button>
      );
    }

    const view = render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await waitFor(() => { expect(screen.getByText('go')).toBeDefined(); });
    screen.getByText('go').click();
    await sleep(30);
    view.unmount();

    await waitFor(() => { expect(aborted).toBe(true); });
  });
});

// ── Developer session ────────────────────────────────────────────────────────

describe('developer session', () => {
  const session = {
    endpoint: 'https://neon-ocean.westyx.dev',
    token: 'dev-session-token',
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  };

  function serveSession(): FetchMock {
    return installFetch((url) => {
      if (url === '/__westyx/session') return jsonResponse(session);
      if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
      return jsonResponse(syncBody());
    });
  }

  it('a config with neither baseUrl nor apiKey syncs with the session from /__westyx', async () => {
    mock = serveSession();

    function Child(): React.ReactElement {
      return <span>flag: {String(useFlag('banner.enabled'))}</span>;
    }

    render(
      <NexusProvider config={{}}>
        <Child />
      </NexusProvider>,
    );

    await waitFor(() => { expect(screen.getByText(/flag: true/)).toBeDefined(); });
    const sync = mock.syncCalls[0]!;
    expect(sync.url).toBe('https://neon-ocean.westyx.dev/v1/sync');
    expect((sync.init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer dev-session-token',
    );
  });

  it('an inline keyless config does not fetch the session again on a re-render', async () => {
    mock = serveSession();
    const sessionCalls = (): number => mock!.calls.filter((c) => c.url === '/__westyx/session').length;

    function App({ label }: { label: string }): React.ReactElement {
      return (
        <NexusProvider config={{}}>
          <span>{label}</span>
        </NexusProvider>
      );
    }

    const { rerender } = render(<App label="first" />);
    await waitFor(() => { expect(screen.getByText('first')).toBeDefined(); });
    rerender(<App label="second" />);
    await waitFor(() => { expect(screen.getByText('second')).toBeDefined(); });

    expect(sessionCalls()).toBe(1);
  });
});
