import { classifyFileVoiceIntent, type FileVoiceAction } from './fileIntent';

export interface PreviewOp {
  op_id: string;
  type: string;
  from: string | string[] | null;
  to: string;
  size_bytes: number;
}

export interface PreviewPlan {
  plan_id: string;
  root_handle: string;
  operations: PreviewOp[];
  conflicts: Array<{ op_id?: string; reason?: string; from?: string; to?: string }>;
  uncertain: Array<{ rel_path?: string; reason?: string }>;
  estimated_bytes: number;
  free_bytes?: number;
  low_disk: boolean;
  expires_in_seconds?: number;
}

export interface FileEntry {
  rel_path: string;
  name: string;
  ext?: string;
  size_bytes: number;
  modified_at?: string;
  matched_by?: string;
}

export interface DupGroup {
  sha256: string;
  size_bytes?: number;
  files: string[];
  reclaimable_bytes: number;
}

export interface ImageItem {
  rel_path: string;
  name: string;
  format: string;
  width: number;
  height: number;
  size_bytes: number;
}

export interface OcrStatusSnapshot {
  ok: boolean;
  available: boolean;
  active_engine: string;
  english_supported: boolean;
  hindi_supported: boolean;
  supported_languages: string[];
  missing_reasons: Record<string, string>;
  engines?: {
    windows_ocr?: { available: boolean; version?: string | null; languages: string[] };
    tesseract?: { available: boolean; version?: string | null; path?: string | null; languages: string[] };
  };
}

export interface FilesScopeState {
  rootHandle: string | null;
  grantId: string | null;
  rootLabel: string | null;
  recycleAvailable: boolean;
  grantEpoch: number;
  busy: boolean;
  runningRequestId: string | null;
  runningLabel: string | null;
  progressLabel: string | null;
  statusMsg: string | null;
  lastVoiceSummary: string | null;
  lastVoiceAction: FileVoiceAction['kind'] | null;
  needsFolderPrompt: boolean;
  panelRevealNonce: number;
  files: FileEntry[];
  dups: DupGroup[];
  plan: PreviewPlan | null;
  selectedOps: Set<string>;
  lastUndoId: string | null;
  lastBatchSteps: Array<{ op_id?: string; type?: string; from?: unknown; to?: unknown; status?: string; reason?: string }>;
  images: ImageItem[];
  ocrStatus: OcrStatusSnapshot | null;
  privateSession: boolean;
}

export interface FilesBackend {
  pickRoot: () => Promise<Record<string, unknown>>;
  runTool: (
    tool: string,
    args?: Record<string, unknown>,
    requestId?: string
  ) => Promise<Record<string, unknown>>;
  cancelOp?: (requestId?: string) => Promise<Record<string, unknown>>;
}

