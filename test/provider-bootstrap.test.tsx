import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import * as React from 'react';
import { StrictMode, memo, useEffect } from 'react';
import { NexusClient, NexusConfigError, NexusProvider, useNexus } from '../src/index';
import { type FetchMock, installFetch, jsonResponse, sleep, syncBody, testConfig } from './support';

let mock: FetchMock | undefined;

afterEach(() => {
  cleanup();
  mock?.restore();
  mock = undefined;
});

/** A peer that never answers, so only an abort can end the request. */
const never = (): Promise<Response> => new Promise<Response>(() => undefined);

const aborted = (call: { init: RequestInit | undefined }): boolean => call.init?.signal?.aborted === true;

// React 18's types have no Activity, and test/ is type-checked on the React 18 leg.
const Activity = (
  React as unknown as {
    Activity?: React.ComponentType<{ mode: 'visible' | 'hidden'; children?: React.ReactNode }>;
  }
).Activity;

describe('NexusProvider - bootstrap cancellation', () => {
  it('unmounting before the bootstrap ends aborts the initial sync and adopts no client', async () => {
    mock = installFetch(never);
    const onError = vi.fn(() => null);
    const view = render(
      <NexusProvider config={{ ...testConfig, requestTimeoutMs: 10_000 }} onError={onError}>
        <span>ready</span>
      </NexusProvider>,
    );
    await sleep(10);
    view.unmount();
    await sleep(10);

    expect(mock.syncCalls).toHaveLength(1);
    expect(aborted(mock.syncCalls[0]!)).toBe(true);
    expect(mock.streamCalls).toHaveLength(0);
    expect(onError).not.toHaveBeenCalled();
  });

  it('unmounting during a keyless bootstrap aborts the developer-session fetch', async () => {
    mock = installFetch(never);
    const view = render(
      <NexusProvider config={{ requestTimeoutMs: 10_000 }}>
        <span>ready</span>
      </NexusProvider>,
    );
    await sleep(10);
    view.unmount();
    await sleep(10);

    const session = mock.calls.filter((c) => c.url === '/__westyx/session');
    expect(session).toHaveLength(1);
    expect(aborted(session[0]!)).toBe(true);
    expect(mock.syncCalls).toHaveLength(0);
    expect(mock.streamCalls).toHaveLength(0);
  });

  it("Strict Mode cancels the first mount's bootstrap and adopts exactly one client", async () => {
    mock = installFetch(async (url) => {
      if (url.endsWith('/v1/stream')) return never();
      await sleep(30);
      return jsonResponse(syncBody());
    });
    render(
      <StrictMode>
        <NexusProvider config={testConfig}>
          <span>ready</span>
        </NexusProvider>
      </StrictMode>,
    );
    await screen.findByText('ready');
    await sleep(20);

    // React tears the first mount down synchronously, so its bootstrap is cancelled before it
    // sends anything: one sync, not an aborted one plus a live one.
    expect(mock.syncCalls).toHaveLength(1);
    expect(aborted(mock.syncCalls[0]!)).toBe(false);
    expect(mock.streamCalls).toHaveLength(1);
  });

  it('a config change mid-bootstrap aborts the superseded one', async () => {
    mock = installFetch(async (url, init) => {
      if (url.endsWith('/v1/stream')) return never();
      const key = (init?.headers as Record<string, string>)['X-Nexus-API-Key'];
      if (key === 'wxp_first') return never();
      await sleep(10);
      return jsonResponse(syncBody());
    });
    const view = render(
      <NexusProvider config={{ ...testConfig, apiKey: 'wxp_first' }}>
        <span>ready</span>
      </NexusProvider>,
    );
    await sleep(10);
    view.rerender(
      <NexusProvider config={{ ...testConfig, apiKey: 'wxp_second' }}>
        <span>ready</span>
      </NexusProvider>,
    );
    await screen.findByText('ready');

    expect(mock.syncCalls).toHaveLength(2);
    expect(aborted(mock.syncCalls[0]!)).toBe(true);
    expect(aborted(mock.syncCalls[1]!)).toBe(false);
    expect(mock.streamCalls).toHaveLength(1);
  });

  it.skipIf(Activity === undefined)(
    'never hands children a client closed under <Activity mode="hidden">',
    async () => {
      const ActivityBoundary = Activity!;
      mock = installFetch((url) =>
        url.endsWith('/v1/stream') ? never() : jsonResponse(syncBody()),
      );
      const seen: boolean[] = [];

      function Child(): React.ReactElement {
        const client = useNexus();
        seen.push(client.isClosed);
        useEffect(() => {
          seen.push(client.isClosed);
        });
        return <span>ready</span>;
      }
      // Memoised, so a change of <Activity mode> alone does not re-render the provider.
      const Tree = memo(function Tree() {
        return (
          <NexusProvider config={testConfig} loadingFallback={<span>loading</span>}>
            <Child />
          </NexusProvider>
        );
      });
      function App({ mode }: { mode: 'visible' | 'hidden' }): React.ReactElement {
        return (
          <ActivityBoundary mode={mode}>
            <Tree />
          </ActivityBoundary>
        );
      }

      const view = render(<App mode="visible" />);
      await screen.findByText('ready');
      await act(async () => {
        view.rerender(<App mode="hidden" />);
        await sleep(10);
      });
      await act(async () => {
        view.rerender(<App mode="visible" />);
        await sleep(10);
      });
      await screen.findByText('ready');

      expect(seen).not.toContain(true);
      expect(mock.syncCalls).toHaveLength(2);
    },
  );
});

