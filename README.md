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
- **It looks at what you attached.** "This button is covering the text" plus a screenshot becomes "the 'Save changes' button is covering the helper text under the Email field". Works for images, text files and `@files`.
- **It repairs dictation.** "Deep sea harness plug in" becomes "DeepSeek Harness plugin" when the project or conversation uses that name.
- **It stays your message.** Same language, same voice, no "You are an expert", no requirements you did not ask for. A message that is already clear is left alone.
- **It is checked.** Code, not the model, verifies that links, numbers, code and `@references` survived and that every file it names exists. A rewrite that fails twice is thrown away and you keep your text.
- **You stay in control.** The rewrite lands in the composer, not in the chat. Undo with the button or <kbd>⌘Z</kbd> / <kbd>Ctrl+Z</kbd>.

## Quick start

In the DeepSeek Harness app, open **Plugins → Add plugin**, paste this address, install, and press **Enable now**:

```text
https://github.com/natgurlain/dsh-prompt-improver/releases/download/v0.2.0/dsh-prompt-improver-plugin-v0.2.0.tgz
```

For `dsh web`:

```sh
dsh plugin --profile web add "@natgurlain/dsh-prompt-improver@https://github.com/natgurlain/dsh-prompt-improver/releases/download/v0.2.0/dsh-prompt-improver-plugin-v0.2.0.tgz"
```

After the command, restart DSH. The spark button and the **Auto-improve** switch are in the composer, next to the model picker. There is nothing to set up: rewrites use the conversation's own model.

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
2. The plugin finds the files and lines that match your draft, takes the last messages of the conversation and looks at the attachments.
3. One model call, without tools and at the model's lowest reasoning effort, returns a rewrite or says the draft is fine.
4. The rewrite is checked. If something was lost or invented, the model gets one chance to fix it.
5. The text in the composer is replaced, and a row above it says what was added and looked at, with **Undo** and **What you typed**.

If you keep typing while it runs, your text wins and the rewrite is dropped.

| You type or say | You get |
|---|---|
| so can you look at the triage file in the prompt improver and, um, make it so that when I say sounds good in polish, like brzmi dobrze, it's also treated as a reply and doesn't go to the model | Can you look at `src/triage.ts` and make it so that when I say "sounds good" in Polish, like "brzmi dobrze", it's also treated as a reply and doesn't go to the model? |
| update the read me of the deep sea harness plug in so it says the auto mode skips short replies | Update the README of the DeepSeek Harness plugin so it says auto mode skips short replies. |
| In src/check.ts, rename `lengthLimit` to `maxLength` and update its callers. No behavior change. | *(left as it is)* |

<sub>Real output of `qwen4-35b-a3b` in this repository.</sub>

## Images and files

<p align="center">
  <img src="https://raw.githubusercontent.com/natgurlain/dsh-prompt-improver/main/docs/image.png" width="760" alt="The composer with a screenshot attached. The draft said 'this button is covering the text can you fix it'; the rewrite names the Save changes button and the helper text under the Email field">
  <br><sub>Typed: "this button is covering the text can you fix it"</sub>
</p>

- **Images** (PNG, JPEG, WebP, GIF; the first four, up to 20 MB each) are shown to the rewrite model when DSH lists it as accepting images. For other models the rewrite only knows an image is there, and the row says so.
- **Text files**: a short one is read whole, up to 3,000 characters. From a longer one it takes the beginning and the lines that match your draft, within the first 200 KB.
- **`@files`** of the project are read the same way.
- PDFs, Office documents and other binary files go by name only.

Your attachments stay on the message. The agent gets the originals; the rewrite only looks.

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
- up to three matching lines from each of the eight best matching files,
- attached images, and up to 8,000 characters in total from attached and `@` mentioned text files.

In a Git repository, ignored files are left out. Files that look like secrets (`.env`, `.npmrc`, keys, names with "credential" or "secret") are never listed or quoted; a secret inside an ordinary source file is not recognized. Set `projectContext`, `conversationContext` or `attachmentContext` to `false` to leave a part out.

In my runs a rewrite used about 800 to 3,300 input and 20 to 100 output tokens. On a local Qwen4 35B most took between half a second and 4 seconds, depending on how busy the server was. Larger projects and long conversations use more.

## Configuration

| Key | Default | |
|---|---|---|
| `provider`, `model` | the conversation's | use another model for rewrites, for example a small fast one; set both |
| `projectContext` | `true` | let a rewrite see file names, matching lines and the start of the README |
| `conversationContext` | `true` | let a rewrite see the last messages |
| `attachmentContext` | `true` | let a rewrite look at attached images and files and at `@` mentioned files |
| `timeoutSeconds` | `45` | give up after this long and keep the draft |

## Limits

- **It can still get things wrong.** The checks cover exact details and file names, not meaning. On 17 sample drafts run five times with `qwen4-35b-a3b`, 84 of 85 results passed; the miss wrote "this plugin" where "DeepSeek Harness plugin" was meant. Read the rewrite before you send it, and leave Auto-improve off when every word matters.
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
| <img src="https://github.com/natgurlain/dsh-code-checker/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-code-checker**](https://github.com/natgurlain/dsh-code-checker) | Shows the agent the type errors and missing imports an edit introduced, right after the edit |
| <img src="https://github.com/natgurlain/dsh-health-check/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-health-check**](https://github.com/natgurlain/dsh-health-check) | One page showing whether models, plugins, SSH hosts and the browser work |
| <img src="https://github.com/natgurlain/dsh-backup-model/blob/main/icon.svg?raw=true" width="36" alt=""> | [**dsh-backup-model**](https://github.com/natgurlain/dsh-backup-model) | When a model server can't be reached, requests go to a model you chose |

## License

[MIT](LICENSE) © 2026 Nat Gurlain
