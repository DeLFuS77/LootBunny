// Bundles the server into one file. Installed packages stay outside the bundle, except the
// workspace's own packages, which are TypeScript and must be compiled in.
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const { dependencies } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const external = Object.keys(dependencies).filter((name) => !name.startsWith('@lootbunny/'));

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: 'dist/main.js',
  external: [...external, ...external.map((name) => `${name}/*`)],
  logLevel: 'info',
});
