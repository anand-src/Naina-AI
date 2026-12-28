# Personal Memory Workflow Integration Notes

Backed by `extractAllDurableMemoryCandidates`, `MemoryService.executeExplicitRememberDirect`, `MemoryService.answerConversationQueryAsync`, and `MemoryService.getHealthSnapshot()`.

## Verification Policy
- SQLite readback check is mandatory before reporting success.
- Obsidian disk mirror readback is tracked per item (`synced_disk` vs `pending_sync`).
