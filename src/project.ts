/**
 * What the project can tell about a draft: the files it probably means, the
 * lines that match it, and the project's own names (so that a misheard
 * "read me" or "deep sea harness" can be recognized).
 *
 * Read-only and bounded. Git runs without a shell and with the repository
 * settings that could start other programs turned off.
 *
 * @module @natgurlain/dsh-prompt-improver/project
 */

import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'

export interface ProjectContext {
  /** The folder's name. */
  name: string
  /** Every known file, relative, with forward slashes. */
  files: readonly string[]
  /** Files the draft probably refers to, best first. */
  relevant: ReadonlyArray<{ path: string; lines: readonly string[] }>
  /** Package name, description and scripts, and the top of the README. */
  about: string
}

const MAX_FILES = 20_000
const MAX_TERMS = 12
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'lib', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', 'coverage'])
/** Never listed, matched or quoted to a model. */
const SECRET = /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.netrc|\.pypirc|id_[a-z0-9]+|[^/]*(?:credential|secret)[^/]*|[^/]*\.(?:pem|key|p12|pfx|keystore|jks))$/iu
export const isSecret = (path: string): boolean => SECRET.test(path)
/** Generated or bulky: a match in one says little about what the user means. */
const NOISE = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|CHANGELOG[^/]*)$|\.(?:min\.js|map|svg|png|jpe?g|gif|ico|pdf|woff2?|snap|lock|csv|jsonl)$/iu

const STOP = new Set((
  'the and for with that this from into have has had but not are was were will would could should can you your our their its it\'s they them then than there here '
  + 'what when where which who why how all any some more most other also just like maybe please make need want get got let lets add fix change update use using used '
  + 'new old now one two way thing things something stuff really basically actually kind sort bit much very too about after before over under again still only same '
  + 'does did doing done being been because code file files project work works working create write look see think know better best good bad'
).split(' '))

/** The draft's content words, longest first; identifiers also split at case and punctuation. */
export function termsOf(draft: string): string[] {
  const found = new Set<string>()
  for (const raw of draft.match(/[\p{L}\p{N}_$.-]+/gu) ?? []) {
    const token = raw.replace(/^[.\-_]+|[.\-_]+$/gu, '')
    const parts = [token, ...token.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').split(/[\s_$.-]+/u)]
    for (const part of parts) {
      const term = part.toLowerCase()
      if (term.length >= 3 && !STOP.has(term) && !/^\d+$/u.test(term)) found.add(term)
    }
  }
  return [...found].sort((a, b) => b.length - a.length).slice(0, MAX_TERMS)
}

function git(cwd: string, args: readonly string[], signal: AbortSignal): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false', ...args], {
      cwd,
      signal,
      timeout: 3000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    }, (error, stdout) => {
      // `git grep` exits with 1 when nothing matches.
      if (error !== null && (error as { code?: unknown }).code !== 1) resolve(undefined)
      else resolve(stdout)
    })
  })
}

async function walk(root: string, signal: AbortSignal): Promise<string[]> {
  const files: string[] = []
  let level: string[] = ['']
  for (let depth = 0; depth < 6 && level.length > 0 && files.length < 4000; depth += 1) {
    const next: string[] = []
    for (const dir of level) {
      if (signal.aborted || files.length >= 4000) break
      const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) next.push(path) } else if (entry.isFile()) files.push(path)
      }
    }
    level = next.slice(0, 400)
  }
  return files
}

/** Score files by how many of the draft's rarer words are in their path or text. */
export function rank(files: readonly string[], terms: readonly string[], hits: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const inPath = new Map(terms.map((term) => [term, files.filter((file) => file.toLowerCase().includes(term))]))
  const score = new Map<string, number>()
  const add = (file: string, points: number): void => { score.set(file, (score.get(file) ?? 0) + points) }
  for (const term of terms) {
    const paths = inPath.get(term) ?? []
    for (const file of paths) {
      const stem = basename(file).toLowerCase().replace(/\.[^.]+$/u, '')
      add(file, (stem === term ? 6 : stem.includes(term) ? 4 : 2) / Math.log2(2 + paths.length))
    }
    const texts = [...hits].filter(([, found]) => found.has(term)).map(([file]) => file)
    for (const file of texts) add(file, 2.5 / Math.log2(2 + texts.length))
  }
  return [...score].filter(([file]) => !NOISE.test(file)).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([file]) => file)
}

async function about(root: string, files: readonly string[]): Promise<string> {
  const parts: string[] = []
  if (files.includes('package.json')) {
    try {
      const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { name?: unknown; description?: unknown; scripts?: Record<string, unknown> }
      if (typeof manifest.name === 'string') parts.push(`package: ${manifest.name.slice(0, 100)}`)
      if (typeof manifest.description === 'string') parts.push(`description: ${manifest.description.slice(0, 300)}`)
      const scripts = Object.keys(manifest.scripts ?? {}).slice(0, 25)
      if (scripts.length > 0) parts.push(`scripts: ${scripts.join(', ')}`)
    } catch { /* not a readable manifest */ }
  }
  const readme = files.find((file) => /^readme(?:\.(?:md|rst|txt))?$/iu.test(file))
  if (readme !== undefined) {
    const text = await readFile(join(root, readme), 'utf8').catch(() => '')
    const plain = text.slice(0, 8000).replace(/<[^>]*>/gu, ' ').replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1').replace(/\s+/gu, ' ').trim()
    if (plain !== '') parts.push(`readme: ${plain.slice(0, 700)}`)
  }
  return parts.join('\n')
}

/** Read the context for a draft, or undefined when `cwd` is not a readable local folder. */
export async function projectContext(cwd: string, draft: string, signal: AbortSignal): Promise<ProjectContext | undefined> {
  if (!isAbsolute(cwd)) return undefined
  const listed = await git(cwd, ['ls-files', '-co', '--exclude-standard', '-z'], signal)
  const all = listed === undefined ? await walk(cwd, signal) : [...new Set(listed.split('\0'))]
  const files = all.filter((file) => file !== '' && !SECRET.test(file)).slice(0, MAX_FILES)
  if (files.length === 0) return undefined
  const known = new Set(files)
  const terms = termsOf(draft)
  const hits = new Map<string, Set<string>>()
  const lines = new Map<string, string[]>()
  if (listed !== undefined && terms.length > 0) {
    // At most three matching lines per file, so one large file cannot crowd out the rest.
    const found = await Promise.all(terms.map(async (term) => [term, await git(cwd, ['grep', '-I', '-i', '-n', '-z', '-F', '--untracked', '--no-textconv', '--max-count=3', '-e', term], signal)] as const))
    for (const [term, output] of found) {
      for (const record of (output ?? '').split('\n')) {
        const [file, line, text] = record.split('\0')
        if (file === undefined || line === undefined || text === undefined || !known.has(file)) continue
        hits.set(file, (hits.get(file) ?? new Set()).add(term))
        const kept = lines.get(file) ?? []
        if (kept.length < 3 && text.trim() !== '' && text.length < 400) kept.push(`${line}: ${text.trim().slice(0, 140)}`)
        lines.set(file, kept)
      }
    }
  }
  const relevant = rank(files, terms, hits).slice(0, 24).map((path, index) => ({ path, lines: index < 8 ? lines.get(path) ?? [] : [] }))
  return { name: basename(cwd), files, relevant, about: await about(cwd, files) }
}
