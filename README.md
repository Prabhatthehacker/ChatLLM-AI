# ChatLLM AI

A local-first desktop starter with two instant modes: **ChatLLM** for everyday chat and **Dev AI** for coding help and reviews. It is an original app built with Electron, React, and TypeScript, inspired by public workflows in Codex and Claude Code.

## What is included

- Streaming chat through an OpenAI-compatible chat-completions endpoint.
- Gemini 2.5 Flash as the default chat model, with other Gemini model IDs available.
- A one-click ChatLLM / Dev AI mode switch.
- Local conversation history, prompt Library, selected-file context, and a Code review prompt flow.
- An image flow that asks Gemini to clarify the prompt, submits it to the included Drawable app, and returns Drawable’s completed drawing to the chat for saving.
- Projects, a sidebar customizer, and an MCP/Plugins setup screen.
- Encrypted local API-key storage using Electron `safeStorage`.
- A build-only GitHub Actions workflow for Windows, macOS, and Linux. It does not publish or upload installers.

## API keys

Open the gear button in the app, then **Settings**:

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). The default OpenAI-compatible endpoint is `https://generativelanguage.googleapis.com/v1beta/openai` and the model is `gemini-2.5-flash`.
2. Select **Save settings**. The Gemini API key is encrypted in the app’s local user-data folder. ChatLLM does not request or store a separate image-service key.

Gemini API usage and any charges depend on your Google AI Studio account tier and usage. Check Google AI Studio for current pricing, quotas, and your account’s consumption. Drawable’s included source retains its own image-creation and drawing workflow; do not add a separate image API key in ChatLLM.

## Image creation

Ask for a picture in a chat, such as “Draw a red panda reading under a tree.” Gemini may turn the request into a clearer prompt; ChatLLM then automatically submits it to the included Drawable web app. Drawable runs its existing image creation, outline, and coloring workflow, then returns its finished canvas to the chat. Choose **Save image** to select where the PNG is written.

Drawable’s own source retains its image creation, animated outline, coloring, and save workflow. ChatLLM does not choose a separate image generation service.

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
- `Drawable.exe` is not launched or reverse-engineered. ChatLLM embeds the included source under `public/drawable` and connects to its own image-generation and drawing flow. The actual image-generation implementation and its internet availability are determined by that included Drawable source.
- Image previews are not embedded in local conversation storage to avoid filling browser storage. Save the PNG if you want to keep it across app restarts.

## Attribution and design

This project does not include OpenAI Codex or Anthropic Claude Code source. It follows product patterns described in their public documentation and uses a separate name and implementation.
