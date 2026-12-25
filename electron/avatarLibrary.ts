import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AvatarCatalogState, AvatarLibraryItem } from './types.js';
import { validateGlbFile, validatePngFile } from './glbValidator.js';

export const BUILTIN_VOICEORB_ID = 'voiceorb';

export type ThumbnailMaker = (pngPath: string) => string | null;

interface StoredCatalogFile {
  v: 1;
  activeId: string;
  items: AvatarLibraryItem[];
}

function sanitizeDisplayName(raw: string | undefined, fallback: string): string {
  const cleaned = typeof raw === 'string' ? raw.replace(/[\r\n\t]+/g, ' ').trim() : '';
  if (!cleaned) return fallback;
  return cleaned.slice(0, 60);
}

function builtInVoiceOrbItem(active: boolean): AvatarLibraryItem {
  return {
    id: BUILTIN_VOICEORB_ID,
    kind: 'voiceorb',
    name: 'VoiceOrb (Cleared Default)',
    builtin: true,
    active,
    createdAt: 0,
    rigMode: 'voiceorb',
    validation: {
      triangles: 0,
      textureCount: 0,
      morphTargetCount: 0,
      boneCount: 0,
      hasFullNainaRig: false,
      clipNames: [],
      layers: [],
    },
    missingAssets: false,
    thumbnailDataUrl: null,
  };
}

/**
 * Per-user desktop avatar storage strictly contained inside <userData>/avatars/.
 * Never relies on the development workspace after import and fails safely to VoiceOrb
 * if imported files are deleted or corrupted.
 */
export class AvatarLibraryStore {
  private readonly userDataDir: string;
  private readonly avatarsDir: string;
  private readonly catalogPath: string;
  private readonly thumbnailMaker: ThumbnailMaker | null;
  private lastFallbackReason: string | null = null;

  constructor(options: {
    userDataDir: string;
    thumbnailMaker?: ThumbnailMaker | null;
  }) {
    this.userDataDir = path.resolve(options.userDataDir);
    this.avatarsDir = path.join(this.userDataDir, 'avatars');
    this.catalogPath = path.join(this.avatarsDir, 'catalog.json');
    this.thumbnailMaker = options.thumbnailMaker ?? null;
  }

  getAvatarsDir(): string {
    return this.avatarsDir;
  }

  private resolveSafeEntryDir(id: string): string {
    if (!/^[a-z0-9_-]{3,64}$/i.test(id)) {
      throw new Error('Invalid avatar identifier.');
    }
    const resolved = path.resolve(this.avatarsDir, id);
    const parent = path.resolve(this.avatarsDir);
    if (!resolved.startsWith(parent + path.sep)) {
      throw new Error('Avatar path traversal rejected.');
    }
    return resolved;
  }

  private resolveRequiredFilesForItem(item: AvatarLibraryItem): string[] {
    if (item.kind === '2d') {
      return ['naina.png', 'naina-hands.png', 'naina-room.png'];
    }
    if (item.kind === '3d') {
      return ['model.glb'];
    }
    return [];
  }

  private checkItemAssetsPresent(item: AvatarLibraryItem): boolean {
    if (item.builtin || item.kind === 'voiceorb') return true;
    try {
      const dir = this.resolveSafeEntryDir(item.id);
      const reqFiles = this.resolveRequiredFilesForItem(item);
      return reqFiles.every((fname) => {
        const full = path.join(dir, fname);
        return fs.existsSync(full) && fs.statSync(full).size > 20;
      });
    } catch {
      return false;
    }
  }

