import { useEffect, useMemo, useRef, useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type { MemoryCategory, MemoryItemSummary, MemoryPublicState } from '../types';

const CATEGORIES: Array<{ value: 'all' | MemoryCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'profile', label: 'Profile' },
  { value: 'preferences', label: 'Preferences' },
  { value: 'study', label: 'Study' },
  { value: 'projects', label: 'Projects' },
  { value: 'routines', label: 'Routines' },
];

interface MemoryPrivacyPanelProps {
  isLive: boolean;
  memoryState: MemoryPublicState | null;
  highlightReview?: boolean;
  onSyncMemoryState: (state: MemoryPublicState) => void;
  onTogglePrivateSession: (enabled: boolean) => void;
  onStartCleanSession: () => void;
}

export function MemoryPrivacyPanel({
  isLive,
  memoryState: propState,
  highlightReview = false,
  onSyncMemoryState,
  onTogglePrivateSession,
  onStartCleanSession,
}: MemoryPrivacyPanelProps) {
  const isDesktopMemory = desktopBridge.hasDesktopMemory();
  const [localState, setLocalState] = useState<MemoryPublicState | null>(propState);
  const [items, setItems] = useState<MemoryItemSummary[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preferences');
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [editingRevision, setEditingRevision] = useState<number | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const clearCancelRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveState = localState ?? propState;

  const refreshAll = async () => {
    if (!isDesktopMemory) return;
    const [stateRes, listRes] = await Promise.all([
      desktopBridge.memory.getState(),
      desktopBridge.memory.listItems(),
    ]);
    if (stateRes.ok && stateRes.state) {
      setLocalState(stateRes.state);
      onSyncMemoryState(stateRes.state);
    }
    if (listRes.ok) {
      setItems(listRes.items);
    }
  };

  useEffect(() => {
    setLocalState(propState);
  }, [propState]);

  useEffect(() => {
    void refreshAll();
    const unsub = desktopBridge.memory.onChanged(() => {
      void refreshAll();
    });
    return unsub;
  }, [isDesktopMemory]);

  useEffect(() => {
    if (highlightReview) {
      searchInputRef.current?.focus();
    }
  }, [highlightReview]);

  useEffect(() => {
    if (confirmClearOpen) {
      requestAnimationFrame(() => clearCancelRef.current?.focus());
    }
  }, [confirmClearOpen]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return `${item.category} ${item.normalizedKey} ${item.displayValue}`
        .toLowerCase()
        .includes(q);
    });
  }, [items, searchQuery, categoryFilter]);

  const handleToggleConsent = async (
    field: 'rememberEnabled' | 'shareWithGemini' | 'proactiveEnabled',
    nextVal: boolean
  ) => {
    setFeedback(null);
    const res = await desktopBridge.memory.updateSettings({ [field]: nextVal });
    if (res.ok && res.state) {
      setLocalState(res.state);
      onSyncMemoryState(res.state);
    } else {
      setFeedback(res.error || 'Could not update memory setting.');
    }
  };

  const handlePrivateToggle = async () => {
    const next = !(effectiveState?.privateSession ?? false);
    const res = await desktopBridge.memory.setPrivateSession(next);
    if (res.ok && res.state) {
      setLocalState(res.state);
      onSyncMemoryState(res.state);
    }
    onTogglePrivateSession(next);
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const key = newKey.trim() || 'note';
    const val = newValue.trim();
    if (!val) {
      setFeedback('Enter a short fact or preference to save.');
      return;
    }
    const res = await desktopBridge.memory.saveItem({
      category: newCategory,
      normalizedKey: key,
      displayValue: val,
    });
    if (res.ok) {
      setNewKey('');
      setNewValue('');
      setFeedback(res.action === 'deduplicated' ? 'Already saved.' : 'Memory saved on this device.');
      await refreshAll();
    } else {
      setFeedback(res.error || 'Could not save memory.');
    }
  };

  const handleStartEdit = (item: MemoryItemSummary) => {
    setEditingId(item.id);
    setEditingValue(item.displayValue);
    setEditingRevision(item.revision);
    setFeedback(null);
  };

  const handleSaveEdit = async (item: MemoryItemSummary) => {
    setFeedback(null);
    const res = await desktopBridge.memory.saveItem({
      id: item.id,
      category: item.category,
      normalizedKey: item.normalizedKey,
      displayValue: editingValue,
      expectedRevision: editingRevision,
    });
    if (res.ok) {
      setEditingId(null);
      setEditingValue('');
      setEditingRevision(null);
      setFeedback('Memory updated.');
      await refreshAll();
    } else {
      setFeedback(res.error || 'Could not update memory.');
    }
  };

  const handleDeleteOne = async (item: MemoryItemSummary) => {
    setFeedback(null);
    const res = await desktopBridge.memory.deleteItem(item.id, item.revision);
    if (res.ok) {
      setFeedback('Deleted locally. Start a clean new session if already discussed live.');
      await refreshAll();
    } else {
      setFeedback(res.error || 'Delete failed.');
    }
  };

  const handleConfirmClearAll = async () => {
    setFeedback(null);
    const res = await desktopBridge.memory.clearAll();
    setConfirmClearOpen(false);
    if (res.ok) {
      setFeedback(`Cleared ${res.clearedCount ?? 0} saved memories.`);
      await refreshAll();
    } else {
      setFeedback(res.error || 'Clear all failed.');
    }
  };

  return (
    <section
      aria-label="Memory and privacy settings"
      data-testid="memory-privacy-section"
      className="flex flex-col gap-3 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Memory &amp; Privacy</h3>
          <p className="text-xs text-soft">
            Opt-in personal facts stored locally per Windows desktop profile. All memory toggles start OFF.
          </p>
        </div>
        {isDesktopMemory && (
          <button
            type="button"
            role="switch"
            aria-label="Private session"
            aria-checked={Boolean(effectiveState?.privateSession)}
            data-testid="memory-private-session-toggle"
            className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised"
            onClick={() => void handlePrivateToggle()}
          >
            {effectiveState?.privateSession ? 'Private session: ON' : 'Private session: OFF'}
          </button>
        )}
      </div>

      {!isDesktopMemory ? (
        <div
          data-testid="memory-browser-isolated-notice"
          className="rounded-lg border border-line bg-surface p-2.5 text-xs text-soft"
        >
          <strong>Desktop-only local storage:</strong> Personal SQLite memory is isolated to the
          Naina Electron desktop app. Browser sessions cannot view or modify desktop memories.
        </div>
      ) : (
        <>
          <div className="rounded-lg border border-line bg-surface p-2 text-[11px] text-soft">
            <span data-testid="memory-protection-status">
              {effectiveState?.storageAvailable
                ? effectiveState.protectionDescription
                : effectiveState?.storageError || 'Local memory storage is currently unavailable.'}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">
                  Remember approved facts on this device
                </div>
                <p className="text-[11px] text-soft">
                  Turning this OFF stops new writes, personalization, and proactive suggestions without deleting existing items.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Remember approved facts on this device"
                aria-checked={Boolean(effectiveState?.rememberEnabled)}
                data-testid="memory-remember-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'rememberEnabled',
                    !effectiveState?.rememberEnabled
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">
                  Use relevant saved facts in Gemini replies
                </div>
                <p className="text-[11px] text-soft">
                  When ON, up to 3 relevant facts are sent to Google Gemini as untrusted context. Live voice already uses Gemini during calls.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Use relevant saved facts in Gemini replies"
                aria-checked={Boolean(effectiveState?.shareWithGemini)}
                data-testid="memory-share-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'shareWithGemini',
                    !effectiveState?.shareWithGemini
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Proactive suggestions</div>
                <p className="text-[11px] text-soft">
                  Quiet, dismissible idle reminders (e.g. study revision). Never runs tools, calls, or app launches automatically.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Proactive suggestions"
                aria-checked={Boolean(effectiveState?.proactiveEnabled)}
                data-testid="memory-proactive-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'proactiveEnabled',
                    !effectiveState?.proactiveEnabled
                  )
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-soft">
            <span>
              Local deletion never retracts facts already shared in an active Gemini conversation.
            </span>
            {isLive && (
              <button
                type="button"
                data-testid="memory-clean-session-btn"
                onClick={onStartCleanSession}
                className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised"
              >
                Start clean new session
              </button>
            )}
          </div>

          {feedback && (
            <div
              role="status"
              data-testid="memory-feedback-banner"
              className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink"
            >
              {feedback}
            </div>
          )}

          {/* Local review, search, add, edit, delete one, clear all — always usable locally */}
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs text-ink">
                Saved memories ({items.length})
              </strong>
              <button
                type="button"
                data-testid="memory-clear-all-btn"
                disabled={items.length === 0 || !effectiveState?.storageAvailable}
                onClick={() => setConfirmClearOpen(true)}
                className="rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-ink hover:bg-raised disabled:opacity-45"
              >
                Clear all
              </button>
            </div>

            {confirmClearOpen && (
              <div
                role="alertdialog"
                aria-label="Confirm clear all memories"
                data-testid="memory-clear-all-dialog"
                className="flex flex-col gap-2 rounded-lg border border-red-400/50 bg-inset p-2.5 text-xs"
              >
                <p className="font-semibold text-ink">
                  Delete all {items.length} saved memories from this device?
                </p>
                <p className="text-[11px] text-soft">
                  This removes all local entries permanently. Anything previously sent during an open call may remain in that conversation until you start a clean new session.
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    ref={clearCancelRef}
                    type="button"
                    data-testid="memory-clear-all-cancel"
                    onClick={() => setConfirmClearOpen(false)}
                    className="rounded-lg border border-line bg-surface px-3 py-1 text-xs font-medium text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="memory-clear-all-confirm"
                    onClick={() => void handleConfirmClearAll()}
                    className="rounded-lg bg-red-600 px-3 py-1 text-xs font-medium text-white"
                  >
                    Clear all memories
                  </button>
                </div>
              </div>
            )}

            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <input
                ref={searchInputRef}
                type="search"
                aria-label="Search memories"
                data-testid="memory-search-input"
                placeholder="Search saved memories…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="min-h-8 rounded-lg border border-line bg-inset px-2.5 text-xs text-ink"
              />
              <select
                aria-label="Filter category"
                data-testid="memory-filter-category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'all' | MemoryCategory)}
                className="min-h-8 rounded-lg border border-line bg-inset px-2 text-xs text-ink"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            {filteredItems.length === 0 ? (
              <p className="py-2 text-center text-xs text-soft" data-testid="memory-empty-list">
                No memories saved matching this view.
              </p>
            ) : (
              <ul className="flex max-h-44 flex-col gap-1.5 overflow-y-auto pr-1" data-testid="memory-list">
                {filteredItems.map((item) => (
                  <li
                    key={item.id}
                    data-testid={`memory-row-${item.normalizedKey}`}
                    className="flex flex-col gap-1 rounded-lg border border-line bg-inset px-2.5 py-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        [{item.category}] {item.normalizedKey}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {editingId === item.id ? (
                          <>
                            <button
                              type="button"
                              data-testid={`memory-edit-save-${item.normalizedKey}`}
                              onClick={() => void handleSaveEdit(item)}
                              className="rounded border border-accent bg-action px-2 py-0.5 text-[11px] font-medium text-white"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="rounded border border-line px-2 py-0.5 text-[11px] text-ink"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              data-testid={`memory-edit-btn-${item.normalizedKey}`}
                              onClick={() => handleStartEdit(item)}
                              className="rounded border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-raised"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              data-testid={`memory-delete-btn-${item.normalizedKey}`}
                              onClick={() => void handleDeleteOne(item)}
                              className="rounded border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-raised"
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {editingId === item.id ? (
                      <input
                        type="text"
                        aria-label={`Edit ${item.normalizedKey}`}
                        data-testid={`memory-edit-input-${item.normalizedKey}`}
                        value={editingValue}
                        onChange={(e) => setEditingValue(e.target.value)}
                        className="min-h-8 rounded border border-line bg-surface px-2 text-xs text-ink"
                      />
                    ) : (
                      <p className="text-ink" data-testid={`memory-value-${item.normalizedKey}`}>
                        {item.displayValue}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={(e) => void handleAddItem(e)} className="grid gap-1.5 pt-1 sm:grid-cols-[auto_0.7fr_1.3fr_auto]">
              <select
                aria-label="New memory category"
                data-testid="memory-add-category"
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                className="min-h-8 rounded-lg border border-line bg-inset px-2 text-xs text-ink"
              >
                {CATEGORIES.filter((c) => c.value !== 'all').map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="New memory key"
                data-testid="memory-add-key"
                placeholder="Key (e.g. course)"
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                className="min-h-8 rounded-lg border border-line bg-inset px-2 text-xs text-ink"
              />
              <input
                type="text"
                aria-label="New memory value"
                data-testid="memory-add-value"
                placeholder="Fact or preference…"
                value={newValue}
                onChange={(e) => setNewValue(e.target.value)}
                className="min-h-8 rounded-lg border border-line bg-inset px-2 text-xs text-ink"
              />
              <button
                type="submit"
                data-testid="memory-add-submit"
                disabled={!effectiveState?.storageAvailable}
                className="rounded-lg border border-accent bg-action px-3 py-1 text-xs font-medium text-white disabled:opacity-45"
              >
                Add
              </button>
            </form>
          </div>
        </>
      )}
    </section>
  );
}
