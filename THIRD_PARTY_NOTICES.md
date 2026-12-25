# Third-Party Notices & Asset Provenance

**Application:** Naina AI (`naina-voice` v0.1.1)  
**Signing Status of Release Artifacts:** **UNSIGNED** (no code signing certificate configured; intended for local/owner verification only unless formally signed and cleared).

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

### Cleared Original In-Repo Assets Included in Release Candidate
- `public/naina-mark.svg` and derived `icon.png` / `icon.ico` — Original vector mark authored within this repository.
- `public/capture.js` — Original AudioWorklet capture script authored within this repository.
- `VoiceOrb` (`src/components/VoiceOrb.tsx`) — Original CSS/DOM reactive orb visualization.

---

## Assets Excluded from Shareable Release Candidate (Missing Redistribution Evidence)

1. **`Woman_01_Textured.blend` / `Woman_01_JPGs.zip` / `public/avatars/naina/Naina_4C.glb`:**
   - Supplied in owner's local Downloads/workspace without a license or redistribution manifest (`0` license files in archive).
   - **Action:** Kept only in owner's local development workspace; **excluded** from `build-staging/`, `dist/` release stage, `app.asar`, NSIS installer, and portable EXE/ZIP. `3D Preview` option is automatically hidden in packaged release UI when `Naina_4C.glb` is absent.
2. **`public/naina.png`, `public/naina-hands.png`, `public/naina-room.png`:**
   - AI-generated companion portrait illustrations lacking explicit commercial/third-party redistribution documentation (`naina.png` contains a bottom-right generation watermark).
   - **Action:** Excluded from staged release deliverables; packaged candidate falls back cleanly to cleared **`VoiceOrb`** + **`naina-mark.svg`** without missing-asset errors.
