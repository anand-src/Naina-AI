import {
  listAllEssentialAssets,
  listAllSecondaryAssets,
  type CharacterAssetEntry,
} from './characterManifest';

export interface DecodedAsset {
  url: string;
  image: HTMLImageElement;
  width: number;
  height: number;
  lastUsedAt: number;
}

export type ImageLoaderFn = (url: string) => Promise<HTMLImageElement>;

async function defaultLoadAndDecode(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.decoding = 'async';
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
    };
    img.onload = () => {
      cleanup();
      resolve();
    };
    img.onerror = () => {
      cleanup();
      reject(new Error(`Asset load failed: ${url}`));
    };
    img.src = url;
  });
  if (typeof img.decode === 'function') {
    try {
      await img.decode();
    } catch {
      // Some SVG/PNG decoders in jsdom or synthetic fixtures reject decode() after onload;
      // verify naturalWidth > 0 so truly corrupted assets still fail cleanly.
      if (!img.naturalWidth || !img.naturalHeight) {
        throw new Error(`Asset decode failed (corrupted image): ${url}`);
      }
    }
  }
  if (!img.naturalWidth || !img.naturalHeight) {
    throw new Error(`Asset has zero dimensions: ${url}`);
  }
  return img;
}

/**
 * Bounded decoded-image cache with deduplicated in-flight loading and
 * graceful missing/corrupted asset recovery (returns null without throwing).
 */
export class AssetManager {
  private readonly cache = new Map<string, DecodedAsset>();
  private readonly inflight = new Map<string, Promise<HTMLImageElement | null>>();
  private readonly failed = new Set<string>();
  private readonly maxEntries: number;
  private readonly loader: ImageLoaderFn;
  private secondaryScheduled = false;

  constructor(options: { maxEntries?: number; loader?: ImageLoaderFn } = {}) {
    this.maxEntries = Math.max(8, options.maxEntries ?? 36);
    this.loader = options.loader ?? defaultLoadAndDecode;
  }

  getCached(url: string): HTMLImageElement | null {
    const entry = this.cache.get(url);
    if (!entry) return null;
    entry.lastUsedAt = Date.now();
    // Refresh LRU order
    this.cache.delete(url);
    this.cache.set(url, entry);
    return entry.image;
  }

  hasFailed(url: string): boolean {
    return this.failed.has(url);
  }

  clearFailure(url: string): void {
    this.failed.delete(url);
  }

  async load(url: string, options: { retryFailed?: boolean } = {}): Promise<HTMLImageElement | null> {
    const cached = this.getCached(url);
    if (cached) return cached;
    if (this.failed.has(url) && !options.retryFailed) {
      return null;
    }
    this.failed.delete(url);

    const existing = this.inflight.get(url);
    if (existing) return existing;

    const task = this.loader(url)
      .then((image) => {
        if (!image || !image.naturalWidth || !image.naturalHeight) {
          throw new Error(`Corrupted asset (zero dimensions): ${url}`);
        }
        this.inflight.delete(url);
        this.put(url, image);
        return image;
      })
      .catch(() => {
        this.inflight.delete(url);
        this.failed.add(url);
        return null;
      });

    this.inflight.set(url, task);
    return task;
  }

  async preloadEssentials(): Promise<{ loaded: number; failed: string[] }> {
    const essentials = listAllEssentialAssets();
    return this.preloadEntries(essentials);
  }

  scheduleSecondaryPreload(): void {
    if (this.secondaryScheduled) return;
    this.secondaryScheduled = true;
    const start = () => {
      void this.preloadEntries(listAllSecondaryAssets());
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void })
        .requestIdleCallback(start, { timeout: 1500 });
    } else {
      setTimeout(start, 250);
    }
  }

  private async preloadEntries(
    entries: CharacterAssetEntry[]
  ): Promise<{ loaded: number; failed: string[] }> {
    const results = await Promise.all(
      entries.map(async (entry) => ({
        url: entry.url,
        img: await this.load(entry.url),
      }))
    );
    const failed = results.filter((r) => !r.img).map((r) => r.url);
    return { loaded: results.length - failed.length, failed };
  }

  private put(url: string, image: HTMLImageElement): void {
    if (this.cache.has(url)) {
      this.cache.delete(url);
    }
    while (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (!oldestKey) break;
      this.cache.delete(oldestKey);
    }
    this.cache.set(url, {
      url,
      image,
      width: image.naturalWidth || image.width || 0,
      height: image.naturalHeight || image.height || 0,
      lastUsedAt: Date.now(),
    });
  }

  releaseSecondaryUnused(keepUrls: Set<string>): void {
    for (const [key] of this.cache) {
      if (!keepUrls.has(key) && !key.includes('naina_master_idle')) {
        this.cache.delete(key);
      }
    }
  }

  dispose(): void {
    this.cache.clear();
    this.inflight.clear();
    this.failed.clear();
    this.secondaryScheduled = false;
  }
}
