# Naina AI

Naina is a Windows voice assistant that speaks Hindi, Hinglish and English. Ask a question by voice, share a window for context or enable PC Control for tasks like opening Calculator and adjusting the volume.

## Run on Windows 11

Use Node.js 26 with npm, Python 3.13 and a microphone. Live conversations require an internet connection and a Gemini API key.

From the project root in PowerShell, install the dependencies and build the desktop app.

```powershell
npm.cmd ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r agent\requirements.txt
npm.cmd run desktop:build
.\Start-Naina.cmd
```

In desktop Settings, enter a Gemini API key and allow microphone access when prompted. For later launches, double-click `Start-Naina.cmd`. Rebuild after changing the source.

For browser development, copy `.env.example` to `.env.local`, set `GEMINI_API_KEY` locally and run `npm.cmd run dev`. Open [the local web app](http://127.0.0.1:5173). Close the desktop instance before starting the web relay to avoid port and hotkey conflicts.

## Controls and privacy

- **Voice and screen sharing** — Gemini receives audio during live conversations and selected frames while you share your screen. Stop sharing before opening sensitive content.
- **PC Control** — Review the app and action permissions before enabling control. Select a target window for UI actions. Use **Ctrl + Alt + Shift + X** for emergency stop when the Windows worker is active.
- **Memory** — Desktop memory is opt-in. Review saved items in Memory & Privacy. Relevant memories can be sent to Gemini as conversation context.
- **Avatar** — The built-in Voice Orb works without local artwork. Import your own compatible avatar through desktop settings. The original portraits and 3D model stay outside Git.

## Development

| Command | Purpose |
| --- | --- |
| `npm.cmd run desktop:dev` | Start the desktop development environment |
| `npm.cmd run typecheck` | Check the UI and TypeScript tests |
| `npm.cmd run typecheck:electron` | Check the Electron process |
| `npm.cmd test` | Run unit and integration tests |
| `npm.cmd run test:python` | Run Windows worker tests |
| `npm.cmd run test:regression` | Check approval behavior |

Tests that inspect the original artwork run when the corresponding local files are present. The full browser, desktop and packaged app checks also use local assets. See [Windows worker setup](AGENT_SETUP.md) for troubleshooting and [third-party notices](THIRD_PARTY_NOTICES.md) for dependency and asset details.
