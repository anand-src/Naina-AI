import fs from 'node:fs';
import path from 'node:path';

export type FloatingSizePreset = 'small' | 'medium' | 'large';
export type FloatingCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type WindowPresentationMode = 'full' | 'compact' | 'floating';

export interface DisplayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: number;
  scaleFactor: number;
  workArea: DisplayRect;
  bounds: DisplayRect;
}

export interface FloatingBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  displayId: number;
}

export interface FloatingPersistedConfig {
  sizePreset: FloatingSizePreset;
  corner: FloatingCorner;
  alwaysOnTop: boolean;
  opaqueFallback: boolean;
  clickThrough: boolean;
  showSpeechBubble: boolean;
  hideOnFullscreen: boolean;
  positionsByDisplay: Record<string, FloatingBounds>;
}

export const FLOATING_MIN_SIZE = { width: 200, height: 260 };
export const FLOATING_MAX_SIZE = { width: 520, height: 680 };
export const FLOATING_EDGE_MARGIN = 18;
export const FLOATING_SNAP_THRESHOLD = 44;

export const FLOATING_SIZE_PRESETS: Record<FloatingSizePreset, { width: number; height: number }> = {
  small: { width: 224, height: 310 },
  medium: { width: 288, height: 396 },
  large: { width: 368, height: 500 },
};

export const DEFAULT_FLOATING_CONFIG: FloatingPersistedConfig = {
  sizePreset: 'medium',
  corner: 'bottom-right',
  alwaysOnTop: true,
  opaqueFallback: false,
  clickThrough: false,
  showSpeechBubble: true,
  hideOnFullscreen: false,
  positionsByDisplay: {},
};

