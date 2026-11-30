import { defineConfig } from 'tsup';
import pkg from './package.json' with { type: 'json' };

export default defineConfig({
  define: {
    __NEXUS_SDK_VERSION__: JSON.stringify(pkg.version),
  },
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  // No Rollup tree-shaking pass: it drops the banner's directive. The consumer's
  // bundler tree-shakes this package anyway (`sideEffects: false`).
  treeshake: false,
  target: 'es2022',
  // React is a peer dependency and must resolve from the consumer's tree.
  // The shared core is deliberately NOT external: it is compiled from
  // src/core and bundled in, so a consumer installs one package.
  external: ['react', 'react/jsx-runtime'],
  // The package is client-only, so a React Server Component may import the
  // provider and hooks directly and Next.js renders them as a client boundary.
  banner: { js: "'use client';" },
  // The package declares "type": "module", so the ESM output keeps the plain
  // .js extension and the CommonJS output is marked .cjs. Declarations follow
  // the same rule, which is what lets an `import` consumer and a `require`
  // consumer each resolve types that match the module kind they are given.
  outExtension({ format }) {
    return format === 'esm'
      ? { js: '.js', dts: '.d.ts' }
      : { js: '.cjs', dts: '.d.cts' };
  },
});
