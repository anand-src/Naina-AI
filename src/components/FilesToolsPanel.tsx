import { useEffect, useState } from 'react';
import type { FileScopeService, FilesScopeState } from '../files/fileScopeService';

type PanelTab = 'files' | 'images' | 'ocr' | 'clipboard';
type BatchKind =
  | 'copy'
  | 'move'
  | 'rename'
  | 'bulk_rename'
  | 'create_folder'
  | 'backup'
  | 'zip'
  | 'extract_zip'
  | 'recycle';

interface FilesToolsPanelProps {
  isDesktop: boolean;
  service: FileScopeService;
  scopeState: FilesScopeState;
  defaultExpanded?: boolean;
  defaultTab?: PanelTab;
}

export function FilesToolsPanel({
  isDesktop,
  service,
  scopeState,
  defaultExpanded = false,
  defaultTab = 'files',
}: FilesToolsPanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded || Boolean(scopeState.rootHandle));
  const [tab, setTab] = useState<PanelTab>(defaultTab);

  // Search state
  const [query, setQuery] = useState('');
  const [searchContent, setSearchContent] = useState(false);

  // Guided batch builder state
  const [batchKind, setBatchKind] = useState<BatchKind>('create_folder');
  const [batchSrc, setBatchSrc] = useState('');
  const [batchDest, setBatchDest] = useState('');
  const [bulkSources, setBulkSources] = useState('');
  const [bulkPrefix, setBulkPrefix] = useState('renamed_');

  // Image & PDF state
  const [selectedImg, setSelectedImg] = useState('');
  const [imgAction, setImgAction] = useState<'inspect' | 'crop' | 'resize' | 'compress' | 'convert'>('convert');
  const [imgOut, setImgOut] = useState('');
  const [imgWidth, setImgWidth] = useState('640');
  const [imgHeight, setImgHeight] = useState('480');
  const [imgCrop, setImgCrop] = useState({ left: '0', top: '0', right: '320', bottom: '240' });
  const [imgQuality, setImgQuality] = useState('82');
  const [imgTargetKb, setImgTargetKb] = useState('');
  const [imgResult, setImgResult] = useState<Record<string, unknown> | null>(null);
  const [imgPreviewUrl, setImgPreviewUrl] = useState<string | null>(null);
  const [pdfOrder, setPdfOrder] = useState<string[]>([]);
  const [pdfOutName, setPdfOutName] = useState('combined_notes.pdf');
  const [pdfResult, setPdfResult] = useState<Record<string, unknown> | null>(null);

  // OCR state
  const [ocrImg, setOcrImg] = useState('');
  const [ocrLang, setOcrLang] = useState<'en' | 'hi' | 'en+hi'>('en');
  const [ocrText, setOcrText] = useState('');
  const [ocrMeta, setOcrMeta] = useState<string | null>(null);

  // Clipboard state
  const [clipText, setClipText] = useState('');
  const [clipResult, setClipResult] = useState<string | null>(null);
  const [clipSensitive, setClipSensitive] = useState(false);
  const [clipCopiedNote, setClipCopiedNote] = useState<string | null>(null);

  useEffect(() => {
    if (defaultExpanded) setExpanded(true);
  }, [defaultExpanded]);

  useEffect(() => {
    if (expanded && isDesktop && !scopeState.ocrStatus) {
      void service.refreshOcrStatus();
    }
  }, [expanded, isDesktop, scopeState.ocrStatus, service]);

  useEffect(() => {
    if (scopeState.rootHandle && scopeState.images.length === 0 && (tab === 'images' || tab === 'ocr')) {
      void service.refreshImages();
    }
  }, [scopeState.rootHandle, tab, scopeState.images.length, service]);

  const handleBuildBatchPreview = async () => {
    const ops: Array<Record<string, unknown>> = [];
    if (batchKind === 'create_folder') {
      if (!batchDest.trim()) return;
      ops.push({ type: 'create_folder', to: batchDest.trim() });
    } else if (batchKind === 'bulk_rename') {
      const list = bulkSources
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const rel of list) {
        const slash = rel.lastIndexOf('/');
        const dir = slash >= 0 ? rel.slice(0, slash + 1) : '';
        const name = slash >= 0 ? rel.slice(slash + 1) : rel;
        ops.push({ type: 'rename', from: rel, to: `${dir}${bulkPrefix}${name}` });
      }
    } else if (batchKind === 'zip') {
      const list = bulkSources
        .split(/\r?\n|,/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (list.length === 0 || !batchDest.trim()) return;
      ops.push({ type: 'zip', sources: list, to: batchDest.trim() });
    } else if (batchKind === 'recycle') {
      if (!batchSrc.trim()) return;
      ops.push({ type: 'recycle', from: batchSrc.trim() });
    } else {
      if (!batchSrc.trim() || !batchDest.trim()) return;
      ops.push({ type: batchKind, from: batchSrc.trim(), to: batchDest.trim() });
    }
    if (ops.length === 0) return;
    await service.previewBatch(ops);
  };

  const handleRunImageAction = async () => {
    if (!selectedImg) return;
    setImgResult(null);
    const options: Record<string, unknown> = {
      quality: Number(imgQuality) || 82,
      include_preview: true,
    };
    if (imgAction === 'resize') {
      options.width = Number(imgWidth) || 640;
      options.height = Number(imgHeight) || 480;
    } else if (imgAction === 'crop') {
      options.left = Number(imgCrop.left) || 0;
      options.top = Number(imgCrop.top) || 0;
      options.right = Number(imgCrop.right) || 320;
      options.bottom = Number(imgCrop.bottom) || 240;
    }
    if (imgTargetKb.trim() && Number(imgTargetKb) > 0) {
      options.target_bytes = Math.round(Number(imgTargetKb) * 1024);
    }
    const res = await service.runImageAction(
      selectedImg,
      imgAction,
      imgAction === 'inspect' ? undefined : imgOut.trim(),
      options
    );
    setImgResult(res);
    if (typeof res.preview_data_url === 'string') {
      setImgPreviewUrl(res.preview_data_url);
    }
    if (res.ok && imgAction !== 'inspect') {
      void service.refreshImages();
    }
  };

  const movePdfItem = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= pdfOrder.length) return;
    const next = [...pdfOrder];
    const tmp = next[idx];
    next[idx] = next[nextIdx];
    next[nextIdx] = tmp;
    setPdfOrder(next);
  };

  const handleCreatePdf = async () => {
    if (pdfOrder.length === 0 || !pdfOutName.trim()) return;
    setPdfResult(null);
    const out = pdfOutName.trim().toLowerCase().endsWith('.pdf')
      ? pdfOutName.trim()
      : `${pdfOutName.trim()}.pdf`;
    const res = await service.runImagesToPdf(pdfOrder, out);
    setPdfResult(res);
  };

  const handleRunOcr = async () => {
    if (!ocrImg) return;
    setOcrMeta(null);
    const res = await service.runImageAction(ocrImg, 'ocr', undefined, { language: ocrLang });
    if (res.ok) {
      setOcrText(String(res.text || ''));
      setOcrMeta(
        `Engine: ${String(res.engine)} (${String(res.language)}) · ${String(res.char_count ?? 0)} chars · ${String(res.duration_ms ?? 0)} ms · Offline only`
      );
    } else {
      setOcrMeta(`${String(res.status || 'error')}: ${String(res.error || 'OCR unavailable.')}`);
    }
  };

  const handleClipAction = async (
    action: 'validate_json' | 'format_json' | 'summarize' | 'secret_check' | 'explain' | 'translate'
  ) => {
    if (!clipText.trim()) return;
    setClipCopiedNote(null);
    const res = await service.runClipboardAction(clipText, action);
    setClipSensitive(Boolean(res.contains_sensitive_data));
    if (action === 'validate_json') {
      setClipResult(
        res.valid
          ? `Valid JSON (${String(res.kind || '')})${res.contains_sensitive_data ? ' · Sensitive data detected!' : ''} · Local only`
          : String(res.error || 'Invalid JSON')
      );
    } else if (action === 'secret_check') {
      setClipResult(
        res.contains_sensitive_data
          ? `Sensitive detected (${((res.sensitive_kinds as string[]) || []).join(', ')}): ${String(res.redacted_preview || '')}`
          : 'No obvious secrets detected (local check only).'
      );
    } else if (action === 'explain' || action === 'translate') {
      setClipResult(`[Remote opt-in required] ${String(res.error || 'Disabled by default for privacy.')}`);
    } else {
      setClipResult(String(res.result || res.error || 'Done.'));
    }
  };

  const handleCopyResult = async () => {
    if (!clipResult) return;
    if (clipSensitive && !clipResult.includes('[REDACTED]') && !clipResult.startsWith('Valid JSON')) {
      setClipCopiedNote('Copy blocked: sensitive unredacted text detected.');
      return;
    }
    try {
      await navigator.clipboard.writeText(clipResult);
      setClipCopiedNote('Copied to clipboard.');
    } catch {
      setClipCopiedNote('Clipboard copy unavailable.');
    }
  };

  const ocrStatus = scopeState.ocrStatus;

  return (
    <section
      aria-label="Files, smart clipboard and image tools"
      data-testid="files-tools-section"
      className="flex flex-col gap-2.5 rounded-xl border border-line bg-inset p-3 sm:col-span-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">Files, Smart Clipboard, Images &amp; Offline OCR</h3>
          <p className="text-xs text-soft">
            Scoped strictly to a folder you explicitly pick. Preview never writes; zero permanent deletion.
          </p>
        </div>
        <button
          type="button"
          data-testid="files-tools-expand-btn"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-accent hover:bg-raised"
        >
          {expanded ? 'Hide tools' : 'Open tools'}
        </button>
      </div>

      {!isDesktop && (
        <p className="text-xs text-amber-300">
          Native folder picker, local file tools &amp; offline OCR require the Naina Desktop app.
        </p>
      )}

      {expanded && isDesktop && (
        <div className="flex flex-col gap-2.5 text-xs">
          {/* Active scope header */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-soft">
                Scope:{' '}
                <strong className="text-ink" data-testid="files-scope-label">
                  {scopeState.rootLabel || 'No folder selected'}
                </strong>
              </span>
              {scopeState.progressLabel && (
                <span className="text-[11px] text-accent" data-testid="files-progress-label">
                  {scopeState.progressLabel}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {scopeState.runningRequestId && (
                <button
                  type="button"
                  data-testid="files-cancel-running-btn"
                  onClick={() => void service.cancelRunning()}
                  className="rounded border border-amber-400/60 bg-inset px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-raised"
                >
                  Cancel running
                </button>
              )}
              {scopeState.rootHandle && (
                <button
                  type="button"
                  data-testid="files-revoke-btn"
                  onClick={() => void service.revoke()}
                  className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-rose-300 hover:bg-raised"
                >
                  Revoke
                </button>
              )}
              <button
                type="button"
                data-testid="files-pick-folder-btn"
                disabled={scopeState.busy}
                onClick={() => void service.pickFolder()}
                className="rounded bg-action px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
              >
                Pick folder
              </button>
            </div>
          </div>

          {/* Sub-navigation tabs */}
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Files tool tabs">
            {([
              ['files', 'Files & Batch'],
              ['images', 'Images & PDF'],
              ['ocr', 'Offline OCR'],
              ['clipboard', 'Clipboard'],
            ] as Array<[PanelTab, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                data-testid={`files-tab-${id}`}
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                  tab === id
                    ? 'border-accent bg-action/20 text-accent'
                    : 'border-line bg-surface text-soft hover:bg-raised'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* FILES & BATCH TAB */}
          {tab === 'files' && (
            <div className="flex flex-col gap-2">
              {!scopeState.rootHandle && (
                <p className="rounded border border-line bg-surface p-2 text-[11px] text-soft">
                  Click <strong>Pick folder</strong> above to authorize a folder. Nothing is scanned until you choose one.
                </p>
              )}
              {scopeState.rootHandle && (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      type="text"
                      data-testid="files-search-input"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search filename or text (Hindi/English)"
                      className="min-w-[170px] flex-1 rounded border border-line bg-surface px-2 py-1 text-xs text-ink"
                    />
                    <label className="flex items-center gap-1 text-[11px] text-soft">
                      <input
                        type="checkbox"
                        checked={searchContent}
                        onChange={(e) => setSearchContent(e.target.checked)}
                        className="accent-accent"
                      />
                      Content
                    </label>
                    <button
                      type="button"
                      data-testid="files-search-btn"
                      disabled={scopeState.busy}
                      onClick={() => void service.searchFiles({ query, searchContent })}
                      className="rounded border border-line bg-surface px-2 py-1 font-medium text-ink hover:bg-raised"
                    >
                      Search
                    </button>
                    <button
                      type="button"
                      data-testid="files-last7-btn"
                      disabled={scopeState.busy}
                      onClick={() => void service.searchFiles({ daysBack: 7 })}
                      className="rounded border border-line bg-surface px-2 py-1 font-medium text-ink hover:bg-raised"
                    >
                      Last 7d
                    </button>
                    <button
                      type="button"
                      data-testid="files-duplicates-btn"
                      disabled={scopeState.busy}
                      onClick={() => void service.findDuplicates(false)}
                      className="rounded border border-line bg-surface px-2 py-1 font-medium text-ink hover:bg-raised"
                    >
                      Duplicates
                    </button>
                    <button
                      type="button"
                      data-testid="files-preview-organize-btn"
                      disabled={scopeState.busy}
                      onClick={() => void service.previewOrganize('.pdf', false)}
                      className="rounded border border-accent/60 bg-action/20 px-2 py-1 font-semibold text-accent hover:bg-action/30"
                    >
                      BCA PDF Preview
                    </button>
                    {scopeState.lastUndoId && (
                      <button
                        type="button"
                        data-testid="files-undo-btn"
                        disabled={scopeState.busy}
                        onClick={() => void service.undoLast()}
                        className="rounded border border-amber-400/50 bg-surface px-2 py-1 font-semibold text-amber-300"
                      >
                        Undo last
                      </button>
                    )}
                  </div>

                  {/* Guided batch operation builder (p10_preview_batch) */}
                  <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-2.5">
                    <strong className="text-[11px] text-ink">Guided File Operations (Preview First)</strong>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <select
                        data-testid="files-batch-kind"
                        aria-label="Operation type"
                        value={batchKind}
                        onChange={(e) => setBatchKind(e.target.value as BatchKind)}
                        className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                      >
                        <option value="create_folder">New folder</option>
                        <option value="copy">Copy file</option>
                        <option value="move">Move file</option>
                        <option value="rename">Rename file</option>
                        <option value="bulk_rename">Bulk rename</option>
                        <option value="backup">Backup copy</option>
                        <option value="zip">Create ZIP</option>
                        <option value="extract_zip">Extract ZIP</option>
                        <option value="recycle" disabled={!scopeState.recycleAvailable}>
                          Recycle Bin {scopeState.recycleAvailable ? '(recoverable)' : '(unavailable)'}
                        </option>
                      </select>

                      {batchKind !== 'create_folder' && batchKind !== 'bulk_rename' && batchKind !== 'zip' && (
                        <input
                          type="text"
                          data-testid="files-batch-src"
                          value={batchSrc}
                          onChange={(e) => setBatchSrc(e.target.value)}
                          placeholder="Source relative path (e.g. notes.txt)"
                          className="min-w-[150px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                        />
                      )}

                      {(batchKind === 'bulk_rename' || batchKind === 'zip') && (
                        <input
                          type="text"
                          data-testid="files-batch-sources"
                          value={bulkSources}
                          onChange={(e) => setBulkSources(e.target.value)}
                          placeholder="Comma-separated paths (a.txt, b.txt)"
                          className="min-w-[160px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                        />
                      )}

                      {batchKind === 'bulk_rename' && (
                        <input
                          type="text"
                          data-testid="files-batch-prefix"
                          value={bulkPrefix}
                          onChange={(e) => setBulkPrefix(e.target.value)}
                          placeholder="Prefix"
                          className="w-28 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                        />
                      )}

                      {batchKind !== 'bulk_rename' && batchKind !== 'recycle' && (
                        <input
                          type="text"
                          data-testid="files-batch-dest"
                          value={batchDest}
                          onChange={(e) => setBatchDest(e.target.value)}
                          placeholder={
                            batchKind === 'create_folder'
                              ? 'New folder name'
                              : batchKind === 'zip'
                                ? 'Archive name (e.g. archive.zip)'
                                : batchKind === 'extract_zip'
                                  ? 'Target folder (e.g. unzipped)'
                                  : 'Destination relative path'
                          }
                          className="min-w-[150px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                        />
                      )}

                      <button
                        type="button"
                        data-testid="files-batch-preview-btn"
                        disabled={scopeState.busy}
                        onClick={() => void handleBuildBatchPreview()}
                        className="rounded border border-accent/60 bg-action/20 px-2 py-1 text-[11px] font-semibold text-accent hover:bg-action/30"
                      >
                        Preview action
                      </button>
                    </div>
                  </div>

                  {/* Immutable Preview Card */}
                  {scopeState.plan && (
                    <div
                      data-testid="files-preview-card"
                      className="flex flex-col gap-2 rounded-lg border border-accent/50 bg-surface p-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-ink">
                          Preview ({scopeState.plan.operations.length} op(s), {scopeState.plan.uncertain.length} uncertain, {scopeState.plan.conflicts.length} conflict(s))
                        </strong>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            data-testid="files-dismiss-preview-btn"
                            onClick={() => service.dismissPreview()}
                            className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] text-soft"
                          >
                            Dismiss preview
                          </button>
                          <button
                            type="button"
                            data-testid="files-approve-plan-btn"
                            disabled={
                              scopeState.busy ||
                              scopeState.selectedOps.size === 0 ||
                              scopeState.plan.low_disk
                            }
                            onClick={() => void service.applySelectedPlan()}
                            className="rounded bg-action px-2.5 py-0.5 text-[11px] font-semibold text-white disabled:opacity-50"
                          >
                            Approve &amp; Apply ({scopeState.selectedOps.size})
                          </button>
                        </div>
                      </div>
                      {scopeState.plan.low_disk && (
                        <p className="text-[11px] text-rose-300">Low disk space detected — apply disabled.</p>
                      )}
                      {scopeState.plan.estimated_bytes > 0 && (
                        <p className="text-[11px] text-soft">
                          Estimated size: {scopeState.plan.estimated_bytes} bytes
                        </p>
                      )}
                      <ul className="max-h-36 space-y-1 overflow-auto text-[11px]">
                        {scopeState.plan.operations.map((op) => (
                          <li key={op.op_id} className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              data-testid={`files-plan-op-${op.op_id}`}
                              checked={scopeState.selectedOps.has(op.op_id)}
                              onChange={(e) => service.toggleOpSelection(op.op_id, e.target.checked)}
                              className="accent-accent"
                            />
                            <span className="truncate text-ink">
                              <span className="uppercase text-soft">[{op.type}]</span>{' '}
                              {op.from ? `${Array.isArray(op.from) ? op.from.join(', ') : op.from} → ` : ''}
                              <strong>{op.to}</strong> ({op.size_bytes} B)
                            </span>
                          </li>
                        ))}
                      </ul>
                      {scopeState.plan.conflicts.length > 0 && (
                        <div className="text-[11px] text-amber-300">
                          Conflicts:{' '}
                          {scopeState.plan.conflicts
                            .map((c) => `${c.from || c.to || ''}: ${c.reason || 'conflict'}`)
                            .join(' | ')}
                        </div>
                      )}
                      {scopeState.plan.uncertain.length > 0 && (
                        <div className="text-[11px] text-soft">
                          Untouched (uncertain):{' '}
                          {scopeState.plan.uncertain
                            .map((u) => `${u.rel_path || ''} (${u.reason || ''})`)
                            .join(', ')}
                        </div>
                      )}
                    </div>
                  )}

                  {scopeState.files.length > 0 && (
                    <ul
                      data-testid="files-results-list"
                      className="max-h-32 space-y-0.5 overflow-auto rounded border border-line bg-surface p-2 text-[11px]"
                    >
                      {scopeState.files.map((f) => (
                        <li key={f.rel_path} className="flex justify-between gap-2">
                          <span className="truncate text-ink">{f.rel_path}</span>
                          <span className="shrink-0 text-soft">
                            {f.matched_by || ''} · {f.size_bytes} B
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {scopeState.dups.length > 0 && (
                    <ul
                      data-testid="files-dups-list"
                      className="max-h-32 space-y-1 overflow-auto rounded border border-line bg-surface p-2 text-[11px]"
                    >
                      {scopeState.dups.map((g) => (
                        <li key={g.sha256}>
                          <strong className="text-accent">Exact duplicate ({g.files.length} files):</strong>{' '}
                          <span className="text-ink">{g.files.join(', ')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          )}

          {/* IMAGES & PDF TAB */}
          {tab === 'images' && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
              {!scopeState.rootHandle ? (
                <p className="text-[11px] text-soft">Pick a folder first to edit images or build ordered PDFs.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-ink">Image Editing (Originals Always Preserved)</strong>
                    <button
                      type="button"
                      data-testid="images-refresh-btn"
                      onClick={() => void service.refreshImages()}
                      className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] hover:bg-raised"
                    >
                      Refresh images ({scopeState.images.length})
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      data-testid="images-select-src"
                      aria-label="Source image"
                      value={selectedImg}
                      onChange={(e) => {
                        setSelectedImg(e.target.value);
                        if (e.target.value && !imgOut) {
                          setImgOut(`edited_${e.target.value.split('/').pop()}`);
                        }
                      }}
                      className="min-w-[160px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                    >
                      <option value="">Select image in folder…</option>
                      {scopeState.images.map((im) => (
                        <option key={im.rel_path} value={im.rel_path}>
                          {im.rel_path} ({im.width}×{im.height}, {im.size_bytes} B)
                        </option>
                      ))}
                    </select>
                    <select
                      data-testid="images-select-action"
                      aria-label="Image action"
                      value={imgAction}
                      onChange={(e) => setImgAction(e.target.value as typeof imgAction)}
                      className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                    >
                      <option value="inspect">Inspect</option>
                      <option value="resize">Resize</option>
                      <option value="crop">Crop</option>
                      <option value="compress">Compress</option>
                      <option value="convert">Convert PNG/JPEG/WEBP</option>
                    </select>
                  </div>

                  {imgAction !== 'inspect' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        data-testid="images-out-input"
                        value={imgOut}
                        onChange={(e) => setImgOut(e.target.value)}
                        placeholder="Output path (e.g. out.webp or out.jpg)"
                        className="min-w-[160px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                      />
                      <input
                        type="number"
                        aria-label="Quality"
                        value={imgQuality}
                        onChange={(e) => setImgQuality(e.target.value)}
                        placeholder="Q"
                        className="w-16 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                      />
                      <input
                        type="number"
                        data-testid="images-target-kb"
                        aria-label="Target KB"
                        value={imgTargetKb}
                        onChange={(e) => setImgTargetKb(e.target.value)}
                        placeholder="Target KB"
                        className="w-24 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                      />
                    </div>
                  )}

                  {imgAction === 'resize' && (
                    <div className="flex gap-1.5">
                      <input
                        type="number"
                        aria-label="Width"
                        value={imgWidth}
                        onChange={(e) => setImgWidth(e.target.value)}
                        placeholder="Width"
                        className="w-24 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                      />
                      <input
                        type="number"
                        aria-label="Height"
                        value={imgHeight}
                        onChange={(e) => setImgHeight(e.target.value)}
                        placeholder="Height"
                        className="w-24 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                      />
                    </div>
                  )}

                  {imgAction === 'crop' && (
                    <div className="flex flex-wrap gap-1.5">
                      {(['left', 'top', 'right', 'bottom'] as const).map((k) => (
                        <input
                          key={k}
                          type="number"
                          aria-label={`Crop ${k}`}
                          value={imgCrop[k]}
                          onChange={(e) => setImgCrop({ ...imgCrop, [k]: e.target.value })}
                          placeholder={k}
                          className="w-20 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                        />
                      ))}
                    </div>
                  )}

                  <button
                    type="button"
                    data-testid="images-run-btn"
                    disabled={scopeState.busy || !selectedImg || (imgAction !== 'inspect' && !imgOut.trim())}
                    onClick={() => void handleRunImageAction()}
                    className="self-start rounded bg-action px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                  >
                    Run image {imgAction}
                  </button>

                  {imgPreviewUrl && (
                    <img
                      src={imgPreviewUrl}
                      alt="Image preview"
                      className="max-h-28 self-start rounded border border-line object-contain"
                    />
                  )}
                  {imgResult && (
                    <pre data-testid="images-result" className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 text-[11px] text-soft">
                      {JSON.stringify(
                        {
                          ok: imgResult.ok,
                          format: imgResult.format,
                          dimensions: imgResult.width ? `${imgResult.width}x${imgResult.height}` : undefined,
                          original_bytes: imgResult.original_bytes,
                          output_bytes: imgResult.output_bytes,
                          target_met: imgResult.target_met,
                          target_note: imgResult.target_note,
                          output: imgResult.output,
                          error: imgResult.error,
                        },
                        null,
                        2
                      )}
                    </pre>
                  )}

                  {/* Ordered Images to PDF */}
                  <div className="mt-1 flex flex-col gap-1.5 border-t border-line pt-2">
                    <strong className="text-ink">Ordered Images to PDF</strong>
                    <div className="flex flex-wrap gap-1">
                      {scopeState.images.map((im) => {
                        const included = pdfOrder.includes(im.rel_path);
                        return (
                          <button
                            key={im.rel_path}
                            type="button"
                            onClick={() =>
                              setPdfOrder((prev) =>
                                included ? prev.filter((p) => p !== im.rel_path) : [...prev, im.rel_path]
                              )
                            }
                            className={`rounded border px-2 py-0.5 text-[11px] ${
                              included ? 'border-accent bg-action/20 text-accent' : 'border-line bg-inset text-soft'
                            }`}
                          >
                            {included ? '✓ ' : '+ '}
                            {im.name}
                          </button>
                        );
                      })}
                    </div>
                    {pdfOrder.length > 0 && (
                      <ol className="space-y-1 text-[11px]">
                        {pdfOrder.map((rel, idx) => (
                          <li key={rel} className="flex items-center justify-between gap-2 rounded bg-inset px-2 py-1">
                            <span className="truncate text-ink">
                              Page {idx + 1}: {rel}
                            </span>
                            <span className="flex gap-1">
                              <button type="button" onClick={() => movePdfItem(idx, -1)} className="rounded border border-line px-1.5">↑</button>
                              <button type="button" onClick={() => movePdfItem(idx, 1)} className="rounded border border-line px-1.5">↓</button>
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        data-testid="pdf-out-input"
                        value={pdfOutName}
                        onChange={(e) => setPdfOutName(e.target.value)}
                        placeholder="Output PDF name"
                        className="min-w-[160px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                      />
                      <button
                        type="button"
                        data-testid="images-to-pdf-btn"
                        disabled={scopeState.busy || pdfOrder.length === 0 || !pdfOutName.trim()}
                        onClick={() => void handleCreatePdf()}
                        className="rounded bg-action px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                      >
                        Create PDF ({pdfOrder.length})
                      </button>
                    </div>
                    {pdfResult && (
                      <pre data-testid="pdf-result" className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 text-[11px] text-soft">
                        {JSON.stringify(pdfResult, null, 2)}
                      </pre>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* OFFLINE OCR TAB */}
          {tab === 'ocr' && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-ink">Offline Local OCR (Zero Cloud Fallback)</strong>
                <button
                  type="button"
                  onClick={() => void service.refreshOcrStatus()}
                  className="rounded border border-line bg-inset px-2 py-0.5 text-[11px]"
                >
                  Recheck engine
                </button>
              </div>
              {ocrStatus && (
                <div data-testid="ocr-status-badges" className="flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded bg-inset px-2 py-0.5 text-ink">
                    Engine: <strong>{ocrStatus.active_engine}</strong>
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 ${
                      ocrStatus.english_supported ? 'bg-emerald-900/40 text-emerald-300' : 'bg-rose-900/40 text-rose-300'
                    }`}
                  >
                    English: {ocrStatus.english_supported ? 'Ready' : 'Unavailable'}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 ${
                      ocrStatus.hindi_supported ? 'bg-emerald-900/40 text-emerald-300' : 'bg-amber-900/40 text-amber-300'
                    }`}
                  >
                    Hindi: {ocrStatus.hindi_supported ? 'Ready' : 'Pack Missing'}
                  </span>
                </div>
              )}
              {ocrStatus?.missing_reasons?.hi && (
                <div className="space-y-1 text-[11px] text-amber-300">
                  <p>{ocrStatus.missing_reasons.hi}</p>
                  {((ocrStatus as unknown as { setup_instructions?: { hi?: string } }).setup_instructions?.hi) && (
                    <p className="rounded bg-inset p-1.5 text-[10px] text-soft">
                      {(ocrStatus as unknown as { setup_instructions?: { hi?: string } }).setup_instructions?.hi}
                    </p>
                  )}
                </div>
              )}

              {scopeState.rootHandle ? (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      data-testid="ocr-select-img"
                      aria-label="OCR image"
                      value={ocrImg}
                      onChange={(e) => setOcrImg(e.target.value)}
                      className="min-w-[160px] flex-1 rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                    >
                      <option value="">Select image for OCR…</option>
                      {scopeState.images.map((im) => (
                        <option key={im.rel_path} value={im.rel_path}>
                          {im.rel_path}
                        </option>
                      ))}
                    </select>
                    <select
                      data-testid="ocr-select-lang"
                      aria-label="OCR language"
                      value={ocrLang}
                      onChange={(e) => setOcrLang(e.target.value as typeof ocrLang)}
                      className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                    >
                      <option value="en">English (offline)</option>
                      <option value="hi">Hindi (offline)</option>
                      <option value="en+hi">English + Hindi</option>
                    </select>
                    <button
                      type="button"
                      data-testid="ocr-run-btn"
                      disabled={scopeState.busy || !ocrImg}
                      onClick={() => void handleRunOcr()}
                      className="rounded bg-action px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                    >
                      Run OCR
                    </button>
                  </div>
                  {ocrMeta && (
                    <p data-testid="ocr-meta" className="text-[11px] text-accent">
                      {ocrMeta}
                    </p>
                  )}
                  <textarea
                    data-testid="ocr-output-text"
                    rows={4}
                    value={ocrText}
                    onChange={(e) => setOcrText(e.target.value)}
                    placeholder="Extracted offline OCR text will appear here (editable)…"
                    className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
                  />
                </>
              ) : (
                <p className="text-[11px] text-soft">Pick a folder to select an image for offline OCR.</p>
              )}
            </div>
          )}

          {/* CLIPBOARD TAB */}
          {tab === 'clipboard' && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">One-shot Smart Clipboard (Local only, no background watcher)</span>
                <span className="rounded bg-inset px-2 py-0.5 text-[10px] text-soft">
                  Remote AI explain/translate OFF by default
                </span>
              </div>
              <textarea
                data-testid="clipboard-text-input"
                rows={3}
                value={clipText}
                onChange={(e) => setClipText(e.target.value)}
                placeholder="Paste text/JSON to validate, format, summarize, or secret-check locally…"
                className="rounded border border-line bg-inset px-2 py-1 text-[11px] text-ink"
              />
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => void handleClipAction('validate_json')} className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] hover:bg-raised">Validate JSON (Local)</button>
                <button type="button" onClick={() => void handleClipAction('format_json')} className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] hover:bg-raised">Format JSON (Local)</button>
                <button type="button" onClick={() => void handleClipAction('summarize')} className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] hover:bg-raised">Summarize (Local)</button>
                <button type="button" onClick={() => void handleClipAction('secret_check')} className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] hover:bg-raised">Secret check (Local)</button>
                <button type="button" onClick={() => void handleClipAction('explain')} className="rounded border border-amber-400/40 bg-inset px-2 py-0.5 text-[11px] text-amber-300">Explain (Remote opt-in)</button>
                <button type="button" onClick={() => void handleClipAction('translate')} className="rounded border border-amber-400/40 bg-inset px-2 py-0.5 text-[11px] text-amber-300">Translate (Remote opt-in)</button>
              </div>
              {clipResult && (
                <div className="flex flex-col gap-1">
                  <pre data-testid="clipboard-result" className="max-h-24 overflow-auto whitespace-pre-wrap rounded bg-inset p-2 text-[11px] text-soft">
                    {clipResult}
                  </pre>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      data-testid="clipboard-copy-btn"
                      onClick={() => void handleCopyResult()}
                      className="rounded border border-line bg-inset px-2 py-0.5 text-[11px] hover:bg-raised"
                    >
                      Copy result
                    </button>
                    {clipCopiedNote && <span className="text-[11px] text-accent">{clipCopiedNote}</span>}
                  </div>
                </div>
              )}
            </div>
          )}

          {scopeState.statusMsg && (
            <p role="status" data-testid="files-status-msg" className="text-[11px] text-accent">
              {scopeState.statusMsg}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
