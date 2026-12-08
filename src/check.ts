/**
 * Checks on a rewrite that do not trust the model: everything exact in the
 * draft is still there, no file was made up, and it did not balloon.
 *
 * @module @natgurlain/dsh-prompt-improver/check
 */

const PATH = /(?<![\p{L}\p{N}_@/.~-])(?:~?\/|\.{1,2}\/)?(?:[\p{L}\p{N}_@.+-]+\/)+[\p{L}\p{N}_@.+-]*[\p{L}\p{N}_]|(?<![\p{L}\p{N}_@/.~-])[\p{L}\p{N}_+-][\p{L}\p{N}_.+-]*\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|sql|css|scss|html|vue|svelte|md|json|ya?ml|toml|ini|txt)(?![\p{L}\p{N}_])/gu
const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/gu

const withoutUrls = (text: string): string => text.replace(URL_PATTERN, ' ')

/** File paths and file names written in `text`. */
export function pathsIn(text: string): string[] {
  return [...new Set(withoutUrls(text).match(PATH) ?? [])]
}

/** The draft's exact details: URLs, code in backticks, paths and numbers. */
export function exactDetails(draft: string): string[] {
  const urls = (draft.match(URL_PATTERN) ?? []).map((url) => url.replace(/[.,;:!?]+$/u, ''))
  const rest = withoutUrls(draft)
  const code = [...rest.matchAll(/`([^`\n]+)`/gu)].map((match) => match[1] ?? '')
  // A slash between words ("and/or") is not a path the rewrite has to repeat.
  const paths = pathsIn(rest).filter((path) => path.includes('.') || path.split('/').length > 2)
  const numbers = rest.match(/(?<![\p{L}\p{N}_.])\d+(?:[.:]\d+)*(?![\p{L}\p{N}_])/gu) ?? []
  return [...new Set([...urls, ...code, ...paths, ...numbers].filter((item) => item !== ''))]
}

/** Whether `path` names a file or folder of the project (by full path or by its end). */
function exists(path: string, files: readonly string[]): boolean {
  const wanted = path.replace(/^(?:\.\/)+/u, '').replace(/\/$/u, '').toLowerCase()
  return files.some((file) => {
    const known = `/${file.toLowerCase()}/`
    return known.includes(`/${wanted}/`)
  })
}

export interface CheckInput {
  draft: string
  rewrite: string
  /** Text that must survive exactly, such as file chips and quotes. */
  keep?: readonly string[]
  /** The project's files; without them invented paths cannot be told apart. */
  files?: readonly string[]
  /** Other text the rewrite may take paths from: the conversation. */
  sources?: string
}

/** How long a rewrite may be: room to clarify a one-liner, less for a long draft. */
export function lengthLimit(draft: string): number {
  return Math.max(700, Math.ceil(draft.length * 1.8))
}

/** Problems with a rewrite, worded for the model that gets to repair it. */
export function problems(input: CheckInput): string[] {
  const found: string[] = []
  const missing = [...new Set([...exactDetails(input.draft), ...(input.keep ?? [])])].filter((item) => !input.rewrite.includes(item))
  if (missing.length > 0) found.push(`These exact details from the draft are missing: ${missing.map((item) => JSON.stringify(item)).join(', ')}.`)
  if (input.files !== undefined) {
    const given = `${input.draft}\n${input.sources ?? ''}`
    const invented = pathsIn(input.rewrite).filter((path) => (path.includes('.') || path.split('/').length > 2) && !given.includes(path) && !exists(path, input.files ?? []))
    if (invented.length > 0) found.push(`These files do not exist in the project and were not in the draft: ${invented.map((item) => JSON.stringify(item)).join(', ')}. Remove them or describe them without a name.`)
  }
  const limit = lengthLimit(input.draft)
  if (input.rewrite.length > limit) found.push(`It is ${input.rewrite.length} characters long; the limit is ${limit}.`)
  return found
}
