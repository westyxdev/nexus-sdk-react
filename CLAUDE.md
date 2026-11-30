# Nexus React SDK

This is one of the Westyx Nexus SDKs - three browser SDKs (Angular, React, Vue) and eight backend SDKs (Go, .NET, Node.js, Python, Spring Boot, Kotlin, PHP, Rust) sharing one wire contract against the Nexus API. Two invariants apply everywhere: `is_public` was removed from the sync contract (2026-05-25) - this SDK's public (`wxp_`) key receives all configs and flags with no per-item visibility filter, and never a secret; and every release is **tag-driven** - a pushed `vX.Y.Z` git tag on a commit reachable from `origin/main` triggers the publish pipeline, a `main` commit alone releases nothing. This file covers only this repository's own identity, build, test and release commands.

## Identity
- Package: `@westyx-nexus/sdk-react` (npmjs.com)
- Minimum: `react` peerDep `>=18.0.0` (uses `useSyncExternalStore`)

## Build / test
- Build: `npm run build` (`tsup`)
- Test: `npm test` (Vitest); `cd openfeature && npm ci --legacy-peer-deps && npm test` for the bridge

## Release
Tag-driven. Push a semver tag `vX.Y.Z` on a commit reachable from `origin/main`; CI runs `npm publish` to npmjs.com. The package version comes from the tag (`GITHUB_REF_NAME`); committing to `main` does not release. No tag = no release.

## Docs to update on release
- `CHANGELOG.md`, and the "Latest release" line of this repo's README
- The `public-documentation` repository's `sdks/react` directory, sibling to this repo - `version-history.mdx`, the latest release on `index.mdx`, and any page whose behaviour changed