const VALID_PRESETS = new Set<FloatingSizePreset>(['small', 'medium', 'large']);
const VALID_CORNERS = new Set<FloatingCorner>(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

export function clampFloatingSize(
  width: number,
  height: number,
  workArea: DisplayRect
): { width: number; height: number } {
  const maxW = Math.min(FLOATING_MAX_SIZE.width, Math.max(FLOATING_MIN_SIZE.width, workArea.width - FLOATING_EDGE_MARGIN * 2));
  const maxH = Math.min(FLOATING_MAX_SIZE.height, Math.max(FLOATING_MIN_SIZE.height, workArea.height - FLOATING_EDGE_MARGIN * 2));
  return {
    width: Math.round(Math.max(FLOATING_MIN_SIZE.width, Math.min(maxW, Number.isFinite(width) ? width : FLOATING_SIZE_PRESETS.medium.width))),
    height: Math.round(Math.max(FLOATING_MIN_SIZE.height, Math.min(maxH, Number.isFinite(height) ? height : FLOATING_SIZE_PRESETS.medium.height))),
  };
}

export function clampBoundsToDisplay(
  bounds: DisplayRect,
  display: DisplayInfo
): FloatingBounds {
  const wa = display.workArea;
  const { width, height } = clampFloatingSize(bounds.width, bounds.height, wa);
  const minX = wa.x;
  const maxX = Math.max(wa.x, wa.x + wa.width - width);
  const minY = wa.y;
  const maxY = Math.max(wa.y, wa.y + wa.height - height);
  const x = Math.round(Math.max(minX, Math.min(maxX, Number.isFinite(bounds.x) ? bounds.x : maxX)));
  const y = Math.round(Math.max(minY, Math.min(maxY, Number.isFinite(bounds.y) ? bounds.y : maxY)));
  return { x, y, width, height, displayId: display.id };
}

export function computeCornerBounds(
  corner: FloatingCorner,
  sizePreset: FloatingSizePreset,
  display: DisplayInfo,
  margin = FLOATING_EDGE_MARGIN
): FloatingBounds {
  const preset = FLOATING_SIZE_PRESETS[sizePreset] ?? FLOATING_SIZE_PRESETS.medium;
  const wa = display.workArea;
  const { width, height } = clampFloatingSize(preset.width, preset.height, wa);
  const safeMarginX = Math.min(margin, Math.max(0, Math.floor((wa.width - width) / 2)));
  const safeMarginY = Math.min(margin, Math.max(0, Math.floor((wa.height - height) / 2)));
  const x = corner.endsWith('left') ? wa.x + safeMarginX : wa.x + wa.width - width - safeMarginX;
  const y = corner.startsWith('top') ? wa.y + safeMarginY : wa.y + wa.height - height - safeMarginY;
  return clampBoundsToDisplay({ x, y, width, height }, display);
}

export function maybeSnapBoundsToCorner(
  bounds: DisplayRect,
  display: DisplayInfo,
  threshold = FLOATING_SNAP_THRESHOLD
): { bounds: FloatingBounds; snappedCorner: FloatingCorner | null } {
  const clamped = clampBoundsToDisplay(bounds, display);
  const wa = display.workArea;
  const nearLeft = Math.abs(clamped.x - (wa.x + FLOATING_EDGE_MARGIN)) <= threshold || Math.abs(clamped.x - wa.x) <= threshold;
  const nearRight =
    Math.abs(clamped.x + clamped.width - (wa.x + wa.width - FLOATING_EDGE_MARGIN)) <= threshold ||
    Math.abs(clamped.x + clamped.width - (wa.x + wa.width)) <= threshold;
  const nearTop = Math.abs(clamped.y - (wa.y + FLOATING_EDGE_MARGIN)) <= threshold || Math.abs(clamped.y - wa.y) <= threshold;
  const nearBottom =
    Math.abs(clamped.y + clamped.height - (wa.y + wa.height - FLOATING_EDGE_MARGIN)) <= threshold ||
    Math.abs(clamped.y + clamped.height - (wa.y + wa.height)) <= threshold;

  let snappedCorner: FloatingCorner | null = null;
  if (nearTop && nearLeft) snappedCorner = 'top-left';
  else if (nearTop && nearRight) snappedCorner = 'top-right';
  else if (nearBottom && nearLeft) snappedCorner = 'bottom-left';
  else if (nearBottom && nearRight) snappedCorner = 'bottom-right';

  if (!snappedCorner) {
    return { bounds: clamped, snappedCorner: null };
  }

  const x = snappedCorner.endsWith('left')
    ? wa.x + FLOATING_EDGE_MARGIN
    : wa.x + wa.width - clamped.width - FLOATING_EDGE_MARGIN;
  const y = snappedCorner.startsWith('top')
    ? wa.y + FLOATING_EDGE_MARGIN
    : wa.y + wa.height - clamped.height - FLOATING_EDGE_MARGIN;
  return {
    bounds: clampBoundsToDisplay({ x, y, width: clamped.width, height: clamped.height }, display),
    snappedCorner,
  };
}

export function resolveDisplayForBounds(
  displays: DisplayInfo[],
  preferredDisplayId: number | null | undefined,
  primaryDisplay: DisplayInfo
): DisplayInfo {
  if (preferredDisplayId !== null && preferredDisplayId !== undefined) {
    const exact = displays.find((d) => d.id === preferredDisplayId);
    if (exact) return exact;
  }
  return primaryDisplay;
}

export function resolveFloatingBounds(
  config: FloatingPersistedConfig,
  displays: DisplayInfo[],
  primaryDisplay: DisplayInfo,
  preferredDisplayId?: number | null
): FloatingBounds {
  const targetDisplay = resolveDisplayForBounds(displays, preferredDisplayId, primaryDisplay);
  const saved = config.positionsByDisplay[String(targetDisplay.id)];
  if (saved) {
    return clampBoundsToDisplay(saved, targetDisplay);
  }
  return computeCornerBounds(config.corner, config.sizePreset, targetDisplay);
}

export function sanitizeFloatingConfig(raw: unknown): FloatingPersistedConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_FLOATING_CONFIG, positionsByDisplay: {} };
  }
  const obj = raw as Record<string, unknown>;
  const sizePreset: FloatingSizePreset =
    typeof obj.sizePreset === 'string' && VALID_PRESETS.has(obj.sizePreset as FloatingSizePreset)
      ? (obj.sizePreset as FloatingSizePreset)
      : DEFAULT_FLOATING_CONFIG.sizePreset;
  const corner: FloatingCorner =
    typeof obj.corner === 'string' && VALID_CORNERS.has(obj.corner as FloatingCorner)
      ? (obj.corner as FloatingCorner)
      : DEFAULT_FLOATING_CONFIG.corner;

  const positionsByDisplay: Record<string, FloatingBounds> = {};
  if (obj.positionsByDisplay && typeof obj.positionsByDisplay === 'object') {
    for (const [k, val] of Object.entries(obj.positionsByDisplay as Record<string, unknown>)) {
      if (!/^-?\d+$/.test(k) || !val || typeof val !== 'object') continue;
      const b = val as Record<string, unknown>;
      if (
        typeof b.x === 'number' &&
        typeof b.y === 'number' &&
        typeof b.width === 'number' &&
        typeof b.height === 'number' &&
        typeof b.displayId === 'number' &&
        [b.x, b.y, b.width, b.height, b.displayId].every(Number.isFinite)
      ) {
        positionsByDisplay[k] = {
          x: Math.round(b.x),
          y: Math.round(b.y),
          width: Math.round(b.width),
          height: Math.round(b.height),
          displayId: Math.round(b.displayId),
        };
      }
    }
  }

  return {
    sizePreset,
    corner,
    alwaysOnTop: typeof obj.alwaysOnTop === 'boolean' ? obj.alwaysOnTop : DEFAULT_FLOATING_CONFIG.alwaysOnTop,
    opaqueFallback: typeof obj.opaqueFallback === 'boolean' ? obj.opaqueFallback : DEFAULT_FLOATING_CONFIG.opaqueFallback,
    clickThrough: typeof obj.clickThrough === 'boolean' ? obj.clickThrough : DEFAULT_FLOATING_CONFIG.clickThrough,
    showSpeechBubble:
      typeof obj.showSpeechBubble === 'boolean' ? obj.showSpeechBubble : DEFAULT_FLOATING_CONFIG.showSpeechBubble,
    hideOnFullscreen:
      typeof obj.hideOnFullscreen === 'boolean' ? obj.hideOnFullscreen : DEFAULT_FLOATING_CONFIG.hideOnFullscreen,
    positionsByDisplay,
  };
}

export class FloatingConfigStore {
  private readonly filePath: string;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'floating-layout.json');
  }

  load(): FloatingPersistedConfig {
    try {
      if (!fs.existsSync(this.filePath)) {
        return { ...DEFAULT_FLOATING_CONFIG, positionsByDisplay: {} };
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      return sanitizeFloatingConfig(raw);
    } catch {
      return { ...DEFAULT_FLOATING_CONFIG, positionsByDisplay: {} };
    }
  }

  save(config: FloatingPersistedConfig): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const clean = sanitizeFloatingConfig(config);
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(clean, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // Non-fatal: keep in-memory state if disk is read-only
    }
  }
}
