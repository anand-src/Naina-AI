import { memo, useEffect, useRef, useState } from 'react';
import type { CaptionEntry } from '../types';

const DEFAULT_VISIBLE_CAPTIONS = 140;

function CaptionArt() {
  return (
    <svg width="108" height="78" viewBox="0 0 108 78" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="bubble" x2=".8" y2="1">
          <stop stopColor="#bdafff" stopOpacity=".45" />
          <stop offset="1" stopColor="#6c56b6" stopOpacity=".3" />
        </linearGradient>
      </defs>
      <g strokeWidth="1.6" strokeLinejoin="round">
        <path d="M58 31h16a12 12 0 0 1 12 12v7a11 11 0 0 1-5 9v9l-12-7H58a12 12 0 0 1-12-12v-6a12 12 0 0 1 12-12Z" fill="#302949" stroke="#7869ad"/>
        <path d="M34 14h22a14 14 0 0 1 14 14v9a14 14 0 0 1-14 14H41l-14 9v-11q-7-4-7-12v-9a14 14 0 0 1 14-14Z" stroke="#baabfb" fill="url(#bubble)"/>
      </g>
      <g fill="#deceff">
        <circle cx="35" cy="33" r="2.6"/><circle cx="45" cy="33" r="2.6"/><circle cx="55" cy="33" r="2.6"/>
        <path d="M83 5q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11M11 39q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7" />
        <circle cx="99" cy="34" r="1.5"/><circle cx="24" cy="8" r="1.5"/>
      </g>
    </svg>
  );
}

interface CaptionsProps {
  enabled: boolean;
  locked: boolean;
  entries: CaptionEntry[];
  onClear: () => void;
  onToggle: () => void;
  onOpenNote?: (memoryId: string, mode: 'obsidian' | 'reveal') => void;
  onUndoSave?: (undoToken?: string | null) => void;
  onRetry?: (text: string) => void;
}

const CaptionRow = memo(function CaptionRow({
  entry,
  onOpenNote,
  onUndoSave,
  onRetry,
}: {
  entry: CaptionEntry;
  onOpenNote?: (memoryId: string, mode: 'obsidian' | 'reveal') => void;
  onUndoSave?: (undoToken?: string | null) => void;
  onRetry?: (text: string) => void;
}) {
  const [sourceOpen, setSourceOpen] = useState(false);

  return (
    <li data-speaker={entry.speaker} data-kind={entry.kind || 'chat'}>
      <b>{entry.speaker === 'naina' ? 'Naina' : 'You'}</b>
      <p>{entry.text}</p>
      <time>{new Date(entry.timestamp).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</time>

      {entry.speaker === 'naina' && entry.localVoiceNote && (
        <div className="mt-1 text-[10px] text-soft" data-testid="caption-local-voice-note">
          {entry.localVoiceNote}
        </div>
      )}

      {entry.speaker === 'naina' && (entry.saveReceipt || entry.sourceMeta || entry.retryText) && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
          {entry.saveReceipt && (
            <>
              <span
                data-testid="caption-saved-pill"
                className="rounded-full border border-accent/50 bg-inset px-2 py-0 text-[10px] font-medium text-ink"
              >
                Saved
              </span>
              {entry.saveReceipt.undoToken && onUndoSave && (
                <button
                  type="button"
                  data-testid="caption-undo-btn"
                  onClick={() => onUndoSave(entry.saveReceipt?.undoToken)}
                  className="rounded border border-accent bg-surface px-1.5 py-0 text-[10px] font-medium text-ink"
                >
                  Undo
                </button>
              )}
            </>
          )}

          {entry.sourceMeta && (
            <button
              type="button"
              data-testid="caption-source-toggle"
              aria-expanded={sourceOpen}
              onClick={() => setSourceOpen((v) => !v)}
              className="text-[10px] font-medium text-accent underline"
            >
              {sourceOpen ? 'Hide source' : 'Source'}
            </button>
          )}

          {entry.retryText && onRetry && (
            <button
              type="button"
              data-testid="caption-retry-btn"
              onClick={() => onRetry(entry.retryText!)}
              className="rounded border border-accent bg-surface px-2 py-0.5 text-[10px] font-semibold text-ink"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {sourceOpen && entry.sourceMeta && (
        <div
          data-testid="caption-source-details"
          className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-inset px-2 py-1 text-[10px] text-soft"
        >
          <span>
            {entry.sourceMeta.label}
            {entry.sourceMeta.date ? ` · ${entry.sourceMeta.date}` : ''}
          </span>
          {entry.sourceMeta.canOpenNote && entry.sourceMeta.memoryId && onOpenNote && (
            <span className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="caption-open-note-btn"
                onClick={() => onOpenNote(entry.sourceMeta!.memoryId!, 'obsidian')}
                className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink"
              >
                Open note
              </button>
              <button
                type="button"
                data-testid="caption-reveal-note-btn"
                onClick={() => onOpenNote(entry.sourceMeta!.memoryId!, 'reveal')}
                className="rounded border border-line bg-surface px-1.5 py-0.5 text-[10px] text-ink"
              >
                Reveal
              </button>
            </span>
          )}
        </div>
      )}
    </li>
  );
});

export const Captions = memo(function Captions({
  enabled,
  locked,
  entries,
  onClear,
  onToggle,
  onOpenNote,
  onUndoSave,
  onRetry,
}: CaptionsProps) {
  const list = useRef<HTMLUListElement>(null);
  const follow = useRef(true);
  const [showAll, setShowAll] = useState(false);
  const last = entries.at(-1);
  useEffect(() => {
    if (!last) follow.current = true;
    if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last, enabled]);
  const hiddenCount = !showAll && entries.length > DEFAULT_VISIBLE_CAPTIONS ? entries.length - DEFAULT_VISIBLE_CAPTIONS : 0;
  const visibleEntries = hiddenCount > 0 ? entries.slice(-DEFAULT_VISIBLE_CAPTIONS) : entries;
  return (
    <section className="captions" aria-label="Live captions">
      <div className="section-title">
        <h2>Live captions</h2>
        {entries.length > 0 && <button className="clear" type="button" onClick={onClear}>Clear</button>}
        <button type="button" role="switch" className="switch" aria-label="Live captions"
          title={locked ? 'End the session to change captions' : 'Live captions'}
          aria-checked={enabled} disabled={locked} onClick={onToggle} />
      </div>
      {enabled && entries.length ? (
        <ul ref={list} role="log" className="transcript" data-testid="captions-list"
          onScroll={e => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
          }}>
          {hiddenCount > 0 && (
            <li className="text-center">
              <button
                type="button"
                data-testid="captions-show-earlier-btn"
                onClick={() => setShowAll(true)}
                className="rounded border border-line bg-inset px-2.5 py-0.5 text-[10px] text-soft hover:text-ink"
              >
                Show {hiddenCount} earlier messages
              </button>
            </li>
          )}
          {visibleEntries.map(entry => (
            <CaptionRow
              key={entry.id}
              entry={entry}
              onOpenNote={onOpenNote}
              onUndoSave={onUndoSave}
              onRetry={onRetry}
            />
          ))}
        </ul>
      ) : (
        <div className="empty-captions">
          <CaptionArt/>
          <p>{enabled ? 'Your conversation will appear here' : 'Live captions are off'}</p>
          {enabled && <small>Captions are kept only for this session.</small>}
        </div>
      )}
    </section>
  );
});
