/**
 * What a rewrite learns from the images and files on a message. The message
 * keeps them: the agent gets the originals, the rewrite only looks.
 *
 * @module @natgurlain/dsh-prompt-improver/attachments
 */

import { lstat, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isSecret, termsOf, type ProjectContext } from './project.ts'

const MAX_ATTACHMENTS = 10
const MAX_IMAGES = 4
const MAX_TEXT = 200_000
const EXCERPT = 3000
const ALL_EXCERPTS = 8000
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])

/** As the composer sends it. `data` is base64; `text` is the start of a text file. */
export type Upload = { kind: 'image'; name: string; mediaType: string; data?: string } | { kind: 'file'; name: string; bytes: number; text?: string }

/** As a request describes it. */
export type Attached = { kind: 'image'; name: string; visible: boolean } | { kind: 'file' | 'mentioned'; name: string; bytes: number; excerpt?: string }

/** The well-formed uploads of a request body. */
export function uploadsIn(value: unknown): Upload[] {
  if (!Array.isArray(value)) return []
  return value.slice(0, MAX_ATTACHMENTS).flatMap((raw): Upload[] => {
    const item = raw as Record<string, unknown> | null
    if (item === null || typeof item !== 'object' || typeof item.name !== 'string') return []
    const name = item.name.replace(/[\p{Cc}<>]+/gu, ' ').slice(0, 200)
    if (item.kind === 'image' && typeof item.mediaType === 'string') return [{ kind: 'image', name, mediaType: item.mediaType, ...(typeof item.data === 'string' ? { data: item.data } : {}) }]
    if (item.kind === 'file') return [{ kind: 'file', name, bytes: typeof item.bytes === 'number' ? item.bytes : 0, ...(typeof item.text === 'string' ? { text: item.text.slice(0, MAX_TEXT) } : {}) }]
    return []
  })
}

/** A short file whole; of a longer one its start and the lines around words of the draft. */
export function excerpt(text: string, draft: string, limit = EXCERPT): string {
  const whole = text.trim()
  if (whole.length <= limit) return whole
  const lines = whole.split('\n').map((line) => line.length > 300 ? `${line.slice(0, 300)}…` : line)
  // Errors are what people attach logs for.
  const terms = [...termsOf(draft), ...(/\b(?:error|fail|crash|broken|wrong|log|bug)/iu.test(draft) ? ['error', 'fail', 'exception'] : [])]
  const score = lines.map((line) => { const low = line.toLowerCase(); return terms.filter((term) => low.includes(term)).length })
  const picked = new Set<number>()
  let used = 0
  const take = (index: number): void => {
    const line = lines[index]
    if (line === undefined || picked.has(index) || used + line.length + 1 > limit) return
    picked.add(index)
    used += line.length + 1
  }
  for (let index = 0; index < lines.length && used < limit / 5; index += 1) take(index)
  for (const [index] of [...score.entries()].filter(([, hits]) => hits > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
    if (used > limit * 0.9) break
    for (const near of [index, index - 1, index + 1, index + 2]) take(near)
  }
  for (let index = 0; index < lines.length && used < limit * 0.9; index += 1) take(index)
  let last = -1
  return [...picked].sort((a, b) => a - b).map((index) => { const gap = index > last + 1 ? '…\n' : ''; last = index; return gap + lines[index] }).join('\n')
}

/** Project files the draft mentions as `@path` chips. */
export async function mentionedFiles(cwd: string, keep: readonly string[], project: ProjectContext): Promise<Array<{ name: string; bytes: number; text: string }>> {
  const known = new Set(project.files)
  const paths = [...new Set(keep.map((item) => item.trim().replace(/^@/u, '').replace(/^"(.*)"$/u, '$1').replace(/^\.\//u, '')))].filter((path) => known.has(path)).slice(0, 4)
  const read = await Promise.all(paths.map(async (path) => {
    const info = await lstat(join(cwd, path)).catch(() => undefined)
    // A link could point out of the project.
    if (info?.isFile() !== true || info.size > 2_000_000) return []
    const text = await readFile(join(cwd, path), 'utf8').catch(() => '')
    return text === '' || text.includes('\0') ? [] : [{ name: path, bytes: info.size, text: text.slice(0, MAX_TEXT) }]
  }))
  return read.flat()
}

export interface AttachmentStore { saveImage(input: { data: Uint8Array; mediaType: string; name?: string }): Promise<object> }

/**
 * Describe the uploads, and get references to the images the model can look
 * at. DSH stores images by content, so this is the copy the message uses too.
 */
export async function look(uploads: readonly Upload[], mentioned: ReadonlyArray<{ name: string; bytes: number; text: string }>, draft: string, store: AttachmentStore | undefined, seesImages: boolean): Promise<{ attached: Attached[]; images: object[] }> {
  const attached: Attached[] = []
  const images: object[] = []
  let left = ALL_EXCERPTS
  const readText = (text: string | undefined, name: string): { excerpt?: string } => {
    if (text === undefined || left <= 0 || isSecret(basename(name))) return {}
    const part = excerpt(text, draft, Math.min(EXCERPT, left))
    left -= part.length
    return part === '' ? {} : { excerpt: part }
  }
  for (const upload of uploads) {
    if (upload.kind === 'file') {
      attached.push({ kind: 'file', name: upload.name, bytes: upload.bytes, ...readText(upload.text, upload.name) })
      continue
    }
    let ref: object | undefined
    if (seesImages && store !== undefined && images.length < MAX_IMAGES && upload.data !== undefined && IMAGE_TYPES.has(upload.mediaType)) {
      ref = await store.saveImage({ data: new Uint8Array(Buffer.from(upload.data, 'base64')), mediaType: upload.mediaType, name: upload.name }).catch(() => undefined)
    }
    if (ref !== undefined) images.push(ref)
    attached.push({ kind: 'image', name: upload.name, visible: ref !== undefined })
  }
  for (const file of mentioned) attached.push({ kind: 'mentioned', name: file.name, bytes: file.bytes, ...readText(file.text, file.name) })
  return { attached, images }
}
