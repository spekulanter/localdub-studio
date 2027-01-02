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
- **Your dubs stay on this computer by default.** A feature that would send text to a service is off until
  you turn it on in the app, which says there what is sent and to whom.
- **Video titles and dialogue are somebody else's text.** They are never put into a command line
  that a shell reads.

## Known limits

- The installers are not signed with a paid certificate. Compare the `.sha256` file.
- Job logs contain the recognised and the translated text. They stay in the data folder; look
  through one before you attach it to an issue.
