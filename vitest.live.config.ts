import { defineConfig } from 'vitest/config';

// The live check of the store readers: needs the network, so it is not part of `npm test`.
export default defineConfig({
  test: { name: 'live', environment: 'node', include: ['packages/discovery/live/**/*.live.test.ts'] },
});
