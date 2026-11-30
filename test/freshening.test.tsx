import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NexusClient, NexusProvider, useFlag } from '../src/index';
import { type FetchMock, installFetch, jsonResponse, sleep, syncBody, testConfig } from './support';

let mock: FetchMock | undefined;

afterEach(() => {
  cleanup();
  mock?.restore();
  mock = undefined;
});

const flags = (on: boolean) => ({ 'banner.enabled': { is_active: on, source: 'service' } });

describe('freshening while the stream is down', () => {
  it('refreshes an idle page on the TTL, with no render to drive it', async () => {
    let on = false;
    mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
      return jsonResponse(syncBody({ flags: flags(on) }));
    });

    function Banner(): React.ReactElement {
      return <span>banner: {String(useFlag('banner.enabled'))}</span>;
    }
    render(
      <NexusProvider config={{ ...testConfig, ttlMs: 100 }}>
        <Banner />
      </NexusProvider>,
    );
    await screen.findByText('banner: false');

    on = true;
    await waitFor(
      () => {
        expect(screen.getByText('banner: true')).toBeTruthy();
      },
      { timeout: 2000 },
    );
  });

  it('keeps the request rate bounded by the TTL', async () => {
    // A sync that takes longer than the read after a tick is what exposed every-other-TTL.
    mock = installFetch(async (url) => {
      if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
      await sleep(60);
      return jsonResponse(syncBody());
    });
    const client = await NexusClient.create({ ...testConfig, ttlMs: 150 });
    client.connectStream();
    const after = mock.syncCalls.length;
    await sleep(1_500);
    const refreshes = mock.syncCalls.length - after;
    client.close();

    // Once per TTL (plus the sync's own time), not every other TTL, and never more often.
    expect(refreshes).toBeGreaterThanOrEqual(6);
    expect(refreshes).toBeLessThanOrEqual(Math.ceil(1_500 / 150));
  });

  it('stops on close', async () => {
    mock = installFetch((url) =>
      url.endsWith('/v1/stream') ? jsonResponse({}, 503) : jsonResponse(syncBody()),
    );
    const client = await NexusClient.create({ ...testConfig, ttlMs: 50 });
    client.connectStream();
    client.close();
    const calls = mock.syncCalls.length;
    await sleep(300);
    expect(mock.syncCalls).toHaveLength(calls);
  });

  it('a clock stepped back does not stretch the freshening timer', async () => {
    mock = installFetch((url) =>
      url.endsWith('/v1/stream') ? jsonResponse({}, 503) : jsonResponse(syncBody()),
    );
    const client = await NexusClient.create({ ...testConfig, ttlMs: 100 });
    const real = Date.now.bind(Date);
    // The scheduling read sees a clock an hour behind the snapshot.
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() - 3_600_000);
    client.connectStream();
    spy.mockRestore();
    const after = mock.syncCalls.length;
    await sleep(400);
    client.close();
    expect(mock.syncCalls.length).toBeGreaterThan(after);
  });

  it('makes no further /v1/sync on freshening ticks while the service is locked', async () => {
    let locked = false;
    mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
      return locked ? jsonResponse({ error: 'service_locked' }, 423) : jsonResponse(syncBody());
    });
    const client = await NexusClient.create({ ...testConfig, ttlMs: 50 });
    locked = true;
    client.connectStream();
    await sleep(500);
    client.close();
    // The first tick's read meets the lock; the halt then holds every later tick for 5 minutes.
    expect(mock.syncCalls.length).toBeLessThanOrEqual(2);
  });

  it('arms no timer for a client that is already closed', async () => {
    mock = installFetch((url) =>
      url.endsWith('/v1/stream') ? jsonResponse({}, 503) : jsonResponse(syncBody()),
    );
    const client = await NexusClient.create({ ...testConfig, ttlMs: 50 });
    client.close();
    client.connectStream();
    await sleep(200);
    expect(mock.syncCalls).toHaveLength(1);
  });

  it('a second connectStream arms no second timer', async () => {
    mock = installFetch((url) =>
      url.endsWith('/v1/stream') ? jsonResponse({}, 503) : jsonResponse(syncBody()),
    );
    const client = await NexusClient.create({ ...testConfig, ttlMs: 100 });
    // Fake timers once the client exists, so the count does not depend on the event loop's load.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const reads = vi.spyOn(client, 'getFlagKeys');
      client.connectStream();
      client.connectStream();
      await vi.advanceTimersByTimeAsync(150);
      client.close();
      expect(reads).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads nothing on a tick while the stream is connected', async () => {
    mock = installFetch((url) =>
      url.endsWith('/v1/stream')
        ? new Response(new ReadableStream(), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
        : jsonResponse(syncBody()),
    );
    const client = await NexusClient.create({ ...testConfig, ttlMs: 50 });
    client.connectStream();
    await vi.waitFor(() => { expect(client.streamConnected).toBe(true); });
    const reads = vi.spyOn(client, 'getFlagKeys');
    await sleep(200);
    client.close();
    expect(reads).not.toHaveBeenCalled();
  });

  it('exposes the resolved TTL', async () => {
    mock = installFetch((url) =>
      url.endsWith('/v1/stream') ? jsonResponse({}, 503) : jsonResponse(syncBody()),
    );
    const client = await NexusClient.create({ ...testConfig, ttlMs: 1234 });
    expect(client.ttlMs).toBe(1234);
    client.close();
  });
});
