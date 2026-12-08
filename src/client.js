/**
 * Browser half of `@natgurlain/dsh-prompt-improver`: an Improve button and an
 * Auto switch in the composer, and a row above it that says what happened and
 * brings the original back.
 *
 * Improve replaces the draft in place. With Auto on, Send first improves the
 * draft, shows it, then sends it; pressing Send again sends it as typed. File
 * chips and quotes stay chips and quotes, attachments are read but never
 * touched, and any failure leaves the draft (and, with Auto, the sending) as it was.
 *
 * Hand-written for dsh's module loader (no build step): `pnpm run build`
 * copies it to lib/client.js.
 */
window.__ModuleLoader__.load({
  id: '@natgurlain/dsh-prompt-improver',
  factory: (require) => {
    const module = { exports: {} }
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState, useSyncExternalStore } = React

    const API_ROUTE = 'api/prompt-improver.improve'
    const NS = 'prompt-improver'
    const STYLE_ID = '@natgurlain/dsh-prompt-improver/composer'
    const AUTO_KEY = 'dsh-prompt-improver.auto'
    const inject = ['slots', 'locale', 'conversation']

    const dictionaries = {
      en: {
        improve: 'Improve prompt',
        cancel: 'Stop improving',
        auto: 'Auto-improve',
        autoOn: 'Auto-improve is on: messages are improved when you send them',
        autoOff: 'Auto-improve is off: click to improve messages when you send them',
        working: 'Improving…',
        workingAuto: 'Improving, then sending…',
        sendNow: 'Send as typed',
        improved: 'Improved',
        added: 'added {0}',
        looked: 'looked at {0}',
        unseen: 'could not look at every image',
        sent: 'Sent an improved version',
        kept: 'Already clear, nothing to change',
        rejected: 'Kept your text: the rewrite did not pass the checks. {0}',
        failed: 'Kept your text. {0}',
        failedSent: 'Sent as typed. {0}',
        changed: 'You kept typing, so your text was left alone',
        changedAuto: 'You kept typing, so nothing was sent',
        undo: 'Undo',
        showOriginal: 'What you typed',
        hideOriginal: 'Hide',
        dismiss: 'Dismiss',
        unavailable: 'The plugin is not running on this host. Restart DSH after installing it.',
      },
      zh: {
        improve: '改进提示词',
        cancel: '停止改进',
        auto: '自动改进',
        autoOn: '自动改进已开启：发送时先改进消息',
        autoOff: '自动改进已关闭：点击后，发送时先改进消息',
        working: '正在改进…',
        workingAuto: '正在改进，随后发送…',
        sendNow: '按原文发送',
        improved: '已改进',
        added: '补充了 {0}',
        looked: '参考了 {0}',
        unseen: '有图片未能查看',
        sent: '已发送改进后的版本',
        kept: '已经很清楚，无需改动',
        rejected: '保留原文：改写未通过检查。{0}',
        failed: '保留原文。{0}',
        failedSent: '已按原文发送。{0}',
        changed: '你继续输入了，因此保留了你的文字',
        changedAuto: '你继续输入了，因此没有发送',
        undo: '撤销',
        showOriginal: '查看原文',
        hideOriginal: '收起',
        dismiss: '关闭',
        unavailable: '插件未在此主机上运行。安装后请重启 DSH。',
      },
    }

    const fill = (text, value) => text.replace('{0}', () => value)

    /** A value with subscribers, as `useSyncExternalStore` wants it. */
    function store(initial) {
      let value = initial
      const listeners = new Set()
      return {
        get: () => value,
        set: (next) => { value = next; for (const listener of [...listeners]) listener() },
        subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      }
    }
    const useStore = (source) => useSyncExternalStore(source.subscribe, source.get)

    function readAuto() {
      try { return window.localStorage.getItem(AUTO_KEY) === '1' } catch { return false }
    }
    const auto = store(readAuto())
    function setAuto(on) {
      try { window.localStorage.setItem(AUTO_KEY, on ? '1' : '0') } catch { /* private mode: this page only */ }
      auto.set(on)
    }

    async function request(body, signal) {
      const transport = window.__DSH_TRANSPORT__
      const send = typeof transport?.fetch === 'function' ? transport.fetch : (input, init) => fetch(input, init)
      const response = await send(API_ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      const value = await response.json().catch(() => null)
      if (response.status === 404) return { ok: false, unavailable: true }
      return value ?? { ok: false, message: `HTTP ${response.status}` }
    }

    const MAX_ATTACHMENTS = 10
    const MAX_IMAGES = 4
    const MAX_IMAGE_BYTES = 20 * 1024 * 1024
    const MAX_TEXT_BYTES = 200_000

    const base64 = (blob) => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => { resolve(String(reader.result).replace(/^[^,]*,/u, '')) }
      reader.onerror = () => { reject(reader.error) }
      reader.readAsDataURL(blob)
    })

    /** The start of a text file, or undefined when it is not UTF-8 text. */
    async function textOf(file) {
      const bytes = new Uint8Array(await file.slice(0, MAX_TEXT_BYTES).arrayBuffer())
      if (bytes.includes(0)) return undefined
      // `stream` forgives a character cut in half at the end of the slice.
      try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }) } catch { return undefined }
    }

    /** Attached images and files for the rewrite to look at. One that cannot be read goes by name only. */
    function readAttachments(attachments) {
      let images = 0
      return Promise.all(attachments.slice(0, MAX_ATTACHMENTS).map(async ({ kind, file }) => {
        const name = String(file.name || kind)
        if (kind === 'image') {
          images += 1
          const data = images <= MAX_IMAGES && file.size <= MAX_IMAGE_BYTES ? await base64(file).catch(() => undefined) : undefined
          return { kind, name, mediaType: file.type, data }
        }
        return { kind: 'file', name, bytes: file.size, text: await textOf(file).catch(() => undefined) }
      }))
    }

    /** A leading `/command ` stays as typed; only what follows is improved. */
    function commandPrefix(snapshot) {
      const token = snapshot.command?.token.trimEnd() ?? /^\/[\w:-]+(?=\s)/u.exec(snapshot.text)?.[0]
      if (token === undefined || !snapshot.text.startsWith(token)) return ''
      return token + (/^\s*/u.exec(snapshot.text.slice(token.length))?.[0] ?? '')
    }

    /**
     * The improved text as a draft, with every chip and quote of the original
     * found again in it; undefined when one is not there.
     */
    function rebuild(original, prefix, text) {
      const full = prefix + text
      const taken = []
      const place = (literal) => {
        for (let at = full.indexOf(literal, prefix.length); at !== -1; at = full.indexOf(literal, at + 1)) {
          const end = at + literal.length
          if (taken.every(([from, to]) => end <= from || at >= to)) { taken.push([at, end]); return at }
        }
        return -1
      }
      const move = (spans) => spans.map((span) => ({ ...span, offset: place(original.text.slice(span.offset, span.offset + span.length)) }))
      const quotes = move(original.quotes ?? [])
      const references = move([...original.references].sort((a, b) => b.length - a.length)).sort((a, b) => a.offset - b.offset)
      if ([...quotes, ...references].some((span) => span.offset === -1)) return undefined
      return { text: full, references, ...(original.command === undefined ? {} : { command: original.command }), ...(quotes.length === 0 ? {} : { quotes: quotes.sort((a, b) => a.offset - b.offset) }) }
    }

    /** One composer: its running request, its last result, and its Send. */
    function createController(shell, sessionId, t, attachmentsOf = () => []) {
      const state = store({ kind: 'idle' })
      let running
      let seq = 0

      const snapshot = () => shell.draftSnapshot
      const attachmentIds = () => shell.state.getSnapshot().attachmentIds ?? []
      const editable = () => shell.state.getSnapshot().phase === 'plain' || shell.state.getSnapshot().phase === 'claimed'

      function write(draft) {
        // A plain draft can be written as one undoable edit, so Cmd/Ctrl+Z works too.
        const plain = draft.references.length === 0 && (draft.quotes?.length ?? 0) === 0 && draft.command === undefined
        if (plain && typeof shell.draftEditor?.setDraft === 'function') shell.draftEditor.setDraft(draft.text, true)
        else shell.setDraft(draft)
      }

      /** Improve the draft in place. Resolves to whether Auto may send now. */
      async function run(isAuto) {
        const original = snapshot()
        const prefix = commandPrefix(original)
        const text = original.text.slice(prefix.length)
        if (text.trim() === '' || !editable()) return isAuto
        const abort = new AbortController()
        const own = running = { abort, isAuto }
        seq += 1
        state.set({ kind: 'working', isAuto })
        const keep = [...original.references, ...(original.quotes ?? [])].map((span) => original.text.slice(span.offset, span.offset + span.length))
        const ids = attachmentIds()
        let result
        try {
          const attachments = ids.length === 0 ? [] : await readAttachments(attachmentsOf(ids))
          if (running !== own) return false
          result = await request({ sessionId, draft: text, keep, attachments, auto: isAuto }, abort.signal)
        } catch (error) {
          result = { ok: false, message: error instanceof Error ? error.message : String(error) }
        }
        if (running !== own) return false
        running = undefined
        if (snapshot().text !== original.text || attachmentIds().join() !== ids.join() || !editable()) {
          state.set({ kind: 'note', text: t(isAuto ? 'changedAuto' : 'changed') })
          return false
        }
        if (result.ok !== true) {
          const message = result.unavailable === true ? t('unavailable') : String(result.message ?? '')
          state.set({ kind: 'note', error: true, text: fill(t(isAuto ? 'failedSent' : 'failed'), message) })
          return true
        }
        if (result.kind === 'improved') {
          const draft = rebuild(original, prefix, result.text)
          if (draft !== undefined) {
            write(draft)
            state.set({ kind: 'improved', sent: isAuto, original, improved: snapshot().text, files: result.files ?? [], looked: result.looked ?? [], unseen: result.unseen ?? 0, model: result.model, ms: result.ms })
            return true
          }
        }
        if (isAuto) state.set({ kind: 'idle' })
        else state.set({ kind: 'note', text: result.kind === 'kept' ? t('kept') : fill(t('rejected'), result.reason ?? '') })
        return true
      }

      function cancel() {
        const current = running
        running = undefined
        current?.abort.abort()
        state.set({ kind: 'idle' })
        return current
      }

      // Enter and the Send button both call the composer's public submit().
      const send = shell.submit
      let pending
      function submit(...args) {
        const deliver = () => { Reflect.apply(send, shell, args) }
        if (running?.isAuto === true) {
          // A second Send means "now, as typed".
          cancel()
          deliver()
          return
        }
        if (running !== undefined) cancel()
        const phase = shell.state.getSnapshot().phase
        if (!auto.get() || phase !== 'plain' || args[2] === true || snapshot().text.trim() === '' || /^\//u.test(snapshot().text.trim())) {
          const last = state.get()
          // What was improved by hand is not improved again, and needs no row once sent.
          if (last.kind !== 'idle' && snapshot().text.trim() !== '') state.set({ kind: 'idle' })
          deliver()
          return
        }
        const last = state.get()
        if (last.kind === 'improved' && !last.sent && last.improved === snapshot().text) {
          state.set({ kind: 'idle' })
          deliver()
          return
        }
        pending = deliver
        void run(true).then((go) => { if (go && pending === deliver) { pending = undefined; deliver() } })
      }
      shell.submit = submit

      return {
        state,
        seq: () => seq,
        improve: () => { if (running === undefined) void run(false); else cancel() },
        sendNow: () => { if (cancel()?.isAuto === true && pending !== undefined) { const deliver = pending; pending = undefined; deliver() } },
        undo: () => {
          const last = state.get()
          if (last.kind !== 'improved' || !editable()) return
          if (last.sent !== true) write(last.original)
          state.set({ kind: 'idle' })
          shell.focus()
        },
        dismiss: () => { state.set({ kind: 'idle' }) },
        /** The draft moved on: an undo would overwrite newer text. */
        edited: (text) => {
          const last = state.get()
          if (last.kind === 'improved' && last.sent !== true && text !== last.improved) state.set({ kind: 'idle' })
          if (last.kind === 'note' && text !== '' && last.at !== text) state.set(last.at === undefined ? { ...last, at: text } : { kind: 'idle' })
        },
        dispose: () => {
          cancel()
          if (shell.submit === submit) delete shell.submit
        },
      }
    }

    function installStyle() {
      const style = document.createElement('style')
      style.dataset.plugin = '@natgurlain/dsh-prompt-improver'
      style.dataset.pluginCss = STYLE_ID
      style.textContent = [
        '.dshPI{display:inline-flex;align-items:center;gap:2px;flex:none}',
        '.dshPIButton{display:inline-flex;align-items:center;justify-content:center;height:28px;min-width:28px;padding:0 6px;border:none;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}',
        '.dshPIButton:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
        '.dshPIButton:disabled{opacity:.45;cursor:default}',
        '.dshPIButton:focus-visible,.dshPILink:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}',
        '.dshPIButton[aria-pressed=true]{background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-state-business-primary);font-weight:500}',
        '.dshPIBusy{color:var(--dsw-alias-state-business-primary);animation:dshPIPulse 1.1s ease-in-out infinite}',
        '@keyframes dshPIPulse{50%{opacity:.35}}',
        '@media (prefers-reduced-motion:reduce){.dshPIBusy{animation:none}}',
        '.dshPIRow{box-sizing:border-box;flex:none;width:calc(100% - 2*var(--dsh-composer-side-clearance,0px));max-width:var(--dsh-composer-card-max-width,100%);margin:0 auto;padding:4px 12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}',
        '.dshPILine{display:flex;align-items:center;gap:10px;min-width:0}',
        '.dshPIText{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.dshPIError{color:var(--dsw-alias-state-error-primary);white-space:normal}',
        '.dshPILink{flex:none;padding:0;border:none;background:none;color:var(--dsw-alias-state-business-primary);font:inherit;cursor:pointer}',
        '.dshPIClose{margin-left:auto;color:var(--dsw-alias-label-tertiary)}',
        '.dshPIOriginal{margin:6px 0 0;padding:8px 10px;max-height:140px;overflow:auto;border-radius:8px;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);white-space:pre-wrap;overflow-wrap:anywhere}',
      ].join('\n')
      document.head.appendChild(style)
      return () => { style.remove() }
    }

    function Spark({ busy }) {
      return h('svg', { className: busy ? 'dshPIBusy' : undefined, width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M6.5 2.5c.5 2.9 1.6 4 4.5 4.5-2.9.5-4 1.6-4.5 4.5C6 8.6 4.9 7.5 2 7c2.9-.5 4-1.6 4.5-4.5Z', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
        h('path', { d: 'M12 9.5c.25 1.4.8 1.95 2.2 2.2-1.4.25-1.95.8-2.2 2.2-.25-1.4-.8-1.95-2.2-2.2 1.4-.25 1.95-.8 2.2-2.2Z', fill: 'currentColor' }))
    }

    /** Keep the caret in the editor when a control is clicked. */
    const keepFocus = (event) => { event.preventDefault() }

    function apply(ctx) {
      ctx.effect(() => installStyle(), 'prompt-improver: styles')
      ctx.effect(() => ctx.locale.register(NS, dictionaries), 'prompt-improver: dictionaries')
      const t = ctx.locale.bind(NS)
      const controllers = new Map()
      ctx.effect(() => () => { for (const { controller } of controllers.values()) controller.dispose(); controllers.clear() }, 'prompt-improver: composers')

      function controllerFor(sessionId) {
        let shell
        try { shell = ctx.conversation.input.shell(sessionId) } catch { return undefined }
        if (typeof shell?.submit !== 'function' || typeof shell.setDraft !== 'function' || shell.draftSnapshot === undefined) return undefined
        const existing = controllers.get(sessionId)
        if (existing?.shell === shell) return existing.controller
        existing?.controller.dispose()
        const controller = createController(shell, sessionId, t, (ids) => ctx.conversation.resolveDraftAttachments?.(ids) ?? [])
        controllers.set(sessionId, { shell, controller })
        return controller
      }

      const idle = store({ kind: 'idle' })

      function Controls({ sessionId, useInput }) {
        const controller = controllerFor(sessionId)
        const state = useStore(controller?.state ?? idle)
        const on = useStore(auto)
        const draft = useInput((input) => input.draft)
        const phase = useInput((input) => input.phase)
        useEffect(() => { controller?.edited(draft) }, [controller, draft])
        if (controller === undefined) return null
        const busy = state.kind === 'working'
        const label = t(busy ? 'cancel' : 'improve')
        return h('span', { className: 'dshPI' },
          h('button', { type: 'button', className: 'dshPIButton', title: label, 'aria-label': label, 'aria-busy': busy, disabled: !busy && (draft.trim() === '' || (phase !== 'plain' && phase !== 'claimed')), onMouseDown: keepFocus, onClick: controller.improve }, h(Spark, { busy })),
          h('button', { type: 'button', className: 'dshPIButton', title: t(on ? 'autoOn' : 'autoOff'), 'aria-pressed': on, onMouseDown: keepFocus, onClick: () => { setAuto(!on) } }, t('auto')))
      }

      function Row({ sessionId }) {
        const controller = controllerFor(sessionId)
        const state = useStore(controller?.state ?? idle)
        const [open, setOpen] = useState(false)
        useEffect(() => { setOpen(false) }, [state])
        if (controller === undefined || state.kind === 'idle') return null
        const link = (label, onClick, extra = '') => h('button', { type: 'button', className: `dshPILink ${extra}`, onMouseDown: keepFocus, onClick }, label)
        const close = link('×', controller.dismiss, 'dshPIClose')
        if (state.kind === 'working') {
          return h('div', { className: 'dshPIRow', role: 'status' }, h('div', { className: 'dshPILine' },
            h('span', { className: 'dshPIText' }, t(state.isAuto ? 'workingAuto' : 'working')),
            state.isAuto ? link(t('sendNow'), controller.sendNow) : null))
        }
        if (state.kind === 'note') {
          return h('div', { className: 'dshPIRow', role: 'status' }, h('div', { className: 'dshPILine' },
            h('span', { className: `dshPIText${state.error === true ? ' dshPIError' : ''}`, title: state.text }, state.text), close))
        }
        const said = [
          t(state.sent ? 'sent' : 'improved'),
          ...(state.looked.length === 0 ? [] : [fill(t('looked'), state.looked.join(', '))]),
          ...(state.files.length === 0 ? [] : [fill(t('added'), state.files.join(', '))]),
          ...(state.unseen === 0 ? [] : [t('unseen')]),
        ].join(' · ')
        return h('div', { className: 'dshPIRow', role: 'status' },
          h('div', { className: 'dshPILine' },
            h('span', { className: 'dshPIText', title: `${state.model} · ${(state.ms / 1000).toFixed(1)} s` }, said),
            state.sent ? null : link(t('undo'), controller.undo),
            link(t(open ? 'hideOriginal' : 'showOriginal'), () => { setOpen(!open) }),
            close),
          open ? h('div', { className: 'dshPIOriginal' }, state.original.text) : null)
      }

      ctx.slots.inject('conversation.input.right', () => ctx.slots.register({ name: 'conversation.input.right', id: 'prompt-improver', order: 40, locale: NS }, Controls))
      ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ name: 'conversation.input.dock', id: 'prompt-improver', order: 90, locale: NS }, Row))
    }

    module.exports.apply = apply
    module.exports.inject = inject
    // For tests.
    module.exports.internals = { rebuild, commandPrefix, createController, setAuto }
    return module.exports
  },
})
