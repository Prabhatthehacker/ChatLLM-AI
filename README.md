# ChatLLM AI

A local-first desktop starter with two instant modes: **ChatLLM** for everyday chat and **Dev AI** for coding help and reviews. It is an original app built with Electron, React, and TypeScript, inspired by public workflows in Codex and Claude Code.

## What is included

- Streaming chat through an OpenAI-compatible chat-completions endpoint.
- Gemini 2.5 Flash as the default chat model, with other Gemini model IDs available.
- A one-click ChatLLM / Dev AI mode switch.
- Local conversation history, prompt Library, selected-file context, and a Code review prompt flow.
- An image flow that asks the configured chat model to prepare a visual brief, then calls Pollinations image generation and lets you save the PNG through a file dialog.
- Projects, a sidebar customizer, and an MCP/Plugins setup screen.
- Encrypted local API-key storage using Electron `safeStorage`.
- A build-only GitHub Actions workflow for Windows, macOS, and Linux. It does not publish or upload installers.

## API keys

Open the gear button in the app, then **Settings**:

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). The default OpenAI-compatible endpoint is `https://generativelanguage.googleapis.com/v1beta/openai` and the model is `gemini-2.5-flash`.
2. For image generation, add a Pollinations key under **Drawable image API key**. The default model is `openai/gpt-image-2.5-flare`. Create a key at [enter.pollinations.ai](https://enter.pollinations.ai); generation uses that account's balance and may incur charges.
3. Select **Save settings**. Keys are encrypted in the app's local user-data folder and are not included in the project or chat history.

Gemini 2.5 Flash has a free tier subject to Google's limits. Paid standard usage currently costs $0.30 per million text/image/video input tokens and $2.50 per million output tokens. Check AI Studio for your account's tier and current usage. Drawable image generation is separate and may use your Pollinations balance.

## Image creation

Ask for a picture in a chat, such as “Draw a red panda reading under a tree.” The app sends that request to your configured chat model to write an image brief, then sends the brief to Pollinations. The generated image appears in the conversation. Choose **Save image** to select where the PNG is written. The available Drawable web source is included in `public/drawable` and is kept separate from the executable.

The image-model ID can be changed in Settings. Drawable's included source retains its animated outline and coloring workflow.

## Desktop build

Requirements: Node.js 22 or newer and npm.

```bash
npm install
npm run dist
```

Installers are written to `release/`. To build only the application assets, use `npm run build:app`. `npm run dev` starts the development app on your machine.

The GitHub Actions workflow builds installers only when manually dispatched or when a `v*` tag is pushed. It has no release or artifact upload step. Nothing is uploaded by this local project workflow.

## Current limits

- The Gemini OpenAI-compatible endpoint supports this app's `/chat/completions` requests; available API features can differ from Google's native Gemini API.
- The MCP screen stores server labels/URLs locally as a design scaffold. MCP tool discovery, authentication, and per-tool approval are not enabled yet.
- Projects attach only the specific text/code files you choose. Dev AI can review their contents, but this starter does not edit files or run shell commands.
- `Drawable.exe` is not launched or reverse-engineered. The source files provided with Drawable are included at `public/drawable`; the chat image flow uses the Drawable provider choice (Pollinations).
- Image previews are not embedded in local conversation storage to avoid filling browser storage. Save the PNG if you want to keep it across app restarts.

## Attribution and design

This project does not include OpenAI Codex or Anthropic Claude Code source. It follows product patterns described in their public documentation and uses a separate name and implementation.
