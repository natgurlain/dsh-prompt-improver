/**
 * `@natgurlain/dsh-prompt-improver`: an Improve button for the DSH composer.
 *
 * The browser half (client.js) puts the button, the Auto switch and the undo
 * row in the composer. This half answers `POST /api/prompt-improver.improve`:
 * it reads the conversation and the project, asks the model for a rewrite and
 * checks it before the composer sees it.
 *
 * @module @natgurlain/dsh-prompt-improver
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { look, mentionedFiles, uploadsIn, type AttachmentStore } from './attachments.ts'
import { asker, seesImages, sessionFacts, type LlmLike, type Route, type Services } from './host.ts'
import { improve } from './improve.ts'
import { projectContext } from './project.ts'
import { skipReason } from './triage.ts'

export { improve, type Ask, type ImproveInput, type Outcome } from './improve.ts'
export { projectContext, termsOf, type ProjectContext } from './project.ts'
export { problems, exactDetails, pathsIn } from './check.ts'
export { skipReason } from './triage.ts'

export const name = 'prompt-improver'
export const inject = ['llm']
export const IMPROVE_API_PATH = '/api/prompt-improver.improve'

export interface Config {
  provider?: string
  model?: string
  projectContext?: boolean
  conversationContext?: boolean
  attachmentContext?: boolean
  timeoutSeconds?: number
}
export type ResolvedConfig = Config & Required<Pick<Config, 'projectContext' | 'conversationContext' | 'attachmentContext' | 'timeoutSeconds'>>

export const Config: z<Config, ResolvedConfig> = z.object({
  provider: z.string().description('Provider for rewrites; set it together with model. Defaults to the conversation\'s own model.'),
  model: z.string().description('Model for rewrites; set it together with provider.'),
  projectContext: z.boolean().default(true).description('Let a rewrite see the project\'s file names, matching lines and README start.'),
  conversationContext: z.boolean().default(true).description('Let a rewrite see the last messages of the conversation.'),
  attachmentContext: z.boolean().default(true).description('Let a rewrite look at attached images and files and at files mentioned with @.'),
  timeoutSeconds: z.number().min(3).max(300).default(45).description('Give up on a rewrite after this long and keep the draft.'),
}) as unknown as z<Config, ResolvedConfig>

interface FetchRegistry {
  register(route: { path: string; methods: readonly 'POST'[]; requestBody: 'buffered'; fetch: (request: Request) => Promise<Response> }): () => unknown
}

const MAX_DRAFT = 20_000

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
}

/**
 * Handle one request. DSH has already authenticated the caller; requiring a
 * JSON content type also keeps a cross-site page from sending it without a
 * preflight.
 */
export async function handleImprove(request: Request, services: Services, config: ResolvedConfig): Promise<Response> {
  if (!/^application\/json\b/iu.test(request.headers.get('content-type') ?? '')) return json({ ok: false, message: 'Expected JSON.' }, 415)
  const body = await request.json().catch(() => undefined) as { sessionId?: unknown; draft?: unknown; keep?: unknown; attachments?: unknown; auto?: unknown } | undefined
  if (typeof body?.sessionId !== 'string' || typeof body.draft !== 'string' || body.draft.trim() === '') return json({ ok: false, message: 'Expected sessionId and draft.' }, 400)
  if (body.draft.length > MAX_DRAFT) return json({ ok: false, message: `The draft is longer than ${MAX_DRAFT} characters.` }, 400)
  const keep = Array.isArray(body.keep) ? body.keep.filter((item): item is string => typeof item === 'string') : []
  if (body.auto === true) {
    const reason = skipReason(body.draft)
    if (reason !== undefined) return json({ ok: true, kind: 'skipped', reason })
  }
  const started = Date.now()
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(config.timeoutSeconds * 1000)])
  try {
    const facts = await sessionFacts(services, body.sessionId)
    const route: Route | undefined = config.provider && config.model ? { provider: config.provider, model: config.model } : facts.route
    if (route === undefined) return json({ ok: false, message: 'No model is selected for this conversation.' }, 409)
    const project = config.projectContext && facts.cwd !== undefined ? await projectContext(facts.cwd, body.draft, signal).catch(() => undefined) : undefined
    const llm = services.get('llm') as LlmLike
    const uploads = config.attachmentContext ? uploadsIn(body.attachments) : []
    const mentioned = config.attachmentContext && project !== undefined && facts.cwd !== undefined ? await mentionedFiles(facts.cwd, keep, project) : []
    const sees = uploads.some((upload) => upload.kind === 'image') && await seesImages(llm, route, signal)
    const { attached, images } = await look(uploads, mentioned, body.draft, services.get('attachments') as AttachmentStore | undefined, sees)
    const outcome = await improve({ draft: body.draft, keep, project, attached, turns: config.conversationContext ? facts.turns : [] }, asker(llm, route, signal, images))
    const looked = attached.filter((item) => item.kind === 'image' ? item.visible : item.kind === 'file' && item.excerpt !== undefined).map((item) => item.name)
    const unseen = attached.filter((item) => item.kind === 'image' && !item.visible).length
    return json({ ok: true, ...outcome, looked, unseen, model: route.model, ms: Date.now() - started })
  } catch (error) {
    if (signal.aborted && !request.signal.aborted) return json({ ok: false, message: `No rewrite after ${config.timeoutSeconds} seconds.` }, 504)
    return json({ ok: false, message: error instanceof Error ? error.message : String(error) }, 502)
  }
}

export function apply(ctx: Context, config: ResolvedConfig): void {
  // Hosts without a web connection (headless, TUI) have no composer to improve.
  ctx.inject(['connection'], (inner) => {
    inner.effect(() => {
      const registry = (inner.get('connection' as never) as { fetch?: FetchRegistry } | undefined)?.fetch
      if (typeof registry?.register !== 'function') return () => undefined
      const dispose = registry.register({
        path: IMPROVE_API_PATH,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => handleImprove(request, { get: (service) => ctx.get(service as never) }, config),
      })
      return () => { dispose() }
    }, 'prompt-improver: /api/prompt-improver.improve')
  })
}
