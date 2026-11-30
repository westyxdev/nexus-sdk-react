import type { NexusConfig } from './nexus-client';

/**
 * A 64-bit digest of the API key, prefixed by its length.
 *
 * The signature is React state, which a component inspector displays, and it only has to
 * answer "is this a different key" - so the key itself never goes in. Two independent 32-bit
 * lanes keep a collision between two keys of one application out of practical reach.
 */
export function fingerprint(apiKey: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const char of apiKey) {
    const code = char.codePointAt(0)!;
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hex = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
  return `${apiKey.length.toString(36)}:${hex(h2)}${hex(h1)}`;
}

const identities = new WeakMap<object, number>();
let nextIdentity = 0;

/** Encodes one option so that every distinct value - NaN, Infinity, -0, undefined - stays distinct. */
function part(value: unknown): string {
  if (value === undefined) return 'u';
  if (value === null) return 'z';
  switch (typeof value) {
    case 'number':
      return Object.is(value, -0) ? 'n-0' : `n${String(value)}`;
    case 'string':
      return `s${JSON.stringify(value)}`;
    case 'boolean':
      return value ? 'bt' : 'bf';
    case 'bigint':
      return `i${value.toString()}`;
    case 'symbol':
      return `y${String(value.description)}`;
    default:
      break;
  }
  // An inline array (sseReconnectCooldown) is a new object every render: compared by value.
  if (Array.isArray(value)) return `[${value.map(part).join(',')}]`;
  const ref = value;
  let id = identities.get(ref);
  if (id === undefined) {
    nextIdentity += 1;
    id = nextIdentity;
    identities.set(ref, id);
  }
  return `r${id}`;
}

/**
 * The part of the configuration that decides when a new client is needed.
 *
 * The client is recreated when one of these changes and not when the config object's identity
 * changes, so an inline `config={{ ... }}` does not tear the client down on every render.
 * `logger` and `streamObserver` are read when the client is created; replacing them requires
 * remounting the provider. Total: a config the client would refuse yields `'invalid'`, and the
 * refusal itself surfaces from `NexusClient.create` as a `NexusConfigError`.
 */
export function configSignature(config: unknown): string {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return 'invalid';
  try {
    const c = config as NexusConfig;
    return [
      part(c.baseUrl),
      // A keyless (developer-session) config has no key to digest.
      typeof c.apiKey === 'string' ? `k${fingerprint(c.apiKey)}` : part(c.apiKey),
      part(c.ttlMs),
      part(c.requestTimeoutMs),
      part(c.streamConnectTimeoutMs),
      part(c.streamIdleTimeoutMs),
      part(c.sseReconnectCooldown),
    ].join('|');
  } catch {
    return 'invalid';
  }
}
