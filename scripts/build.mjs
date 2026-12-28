import { build } from 'esbuild'
import fs from 'node:fs'
fs.mkdirSync('dist', { recursive: true })
const shared = { bundle: true, minify: true, legalComments: 'eof', logLevel: 'info' }
await build({
  ...shared,
  entryPoints: ['src/main.ts', 'src/preload.ts', 'src/console-host.ts'],
  outdir: 'dist',
  platform: 'node',
  external: ['electron'],
  format: 'cjs',
  target: 'node24',
  outExtension: { '.js': '.cjs' },
})
await build({
  ...shared,
  entryPoints: ['ui/index.tsx'],
  outfile: 'dist/ui.js',
  platform: 'browser',
  target: 'chrome140',
  define: { 'process.env.NODE_ENV': '"production"' },
})
fs.copyFileSync('ui/index.html', 'dist/index.html')
