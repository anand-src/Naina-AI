import { useCallback, useEffect, useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type { CaptionEntry } from '../types';

export interface ConversationRow {
  id: string;
  title: string;
  language?: string;
  projectSlug?: string | null;
  pinned?: boolean;
  archived?: boolean;
  messageCount?: number;
  summaryText?: string | null;
  createdAt?: number;
  updatedAt?: number;
}

export interface ConversationGroup {
  label: string;
  items: ConversationRow[];
}

export interface ConversationsPanelProps {
  isDesktop: boolean;
  activeConversationId: string | null;
  onRestoreConversation: (payload: {
    conversationId: string;
    title: string;
    messages: CaptionEntry[];
    hasMore?: boolean;
    totalCount?: number;
  }) => void;
  onStartNewChat: (created: { conversationId: string; title: string }) => void;
  onClose?: () => void;
}

function mapPersistedRowsToCaptions(rows: Array<Record<string, unknown>>): CaptionEntry[] {
  return rows.map((row, idx) => ({
    id: String(row.id || row.messageId || `hist-${idx}`),
    speaker: row.role === 'user' ? 'user' : 'naina',
    text: String(row.content || ''),
    timestamp: Number(row.createdAt || Date.now()),
    final: row.completionState !== 'streaming',
    ...(row.requestId ? { requestId: String(row.requestId) } : {}),
    ...(row.logicalTurnId ? { turnKey: String(row.logicalTurnId) } : {}),
    kind: 'chat',
  }));
}

export function ConversationsPanel({
  isDesktop,
  activeConversationId,
  onRestoreConversation,
  onStartNewChat,
  onClose,
}: ConversationsPanelProps) {
  const [groups, setGroups] = useState<ConversationGroup[]>([]);
  const [query, setQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<ConversationRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!isDesktop) return;
    setLoading(true);
    try {
      const res = await desktopBridge.conversations.list({
        query: query.trim() || undefined,
        includeArchived,
      });
      if (res.ok !== false && Array.isArray(res.groups)) {
        setGroups(res.groups as ConversationGroup[]);
      }
    } finally {
      setLoading(false);
    }
  }, [isDesktop, query, includeArchived]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!isDesktop) return;
    return desktopBridge.conversations.onChanged(() => {
      void loadList();
    });
  }, [isDesktop, loadList]);

  const getConvId = (conv: ConversationRow & { conversationId?: string }) =>
    String(conv.id || conv.conversationId || '');

  const handleNewChat = async () => {
    setNotice(null);
    const res = await desktopBridge.conversations.create({});
    if (res.ok && res.conversation) {
      const conv = res.conversation as ConversationRow & { conversationId?: string };
      onStartNewChat({ conversationId: getConvId(conv), title: conv.title || 'New Chat' });
      await loadList();
    } else {
      setNotice(String(res.error || 'Could not start a new chat.'));
    }
  };

  const handleOpenConversation = async (conv: ConversationRow & { conversationId?: string }) => {
    const cid = getConvId(conv);
    setBusyId(cid);
    setNotice(null);
    try {
      const res = await desktopBridge.conversations.getRestore(cid, 100);
      if (res.ok !== false) {
        const rows = Array.isArray(res.messages) ? (res.messages as Array<Record<string, unknown>>) : [];
        onRestoreConversation({
          conversationId: cid,
          title: conv.title || 'Conversation',
          messages: mapPersistedRowsToCaptions(rows),
          hasMore: Boolean(res.hasMore),
          totalCount: Number(res.totalCount ?? rows.length),
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRename = async (conv: ConversationRow) => {
    const trimmed = editTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    await desktopBridge.conversations.rename(getConvId(conv), trimmed);
    setEditingId(null);
    await loadList();
  };

  const handleExportMarkdown = async (conv: ConversationRow) => {
    const res = await desktopBridge.conversations.exportMarkdown(getConvId(conv));
    if (res.ok && typeof res.markdown === 'string') {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.markdown).catch(() => {});
        setNotice(`"${conv.title}" exported as Markdown and copied to clipboard.`);
      } else {
        setNotice(`"${conv.title}" Markdown export ready (${res.markdown.length} chars).`);
      }
    } else {
      setNotice(String(res.error || 'Markdown export failed.'));
    }
  };

  const handleExportToObsidian = async (conv: ConversationRow) => {
    const res = await desktopBridge.conversations.exportToObsidian(getConvId(conv));
    if (res.ok) {
      setNotice(String(res.message || `Saved "${conv.title}" to Obsidian Naina Brain/Conversations.`));
    } else {
      setNotice(String(res.error || 'Obsidian export failed (enable full conversation export opt-in or connect vault).'));
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    const res = await desktopBridge.conversations.delete(getConvId(target));
    if (res.ok) {
      setNotice('Conversation deleted. Independently saved personal memories in Memory & Obsidian stay intact.');
      await loadList();
    } else {
      setNotice(String(res.error || 'Delete failed.'));
    }
  };

  if (!isDesktop) {
    return (
      <div className="p-3 text-xs text-soft" data-testid="conversations-browser-isolated">
        Persistent encrypted conversation history is available inside the Naina Electron desktop app.
      </div>
    );
  }

  return (
    <section
      data-testid="conversations-panel"
      aria-label="Conversation history"
      className="flex h-full min-h-0 flex-col gap-2.5 p-2.5 text-xs text-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Conversations</h3>
          <p className="text-[11px] text-soft">
            Encrypted local history — restoring never replays audio or PC actions.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="conversations-new-chat-btn"
            onClick={() => void handleNewChat()}
            className="rounded-lg border border-accent bg-action/30 px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-action/50"
          >
            + New Chat
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line bg-inset px-2 py-1 text-[11px] text-soft hover:text-ink"
            >
              Back
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="search"
          data-testid="conversations-search-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search previous chats..."
          className="min-w-0 flex-1 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-xs text-ink placeholder:text-soft"
        />
        <label className="flex items-center gap-1 text-[11px] text-soft select-none">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => setIncludeArchived(e.target.checked)}
          />
          Archived
        </label>
      </div>

      {notice && (
        <div
          role="status"
          data-testid="conversations-notice"
          className="flex items-center justify-between gap-2 rounded-lg border border-accent/40 bg-inset px-2.5 py-1.5 text-[11px] text-ink"
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-soft underline">
            Dismiss
          </button>
        </div>
      )}

      {confirmDelete && (
        <div
          role="alertdialog"
          data-testid="conversations-delete-confirm"
          className="space-y-2 rounded-lg border border-rose-500/50 bg-inset p-2.5 text-[11px]"
        >
          <p className="font-semibold text-ink">
            Delete &ldquo;{confirmDelete.title}&rdquo;?
          </p>
          <p className="text-soft">
            Messages in this chat will be permanently removed. Personal memories you saved
            separately will remain in your Memory &amp; Obsidian vault unless you forget them
            individually.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="conversations-delete-yes"
              onClick={() => void handleConfirmDelete()}
              className="rounded border border-rose-500 bg-rose-600/80 px-2.5 py-1 font-semibold text-white"
            >
              Delete chat
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete(null)}
              className="rounded border border-line bg-surface px-2.5 py-1 text-soft"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1" data-testid="conversations-groups">
        {loading && groups.length === 0 && (
          <p className="py-4 text-center text-soft">Loading conversations...</p>
        )}
        {!loading && groups.length === 0 && (
          <p className="py-4 text-center text-soft" data-testid="conversations-empty">
            No conversations yet. Start talking or click + New Chat.
          </p>
        )}
        {groups.map((grp) => (
          <div key={grp.label} className="space-y-1.5">
            <h4 className="px-1 text-[10px] font-semibold uppercase tracking-wider text-soft">
              {grp.label}
            </h4>
            <ul className="space-y-1">
              {grp.items.map((conv) => {
                const cid = getConvId(conv);
                const isActive = cid === activeConversationId;
                return (
                  <li
                    key={cid}
                    data-testid={`conversation-row-${cid}`}
                    className={`rounded-lg border p-2 transition ${
                      isActive
                        ? 'border-accent bg-action/20'
                        : 'border-line bg-inset hover:bg-surface'
                    }`}
                  >
                    {editingId === cid ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveRename(conv)}
                          className="rounded border border-accent bg-surface px-2 py-1 text-[11px]"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded border border-line bg-surface px-2 py-1 text-[11px] text-soft"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        <button
                          type="button"
                          disabled={busyId === cid}
                          data-testid={`conversation-open-${cid}`}
                          onClick={() => void handleOpenConversation(conv)}
                          className="w-full min-w-0 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            {conv.pinned && <span title="Pinned">📌</span>}
                            <span className="truncate font-semibold text-ink">{conv.title}</span>
                          </div>
                          <div className="mt-0.5 text-[10px] text-soft">
                            {conv.messageCount ?? 0} messages
                            {conv.summaryText ? ` · ${conv.summaryText.slice(0, 64)}` : ''}
                          </div>
                        </button>
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            title={conv.pinned ? 'Unpin' : 'Pin'}
                            onClick={() =>
                              void desktopBridge.conversations
                                .pin(cid, !conv.pinned)
                                .then(() => loadList())
                            }
                            className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-soft hover:text-ink"
                          >
                            {conv.pinned ? 'Unpin' : 'Pin'}
                          </button>
                          <button
                            type="button"
                            title="Rename"
                            onClick={() => {
                              setEditingId(cid);
                              setEditTitle(conv.title);
                            }}
                            className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-soft hover:text-ink"
                          >
                            Rename
                          </button>
                          <button
                            type="button"
                            title="Export Markdown"
                            onClick={() => void handleExportMarkdown(conv)}
                            className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-soft hover:text-ink"
                          >
                            MD
                          </button>
                          <button
                            type="button"
                            title="Save to Obsidian"
                            onClick={() => void handleExportToObsidian(conv)}
                            className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-soft hover:text-ink"
                          >
                            Obsidian
                          </button>
                          <button
                            type="button"
                            title={conv.archived ? 'Unarchive' : 'Archive'}
                            onClick={() =>
                              void desktopBridge.conversations
                                .archive(cid, !conv.archived)
                                .then(() => loadList())
                            }
                            className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-soft hover:text-ink"
                          >
                            {conv.archived ? 'Unarchive' : 'Archive'}
                          </button>
                          <button
                            type="button"
                            title="Delete conversation"
                            onClick={() => setConfirmDelete(conv)}
                            className="rounded border border-rose-500/40 bg-surface px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-950/40"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
