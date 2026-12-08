import { describe, expect, it } from 'vitest'
import * as plugin from '../src/index.ts'

const config = (value: plugin.Config = {}): plugin.ResolvedConfig => (plugin.Config as unknown as (value: unknown) => plugin.ResolvedConfig)(value)

function services(reply: string, over: Record<string, unknown> = {}) {
  const calls: Array<Record<string, any>> = []
  const all: Record<string, unknown> = {
    llm: {
      prepareCall: async (route: object, _signal: unknown, configure: (controls: object, model: object) => object) => ({
        config: { ...route, ...configure({}, { reasoning: { efforts: [{ id: 'off' }, { id: 'high' }] } }) },
        stream: async function* (options: Record<string, unknown>) {
          calls.push(options)
          yield { type: 'text-delta', text: reply }
          yield { type: 'usage', usage: { inputTokens: 100, cacheReadTokens: 20, outputTokens: 9 } }
          yield { type: 'finish', reason: { kind: reply === '' ? 'error' : 'stop', failure: { message: 'model is down' } } }
        },
      }),
    },
    agents: { get: (id: string) => id !== 's1' ? undefined : {
      model: { current: () => ({ provider: 'p', model: 'm' }) },
      session: { header: {}, deriveMessages: () => [
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'typed by hand' }] },
        { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'injected' }] },
        { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'reasoning', text: 'thought' }, { type: 'text', text: 'answered' }] },
        { role: 'tool', source: { kind: 'tool' }, content: [{ type: 'text', text: 'tool output' }] },
      ] },
    } },
    ...over,
  }
  return { calls, get: (name: string) => all[name] }
}
const post = (body: unknown, type = 'application/json'): Request => new Request('http://h/api', { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) })

describe('the improve route', () => {
  it('rewrites with the conversation\'s model at its lowest effort', async () => {
    const fake = services('<message>Better.</message>')
    const response = await plugin.handleImprove(post({ sessionId: 's1', draft: 'worse' }), fake, config())
    expect(await response.json()).toMatchObject({ ok: true, kind: 'improved', text: 'Better.', model: 'm', usage: { input: 120, output: 9 } })
    expect(fake.calls[0]).toMatchObject({ provider: 'p', model: 'm', reasoningEffort: 'off', purpose: 'prompt-improver' })
    const request = fake.calls[0]?.messages[0].content[0].text as string
    expect(request).toContain('Person: typed by hand\n\nAgent: answered')
    expect(request).not.toMatch(/injected|thought|tool output/)
  })
  it('uses the configured model and can leave the conversation out', async () => {
    const fake = services('<keep/>')
    await plugin.handleImprove(post({ sessionId: 's1', draft: 'x' }), fake, config({ provider: 'q', model: 'fast', conversationContext: false }))
    expect(fake.calls[0]).toMatchObject({ provider: 'q', model: 'fast' })
    expect(fake.calls[0]?.messages[0].content[0].text).not.toContain('typed by hand')
  })
  it('reads a stored session when no agent runs it', async () => {
    const message = (role: string, kind: string, text: string, more = {}) => ({ type: `${role}/message`, data: { message: { role, source: { kind, ...more }, content: [{ type: 'text', text }] } } })
    const fake = services('<keep/>', { sessionPersistence: { open: async () => ({ header: {}, read: async () => ({ events: [message('user', 'user', 'stored words'), message('assistant', 'model', 'ok', { provider: 'p2', model: 'm2' })] }), close: async () => undefined }) } })
    await plugin.handleImprove(post({ sessionId: 's2', draft: 'x' }), fake, config())
    expect(fake.calls[0]).toMatchObject({ provider: 'p2', model: 'm2' })
    expect(fake.calls[0]?.messages[0].content[0].text).toContain('stored words')
  })
  it('shows attached images to a model that accepts them', async () => {
    const attachments = [{ kind: 'image', name: 'a.png', mediaType: 'image/png', data: 'AAAA' }, { kind: 'file', name: 'b.txt', bytes: 5, text: 'hello' }]
    for (const [modalities, seen] of [[['text', 'image'], true], [['text'], false], [undefined, false]] as const) {
      const fake = services('<message>Better.</message>', { attachments: { saveImage: async () => ({ attachmentId: 'i1' }) } })
      const llm = fake.get('llm') as { prepareCall: (...args: unknown[]) => Promise<object> }
      const prepare = llm.prepareCall
      llm.prepareCall = async (...args) => ({ ...await prepare(...args), ...(modalities === undefined ? {} : { inputModalities: modalities }) })
      const answer = await (await plugin.handleImprove(post({ sessionId: 's1', draft: 'fix this', attachments }), fake, config())).json()
      expect(answer).toMatchObject({ kind: 'improved', looked: seen ? ['a.png', 'b.txt'] : ['b.txt'], unseen: seen ? 0 : 1 })
      expect(fake.calls[0]?.messages[0].content.slice(1)).toEqual(seen ? [{ type: 'image', attachment: { attachmentId: 'i1' } }] : [])
      expect(fake.calls[0]?.messages[0].content[0].text).toContain('hello')
    }
  })
  it('can leave attachments out', async () => {
    const fake = services('<keep/>')
    await plugin.handleImprove(post({ sessionId: 's1', draft: 'fix this', attachments: [{ kind: 'file', name: 'b.txt', bytes: 5, text: 'hello' }] }), fake, config({ attachmentContext: false }))
    expect(fake.calls[0]?.messages[0].content[0].text).not.toMatch(/hello|b\.txt/)
  })
  it('skips a reply in auto mode without a model call', async () => {
    const fake = services('<message>Nope</message>')
    expect(await (await plugin.handleImprove(post({ sessionId: 's1', draft: 'go on', auto: true }), fake, config())).json()).toEqual({ ok: true, kind: 'skipped', reason: 'reply' })
    expect(fake.calls).toHaveLength(0)
  })
  it('refuses bad requests and reports model errors', async () => {
    expect((await plugin.handleImprove(post({ sessionId: 's1', draft: 'x' }, 'text/plain'), services(''), config())).status).toBe(415)
    expect((await plugin.handleImprove(post({ draft: 'x' }), services(''), config())).status).toBe(400)
    expect((await plugin.handleImprove(post({ sessionId: 'unknown', draft: 'x' }), services(''), config())).status).toBe(409)
    expect(await (await plugin.handleImprove(post({ sessionId: 's1', draft: 'x' }), services(''), config())).json()).toEqual({ ok: false, message: 'model is down' })
  })
})