describe('NexusProvider - teardown racing the bootstrap', () => {
  it('closes a client whose bootstrap finished after an unmount it caused itself', async () => {
    mock = installFetch((url) => (url.endsWith('/v1/stream') ? never() : jsonResponse(syncBody())));
    let unmount: () => void = () => undefined;
    const logger = {
      debug: () => undefined,
      // The core logs "client ready" after its last abort check; an unmount here lands in between.
      info: (message: string) => { if (message.includes('client ready')) unmount(); },
      warn: () => undefined,
      error: () => undefined,
    };
    const view = render(
      <NexusProvider config={{ ...testConfig, logger }}>
        <span>ready</span>
      </NexusProvider>,
    );
    unmount = () => { view.unmount(); };
    await sleep(30);
    expect(screen.queryByText('ready')).toBeNull();
    expect(mock.streamCalls).toHaveLength(0);
  });

  it('hands onError an Error even when the bootstrap rejects with something else', async () => {
    const create = vi.spyOn(NexusClient, 'create').mockRejectedValue('boom');
    try {
      render(
        <NexusProvider config={testConfig} onError={(e) => <span>{e instanceof Error ? e.message : 'not an error'}</span>}>
          <span>ready</span>
        </NexusProvider>,
      );
      expect(await screen.findByText('boom')).toBeDefined();
    } finally {
      create.mockRestore();
    }
  });

  it('re-throws a bootstrap failure to the nearest error boundary when no onError is given', async () => {
    mock = installFetch(never);
    class Boundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
      override state = { error: null as Error | null };
      static getDerivedStateFromError(error: Error): { error: Error } {
        return { error };
      }
      override render(): React.ReactNode {
        return this.state.error ? <span>caught: {this.state.error.name}</span> : this.props.children;
      }
    }
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(
        <Boundary>
          <NexusProvider config={null as never}>
            <span>ready</span>
          </NexusProvider>
        </Boundary>,
      );
      expect(await screen.findByText('caught: NexusConfigError')).toBeDefined();
    } finally {
      quiet.mockRestore();
    }
  });
});

describe('NexusClient.create - configuration shape', () => {
  it.each([null, 42, [], 'wxp_key'])('rejects config %j with NexusConfigError, making no request', async (bad) => {
    mock = installFetch(never);
    await expect(NexusClient.create(bad as never)).rejects.toBeInstanceOf(NexusConfigError);
    expect(mock.calls).toHaveLength(0);
  });

  it('rejects with NexusClosedError when its signal aborts first', async () => {
    mock = installFetch(never);
    const controller = new AbortController();
    const created = NexusClient.create({ ...testConfig, requestTimeoutMs: 10_000 }, controller.signal);
    await sleep(5);
    controller.abort();
    await expect(created).rejects.toMatchObject({ name: 'NexusClosedError' });
    expect(aborted(mock.syncCalls[0]!)).toBe(true);
  });
});