function makeRequestId(prefix = 'fop'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function initialState(): FilesScopeState {
  return {
    rootHandle: null,
    grantId: null,
    rootLabel: null,
    recycleAvailable: false,
    grantEpoch: 0,
    busy: false,
    runningRequestId: null,
    runningLabel: null,
    progressLabel: null,
    statusMsg: null,
    lastVoiceSummary: null,
    lastVoiceAction: null,
    needsFolderPrompt: false,
    panelRevealNonce: 0,
    files: [],
    dups: [],
    plan: null,
    selectedOps: new Set(),
    lastUndoId: null,
    lastBatchSteps: [],
    images: [],
    ocrStatus: null,
    privateSession: false,
  };
}

/**
 * Single session-scoped service shared by FilesToolsPanel, right-panel scope card,
 * and finalized voice transcript routing. Discards late results from stale grants.
 */
export class FileScopeService {
  private state: FilesScopeState = initialState();
  private listeners = new Set<(state: FilesScopeState) => void>();
  private backend: FilesBackend;
  private seenVoiceKeys = new Set<string>();

  constructor(backend: FilesBackend) {
    this.backend = backend;
  }

  getState(): FilesScopeState {
    return this.state;
  }

  subscribe(listener: (state: FilesScopeState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setPrivateSession(enabled: boolean): void {
    if (this.state.privateSession === enabled) return;
    this.update({ privateSession: enabled });
  }

  private update(patch: Partial<FilesScopeState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // ignore listener errors
      }
    }
  }

  private isCurrentEpoch(epoch: number, handle: string | null): boolean {
    return this.state.grantEpoch === epoch && this.state.rootHandle === handle;
  }

  async pickFolder(): Promise<void> {
    if (this.state.runningRequestId) {
      await this.cancelRunning();
    }
    this.update({ busy: true, statusMsg: null, progressLabel: 'Waiting for folder choice…' });
    try {
      const res = await this.backend.pickRoot();
      if (res.ok && typeof res.root_handle === 'string') {
        this.seenVoiceKeys.clear();
        this.update({
          rootHandle: res.root_handle,
          grantId: typeof res.grant_id === 'string' ? res.grant_id : null,
          rootLabel: String(res.label || 'Authorized folder'),
          recycleAvailable: Boolean(res.recycle_available),
          grantEpoch: this.state.grantEpoch + 1,
          busy: false,
          runningRequestId: null,
          runningLabel: null,
          progressLabel: null,
          needsFolderPrompt: false,
          files: [],
          dups: [],
          plan: null,
          selectedOps: new Set(),
          lastUndoId: null,
          lastBatchSteps: [],
          images: [],
          lastVoiceSummary: null,
          lastVoiceAction: null,
          statusMsg: `Authorized folder: ${String(res.label || '')}`,
        });
      } else if (res.cancelled) {
        this.update({ busy: false, progressLabel: null });
      } else {
        this.update({
          busy: false,
          progressLabel: null,
          statusMsg: String(res.error || 'Folder selection failed.'),
        });
      }
    } catch (err) {
      this.update({
        busy: false,
        progressLabel: null,
        statusMsg: err instanceof Error ? err.message : 'Folder selection failed.',
      });
    }
  }

  async revoke(reason = 'Folder scope revoked.'): Promise<void> {
    const prevHandle = this.state.rootHandle;
    const prevReq = this.state.runningRequestId;
    this.seenVoiceKeys.clear();
    this.update({
      rootHandle: null,
      grantId: null,
      rootLabel: null,
      grantEpoch: this.state.grantEpoch + 1,
      busy: false,
      runningRequestId: null,
      runningLabel: null,
      progressLabel: null,
      needsFolderPrompt: false,
      files: [],
      dups: [],
      plan: null,
      selectedOps: new Set(),
      lastUndoId: null,
      lastBatchSteps: [],
      images: [],
      lastVoiceSummary: null,
      lastVoiceAction: null,
      statusMsg: reason,
    });
    if (prevReq) {
      try {
        await this.backend.cancelOp?.(prevReq);
      } catch {
        // ignore
      }
    }
    if (prevHandle) {
      try {
        await this.backend.runTool('p10_revoke_root', { root_handle: prevHandle });
      } catch {
        // ignore
      }
    }
  }

  async cancelRunning(): Promise<void> {
    const reqId = this.state.runningRequestId;
    this.update({ progressLabel: 'Cancelling active operation…' });
    try {
      await this.backend.cancelOp?.(reqId || undefined);
    } catch {
      // ignore
    }
    this.update({
      busy: false,
      runningRequestId: null,
      runningLabel: null,
      progressLabel: null,
      statusMsg: 'Active operation cancelled.',
    });
  }

  dismissPreview(): void {
    this.update({
      plan: null,
      selectedOps: new Set(),
      statusMsg: 'Preview dismissed. No files were changed.',
    });
  }

  setSelectedOps(next: Set<string>): void {
    this.update({ selectedOps: new Set(next) });
  }

  toggleOpSelection(opId: string, checked: boolean): void {
    const next = new Set(this.state.selectedOps);
    if (checked) next.add(opId);
    else next.delete(opId);
    this.update({ selectedOps: next });
  }

  private async runScoped(
    tool: string,
    args: Record<string, unknown>,
    label: string
  ): Promise<{ res: Record<string, unknown>; stale: boolean }> {
    const handle = this.state.rootHandle;
    const epoch = this.state.grantEpoch;
    if (!handle) {
      return { res: { ok: false, error: 'No folder selected.' }, stale: false };
    }
    const reqId = makeRequestId();
    this.update({
      busy: true,
      runningRequestId: reqId,
      runningLabel: label,
      progressLabel: `${label}…`,
    });
    try {
      const res = await this.backend.runTool(
        tool,
        {
          ...args,
          root_handle: handle,
          ...(this.state.grantId ? { grant_id: this.state.grantId } : {}),
        },
        reqId
      );
      const stale = !this.isCurrentEpoch(epoch, handle);
      if (!stale && this.state.runningRequestId === reqId) {
        this.update({
          busy: false,
          runningRequestId: null,
          runningLabel: null,
          progressLabel: null,
        });
      }
      return { res, stale };
    } catch (err) {
      const stale = !this.isCurrentEpoch(epoch, handle);
      if (!stale && this.state.runningRequestId === reqId) {
        this.update({
          busy: false,
          runningRequestId: null,
          runningLabel: null,
          progressLabel: null,
        });
      }
      return {
        res: {
          ok: false,
          error: err instanceof Error ? err.message : 'Local file operation failed.',
        },
        stale,
      };
    }
  }

  async searchFiles(opts: {
    query?: string;
    extension?: string;
    daysBack?: number;
    searchContent?: boolean;
    fromVoice?: boolean;
  }): Promise<boolean> {
    if (!this.state.rootHandle) {
      this.update({
        needsFolderPrompt: true,
        panelRevealNonce: this.state.panelRevealNonce + 1,
        statusMsg: 'Pehle "Pick folder" se ek folder select karein.',
      });
      return false;
    }
    const { res, stale } = await this.runScoped(
      'p10_search_files',
      {
        ...(opts.query?.trim() ? { query: opts.query.trim() } : {}),
        ...(opts.extension ? { extension: opts.extension } : {}),
        ...(opts.daysBack !== undefined ? { days_back: opts.daysBack } : {}),
        search_content: Boolean(opts.searchContent),
      },
      'Searching files'
    );
    if (stale) return false;
    if (res.ok) {
      const items = Array.isArray(res.items) ? (res.items as FileEntry[]) : [];
      const summary = opts.daysBack !== undefined
        ? `${items.length} file(s) from last ${opts.daysBack} day(s) in "${this.state.rootLabel}".`
        : opts.extension === '.pdf'
          ? `${items.length} PDF file(s) found${opts.query ? ` matching "${opts.query}"` : ''}.`
          : `Found ${items.length} file(s) inside "${this.state.rootLabel}".`;
      this.update({
        files: items,
        dups: [],
        plan: null,
        statusMsg: summary,
        ...(opts.fromVoice ? { lastVoiceSummary: summary } : {}),
      });
      return true;
    }
    const errMsg = String(res.error || 'Search failed.');
    this.update({
      statusMsg: errMsg,
      ...(opts.fromVoice ? { lastVoiceSummary: errMsg } : {}),
    });
    return false;
  }

  async findDuplicates(fromVoice = false): Promise<boolean> {
    if (!this.state.rootHandle) {
      this.update({
        needsFolderPrompt: true,
        panelRevealNonce: this.state.panelRevealNonce + 1,
        statusMsg: 'Pehle "Pick folder" se ek folder select karein.',
      });
      return false;
    }
    const { res, stale } = await this.runScoped('p10_find_duplicates', {}, 'Checking exact duplicates');
    if (stale) return false;
    if (res.ok) {
      const groups = Array.isArray(res.duplicate_groups) ? (res.duplicate_groups as DupGroup[]) : [];
      const summary = `Found ${groups.length} exact duplicate group(s) (SHA-256 verified). No files deleted.`;
      this.update({
        dups: groups,
        files: [],
        plan: null,
        statusMsg: summary,
        ...(fromVoice ? { lastVoiceSummary: summary } : {}),
      });
      return true;
    }
    const errMsg = String(res.error || 'Duplicate check failed.');
    this.update({
      statusMsg: errMsg,
      ...(fromVoice ? { lastVoiceSummary: errMsg } : {}),
    });
    return false;
  }

  async previewOrganize(extension = '.pdf', fromVoice = false): Promise<boolean> {
    if (!this.state.rootHandle) {
      this.update({
        needsFolderPrompt: true,
        panelRevealNonce: this.state.panelRevealNonce + 1,
        statusMsg: 'Pehle "Pick folder" se ek folder select karein.',
      });
      return false;
    }
    const { res, stale } = await this.runScoped(
      'p10_preview_organize',
      { extension },
      'Building organize preview'
    );
    if (stale) return false;
    if (res.ok && typeof res.plan_id === 'string') {
      const ops = Array.isArray(res.operations) ? (res.operations as PreviewOp[]) : [];
      const uncertain = Array.isArray(res.uncertain) ? (res.uncertain as PreviewPlan['uncertain']) : [];
      const conflicts = Array.isArray(res.conflicts) ? (res.conflicts as PreviewPlan['conflicts']) : [];
      const summary = `Preview ready: ${ops.length} planned move(s), ${uncertain.length} uncertain, ${conflicts.length} conflict(s). Nothing changed yet.`;
      this.update({
        plan: {
          plan_id: res.plan_id,
          root_handle: this.state.rootHandle!,
          operations: ops,
          conflicts,
          uncertain,
          estimated_bytes: Number(res.estimated_bytes || 0),
          free_bytes: Number(res.free_bytes || 0),
          low_disk: Boolean(res.low_disk),
          expires_in_seconds: Number(res.expires_in_seconds || 300),
        },
        selectedOps: new Set(ops.map((o) => o.op_id)),
        dups: [],
        statusMsg: summary,
        ...(fromVoice ? { lastVoiceSummary: summary } : {}),
      });
      return true;
    }
    const errMsg = String(res.error || 'Preview failed.');
    this.update({
      statusMsg: errMsg,
      ...(fromVoice ? { lastVoiceSummary: errMsg } : {}),
    });
    return false;
  }

  async previewBatch(operations: Array<Record<string, unknown>>): Promise<boolean> {
    if (!this.state.rootHandle) return false;
    const { res, stale } = await this.runScoped(
      'p10_preview_batch',
      { operations },
      'Building batch preview'
    );
    if (stale) return false;
    if (res.ok && typeof res.plan_id === 'string') {
      const ops = Array.isArray(res.operations) ? (res.operations as PreviewOp[]) : [];
      const conflicts = Array.isArray(res.conflicts) ? (res.conflicts as PreviewPlan['conflicts']) : [];
      const uncertain = Array.isArray(res.uncertain) ? (res.uncertain as PreviewPlan['uncertain']) : [];
      this.update({
        plan: {
          plan_id: res.plan_id,
          root_handle: this.state.rootHandle!,
          operations: ops,
          conflicts,
          uncertain,
          estimated_bytes: Number(res.estimated_bytes || 0),
          free_bytes: Number(res.free_bytes || 0),
          low_disk: Boolean(res.low_disk),
          expires_in_seconds: Number(res.expires_in_seconds || 300),
        },
        // Never preselect destructive recycle actions
        selectedOps: new Set(ops.filter((o) => o.type !== 'recycle').map((o) => o.op_id)),
        statusMsg: `Batch preview ready: ${ops.length} planned operation(s), ${conflicts.length} conflict(s). Nothing changed yet.`,
      });
      return true;
    }
    this.update({ statusMsg: String(res.error || 'Batch preview failed.') });
    return false;
  }

  async applySelectedPlan(): Promise<boolean> {
    const plan = this.state.plan;
    if (!plan || !this.state.rootHandle || this.state.selectedOps.size === 0) return false;
    // Prevent duplicate apply by clearing plan_id reference immediately
    const chosenIds = Array.from(this.state.selectedOps);
    this.update({ plan: null, selectedOps: new Set() });
    const { res, stale } = await this.runScoped(
      'p10_apply_plan',
      {
        plan_id: plan.plan_id,
        selected_op_ids: chosenIds,
      },
      'Applying reviewed plan'
    );
    if (stale) return false;
    const totals = (res.totals || {}) as Record<string, number>;
    const steps = Array.isArray(res.steps) ? (res.steps as FilesScopeState['lastBatchSteps']) : [];
    const statusText = String(res.status || 'failed');
    this.update({
      lastUndoId: typeof res.undo_id === 'string' ? res.undo_id : null,
      lastBatchSteps: steps,
      statusMsg: res.error && statusText !== 'completed' && statusText !== 'partial'
        ? String(res.error)
        : `Status: ${statusText} (Completed ${totals.completed ?? 0}/${totals.planned ?? 0}, Failed ${totals.failed ?? 0}, Skipped ${totals.skipped ?? 0}).`,
    });
    return Boolean(res.ok);
  }

  async undoLast(): Promise<boolean> {
    const undoId = this.state.lastUndoId;
    if (!undoId || !this.state.rootHandle) return false;
    this.update({ lastUndoId: null });
    const { res, stale } = await this.runScoped('p10_undo', { undo_id: undoId }, 'Undoing last batch');
    if (stale) return false;
    const totals = (res.totals || {}) as Record<string, number>;
    const steps = Array.isArray(res.steps) ? (res.steps as FilesScopeState['lastBatchSteps']) : [];
    const editedBlocked = steps.some((s) => String(s.reason || '').includes('edited_after_apply'));
    this.update({
      lastBatchSteps: steps,
      statusMsg: editedBlocked
        ? `Undo ${String(res.status)}: ${totals.completed ?? 0}/${totals.planned ?? 0} restored; modified file(s) preserved (edited_after_apply).`
        : res.error && !res.totals
          ? String(res.error)
          : `Undo ${String(res.status)}: ${totals.completed ?? 0}/${totals.planned ?? 0} restored safely.`,
    });
    return Boolean(res.ok);
  }

  async refreshImages(): Promise<void> {
    if (!this.state.rootHandle) return;
    const { res, stale } = await this.runScoped('p10_list_images', {}, 'Listing images');
    if (stale) return;
    if (res.ok) {
      const imgs = Array.isArray(res.images) ? (res.images as ImageItem[]) : [];
      this.update({
        images: imgs,
        statusMsg: `Found ${imgs.length} image(s) in "${this.state.rootLabel}".`,
      });
    } else {
      this.update({ statusMsg: String(res.error || 'Failed to list images.') });
    }
  }

  async runImageAction(
    srcRel: string,
    action: string,
    outRel?: string,
    options?: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const { res, stale } = await this.runScoped(
      'p10_image_action',
      {
        src_rel: srcRel,
        action,
        ...(outRel ? { out_rel: outRel } : {}),
        ...(options ? { options } : {}),
      },
      action === 'ocr' ? 'Running offline OCR' : `Image ${action}`
    );
    if (stale) return { ok: false, status: 'stale_grant' };
    return res;
  }

  async runImagesToPdf(srcRels: string[], outRel: string): Promise<Record<string, unknown>> {
    const { res, stale } = await this.runScoped(
      'p10_images_to_pdf',
      { src_rels: srcRels, out_rel: outRel },
      'Creating PDF from images'
    );
    if (stale) return { ok: false, status: 'stale_grant' };
    return res;
  }

  async refreshOcrStatus(): Promise<OcrStatusSnapshot | null> {
    try {
      const res = await this.backend.runTool('p10_ocr_status', {});
      if (res.ok) {
        const snap = res as unknown as OcrStatusSnapshot;
        this.update({ ocrStatus: snap });
        return snap;
      }
    } catch {
      // ignore
    }
    return null;
  }

  async runClipboardAction(text: string, action: string): Promise<Record<string, unknown>> {
    return this.backend.runTool('p10_clipboard_action', { text, action });
  }

  /**
   * Production voice entrypoint: routes ONLY fresh finalized user transcripts.
   * NEVER authorizes mutations (organize is always previewOnly: true).
   * NEVER sends private file names, contents, or paths to Gemini.
   */
  async handleUserVoiceTranscript(
    rawText: string,
    turnId: number,
    context: { isLive: boolean; pcControlEnabled: boolean }
  ): Promise<{ handled: boolean; action: FileVoiceAction | null }> {
    const intent = classifyFileVoiceIntent(rawText);
    if (!intent) {
      return { handled: false, action: null };
    }

    const dedupKey = `${turnId}:${intent.kind}:${rawText.trim().toLowerCase()}`;
    if (this.seenVoiceKeys.has(dedupKey)) {
      return { handled: false, action: null };
    }
    this.seenVoiceKeys.add(dedupKey);
    if (this.seenVoiceKeys.size > 60) {
      const first = this.seenVoiceKeys.values().next().value;
      if (first) this.seenVoiceKeys.delete(first);
    }

    this.update({
      lastVoiceAction: intent.kind,
      panelRevealNonce: this.state.panelRevealNonce + 1,
    });

    if (!this.state.rootHandle) {
      const msg = 'Koi folder selected nahi hai. Files panel mein "Pick folder" se folder choose karein.';
      this.update({
        needsFolderPrompt: true,
        lastVoiceSummary: msg,
        statusMsg: msg,
      });
      return { handled: true, action: intent };
    }

    if (context.isLive && !context.pcControlEnabled) {
      const msg = 'PC Control OFF hai. File search/preview ke liye PC Control ON karein.';
      this.update({
        lastVoiceSummary: msg,
        statusMsg: msg,
      });
      return { handled: true, action: intent };
    }

    if (intent.kind === 'search_pdf') {
      await this.searchFiles({
        extension: '.pdf',
        query: intent.query,
        fromVoice: true,
      });
    } else if (intent.kind === 'recent_files') {
      await this.searchFiles({
        daysBack: intent.daysBack,
        fromVoice: true,
      });
    } else if (intent.kind === 'find_duplicates') {
      await this.findDuplicates(true);
    } else if (intent.kind === 'preview_organize_subjects') {
      await this.previewOrganize('.pdf', true);
    }

    return { handled: true, action: intent };
  }
}
