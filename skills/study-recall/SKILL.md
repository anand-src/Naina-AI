---
name: study-recall
description: Recall approved local study notes, course batch, preferences, and project progress from Naina's local memory without any network access.
allowed-tools: none
metadata:
  mode: local
  category: study
  version: "1.0.0"
  example: "Mera BCA kis saal complete hoga?"
---

# Study Recall (Local Only)

Use approved local Naina memory (`MemoryService`) to answer questions about courses, study plans, project status, and saved preferences.

## Rules
- Never access the network.
- Respect user memory consent, invalidation epoch, and Private session mode.
- Always display the supporting note source and date when available.
- Never fabricate facts when no approved local record matches.