  private readStoredCatalog(): StoredCatalogFile {
    if (!fs.existsSync(this.catalogPath)) {
      return { v: 1, activeId: BUILTIN_VOICEORB_ID, items: [] };
    }
    try {
      const raw = fs.readFileSync(this.catalogPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoredCatalogFile>;
      const items = Array.isArray(parsed.items)
        ? parsed.items.filter(
            (x): x is AvatarLibraryItem =>
              Boolean(x) &&
              typeof x === 'object' &&
              typeof x.id === 'string' &&
              x.id !== BUILTIN_VOICEORB_ID &&
              (x.kind === '2d' || x.kind === '3d')
          )
        : [];
      const activeId =
        typeof parsed.activeId === 'string' && parsed.activeId ? parsed.activeId : BUILTIN_VOICEORB_ID;
      return { v: 1, activeId, items };
    } catch {
      return { v: 1, activeId: BUILTIN_VOICEORB_ID, items: [] };
    }
  }

  private writeStoredCatalog(data: StoredCatalogFile): void {
    fs.mkdirSync(this.avatarsDir, { recursive: true });
    const tmp = `${this.catalogPath}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, this.catalogPath);
  }

  getCatalog(): AvatarCatalogState {
    const stored = this.readStoredCatalog();
    let activeId = stored.activeId;
    let changed = false;

    const checkedItems = stored.items.map((item) => {
      const present = this.checkItemAssetsPresent(item);
      if (!present && !item.missingAssets) {
        changed = true;
      }
      return {
        ...item,
        missingAssets: !present,
      };
    });

    const activeEntry = checkedItems.find((i) => i.id === activeId);
    if (activeId !== BUILTIN_VOICEORB_ID && (!activeEntry || activeEntry.missingAssets)) {
      this.lastFallbackReason = activeEntry
        ? `Imported character "${activeEntry.name}" assets were missing or unreadable. Restored VoiceOrb.`
        : 'Previously active imported character is no longer available. Restored VoiceOrb.';
      activeId = BUILTIN_VOICEORB_ID;
      changed = true;
    }

    if (changed) {
      this.writeStoredCatalog({ v: 1, activeId, items: checkedItems });
    }

    const activeResolved =
      activeId === BUILTIN_VOICEORB_ID
        ? builtInVoiceOrbItem(true)
        : checkedItems.find((i) => i.id === activeId) ?? builtInVoiceOrbItem(true);

    const items: AvatarLibraryItem[] = [
      builtInVoiceOrbItem(activeResolved.id === BUILTIN_VOICEORB_ID),
      ...checkedItems.map((i) => ({
        ...i,
        active: i.id === activeResolved.id,
      })),
    ];

    return {
      activeId: activeResolved.id,
      activeKind: activeResolved.kind,
      items,
      fallbackReason: this.lastFallbackReason,
    };
  }

  import2dSet(
    filePaths: string[],
    options: { name?: string; activate?: boolean } = {}
  ): { ok: boolean; error?: string; item?: AvatarLibraryItem; catalog: AvatarCatalogState } {
    if (!Array.isArray(filePaths) || filePaths.length === 0) {
      return { ok: false, error: 'No 2D PNG files were selected.', catalog: this.getCatalog() };
    }

    const byRole = new Map<'naina.png' | 'naina-hands.png' | 'naina-room.png', string>();
    for (const fp of filePaths) {
      if (typeof fp !== 'string' || !fp.trim()) continue;
      const base = path.basename(fp).toLowerCase();
      if (base === 'naina.png' || base === 'naina-hands.png' || base === 'naina-room.png') {
        byRole.set(base, path.resolve(fp));
      }
    }

    const required: Array<'naina.png' | 'naina-hands.png' | 'naina-room.png'> = [
      'naina.png',
      'naina-hands.png',
      'naina-room.png',
    ];
    const missing = required.filter((r) => !byRole.has(r));
    if (missing.length > 0) {
      return {
        ok: false,
        error: `Please select all 3 layered 2D PNG files (${missing.join(', ')} missing).`,
        catalog: this.getCatalog(),
      };
    }

    for (const role of required) {
      const check = validatePngFile(byRole.get(role)!);
      if (!check.ok) {
        return {
          ok: false,
          error: `${role}: ${check.error || 'Invalid PNG file.'}`,
          catalog: this.getCatalog(),
        };
      }
    }

    const id = `naina-2d-${crypto.randomBytes(4).toString('hex')}`;
    const entryDir = this.resolveSafeEntryDir(id);
    fs.mkdirSync(entryDir, { recursive: true });

    try {
      for (const role of required) {
        fs.copyFileSync(byRole.get(role)!, path.join(entryDir, role));
      }
      const thumb = this.thumbnailMaker ? this.thumbnailMaker(path.join(entryDir, 'naina.png')) : null;
      const stored = this.readStoredCatalog();
      const item: AvatarLibraryItem = {
        id,
        kind: '2d',
        name: sanitizeDisplayName(options.name, 'Naina 2D Character'),
        builtin: false,
        active: options.activate !== false,
        createdAt: Date.now(),
        rigMode: '2d_layered',
        validation: {
          triangles: 0,
          textureCount: 3,
          morphTargetCount: 0,
          boneCount: 0,
          hasFullNainaRig: false,
          clipNames: [],
          layers: required,
        },
        missingAssets: false,
        thumbnailDataUrl: thumb,
      };
      const nextItems = [...stored.items, item];
      const activeId = options.activate === false ? stored.activeId : id;
      this.lastFallbackReason = null;
      this.writeStoredCatalog({ v: 1, activeId, items: nextItems });
      return { ok: true, item, catalog: this.getCatalog() };
    } catch (err) {
      fs.rmSync(entryDir, { recursive: true, force: true });
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to import 2D character set.',
        catalog: this.getCatalog(),
      };
    }
  }

  import3dGlb(
    filePath: string,
    options: { name?: string; activate?: boolean } = {}
  ): { ok: boolean; error?: string; item?: AvatarLibraryItem; catalog: AvatarCatalogState } {
    if (typeof filePath !== 'string' || !filePath.trim()) {
      return { ok: false, error: 'No GLB file was selected.', catalog: this.getCatalog() };
    }
    const resolvedSrc = path.resolve(filePath);
    if (!resolvedSrc.toLowerCase().endsWith('.glb')) {
      return { ok: false, error: 'Only binary .glb files are supported for 3D avatar import.', catalog: this.getCatalog() };
    }

    const summary = validateGlbFile(resolvedSrc);
    if (!summary.ok) {
      return {
        ok: false,
        error: summary.error || 'GLB validation failed.',
        catalog: this.getCatalog(),
      };
    }

    const defaultName = path.basename(resolvedSrc, path.extname(resolvedSrc)).replace(/[_-]+/g, ' ');
    const id = `naina-3d-${crypto.randomBytes(4).toString('hex')}`;
    const entryDir = this.resolveSafeEntryDir(id);
    fs.mkdirSync(entryDir, { recursive: true });

    try {
      fs.copyFileSync(resolvedSrc, path.join(entryDir, 'model.glb'));
      const stored = this.readStoredCatalog();
      const item: AvatarLibraryItem = {
        id,
        kind: '3d',
        name: sanitizeDisplayName(options.name, defaultName || 'Imported 3D Character'),
        builtin: false,
        active: options.activate !== false,
        createdAt: Date.now(),
        rigMode: summary.rigMode,
        validation: {
          triangles: summary.triangles,
          textureCount: summary.textureCount,
          morphTargetCount: summary.morphTargetCount,
          boneCount: summary.boneCount,
          hasFullNainaRig: summary.hasFullNainaRig,
          clipNames: summary.clipNames,
          layers: ['model.glb'],
        },
        missingAssets: false,
        thumbnailDataUrl: null,
      };
      const nextItems = [...stored.items, item];
      const activeId = options.activate === false ? stored.activeId : id;
      this.lastFallbackReason = null;
      this.writeStoredCatalog({ v: 1, activeId, items: nextItems });
      return { ok: true, item, catalog: this.getCatalog() };
    } catch (err) {
      fs.rmSync(entryDir, { recursive: true, force: true });
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to import 3D GLB character.',
        catalog: this.getCatalog(),
      };
    }
  }

  activate(id: string): { ok: boolean; error?: string; catalog: AvatarCatalogState } {
    if (id === BUILTIN_VOICEORB_ID) {
      const stored = this.readStoredCatalog();
      this.lastFallbackReason = null;
      this.writeStoredCatalog({ v: 1, activeId: BUILTIN_VOICEORB_ID, items: stored.items });
      return { ok: true, catalog: this.getCatalog() };
    }

    const stored = this.readStoredCatalog();
    const target = stored.items.find((i) => i.id === id);
    if (!target) {
      return { ok: false, error: 'Selected character was not found in Avatar Library.', catalog: this.getCatalog() };
    }

    if (!this.checkItemAssetsPresent(target)) {
      this.lastFallbackReason = `Imported character "${target.name}" files are missing. Restored VoiceOrb.`;
      this.writeStoredCatalog({
        v: 1,
        activeId: BUILTIN_VOICEORB_ID,
        items: stored.items.map((i) => (i.id === id ? { ...i, missingAssets: true } : i)),
      });
      return {
        ok: false,
        error: this.lastFallbackReason,
        catalog: this.getCatalog(),
      };
    }

    // Re-validate before activation so corrupted files cannot activate
    const entryDir = this.resolveSafeEntryDir(target.id);
    if (target.kind === '3d') {
      const check = validateGlbFile(path.join(entryDir, 'model.glb'));
      if (!check.ok) {
        this.lastFallbackReason = `Imported GLB failed validation (${check.error}). Restored VoiceOrb.`;
        this.writeStoredCatalog({ v: 1, activeId: BUILTIN_VOICEORB_ID, items: stored.items });
        return { ok: false, error: this.lastFallbackReason, catalog: this.getCatalog() };
      }
    } else if (target.kind === '2d') {
      for (const fname of ['naina.png', 'naina-hands.png', 'naina-room.png']) {
        const check = validatePngFile(path.join(entryDir, fname));
        if (!check.ok) {
          this.lastFallbackReason = `Imported 2D layer ${fname} failed validation (${check.error}). Restored VoiceOrb.`;
          this.writeStoredCatalog({ v: 1, activeId: BUILTIN_VOICEORB_ID, items: stored.items });
          return { ok: false, error: this.lastFallbackReason, catalog: this.getCatalog() };
        }
      }
    }

    this.lastFallbackReason = null;
    this.writeStoredCatalog({ v: 1, activeId: target.id, items: stored.items });
    return { ok: true, catalog: this.getCatalog() };
  }

  rename(id: string, name: string): { ok: boolean; error?: string; catalog: AvatarCatalogState } {
    if (id === BUILTIN_VOICEORB_ID) {
      return { ok: false, error: 'Built-in VoiceOrb cannot be renamed.', catalog: this.getCatalog() };
    }
    const cleaned = sanitizeDisplayName(name, '');
    if (!cleaned) {
      return { ok: false, error: 'Character name must not be empty.', catalog: this.getCatalog() };
    }
    const stored = this.readStoredCatalog();
    if (!stored.items.some((i) => i.id === id)) {
      return { ok: false, error: 'Character not found.', catalog: this.getCatalog() };
    }
    const items = stored.items.map((i) => (i.id === id ? { ...i, name: cleaned } : i));
    this.writeStoredCatalog({ v: 1, activeId: stored.activeId, items });
    return { ok: true, catalog: this.getCatalog() };
  }

  remove(id: string): { ok: boolean; error?: string; catalog: AvatarCatalogState } {
    if (id === BUILTIN_VOICEORB_ID) {
      return { ok: false, error: 'Built-in VoiceOrb cannot be removed.', catalog: this.getCatalog() };
    }
    const stored = this.readStoredCatalog();
    if (!stored.items.some((i) => i.id === id)) {
      return { ok: false, error: 'Character not found.', catalog: this.getCatalog() };
    }
    try {
      const dir = this.resolveSafeEntryDir(id);
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup issues on deleted dir
    }
    const items = stored.items.filter((i) => i.id !== id);
    const activeId = stored.activeId === id ? BUILTIN_VOICEORB_ID : stored.activeId;
    this.lastFallbackReason = null;
    this.writeStoredCatalog({ v: 1, activeId, items });
    return { ok: true, catalog: this.getCatalog() };
  }

  restoreDefault(): { ok: boolean; catalog: AvatarCatalogState } {
    const stored = this.readStoredCatalog();
    this.lastFallbackReason = null;
    this.writeStoredCatalog({ v: 1, activeId: BUILTIN_VOICEORB_ID, items: stored.items });
    return { ok: true, catalog: this.getCatalog() };
  }

  saveThumbnail(id: string, thumbnailDataUrl: string): { ok: boolean; catalog: AvatarCatalogState } {
    if (id === BUILTIN_VOICEORB_ID) {
      return { ok: false, catalog: this.getCatalog() };
    }
    if (
      typeof thumbnailDataUrl !== 'string' ||
      (!thumbnailDataUrl.startsWith('data:image/png;base64,') &&
        !thumbnailDataUrl.startsWith('data:image/jpeg;base64,')) ||
      thumbnailDataUrl.length > 260_000
    ) {
      return { ok: false, catalog: this.getCatalog() };
    }
    const stored = this.readStoredCatalog();
    const items = stored.items.map((i) => (i.id === id ? { ...i, thumbnailDataUrl } : i));
    this.writeStoredCatalog({ v: 1, activeId: stored.activeId, items });
    return { ok: true, catalog: this.getCatalog() };
  }

  readAssetBytes(
    id: string,
    role: 'glb' | 'face' | 'hands' | 'room'
  ): { ok: boolean; error?: string; mimeType?: string; bytes?: Uint8Array } {
    const stored = this.readStoredCatalog();
    const item = stored.items.find((i) => i.id === id);
    if (!item) {
      return { ok: false, error: 'Imported avatar entry not found.' };
    }

    const fileMap: Record<'glb' | 'face' | 'hands' | 'room', { name: string; mime: string }> = {
      glb: { name: 'model.glb', mime: 'model/gltf-binary' },
      face: { name: 'naina.png', mime: 'image/png' },
      hands: { name: 'naina-hands.png', mime: 'image/png' },
      room: { name: 'naina-room.png', mime: 'image/png' },
    };
    const spec = fileMap[role];
    if (!spec) {
      return { ok: false, error: 'Invalid asset role.' };
    }
    if ((item.kind === '3d' && role !== 'glb') || (item.kind === '2d' && role === 'glb')) {
      return { ok: false, error: 'Asset role mismatch for avatar type.' };
    }

    try {
      const dir = this.resolveSafeEntryDir(item.id);
      const targetPath = path.resolve(dir, spec.name);
      if (!targetPath.startsWith(dir + path.sep) || !fs.existsSync(targetPath)) {
        return { ok: false, error: `Missing imported file: ${spec.name}` };
      }
      const bytes = fs.readFileSync(targetPath);
      return {
        ok: true,
        mimeType: spec.mime,
        bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read imported avatar file.',
      };
    }
  }
}
