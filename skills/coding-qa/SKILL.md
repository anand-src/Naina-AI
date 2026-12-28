---
name: coding-qa
description: Search public Stack Overflow coding questions via Stack Exchange API showing score, answered status, author, and link.
allowed-tools: none
metadata:
  mode: online
  provider: stackexchange
  category: coding
  version: "1.0.0"
  example: "javascript async await error stackoverflow"
---

# Coding Q&A (Stack Overflow)

Searches public Stack Overflow questions via `api.stackexchange.com/2.3/search/advanced`.

## Rules
- Respect Stack Exchange `backoff` field and throttle rules.
- Show attribution (CC BY-SA 4.0) and safe manual links.
- Never execute returned code snippets.
