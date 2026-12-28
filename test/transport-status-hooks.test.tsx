import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NexusProvider,
  useNexus,
  useNexusConnectionState,
  useNexusLastSyncError,
  type NexusClient,
} from '../src';
import { sameValue } from '../src/equality';
import { installFetch, jsonResponse, syncBody } from './support';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('transport sync error hooks (#691)', () => {
  it('sameValue treats distinct Error instances as unequal', () => {
    const shared = new Error('same');
    expect(sameValue(shared, shared)).toBe(true);
    expect(sameValue(new Error('a'), new Error('a'))).toBe(false);
    expect(sameValue(new Error('a'), {})).toBe(false);
  });

  it('tracks online, offline (network/5xx), degraded (402/423/429), and consecutive Error re-renders', async () => {
    vi.useFakeTimers();
    let mode: 'ok' | 'err1' | 'err2' | '503' | '402' | '423' | '429' = 'ok';
    const mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return jsonResponse({}, 503);
      if (mode === 'err1') return Promise.reject(new TypeError('first error'));
      if (mode === 'err2') return Promise.reject(new TypeError('second error'));
      if (mode === '503') return jsonResponse({ error: 'unavailable' }, 503);
      if (mode === '402') return jsonResponse({ error: 'payment_required' }, 402);
      if (mode === '423') return jsonResponse({ error: 'service_locked' }, 423);
      if (mode === '429') return jsonResponse({ error: 'rate_limited' }, 429);
      return jsonResponse(syncBody());
    });

    const seen: (string | null)[] = [];
    let clientRef: NexusClient | undefined;
    function Status() {
      clientRef = useNexus();
      const err = useNexusLastSyncError();
      const state = useNexusConnectionState();
      seen.push(err?.message ?? null);
      return (
        <div>
          <span data-testid="state">{state}</span>
          <span data-testid="err">{err?.message ?? 'none'}</span>
        </div>
      );
    }

    try {
      render(
        <NexusProvider
          config={{ baseUrl: 'https://blue-ocean-a5rx7.westyx.dev', apiKey: 'wxp_test' }}
        >
          <Status />
        </NexusProvider>,
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId('state').textContent).toBe('online');

      mode = 'err1';
      await act(async () => {
        await clientRef!.sync().catch(() => undefined);
      });
      expect(screen.getByTestId('state').textContent).toBe('offline');
      expect(screen.getByTestId('err').textContent).toBe('first error');

      mode = 'err2';
      await act(async () => {
        await clientRef!.sync().catch(() => undefined);
      });
      expect(screen.getByTestId('err').textContent).toBe('second error');
      expect(seen).toContain('first error');
      expect(seen).toContain('second error');

      mode = '402';
      await act(async () => {
        await clientRef!.sync().catch(() => undefined);
      });
      expect(screen.getByTestId('state').textContent).toBe('degraded');
      expect(screen.getByTestId('err').textContent).toBe('none');

      mode = '503';
      await act(async () => {
        await clientRef!.sync().catch(() => undefined);
      });
      // Billing hold is still active, so state remains degraded while error updates.
      expect(screen.getByTestId('state').textContent).toBe('degraded');
      expect(screen.getByTestId('err').textContent).not.toBe('none');

      mode = 'ok';
      await act(async () => {
        await clientRef!.sync();
      });
      expect(screen.getByTestId('state').textContent).toBe('online');
      expect(screen.getByTestId('err').textContent).toBe('none');

      mode = '503';
      await act(async () => {
        await clientRef!.sync().catch(() => undefined);
      });
      expect(screen.getByTestId('state').textContent).toBe('offline');
      expect(screen.getByTestId('err').textContent).not.toBe('none');

      mode = '423';
      await act(async () => {
        await clientRef!.sync().catch(() => undefined);
      });
      expect(screen.getByTestId('state').textContent).toBe('degraded');
      expect(screen.getByTestId('err').textContent).toBe('none');

      mode = 'ok';
      await act(async () => {
        await clientRef!.sync();
      });
      mode = '429';
      await act(async () => {
        await clientRef!.sync().catch(() => undefined);
      });
      expect(screen.getByTestId('state').textContent).toBe('degraded');
      expect(screen.getByTestId('err').textContent).toBe('none');
    } finally {
      mock.restore();
    }
  });
});
