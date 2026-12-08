import { describe, expect, it } from 'vitest'
import { exactDetails, lengthLimit, pathsIn, problems } from '../src/check.ts'

const files = ['src/api/search.ts', 'src/components/SearchBar.tsx', 'README.md']

describe('exact details', () => {
  it('finds URLs, code, paths and numbers', () => {
    expect(exactDetails('run `pnpm test` on src/api/search.ts, see https://x.dev/a?b=1. after 30s or 50 tries on 0.1.1')).toEqual(
      ['https://x.dev/a?b=1', 'pnpm test', 'src/api/search.ts', '50', '0.1.1'])
  })
  it('does not take words with a slash for a path', () => {
    expect(exactDetails('the and/or thing')).toEqual([])
  })
  it('does not read a path out of a URL', () => {
    expect(pathsIn('https://x.dev/src/a.ts')).toEqual([])
  })
})

describe('problems', () => {
  it('accepts a rewrite that names a real file by its path or its name', () => {
    expect(problems({ draft: 'fix search', rewrite: 'Fix search in `src/api/search.ts` and SearchBar.tsx.', files })).toEqual([])
  })
  it('reports a made-up file', () => {
    expect(problems({ draft: 'fix search', rewrite: 'Fix search in src/api/find.ts.', files })[0]).toContain('src/api/find.ts')
  })
  it('lets the draft and the conversation name new files', () => {
    expect(problems({ draft: 'put it in src/new.ts', rewrite: 'Put it in src/new.ts and lib/other.ts.', files, sources: 'we agreed on lib/other.ts' })).toEqual([])
  })
  it('reports lost details and kept text', () => {
    expect(problems({ draft: 'limit is 50', keep: ['@src/a.ts'], rewrite: 'There is a limit.' })[0]).toMatch(/"50".*"@src\/a\.ts"/)
  })
  it('reports a rewrite that balloons', () => {
    expect(problems({ draft: 'fix it', rewrite: 'x'.repeat(lengthLimit('fix it') + 1) })[0]).toContain('limit')
  })
})
