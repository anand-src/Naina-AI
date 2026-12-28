# Third-Party Notices & Asset Provenance

**Application:** Naina AI (`naina-voice` v0.1.27 — Online-First & Multi-Provider Edition)  
**Signing Status of Release Artifacts:** **UNSIGNED** (no code signing certificate configured; intended for local/owner verification only unless formally signed and cleared).

---

## Optional Keyless Public Data Services (Phase 12.7 — Off Until User Opts In)

No third-party public API keys or repositories are bundled. Requests are made only when the user enables **Allow public data lookups** in **Settings → Skills & APIs**:
- **Open-Meteo** (`api.open-meteo.com`, `geocoding-api.open-meteo.com`) — CC BY 4.0, non-commercial personal use.
- **Frankfurter** (`api.frankfurter.dev`) — ECB reference exchange rates (not live bank quotes).
- **Open Library** (`openlibrary.org`) — Internet Archive bibliographic metadata (no free PDF guarantee).
- **Crossref** (`api.crossref.org`) — Scholarly metadata (CC BY 4.0, no full text).
- **GitHub REST Search API** (`api.github.com`) — Public repository metadata only (no clone/execution/private access).
- **Wikipedia MediaWiki Action API** (`en.wikipedia.org`, `hi.wikipedia.org`) — CC BY-SA 4.0 snippets and canonical links.
- **Stack Exchange API** (`api.stackexchange.com`) — Stack Overflow public questions (CC BY-SA 4.0; respects `backoff`).
- **Open Trivia DB** (`opentdb.com`) — CC BY-SA 4.0 general practice questions (NOT official BCA or AMCAT exams; >=5s spacing).

*Built-in skill manifests (all 13 packaged skills including `obsidian-second-brain`, `obsidian-agent-memory`, and `personal-memory-workflow`) follow the open Agent Skills `SKILL.md` format specification (`agentskills.io`). Second Brain folder taxonomy (`Naina Brain/`) and wikilink/frontmatter architecture were informed conceptually by `eugeniughelbur/obsidian-second-brain` (MIT), `adamtylerlynch/obsidian-agent-memory-skills`, and public Obsidian agent-memory workflows — implemented natively inside `server/memory/` and `server/skills/SkillDispatcher.mjs` with zero copied third-party code or unreviewed external scripts.*

### Optional Local Browser Integration Extension (`resources/extension/`, MV3)
- **Naina AI Browser Bridge** (`com.naina.browser_bridge`, permissions: `activeTab`, `tabs`, `nativeMessaging`) — Original Manifest V3 extension authored within this repository (`MIT`). Never installed silently; requires explicit user-initiated unpacked load + HKCU Native Messaging registration. Zero remote debugging ports; never accesses cookies or passwords.

### Optional Multilingual Embedding Model Disclosure (Phase 13.4 & 13.10 — Off By Default, Never Downloaded Silently)
- **Built-in Active Engine:** SQLite FTS5 BM25 + deterministic multilingual Hindi/Hinglish/English 256-dim vectors (in-repo MIT, `0 MB` extra download).
- **Candidate Optional Upgrade (`Xenova/multilingual-e5-small`, INT8 ONNX):** Base model `intfloat/multilingual-e5-small` (`MIT`), quantized INT8 ONNX + `tokenizer.json` (`~129 MB` total disk, `~220 MB` RAM) — explicit opt-in download only with SHA-256 verification and offline load.
- **Alternative Candidate (`Xenova/paraphrase-multilingual-MiniLM-L12-v2`, INT8 ONNX):** Base model `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` (`Apache-2.0`), quantized INT8 ONNX + `tokenizer.json` (`~129 MB` total disk, `~240 MB` RAM) — explicit opt-in download only with SHA-256 verification.

---

## Included Open-Source Software Components

### Node.js & Electron Runtime Dependencies
- **Electron** `45.8.2` — License: `MIT`
- **React** `19.3.1` & **React DOM** `19.3.1` — License: `MIT`
- **@google/genai** `3.12.0` — License: `Apache-2.0`
- **ws** `8.23.4` — License: `MIT`
- *(Dev-only build tooling excluded from packaged ASAR: `vite`, `typescript`, `tailwindcss`, `@tailwindcss/vite`, `vitest`, `playwright`, `electron-builder`, `three`, `@types/*`.)*

### Bundled Python Local Automation Worker (`naina-agent.exe`)
- **Python Runtime** `3.13.17` — License: `PSF-2.0`
- **pycaw** `20260927` — License: `MIT`
- **pywin32** `312` — License: `PSF-2.0`
- **psutil** `7.2.2` — License: `BSD-3-Clause`
- **comtypes** `1.5.1` — License: `MIT`
- **vosk** `0.3.41` — License: `Apache-2.0` (offline local wake-word engine; zero network telemetry)
- **Pillow** `13.0.0` — License: `MIT-CMU` / `HPND` (local image crop/resize/compress/convert/PDF generation)
- **pypdf** `7.4.2` — License: `BSD-3-Clause` (local bounded text extraction & PDF verification)
- **onnxruntime** `1.32.0` — License: `MIT` (local CPU inference for optional opt-in semantic embedding models)
- **numpy** `2.5.5` — License: `BSD-3-Clause` (local embedding tensor pooling and normalization)
- **requests** `2.34.2` — License: `Apache-2.0` (streaming SHA-256 verified model download & public research HTTP requests)

