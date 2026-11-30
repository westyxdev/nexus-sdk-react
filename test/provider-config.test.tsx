import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NexusProvider, type NexusConfig, useConfig, useNexusSync } from '../src/index';
import { type FetchMock, installFetch, jsonResponse, sleep, syncBody, testConfig } from './support';

let mock: FetchMock | undefined;

afterEach(() => {
  cleanup();
  mock?.restore();
  mock = undefined;
});

const never = (): Promise<Response> => new Promise<Response>(() => undefined);

/** Kept as text: `JSON.parse` in the test would round the integer before the client ever saw it. */
function limitsBody(max: string): string {
  return (
    `{"synced_at":"${new Date().toISOString()}","key_type":"pk","service_kind":"frontend",` +
    `"configs":{"limits":{"value":{"max":${max},"tags":["a"]},"source":"service"}}}`
  );
}

describe('NexusProvider - config values and configuration', () => {
  it('re-renders a bigint-holding object config across syncs without crashing', async () => {
    let max = '9007199254740993';
    mock = installFetch((url) => (url.endsWith('/v1/stream') ? never() : jsonResponse(limitsBody(max))));
    const seen: unknown[] = [];

    function Child(): React.ReactElement {
      const limits = useConfig<{ max: bigint }>('limits');
      const sync = useNexusSync();
      seen.push(limits);
      return <button onClick={() => void sync().catch(() => undefined)}>{String(limits?.max)}</button>;
    }
    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await screen.findByText('9007199254740993');

    screen.getByText('9007199254740993').click();
    await waitFor(() => { expect(mock!.syncCalls).toHaveLength(2); });
    await sleep(30);
    expect(new Set(seen).size).toBe(1);

    max = '9007199254740995';
    screen.getByText('9007199254740993').click();
    await screen.findByText('9007199254740995');
    expect(new Set(seen).size).toBe(2);
  });

  it('recovers from ttlMs: NaN once the prop is corrected to undefined', async () => {
    mock = installFetch((url) => (url.endsWith('/v1/stream') ? never() : jsonResponse(syncBody())));
    const app = (config: NexusConfig): React.ReactElement => (
      <NexusProvider config={config} onError={(e) => <span>error: {e.name}</span>}>
        <span>ready</span>
      </NexusProvider>
    );
    const view = render(app({ ...testConfig, ttlMs: NaN }));
    await screen.findByText('error: NexusConfigError');

    view.rerender(app(testConfig));
    expect(await screen.findByText('ready')).toBeDefined();
  });

  it('retries the bootstrap when NaN is corrected to Infinity, which is a different mistake', async () => {
    mock = installFetch((url) => (url.endsWith('/v1/stream') ? never() : jsonResponse(syncBody())));
    const errors: string[] = [];
    const app = (config: NexusConfig): React.ReactElement => (
      <NexusProvider
        config={config}
        onError={(e) => {
          errors.push(e.message);
          return <span>error</span>;
        }}
      >
        <span>ready</span>
      </NexusProvider>
    );
    const view = render(app({ ...testConfig, ttlMs: NaN }));
    await screen.findByText('error');
    view.rerender(app({ ...testConfig, ttlMs: Infinity }));
    await waitFor(() => { expect(errors.some((m) => m.includes('Infinity'))).toBe(true); });
  });

  it('an inline sseReconnectCooldown array does not recreate the client on a re-render', async () => {
    mock = installFetch((url) => (url.endsWith('/v1/stream') ? never() : jsonResponse(syncBody())));
    function App({ label }: { label: string }): React.ReactElement {
      return (
        <NexusProvider config={{ ...testConfig, sseReconnectCooldown: [5, 10] }}>
          <span>{label}</span>
        </NexusProvider>
      );
    }
    const view = render(<App label="first" />);
    await screen.findByText('first');
    view.rerender(<App label="second" />);
    await screen.findByText('second');
    await sleep(20);
    expect(mock.syncCalls).toHaveLength(1);
    expect(mock.streamCalls).toHaveLength(1);
  });

  it.each([null, 42, []])('renders config %j as a NexusConfigError, making no request', async (bad) => {
    mock = installFetch(never);
    render(
      <NexusProvider config={bad as never} onError={(e) => <span>error: {e.name}</span>}>
        <span>ready</span>
      </NexusProvider>,
    );
    await screen.findByText('error: NexusConfigError');
    expect(mock.calls).toHaveLength(0);
  });
});
