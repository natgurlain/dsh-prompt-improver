# Design

## Goal

One button that turns a rough or dictated draft into a clear request, without changing what was asked. The reader is a coding agent that can open every file, so the rewrite does not need more words. It needs the right names, resolved pointers and no noise.

## Decisions

**The rewrite goes into the composer, also in auto mode.** DSH lets a plugin change a message on the host just before the agent's step. That would hide the change from the person who wrote it. Here the composer's own text is replaced first, so the message you see in the chat is the one the agent got, and undo works.

**Search before asking.** The draft's content words go through `git ls-files` and `git grep` (a plain folder walk outside Git). The best matching paths and a few lines go to the model. This costs milliseconds and is what lets a small model name the right file. There is no index and nothing is stored.

**Code checks the model.** `src/check.ts` compares draft and rewrite: URLs, numbers, code, quotes and `@references` must survive, every path must exist, and the length has a limit. One repair call gets the list of problems. After that the draft stays.

**Keeping a draft is a good result.** The model can answer "leave it". Auto mode decides about short replies, commands and very long messages without a model.

**The conversation's model is the default.** No second key and no second provider that sees your text. `provider` and `model` override it.

## Parts

| File | |
|---|---|
| `src/client.js` | button, Auto-improve switch and status row in the composer |
| `src/index.ts` | configuration and the `POST /api/prompt-improver.improve` route |
| `src/host.ts` | conversation, folder and model of a session; the model call |
| `src/project.ts` | project search |
| `src/attachments.ts` | attached images and files, `@` mentioned files |
| `src/prompt.ts` | instructions, request and reply format |
| `src/check.ts` | checks on a rewrite |
| `src/improve.ts` | one call, the checks, at most one repair |
| `src/triage.ts` | what auto mode sends as typed |
| `scripts/eval.ts` | real rewrites of sample drafts against any OpenAI-compatible server |

## Images and files (0.2)

A draft like "fix this" with a screenshot is where a rewrite can help most.

- Images go to the rewrite model when DSH lists it as accepting images. DSH stores images by content, so the rewrite and the message share one copy.
- Text files go in as excerpts: the beginning and the lines that match the draft. For drafts about errors, lines with "error", "fail" or "exception" count as matches.
- The rewrite uses an attachment to understand the draft and never replaces it. The agent still gets the original.
- The instructions forbid turning other things seen in an attachment into requirements, and treat text inside one as material. Code cannot check that for images, so it depends on the model.

## Later, if people ask

- Text from PDFs and Office documents.
- A keyboard shortcut.
- Show the changed words in the composer row.
- Per-project notes such as names that dictation always gets wrong.
- One question back when a draft can mean two different things.
