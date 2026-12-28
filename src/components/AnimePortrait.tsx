import { useState } from 'react';

interface AnimePortraitProps {
  floatingMode?: boolean;
  onReady?: () => void;
  onFailure?: (reason: string) => void;
}

export const ANIME_SCENE_URL = '/naina-anime-scene.png';
export const ANIME_CUTOUT_URL = '/naina-anime-cutout.png';
export const ANIME_AVATAR_URL = '/naina-anime-avatar.png';

/**
 * Static approved Naina 2D anime portrait extracted directly from the reference artwork.
 * Zero artificial motion: no animation mixers, no timers, no breathing/sway/zoom/gestures.
 * Her hand touching the earcup is her permanent resting pose.
 */
export function AnimePortrait({
  floatingMode = false,
  onReady,
  onFailure,
}: AnimePortraitProps) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const src = floatingMode ? ANIME_CUTOUT_URL : ANIME_SCENE_URL;

  if (status === 'failed') {
    return null;
  }

  return (
    <div
      className={floatingMode ? 'portrait anime-portrait anime-portrait-floating' : 'portrait anime-portrait'}
      data-testid="anime-portrait-stage"
      data-avatar-status={status}
      data-portrait-mode="static-still"
      data-hand-pose="resting-earcup"
      data-floating-mode={floatingMode ? 'true' : 'false'}
    >
      <img
        src={src}
        alt="Naina"
        draggable={false}
        decoding="sync"
        data-testid={floatingMode ? 'anime-portrait-cutout' : 'anime-portrait-scene'}
        onLoad={() => {
          setStatus('ready');
          onReady?.();
        }}
        onError={() => {
          setStatus('failed');
          onFailure?.(`Failed to load ${src}`);
        }}
      />
    </div>
  );
}
