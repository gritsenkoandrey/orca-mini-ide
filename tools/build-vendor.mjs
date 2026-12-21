// Copies third-party code into the plugin: Orca frames have no bundler and no network.
// Run after changing tools/shiki-entry.mjs or the shiki version: `npm run vendor`.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
await build({
  entryPoints: [root + 'tools/shiki-entry.mjs'],
  outfile: root + 'editor/vendor/shiki.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'eof',
  logLevel: 'info'
})
