/**
 * Which messages auto mode leaves alone, decided without a model call so that
 * "yes, go on" is sent as fast as before.
 *
 * @module @natgurlain/dsh-prompt-improver/triage
 */

/** Words that make up replies, not tasks. A short message of only these is sent as typed. */
const REPLY_WORDS = new Set((
  'yes yeah yep yup no nope ok okay sure fine good great nice cool perfect thanks thank you please go on ahead continue proceed do it that this now '
  + 'stop wait cancel undo retry again try run next done right correct agreed exactly and the a i we lgtm approve approved commit push merge ship '
  + 'sounds looks works all both first second third one two three option yes, again'
).split(' '))

const CJK_REPLY = /^(?:继续|好的?|可以|是的?|不是?|不用|行|对|嗯+|谢谢|停|取消|重试|再来一次|提交|确认|同意|没问题|开始吧?|下一步)+$/u

/** Why auto mode sends `draft` unchanged, or undefined when it is worth a rewrite. */
export function skipReason(draft: string): 'empty' | 'command' | 'reply' | 'long' | undefined {
  const text = draft.trim()
  if (text === '') return 'empty'
  if (/^[/!]\S/u.test(text)) return 'command'
  const bare = text.replace(/[\p{P}\p{S}\s]+/gu, ' ').trim().toLowerCase()
  if (bare === '' || /^[\d\s]+$/u.test(bare)) return 'reply'
  if (CJK_REPLY.test(bare.replaceAll(' ', ''))) return 'reply'
  const words = bare.split(' ')
  if (words.length <= 8 && words.every((word) => REPLY_WORDS.has(word))) return 'reply'
  // Someone who wrote (or pasted) this much has said what they want.
  if (text.length > 4000) return 'long'
  return undefined
}