### Bundled Offline Wake-Word Acoustic/Language Models (Phase 7)
- **vosk-model-small-en-in-0.4** (Alpha Cephei — English India) — License: `Apache-2.0`
  - Source archive SHA-256: `20663dcac4d5cb783a579c54d98339344a688e4ec6e1b4a4b059fd1235454cc7` (37,573,330 bytes)
  - Purpose: Local offline `"Hey Naina"` detection and Phase 15 explicit push-to-talk (no cloud calls, no disk audio storage).
- **vosk-model-small-hi-0.22** (Alpha Cephei — Hindi) — License: `Apache-2.0`
  - Source archive SHA-256: `7c50a10866889f0ac21d912c20537a055a597ed09fc1d3e5bcd798f9f0017e48` (44,458,845 bytes)
  - Purpose: Local offline `"सुनो नैना"` detection and Phase 15 explicit push-to-talk (no cloud calls, no disk audio storage).

### Standalone Offline CPU inference (Phase 15)
- llama.cpp b13368 — MIT; Windows x64 CPU runtime, including LLVM OpenMP license from the upstream release archive.
- Qwen3-1.7B-Q8_0 GGUF — Apache-2.0, official `Qwen/Qwen3-1.7B-GGUF` weights.
- SHA-256 and upstream links: [Phase 15 Local AI Report](PHASE_15_LOCAL_AI_REPORT.md). License files are included beside the model and runtime.
- Windows SAPI/OneCore voices come from the user's installed Windows voice packs. No voice pack is redistributed.

### Cleared Original In-Repo Assets Included in Release Candidate
- `public/naina-mark.svg` and derived `icon.png` / `icon.ico` — Original vector mark authored within this repository.
- `public/capture.js` — Original AudioWorklet capture script authored within this repository.
- `public/assets/naina-v2/` — Naina character artwork and backgrounds supplied for the online application.
- `VoiceOrb` (`src/components/VoiceOrb.tsx`) — Original CSS/DOM reactive orb visualization.

### Phase 15.1 / 15.2 Additions (Online-First Architecture, Gateway & Keyless Public APIs)
- **Online Builds (`Naina Personal Online` & `Naina AI Online`, v0.1.27):** Strip all bundled GGUF model weights, `llama.cpp`, `whisper.cpp`, and Vosk acoustic model bundles so recipients get a clean cloud-connected Windows installer with zero multi-gigabyte model downloads.
- **Naina Cloud Gateway (`cloud-backend/`):** Optional owner-hosted relay using `ws` (`MIT`) and Node built-in `node:sqlite`; stores zero shared API keys inside client executables.
- **whisper.cpp** (`ggml-org/whisper.cpp`, MIT License) — Evaluated only in legacy offline builds; excluded from Phase 15.2 online builds.
- **OpenRouter** (`openrouter.ai`), **Meta Muse API** (`dev.meta.ai`), & **OmniRoute / Muse Creative (`useapi/muse-api`)** — Optional user- or gateway-authenticated cloud integrations via official HTTPS / OAuth PKCE / WebSocket endpoints; zero embedded secrets or credentials.
- **Keyless Public Reference APIs (Attribution Only):** Free Dictionary API (`dictionaryapi.dev` / Wiktionary CC BY-SA), MyMemory Translation (`mymemory.translated.net`), Nager.Date Public Holidays (`date.nager.at`), Wikimedia Current Events (`en.wikipedia.org` CC BY-SA 4.0), Open-Meteo, Frankfurter, Open Library, Crossref, Stack Exchange (CC BY-SA 4.0), Open Trivia DB (CC BY-SA 4.0).

---

## Assets Excluded from Shareable Release Candidate (Missing Redistribution Evidence)

1. **`Woman_01_Textured.blend` / `Woman_01_JPGs.zip` / `public/avatars/naina/Naina_4C.glb`:**
   - Supplied in owner's local Downloads/workspace without a license or redistribution manifest (`0` license files in archive).
   - **Action:** Kept only in owner's local development workspace; **excluded** from `build-staging/`, `dist/` release stage, `app.asar`, NSIS installer, and portable EXE/ZIP. `3D Preview` option is automatically hidden in packaged release UI when `Naina_4C.glb` is absent.
2. **`public/naina.png`, `public/naina-hands.png`, `public/naina-room.png`:**
   - AI-generated companion portrait illustrations lacking explicit commercial/third-party redistribution documentation (`naina.png` contains a bottom-right generation watermark).
   - **Action:** Excluded from staged release deliverables; the online release uses the bundled Naina portrait and retains VoiceOrb for loading failures.
