# LocalDub Studio

Local-first English → Slovak video dubbing for Windows (and, experimentally, Apple Silicon Macs). Speech recognition (faster-whisper; on a Mac Whisper through Apple MLX),
translation (Ollama) and Slovak speech (Supertonic 3) all run on your computer; no media is
uploaded anywhere and no paid API is used. If you want, your own Claude or ChatGPT subscription can translate
instead: then the text of the dialogue (never the video or its sound) is sent to Anthropic or OpenAI. Plan: [PLAN.md](PLAN.md), status: [TASKS.md](TASKS.md),
measured quality and limits: [docs/QUALITY.md](docs/QUALITY.md), licences: [docs/LICENSES.md](docs/LICENSES.md).

## Requirements (native Windows)
- Windows 10/11, an NVIDIA GPU with 8 GB+ VRAM (CPU works but is slow), current NVIDIA driver
- [uv](https://docs.astral.sh/uv/) and FFmpeg (full build) on `PATH`
- [Ollama](https://ollama.com) with a translation model: `ollama pull translategemma:4b`
- Node.js 20+ (only to build the web UI)
- Optional, instead of Ollama: [Claude Code](https://code.claude.com/docs/en/setup) or
  [Codex](https://developers.openai.com/codex/cli), signed in with your own subscription

## Install (Windows)
See [docs/INSTALL.md](docs/INSTALL.md): run the setup wizard, then start *LocalDub Studio* from the Start menu (it opens in its own window).
Build the setup yourself with `uv run python packaging/build_release.py`.

## Install (Mac, experimental)
Apple Silicon (M1 or newer), macOS 15+: see [docs/INSTALL-macOS.md](docs/INSTALL-macOS.md). The Mac app is built by
the GitHub Actions workflow (`packaging/build_macos.py`) and has not been used on a real Mac yet.

## First run from a source checkout
```powershell
uv sync
uv run localdub-m0 env          # environment report: GPU, FFmpeg, Ollama, models
cd frontend; npm install; npm run build; cd ..
uv run localdub-app             # opens the program in its own window
# or: uv run localdub serve    # browser version at http://127.0.0.1:8765
```
Model weights (Whisper large-v3, Supertonic 3) download from Hugging Face on first use into
`models/`. Projects, uploads and results are stored in `data/` (git-ignored).

## Using the web UI
Choose an MP4 (or paste a YouTube link), pick the Slovak voice, translation model and what happens to the original voice
(quiet under the dub, or muted completely), then start. Progress is live; you can cancel, and a
job that is interrupted (crash, restart) resumes from its finished steps. When done, preview the
dub, download the MP4 and the Slovak/English `.srt`, or change settings and re-render (only the
affected steps re-run). Below the preview a timeline shows the waveform and the lines: drag a block to
retime it, drag its edges to resize, or click it to jump there; the lane underneath shows where the Slovak speech
really lands. See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Claude or ChatGPT instead of the local translation
Off by default. Turn on *Claude and ChatGPT accounts* in the app settings (the icon at the top right), press *Sign in and
choose a model*, sign in (the window of Claude Code or Codex opens) and choose a model for new dubs. The editor can then also suggest a better or a shorter wording for a line. The use counts
towards the limits of your plan, and the terms of Anthropic or OpenAI apply to you. What is sent and how the programs are
closed off: [SECURITY.md](SECURITY.md). On the command line: `LOCALDUB_CLOUD_ACCOUNTS=true`.

## Command line
```powershell
uv run localdub-m0 run "samples/clip.mp4" --original-audio mute --drop-original-track
uv run localdub-m0 verify "samples/clip.mp4" --back-transcribe   # objective output checks
```

## Development
```powershell
uv run pytest -q; uv run ruff check .; uv run mypy localdub
cd frontend; npm test; npm run build
npm run dev                     # UI on :5173, proxies /api to the server on :8765
```
The server listens on `127.0.0.1` only and answers only its own window ([SECURITY.md](SECURITY.md)). Agents working from WSL: see [AGENTS.md](AGENTS.md).

## Licence
The LocalDub Studio code is MIT-licensed ([LICENSE](LICENSE)). The AI models it downloads have their
own licences and restrictions (Supertonic 3 is OpenRAIL-M and requires disclosing AI-generated
audio; others in [docs/LICENSES.md](docs/LICENSES.md)). FFmpeg and Ollama are installed separately
and are not part of this repository or the installer.
