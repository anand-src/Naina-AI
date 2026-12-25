import { useState } from 'react';
import type { AvatarCatalogState, AvatarLibraryItem } from '../../electron/types';
import { desktopBridge } from '../desktop/desktopBridge';

interface AvatarLibrarySectionProps {
  catalog: AvatarCatalogState | null;
  previewAvatarId: string | null;
  portraitAvailable: boolean;
  avatar3dAvailable: boolean;
  onCatalogChange: (next: AvatarCatalogState) => void;
  onPreviewAvatar: (id: string | null) => void;
  onRestoreDefault: () => void;
}

function rigLabel(item: AvatarLibraryItem): string {
  if (item.kind === 'voiceorb') return 'Cleared built-in orb';
  if (item.kind === '2d') return '2D layered canvas (3 PNGs)';
  if (item.rigMode === 'full_naina_rig') {
    return `3D Full Facial Rig (${item.validation.morphTargetCount} morphs, ${item.validation.clipNames.length} clips)`;
  }
  return `3D Limited Fallback (${item.validation.triangles} tris)`;
}

export function AvatarLibrarySection({
  catalog,
  previewAvatarId,
  portraitAvailable,
  avatar3dAvailable,
  onCatalogChange,
  onPreviewAvatar,
  onRestoreDefault,
}: AvatarLibrarySectionProps) {
  const hasDesktopAvatars = desktopBridge.hasDesktopAvatars();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  if (!hasDesktopAvatars) {
    return null;
  }

  const items = catalog?.items ?? [];
  const activeItem = items.find((i) => i.active) ?? items[0] ?? null;

  const handleImport2d = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await desktopBridge.avatar.import2d();
      onCatalogChange(res.catalog);
      if (res.ok && res.item) {
        onPreviewAvatar(null);
        setNotice(`Imported and activated "${res.item.name}".`);
      } else if (!res.canceled) {
        setError(res.error || 'Could not import 2D character set.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleImport3d = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await desktopBridge.avatar.import3d();
      onCatalogChange(res.catalog);
      if (res.ok && res.item) {
        onPreviewAvatar(null);
        setNotice(
          res.item.rigMode === 'full_naina_rig'
            ? `Imported and activated "${res.item.name}" with full facial animation rig.`
            : `Imported "${res.item.name}" in graceful fallback mode (missing full Naina facial morphs).`
        );
      } else if (!res.canceled) {
        setError(res.error || 'Could not import 3D GLB character.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (id: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await desktopBridge.avatar.activate(id);
      onCatalogChange(res.catalog);
      onPreviewAvatar(null);
      if (!res.ok) {
        setError(res.error || 'Failed to activate character.');
      } else if (id === 'voiceorb') {
        onRestoreDefault();
        setNotice('Activated VoiceOrb default avatar.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await desktopBridge.avatar.remove(id);
      onCatalogChange(res.catalog);
      if (previewAvatarId === id) onPreviewAvatar(null);
      if (res.ok) setNotice('Imported character removed from local library.');
      else setError(res.error || 'Could not remove character.');
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await desktopBridge.avatar.restoreDefault();
      onCatalogChange(res.catalog);
      onPreviewAvatar(null);
      onRestoreDefault();
      setNotice('Restored VoiceOrb default avatar.');
    } finally {
      setBusy(false);
    }
  };

  const handleCommitRename = async (id: string) => {
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    setBusy(true);
    setError(null);
    try {
      const res = await desktopBridge.avatar.rename(id, trimmed);
      onCatalogChange(res.catalog);
      if (res.ok) {
        setEditingId(null);
        setNameDraft('');
      } else {
        setError(res.error || 'Could not rename character.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="avatar-library-panel"
      className="flex flex-col gap-2.5 rounded-lg border border-line bg-surface p-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-ink">Avatar Library (Local Only)</h4>
          <p className="text-[11px] text-soft">
            Current:{' '}
            <strong data-testid="avatar-current-indicator" className="text-ink">
              {activeItem?.name || (portraitAvailable || avatar3dAvailable ? 'Workspace Classic' : 'VoiceOrb')}
            </strong>
            {previewAvatarId && ' · Previewing'}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            data-testid="avatar-import-2d-btn"
            disabled={busy}
            onClick={() => void handleImport2d()}
            className="rounded-lg border border-line bg-inset px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised disabled:opacity-50"
          >
            Import 2D Naina
          </button>
          <button
            type="button"
            data-testid="avatar-import-3d-btn"
            disabled={busy}
            onClick={() => void handleImport3d()}
            className="rounded-lg bg-action px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-50"
          >
            Import 3D GLB
          </button>
          <button
            type="button"
            data-testid="avatar-restore-default-btn"
            disabled={busy}
            onClick={() => void handleRestore()}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-raised disabled:opacity-50"
          >
            Restore default
          </button>
        </div>
      </div>

      {(catalog?.fallbackReason || error) && (
        <p data-testid="avatar-library-error" role="status" className="text-xs text-amber-300">
          {error || catalog?.fallbackReason}
        </p>
      )}
      {notice && (
        <p data-testid="avatar-library-notice" role="status" className="text-xs text-accent">
          {notice}
        </p>
      )}

      <ul className="flex flex-col gap-1.5">
        {items.map((item) => {
          const isPreviewing = previewAvatarId === item.id;
          const isEditing = editingId === item.id;
          return (
            <li
              key={item.id}
              data-testid={`avatar-item-${item.id}`}
              data-avatar-kind={item.kind}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-inset px-2.5 py-2"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {item.thumbnailDataUrl ? (
                  <img
                    src={item.thumbnailDataUrl}
                    alt={`${item.name} thumbnail`}
                    className="h-10 w-10 shrink-0 rounded-lg border border-line object-cover"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-[10px] font-bold uppercase text-accent"
                  >
                    {item.kind === 'voiceorb' ? 'ORB' : item.kind}
                  </div>
                )}

                <div className="min-w-0">
                  {isEditing ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        className="h-7 rounded border border-line bg-surface px-2 text-xs text-ink"
                        aria-label="Character name"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCommitRename(item.id)}
                        className="rounded bg-action px-2 py-0.5 text-[11px] text-white"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded border border-line px-1.5 py-0.5 text-[11px] text-soft"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-ink">{item.name}</span>
                      {item.active && (
                        <span
                          data-testid={`avatar-active-badge-${item.id}`}
                          className="rounded-full bg-action/20 px-2 py-0.5 text-[10px] font-semibold text-accent"
                        >
                          Active
                        </span>
                      )}
                      {isPreviewing && (
                        <span className="rounded-full border border-line bg-surface px-2 py-0.5 text-[10px] text-ink">
                          Preview
                        </span>
                      )}
                      {item.missingAssets && (
                        <span className="rounded-full border border-amber-400/40 px-2 py-0.5 text-[10px] text-amber-300">
                          Missing files
                        </span>
                      )}
                    </div>
                  )}
                  <p className="truncate text-[11px] text-soft">{rigLabel(item)}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  data-testid={`avatar-preview-btn-${item.id}`}
                  disabled={busy || item.missingAssets}
                  onClick={() => onPreviewAvatar(isPreviewing ? null : item.id)}
                  className="rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:bg-raised disabled:opacity-50"
                >
                  {isPreviewing ? 'Stop preview' : 'Preview'}
                </button>
                {!item.active && (
                  <button
                    type="button"
                    data-testid={`avatar-activate-btn-${item.id}`}
                    disabled={busy || item.missingAssets}
                    onClick={() => void handleActivate(item.id)}
                    className="rounded bg-action px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                  >
                    Activate
                  </button>
                )}
                {!item.builtin && !isEditing && (
                  <>
                    <button
                      type="button"
                      data-testid={`avatar-rename-btn-${item.id}`}
                      disabled={busy}
                      onClick={() => {
                        setEditingId(item.id);
                        setNameDraft(item.name);
                      }}
                      className="rounded border border-line bg-surface px-2 py-1 text-[11px] text-ink hover:bg-raised"
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      data-testid={`avatar-remove-btn-${item.id}`}
                      disabled={busy}
                      onClick={() => void handleRemove(item.id)}
                      className="rounded border border-line bg-surface px-2 py-1 text-[11px] text-rose-300 hover:bg-raised"
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <p className="text-[11px] text-soft">
        Imported assets are stored locally in your desktop app data folder, validated before activation, and never uploaded.
      </p>
    </div>
  );
}
