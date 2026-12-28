import { useEffect, useMemo, useRef, useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type {
  MemoryCategory,
  MemoryItemSummary,
  MemoryPublicState,
  VaultConflictItem,
} from '../types';

const CATEGORIES: Array<{ value: 'all' | MemoryCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'profile', label: 'Personal' },
  { value: 'preferences', label: 'Preferences' },
  { value: 'study', label: 'Studies' },
  { value: 'projects', label: 'Projects' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'goals', label: 'Goals' },
  { value: 'knowledge', label: 'Knowledge' },
  { value: 'dates', label: 'Important Dates' },
  { value: 'decisions', label: 'Decisions' },
  { value: 'routines', label: 'Routines' },
  { value: 'archive', label: 'Archive' },
];

const DASHBOARD_VIEWS: Array<{ id: 'overview' | 'recent' | 'profile' | 'projects' | 'study' | 'daily'; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'recent', label: 'Recent' },
  { id: 'profile', label: 'Profile' },
  { id: 'projects', label: 'Projects' },
  { id: 'study', label: 'Studies' },
  { id: 'daily', label: 'Daily & Weekly' },
];

function syncBadgeLabel(state?: string): { text: string; tone: string } {
  switch (state) {
    case 'synced_disk':
      return { text: 'Synced (disk)', tone: 'border-emerald-400/40 text-emerald-200' };
    case 'pending_sync':
      return { text: 'Pending sync', tone: 'border-amber-400/40 text-amber-200' };
    case 'missing_external':
      return { text: 'Missing in vault', tone: 'border-red-400/40 text-red-200' };
    case 'conflict':
      return { text: 'Conflict', tone: 'border-red-400/50 text-red-200' };
    case 'cloud_placeholder_skipped':
      return { text: 'Cloud only', tone: 'border-amber-400/40 text-amber-200' };
    default:
      return { text: 'Local only', tone: 'border-line text-soft' };
  }
}

