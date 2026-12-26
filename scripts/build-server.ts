import { build } from 'esbuild';

/** Bundles workspace TypeScript; npm packages stay external and come from node_modules. */
await build({
  entryPoints: ['apps/server/src/index.ts', 'scripts/seed.ts', 'scripts/fetch-data.ts', 'scripts/test-mcp.ts'],
  outdir: 'apps/server/dist',
  entryNames: '[name]',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  logLevel: 'info',
  plugins: [{
    name: 'external-packages',
    setup(b) {
      b.onResolve({ filter: /^[^./]/ }, ({ path, kind }) =>
        (kind === 'entry-point' || path.startsWith('@twiggy/') || /^[A-Za-z]:/.test(path) ? undefined : { path, external: true }));
    },
  }],
});
