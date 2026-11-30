import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useEffect, useState } from 'react';
import { NexusClosedError, NexusProvider, useEvaluateAB } from '../src/index';
import { type FetchMock, installFetch, jsonResponse, sleep, syncBody, testConfig } from './support';

let mock: FetchMock | undefined;

afterEach(() => {
  cleanup();
  mock?.restore();
  mock = undefined;
});

type EvaluateAB = ReturnType<typeof useEvaluateAB>;

const evaluateCalls = (m: FetchMock) => m.calls.filter((c) => c.url.endsWith('/v1/flags/evaluate-ab'));

/** Answers evaluate-ab with `on: true` for every user after `delay(userId)` milliseconds. */
function serve(delay: (userId: string) => number = () => 0): FetchMock {
  return installFetch(async (url, init) => {
    if (url.endsWith('/v1/stream')) return new Promise<Response>(() => undefined);
    if (url.endsWith('/v1/flags/evaluate-ab')) {
      const { user_id: userId } = JSON.parse(init?.body as string) as { user_id: string };
      await sleep(delay(userId));
      return jsonResponse({ results: { [`for-${userId}`]: true } });
    }
    return jsonResponse(syncBody());
  });
}

describe('useEvaluateAB - cancellation', () => {
  it('aborts the request when the caller signal aborts', async () => {
    mock = serve(() => 500);
    let evaluate: EvaluateAB | undefined;
    function Child(): React.ReactElement {
      evaluate = useEvaluateAB();
      return <span>ready</span>;
    }
    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await screen.findByText('ready');

    const controller = new AbortController();
    const pending = evaluate!(['x'], 'u1', {}, controller.signal);
    await sleep(10);
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    expect(evaluateCalls(mock)[0]!.init?.signal?.aborted).toBe(true);
  });

  it('a superseded user evaluation cannot overwrite the current one', async () => {
    mock = serve((user) => (user === 'alice' ? 200 : 10));
    function Child({ user }: { user: string }): React.ReactElement {
      const evaluate = useEvaluateAB();
      const [shown, setShown] = useState('none');
      useEffect(() => {
        const controller = new AbortController();
        evaluate(['x'], user, {}, controller.signal)
          .then((r) => { setShown(Object.keys(r).join(',')); })
          .catch(() => undefined);
        return () => { controller.abort(); };
      }, [evaluate, user]);
      return <span>shown: {shown}</span>;
    }
    const view = render(
      <NexusProvider config={testConfig}>
        <Child user="alice" />
      </NexusProvider>,
    );
    const activeMock = mock;
    await screen.findByText('shown: none');
    await waitFor(() => { expect(evaluateCalls(activeMock)).toHaveLength(1); });
    view.rerender(
      <NexusProvider config={testConfig}>
        <Child user="bob" />
      </NexusProvider>,
    );
    await screen.findByText('shown: for-bob');
    await sleep(250);
    expect(screen.getByText('shown: for-bob')).toBeDefined();
    expect(evaluateCalls(mock)[0]!.init?.signal?.aborted).toBe(true);
  });

  it('an already-aborted caller signal makes no request', async () => {
    mock = serve();
    let evaluate: EvaluateAB | undefined;
    function Child(): React.ReactElement {
      evaluate = useEvaluateAB();
      return <span>ready</span>;
    }
    render(
      <NexusProvider config={testConfig}>
        <Child />
      </NexusProvider>,
    );
    await screen.findByText('ready');

    const controller = new AbortController();
    controller.abort(new Error('gone'));
    await expect(evaluate!(['x'], 'u1', {}, controller.signal)).rejects.toThrow('gone');
    await sleep(10);
    expect(evaluateCalls(mock)).toHaveLength(0);
  });

  it('a call after unmount makes no request and rejects with NexusClosedError', async () => {
    mock = serve();
    let evaluate: EvaluateAB | undefined;
    function Child(): React.ReactElement {
      evaluate = useEvaluateAB();
      return <span>child</span>;
    }
    function App({ show }: { show: boolean }): React.ReactElement {
      return (
        <NexusProvider config={testConfig}>
          <span>ready</span>
          {show ? <Child /> : null}
        </NexusProvider>
      );
    }
    const view = render(<App show />);
    await screen.findByText('child');
    view.rerender(<App show={false} />);
    await waitFor(() => { expect(screen.queryByText('child')).toBeNull(); });

    await expect(evaluate!(['x'], 'u1')).rejects.toBeInstanceOf(NexusClosedError);
    await sleep(10);
    expect(evaluateCalls(mock)).toHaveLength(0);
  });

  it('a child effect calling it under Strict Mode is not refused', async () => {
    mock = serve();
    const outcomes: string[] = [];
    function Leaf({ evaluate }: { evaluate: EvaluateAB }): React.ReactElement {
      useEffect(() => {
        evaluate(['x'], 'u1').then(
          () => { outcomes.push('ok'); },
          (err: unknown) => { outcomes.push(err instanceof Error ? err.name : 'error'); },
        );
      }, [evaluate]);
      return <span>leaf</span>;
    }
    function Parent(): React.ReactElement {
      return <Leaf evaluate={useEvaluateAB()} />;
    }
    render(
      <StrictMode>
        <NexusProvider config={testConfig}>
          <Parent />
        </NexusProvider>
      </StrictMode>,
    );
    await screen.findByText('leaf');
    await waitFor(() => { expect(outcomes.length).toBeGreaterThanOrEqual(2); });
    expect(outcomes).not.toContain('NexusClosedError');
    expect(outcomes).toContain('ok');
  });

  it('a deferred call whose signal aborts meanwhile is refused with its reason', async () => {
    mock = serve();
    const outcomes: unknown[] = [];
    function Leaf({ evaluate }: { evaluate: EvaluateAB }): React.ReactElement {
      useEffect(() => {
        const controller = new AbortController();
        evaluate(['x'], 'u1', {}, controller.signal).catch((err: unknown) => {
          outcomes.push(err);
        });
        controller.abort('superseded');
      }, [evaluate]);
      return <span>leaf</span>;
    }
    function Parent(): React.ReactElement {
      return <Leaf evaluate={useEvaluateAB()} />;
    }
    render(
      <StrictMode>
        <NexusProvider config={testConfig}>
          <Parent />
        </NexusProvider>
      </StrictMode>,
    );
    await screen.findByText('leaf');
    await waitFor(() => { expect(outcomes.length).toBeGreaterThanOrEqual(2); });
    // The re-mount's call is the deferred one: refused with the caller's reason, without a request.
    expect(outcomes).toContain('superseded');
    expect(evaluateCalls(mock).length).toBeLessThanOrEqual(1);
  });
});
