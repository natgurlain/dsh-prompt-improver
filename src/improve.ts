/**
 * One rewrite: a tool-less model call, checks in code, and at most one repair
 * call. Anything that does not pass leaves the draft as it was.
 *
 * @module @natgurlain/dsh-prompt-improver/improve
 */

import type { Attached } from './attachments.ts'
import { pathsIn, problems } from './check.ts'
import type { ProjectContext } from './project.ts'
import { buildRequest, parseReply, recentTurns, SYSTEM, type Turn } from './prompt.ts'

export interface Usage { input: number; output: number }

/** One model call: the reply's text and what it used. */
export type Ask = (system: string, user: string) => Promise<{ text: string; usage?: Usage }>

export type Outcome =
  | { kind: 'improved'; text: string; files: string[]; calls: number; usage: Usage }
  | { kind: 'kept'; calls: number; usage: Usage }
  | { kind: 'rejected'; reason: string; calls: number; usage: Usage }

export interface ImproveInput {
  draft: string
  keep?: readonly string[]
  turns?: readonly Turn[]
  project?: ProjectContext | undefined
  attached?: readonly Attached[]
}

export async function improve(input: ImproveInput, ask: Ask): Promise<Outcome> {
  const draft = input.draft.trim()
  const turns = recentTurns(input.turns ?? [])
  const request = buildRequest(draft, turns, input.project, input.attached)
  const sources = [...turns.map((turn) => turn.text), input.project?.about ?? '', ...(input.attached ?? []).map((item) => `${item.name}\n${'excerpt' in item ? item.excerpt ?? '' : ''}`)].join('\n')
  const usage: Usage = { input: 0, output: 0 }
  let complaint = ''
  for (let calls = 1; calls <= 2; calls += 1) {
    const reply = await ask(SYSTEM, complaint === '' ? request : `${request}\n\n${complaint}`)
    usage.input += reply.usage?.input ?? 0
    usage.output += reply.usage?.output ?? 0
    const parsed = parseReply(reply.text)
    if (parsed === undefined) {
      complaint = 'Your previous reply had neither form. Reply with only <keep/> or <message>…</message>.'
      continue
    }
    if ('keep' in parsed || parsed.text === draft) return { kind: 'kept', calls, usage }
    const found = problems({
      draft,
      rewrite: parsed.text,
      sources,
      ...(input.keep === undefined ? {} : { keep: input.keep }),
      ...(input.project === undefined ? {} : { files: input.project.files }),
    })
    if (found.length === 0) {
      const before = new Set(pathsIn(draft))
      const files = pathsIn(parsed.text).filter((path) => !before.has(path) && path.includes('.'))
      return { kind: 'improved', text: parsed.text, files, calls, usage }
    }
    complaint = `Your previous rewrite was:\n<message>${parsed.text}</message>\nIt cannot be used. ${found.join(' ')} Rewrite the draft again without these problems.`
    if (calls === 2) return { kind: 'rejected', reason: found.join(' '), calls, usage }
  }
  return { kind: 'rejected', reason: 'The model did not return a rewrite.', calls: 2, usage }
}