function formatShortTime(ms?: number | null): string {
  if (!ms) return 'Never';
  try {
    return new Date(ms).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Unknown';
  }
}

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
  const [conflicts, setConflicts] = useState<VaultConflictItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [dashboardView, setDashboardView] = useState<'overview' | 'recent' | 'profile' | 'projects' | 'study' | 'daily'>('overview');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [feedbackUndoToken, setFeedbackUndoToken] = useState<string | null>(null);
  const [ttsInfo, setTtsInfo] = useState<{
    available: boolean;
    voiceName: string | null;
    hindiSupported: boolean;
    heeraAvailable?: boolean;
    raviAvailable?: boolean;
    voices?: Array<{ name: string; culture: string; hindi: boolean; indianEnglish?: boolean; engine?: string }>;
    setupGuidance?: string | null;
    setupSteps?: string[];
  } | null>(null);
  const [ttsPreviewing, setTtsPreviewing] = useState(false);
  const [embeddingStatus, setEmbeddingStatus] = useState<{
    runtimeAvailable?: boolean;
    onnxruntimeVersion?: string | null;
    activeModelId?: string | null;
    verified?: boolean;
    download?: { active?: boolean; model_id?: string | null; status?: string; bytes_downloaded?: number; total_bytes?: number; percent?: number; error?: string | null };
    models?: Array<{ id: string; installed?: boolean; integrityVerified?: boolean; loaded?: boolean; active?: boolean; verifyError?: string | null }>;
  } | null>(null);
  const [embeddingBusyId, setEmbeddingBusyId] = useState<string | null>(null);
  const [benchmarkResult, setBenchmarkResult] = useState<Record<string, unknown> | null>(null);
  const [benchmarkBusy, setBenchmarkBusy] = useState(false);
  const [memoryHealth, setMemoryHealth] = useState<Record<string, unknown> | null>(null);
  const [repairPreview, setRepairPreview] = useState<Record<string, unknown> | null>(null);

  // Obsidian connect disclosure modal-inline state
  const [pendingVaultLabel, setPendingVaultLabel] = useState<string | null>(null);
  const [pendingVaultDisclosure, setPendingVaultDisclosure] = useState<string | null>(null);
  const [disclosureChecked, setDisclosureChecked] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultInlineError, setVaultInlineError] = useState<string | null>(null);
  const [desktopCandidates, setDesktopCandidates] = useState<Array<{ candidateId: string; vaultLabel: string; relHint?: string; isNested?: boolean; disclosure: string }>>([]);
  const [parentSuggestedChildren, setParentSuggestedChildren] = useState<Array<{ candidateId: string; label: string }>>([]);
  const vaultCardRef = useRef<HTMLDivElement | null>(null);

  // Export single item preview state
  const [exportPreview, setExportPreview] = useState<{
    memoryId: string;
    folder: string;
    normalizedKey: string;
    disclosure: string;
  } | null>(null);

  // Typed memory-only command bar
  const [typedInput, setTypedInput] = useState('');

  // Inline forget preview / confirm (single item) + clear-all confirm
  const [forgetTarget, setForgetTarget] = useState<MemoryItemSummary | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [confirmCacheCleanOpen, setConfirmCacheCleanOpen] = useState(false);

  // Manual add & edit
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preferences');
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [editingRevision, setEditingRevision] = useState<number | null>(null);
  const [importCandidates, setImportCandidates] = useState<Array<{ relPath: string; title: string; category: string; preview: string }>>([]);
  const [selectedImportPaths, setSelectedImportPaths] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);

  const clearCancelRef = useRef<HTMLButtonElement | null>(null);
  const forgetCancelRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveState = localState ?? propState;
  const isPrivate = Boolean(effectiveState?.privateSession);
  const isObsidian = Boolean(effectiveState?.vaultConnected && effectiveState?.storageMode === 'obsidian');

  const refreshAll = async () => {
    if (!isDesktopMemory) return;
    const [stateRes, listRes, healthRes] = await Promise.all([
      desktopBridge.memory.getState(),
      desktopBridge.memory.listItems(),
      desktopBridge.memory.getHealth?.().catch(() => null) ?? Promise.resolve(null),
    ]);
    if (stateRes.ok && stateRes.state) {
      setLocalState(stateRes.state);
      onSyncMemoryState(stateRes.state);
    }
    if (listRes.ok) {
      setItems(listRes.items);
      setConflicts(listRes.conflicts ?? []);
    }
    if (healthRes && (healthRes as Record<string, unknown>).ok) {
      setMemoryHealth(healthRes as Record<string, unknown>);
    }
    if (desktopBridge.memory.getVaultCandidates && !(stateRes.state?.vaultConnected)) {
      const cands = await desktopBridge.memory.getVaultCandidates().catch(() => ({ ok: false, candidates: [] }));
      setDesktopCandidates(Array.isArray(cands.candidates) ? cands.candidates : []);
    } else if (stateRes.state?.vaultConnected) {
      setDesktopCandidates([]);
      setParentSuggestedChildren([]);
    }
  };

  useEffect(() => {
    setLocalState(propState);
  }, [propState]);

  const refreshTtsStatus = async (forceRefresh = false) => {
    if (!desktopBridge.hasDesktopMemory()) return;
    try {
      const st = await desktopBridge.localTts.getStatus(forceRefresh);
      setTtsInfo({
        available: Boolean(st.available),
        voiceName: st.voiceName || null,
        hindiSupported: Boolean(st.hindiSupported),
        heeraAvailable: Boolean(st.heeraAvailable),
        raviAvailable: Boolean(st.raviAvailable),
        voices: Array.isArray(st.voices) ? st.voices : [],
        setupGuidance: st.setupGuidance ?? null,
        setupSteps: Array.isArray(st.setupSteps) ? st.setupSteps : [],
      });
    } catch {
      // ignore
    }
  };

  const refreshEmbeddingStatus = async () => {
    if (!desktopBridge.hasDesktopMemory()) return;
    try {
      const st = await desktopBridge.memory.getEmbeddingStatus();
      setEmbeddingStatus(st as typeof embeddingStatus);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshAll();
    void refreshTtsStatus(false);
    void refreshEmbeddingStatus();
    const unsub = desktopBridge.memory.onChanged(() => {
      void refreshAll();
    });
    return unsub;
  }, [isDesktopMemory]);

  useEffect(() => {
    if (!embeddingStatus?.download?.active) return;
    const timer = setInterval(() => {
      void refreshEmbeddingStatus();
    }, 600);
    return () => clearInterval(timer);
  }, [embeddingStatus?.download?.active]);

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

  useEffect(() => {
    if (forgetTarget) {
      requestAnimationFrame(() => forgetCancelRef.current?.focus());
    }
  }, [forgetTarget]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      if (categoryFilter === 'all' && item.archived) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (dashboardView === 'profile' && item.category !== 'profile' && item.category !== 'preferences') {
        return false;
      }
      if (dashboardView === 'projects' && item.category !== 'projects' && item.category !== 'decisions') {
        return false;
      }
      if (dashboardView === 'study' && item.category !== 'study' && item.category !== 'dates') {
        return false;
      }
      if (dashboardView === 'daily' && item.category !== 'daily' && item.category !== 'weekly') {
        return false;
      }
      if (!q) return true;
      return `${item.category} ${item.normalizedKey} ${item.displayValue} ${item.relPath || ''} ${(item.tags || []).join(' ')}`
        .toLowerCase()
        .includes(q);
    });
    return dashboardView === 'recent' ? list.slice(0, 8) : list;
  }, [items, searchQuery, categoryFilter, dashboardView]);

  const handleToggleConsent = async (
    field:
      | 'rememberEnabled'
      | 'shareWithGemini'
      | 'proactiveEnabled'
      | 'localTtsEnabled'
      | 'suggestMemoriesEnabled'
      | 'dailySummariesEnabled'
      | 'weeklySummariesEnabled'
      | 'embeddingOptIn'
      | 'vaultSyncPaused'
      | 'saveConversationHistory'
      | 'exportDailySummariesObsidian'
      | 'exportFullConversationsObsidian',
    nextVal: boolean
  ) => {
    setFeedback(null);
    setFeedbackUndoToken(null);
    const res = await desktopBridge.memory.updateSettings({ [field]: nextVal });
    if (res.ok && res.state) {
      setLocalState(res.state);
      onSyncMemoryState(res.state);
    } else {
      setFeedback(res.error || 'Could not update memory setting.');
    }
  };

  const handleUpdateLocalTtsPref = async (patch: {
    localTtsVoice?: string | null;
    localTtsRate?: number;
    localTtsVolume?: number;
  }) => {
    setFeedback(null);
    const res = await desktopBridge.memory.updateSettings(patch);
    if (res.ok && res.state) {
      setLocalState(res.state);
      onSyncMemoryState(res.state);
    }
  };

  const handlePreviewLocalTts = async () => {
    if (ttsPreviewing) {
      await desktopBridge.localTts.stop('preview_stop');
      setTtsPreviewing(false);
      return;
    }
    setTtsPreviewing(true);
    try {
      const res = await desktopBridge.localTts.speak('', {
        preview: true,
        voiceName: effectiveState?.localTtsVoice ?? null,
        rate: effectiveState?.localTtsRate ?? 1.0,
        volume: effectiveState?.localTtsVolume ?? 85,
      });
      if (!res.ok && !res.cancelled) {
        setFeedback(res.reason || 'Local voice preview unavailable.');
      }
    } finally {
      setTtsPreviewing(false);
    }
  };

  const handleSetMemoryMode = async (mode: 'manual' | 'suggest' | 'auto') => {
    setFeedback(null);
    setFeedbackUndoToken(null);
    const res = await desktopBridge.memory.updateSettings({ memoryMode: mode });
    if (res.ok && res.state) {
      setLocalState(res.state);
      onSyncMemoryState(res.state);
    } else {
      setFeedback(res.error || 'Could not switch memory mode.');
    }
  };

  const handlePrivateToggle = async (next: boolean) => {
    const res = await desktopBridge.memory.setPrivateSession(next);
    if (res.ok && res.state) {
      setLocalState(res.state);
      onSyncMemoryState(res.state);
    }
    onTogglePrivateSession(next);
  };

  const handleChooseVault = async () => {
    if (vaultBusy) return;
    setVaultBusy(true);
    setFeedback(null);
    setFeedbackUndoToken(null);
    setVaultInlineError(null);
    setParentSuggestedChildren([]);
    setDisclosureChecked(false);
    try {
      const res = await desktopBridge.memory.chooseVault();
      if (res.cancelled) return;
      if (!res.ok) {
        setPendingVaultLabel(null);
        setPendingVaultDisclosure(null);
        if (Array.isArray(res.suggestedChildren) && res.suggestedChildren.length > 0) {
          setParentSuggestedChildren(res.suggestedChildren);
        }
        setVaultInlineError(res.error || 'Could not validate vault folder.');
        return;
      }
      setPendingVaultLabel(res.vaultLabel || 'Obsidian vault');
      setPendingVaultDisclosure(
        res.disclosure || 'Markdown notes inside Naina Brain/ are readable plaintext and may sync via OneDrive.'
      );
      requestAnimationFrame(() => vaultCardRef.current?.scrollIntoView?.({ block: 'nearest' }));
    } catch (err) {
      setVaultInlineError(err instanceof Error ? err.message : 'Vault picker failed.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSelectCandidate = async (candidateId: string) => {
    if (vaultBusy || !desktopBridge.memory.selectVaultCandidate) return;
    setVaultBusy(true);
    setVaultInlineError(null);
    setDisclosureChecked(false);
    try {
      const res = await desktopBridge.memory.selectVaultCandidate(candidateId);
      if (!res.ok) {
        setVaultInlineError(res.error || 'Selection expired or invalid.');
        return;
      }
      setParentSuggestedChildren([]);
      setPendingVaultLabel(res.vaultLabel || 'Obsidian vault');
      setPendingVaultDisclosure(
        res.disclosure || 'Markdown notes inside Naina Brain/ are readable plaintext and may sync via OneDrive.'
      );
      requestAnimationFrame(() => vaultCardRef.current?.scrollIntoView?.({ block: 'nearest' }));
    } catch (err) {
      setVaultInlineError(err instanceof Error ? err.message : 'Could not select candidate vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleConfirmConnectVault = async () => {
    if (!disclosureChecked || vaultBusy) return;
    setVaultBusy(true);
    setVaultInlineError(null);
    try {
      const res = await desktopBridge.memory.connectVault(true);
      if (res.ok && res.state) {
        setPendingVaultLabel(null);
        setPendingVaultDisclosure(null);
        setDisclosureChecked(false);
        setParentSuggestedChildren([]);
        setDesktopCandidates([]);
        setLocalState(res.state);
        onSyncMemoryState(res.state);
        setFeedback(`Connected to "${res.vaultLabel}" (0 existing encrypted memories exported).`);
        await refreshAll();
      } else {
        setVaultInlineError(res.error || 'Could not connect vault.');
      }
    } catch (err) {
      setVaultInlineError(err instanceof Error ? err.message : 'Could not connect vault.');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleDisconnectVault = async () => {
    if (vaultBusy) return;
    setVaultBusy(true);
    setPendingVaultLabel(null);
    setPendingVaultDisclosure(null);
    setVaultInlineError(null);
    setParentSuggestedChildren([]);
    try {
      const res = await desktopBridge.memory.disconnectVault();
      if (res.ok && res.state) {
        setLocalState(res.state);
        onSyncMemoryState(res.state);
        setFeedback(res.localDataNote || 'Disconnected. Your Obsidian notes were NOT deleted.');
        await refreshAll();
      } else {
        setVaultInlineError(res.error || 'Could not disconnect vault.');
      }
    } finally {
      setVaultBusy(false);
    }
  };

  const handleSaveTestNote = async () => {
    if (vaultBusy || !desktopBridge.memory.saveTestNote) return;
    setVaultBusy(true);
    setVaultInlineError(null);
    setFeedbackUndoToken(null);
    try {
      const res = await desktopBridge.memory.saveTestNote();
      if (res.ok) {
        setFeedback(String(res.message || 'Test note verified.'));
        if (typeof res.undoToken === 'string') setFeedbackUndoToken(res.undoToken);
        await refreshAll();
      } else {
        setVaultInlineError(String(res.error || 'Could not save test note.'));
      }
    } finally {
      setVaultBusy(false);
    }
  };

  const handleOpenBrainFolder = async () => {
    if (!desktopBridge.memory.openBrainFolder) return;
    setVaultInlineError(null);
    const res = await desktopBridge.memory.openBrainFolder();
    if (!res.ok) {
      setVaultInlineError(res.error || 'Could not open Naina Brain folder.');
    }
  };

  const handleOpenVaultFolder = async () => {
    if (!desktopBridge.memory.openVaultFolder) return;
    setVaultInlineError(null);
    const res = await desktopBridge.memory.openVaultFolder();
    if (!res.ok) {
      setVaultInlineError(res.error || 'Could not open connected vault folder.');
    }
  };

  const handleSyncNow = async () => {
    setFeedback(null);
    const res = await desktopBridge.memory.syncNow();
    if (res.ok) {
      const s = (res.summary || {}) as Record<string, unknown>;
      setFeedback(
        `Sync complete on disk (updated: ${Number(s.externalUpdated ?? 0)}, renamed: ${Number(s.externalRenamed ?? 0)}, conflicts: ${Number(s.conflictsAdded ?? 0)}, missing: ${Number(s.externalMissing ?? 0)}).`
      );
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Vault is unavailable — local memories remain intact.'));
    }
  };

  const handleTypedSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = typedInput.trim();
    if (!raw) return;
    setFeedback(null);
    setFeedbackUndoToken(null);
    const res = await desktopBridge.memory.submitTyped(raw);
    setTypedInput('');
    if (res.ok) {
      setFeedback(String(res.message || 'Done.'));
      if (res.status === 'saved_direct' && typeof res.undoToken === 'string') {
        setFeedbackUndoToken(res.undoToken);
      }
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Could not process memory command.'));
    }
  };

  const handleUndo = async () => {
    const res = await desktopBridge.memory.undoLast(feedbackUndoToken);
    setFeedbackUndoToken(null);
    setFeedback(String(res.message || res.error || 'Done.'));
    await refreshAll();
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setFeedbackUndoToken(null);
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
      const suffix =
        res.cloudSyncStatus === 'local_disk_only'
          ? ' Saved to Naina Brain on disk.'
          : res.pendingSync
            ? ' Saved locally (vault sync pending).'
            : ' Saved locally.';
      setFeedback(res.action === 'deduplicated' ? 'Already saved.' : `Memory saved.${suffix}`);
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

  const handleConfirmForgetOne = async () => {
    if (!forgetTarget) return;
    const target = forgetTarget;
    setForgetTarget(null);
    setFeedback(null);
    const res = await desktopBridge.memory.deleteItem(target.id, target.revision);
    if (res.ok) {
      setFeedback(res.disclosure || 'Deleted locally.');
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
      setFeedback(res.disclosure || `Cleared ${res.clearedCount ?? 0} saved memories.`);
      await refreshAll();
    } else {
      setFeedback(res.error || 'Clear all failed.');
    }
  };

  const handleRequestExportPreview = async (item: MemoryItemSummary) => {
    const res = await desktopBridge.memory.exportItem(item.id, true);
    if (res.ok && res.preview && typeof res.preview === 'object') {
      const p = res.preview as {
        memoryId: string;
        folder: string;
        normalizedKey: string;
        disclosure: string;
      };
      setExportPreview(p);
    } else {
      setFeedback(String(res.error || 'Could not preview export.'));
    }
  };

  const handleConfirmExport = async () => {
    if (!exportPreview) return;
    const id = exportPreview.memoryId;
    setExportPreview(null);
    const res = await desktopBridge.memory.exportItem(id, false);
    if (res.ok) {
      setFeedback('Exported to Naina Brain on disk (OneDrive cloud sync status not verified).');
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Export failed.'));
    }
  };

  const handleResolveConflict = async (conflictId: string, choice: 'keep_naina' | 'keep_obsidian') => {
    const res = await desktopBridge.memory.resolveConflict(conflictId, choice);
    if (res.ok) {
      setFeedback(choice === 'keep_naina' ? 'Kept Naina version.' : 'Kept Obsidian version.');
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Could not resolve conflict.'));
    }
  };

  const handleOpenNote = async (item: MemoryItemSummary, mode: 'obsidian' | 'reveal') => {
    const res = await desktopBridge.memory.openNote(item.id, mode);
    if (!res.ok) {
      setFeedback(String(res.error || 'Could not open note.'));
    }
  };

  const handleGenerateSummary = async () => {
    const res = await desktopBridge.memory.generateDailySummary(null);
    if (res.ok) {
      setFeedback(`Daily summary saved for ${String(res.dayKey || 'today')}.`);
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'No confirmed events to summarize today.'));
    }
  };

  const handleGenerateWeeklySummary = async () => {
    if (!desktopBridge.memory.generateWeeklySummary) return;
    const res = await desktopBridge.memory.generateWeeklySummary(null);
    if (res.ok) {
      setFeedback(String(res.message || `Weekly summary saved (${res.weekKey || 'this week'}).`));
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'No confirmed weekly records to summarize yet.'));
    }
  };

  const handleRebuildIndexes = async () => {
    if (!desktopBridge.memory.rebuildIndexes) return;
    const res = await desktopBridge.memory.rebuildIndexes();
    if (res.ok) {
      setFeedback(`Search index rebuilt (${String(res.indexedCount ?? 0)} memories, ${String(res.durationMs ?? 0)} ms).`);
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Index rebuild failed.'));
    }
  };

  const handleVerifyMemoryHealth = async () => {
    if (!desktopBridge.memory.getHealth) return;
    const res = await desktopBridge.memory.getHealth();
    if (res && (res as Record<string, unknown>).ok) {
      setMemoryHealth(res);
      setFeedback(
        `Memory verified: ${String((res as Record<string, unknown>).totalVerifiedMemories ?? 0)} active notes, ${String((res as Record<string, unknown>).missingNotesCount ?? 0)} missing, ${String((res as Record<string, unknown>).conflictCount ?? 0)} conflicts.`
      );
    } else {
      setFeedback(String((res as Record<string, unknown>)?.error || 'Could not verify memory health.'));
    }
  };

  const handlePreviewRepair = async () => {
    if (!desktopBridge.memory.previewRepair) return;
    const res = await desktopBridge.memory.previewRepair();
    if (res && (res as Record<string, unknown>).ok) {
      setRepairPreview(res);
      const acts = Array.isArray((res as Record<string, unknown>).proposedActions)
        ? ((res as Record<string, unknown>).proposedActions as unknown[])
        : [];
      setFeedback(`Repair preview ready (${acts.length} non-destructive actions).`);
    } else {
      setFeedback(String((res as Record<string, unknown>)?.error || 'Repair preview failed.'));
    }
  };

  const handleInspectProjectFolder = async () => {
    if (!desktopBridge.memory.inspectProjectFolder) return;
    const res = await desktopBridge.memory.inspectProjectFolder();
    if (res.cancelled) return;
    if (res.ok) {
      setFeedback(String(res.message || 'Project progress imported cleanly (read-only).'));
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Could not inspect selected folder.'));
    }
  };

  const handleArchiveItem = async (item: MemoryItemSummary) => {
    if (!desktopBridge.memory.archiveItem) return;
    const res = await desktopBridge.memory.archiveItem(item.id);
    if (res.ok) {
      setFeedback(String(res.message || `Archived ${item.normalizedKey}.`));
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Archive failed.'));
    }
  };

  const handleCleanupCache = async () => {
    setConfirmCacheCleanOpen(false);
    const res = await desktopBridge.memory.cleanupLocalCache();
    if (res.ok) {
      setFeedback('Local sync cache and queue cleared. Your Obsidian notes were NOT touched.');
      await refreshAll();
    } else {
      setFeedback(String(res.error || 'Cleanup failed.'));
    }
  };

  const modeBadge = isPrivate
    ? 'Private session'
    : isObsidian
      ? effectiveState?.vaultStatus === 'unavailable'
        ? 'Vault unavailable'
        : effectiveState?.vaultSyncPaused
          ? 'Obsidian (paused)'
          : 'Obsidian + local index'
      : 'Local only';

  return (
    <section
      aria-label="Memory and privacy settings"
      data-testid="memory-privacy-section"
      className="flex flex-col gap-3 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Naina Brain &amp; Privacy</h3>
          <p className="text-xs text-soft">
            Works locally offline without PC Control or screen sharing.
          </p>
        </div>
        {isDesktopMemory && (
          <span
            data-testid="memory-mode-badge"
            className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink"
          >
            {modeBadge}
          </span>
        )}
      </div>

      {!isDesktopMemory ? (
        <div
          data-testid="memory-browser-isolated-notice"
          className="rounded-lg border border-line bg-surface p-2.5 text-xs text-soft"
        >
          <strong>Desktop-only local storage:</strong> Personal SQLite &amp; Obsidian memory are
          isolated to the Naina Electron desktop app.
        </div>
      ) : (
        <>
          {/* Compact Memory Overview Strip */}
          <div
            data-testid="memory-overview-bar"
            className="grid grid-cols-2 gap-1.5 rounded-lg border border-line bg-surface p-2 text-[11px] sm:grid-cols-4"
          >
            <div>
              <div className="text-[10px] text-soft">Total memories</div>
              <strong className="text-ink" data-testid="memory-overview-count">
                {effectiveState?.totalCount ?? items.length}
              </strong>
            </div>
            <div>
              <div className="text-[10px] text-soft">Connected vault</div>
              <strong className="truncate text-ink" data-testid="memory-overview-vault">
                {isObsidian ? effectiveState?.vaultLabel || 'Connected' : 'Local SQLite'}
              </strong>
            </div>
            <div>
              <div className="text-[10px] text-soft">Last sync</div>
              <strong className="text-ink">
                {formatShortTime(effectiveState?.lastVerifiedWriteAt ?? effectiveState?.lastSyncAt)}
              </strong>
            </div>
            <div>
              <div className="text-[10px] text-soft">Memory mode</div>
              <strong className="text-ink capitalize" data-testid="memory-overview-mode">
                {isPrivate ? 'Private' : effectiveState?.memoryMode || 'manual'}
              </strong>
            </div>
          </div>

          {/* Storage Mode Selector */}
          <div className="grid gap-1.5 sm:grid-cols-3" role="radiogroup" aria-label="Memory mode">
            <button
              type="button"
              role="radio"
              aria-checked={!isPrivate && !isObsidian}
              data-testid="memory-mode-local"
              onClick={() => {
                if (isPrivate) void handlePrivateToggle(false);
                if (isObsidian) void handleDisconnectVault();
              }}
              className={`rounded-lg border px-2.5 py-2 text-left text-xs ${
                !isPrivate && !isObsidian
                  ? 'border-accent bg-surface font-semibold text-ink'
                  : 'border-line bg-inset text-soft hover:bg-surface'
              }`}
            >
              Local only
              <div className="text-[10px] font-normal text-soft">Encrypted SQLite default</div>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={!isPrivate && isObsidian}
              data-testid="memory-mode-obsidian"
              onClick={() => {
                if (isPrivate) void handlePrivateToggle(false);
                if (!isObsidian) void handleChooseVault();
              }}
              className={`rounded-lg border px-2.5 py-2 text-left text-xs ${
                !isPrivate && isObsidian
                  ? 'border-accent bg-surface font-semibold text-ink'
                  : 'border-line bg-inset text-soft hover:bg-surface'
              }`}
            >
              Obsidian + local index
              <div className="text-[10px] font-normal text-soft">Managed Naina Brain folder</div>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={isPrivate}
              data-testid="memory-private-session-toggle"
              onClick={() => void handlePrivateToggle(!isPrivate)}
              className={`rounded-lg border px-2.5 py-2 text-left text-xs ${
                isPrivate
                  ? 'border-accent bg-surface font-semibold text-ink'
                  : 'border-line bg-inset text-soft hover:bg-surface'
              }`}
            >
              Private session
              <div className="text-[10px] font-normal text-soft">
                {isPrivate ? 'ON · Nothing saved or recalled' : 'OFF · Temporary no-save mode'}
              </div>
            </button>
          </div>

          {/* Obsidian Vault Status Card */}
          <div
            ref={vaultCardRef}
            data-testid="obsidian-vault-card"
            className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                  <span>Obsidian vault:</span>
                  <span data-testid="obsidian-vault-label">
                    {isObsidian ? effectiveState?.vaultLabel || 'Connected' : 'Not connected'}
                  </span>
                  <span
                    data-testid="obsidian-vault-status-pill"
                    className={`rounded-full border px-2 py-0 text-[10px] font-medium ${
                      effectiveState?.vaultStatus === 'unavailable' || effectiveState?.vaultAttentionReason === 'conflict'
                        ? 'border-red-400/50 text-red-200'
                        : effectiveState?.vaultStatus === 'paused' || (effectiveState?.pendingSyncCount ?? 0) > 0
                          ? 'border-amber-400/40 text-amber-200'
                          : isObsidian
                            ? 'border-emerald-400/40 text-emerald-200'
                            : 'border-line text-soft'
                    }`}
                  >
                    {!isObsidian
                      ? 'Local only'
                      : effectiveState?.vaultStatus === 'unavailable'
                        ? 'Needs attention'
                        : effectiveState?.vaultStatus === 'paused'
                          ? 'Paused'
                          : effectiveState?.vaultAttentionReason === 'conflict'
                            ? 'Needs attention'
                            : (effectiveState?.mirroredCount ?? 0) === 0 && !effectiveState?.testNoteExists
                              ? 'Connected, no notes yet'
                              : 'Connected'}
                  </span>
                </div>
                <div className="text-[11px] text-soft">
                  Last verified write: {formatShortTime(effectiveState?.lastVerifiedWriteAt ?? effectiveState?.lastSyncAt)}
                  {isObsidian ? ` · Personal vault notes: ${effectiveState?.mirroredCount ?? 0}` : ''}
                  {isObsidian && (effectiveState?.pendingSyncCount ?? 0) > 0
                    ? ` · ${effectiveState?.pendingSyncCount} pending`
                    : ''}
                  {isObsidian && effectiveState?.vaultStatus === 'unavailable'
                    ? ' · Folder unavailable (local index preserved)'
                    : ''}
                </div>
                {isObsidian && effectiveState?.vaultPathDisplay && (
                  <div
                    data-testid="obsidian-connected-path"
                    className="break-all text-[10px] text-soft/90"
                  >
                    Destination: {effectiveState.vaultPathDisplay}\Naina Brain\
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {isObsidian ? (
                  <>
                    <button
                      type="button"
                      disabled={vaultBusy || isPrivate}
                      data-testid="obsidian-save-test-btn"
                      onClick={() => void handleSaveTestNote()}
                      className="rounded-lg border border-accent bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-45"
                    >
                      Save test note
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      data-testid="obsidian-open-vault-btn"
                      onClick={() => void handleOpenVaultFolder()}
                      className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-45"
                    >
                      Open connected vault
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy || ((effectiveState?.mirroredCount ?? 0) === 0 && !effectiveState?.testNoteExists)}
                      data-testid="obsidian-open-brain-btn"
                      onClick={() => void handleOpenBrainFolder()}
                      className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-45"
                    >
                      Open Naina Brain
                    </button>
                    {(() => {
                      const targetShowId = effectiveState?.lastSavedMemoryId || effectiveState?.lastTestNoteId;
                      const found = targetShowId ? items.find((i) => i.id === targetShowId && i.isMirrored) : null;
                      return found ? (
                        <button
                          type="button"
                          data-testid="obsidian-show-saved-note-btn"
                          onClick={() => void handleOpenNote(found, 'reveal')}
                          className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink"
                        >
                          Show saved note
                        </button>
                      ) : null;
                    })()}
                    <button
                      type="button"
                      disabled={vaultBusy}
                      data-testid="obsidian-scan-import-btn"
                      onClick={() => {
                        setVaultInlineError(null);
                        void desktopBridge.memory.listImportableNotes().then((res) => {
                          const notes = Array.isArray(res?.notes)
                            ? (res.notes as Array<{ relPath: string; title: string; category: string; preview: string }>)
                            : [];
                          setImportCandidates(notes);
                          setSelectedImportPaths(notes.map((n) => n.relPath));
                          setImportOpen(true);
                          if (notes.length === 0) {
                            setFeedback('No new unlinked Markdown notes found inside Naina Brain/.');
                          }
                        });
                      }}
                      className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-45"
                    >
                      Import notes
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      data-testid="obsidian-change-vault-btn"
                      onClick={() => void handleChooseVault()}
                      className="rounded-lg border border-accent/70 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-raised disabled:opacity-45"
                    >
                      Change vault
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      data-testid="obsidian-disconnect-btn"
                      onClick={() => void handleDisconnectVault()}
                      className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-raised disabled:opacity-45"
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <>
                    {desktopCandidates.length === 1 && !pendingVaultLabel && (
                      <button
                        type="button"
                        disabled={vaultBusy}
                        data-testid="obsidian-connect-detected-btn"
                        onClick={() => void handleSelectCandidate(desktopCandidates[0].candidateId)}
                        className="rounded-lg border border-accent bg-action px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-45"
                      >
                        Connect {desktopCandidates[0].vaultLabel}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={vaultBusy}
                      data-testid="obsidian-choose-vault-btn"
                      onClick={() => void handleChooseVault()}
                      className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink hover:border-accent disabled:opacity-45"
                    >
                      {vaultBusy ? 'Checking…' : 'Choose vault'}
                    </button>
                  </>
                )}
              </div>
            </div>

            {desktopCandidates.length > 1 && !pendingVaultLabel && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-[11px]">
                <span className="text-soft">Detected vaults on Desktop (choose explicitly):</span>
                {desktopCandidates.map((cand) => (
                  <button
                    key={cand.candidateId}
                    type="button"
                    disabled={vaultBusy}
                    data-testid={`obsidian-candidate-${cand.vaultLabel}`}
                    onClick={() => void handleSelectCandidate(cand.candidateId)}
                    className="rounded border border-accent bg-surface px-2 py-0.5 text-ink hover:bg-raised"
                  >
                    Connect {cand.vaultLabel} {cand.relHint ? `(${cand.relHint})` : ''}
                  </button>
                ))}
              </div>
            )}

            {vaultInlineError && (
              <div
                role="alert"
                data-testid="obsidian-inline-error"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-400/40 bg-inset px-2.5 py-1.5 text-[11px] text-red-200"
              >
                <span>{vaultInlineError}</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {parentSuggestedChildren.map((child) => (
                    <button
                      key={child.candidateId}
                      type="button"
                      disabled={vaultBusy}
                      data-testid={`obsidian-suggested-child-${child.label}`}
                      onClick={() => void handleSelectCandidate(child.candidateId)}
                      className="rounded border border-accent bg-action px-2 py-0.5 font-medium text-white"
                    >
                      Connect {child.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={vaultBusy}
                    data-testid="obsidian-retry-btn"
                    onClick={() => void handleChooseVault()}
                    className="rounded border border-line bg-surface px-2 py-0.5 text-ink"
                  >
                    Retry
                  </button>
                </div>
              </div>
            )}

            {pendingVaultLabel && pendingVaultDisclosure && (
              <div
                data-testid="obsidian-connect-disclosure"
                className="space-y-2 rounded-lg border border-accent/50 bg-inset p-2.5 text-[11px]"
              >
                <p className="font-semibold text-ink">Connect “{pendingVaultLabel}”?</p>
                <p className="text-soft">{pendingVaultDisclosure}</p>
                <label className="flex items-start gap-2 text-ink">
                  <input
                    type="checkbox"
                    data-testid="obsidian-disclosure-checkbox"
                    checked={disclosureChecked}
                    onChange={(e) => setDisclosureChecked(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>I understand Markdown notes are readable plaintext and may sync via OneDrive.</span>
                </label>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={vaultBusy}
                    onClick={() => {
                      setPendingVaultLabel(null);
                      setPendingVaultDisclosure(null);
                      setDisclosureChecked(false);
                    }}
                    className="rounded border border-line bg-surface px-2.5 py-1 text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-testid="obsidian-confirm-connect-btn"
                    disabled={!disclosureChecked || vaultBusy}
                    onClick={() => void handleConfirmConnectVault()}
                    className="rounded border border-accent bg-action px-2.5 py-1 font-medium text-white disabled:opacity-45"
                  >
                    {vaultBusy ? 'Connecting…' : 'Connect'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Four concise independent opt-in toggles */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Save when I say remember</div>
                <p className="text-[11px] text-soft">
                  Saves clear “Yaad rakho” notes once with Undo — no repeated popups.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Save when I say remember"
                aria-checked={Boolean(effectiveState?.rememberEnabled)}
                data-testid="memory-remember-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent('rememberEnabled', !effectiveState?.rememberEnabled)
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Memory saving mode</div>
                <p className="text-[11px] text-soft">
                  Manual Only (explicit), Suggest (ask first), or Smart Auto (saves durable facts automatically).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Memory saving mode">
                {(['manual', 'suggest', 'auto'] as const).map((m) => {
                  const active = (effectiveState?.memoryMode || (effectiveState?.suggestMemoriesEnabled ? 'suggest' : 'manual')) === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      data-testid={`memory-mode-btn-${m}`}
                      aria-pressed={active}
                      disabled={!effectiveState?.storageAvailable}
                      onClick={() => void handleSetMemoryMode(m)}
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize ${
                        active
                          ? 'border-accent bg-action text-white'
                          : 'border-line bg-inset text-ink hover:bg-raised'
                      }`}
                    >
                      {m === 'manual' ? 'Manual' : m === 'suggest' ? 'Suggest' : 'Smart Auto'}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Suggest memories</div>
                <p className="text-[11px] text-soft">
                  Always asks before saving inferred facts from ordinary chat.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Suggest memories"
                aria-checked={Boolean(effectiveState?.suggestMemoriesEnabled)}
                data-testid="memory-suggest-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'suggestMemoriesEnabled',
                    !effectiveState?.suggestMemoriesEnabled
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Save daily summaries</div>
                <p className="text-[11px] text-soft">
                  Short local summaries of confirmed items only — NOT a full conversation archive. Skips private sessions &amp; raw audio.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Save daily summaries"
                aria-checked={Boolean(effectiveState?.dailySummariesEnabled)}
                data-testid="memory-daily-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'dailySummariesEnabled',
                    !effectiveState?.dailySummariesEnabled
                  )
                }
              />
            </div>

            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface px-3 py-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-ink">
                    Speak local memory answers aloud
                  </div>
                  <p className="text-[11px] text-soft">
                    Uses your verified on-device Windows voice only
                    {ttsInfo?.available && (effectiveState?.localTtsVoice || ttsInfo.voiceName)
                      ? ` (${effectiveState?.localTtsVoice || ttsInfo.voiceName})`
                      : ''}.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Speak local memory answers aloud"
                  aria-checked={Boolean(effectiveState?.localTtsEnabled)}
                  data-testid="memory-local-tts-toggle"
                  className="switch"
                  disabled={!effectiveState?.storageAvailable}
                  onClick={() =>
                    void handleToggleConsent('localTtsEnabled', !effectiveState?.localTtsEnabled)
                  }
                />
              </div>

              {ttsInfo && (
                <div
                  data-testid="memory-local-tts-controls"
                  className="flex flex-col gap-2 rounded border border-line/70 bg-inset p-2 text-[11px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span
                        data-testid="local-tts-availability-badge"
                        className={`rounded-full border px-1.5 py-0.5 ${
                          ttsInfo.available
                            ? 'border-emerald-400/40 text-emerald-200'
                            : 'border-amber-400/40 text-amber-200'
                        }`}
                      >
                        {ttsInfo.available ? 'Local voices ready' : 'Local voice unavailable'}
                      </span>
                      {ttsInfo.heeraAvailable && (
                        <span className="rounded-full border border-line px-1.5 py-0.5 text-ink">Heera (en-IN)</span>
                      )}
                      {ttsInfo.raviAvailable && (
                        <span className="rounded-full border border-line px-1.5 py-0.5 text-ink">Ravi (en-IN)</span>
                      )}
                      <span className="rounded-full border border-line px-1.5 py-0.5 text-soft">
                        {ttsInfo.hindiSupported ? 'Hindi (hi-IN) ready' : 'Hindi (hi-IN) not installed'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        data-testid="local-tts-refresh-btn"
                        onClick={() => void refreshTtsStatus(true)}
                        className="rounded border border-line bg-surface px-2 py-0.5 text-[10px] text-ink hover:bg-raised"
                      >
                        Refresh
                      </button>
                      <button
                        type="button"
                        data-testid="local-tts-preview-btn"
                        disabled={!ttsInfo.available || isPrivate}
                        onClick={() => void handlePreviewLocalTts()}
                        className="rounded border border-accent bg-action px-2 py-0.5 text-[10px] font-medium text-white disabled:opacity-45"
                      >
                        {ttsPreviewing ? 'Stop preview' : 'Preview voice'}
                      </button>
                    </div>
                  </div>

                  {ttsInfo.available && Array.isArray(ttsInfo.voices) && ttsInfo.voices.length > 0 && (
                    <div className="grid gap-2 sm:grid-cols-3">
                      <label className="flex flex-col gap-0.5 text-[10px] text-soft">
                        <span>Installed voice</span>
                        <select
                          aria-label="Local speech voice"
                          data-testid="local-tts-voice-select"
                          value={effectiveState?.localTtsVoice ?? ''}
                          onChange={(e) =>
                            void handleUpdateLocalTtsPref({
                              localTtsVoice: e.target.value ? e.target.value : null,
                            })
                          }
                          className="min-h-7 rounded border border-line bg-surface px-1.5 text-[11px] text-ink"
                        >
                          <option value="">Auto (Hindi / Indian English)</option>
                          {ttsInfo.voices.map((v) => (
                            <option key={`${v.engine || 'sapi'}-${v.name}`} value={v.name}>
                              {v.name} ({v.culture})
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="flex flex-col gap-0.5 text-[10px] text-soft">
                        <span>Speed ({(effectiveState?.localTtsRate ?? 1.0).toFixed(1)}x)</span>
                        <input
                          type="range"
                          min={0.7}
                          max={1.5}
                          step={0.1}
                          aria-label="Local speech speed"
                          data-testid="local-tts-rate-slider"
                          value={effectiveState?.localTtsRate ?? 1.0}
                          onChange={(e) =>
                            void handleUpdateLocalTtsPref({ localTtsRate: Number(e.target.value) })
                          }
                        />
                      </label>

                      <label className="flex flex-col gap-0.5 text-[10px] text-soft">
                        <span>Speaker volume ({effectiveState?.localTtsVolume ?? 85}%)</span>
                        <input
                          type="range"
                          min={10}
                          max={100}
                          step={5}
                          aria-label="Local speech volume"
                          data-testid="local-tts-volume-slider"
                          value={effectiveState?.localTtsVolume ?? 85}
                          onChange={(e) =>
                            void handleUpdateLocalTtsPref({ localTtsVolume: Number(e.target.value) })
                          }
                        />
                      </label>
                    </div>
                  )}

                  {!ttsInfo.hindiSupported && ttsInfo.setupGuidance && (
                    <div className="text-[10px] text-amber-200/90" data-testid="memory-local-tts-guidance">
                      <div>{ttsInfo.setupGuidance}</div>
                      {Array.isArray(ttsInfo.setupSteps) && ttsInfo.setupSteps.length > 0 && (
                        <ul className="mt-0.5 list-disc pl-4 text-[10px] text-soft">
                          {ttsInfo.setupSteps.map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Save conversation history</div>
                <p className="text-[11px] text-soft">
                  Stores encrypted chat threads locally in SQLite across restarts (never stores raw audio).
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Save conversation history"
                aria-checked={effectiveState?.saveConversationHistory !== false}
                data-testid="memory-save-history-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'saveConversationHistory',
                    effectiveState?.saveConversationHistory === false
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Export daily summaries to Obsidian</div>
                <p className="text-[11px] text-soft">
                  Writes Daily/YYYY-MM-DD.md notes in Naina Brain when daily summaries run.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Export daily summaries to Obsidian"
                aria-checked={effectiveState?.exportDailySummariesObsidian !== false}
                data-testid="memory-export-daily-obsidian-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'exportDailySummariesObsidian',
                    effectiveState?.exportDailySummariesObsidian === false
                  )
                }
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">Full conversation export to Obsidian (opt-in)</div>
                <p className="text-[11px] text-soft">
                  Full conversations stay local by default. Enable only if you want full chat Markdown in Naina Brain/Conversations (OneDrive may sync outside this device).
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Full conversation export to Obsidian"
                aria-checked={Boolean(effectiveState?.exportFullConversationsObsidian)}
                data-testid="memory-export-full-conv-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent(
                    'exportFullConversationsObsidian',
                    !effectiveState?.exportFullConversationsObsidian
                  )
                }
              />
            </div>

            {importOpen && importCandidates.length > 0 && (
              <div
                data-testid="obsidian-import-preview"
                className="space-y-2 rounded-lg border border-accent/40 bg-surface p-2.5 text-xs"
              >
                <div className="font-semibold text-ink">
                  Explicitly import compatible notes from Naina Brain/ ({importCandidates.length})
                </div>
                <ul className="max-h-36 space-y-1 overflow-y-auto text-[11px]">
                  {importCandidates.map((cand) => {
                    const checked = selectedImportPaths.includes(cand.relPath);
                    return (
                      <li key={cand.relPath} className="flex items-start gap-2 rounded border border-line bg-inset p-1.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedImportPaths((p) => [...p, cand.relPath]);
                            } else {
                              setSelectedImportPaths((p) => p.filter((x) => x !== cand.relPath));
                            }
                          }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-ink">{cand.title}</div>
                          <div className="text-[10px] text-soft">
                            [{cand.category}] {cand.relPath} — {cand.preview}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setImportOpen(false)}
                    className="rounded border border-line px-2 py-1 text-[11px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={selectedImportPaths.length === 0}
                    data-testid="obsidian-confirm-import-btn"
                    onClick={() => {
                      void desktopBridge.memory.importSelectedNotes(selectedImportPaths).then((res) => {
                        setImportOpen(false);
                        setFeedback(`Imported ${Number(res?.importedCount ?? 0)} compatible Markdown notes into Naina index.`);
                        void refreshAll();
                      });
                    }}
                    className="rounded border border-accent bg-action px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-45"
                  >
                    Import selected
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2">
              <div>
                <div className="text-xs font-semibold text-ink">
                  Share relevant excerpts with Gemini
                </div>
                <p className="text-[11px] text-soft">
                  Sends up to 3 short untrusted matches only to Gemini. Does not authorize other cloud providers.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Share relevant excerpts with Gemini"
                aria-checked={Boolean(effectiveState?.shareWithGemini)}
                data-testid="memory-share-toggle"
                className="switch"
                disabled={!effectiveState?.storageAvailable}
                onClick={() =>
                  void handleToggleConsent('shareWithGemini', !effectiveState?.shareWithGemini)
                }
              />
            </div>
            <div className="rounded-lg border border-line bg-surface px-3 py-2.5 space-y-2" data-testid="provider-privacy-matrix">
              <div className="text-xs font-semibold text-ink">
                Independent Cloud Provider Permissions
              </div>
              <p className="text-[11px] text-soft">
                Har AI provider ko question, history, memory excerpts, screen images, documents, ya creative uploads bhejne ki permission alag-alag control karein.
              </p>
              <div className="space-y-1.5">
                {(['openrouter', 'meta', 'omniroute', 'gateway'] as const).map((provId) => {
                  const caps = effectiveState?.providerPermissions?.[provId] || {
                    currentQuestion: false,
                    recentHistory: false,
                    memoryExcerpts: false,
                    screenImages: false,
                    documents: false,
                    creativeUploads: false,
                  };
                  return (
                    <div key={provId} className="rounded border border-line bg-inset p-2 text-[11px]">
                      <div className="font-semibold uppercase tracking-wide text-ink mb-1">{provId}</div>
                      <div className="flex flex-wrap gap-2.5">
                        {(
                          [
                            ['currentQuestion', 'Question'],
                            ['recentHistory', 'History'],
                            ['memoryExcerpts', 'Memory'],
                            ['screenImages', 'Screen'],
                            ['documents', 'Docs'],
                            ['creativeUploads', 'Creative'],
                          ] as const
                        ).map(([capKey, label]) => (
                          <label key={capKey} className="inline-flex items-center gap-1 cursor-pointer text-soft">
                            <input
                              type="checkbox"
                              checked={Boolean(caps[capKey])}
                              disabled={!effectiveState?.storageAvailable}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                void desktopBridge.memory
                                  .updateSettings({
                                    providerPermissions: {
                                      [provId]: { [capKey]: checked },
                                    },
                                  })
                                  .then((res) => {
                                    if (res.ok && res.state) {
                                      setLocalState(res.state);
                                      onSyncMemoryState(res.state);
                                    }
                                  });
                              }}
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-soft">
            <span data-testid="memory-protection-status">
              {effectiveState?.storageAvailable
                ? effectiveState.protectionDescription
                : effectiveState?.storageError || 'Local memory storage is unavailable.'}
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
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink"
            >
              <span>{feedback}</span>
              {feedbackUndoToken && (
                <button
                  type="button"
                  data-testid="memory-feedback-undo-btn"
                  onClick={() => void handleUndo()}
                  className="rounded border border-accent px-2 py-0.5 text-[11px] font-medium text-ink"
                >
                  Undo
                </button>
              )}
            </div>
          )}

          {/* Conflict review card (only when open conflicts exist) */}
          {conflicts.length > 0 && (
            <div
              data-testid="memory-conflicts-panel"
              className="flex flex-col gap-2 rounded-lg border border-amber-400/50 bg-surface p-2.5 text-xs"
            >
              <strong className="text-ink">
                Conflicts needing review ({conflicts.length})
              </strong>
              {conflicts.map((c) => (
                <div key={c.conflictId} className="space-y-1.5 rounded border border-line bg-inset p-2 text-[11px]">
                  <div className="font-semibold text-ink">
                    [{c.category}] {c.normalizedKey} · {c.reason}
                  </div>
                  <div className="text-soft">
                    <strong>Naina:</strong> {c.localValue || '(empty)'}
                  </div>
                  <div className="text-ink">
                    <strong>Obsidian:</strong> {c.externalValue || '(empty)'}
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      data-testid={`conflict-keep-naina-${c.conflictId}`}
                      onClick={() => void handleResolveConflict(c.conflictId, 'keep_naina')}
                      className="rounded border border-line bg-surface px-2 py-0.5 text-ink"
                    >
                      Keep Naina
                    </button>
                    <button
                      type="button"
                      data-testid={`conflict-keep-obsidian-${c.conflictId}`}
                      onClick={() => void handleResolveConflict(c.conflictId, 'keep_obsidian')}
                      className="rounded border border-accent bg-action px-2 py-0.5 text-white"
                    >
                      Keep Obsidian
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Export single item disclosure preview */}
          {exportPreview && (
            <div
              role="alertdialog"
              aria-label="Export memory preview"
              data-testid="memory-export-preview"
              className="flex flex-col gap-2 rounded-lg border border-accent/50 bg-surface p-2.5 text-xs"
            >
              <p className="font-semibold text-ink">
                Export “{exportPreview.normalizedKey}” to Naina Brain/{exportPreview.folder}?
              </p>
              <p className="text-[11px] text-soft">{exportPreview.disclosure}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setExportPreview(null)}
                  className="rounded border border-line px-2.5 py-1 text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="memory-export-confirm-btn"
                  onClick={() => void handleConfirmExport()}
                  className="rounded border border-accent bg-action px-2.5 py-1 font-medium text-white"
                >
                  Export note
                </button>
              </div>
            </div>
          )}

          {/* Forget single memory confirmation */}
          {forgetTarget && (
            <div
              role="alertdialog"
              aria-label="Confirm forget memory"
              data-testid="memory-forget-confirm-dialog"
              className="flex flex-col gap-2 rounded-lg border border-red-400/50 bg-surface p-2.5 text-xs"
            >
              <p className="font-semibold text-ink">
                Forget “{forgetTarget.normalizedKey}”?
              </p>
              <p className="text-[11px] text-soft">
                Removes from local SQLite
                {forgetTarget.isMirrored
                  ? ' and Naina Brain managed note (personal text outside managed blocks is preserved).'
                  : '.'}{' '}
                OneDrive version history or backups may still retain older copies.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  ref={forgetCancelRef}
                  type="button"
                  onClick={() => setForgetTarget(null)}
                  className="rounded border border-line px-2.5 py-1 text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="memory-forget-confirm-btn"
                  onClick={() => void handleConfirmForgetOne()}
                  className="rounded bg-red-600 px-2.5 py-1 font-medium text-white"
                >
                  Forget
                </button>
              </div>
            </div>
          )}

          {/* Typed memory-only command bar */}
          <form onSubmit={(e) => void handleTypedSubmit(e)} className="flex gap-1.5">
            <input
              type="text"
              aria-label="Typed memory command"
              data-testid="memory-typed-input"
              placeholder='Type memory command (e.g. "Yaad rakho ...") — no PC tools'
              value={typedInput}
              onChange={(e) => setTypedInput(e.target.value)}
              className="min-h-8 flex-1 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
            />
            <button
              type="submit"
              data-testid="memory-typed-submit"
              disabled={!effectiveState?.storageAvailable}
              className="rounded-lg border border-accent bg-action px-3 py-1 text-xs font-medium text-white disabled:opacity-45"
            >
              Run
            </button>
          </form>

          {/* Saved memories list */}
          <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs text-ink">
                Saved memories ({items.length})
              </strong>
              <div className="flex flex-wrap items-center gap-1.5">
                {dashboardView === 'projects' && isDesktopMemory && (
                  <button
                    type="button"
                    data-testid="memory-inspect-project-btn"
                    onClick={() => void handleInspectProjectFolder()}
                    className="rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-ink hover:bg-raised"
                  >
                    Import project folder
                  </button>
                )}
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
            </div>

            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Memory sections" data-testid="memory-dashboard-tabs">
              {DASHBOARD_VIEWS.map((view) => (
                <button
                  key={view.id}
                  type="button"
                  role="tab"
                  aria-selected={dashboardView === view.id}
                  data-testid={`memory-section-tab-${view.id}`}
                  onClick={() => {
                    setDashboardView(view.id);
                    setCategoryFilter('all');
                  }}
                  className={`rounded-md border px-2 py-0.5 text-[11px] ${
                    dashboardView === view.id
                      ? 'border-accent bg-inset font-semibold text-ink'
                      : 'border-line bg-surface text-soft hover:text-ink'
                  }`}
                >
                  {view.label}
                </button>
              ))}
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
                  Removes local records and Naina Brain managed blocks. OneDrive history or external
                  backups may still remain.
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
              <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-1" data-testid="memory-list">
                {filteredItems.map((item) => {
                  const badge = syncBadgeLabel(item.syncState);
                  return (
                    <li
                      key={item.id}
                      data-testid={`memory-row-${item.normalizedKey}`}
                      className="flex flex-col gap-1 rounded-lg border border-line bg-inset px-2.5 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-ink">
                            [{item.category}] {item.normalizedKey}
                          </span>
                          <span className={`rounded-full border px-1.5 py-0 text-[10px] ${badge.tone}`}>
                            {badge.text}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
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
                              {item.isMirrored && item.relPath && isObsidian && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenNote(item, 'obsidian')}
                                    className="rounded border border-line px-1.5 py-0.5 text-[10px] text-ink hover:bg-raised"
                                  >
                                    Obsidian
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenNote(item, 'reveal')}
                                    className="rounded border border-line px-1.5 py-0.5 text-[10px] text-ink hover:bg-raised"
                                  >
                                    Show file
                                  </button>
                                </>
                              )}
                              {!item.isMirrored && isObsidian && (
                                <button
                                  type="button"
                                  data-testid={`memory-export-btn-${item.normalizedKey}`}
                                  onClick={() => void handleRequestExportPreview(item)}
                                  className="rounded border border-line px-1.5 py-0.5 text-[10px] text-ink hover:bg-raised"
                                >
                                  Export
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={`memory-edit-btn-${item.normalizedKey}`}
                                onClick={() => handleStartEdit(item)}
                                className="rounded border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-raised"
                              >
                                Edit
                              </button>
                              {!item.archived && (item.category === 'projects' || item.category === 'goals') && (
                                <button
                                  type="button"
                                  data-testid={`memory-archive-btn-${item.normalizedKey}`}
                                  onClick={() => void handleArchiveItem(item)}
                                  className="rounded border border-line px-1.5 py-0.5 text-[10px] text-ink hover:bg-raised"
                                >
                                  Archive
                                </button>
                              )}
                              <button
                                type="button"
                                data-testid={`memory-delete-btn-${item.normalizedKey}`}
                                onClick={() => setForgetTarget(item)}
                                className="rounded border border-line px-2 py-0.5 text-[11px] text-ink hover:bg-raised"
                              >
                                Forget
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
                        <>
                          <p
                            className="whitespace-pre-line text-ink"
                            data-testid={`memory-value-${item.normalizedKey}`}
                          >
                            {item.displayValue}
                          </p>
                          <div className="text-[10px] text-soft">
                            {item.relPath ? `Naina Brain/${item.relPath}` : 'Local SQLite'}
                            {item.dayKey ? ` · ${item.dayKey}` : ''}
                            {item.category === 'tasks'
                              ? ` · ${item.completed ? 'Done' : 'Pending'}${item.dueDate ? ` (due ${item.dueDate})` : ''}`
                              : ''}
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <form
              onSubmit={(e) => void handleAddItem(e)}
              className="grid gap-1.5 pt-1 sm:grid-cols-[auto_0.7fr_1.3fr_auto]"
            >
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
                placeholder="Topic (e.g. course)"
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

          {/* Collapsed Advanced sync options */}
          <details
            data-testid="memory-advanced-sync"
            className="rounded-lg border border-line bg-surface p-2.5 text-xs"
          >
            <summary className="cursor-pointer font-medium text-ink">
              Advanced sync options
            </summary>
            <div className="mt-2.5 flex flex-col gap-2">
              <div className="flex flex-wrap gap-2">
                {isObsidian && (
                  <>
                    <button
                      type="button"
                      data-testid="obsidian-pause-sync-btn"
                      onClick={() =>
                        void handleToggleConsent(
                          'vaultSyncPaused',
                          !effectiveState?.vaultSyncPaused
                        )
                      }
                      className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink"
                    >
                      {effectiveState?.vaultSyncPaused ? 'Resume sync' : 'Pause sync'}
                    </button>
                    <button
                      type="button"
                      data-testid="obsidian-sync-now-btn"
                      onClick={() => void handleSyncNow()}
                      className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink"
                    >
                      Sync now
                    </button>
                  </>
                )}
                <button
                  type="button"
                  data-testid="memory-generate-summary-btn"
                  disabled={!effectiveState?.dailySummariesEnabled || !effectiveState?.rememberEnabled}
                  onClick={() => void handleGenerateSummary()}
                  className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-45"
                >
                  Generate today’s summary
                </button>
                <button
                  type="button"
                  data-testid="memory-generate-weekly-btn"
                  disabled={(!effectiveState?.weeklySummariesEnabled && !effectiveState?.dailySummariesEnabled) || !effectiveState?.rememberEnabled}
                  onClick={() => void handleGenerateWeeklySummary()}
                  className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-45"
                >
                  Generate weekly summary
                </button>
                <button
                  type="button"
                  data-testid="memory-rebuild-index-btn"
                  disabled={!effectiveState?.storageAvailable}
                  onClick={() => void handleRebuildIndexes()}
                  className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink disabled:opacity-45"
                >
                  Rebuild search index
                </button>
                <button
                  type="button"
                  data-testid="memory-cleanup-cache-btn"
                  onClick={() => setConfirmCacheCleanOpen(true)}
                  className="rounded-lg border border-line bg-inset px-2.5 py-1 text-[11px] font-medium text-ink"
                >
                  Clear local sync cache
                </button>
              </div>

              <div
                data-testid="memory-health-card"
                className="space-y-2 rounded-lg border border-line bg-surface p-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-ink">Memory Health</div>
                  <span className="text-[10px] text-soft">
                    Engine: {String(memoryHealth?.retrievalEngine ?? effectiveState?.retrievalMode ?? 'local_hybrid_fts5_semantic_v1')}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] text-soft sm:grid-cols-3">
                  <div>Mode: <span className="font-medium text-ink">{String(memoryHealth?.activeMode ?? effectiveState?.memoryMode ?? 'manual')}</span></div>
                  <div>Vault: <span className="font-medium text-ink">{isObsidian ? (effectiveState?.vaultLabel || 'Connected') : 'Local SQLite'}</span></div>
                  <div>Verified memories: <span className="font-medium text-ink">{String(memoryHealth?.totalVerifiedMemories ?? items.length)}</span></div>
                  <div>Pending sync: <span className="font-medium text-ink">{String(memoryHealth?.pendingSyncCount ?? effectiveState?.pendingSyncCount ?? 0)}</span></div>
                  <div>Conflicts / Missing: <span className="font-medium text-ink">{String(memoryHealth?.conflictCount ?? conflicts.length)} / {String(memoryHealth?.missingNotesCount ?? 0)}</span></div>
                  <div>Index vectors: <span className="font-medium text-ink">{String((memoryHealth?.indexHealth as Record<string, unknown> | undefined)?.vectorCount ?? items.length)} (Neural: {String((memoryHealth?.indexHealth as Record<string, unknown> | undefined)?.neuralVectorCount ?? 0)})</span></div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="memory-verify-health-btn"
                    onClick={() => void handleVerifyMemoryHealth()}
                    className="rounded border border-line bg-inset px-2 py-0.5 text-[10px] font-medium text-ink"
                  >
                    Verify memory
                  </button>
                  <button
                    type="button"
                    data-testid="memory-preview-repair-btn"
                    onClick={() => void handlePreviewRepair()}
                    className="rounded border border-line bg-inset px-2 py-0.5 text-[10px] font-medium text-ink"
                  >
                    Preview repair
                  </button>
                </div>
                {repairPreview && (
                  <div data-testid="memory-repair-preview" className="rounded border border-line/70 bg-inset p-2 text-[10px] text-soft">
                    <div className="font-medium text-ink">{String(repairPreview.note || '')}</div>
                    <ul className="mt-1 list-disc pl-4">
                      {(Array.isArray(repairPreview.proposedActions) ? repairPreview.proposedActions : []).map((a: unknown, idx: number) => {
                        const act = a as Record<string, unknown>;
                        return <li key={String(act.id || idx)}>{String(act.label || '')}</li>;
                      })}
                    </ul>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 rounded border border-line bg-inset px-2.5 py-1.5">
                <div>
                  <div className="text-[11px] font-semibold text-ink">Save weekly summaries</div>
                  <p className="text-[10px] text-soft">
                    Writes weekly milestones &amp; next steps to Naina Brain/Weekly/ (Asia/Kolkata).
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Save weekly summaries"
                  aria-checked={Boolean(effectiveState?.weeklySummariesEnabled)}
                  data-testid="memory-weekly-toggle"
                  className="switch"
                  disabled={!effectiveState?.storageAvailable}
                  onClick={() =>
                    void handleToggleConsent('weeklySummariesEnabled', !effectiveState?.weeklySummariesEnabled)
                  }
                />
              </div>

              {Array.isArray(effectiveState?.embeddingCandidates) && effectiveState.embeddingCandidates.length > 0 && (
                <div
                  data-testid="memory-embedding-disclosure"
                  className="space-y-1.5 rounded border border-line bg-inset p-2 text-[10px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-semibold text-ink">
                      Search &amp; Embedding Engine
                      {embeddingStatus?.onnxruntimeVersion ? ` (ONNX Runtime ${embeddingStatus.onnxruntimeVersion})` : ''}
                    </div>
                    <button
                      type="button"
                      data-testid="embedding-benchmark-btn"
                      disabled={benchmarkBusy}
                      onClick={() => {
                        setBenchmarkBusy(true);
                        void desktopBridge.memory
                          .benchmarkEmbeddings()
                          .then((res) => setBenchmarkResult(res))
                          .finally(() => setBenchmarkBusy(false));
                      }}
                      className="rounded border border-line bg-surface px-2 py-0.5 text-[10px] text-ink hover:bg-raised disabled:opacity-50"
                    >
                      {benchmarkBusy ? 'Benchmarking…' : 'Run benchmark'}
                    </button>
                  </div>

                  {embeddingStatus?.download?.active && (
                    <div
                      data-testid="embedding-download-progress"
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-accent/40 bg-surface px-2 py-1"
                    >
                      <span>
                        Downloading {embeddingStatus.download.model_id}: {embeddingStatus.download.percent || 0}% (
                        {Math.round((embeddingStatus.download.bytes_downloaded || 0) / (1024 * 1024))} /{' '}
                        {Math.round((embeddingStatus.download.total_bytes || 0) / (1024 * 1024))} MB)
                      </span>
                      <button
                        type="button"
                        data-testid="embedding-download-cancel-btn"
                        onClick={() => void desktopBridge.memory.cancelEmbeddingDownload().then(() => refreshEmbeddingStatus())}
                        className="rounded border border-line px-1.5 py-0.5 text-[10px] text-ink"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {!embeddingStatus?.download?.active && embeddingStatus?.download?.status === 'failed' && embeddingStatus.download.error && (
                    <div className="flex items-center justify-between gap-2 rounded border border-red-400/40 bg-surface px-2 py-1 text-red-200">
                      <span>Download failed: {embeddingStatus.download.error}</span>
                      {embeddingStatus.download.model_id && (
                        <button
                          type="button"
                          onClick={() => {
                            const mid = embeddingStatus.download?.model_id;
                            if (!mid) return;
                            void desktopBridge.memory.downloadEmbeddingModel(mid).then(() => refreshEmbeddingStatus());
                          }}
                          className="rounded border border-line px-1.5 py-0.5 text-[10px] text-ink"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}

                  {effectiveState.embeddingCandidates.map((cand) => {
                    const liveModel = embeddingStatus?.models?.find((m) => m.id === cand.id);
                    const isBuiltin = !cand.requiresDownload;
                    const isLoadedAndVerified = isBuiltin
                      ? !(embeddingStatus?.verified && embeddingStatus?.activeModelId)
                      : Boolean(liveModel?.active && embeddingStatus?.verified);
                    const isInstalled = Boolean(liveModel?.installed && liveModel?.integrityVerified);
                    const isDownloadingThis = Boolean(
                      embeddingStatus?.download?.active && embeddingStatus.download.model_id === cand.id
                    );
                    return (
                      <div
                        key={cand.id}
                        data-testid={`embedding-card-${cand.id}`}
                        className="flex flex-wrap items-center justify-between gap-2 border-t border-line/50 pt-1.5 first:border-t-0 first:pt-0"
                      >
                        <div className="min-w-[180px] flex-1">
                          <span className="font-medium text-ink">{cand.name}</span>{' '}
                          <span className="text-soft">
                            · {cand.license} · {cand.diskMb} MB disk · ~{cand.ramMb} MB RAM
                          </span>
                          <div className="text-soft">{cand.description}</div>
                          {liveModel?.verifyError && (
                            <div className="text-red-300">Integrity issue: {liveModel.verifyError}</div>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] ${
                              isLoadedAndVerified
                                ? 'border-emerald-400/50 text-emerald-200'
                                : 'border-line text-ink'
                            }`}
                          >
                            {isLoadedAndVerified
                              ? isBuiltin
                                ? 'Active built-in'
                                : 'Active (verified)'
                              : isInstalled
                                ? 'Downloaded'
                                : 'Optional opt-in'}
                          </span>
                          {cand.requiresDownload && !isInstalled && !isDownloadingThis && (
                            <button
                              type="button"
                              data-testid={`embedding-download-${cand.id}`}
                              disabled={Boolean(embeddingStatus?.download?.active) || !embeddingStatus?.runtimeAvailable}
                              onClick={() => {
                                void desktopBridge.memory.downloadEmbeddingModel(cand.id).then(() => refreshEmbeddingStatus());
                              }}
                              className="rounded border border-accent bg-action px-2 py-0.5 text-[10px] text-white disabled:opacity-45"
                            >
                              Download ({cand.diskMb} MB)
                            </button>
                          )}
                          {cand.requiresDownload && isInstalled && !isLoadedAndVerified && (
                            <button
                              type="button"
                              data-testid={`embedding-load-${cand.id}`}
                              disabled={embeddingBusyId === cand.id}
                              onClick={() => {
                                setEmbeddingBusyId(cand.id);
                                void desktopBridge.memory
                                  .loadEmbeddingModel(cand.id)
                                  .then((res) => {
                                    if (res.state) {
                                      setLocalState(res.state as MemoryPublicState);
                                      onSyncMemoryState(res.state as MemoryPublicState);
                                    } else if (!res.ok) {
                                      setFeedback(String(res.error || 'Could not load ONNX model.'));
                                    }
                                    return refreshEmbeddingStatus();
                                  })
                                  .finally(() => setEmbeddingBusyId(null));
                              }}
                              className="rounded border border-accent bg-action px-2 py-0.5 text-[10px] text-white disabled:opacity-45"
                            >
                              {embeddingBusyId === cand.id ? 'Loading…' : 'Load offline'}
                            </button>
                          )}
                          {cand.requiresDownload && isLoadedAndVerified && (
                            <button
                              type="button"
                              data-testid={`embedding-unload-${cand.id}`}
                              onClick={() => {
                                void desktopBridge.memory.unloadEmbeddingModel().then((res) => {
                                  if (res.state) {
                                    setLocalState(res.state as MemoryPublicState);
                                    onSyncMemoryState(res.state as MemoryPublicState);
                                  }
                                  return refreshEmbeddingStatus();
                                });
                              }}
                              className="rounded border border-line px-2 py-0.5 text-[10px] text-ink"
                            >
                              Use built-in
                            </button>
                          )}
                          {cand.requiresDownload && (isInstalled || liveModel?.installed) && (
                            <button
                              type="button"
                              data-testid={`embedding-remove-${cand.id}`}
                              onClick={() => {
                                void desktopBridge.memory.removeEmbeddingModel(cand.id).then((res) => {
                                  if (res.state) {
                                    setLocalState(res.state as MemoryPublicState);
                                    onSyncMemoryState(res.state as MemoryPublicState);
                                  }
                                  return refreshEmbeddingStatus();
                                });
                              }}
                              className="rounded border border-line px-2 py-0.5 text-[10px] text-red-200 hover:bg-raised"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {benchmarkResult && (
                    <div
                      data-testid="embedding-benchmark-results"
                      className="rounded border border-line bg-surface p-2 text-[10px]"
                    >
                      <div className="font-semibold text-ink">
                        Multilingual Paraphrase Benchmark ({String(benchmarkResult.queryCount || 0)} queries)
                      </div>
                      <div className="mt-1 grid gap-1 sm:grid-cols-3">
                        <div>
                          Lexical: Top-1{' '}
                          {Math.round(Number((benchmarkResult.lexical as { top1Accuracy?: number })?.top1Accuracy || 0) * 100)}%
                          · MRR {String((benchmarkResult.lexical as { mrr?: number })?.mrr ?? 0)}
                        </div>
                        <div>
                          Built-in Hybrid: Top-1{' '}
                          {Math.round(Number((benchmarkResult.builtinHybrid as { top1Accuracy?: number })?.top1Accuracy || 0) * 100)}%
                          · MRR {String((benchmarkResult.builtinHybrid as { mrr?: number })?.mrr ?? 0)}
                        </div>
                        <div>
                          Neural ONNX:{' '}
                          {(benchmarkResult.neuralOnnx as { active?: boolean })?.active
                            ? `Top-1 ${Math.round(Number((benchmarkResult.neuralOnnx as { top1Accuracy?: number })?.top1Accuracy || 0) * 100)}% · MRR ${String((benchmarkResult.neuralOnnx as { mrr?: number })?.mrr ?? 0)}`
                            : 'Not loaded'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {confirmCacheCleanOpen && (
                <div className="flex items-center justify-between gap-2 rounded border border-line bg-inset p-2 text-[11px]">
                  <span className="text-soft">Clears sync queue &amp; conflict cache only (vault notes untouched).</span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmCacheCleanOpen(false)}
                      className="rounded border border-line px-2 py-0.5 text-ink"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCleanupCache()}
                      className="rounded bg-red-600 px-2 py-0.5 text-white"
                    >
                      Clear cache
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 rounded border border-line bg-inset px-2.5 py-1.5">
                <div>
                  <div className="text-[11px] font-semibold text-ink">Proactive study suggestions</div>
                  <p className="text-[10px] text-soft">
                    Quiet, dismissible idle reminders. Never runs tools or calls automatically.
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
                    void handleToggleConsent('proactiveEnabled', !effectiveState?.proactiveEnabled)
                  }
                />
              </div>

              <div className="text-[10px] text-soft">
                Retrieval engine: {effectiveState?.retrievalMode || 'local_hybrid_fts5_semantic_v1'}
                {effectiveState?.ftsSupported ? ' · SQLite FTS5 active' : ''} · Schema v
                {effectiveState?.schemaVersion || 0}.
              </div>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
