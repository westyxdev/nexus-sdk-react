import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import {
  NexusProvider,
  type NexusSyncError,
  useNexusDegraded,
  useNexusHaltReason,
  useNexusKind,
  useNexusQuarantinedUntil,
  useNexusSync,
  useNexusSyncErrors,
} from '../src/index';
import { type FetchMock, installFetch, jsonResponse, syncBody, testConfig } from './support';

let mock: FetchMock | undefined;

afterEach(() => {
  cleanup();
  mock?.restore();
  mock = undefined;
});

const never = (): Promise<Response> => new Promise<Response>(() => undefined);

describe('status hooks', () => {
  it('useNexusDegraded and useNexusHaltReason follow a 423 and its recovery', async () => {
    let locked = false;
    mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return never();
      return locked ? jsonResponse({ error: 'service_locked' }, 423) : jsonResponse(syncBody());
    });

    function Status(): React.ReactElement {
      const degraded = useNexusDegraded();
      const reason = useNexusHaltReason();
      const sync = useNexusSync();
      return (
        <button onClick={() => void sync().catch(() => undefined)}>
          {String(degraded)}/{reason ?? 'none'}
        </button>
      );
    }
    render(
      <NexusProvider config={testConfig}>
        <Status />
      </NexusProvider>,
    );
    await screen.findByText('false/none');

    locked = true;
    screen.getByText('false/none').click();
    await screen.findByText('true/service_locked');

    locked = false;
    screen.getByText('true/service_locked').click();
    expect(await screen.findByText('false/none')).toBeDefined();
  });

  it('useNexusSyncErrors exposes what the server left out, kept across a 304', async () => {
    let calls = 0;
    mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return never();
      calls += 1;
      if (calls > 1) return new Response(null, { status: 304 });
      return jsonResponse(
        syncBody({
          errors: [{ resource_type: 'config', key: 'db.url', code: 'secret_unresolved' }],
        }),
        200,
        { ETag: '"v1"' },
      );
    });
    const seen: (readonly NexusSyncError[])[] = [];

    function Errors(): React.ReactElement {
      const errors = useNexusSyncErrors();
      const sync = useNexusSync();
      seen.push(errors);
      return (
        <button onClick={() => void sync().catch(() => undefined)}>
          {errors.map((e) => `${e.resourceType}:${e.key}:${e.code}`).join(',')}
        </button>
      );
    }
    render(
      <NexusProvider config={testConfig}>
        <Errors />
      </NexusProvider>,
    );
    await screen.findByText('config:db.url:secret_unresolved');

    const before = seen.length;
    screen.getByText('config:db.url:secret_unresolved').click();
    await waitFor(() => { expect(mock!.syncCalls).toHaveLength(2); });
    expect(screen.getByText('config:db.url:secret_unresolved')).toBeDefined();
    expect(new Set(seen.slice(before - 1)).size).toBe(1);
  });

  it('useNexusKind reports the service_kind the backend sends', async () => {
    mock = installFetch((url) =>
      url.endsWith('/v1/stream') ? never() : jsonResponse(syncBody({ service_kind: 'frontend' })),
    );
    function Kind(): React.ReactElement {
      return <span>kind: {useNexusKind()}</span>;
    }
    render(
      <NexusProvider config={testConfig}>
        <Kind />
      </NexusProvider>,
    );
    expect(await screen.findByText('kind: frontend')).toBeDefined();
  });

  it('useNexusQuarantinedUntil follows a 429 quarantine and clears on recovery', async () => {
    let quarantined = false;
    mock = installFetch((url) => {
      if (url.endsWith('/v1/stream')) return never();
      if (quarantined) {
        return jsonResponse(
          { error: 'quarantined', expires_at: new Date(Date.now() + 60_000).toISOString(), reason: 'test' },
          429,
        );
      }
      return jsonResponse(syncBody());
    });

    function QuarantineStatus(): React.ReactElement {
      const until = useNexusQuarantinedUntil();
      const sync = useNexusSync();
      return (
        <button onClick={() => void sync().catch(() => undefined)}>
          {until === null ? 'none' : 'quarantined'}
        </button>
      );
    }

    render(
      <NexusProvider config={testConfig}>
        <QuarantineStatus />
      </NexusProvider>,
    );
    await screen.findByText('none');

    quarantined = true;
    screen.getByText('none').click();
    await screen.findByText('quarantined');

    quarantined = false;
    screen.getByText('quarantined').click();
    expect(await screen.findByText('none')).toBeDefined();
  });
});
