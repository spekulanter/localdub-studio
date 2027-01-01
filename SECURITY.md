# Security

## Reporting a problem

Please do not open a public issue for a vulnerability. Use **Security → Report a vulnerability** on
the GitHub page of this project. If that button is missing, open an issue that only says "security
contact please", without details.

Only the newest release gets fixes.

## What LocalDub protects, and how

- **The server answers only its own window.** It listens on `127.0.0.1`, accepts only local host
  names (so a web page cannot reach it through DNS rebinding) and refuses requests that come from
  other web pages. Programs running under your own Windows or macOS account can still talk to it:
  they can read your files anyway.
- **Downloads are checked.** Models come from pinned revisions; programs (FFmpeg, yt-dlp, Deno,
  Ollama, updates of LocalDub) are compared with a published SHA-256 before they are used.
- **Model files are data, not programs.** Weights are loaded without running code from them.
- **Video titles and dialogue are somebody else's text.** They are never put into a command line
  that a shell reads.

## Claude and ChatGPT accounts (optional)

- LocalDub starts the official programs, Claude Code and Codex, that you installed. You sign in in
  their own window. LocalDub never sees, reads or stores a password or a token.
- Sent: the text of the dialogue, the speaker labels (`S1`, `S2`, ...) and, for a suggestion, the
  lines around the one you are editing. Never the video, its sound, its name or your other files.
- The programs are started without tools, without your other connected servers, in an empty folder
  and without API keys from the environment, because the dialogue may come from a stranger's video.
- Off by default. Until you turn it on in the app settings, the window does not offer it and the server
  refuses it; the programs are not even started.

## Known limits

- The installers are not signed with a paid certificate. Compare the `.sha256` file.
- Job logs contain the recognised and the translated text. They stay in the data folder; look
  through one before you attach it to an issue.
