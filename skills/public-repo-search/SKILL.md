---
name: public-repo-search
description: Search public GitHub repositories with owner/name, primary language, stars, last update, and source link.
allowed-tools: none
metadata:
  mode: online
  provider: github
  category: coding
  version: "1.0.0"
  example: "react state management repos dhoondo"
---

# Public Repo Search (GitHub REST)

Searches public repositories only via GitHub REST Search API (`api.github.com/search/repositories`).

## Rules
- Public read-only metadata only — no cloning, execution, writes, or private repository access.
- Respect GitHub unauthenticated search rate limit (10 requests/min).
- Never pass tokens or local files.
