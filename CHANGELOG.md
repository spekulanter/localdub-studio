# Changelog

All notable changes to LocalDub Studio. Versions are pre-releases: see docs/QUALITY.md for what has and
has not been tested before relying on a feature.

## [Unreleased]

### Fixed
- When Codex ends in the middle of a translation, the next try no longer waits a minute for an answer that cannot come.

## [0.7.4] - 2027-01-02

Your projects, edits, settings and downloaded models stay. The Mac version is still experimental.

### Added
- **How much Claude or ChatGPT thinks** can also be set on the new-dub page, right below the translator. It is the same
  setting as on the AI models page.
- **"Look for a new version now"** in the app settings (the icon at the top right). It says whether you have the newest version;
  a newer one is offered at the top of the page, also if you had put it off.

### Changed
- The program also looks for a new version while its window stays open, every few hours. Before, it looked only when the window
  opened. After a check that did not work, it tries again sooner.
- The button on the AI models page is now called "Check the models for updates": it never looked for a new version of the
  program.

## [0.7.3] - 2027-01-01

Also brings everything from the pre-release 0.7.2. Your projects, edits, settings and downloaded models stay. The Mac version
is still experimental.

### Changed
- **The language of the video is detected by itself** in a new dub; before, English was set. The language you choose is
  remembered as before. With a recognition model that must be told the language, English stays set.

### Added (0.7.2)
- **How much Claude and ChatGPT think** can be chosen next to their model on the AI models page, if you turned these accounts
  on in the app settings. It is medium until you change it.

### Fixed (0.7.2)
- **A YouTube link that is refused for the moment** is tried again by itself, up to four times, and yt-dlp is updated before
  the last try. What to do about a lasting refusal is explained in Slovak, with the sign-in of your own browser right below.

## [0.7.2] - 2027-01-01

LocalDub no longer gives up when YouTube refuses a link for a moment, and you choose how much Claude and ChatGPT think.
Your projects, edits, settings and downloaded models stay. The Mac version is still experimental.

### Added
- **How much Claude and ChatGPT think** can be chosen next to their model on the AI models page, for each account, if you
  turned the accounts on in the app settings. It is medium until you change it. Before, LocalDub sent no level, so the
  programs used the one set for your other work. The choice counts for whole translations and for the suggestions in the
  editor.

### Fixed
- **A YouTube link that is refused for the moment** ("Sign in to confirm you're not a bot", error 403, a lost connection) is
  tried again by itself, up to four times, as in our YouTube Downloader. Before the last try yt-dlp is updated, if LocalDub
  installed it. The same holds for the download itself.
- A link that was just checked is not asked about a second time when the dub starts.
- Refusals are explained in Slovak, and the sign-in of your own browser is offered right below. What yt-dlp answered is
  folded away.

## [0.7.1] - 2027-01-01

