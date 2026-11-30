import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NexusClient, NexusProvider, useConfig } from '../src/index';
import { type FetchMock, installFetch, jsonResponse, testConfig } from './support';

let mock: FetchMock | undefined;
let client: NexusClient | undefined;

afterEach(() => {
  cleanup();
  client?.close();
  client = undefined;
  mock?.restore();
  mock = undefined;
});

/** Kept as text: `JSON.parse` in the test would round the integer before the client ever saw it. */
const SYNC_BODY =
  `{"synced_at":"${new Date().toISOString()}","key_type":"pk","service_kind":"frontend",` +
  '"configs":{"theme":{"value":{"dark":true,"tags":["a"]},"source":"service"},' +
  '"limits":{"value":{"max":9007199254740993,"nested":{"min":1}},"source":"service"}}}';

function serve(): FetchMock {
  return installFetch((url) =>
    url.endsWith('/v1/stream') ? new Promise<Response>(() => undefined) : jsonResponse(SYNC_BODY),
  );
}

/** westyx/nexus/roadmap#170: a resolved config object must not be a mutable view into the shared snapshot. */
describe('cache isolation (westyx/nexus/roadmap#170)', () => {
  it('a getConfig() object is frozen, and a second read returns the original', async () => {
    mock = serve();
    client = await NexusClient.create(testConfig);

    const value = client.getConfig('theme') as { dark: boolean; tags: string[] };
    expect(() => {
      value.dark = false;
    }).toThrow(TypeError);
    expect(() => value.tags.push('b')).toThrow(TypeError);
    expect(client.getConfig('theme')).toEqual({ dark: true, tags: ['a'] });
  });

  it('a bigint-holding object is frozen too, and its bigint survives', async () => {
    mock = serve();
    client = await NexusClient.create(testConfig);

    const value = client.getConfig('limits') as { max: bigint; nested: { min: number } };
    expect(value.max).toBe(9007199254740993n);
    expect(() => {
      value.max = 1n;
    }).toThrow(TypeError);
    expect(() => {
      value.nested.min = 2;
    }).toThrow(TypeError);
    expect(client.getConfig('limits')).toEqual({ max: 9007199254740993n, nested: { min: 1 } });
  });

  it('a useConfig() object is frozen, and another component still reads the original', async () => {
    mock = serve();
    const errors: unknown[] = [];

    function Mutator(): React.ReactElement {
      const theme = useConfig<{ dark: boolean }>('theme');
      if (theme) {
        try {
          theme.dark = false;
        } catch (err) {
          errors.push(err);
        }
      }
      return <span>mutator</span>;
    }
    function Reader(): React.ReactElement {
      const theme = useConfig<{ dark: boolean }>('theme');
      return <span>reader: {String(theme?.dark)}</span>;
    }
    render(
      <NexusProvider config={testConfig}>
        <Mutator />
        <Reader />
      </NexusProvider>,
    );
    await screen.findByText('reader: true');
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((err) => err instanceof TypeError)).toBe(true);
  });
});
