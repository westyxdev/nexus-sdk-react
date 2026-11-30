import type { ReactNode } from 'react';

export interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

export interface FetchMock {
  readonly calls: FetchCall[];
  readonly syncCalls: FetchCall[];
  readonly streamCalls: FetchCall[];
  restore(): void;
}

export type FetchResponder = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

export function installFetch(responder: FetchResponder): FetchMock {
  const calls: FetchCall[] = [];
  const original = globalThis.fetch;

  globalThis.fetch = async (input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : String(input);
    calls.push({ url, init });

    const abortError = (): Error => {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      return err;
    };

    const signal = init?.signal;
    if (signal?.aborted) throw abortError();
    if (!signal) return responder(url, init);

    return await new Promise<Response>((resolve, reject) => {
      const onAbort = (): void => { reject(abortError()); };
      signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve(responder(url, init)).then(
        (response) => {
          signal.removeEventListener('abort', onAbort);
          if (signal.aborted) reject(abortError());
          else resolve(response);
        },
        (err: unknown) => {
          signal.removeEventListener('abort', onAbort);
          reject(err instanceof Error ? err : new Error('responder rejected'));
        },
      );
    });
  };

  return {
    calls,
    get syncCalls() {
      return calls.filter((c) => c.url.endsWith('/v1/sync'));
    },
    get streamCalls() {
      return calls.filter((c) => c.url.endsWith('/v1/stream'));
    },
    restore() {
      globalThis.fetch = original;
    },
  };
}

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export function streamResponse(chunks: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

export function syncBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    synced_at: new Date().toISOString(),
    key_type: 'pk',
    service_kind: 'frontend',
    configs: { 'api.url': { value: 'https://api.example.com', source: 'service' } },
    flags: { 'banner.enabled': { is_active: true, source: 'service' } },
    ...overrides,
  };
}

export const testConfig = {
  baseUrl: 'https://blue-ocean-a5rx7.westyx.dev',
  apiKey: 'wxp_test_key',
};

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Renders children inside the provider with the standard test configuration. */
export function wrapper(children: ReactNode): ReactNode {
  return children;
}
