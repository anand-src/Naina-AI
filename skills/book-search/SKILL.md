---
name: book-search
description: Search up to 3 books via Open Library public metadata API with titles, authors, first year, and work links.
allowed-tools: none
metadata:
  mode: online
  provider: open-library
  category: study
  version: "1.0.0"
  example: "C programming ki 3 books dhoondo"
---

# Book Search (Open Library)

Returns up to three relevant book metadata records from Open Library (`openlibrary.org/search.json`).

## Rules
- Return titles, authors, first publish year if known, and safe work URLs.
- Never promise free PDF downloads.
- Send only the short sanitized topic query.
