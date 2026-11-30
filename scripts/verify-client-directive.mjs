#!/usr/bin/env node
/**
 * Asserts that every built entry file opens with the 'use client' directive.
 *
 * Without it a React Server Component that imports the provider fails the
 * Next.js build with "createContext is not a function", and a bundler step that
 * drops the directive does so with only a warning.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const directive = /^\s*(['"])use client\1;?/;

let failed = false;
for (const file of ['index.js', 'index.cjs']) {
  const head = readFileSync(join(dist, file), 'utf8').slice(0, 200);
  if (!directive.test(head)) {
    console.error(`dist/${file} does not start with the 'use client' directive.`);
    failed = true;
  }
}
if (failed) process.exit(1);
console.log("dist/index.js and dist/index.cjs start with 'use client'.");
