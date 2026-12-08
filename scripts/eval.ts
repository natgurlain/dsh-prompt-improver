/**
 * Run the rewriter on sample drafts with a real model and print the results.
 *
 *   pnpm run eval -- --url http://localhost:8080/v1 --model my-model [--project dir] [--runs 1]
 *
 * Any OpenAI-compatible endpoint works; EVAL_API_KEY is sent when set. The
 * samples name files of this repository, so --project defaults to it.
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { improve, type Ask } from '../src/improve.ts'
import { projectContext } from '../src/project.ts'
import { skipReason } from '../src/triage.ts'
import type { Turn } from '../src/prompt.ts'

interface Sample { id: string; draft: string; turns?: Turn[]; keep?: boolean; has?: string[]; not?: string[] }

const { values } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { url: { type: 'string' }, model: { type: 'string' }, project: { type: 'string', default: '.' }, runs: { type: 'string', default: '1' } } })
if (values.url === undefined || values.model === undefined) throw new Error('Pass --url and --model.')

const ask: Ask = async (system, user) => {
  const response = await fetch(`${values.url}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(process.env.EVAL_API_KEY === undefined ? {} : { authorization: `Bearer ${process.env.EVAL_API_KEY}` }) },
    body: JSON.stringify({ model: values.model, max_tokens: 4000, messages: [{ role: 'system', content: system }, { role: 'user', content: user }], chat_template_kwargs: { enable_thinking: false } }),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
  const body = await response.json() as { choices: Array<{ message: { content: string | null } }>; usage?: { prompt_tokens: number; completion_tokens: number } }
  return { text: body.choices[0]?.message.content ?? '', ...(body.usage === undefined ? {} : { usage: { input: body.usage.prompt_tokens, output: body.usage.completion_tokens } }) }
}

const samples = JSON.parse(await readFile(new URL('./samples.json', import.meta.url), 'utf8')) as Sample[]
let passed = 0
let total = 0
for (let run = 0; run < Number(values.runs); run += 1) {
  for (const sample of samples) {
    total += 1
    const started = Date.now()
    const project = await projectContext(resolve(values.project), sample.draft, AbortSignal.timeout(10_000))
    // The samples and their expected words must not answer for the model.
    if (project !== undefined) project.relevant = project.relevant.filter(({ path }) => !path.startsWith('scripts/'))
    const outcome = await improve({ draft: sample.draft, project, turns: sample.turns ?? [] }, ask)
    const text = outcome.kind === 'improved' ? outcome.text : sample.draft
    const faults = [
      ...(outcome.kind === 'rejected' ? [`rejected: ${outcome.reason}`] : []),
      ...(sample.keep === true && outcome.kind !== 'kept' ? ['should have been kept'] : []),
      ...(sample.has ?? []).filter((word) => !text.toLowerCase().includes(word.toLowerCase())).map((word) => `missing "${word}"`),
      ...(sample.not ?? []).filter((word) => text.toLowerCase().includes(word.toLowerCase())).map((word) => `has "${word}"`),
    ]
    if (faults.length === 0) passed += 1
    console.log(`\n${faults.length === 0 ? 'ok  ' : 'FAIL'} ${sample.id} · ${outcome.kind} · ${outcome.calls} call(s) · ${outcome.usage.input}+${outcome.usage.output} tokens · ${((Date.now() - started) / 1000).toFixed(1)}s${skipReason(sample.draft) === undefined ? '' : ` · auto skips (${skipReason(sample.draft)})`}${faults.length === 0 ? '' : `\n     ${faults.join('; ')}`}\n  - ${sample.draft}\n  + ${text.replaceAll('\n', '\n    ')}`)
  }
}
console.log(`\n${passed}/${total} passed`)
