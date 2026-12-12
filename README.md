# ChatLLM AI

A local-first desktop app with **ChatLLM** for everyday chat and **Dev AI** for coding work. The existing Electron/React interface is preserved; Dev AI runs the Codex CLI built from the user-supplied Apache-2.0 source in `vendor/codex-main`.

## What is included

- Streaming chat through an OpenAI-compatible chat-completions endpoint.
- Gemini 2.5 Flash as the default chat model, with other Gemini model IDs available.
- A one-click ChatLLM / Dev AI mode switch.
- Local conversation history, prompt Library, selected-file context, and a Code review prompt flow.
- An image flow that asks Gemini to clarify the prompt, submits it to the included Drawable app, and returns Drawable’s completed drawing to the chat for saving.
- Codex-backed Dev AI with a user-selected project folder, read-only default, and a separate opt-in switch for workspace edits/commands.
- Projects, a sidebar customizer, and an MCP/Plugins setup screen.
- Encrypted local API-key storage using Electron `safeStorage`.
- A local loopback adapter translating Codex Responses requests to Gemini’s OpenAI-compatible Chat Completions endpoint, using the existing Gemini API key.
- A build-only GitHub Actions workflow that compiles Codex and packages Windows, macOS, and Linux installers. It does not publish or upload installers.

## API keys

Open the gear button in the app, then **Settings**:

1. Create a Gemini API key in [Google AI Studio](https://aistudio.google.com/apikey). The default OpenAI-compatible endpoint is `https://generativelanguage.googleapis.com/v1beta/openai` and the model is `gemini-2.5-flash`.
2. Select **Save settings**. The Gemini API key is encrypted in the app’s local user-data folder. ChatLLM does not request or store a separate image-service key.

Gemini API usage and any charges depend on your Google AI Studio account tier and usage. Check Google AI Studio for current pricing, quotas, and your account’s consumption. Drawable’s included source retains its own image-creation and drawing workflow; do not add a separate image API key in ChatLLM.

## Image creation

Ask for a picture in a chat, such as “Draw a red panda reading under a tree.” Gemini may turn the request into a clearer prompt; ChatLLM then automatically submits it to the included Drawable web app. Drawable runs its existing image creation, outline, and coloring workflow, then returns its finished canvas to the chat. Choose **Save image** to select where the PNG is written.

Drawable’s own source retains its image creation, animated outline, coloring, and save workflow. ChatLLM does not choose a separate image generation service.

## Desktop build

Requirements: Node.js 22 or newer, npm, and the stable Rust toolchain with Cargo.

```bash
npm install
npm run dist
```

`npm run dist` first builds the Codex CLI from `vendor/codex-main/codex-rs`, then builds and packages the Electron app. Installers are written to `release/`. Use `npm run test:devai` for the local protocol-adapter tests and `npm run build:app` to build only the application assets. `npm run dev` starts the development app on your machine; Codex must be built first for Dev AI to run.

The GitHub Actions workflow builds installers only when manually dispatched or when a `v*` tag is pushed. It has no release or artifact upload step. Nothing is uploaded by this local project workflow.

## Current limits

- Dev AI's Gemini adapter currently translates text and function-tool calls; Codex Responses features outside that supported surface are not guaranteed to work. The bridge uses the configured Google Gemini endpoint, binds only to loopback, and passes a short-lived local token to Codex. The Gemini key stays in Electron `safeStorage` and is used only by the main process.
- Dev AI can access only the project folder selected for the current app session. It starts read-only. Enabling the edit/command toggle allows Codex to change files and run commands inside that folder; network access is disabled. Review changes in your own tools. Clear conversations also deletes this app's Codex sessions.
- Upstream Codex documents Windows use through WSL2. The workflow builds a native Windows binary, but Windows agent behavior still needs validation in a Windows/WSL2 environment before it can be called fully supported.
- The Gemini adapter was validated with local mocked responses in this environment; no user's Gemini key is available here, so a live Gemini end-to-end call has not been tested.
- The MCP screen stores server labels/URLs locally as a design scaffold. MCP tool discovery, authentication, and per-tool approval are not enabled yet.
- Projects also retain the existing selected-file context workflow for ordinary chat and code review.
- `Drawable.exe` is not launched or reverse-engineered. ChatLLM embeds the included source under `public/drawable` and connects to its own image-generation and drawing flow. The actual image-generation implementation and its internet availability are determined by that included Drawable source.
- Image previews are not embedded in local conversation storage to avoid filling browser storage. Save the PNG if you want to keep it across app restarts.

## Attribution and design

The supplied Codex source is included at `vendor/codex-main`; its Apache-2.0 `LICENSE`, `NOTICE`, license guidance, and `third_party` materials are retained in the source tree and packaged under the installer's `resources/licenses/codex/` directory. The product is named ChatLLM AI, not Codex.
