import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { beforeEach, describe, expect, it } from 'vitest'

type Draft = { text: string; references: Array<Record<string, unknown>>; quotes?: Array<Record<string, unknown>>; command?: { token: string } }

let reply: () => Promise<unknown>
let requests: Array<Record<string, unknown>>
function load() {
  let exports: any
  const window = {
    __ModuleLoader__: { load: (entry: { factory: (require: () => object) => unknown }) => { exports = entry.factory(() => ({})) } },
    __DSH_TRANSPORT__: { fetch: async (_path: string, init: { body: string }) => { requests.push(JSON.parse(init.body)); return { status: 200, json: reply } } },
    localStorage: { getItem: () => null, setItem: () => undefined },
  }
  runInNewContext(readFileSync(new URL('../src/client.js', import.meta.url), 'utf8'), { window, AbortController, console, TextDecoder, Uint8Array, FileReader: class { result = ''; onload = () => undefined; readAsDataURL(blob: Blob) { void blob.arrayBuffer().then((bytes) => { this.result = `data:x;base64,${Buffer.from(bytes).toString('base64')}`; this.onload() }) } } })
  return exports.internals
}
function shell(text: string, references: Draft['references'] = []) {
  const sent: string[] = []
  const it = {
    draftSnapshot: { text, references } as Draft,
    phase: 'plain',
    sent,
    attachmentIds: [] as string[],
    state: { getSnapshot: () => ({ phase: it.phase, attachmentIds: it.attachmentIds }) },
    setDraft: (draft: Draft) => { it.draftSnapshot = draft },
    focus: () => undefined,
  }
  // On the prototype, like the real composer's method.
  return Object.setPrototypeOf(it, { submit() { sent.push(it.draftSnapshot.text) } }) as typeof it & { submit: (...args: unknown[]) => void }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const improved = (text: string) => async () => ({ ok: true, kind: 'improved', text, files: [], model: 'm', ms: 1 })

describe('the composer half', () => {
  beforeEach(() => { requests = []; reply = improved('Better.') })

  it('moves chips to where the rewrite has them', () => {
    const { rebuild } = load()
    const chip = { source: 'file', ref: 'a', offset: 5, length: 5, clipboardText: '@a.ts' }
    expect(rebuild({ text: 'look @a.ts', references: [chip] }, '', 'In @a.ts, look.')).toMatchObject({ text: 'In @a.ts, look.', references: [{ offset: 3, length: 5 }] })
    expect(rebuild({ text: 'look @a.ts', references: [chip] }, '', 'Look.')).toBeUndefined()
  })
  it('improves in place and undoes', async () => {
    const { createController } = load()
    const composer = shell('worse')
    const controller = createController(composer, 's', (key: string) => key)
    controller.improve(); await settle()
    expect(composer.draftSnapshot.text).toBe('Better.')
    controller.undo()
    expect(composer.draftSnapshot.text).toBe('worse')
    expect(composer.sent).toEqual([])
  })
  it('leaves a slash command in front', async () => {
    const { createController } = load()
    const composer = shell('/goal worse')
    createController(composer, 's', (key: string) => key).improve(); await settle()
    expect(requests[0]?.draft).toBe('worse')
    expect(composer.draftSnapshot.text).toBe('/goal Better.')
  })
  it('sends at once with Auto off, and improves first with Auto on', async () => {
    const { createController, setAuto } = load()
    const composer = shell('worse')
    createController(composer, 's', (key: string) => key)
    composer.submit('queue')
    expect(composer.sent).toEqual(['worse'])
    setAuto(true)
    composer.submit('queue'); await settle()
    expect(composer.sent).toEqual(['worse', 'Better.'])
  })
  it('sends once, as typed, on a second Send', async () => {
    const { createController, setAuto } = load()
    setAuto(true)
    const composer = shell('worse')
    createController(composer, 's', (key: string) => key)
    composer.submit('queue'); composer.submit('queue'); await settle()
    expect(composer.sent).toEqual(['worse'])
  })
  it('sends once, as typed, when asked to while improving', async () => {
    const { createController, setAuto } = load()
    setAuto(true)
    const composer = shell('worse')
    const controller = createController(composer, 's', (key: string) => key)
    composer.submit('queue'); controller.sendNow(); await settle()
    expect(composer.sent).toEqual(['worse'])
  })
  it('sends as typed when the rewrite fails', async () => {
    const { createController, setAuto } = load()
    setAuto(true); reply = async () => ({ ok: false, message: 'down' })
    const composer = shell('worse')
    const controller = createController(composer, 's', (key: string) => key)
    composer.submit('queue'); await settle()
    expect(composer.sent).toEqual(['worse'])
    expect(controller.state.get()).toMatchObject({ kind: 'note', error: true })
  })
  it('neither changes nor sends a draft that was edited meanwhile', async () => {
    const { createController, setAuto } = load()
    setAuto(true)
    const composer = shell('worse')
    createController(composer, 's', (key: string) => key)
    composer.submit('queue'); composer.draftSnapshot = { text: 'worse still', references: [] }; await settle()
    expect(composer.sent).toEqual([])
    expect(composer.draftSnapshot.text).toBe('worse still')
  })
  it('sends along what is attached', async () => {
    const { createController } = load()
    const composer = shell('fix this')
    composer.attachmentIds = ['1', '2', '3']
    const files = [{ kind: 'image', file: new File(['png'], 'a.png', { type: 'image/png' }) }, { kind: 'file', file: new File(['zażółć'], 'b.txt') }, { kind: 'file', file: new File([new Uint8Array([1, 0, 2])], 'c.bin') }]
    createController(composer, 's', (key: string) => key, () => files).improve(); await settle(); await settle()
    expect(requests[0]?.attachments).toEqual([{ kind: 'image', name: 'a.png', mediaType: 'image/png', data: 'cG5n' }, { kind: 'file', name: 'b.txt', bytes: 10, text: 'zażółć' }, { kind: 'file', name: 'c.bin', bytes: 3 }])
    expect(composer.draftSnapshot.text).toBe('Better.')
  })
  it('does not send when an attachment was added meanwhile', async () => {
    const { createController, setAuto } = load()
    setAuto(true)
    const composer = shell('worse')
    createController(composer, 's', (key: string) => key)
    composer.submit('queue'); composer.attachmentIds = ['1']; await settle()
    expect(composer.sent).toEqual([])
    expect(composer.draftSnapshot.text).toBe('worse')
  })
  it('gives Send back when the plugin unloads', () => {
    const { createController } = load()
    const composer = shell('x')
    const controller = createController(composer, 's', (key: string) => key)
    expect(Object.hasOwn(composer, 'submit')).toBe(true)
    controller.dispose()
    expect(Object.hasOwn(composer, 'submit')).toBe(false)
  })
})
