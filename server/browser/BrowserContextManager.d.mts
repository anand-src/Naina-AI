import type { MemoryServiceLike } from '../memory/index.mjs';

export class BrowserContextManager {
  constructor(options?: { nowFn?: () => number; ttlMs?: number });
  isFresh(): boolean;
  invalidate(reason?: string): void;
  invalidateOnTabClose(closedTitle?: string): void;
  recordToolResult(toolName: string, args?: Record<string, unknown>, result?: Record<string, unknown>): void;
  resolveFollowUp(rawText: string): { kind: string; tool?: string; args?: Record<string, unknown>; relatedProject?: string | null; rawText?: string } | null;
  saveResearchToObsidian(options: {
    memoryService: MemoryServiceLike;
    title?: string;
    summary?: string;
    findings?: string[];
    sourceUrls?: string[];
    sourceTitles?: string[];
    relatedProject?: string | null;
    topicFolder?: string;
    tags?: string[];
    userNotes?: string;
    interpretation?: string;
  }): Promise<Record<string, unknown>>;
  getPublicSnapshot(): Record<string, unknown>;
}
