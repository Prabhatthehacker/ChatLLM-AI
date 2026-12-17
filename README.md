# Galaxy AI desktop app

Galaxy AI is a Windows desktop app with two separate workspaces. Galaxy AI is the default general-assistant mode and uses Google’s `gemini-3.6-flash` API model. Dev AI is a separate coding-focused mode that runs the vendored Codex CLI source with a local model. It does not use an OpenAI API key or ChatGPT sign-in.

## Modes and features

| Mode or tool | What it does |
| --- | --- |
| Galaxy AI | Starts in Gemini chat. Its mode selector also offers automatic routing, local code, Drawable images, Slides drafts, and Docs drafts. |
| Dev AI | Keeps coding conversations separate and routes them to local inference. Galaxy AI can read this history; open a conversation in Dev AI to continue it. |
| Workspace | Lets the local coding agent inspect and change files in a selected folder. File-browser edits require confirmation. |
| Drawable | Handles image generation in the background and returns a PNG. |
| MCP | Connects configured stdio servers. Each requested tool call needs approval in a native dialog. |

Existing conversations remain in the same local storage key. Older conversations appear in Galaxy AI. New Dev AI conversations are categorized separately. Voice recording, transcription, and spoken replies are not part of the app.

## Windows installer

The app targets Windows x64. The GitHub Actions workflow is manual-only and does not run on pushes or tags. To build the current `main` branch, open the repository’s **Actions** tab, select **Build Galaxy AI for Windows**, choose `main`, and click **Run workflow**. The run uploads an NSIS installer and a source ZIP for 14 days.

The build runner installs Node.js, Rust, and Python to package the app. Users do not need to install programming languages to run the packaged features. The installer includes Ollama, Codex helper binaries, and Drawable’s runtime, so it is large.

The code and image models download separately on first use. The first code task downloads `qwen2.5-coder:7b-instruct-q4_K_M` from Ollama, about 4.7 GB. The first image task downloads Drawable’s [stabilityai/sd-turbo weights](https://huggingface.co/stabilityai/sd-turbo), about 5 GB. Both downloads need internet access and several GB of free disk space. Drawable uses CPU-only PyTorch in the packaged app, so image generation can be slow. Local coding speed depends on the computer’s RAM, GPU, drivers, and cooling.

## First-run setup

1. Install and open the Windows app.
2. In Galaxy AI mode, open Settings and save a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). The model is fixed to `gemini-3.6-flash`; the app does not silently switch models. Google account access, quotas, and any applicable billing apply. See Google’s [Gemini API model catalog](https://ai.google.dev/gemini-api/docs/models).
3. In Dev AI mode, choose a workspace folder. The first code request starts Ollama and downloads the local Qwen model. No Codex key or sign-in is required.
4. For images, choose Image mode or use Auto mode. Drawable downloads its image model the first time it runs.
5. Optional MCP stdio servers can be configured in Settings. Review each command, argument, environment value, and approval dialog. A custom server may need its own runtime or packages.

## Data and permissions

Electron `safeStorage` encrypts the Gemini API key and MCP environment settings on this device. If secure storage is unavailable, the app refuses to save those values. Conversation text is stored in the local Electron browser profile. Generated image data stays in the app’s user-data folder and is not embedded in conversation storage.

When the app changes its product name, it checks for an existing Dev AI data profile and keeps using it when it finds saved settings, conversations, or model data. This preserves the existing local profile and browser history.

Gemini receives the current prompt and conversation context. Code prompts and project work use the downloaded local model. The local model runtime binds to loopback and has cloud features disabled. The Codex workspace sandbox has network access disabled. A custom MCP server is a separate program and may access files or networks; approve calls only when you trust the server and arguments.

## Limits

The 7B local coding model is less capable than hosted Codex models. It uses a 32K context window and may be slow or unsuitable for large projects. Codex can edit files and run commands inside the selected workspace without asking for approval on every operation. Inspect changes before relying on them.

MCP currently supports configured stdio servers. Gemini can request their tools, and each request requires native approval. The Codex agent does not automatically receive these MCP tools. Custom MCP setup and dependencies remain the user’s responsibility.

Slides and Docs modes draft text and outlines that can be saved as Markdown or text. They do not create native PowerPoint or Word files. Galaxy AI does not publish applications. Cancelling an image task stops the app from tracking its result, but Drawable may continue the current generation until it finishes. Closing the app stops its bundled Drawable process.

## Source and licenses

The Codex CLI source is vendored under `vendor/codex-main` with its Apache-2.0 license and notices. Drawable’s supplied source is under `third_party/drawable` with its GPL-3.0 license. The workflow stages the Ollama runtime’s MIT license, the Qwen model’s Apache-2.0 license, and a license inventory for Drawable’s Python dependencies. Installed notices are placed under `resources/licenses`.
