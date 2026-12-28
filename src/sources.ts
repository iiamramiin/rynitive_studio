import path from 'node:path'
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { root } from './safety.ts'
import { language, type DocumentState, type Listing } from './project.ts'

export class ProjectError extends Error {}
export const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const limit = 512 * 1024
const visible = (s: string) =>
  /^[\p{L}\p{N}_][\p{L}\p{N} _().+-]{0,179}$/u.test(s) &&
  !/[. ]$/.test(s) &&
  !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(s) &&
  !/^(?:node_modules|__pycache__|venv|credentials?|secrets?|passwords?|session|id_rsa|id_ed25519|tokens?)(?:\.|$)/i.test(
    s,
  )
const within = (dir: string, target: string) => {
  const rel = path.relative(dir, target)
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
}
function fail(): never {
  throw new ProjectError(
    'Use a supported source or folder inside this project. Hidden files, links and device names are blocked.',
  )
}
function inspect(file: string, folder: boolean) {
  const s = fs.lstatSync(file)
  if (
    s.isSymbolicLink() ||
    (folder ? !s.isDirectory() : !s.isFile() || s.nlink !== 1) ||
    path.relative(file, fs.realpathSync.native(file)) !== ''
  )
    fail()
  return s
}
function checkText(value: string) {
  if (
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]|\r(?!\n)/.test(value) ||
    !value.isWellFormed()
  )
    throw new ProjectError(
      'Use UTF-8 text without binary data, hidden direction controls or bare carriage returns.',
    )
  if (Buffer.byteLength(value) > limit) throw new ProjectError('Source files must fit within 512 KiB.')
}
export class Sources {
  constructor(
    readonly dir: string,
    private protectedDirs: string[] = [],
  ) {
    if (root(dir) !== dir) fail()
  }
  private resolve(relative: string, folder = false, newFile = false) {
    if (root(this.dir) !== this.dir || relative.length > 400) fail()
    const parts = relative === '' && folder ? [] : relative.split('/')
    let current = this.dir
    if (this.protectedDirs.some((d) => within(d, current))) fail()
    for (const [i, part] of parts.entries()) {
      if (!visible(part)) fail()
      current = path.join(current, part)
      if (!within(this.dir, current) || this.protectedDirs.some((d) => within(d, current))) fail()
      const isDir = folder || i < parts.length - 1
      if (!isDir && (!part.includes('.') || !language(part))) fail()
      if (!isDir && newFile && !fs.lstatSync(current, { throwIfNoEntry: false })) continue
      inspect(current, isDir)
    }
    return current
  }
  list(dir: string) {
    const base = this.resolve(dir, true)
    const items: Listing[] = []
    for (const e of fs.readdirSync(base, { withFileTypes: true })) {
      if (
        !visible(e.name) ||
        e.isSymbolicLink() ||
        (!e.isDirectory() && (!e.isFile() || !e.name.includes('.') || !language(e.name)))
      )
        continue
      try {
        this.resolve(dir ? dir + '/' + e.name : e.name, e.isDirectory())
      } catch {
        continue
      }
      items.push({ name: e.name, folder: e.isDirectory() })
      if (items.length > 2000)
        throw new ProjectError('More than 2,000 visible entries. Open a smaller project folder.')
    }
    return items.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
  }
  read(file: string, create = false): DocumentState {
    const full = this.resolve(file, false, create)
    if (create && !fs.lstatSync(full, { throwIfNoEntry: false }))
      return { file, content: '', version: null, bom: false, eol: 'LF' }
    const fd = fs.openSync(full, 'r')
    try {
      const s = fs.fstatSync(fd),
        actual = inspect(full, false)
      if (!s.isFile() || s.nlink !== 1 || s.dev !== actual.dev || s.ino !== actual.ino) fail()
      if (s.size > limit) throw new ProjectError('Source files must fit within 512 KiB.')
      const bytes = Buffer.alloc(s.size)
      if (fs.readSync(fd, bytes) !== s.size || fs.fstatSync(fd).size !== s.size)
        throw new ProjectError('Source changed while reading. Reopen it.')
      let content: string
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        throw new ProjectError('This source is not valid UTF-8.')
      }
      checkText(content)
      const crlf = content.includes('\r\n')
      if (crlf && /(?<!\r)\n/.test(content))
        throw new ProjectError('Mixed line endings. Normalize this file before editing it in Studio.')
      return {
        file,
        version: hash(bytes),
        content: content.replaceAll('\r\n', '\n'),
        eol: crlf ? 'CRLF' : 'LF',
        bom: bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191])),
      }
    } finally {
      fs.closeSync(fd)
    }
  }
  bytes(doc: DocumentState, content = doc.content) {
    if (content.includes('\r')) throw new ProjectError('Use normalized editor text.')
    const encoded =
      (doc.bom ? '\ufeff' : '') + (doc.eol === 'CRLF' ? content.replaceAll('\n', '\r\n') : content)
    checkText(encoded)
    return Buffer.from(encoded)
  }
  save(doc: DocumentState, content: string) {
    const data = this.bytes(doc, content)
    const full = this.resolve(doc.file, false, true)
    const tmp = path.join(path.dirname(full), '.rynitive-' + randomUUID() + '.tmp')
    const mode = doc.version === null ? 0o600 : inspect(full, false).mode & 0o777
    let created = false
    try {
      const fd = fs.openSync(tmp, 'wx', mode)
      created = true
      try {
        fs.writeFileSync(fd, data)
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      if (this.read(doc.file, true).version !== doc.version)
        throw new ProjectError('File changed on disk. Reopen it and review again.')
      if (doc.version === null) {
        // A new file must never replace a file created since preview.
        fs.copyFileSync(tmp, full, fs.constants.COPYFILE_EXCL)
        fs.unlinkSync(tmp)
      } else fs.renameSync(tmp, full)
      created = false
    } finally {
      if (created) fs.rmSync(tmp, { force: true })
    }
    const saved = this.read(doc.file)
    if (saved.version !== hash(data))
      throw new ProjectError('Save could not be verified. Reopen the file before continuing.')
    return saved
  }
}
