/**
 * The slices of DSH's services used here: the session's folder, model and
 * recent turns, and a plain model call.
 *
 * @module @natgurlain/dsh-prompt-improver/host
 */

import type { Ask, Usage } from './improve.ts'
import type { Turn } from './prompt.ts'

export interface Route { provider: string; model: string }
export interface SessionFacts { cwd?: string; route?: Route; turns: Turn[] }

interface MessageLike { role?: unknown; source?: { kind?: unknown }; content?: unknown }
interface SessionLike { header?: { cwd?: unknown }; deriveMessages?: () => readonly MessageLike[] }
interface AgentLike { session?: SessionLike; model?: { current?: () => Partial<Route> | undefined } }
interface HandleLike { header?: { cwd?: unknown }; read(): Promise<{ events: ReadonlyArray<{ type: string; data?: { message?: MessageLike; provider?: unknown; model?: unknown } }> }>; close?(): Promise<void> }

export interface Services { get(name: string): unknown }

function textOf(message: MessageLike): string {
  if (!Array.isArray(message.content)) return ''
  return (message.content as Array<{ type?: unknown; text?: unknown }>).filter((block) => block.type === 'text' && typeof block.text === 'string').map((block) => block.text as string).join('\n').trim()
}

/** What the person typed and what the agent answered; no tool output, injected context or reasoning. */
export function turnsOf(messages: Iterable<MessageLike>): Turn[] {
  const turns: Turn[] = []
  for (const message of messages) {
    const role = message.role === 'user' && message.source?.kind === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : undefined
    if (role === undefined) continue
    const text = textOf(message)
    if (text !== '') turns.push({ role, text })
  }
  return turns
}

function routeOf(value: Partial<Route> | undefined): Route | undefined {
  return typeof value?.provider === 'string' && value.provider !== '' && typeof value.model === 'string' && value.model !== '' ? { provider: value.provider, model: value.model } : undefined
}

/** Read a session: the live one, or its stored log when no agent runs it yet. */
export async function sessionFacts(services: Services, sessionId: string): Promise<SessionFacts> {
  const agent = (services.get('agents') as { get?: (id: string) => AgentLike | undefined } | undefined)?.get?.(sessionId)
  const live = agent?.session ?? (services.get('sessions') as { get?: (id: string) => SessionLike | undefined } | undefined)?.get?.(sessionId)
  let cwd: unknown = live?.header?.cwd
  let turns = live === undefined ? [] : turnsOf(live.deriveMessages?.() ?? [])
  let route = routeOf(agent?.model?.current?.())
  if (live === undefined) {
    const store = services.get('sessionPersistence') as { open?: (id: string, access: 'read') => Promise<HandleLike> } | undefined
    const handle = await store?.open?.(sessionId, 'read').catch(() => undefined)
    if (handle !== undefined) {
      try {
        cwd = handle.header?.cwd
        const { events } = await handle.read()
        const messages = events.flatMap((event) => (event.type === 'user/message' || event.type === 'assistant/message') && event.data?.message !== undefined ? [event.data.message] : [])
        turns = turnsOf(messages)
        route = routeOf(messages.findLast((message) => message.role === 'assistant')?.source as Partial<Route> | undefined)
      } catch { /* an unreadable log only means less context */ } finally {
        await handle.close?.().catch(() => undefined)
      }
    }
  }
  route ??= routeOf((services.get('agentDefaultModel') as { currentSelection?: () => Partial<Route> } | undefined)?.currentSelection?.())
  return { turns, ...(typeof cwd === 'string' && cwd !== '' ? { cwd } : {}), ...(route === undefined ? {} : { route }) }
}

interface Chunk { type?: unknown; text?: unknown; usage?: Record<string, unknown>; reason?: { kind?: unknown; failure?: { message?: unknown } } }
interface CallConfig { provider: string; model: string; maxTokens?: number; reasoningEffort?: string }
export interface LlmLike {
  prepareCall(config: CallConfig, signal: AbortSignal, configure: (controls: object, model: { reasoning?: { efforts?: ReadonlyArray<{ id: string }> } }) => object): Promise<{ config: CallConfig; inputModalities?: readonly string[]; stream(options: object): AsyncIterable<unknown> }>
}

const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0

/** Whether the model says it accepts images. One that does not say is treated as text-only. */
export async function seesImages(llm: LlmLike, route: Route, signal: AbortSignal): Promise<boolean> {
  return (await llm.prepareCall({ ...route }, signal, (controls) => controls)).inputModalities?.includes('image') === true
}

/** A tool-less call at the model's lowest reasoning effort. */
export function asker(llm: LlmLike, route: Route, signal: AbortSignal, images: readonly object[] = []): Ask {
  return async (system, user) => {
    const call = await llm.prepareCall({ ...route, maxTokens: 4000 }, signal, (controls, model) => {
      const effort = model.reasoning?.efforts?.[0]?.id
      return effort === undefined ? controls : { ...controls, reasoningEffort: effort }
    })
    let text = ''
    let usage: Usage | undefined
    let finish: Chunk['reason']
    for await (const raw of call.stream({ ...call.config, system, messages: [{ role: 'user', content: [{ type: 'text', text: user }, ...images.map((attachment) => ({ type: 'image', attachment }))] }], purpose: 'prompt-improver', signal })) {
      const chunk = raw as Chunk
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      else if (chunk.type === 'usage' && chunk.usage !== undefined) usage = { input: count(chunk.usage.inputTokens) + count(chunk.usage.cacheReadTokens) + count(chunk.usage.cacheWriteTokens), output: count(chunk.usage.outputTokens) }
      else if (chunk.type === 'finish') finish = chunk.reason
    }
    signal.throwIfAborted()
    if (finish?.kind !== 'stop' && finish?.kind !== 'max-tokens') throw new Error(typeof finish?.failure?.message === 'string' ? finish.failure.message : `The model ended with ${String(finish?.kind ?? 'no result')}.`)
    return { text, ...(usage === undefined ? {} : { usage }) }
  }
}
