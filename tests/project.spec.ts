import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { projectContext, termsOf } from '../src/project.ts'

async function folder(files: Record<string, string>, git: boolean): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'prompt-improver-'))
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  if (git) execFileSync('git', ['init', '-q'], { cwd: root })
  return root
}
const files = {
  'package.json': '{"name":"harbor","scripts":{"test":"vitest"}}',
  'README.md': '# Harbor\n\nNotes.',
  '.env': 'SEARCH_TOKEN=hunter2',
  'src/search.ts': 'export function debounceSearch() {}\n',
  'src/sync.ts': 'export const interval = 5\n',
  'src/ui/Bar.tsx': 'const placeholder = "Search"\n',
}
const signal = (): AbortSignal => AbortSignal.timeout(10_000)

describe('project context', () => {
  it('splits identifiers and drops filler words', () => {
    expect(termsOf('please fix the SearchBar thing')).toEqual(['searchbar', 'search', 'bar'])
  })
  it('finds files by name and by text, and never the secrets', async () => {
    const context = await projectContext(await folder(files, true), 'the search is slow', signal())
    expect(context?.relevant.map((file) => file.path)).toEqual(['src/search.ts', 'src/ui/Bar.tsx'])
    expect(context?.relevant[0]?.lines).toEqual(['1: export function debounceSearch() {}'])
    expect(context?.about).toContain('package: harbor')
    expect(JSON.stringify(context)).not.toMatch(/hunter2|\.env/)
  })
  it('does not run a program the repository configures', async () => {
    const root = await folder(files, true)
    await writeFile(join(root, 'hook.sh'), `#!/bin/sh\ntouch "${join(root, 'ran')}"\n`, { mode: 0o755 })
    execFileSync('git', ['config', 'core.fsmonitor', join(root, 'hook.sh')], { cwd: root })
    const context = await projectContext(root, 'search', signal())
    expect(context?.files).not.toContain('ran')
    expect((await projectContext(root, 'search', signal()))?.files).not.toContain('ran')
  })
  it('works without git, by file names', async () => {
    const context = await projectContext(await folder(files, false), 'sync', signal())
    expect(context?.relevant.map((file) => file.path)).toEqual(['src/sync.ts'])
  })
  it('has nothing to say about a folder that is not here', async () => {
    expect(await projectContext('/nope/not/here', 'sync', signal())).toBeUndefined()
  })
})
