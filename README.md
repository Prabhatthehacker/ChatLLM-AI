# Dev AI desktop app

Dev AI is a Windows desktop MVP with three separate routes: Gemini 2.5 Flash Lite for general chat and voice transcription, a local coding agent built from the vendored Codex CLI source, and image generation through the supplied Drawable project. Coding inference runs on this computer after the local model is downloaded. The coding path does not use OpenAI inference servers, a Codex API key, or ChatGPT sign-in.

## What the app does

| Route | What happens |
| --- | --- |
| Chat and voice | Gemini 2.5 Flash Lite handles general chat and audio transcription. Spoken replies use the operating system's available speech voices. |
| Code | The Codex CLI source runs with Ollama and a local Qwen coding model. It works in the selected workspace and reports task progress. |
| Images | The bundled Drawable application receives image prompts in the background and returns a PNG to Dev AI. |
| MCP | Configured stdio servers can expose tools to Gemini. The app asks for approval in a native dialog before every tool call. |

The app also includes local conversation history, a workspace file browser, a confirmation dialog for edits made through that browser, task cancellation, and Markdown/text artifact saving. The local coding agent has workspace-write access, so review the project after it works. The browser's file-save confirmation does not gate changes made by the coding agent.

## Windows installer

The target is Windows x64. The GitHub Actions workflow is manual-only. It does not run on pushes or tags. To build an installer, open the repository's **Actions** tab, choose **Build Dev AI for Windows**, select `main`, and start **Run workflow**. The run uploads an NSIS installer and a source archive as artifacts for 14 days.

The workflow has not yet been run, so an installer has not been validated. Its hosted build runner installs Node.js, Rust, and Python to build the app. Users do not need to install those languages to run the packaged app's built-in features. The installer bundles Ollama, Codex's Windows helper executables, and Drawable's Python/ML runtime. It is large.

The coding and image models are separate downloads. The first code task downloads `qwen2.5-coder:7b-instruct-q4_K_M` from Ollama, about 4.7 GB. The first image task downloads Drawable's [`stabilityai/sd-turbo` weights](https://huggingface.co/stabilityai/sd-turbo), about 5 GB. These downloads need internet access and several GB of free disk space. The packaged Drawable runtime uses CPU-only PyTorch, so image generation can be slow. Review the model card and its terms before use. The Ollama runtime can use supported local hardware, but speed depends on the computer's RAM, GPU, drivers, and cooling.

## First-run setup

1. Install and open the Windows app.
2. For chat or voice input, open Settings and save a Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). The model is fixed to `gemini-2.5-flash-lite`; the app does not silently switch models. Google account access, quotas, and any applicable billing apply.
3. For code, choose a workspace folder. The first code request starts Ollama and downloads the local Qwen model. No Codex sign-in or API key is needed.
4. For images, describe the image in Image mode or ask for one in Auto mode. Drawable downloads its image model the first time it is used.
5. Configure optional MCP stdio servers in Settings. Review each command, argument, environment value, and approval dialog. A custom server may require its own runtime or packages.

## Data handling

Electron `safeStorage` encrypts the Gemini API key and MCP environment settings on this device. If secure storage is unavailable, the app refuses to save those values. Conversation text is stored in the local Electron browser profile. Generated image data is kept in the app's user-data folder and is not embedded in conversation storage.

Gemini receives chat context and voice recordings submitted for transcription. The app records audio in memory and does not write the recording to a file. Coding prompts and project work are handled by the local model after download. The local model runtime binds to loopback and has cloud features disabled. The Codex workspace sandbox has network access disabled. A custom MCP server is a separate program and can have its own access to files or networks; approve calls only when you trust the server and arguments.

## Limits

The 7B local coding model is less capable than hosted Codex models. It uses a 32K context window and can be slow or unsuitable for large projects, depending on the computer. Codex can edit files and run commands inside the selected workspace without asking for approval on every operation. Inspect its changes before relying on them.

MCP currently supports configured stdio servers. Gemini can request their tools, and each request requires a native approval. The Codex agent does not automatically receive these configured MCP tools. Custom MCP server setup and dependencies remain the user's responsibility.

Slides and Docs modes draft text and outlines that can be saved as Markdown or text. They do not create native PowerPoint or Word files. Dev AI does not publish apps or provide the full feature set of hosted Codex, Claude Code, or Manus. Voice transcription uses Gemini; spoken replies depend on speech voices available on the computer.

Cancelling a code task stops its Codex process. Cancelling an image task stops Dev AI from tracking the result, but Drawable may continue its current generation until it finishes. Closing Dev AI stops its bundled Drawable process.

## Source and licenses

The Codex CLI source is vendored under `vendor/codex-main` with its Apache-2.0 license and notices. Drawable's supplied source is under `third_party/drawable` with its GPL-3.0 license. The workflow stages the Ollama runtime's MIT license, the Qwen model's Apache-2.0 license, and a generated license inventory for Drawable's Python dependencies. Installed notices are placed under `resources/licenses`.