The first normal release after 0.5.12. It brings everything from the pre-releases 0.6.0 and 0.7.0 (details in the
[changelog](https://github.com/spekulanter/localdub-studio/blob/main/CHANGELOG.md)), above all:

- **A new window:** everything for a dub on one page, the editor with video, timeline and dialogue side by side, a player
  that compares the original with the dub, light and dark with one click.
- **Security:** a web page open in your browser can no longer read or delete your projects. If you use the optional PyTorch
  packages, the AI models page offers their update (about 3 GB); it closes a serious hole.
- **Repairs:** quick edits no longer overwrite each other, a cancelled dub no longer runs on, a double click no longer starts
  two dubs.

Your projects, edits, settings and downloaded models stay. The Mac version is still experimental.

### Changed
- **The Claude and ChatGPT accounts are off** until you turn them on in the app settings (the icon at the top right). Until then
  nothing in the program offers them, and translation is local. If you used them in a pre-release, turn them on once; your
  chosen model comes back.

### Fixed
- The Mac version can be built again. 0.7.0 has none: a type check stopped its build.

## [0.7.0] - 2027-01-01

A new window. The dubbing itself, your projects and the downloaded models stay as they were. Not tried on a real Mac.

### Changed
- **A new look for the whole window.** Two colours carry a meaning everywhere: blue is the original, coral is the Slovak
  dub. The waveform of the logo is also the progress bar: it turns from blue to coral as the dub gets ready.
- **An own title bar on Windows**, like in our YouTube Downloader: the name, language and light or dark with one click
  each, the other settings behind one icon. Resizing at the edges, snapping and Alt+F4 stay those of Windows. Should it
  fail, the window keeps the system title bar. On a Mac and in a browser nothing changes at the frame.
- **New dub** is one page: a link or a file in the same place, voices and the original sound as tiles, and the start
  button always in sight. A pasted link is checked by itself, and videos can be dropped anywhere in the window.
- **The editor** shows the video, the timeline and the dialogue side by side. One line is open at a time; what was typed in
  another one is kept. The line says by how many seconds it is too long. Clicking a line jumps to it in the video.
- **The player** compares the original and the dub at the same place, shows the lines as subtitles in the picture, and its
  full screen really covers the screen.
- **AI models** are four steps from the speech to the sound, each with who does it.
- Ollama can be started right from the new-dub page when it is needed.

## [0.6.0] - 2027-01-01

A security and repair release after a full audit ([docs/AUDIT-2027-01.md](docs/AUDIT-2027-01.md)), with one new feature.

### Added
- **Translate with your own Claude or ChatGPT subscription (optional).** Sign in on the AI models page; LocalDub opens
  the sign-in of the official program (Claude Code or Codex), which has to be installed, and never sees your password.
  Then pick a Claude or GPT model instead of a local one. Only the text of the dialogue is sent, never the video or its
  sound. The local model stays the default. When the limit of the plan is reached, finished lines are kept and the dub
  continues from there later. With such a model Ollama is not needed.
- **Wording suggestions in the editor.** *Suggest better* and *Suggest shorter* offer up to three versions of a line from the
  same account. Nothing changes until you save.

### Security
- The server answers only its own window. Before, a web page open in your browser could read or delete projects.
- The optional packages move to PyTorch 2.11.0, which fixes a serious hole in loading model files. If you have them
  installed, the AI models page shows *Update available* (about 3 GB).
- All models come from fixed revisions, Demucs is checked against a SHA-256, and an update is checked again right before it
  is started. Models you already have stay valid.

### Fixed
- A dub cancelled just as it started no longer runs on.
- Two quick edits no longer overwrite each other, and a damaged file of edits is kept instead of replaced by an empty one.
- A double click no longer starts two dubs; a finished dub no longer goes back into the queue when the program closes.
- An upload that is too large is refused at once, not after it was stored.
- A dub that fails at its very start now leaves a log.
- With the optional packages installed, a page no longer fails now and then with "Internal Server Error" while it loads.
- After an update the window no longer shows the old page.
- A model chosen "for new dubs" is now also taken over by the new-dub form.

### Changed
- **A new dark theme**, in the style of our YouTube Downloader: blue-black glass cards, fine lines, one warm colour for what
  is live and blue for links and facts.
- While the program loads, the sidebar no longer claims for a moment that Ollama is missing.
- Updated FastAPI, Starlette, Uvicorn, Pydantic, httpx, huggingface-hub, ONNX Runtime, sherpa-onnx, CTranslate2 and cuDNN;
  Vite, Vitest and Tailwind for the window.

## [0.5.12] - 2026-11-20

### Added
- **Remaining time.** A running dub shows roughly how long it still needs ("about 25 min left"). The estimate
  starts from speeds measured on the development laptop and learns this computer's own speed after each finished
  dub, separately for each model; while a step runs, its own pace takes over. On the 5.7-minute sample it was off by
  3.5 to 7 seconds on average (docs/QUALITY.md); long videos and slower computers are not measured yet.

### Changed
- Speech recognition, translation and speaker detection report how far they are, so the progress bar moves during
  them instead of standing still, and steps that are switched off no longer take a share of the bar.

## [0.5.11] - 2026-11-20

### Fixed
- **Speaker detection can be downloaded again.** On 2026-11-19 the sherpa-onnx project replaced one of its two model
  files (the ERes2Net speaker embedding) on GitHub, so every new download failed its checksum ("checksum
  mismatch"). Both files now come from Hugging Face at fixed commits, which cannot change; the embedding is the exact
  file LocalDub has always used, so results and existing installs are unchanged.
- **A translation model downloaded while the program was open no longer says "not downloaded"** in the new-dub form
  (seen with TranslateGemma 12B). The form read Ollama's model list only once, at start; it is now read again after
  every download and whenever another page is opened.

## [0.5.10] - 2026-11-20

### Added
- The program's version is shown under the LocalDub name in the sidebar ("Studio v0.5.10"), not only in the
  update banner.

## [0.5.9] - 2026-11-20

### Fixed
- **The PC no longer goes to sleep in the middle of a dub (Windows).** While a dub runs, LocalDub asks Windows not
  to sleep when idle; the request ends by itself when the dub finishes, fails or is paused, so an open but idle
  LocalDub never keeps the PC awake. The screen can still turn off, and closing a laptop's lid or choosing Sleep
  still puts it to sleep. (The Mac already did this.)

## [0.5.8] - 2026-11-20

### Fixed
- **AMD and Intel graphics cards are recognised (Windows).** The AI models page looked only for NVIDIA cards and
  said "no NVIDIA card found" on a computer with an AMD card. It now reads the graphics cards Windows knows about
  and shows the one with the most memory, and says what can use it: translation models in Ollama can use a
  supported AMD Radeon (RX 6000 and newer); speech recognition, dialogue separation and voice cloning use NVIDIA
  cards only, are marked "Needs an NVIDIA card" and run on the processor. What runs where is unchanged; only the
  page now tells the truth. Tested with simulated values; not yet on a real AMD card.

## [0.5.7] - 2026-11-20

### Fixed
- **No more "download needed" for a model that is already there.** When the window opened before Ollama was
  answering (both start with Windows), the translation model looked missing and the page offered to download it,
  until the program was restarted. Now, while Ollama is installed but not answering, its models are not called
  missing; the page checks again every 5 seconds and updates as soon as Ollama answers, and the AI models page
  says that Ollama is not running, with a button to start it.

### Changed
- The button on a running dub is called **Pause** (it was "Cancel"), and a stopped dub is "Paused": it always only
  stopped the dub, and Resume continues it. The step that was running when you paused starts again from its
  beginning.

## [0.5.6] - 2026-11-20

### Fixed
- **Long videos no longer run out of memory.** A 6.6-hour video stopped at "separate" trying to allocate 33.6 GB,
  because dialogue separation and the final mix held the whole soundtrack in memory. Both now work in pieces on
  disk, so memory use no longer grows with the length of the video:
  - Dialogue separation (experimental) runs Demucs on 3-minute pieces that overlap by 5 seconds and are crossfaded,
    with progress shown per piece. On a 40-second test the pieced result differed from the whole-file result no more
    than two whole-file runs differ from each other (Demucs is slightly random).
  - The Slovak track and the voice-over mix are built block by block; the peak limit and the loudness cap are applied
    in a second pass. A synthetic 2-hour stereo project needed about 4 MB for the mix instead of about 9.7 GB, and
    took about 3 minutes.
  - Sound files over 4 GB are written as RF64 (the plain WAV format cannot hold them).
- Not yet tested on a full multi-hour project from start to finish. "Closer to the original voice" (voice cloning)
  still reads the whole dialogue track at once.

## [0.5.5] - 2026-11-01

### Changed
- The server code is split by topic (`localdub/api/routes/`: meta, update, models, projects, jobs, segments, results)
  instead of one 1150-line function; behaviour is unchanged and all tests pass.
- The update state is now one small class that always holds its lock.
- A page view used to ask Ollama for its model list four or five times in a row; the answers are shared for two
  seconds, and forgotten at once after a model is pulled or deleted or Ollama is started.
- Test coverage is measured (`pytest --cov`; 77 % of lines, see docs/QUALITY.md) and printed by the Windows CI job.

### Fixed
- **Faster start on Windows.** The program lives in Program Files, which the user running it cannot write to, so
  Python could not save its compiled files and recompiled every library on every start. Setup now compiles them
  once, while it has administrator rights. Measured on the installed program: importing the server took
  5 to 9 seconds without the compiled files and 1.2 to 2.9 seconds with them.

## [0.5.4] - 2026-11-01

### Changed
- The statement "I have the right to imitate the voices in this video" is ticked from the start whenever voice
  cloning is on, so a dub can be started without that extra click. It is still shown and can be unticked (the
  choice is remembered). Using other people's voices without their permission remains the user's responsibility
  (see docs/LICENSES.md, Supertonic OpenRAIL-M).

## [0.5.3] - 2026-11-01

### Added
- **Update check at start.** When the program starts it asks GitHub (only the public "latest release" page) whether
  a newer normal release exists; pre-releases are ignored. If so, a banner offers "Download and update": the
  installer is downloaded from this project's release page, checked against its published SHA-256, then started
  and the program closes (a running dub is paused and continues afterwards; you are asked first). On a Mac the
  disk image is opened for you to drag the app into Applications. "Later" hides that version; a checkbox in the
  sidebar switches the check off.

## [0.5.2] - 2026-11-01

### Added
- **Ollama is installed and started by the program.** If it is missing, "Download the required models" on the AI
  models page installs it (Windows: `winget`, package Ollama.Ollama; Mac: Ollama's own download, checked against its
  published SHA-256 list) and starts it before fetching the translation model, so nothing has to be installed by
  hand. A "Start Ollama" button appears in the sidebar when it is installed but not running.

### Changed
- New dub starts with a male voice (M1) and offers "Remove the speech, keep music and effects" first and, when
  its packages are installed, selected. Without those packages the first start selects "Keep quietly under the dub"
  and the button for speech removal waits until they are installed.
- New dub starts with speaker detection on, voice cloning on where its packages are installed (the permission to
  imitate voices still has to be ticked by you each time) and "keep the untouched original as a 2nd audio track"
  off. Each choice is remembered once you change it.
- New dub remembers your choices: visiting AI models or a finished dub and coming back keeps the chosen files,
  link and settings, and the last settings are kept after closing the program too (the permission to clone a
  voice is never kept). After a dub is created the form is emptied for the next video, the settings stay.
- **A simpler New dub page.** Three numbered steps (video, language and voice, start). Only what most videos need
  is shown; the speech model, the translation model, speaker detection and voice cloning moved into a collapsed
  "Advanced options" section, which opens by itself when one of them is already switched on.
- Features that work are no longer labelled "experimental": they are called "advanced" (on the AI models page too).
  What was and was not measured is still stated in each model's description and in docs/QUALITY.md.

## [0.5.1] - 2026-11-01

### Fixed
- The Mac build moved to the macOS 15 runner (GitHub is retiring macOS 14 images), so the Mac app now needs
  macOS 15 Sequoia or newer. 0.5.0 was published for Windows only because its Mac build was cancelled by
  that retirement; the Windows program is unchanged.

## [0.5.0] - 2026-11-01

### Added
- **Apple Silicon Macs (experimental).** A self-contained `LocalDub Studio.app` in a `.dmg`, built by the CI on a
  macOS runner. Speech recognition runs on the Mac's GPU through Apple's MLX (Whisper large-v3 and turbo, pinned
  revisions); FFmpeg is fetched on request from a pinned, checksum-verified build; yt-dlp and Deno have macOS
  builds; projects and models live in `~/Library/Application Support/LocalDub Studio`. Dock name and icon, a
  macOS keep-awake request during dubbing, "open in Finder" and Metal-aware hardware text were added.
  See docs/INSTALL-macOS.md for what was and was not checked. Nobody has dubbed a video on a real Mac yet.
- The model catalogue can say which operating systems an entry is for (`platforms`) and override fields per
  system, so each system lists only its own speech models and tools.

### Changed
- The lock file now covers Windows and Apple Silicon Macs. `extras.parse_pins` evaluates the markers of
  `uv export` lines, so the optional-package plan only contains packages for the running system.
- The release is now published by a separate job after the Windows build, with the Mac disk image added when
  its build succeeded; a failing Mac build never blocks a Windows release.

## [0.4.6] - 2026-10-31

### Changed
- Downloaded video and subtitles are named after the video (the YouTube title or the project name), for example
  "My film.sk.mp4", "My film.sk.srt", "My film.en.srt", instead of "source.sk.mp4".
- Deleting a project now also removes its job logs, and the project database wipes deleted text instead of
  leaving it in free pages, so nothing of the project stays behind.

## [0.4.5] - 2026-10-31

### Fixed
- Slovak typo in the description of Whisper large-v3 turbo ("polovičná").

## [0.4.4] - 2026-10-31

### Added
- The largest accepted video file can be changed on the New dub page ("Largest file: 4 GB, Change"). The
  default stays 4 GB; the choice is kept in the data folder and survives updates.

## [0.4.3] - 2026-10-31

### Changed
- Dark mode uses a cool blue-slate palette with a blue accent instead of orange.

## [0.4.2] - 2026-10-31

### Changed
- AI models page: the model that the "Download the required models" button fetches for each required
  step now carries a "Required" label instead of "Recommended".
- AI models page: the disk space of every downloaded model is shown on its card, plus the total of all
  downloaded models, measured automatically (no need to press a button).
- Qwen3 8B removed from the model list (not recommended for Slovak; it can still be added by name).

## [0.4.1] - 2026-10-31

### Fixed
- After downloading a model, the pickers on the New dub page kept saying "(not downloaded)" until the page was
  reloaded. They now refresh when a download ends and when another page is opened.
- The desktop and Start-menu icon stayed violet after updating because Windows caches icons by file name.
  The icon file has a new name and Setup asks Windows to refresh its icon cache.

### Added
- **Updating an installed copy.** When Setup finds an existing installation it asks what to do: update
  (default), repair (reinstall the program and its libraries from scratch) or remove the old version first and
  then install the new one. Projects, downloaded models and settings are kept in every case. Silent setups
  can choose with `/MODE=update|repair|fresh`. Files of the old version that the new one no longer ships are
  removed during an update. The installer test now also runs an update and a remove-and-install.

## [0.4.0] - 2026-10-31

### Added
- **More spoken languages.** Besides English: German, Italian, Spanish, Japanese, Chinese, Russian,
  Ukrainian, Polish and Hungarian (or detect automatically). No extra download: Whisper already knows them.
  Models that do not know a language (Whisper small.en, Parakeet for Japanese/Chinese) are greyed out and
  refused by the server. Only English has been tested end to end; the other languages are unverified.
- **Dark mode switch.** Theme: Automatic (follows Windows) / Light / Dark, remembered.
- **Several YouTube links at once** (one per line); each becomes its own dub. Several video files could
  already be added together. Dubs are processed one after another; the project list numbers the waiting ones.
- **Slovak interface.** A language switch (English / Slovenčina) in the sidebar. It follows the Windows
  language on first start and remembers your choice. Model descriptions are translated too. The Slovak
  texts are first drafts: tell us what reads badly.
- **Voice samples.** A "Listen" button next to the Slovak voice picks a short sample of the selected voice,
  so you can choose by ear.
- **Cancel a download.** Every model download (and the optional packages and YouTube tools) can be cancelled
  while it runs, or while it waits in the queue; half-downloaded files are removed. Only the unpacking step of
  the optional packages cannot be interrupted.

### Changed
- The program and installer icon is orange, like the interface (it was violet).
- Hugging Face downloads use plain HTTP (not the Xet transfer engine) so that they can be cancelled.

## [0.3.0] - 2026-10-31

### Added
- **AI model library.** The AI models page is now a library: every model has a description, who should
  choose it and who should skip it, what it needs, whether it fits *your* graphics card, its licence and
  what we actually measured. Download only what you want; make an installed model the default for new dubs.
- **More models.** TranslateGemma 12B and 27B (for bigger graphics cards), Whisper large-v3 turbo and
  small.en, and NVIDIA Parakeet TDT 0.6B v3 (experimental; runs on the processor). Any Ollama model can be
  added by name.
- **Speech recognition per dub.** Each dub remembers its recognition model; changing it re-runs from that step.
- **Managing models.** Check for updates on request (nothing is checked in the background), update,
  re-download a damaged model, open its folder, delete with a confirmation, see where everything is stored
  and how much space it takes.

### Changed
- Models are looked up from a shipped catalogue (`catalog.json`), so new models can arrive with updates.
- Hugging Face downloads now go to the program's own models folder.
- Parakeet vs Whisper on 4 English clips: 0 to 6% of words differ, mostly punctuation, and it misheard rare
  names; speed on our laptop was similar. Whisper large-v3 stays the default.

## [0.2.0] - 2026-10-30

### Added
- **Timeline editor.** The original audio as a waveform, the English lines as blocks you can drag, resize
  (by the edges) and nudge with the arrow keys (Shift = 0.5 s), and a second lane showing where the Slovak
  speech really sits, red where it runs past its window. Snaps to neighbouring lines and the playhead,
  never overlaps, zooms with Ctrl + wheel, follows the preview video.
- **YouTube import.** A "YouTube link" tab: paste a link, check it (title, channel, length, thumbnail), pick
  a quality and start. The first use offers a one-click install of yt-dlp and Deno (about 70 MB, checked
  against the publishers' SHA-256). Downloading is the first step of the job, so it shows progress, can be
  cancelled and survives a crash. Only YouTube https links; no playlists or live streams. Optional cookies
  from your own Edge/Chrome/Firefox for age-restricted or members-only videos. "Update yt-dlp" button.
- **New look.** A redesigned interface ("dubbing booth"): light and dark themes, level-meter progress,
  step pills, new sidebar. Fonts and icons are bundled, so it works offline.
- Failed jobs: copy the error, copy the full log or download it.

### Changed
- Optional PyTorch packages (speech removal, voice cloning) and all AI models are installed from inside the
  app with visible progress; the installer itself downloads no models.
- Uninstalling also removes the YouTube tools; it still asks before deleting your projects, models and the
  optional packages.

### Fixed
- Found by an independent code review and by real-browser tests: a slow answer for an old link could replace
  the card of a newer link; preview audio kept playing after leaving the page and its memory was never freed;
  a cancelled drag left a block displaced; a download could be left running after cancelling a job; the
  package installer could fail with a half-deleted folder or move its progress bar backwards; no job can start
  while the optional packages are being installed; links with spaces or line breaks are refused.
- The progress bar no longer jumps back to 0 on text-only statuses ("Merging formats").

### Not tested (please report problems)
- The setup wizard itself on a clean Windows without FFmpeg/Ollama, Windows 10, PCs without an NVIDIA GPU,
  and the desktop RTX 5070 Ti.
- YouTube: age-restricted/members-only videos and the cookie option, PO-token videos, region locks.
  If downloads stop working, use "Update yt-dlp".
- How the dub, the voice cloning and the speech removal *sound* (only measured numbers exist).
- Updating from 0.1.x is covered by automated tests (database and work folders), not by a manual upgrade.

## [0.1.3] - 2026-10-30
- Optional PyTorch packages install from inside the app with one click (no commands, no administrator).

## [0.1.2] - 2026-10-30
- AI models are downloaded in the app with progress. Fixes "system error number 13" (a model written by the
  elevated installer was unreadable for the normal user). Download of the job log.

## [0.1.1] - 2026-10-30
- Installs into Program Files (fixes "untrusted mount point" error 448). Superseded by 0.1.2.

## [0.1.0] - 2026-10-29
- First pre-release. Its installer could leave the program without its libraries; do not use it.
