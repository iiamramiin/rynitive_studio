import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import pkg from '../package.json' with { type: 'json' }

test(
  'an existing portable build cannot bypass a source build or mask its failure',
  {
    skip: process.platform !== 'win32',
  },
  (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio launcher '))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4 }))
    const script = 'Start-Rynitive-Studio.cmd'
    fs.copyFileSync(script, path.join(dir, script))
    const release = path.join(dir, 'release', pkg.productName + ' ' + pkg.version)
    fs.mkdirSync(release, { recursive: true })
    // This fixture cannot start Electron or install anything. Fail the build on purpose.
    for (const file of ['.bin/tsc.cmd', 'electron/dist/electron.exe', 'esbuild/package.json']) {
      const name = path.join(dir, 'node_modules', file)
      fs.mkdirSync(path.dirname(name), { recursive: true })
      fs.writeFileSync(name, '')
    }
    fs.writeFileSync(path.join(dir, 'npm.cmd'), '@echo %*>>calls.txt\r\n@exit /b 1\r\n')
    const result = spawnSync('cmd.exe', ['/d', '/c', script], {
      cwd: dir,
      windowsHide: true,
      input: '\n',
      encoding: 'utf8',
      timeout: 10000,
      env: { ...process.env, PATH: [dir, path.dirname(process.execPath), process.env.PATH].join(';') },
    })
    assert.equal(result.status, 1, result.stdout + result.stderr)
    assert.match(result.stdout, /Building current source/)
    assert.equal(fs.readFileSync(path.join(dir, 'calls.txt'), 'utf8').trim(), 'run build')
    assert.deepEqual(fs.readdirSync(release), [])
  },
)
