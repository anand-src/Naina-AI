# Naina AI

Naina is a Windows voice assistant that speaks Hindi, Hinglish and English. Ask a question by voice, share a window for context or enable PC Control for tasks like opening Calculator and adjusting the volume.

## Windows download

[Download Naina Online 0.1.38 for Windows 11 x64](https://github.com/anand-src/Naina-AI/releases/download/v0.1.38/Naina-AI-Online-Setup-0.1.38-x64.exe) · [Checksums and releases](https://github.com/anand-src/Naina-AI/releases)

On first launch, enter your own Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey). Choose encrypted storage or session-only use. You can skip setup for local controls and return to Settings → General later. Google checks the key on your first chat or call.

The public installer includes Naina’s animated portrait. It includes the desktop worker. No Python or Node installation is required for the installer. Cloud features require internet and your own API credentials. Builds are unsigned. Check the SHA-256 checksum before running the installer.

## Run from source on Windows 11

Use Node.js 26 with npm, Python 3.13 and a microphone. Live conversations require an internet connection and a Gemini API key.

From the project root in PowerShell, install the dependencies and build the desktop app.

```powershell
npm.cmd ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agent\requirements.txt
npm.cmd run desktop:build
.\Start-Naina.cmd
```

Gemini Live plays streamed audio. For text-only chat and command responses, the desktop app uses installed Windows speech voices. Use Speaker or Quiet mode to silence playback. Spoken memory recall remains opt-in.

In desktop Settings, enter a Gemini API key and allow microphone access when prompted. For later launches, double-click `Start-Naina.cmd`. Rebuild after changing the source.

For browser development, copy `.env.example` to `.env.local`, set `GEMINI_API_KEY` locally and run `npm.cmd run dev`. Open [the local web app](http://127.0.0.1:5173). Close the desktop instance before starting the web relay to avoid port and hotkey conflicts.

## Controls and privacy

- **Voice and screen sharing** — Gemini receives audio during live conversations and selected frames while you share your screen. Stop sharing before opening sensitive content.
- **PC Control** — Check permissions before using the microphone. Other speakers can issue routine commands while listening. Select a target window for UI actions. Use **Ctrl + Alt + Shift + X** for emergency stop when the Windows worker is active.
- **Memory** — Desktop memory is opt-in. Review saved items in Memory & Privacy. Relevant memories can be sent to Gemini as conversation context.
- **Avatar** — The online installer bundles the animated Naina portrait. Voice Orb is a fallback if the portrait fails to load. The legacy 3D model stays outside Git.

## Development

| Command | Purpose |
| --- | --- |
| `npm.cmd run desktop:dev` | Start the desktop development environment |
| `npm.cmd run typecheck` | Check the UI and TypeScript tests |
| `npm.cmd run typecheck:electron` | Check the Electron process |
| `npm.cmd test` | Run unit and integration tests |
| `npm.cmd run test:python` | Run Windows worker tests |
| `npm.cmd run test:regression` | Check approval behavior |

Build the online installer with `npm.cmd run release:build` after installing `pyinstaller` in the virtual environment. Some tests require optional offline models or personal artwork. The full browser, desktop and packaged app checks also use local assets. See [Windows worker setup](AGENT_SETUP.md) for troubleshooting and [third-party notices](THIRD_PARTY_NOTICES.md) for dependency and asset details.
