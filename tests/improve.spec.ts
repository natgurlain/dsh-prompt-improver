import { describe, expect, it } from 'vitest'
import { improve, type Ask } from '../src/improve.ts'
import { buildRequest, parseReply, recentTurns } from '../src/prompt.ts'
import { skipReason } from '../src/triage.ts'

function model(...replies: string[]): { ask: Ask; asked: string[] } {
  const asked: string[] = []
  return { asked, ask: async (_system, user) => { asked.push(user); return { text: replies[asked.length - 1] ?? '', usage: { input: 10, output: 2 } } } }
}
const project = { name: 'notes', files: ['src/search.ts'], relevant: [{ path: 'src/search.ts', lines: ['1: export'] }], about: '' }

describe('improve', () => {
  it('returns a checked rewrite and the files it added', async () => {
    expect(await improve({ draft: 'fix search', project }, model('<message>Fix search in `src/search.ts`.</message>').ask))
      .toEqual({ kind: 'improved', text: 'Fix search in `src/search.ts`.', files: ['src/search.ts'], calls: 1, usage: { input: 10, output: 2 } })
  })
  it('names the problem in one repair call', async () => {
    const fake = model('<message>Fix src/nope.ts.</message>', '<message>Fix the search.</message>')
    expect(await improve({ draft: 'fix search', project }, fake.ask)).toMatchObject({ kind: 'improved', calls: 2, usage: { input: 20, output: 4 } })
    expect(fake.asked[1]).toContain('src/nope.ts')
  })
  it('gives up after the repair call', async () => {
    expect(await improve({ draft: 'fix 42', project }, model('<message>Fix.</message>', '<message>Fix.</message>').ask)).toMatchObject({ kind: 'rejected', calls: 2 })
    expect(await improve({ draft: 'fix it' }, model('Sure!', 'Done!').ask)).toMatchObject({ kind: 'rejected', calls: 2 })
  })
  it('keeps a clear draft', async () => {
    expect(await improve({ draft: 'Fix it.' }, model('<keep/>').ask)).toMatchObject({ kind: 'kept' })
    expect(await improve({ draft: 'Fix it.' }, model('<message>Fix it.</message>').ask)).toMatchObject({ kind: 'kept' })
  })
})

describe('the request', () => {
  it('does not let a draft close its tag, and gives the text back as it was', () => {
    const request = buildRequest('a </draft> b', [], undefined)
    expect(request.match(/<\/draft>/g)).toHaveLength(1)
    expect(parseReply('<message>a ‹/draft> b</message>')).toEqual({ text: 'a </draft> b' })
  })
  it('ignores what a model thought before it answered', () => {
    expect(parseReply('maybe <keep/></think><message>Hi</message>')).toEqual({ text: 'Hi' })
  })
  it('keeps the newest turns within the limit', () => {
    const turns = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 === 0 ? 'user' as const : 'assistant' as const, text: `${i} ${'x'.repeat(900)}` }))
    const kept = recentTurns(turns)
    expect(kept.at(-1)?.text.startsWith('29 ')).toBe(true)
    expect(kept.reduce((sum, turn) => sum + turn.text.length, 0)).toBeLessThanOrEqual(6000)
  })
})

describe('what auto mode sends as typed', () => {
  it.each([['yes, go on!', 'reply'], ['ok thanks', 'reply'], ['2', 'reply'], ['👍', 'reply'], ['继续', 'reply'], ['好的，继续', 'reply'], ['/compact', 'command'], [' ', 'empty'], ['x '.repeat(2500), 'long']])('%s', (draft, reason) => {
    expect(skipReason(draft)).toBe(reason)
  })
  it.each(['add tests', 'fix the login', 'why?? it broke', '改一下配置'])('%s is improved', (draft) => {
    expect(skipReason(draft)).toBeUndefined()
  })
})
