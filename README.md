# @westyx-nexus/sdk-react

Official React SDK for [Westyx Nexus](https://westyx.dev) - configs and feature flags delivered to
the browser and kept current: one sync fills an in-memory snapshot, a live stream pushes every
change, and a read never waits for the network.

**Documentation: [docs.westyx.dev/sdks/react](https://docs.westyx.dev/sdks/react)** - start with
[Getting started with Next.js](https://docs.westyx.dev/sdks/react/getting-started).

## Packages

| Package | What it gives you |
|---|---|
| `@westyx-nexus/sdk-react` | `NexusProvider`, the hooks, and `NexusClient` |
| `@westyx-nexus/openfeature-provider-react` | The OpenFeature provider for `@openfeature/react-sdk` |

Both require React 18 or newer and share one version number. Latest release: **v0.24.0**.

## Install

```bash
npm install @westyx-nexus/sdk-react
```

The SDK accepts only a **public key** (`wxp_...`), created on a frontend service in the Nexus console.
A public key never receives a secret; read secrets in server code with a backend SDK.

## Next.js

```tsx
// app/layout.tsx - a Server Component; the SDK's build is marked 'use client'
import type { ReactNode } from 'react';
import { NexusProvider } from '@westyx-nexus/sdk-react';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <NexusProvider
          config={{
            baseUrl: process.env.NEXT_PUBLIC_NEXUS_BASE_URL!,
            apiKey: process.env.NEXT_PUBLIC_NEXUS_API_KEY!,
          }}
          loadingFallback={<p>Loading...</p>}
        >
          {children}
        </NexusProvider>
      </body>
    </html>
  );
}
```

```tsx
// app/page.tsx
'use client';

import { useConfig, useFlag } from '@westyx-nexus/sdk-react';

export default function Home() {
  const newCheckout = useFlag('new.checkout');
  const currency = useConfig<string>('checkout.currency') ?? 'EUR';
  return <p>{newCheckout ? 'New checkout' : 'Classic checkout'} - prices in {currency}</p>;
}
```

The [walkthrough](https://docs.westyx.dev/sdks/react/getting-started) covers the environment
variables, the server side with the Node.js SDK, a Vite variant and the errors you may meet.

## What to know

- **Status hooks.** `useNexusDegraded()` is `true` while reads come from a snapshot the client cannot
  refresh; `useNexusHaltReason()` says why (`'service_locked'`, `'unauthorized'`, ...),
  `useNexusLastSyncError()` returns the latest transport/timeout/5xx/oversized/invalid-JSON sync
  error, `useNexusConnectionState()` reports `'online' | 'offline' | 'degraded'`, and
  `useNexusSyncErrors()` lists what the server left out of the last payload.
- **Config values are frozen.** An object or array from `useConfig` / `getConfig` throws on mutation
  in strict mode, so no component can change what another one reads. Copy it to edit it.
- **Cancel stale AB evaluations.** `useEvaluateAB()` takes an `AbortSignal` as its fourth argument;
  abort it in the effect cleanup so a slow answer for the previous user cannot land last.
- **`http:` only on loopback.** A remote `baseUrl` must be `https:`; the keyless developer session
  (`config={{}}`) works only on a loopback origin.
- **Browser main thread only.** The provider renders in a browser tab; it is not supported in a Web
  or Service Worker.
- **OpenFeature.** `@westyx-nexus/openfeature-provider-react` needs `@westyx-nexus/sdk-react`
  `>=0.24.0` and `@openfeature/web-sdk` `^1.10.0` as peers.

## Version history

Each release, with migration steps for the breaking ones: [CHANGELOG.md](CHANGELOG.md) and the
[version history](https://docs.westyx.dev/sdks/react/version-history) page.

## Building from source

```bash
npm ci
npm run lint && npm run typecheck
npm test
npm run build
```

The OpenFeature bridge lives in `openfeature/`, with its own `package.json`. The browser client is
compiled in from the shared core; `npm run verify:core` checks the copy against its manifest.

## License

MIT
