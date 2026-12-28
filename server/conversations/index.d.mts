export interface ConversationSummaryItem {
  conversationId: string;
  sessionId: string | null;
  title: string;
  language: string;
  projectSlug: string | null;
  pinned: boolean;
  archived: boolean;
  isPrivate: boolean;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface ConversationMessageItem {
  messageId: string;
  conversationId: string;
  sessionId: string | null;
  logicalTurnId: string;
  requestId: string | null;
  sourceEventId: string | null;
  role: 'user' | 'assistant' | 'system';
  content: string;
  modality: string;
  language: string;
  projectSlug: string | null;
  completionState: string;
  memoryRefs: string[];
  toolOutcomeSummary: string | null;
  seq: number;
  createdAt: number;
  updatedAt: number;
}

export interface ConversationServiceLike {
  getActiveConversationId(): string | null;
  setActiveConversationId(conversationId?: string | null): string | null;
  startNewConversation(opts?: { title?: string; language?: string; projectSlug?: string | null }): { ok: boolean; conversation?: ConversationSummaryItem | null };
  recordTurnMessage(params: Record<string, unknown>): Record<string, unknown>;
  listGrouped(opts?: { query?: string; includeArchived?: boolean; pinnedOnly?: boolean }): {
    ok: boolean;
    conversations: ConversationSummaryItem[];
    groups: Array<{ label: string; items: ConversationSummaryItem[] }>;
  };
  reopenConversation(conversationId: string, opts?: { recentLimit?: number }): Record<string, unknown>;
  buildModelContext(
    conversationId?: string | null,
    recentLimit?: number
  ): {
    conversationId: string | null;
    title: string | null;
    projectSlug: string | null;
    summaryText: string;
    recentTurns: Array<{ role: string; content: string; createdAt?: number; completionState?: string }>;
    unfinishedDiscussion: string;
    crossChatSummary: string;
  };
  resumeLastActive(opts?: { recentLimit?: number }): Record<string, unknown>;
  getMessagesPage(conversationId: string, opts?: { limit?: number; beforeSeq?: number | null }): {
    messages: ConversationMessageItem[];
    hasMore: boolean;
    totalCount: number;
  };
  rename(conversationId: string, title: string): Record<string, unknown>;
  pin(conversationId: string, pinned: boolean): Record<string, unknown>;
  archive(conversationId: string, archived: boolean): Record<string, unknown>;
  delete(conversationId: string): Record<string, unknown>;
  exportMarkdown(conversationId: string): { title: string; markdown: string } | null;
  exportToObsidian(
    conversationId: string,
    opts?: { explicitUserAction?: boolean; maxBytesPerPart?: number; maxMessagesPerPart?: number }
  ): Promise<Record<string, unknown>>;
}

export class ConversationService implements ConversationServiceLike {
  constructor(opts: {
    memoryService: unknown;
    nowFn?: () => number;
    onChanged?: ((reason: string) => void) | null;
  });
  getActiveConversationId(): string | null;
  setActiveConversationId(conversationId?: string | null): string | null;
  startNewConversation(opts?: { title?: string; language?: string; projectSlug?: string | null }): { ok: boolean; conversation?: ConversationSummaryItem | null };
  recordTurnMessage(params: Record<string, unknown>): Record<string, unknown>;
  listGrouped(opts?: { query?: string; includeArchived?: boolean; pinnedOnly?: boolean }): {
    ok: boolean;
    conversations: ConversationSummaryItem[];
    groups: Array<{ label: string; items: ConversationSummaryItem[] }>;
  };
  reopenConversation(conversationId: string, opts?: { recentLimit?: number }): Record<string, unknown>;
  buildModelContext(
    conversationId?: string | null,
    recentLimit?: number
  ): {
    conversationId: string | null;
    title: string | null;
    projectSlug: string | null;
    summaryText: string;
    recentTurns: Array<{ role: string; content: string; createdAt?: number; completionState?: string }>;
    unfinishedDiscussion: string;
    crossChatSummary: string;
  };
  resumeLastActive(opts?: { recentLimit?: number }): Record<string, unknown>;
  getMessagesPage(conversationId: string, opts?: { limit?: number; beforeSeq?: number | null }): {
    messages: ConversationMessageItem[];
    hasMore: boolean;
    totalCount: number;
  };
  rename(conversationId: string, title: string): Record<string, unknown>;
  pin(conversationId: string, pinned: boolean): Record<string, unknown>;
  archive(conversationId: string, archived: boolean): Record<string, unknown>;
  delete(conversationId: string): Record<string, unknown>;
  exportMarkdown(conversationId: string): { title: string; markdown: string } | null;
  exportToObsidian(
    conversationId: string,
    opts?: { explicitUserAction?: boolean; maxBytesPerPart?: number; maxMessagesPerPart?: number }
  ): Promise<Record<string, unknown>>;
}
