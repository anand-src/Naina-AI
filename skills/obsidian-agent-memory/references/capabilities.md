# Obsidian Agent Memory Integration Notes

Implemented natively inside Naina via `MemoryService`, `MemoryStore.listProjectRecords()`, `MemoryStore.listRevisions()`, and `MemoryRetriever.rankAsync()`.

## Supported Actions
- `session_context` (default)
- `project_history`
- `decisions`
- `errors_solutions`
- `pending_tasks`
- `session_summaries`
- `project_graph`
