---
name: obsidian-second-brain
description: Organize Obsidian Second Brain knowledge, discover related notes, track project progress, surface contradictions, and check knowledge dashboard cleanly offline.
allowed-tools: none
metadata:
  mode: local
  category: memory
  version: "1.0.0"
  attribution: "Naina-native Obsidian Second Brain integration inspired by open Agent Skills workflows."
  example: "/skill obsidian-second-brain dashboard"
---

# Obsidian Second Brain (Naina-Native Integration)

Uses trusted in-app `MemoryService`, `MemoryStore`, and `ObsidianVaultAdapter` APIs to organize local notes without executing arbitrary external scripts.

## Capabilities
- Knowledge dashboard across folders (`Studies/`, `Projects/`, `Knowledge/`, `Daily/`, `Weekly/`, `Preferences/`).
- Related-note discovery using local semantic retrieval and link/tag relationships.
- Project progress tracking from verified `project_records`.
- Duplicate, contradiction, and missing-note cleanup previews (strictly non-destructive).
- Cross-session continuity snapshot.

## Rules
- Never bypass `privateSession`, `rememberEnabled`, or `storageAvailable` guards.
- Never silently overwrite or delete user Obsidian notes outside `naina:managed` boundaries.
- Never upload personal memories externally.
