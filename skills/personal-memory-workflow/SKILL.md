---
name: personal-memory-workflow
description: Execute personal memory workflows: recognize explicit facts, extract multi-fact sentences, recall preferences before answering, update outdated notes, and verify durability.
allowed-tools: none
metadata:
  mode: local
  category: memory
  version: "1.0.0"
  attribution: "Naina-native Personal Memory Workflow adhering to agentskills.io specification."
  example: "/skill personal-memory-workflow continuity"
---

# Personal Memory Workflow (Naina-Native Integration)

Handles structured multi-fact extraction, relationship linking, recall, update previews, and continuity audits locally through `MemoryService` and `MemoryIntentClassifier`.

## Capabilities
- Multi-fact extraction (name, origin, university, course, session, skill levels, projects) with cross-note relationship links.
- Recall-before-answer grounding in local memory.
- Outdated fact conflict detection & safe update proposals.
- Confirmation-gated forgetting (no silent deletions).
- Long-term continuity check across restarts.

## Rules
- Reject passwords, OTPs, API keys, and financial credentials automatically.
- Respect Smart Auto Memory mode vs Manual/Suggest modes.
- Never claim persistence until SQLite readback succeeds.
