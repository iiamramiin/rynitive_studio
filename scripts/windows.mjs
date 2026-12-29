import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { downloadArtifact } from '@electron/get'
import extract from 'extract-zip'
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'))
const pkg = read('package.json')
const lock = read('package-lock.json').packages
const version = pkg.devDependencies.electron
const checksums = read('node_modules/electron/checksums.json')
const destination = path.resolve('release', pkg.productName + ' ' + pkg.version)
const launcher = fs.readFileSync('Start-Rynitive-Studio.cmd', 'utf8')
if (!launcher.includes('set "app=release\\' + path.basename(destination) + '"'))
  throw Error('Update the portable version in Start-Rynitive-Studio.cmd before packaging.')
if (fs.existsSync(destination)) throw Error(`Move the existing ${destination} directory before rebuilding.`)
const checked = (file, hash, alg, encoding) => {
  if (createHash(alg).update(fs.readFileSync(file)).digest(encoding) !== hash)
    throw Error('Dependency checksum mismatch.')
}
const zip =
  process.env.ELECTRON_WIN_ZIP ||
  (await downloadArtifact({ artifactName: 'electron', version, arch: 'x64', platform: 'win32', checksums }))
checked(zip, checksums['electron-v' + version + '-win32-x64.zip'], 'sha256', 'hex')
// The launcher treats the final directory as ready. Publish only a complete build.
fs.mkdirSync(path.dirname(destination), { recursive: true })
const out = fs.mkdtempSync(path.resolve('release/.pack-'))
const resource = path.join(out, 'resources'),
  app = path.join(resource, 'app')
const discard = () => fs.rmSync(out, { recursive: true, force: true, maxRetries: 3 })
process.once('exit', discard)
await extract(zip, { dir: out })
fs.renameSync(path.join(out, 'electron.exe'), path.join(out, pkg.productName + '.exe'))
fs.rmSync(path.join(resource, 'default_app.asar'), { force: true })
fs.mkdirSync(app, { recursive: true })
fs.writeFileSync(
  path.join(app, 'package.json'),
  JSON.stringify({ name: pkg.name, productName: pkg.productName, version: pkg.version, main: pkg.main }),
)
for (const name of ['main.cjs', 'preload.cjs', 'console-host.cjs', 'ui.js', 'ui.css', 'index.html']) {
  fs.mkdirSync(path.join(app, 'dist'), { recursive: true })
  fs.copyFileSync(path.join('dist', name), path.join(app, 'dist', name))
}
fs.cpSync('vendor/node-pty', path.join(app, 'vendor', 'node-pty'), { recursive: true })
const codex = 'node_modules/@openai/codex-win32-x64'
let vendor = codex
if (process.platform !== 'win32' || !fs.existsSync(codex)) {
  const tmp = fs.mkdtempSync(path.resolve('release/build-'))
  const spec = '@openai/codex@' + pkg.dependencies['@openai/codex'] + '-win32-x64'
  const tgz =
    process.env.CODEX_WIN_TGZ ||
    path.resolve(
      tmp,
      execFileSync(
        process.execPath,
        [process.env.npm_execpath, 'pack', '--ignore-scripts', '--silent', spec],
        { cwd: tmp, encoding: 'utf8' },
      ).trim(),
    )
  checked(tgz, lock[codex].integrity.slice('sha512-'.length), 'sha512', 'base64')
  execFileSync('tar', ['-xzf', path.resolve(tgz), '-C', tmp])
  vendor = path.join(tmp, 'package')
}
fs.cpSync(path.join(vendor, 'vendor', 'x86_64-pc-windows-msvc'), path.join(resource, 'codex'), {
  recursive: true,
})
const licenses = [
  ...['node-pty', '@xterm/xterm'].map(
    (name) =>
      name +
      ' ' +
      read('vendor/' + name + '/package.json').version +
      '\n' +
      fs.readFileSync('vendor/' + name + '/LICENSE', 'utf8'),
  ),
  'Codex CLI ' +
    pkg.dependencies['@openai/codex'] +
    ' · OpenAI · https://github.com/openai/codex · Apache-2.0 (CODEX-LICENSE.txt)',
]
for (const [dir, entry] of Object.entries(lock)) {
  if (!dir || entry.dev || dir.includes('@openai/') || !fs.existsSync(dir)) continue
  const file = fs.readdirSync(dir).find((f) => /^license/i.test(f))
  if (file)
    licenses.push(dir.slice(13) + ' ' + entry.version + '\n' + fs.readFileSync(path.join(dir, file), 'utf8'))
  else if (dir.endsWith('react-compiler-runtime'))
    licenses.push('react-compiler-runtime\n' + fs.readFileSync('node_modules/react/LICENSE', 'utf8'))
}
fs.writeFileSync(path.join(out, 'THIRD-PARTY.txt'), licenses.join('\n\n'))
for (const name of [
  'CODEX-LICENSE.txt',
  'RTLGYM-LICENSE.txt',
  'README.md',
  'CAPABILITIES.md',
  'ARCHITECTURE.md',
])
  if (fs.existsSync(name)) fs.copyFileSync(name, path.join(out, name))
fs.mkdirSync(path.join(out, 'worker'))
for (const name of ['bridge.py', 'benches.py', 'build.py', 'inputs.json', 'Dockerfile'])
  fs.copyFileSync(path.join('worker', name), path.join(out, 'worker', name))
fs.cpSync('worker/led_blinker', path.join(out, 'worker', 'led_blinker'), { recursive: true })
// A source-only build can omit the checkout. Release builds include just the pinned text files.
if (process.env.RTLGYM_SOURCE) {
  const source = fs.realpathSync(process.env.RTLGYM_SOURCE)
  const inputs = read('worker/inputs.json')
  for (const [name, digest] of Object.entries(inputs)) {
    const file = fs.realpathSync(path.resolve(source, name))
    const relative = path.relative(source, file)
    if (path.isAbsolute(relative) || relative.startsWith('..') || relative.split(path.sep).join('/') !== name)
      throw Error('Invalid RTLGym input path: ' + name)
    const dest = path.join(out, 'worker', 'inputs', name)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'))
    checked(dest, digest, 'sha256', 'hex')
  }
  console.log('Packaged and verified %d RTLGym inputs.', Object.keys(inputs).length)
}
fs.accessSync(path.join(resource, 'codex', 'bin', 'codex.exe'))
fs.renameSync(out, destination)
process.off('exit', discard)
console.log(`Windows x64 directory ready in ${destination}.`)
