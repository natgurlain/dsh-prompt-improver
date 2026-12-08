<div align="center">

<img src="icon.svg" width="96" alt="">

# dsh-prompt-improver

**An Improve button for the DeepSeek Harness composer.**<br>
Type or dictate a rough message, press the button, and get the message you would have written with another minute to spare.

[![CI](https://github.com/natgurlain/dsh-prompt-improver/actions/workflows/ci.yml/badge.svg)](https://github.com/natgurlain/dsh-prompt-improver/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![DSH](https://img.shields.io/badge/DSH-0.2.3--alpha.4-success)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Auto-improve](#auto-improve) · [What the model sees](#what-the-model-sees) · [Configuration](#configuration) · [Design](docs/DESIGN.md)

</div>

---

<p align="center">
  <img src="https://raw.githubusercontent.com/natgurlain/dsh-prompt-improver/main/docs/improve.gif" width="760" alt="A rough dictated message about search is typed into the DSH composer; one click turns it into a clear request that names src/components/SearchBar.tsx">
  <br><sub>A 35B local model on a demo project. The file name was not in the draft; it was found in the project.</sub>
</p>

## Why

- **It knows your project.** The draft's words are looked up in your files first, so "the search thing" can become `src/components/SearchBar.tsx`.
- **It repairs dictation.** "Deep sea harness plug in" becomes "DeepSeek Harness plugin" when the project or conversation uses that name.
- **It stays your message.** Same language, same voice, no "You are an expert", no requirements you did not ask for. A message that is already clear is left alone.
- **It is checked.** Code, not the model, verifies that links, numbers, code and `@references` survived and that every file it names exists. A rewrite that fails twice is thrown away and you keep your text.
- **You stay in control.** The rewrite lands in the composer, not in the chat. Undo with the button or <kbd>⌘Z</kbd> / <kbd>Ctrl+Z</kbd>.

## Quick start

For `dsh web`:

```sh
dsh plugin --profile web add "@natgurlain/dsh-prompt-improver@https://github.com/natgurlain/dsh-prompt-improver/releases/download/v0.1.0/dsh-prompt-improver-plugin-v0.1.0.tgz"
```

For the desktop app, run the same command with the CLI bundled in the app (`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` on macOS) and `--profile desktop`.

Restart DSH. The spark button and the **Auto-improve** switch are in the composer, next to the model picker. There is nothing to set up: rewrites use the conversation's own model.

<details>
<summary><b>Install from a checkout</b></summary>

You need Node.js 24.9+ and pnpm.

```sh
git clone https://github.com/natgurlain/dsh-prompt-improver.git && cd dsh-prompt-improver
pnpm install && pnpm run build
dsh plugin --profile web add -w "@natgurlain/dsh-prompt-improver@link:$PWD"
```

</details>

## How it works

1. Press the spark button. Press it again to cancel.
2. The plugin finds the files and lines that match your draft and takes the last messages of the conversation.
3. One model call, without tools and at the model's lowest reasoning effort, returns a rewrite or says the draft is fine.
4. The rewrite is checked. If something was lost or invented, the model gets one chance to fix it.
5. The text in the composer is replaced, and a row above it says what was added, with **Undo** and **What you typed**.

If you keep typing while it runs, your text wins and the rewrite is dropped.

| You type or say | You get |
|---|---|
| so can you look at the triage file in the prompt improver and, um, make it so that when I say sounds good in polish, like brzmi dobrze, it's also treated as a reply and doesn't go to the model | Can you look at `src/triage.ts` and make it so that when I say "sounds good" in Polish, like "brzmi dobrze", it's also treated as a reply and doesn't go to the model? |
| update the read me of the deep sea harness plug in so it says the auto mode skips short replies | Update the README of the DeepSeek Harness plugin so it says auto mode skips short replies. |
| In src/check.ts, rename `lengthLimit` to `maxLength` and update its callers. No behavior change. | *(left as it is)* |

<sub>Real output of `qwen4-35b-a3b` in this repository.</sub>

## Auto-improve

Turn on **Auto-improve** and every message is improved when you press Enter, then sent. It is off by default and remembered in that browser.

- Short replies ("yes, go on"), `/commands` and messages over 4,000 characters are sent at once, without a model call.
- Press Enter again while it works to send what you typed.
- If the rewrite fails, times out or does not pass the checks, what you typed is sent.
- After sending, the row above the composer still shows what you typed.

## What the model sees

A rewrite is one extra model call (two at most), sent to the conversation's provider unless you configure another:

- your draft,
- up to 6,000 characters of recent messages,
- the project's name, paths, `package.json` name, description and script names, and the first 700 characters of its README,
- up to three matching lines from each of the eight best matching files.

In a Git repository, ignored files are left out. Files that look like secrets (`.env`, `.npmrc`, keys, names with "credential" or "secret") are never listed or quoted; a secret inside an ordinary source file is not recognized. Set `projectContext` or `conversationContext` to `false` to leave either part out.

In my runs a rewrite used about 900 to 1,500 input and 20 to 60 output tokens, and the median took 0.4 seconds on a local Qwen4 35B. Larger projects and long conversations use more.

## Configuration

| Key | Default | |
|---|---|---|
| `provider`, `model` | the conversation's | use another model for rewrites, for example a small fast one; set both |
| `projectContext` | `true` | let a rewrite see file names, matching lines and the start of the README |
| `conversationContext` | `true` | let a rewrite see the last messages |
| `timeoutSeconds` | `45` | give up after this long and keep the draft |

## Limits

- **It can still get things wrong.** The checks cover exact details and file names, not meaning. On 12 sample drafts run five times with `qwen4-35b-a3b`, 59 of 60 results passed; the miss dropped the words "in Polish". Read the rewrite before you send it, and leave Auto-improve off when every word matters.
- **Attachments are not looked at yet.** Images and files stay on the message and the agent gets them as usual, but the rewrite does not know what is in them. That is next, in 0.2.
- **Remote folders:** in a [dsh-remote](https://github.com/natgurlain/dsh-remote) conversation the files are on the other machine, so a rewrite is expected to use only the conversation. Not tested yet.
- Tested in `dsh web` 0.2.3-alpha.4 on macOS. The manifest also allows 0.2.2, which I have not run it on, and I have not tried the desktop app.

## Development

```sh
pnpm install
pnpm test
pnpm run typecheck
pnpm run build
pnpm run eval -- --url http://localhost:8080/v1 --model your-model --runs 3   # real rewrites of sample drafts
```

How it is built and what comes next: [docs/DESIGN.md](docs/DESIGN.md).

## More DSH plugins

| | Plugin | What it does |
|---|---|---|
| <img src="https://github.com/natgurlain/dsh-browser-agent/blob/main/packages/browser/bridge-browser/icon.svg?raw=true" width="36" alt=""> | [**dsh-browser-agent**](https://github.com/natgurlain/dsh-browser-agent) | An AI agent for your real browser that asks before it acts |
| <img src="https://github.com/natgurlain/dsh-dreaming/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-dreaming**](https://github.com/natgurlain/dsh-dreaming) | Turns past sessions into reviewed, versioned memory while you're idle |
| <img src="https://github.com/natgurlain/dsh-remote/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-remote**](https://github.com/natgurlain/dsh-remote) | Work on a remote machine over SSH; keys and models stay local |
| <img src="https://github.com/natgurlain/dsh-free-web-search/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-free-web-search**](https://github.com/natgurlain/dsh-free-web-search) | `web_search` without paying for a search API |
| <img src="https://github.com/natgurlain/dsh-self-context/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-self-context**](https://github.com/natgurlain/dsh-self-context) | The agent keeps a working graph and folds finished steps, so long tasks fit in context |
| <img src="https://github.com/natgurlain/dsh-token-usage/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-token-usage**](https://github.com/natgurlain/dsh-token-usage) | Tokens by day, model, project and session, with a chart in Settings |

## License

[MIT](LICENSE) © 2026 Nat Gurlain
