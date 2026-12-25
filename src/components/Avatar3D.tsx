import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_CHARACTER_SETTINGS,
  type CharacterSettings,
} from '../motion/animationController';
import type { ExpressionState } from '../motion/emotion';
import type { Gesture } from '../motion/gestureController';
import type { Mouth } from '../motion/speech';
import { rest } from '../motion/speech';
import { Avatar } from './Avatar';
import type { Avatar3DDebugInfo } from '../avatar3d/Naina3DRenderer';
import { NAINA_3D_GLB_URL } from '../avatar3d/rigMapping';

interface Props {
  mode: 'idle' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'connecting';
  expression?: ExpressionState;
  gestureSignal?: { id: number; name: Gesture } | null;
  quietModeActive?: boolean;
  settings?: CharacterSettings;
  level: number;
  readMouth: () => Mouth | undefined;
  glbUrl?: string;
  classicUrls?: import('./Avatar').Avatar2DUrls;
  onReady?: (info: Avatar3DDebugInfo) => void;
  onThumbnail?: (dataUrl: string) => void;
  onFirstRender?: () => void;
  on3DFailure?: (reason: string) => void;
  onClassicFailure: () => void;
}

export function Avatar3D({
  mode,
  expression = 'neutral',
  gestureSignal = null,
  quietModeActive = false,
  settings = DEFAULT_CHARACTER_SETTINGS,
  level,
  readMouth,
  glbUrl = NAINA_3D_GLB_URL,
  classicUrls,
  onReady,
  onThumbnail,
  onFirstRender,
  on3DFailure,
  onClassicFailure,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [debugInfo, setDebugInfo] = useState<Avatar3DDebugInfo | null>(null);
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  // Hold latest frame state without tearing down the WebGL renderer on React renders
  const liveRef = useRef({
    mode,
    expression,
    activeGesture: null as Gesture | null,
    gestureNonce: 0,
    quietModeActive,
    reducedMotion,
    level,
    readMouth: () => readMouth() ?? rest,
    settings,
  });
  liveRef.current.mode = mode;
  liveRef.current.expression = expression;
  liveRef.current.quietModeActive = quietModeActive;
  liveRef.current.reducedMotion = reducedMotion;
  liveRef.current.level = level;
  liveRef.current.readMouth = () => readMouth() ?? rest;
  liveRef.current.settings = settings;

  const gestureTimerRef = useRef<number | null>(null);
  const callbacksRef = useRef({ onReady, onThumbnail, onFirstRender, on3DFailure });
  callbacksRef.current = { onReady, onThumbnail, onFirstRender, on3DFailure };

  useEffect(() => {
    if (!gestureSignal) return;
    liveRef.current.activeGesture = gestureSignal.name;
    liveRef.current.gestureNonce = gestureSignal.id;
    if (gestureTimerRef.current !== null) {
      window.clearTimeout(gestureTimerRef.current);
    }
    gestureTimerRef.current = window.setTimeout(() => {
      liveRef.current.activeGesture = null;
      gestureTimerRef.current = null;
    }, 2400);
  }, [gestureSignal]);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;
    let active = true;
    let rendererInstance: import('../avatar3d/Naina3DRenderer').Naina3DRenderer | null = null;
    setStatus('loading');

    void (async () => {
      try {
        const { Naina3DRenderer } = await import('../avatar3d/Naina3DRenderer');
        if (!active) return;
        const renderer = new Naina3DRenderer();
        rendererInstance = renderer;
        await renderer.mount({
          container: host,
          glbUrl,
          getState: () => liveRef.current,
          onReady: (info) => {
            if (!active) return;
            setDebugInfo(info);
            setStatus('ready');
            callbacksRef.current.onReady?.(info);
            callbacksRef.current.onFirstRender?.();
          },
          onThumbnail: (dataUrl) => {
            if (!active) return;
            callbacksRef.current.onThumbnail?.(dataUrl);
          },
          onFailure: (reason) => {
            if (!active) return;
            setStatus('failed');
            callbacksRef.current.on3DFailure?.(reason);
          },
        });
      } catch (err) {
        if (!active) return;
        const reason = err instanceof Error ? err.message : '3D module load failed';
        setStatus('failed');
        callbacksRef.current.on3DFailure?.(reason);
      }
    })();

    return () => {
      active = false;
      if (gestureTimerRef.current !== null) {
        window.clearTimeout(gestureTimerRef.current);
        gestureTimerRef.current = null;
      }
      rendererInstance?.dispose();
    };
  }, [glbUrl]);

  if (status === 'failed') {
    return (
      <Avatar
        mode={mode === 'speaking' ? 'speaking' : mode === 'listening' ? 'listening' : 'ready'}
        expression={expression}
        gestureSignal={gestureSignal}
        settings={settings}
        urls={classicUrls}
        level={level}
        readMouth={readMouth}
        onFailure={onClassicFailure}
      />
    );
  }

  return (
    <div
      className="portrait"
      data-testid="avatar-3d-stage"
      data-avatar-status={status}
      data-3d-renderer={debugInfo?.rendererInfo ?? ''}
      data-3d-tris={debugInfo ? String(debugInfo.triangles) : ''}
      data-3d-morphs={debugInfo ? String(debugInfo.morphCount) : ''}
      data-3d-primitives={debugInfo ? String(debugInfo.boundPrimitives) : ''}
      data-3d-skin-bound={debugInfo ? String(debugInfo.criticalSkinBound) : ''}
      data-3d-rig-mode={debugInfo?.rigMode ?? ''}
      data-3d-clips={debugInfo ? String(debugInfo.clipCount) : ''}
    >
      {status === 'loading' && (
        <div
          className="flex h-full w-full items-center justify-center pb-28 text-xs font-medium text-soft"
          data-testid="avatar-3d-loading"
          role="status"
        >
          <div className="rounded-full border border-line bg-surface/85 px-3.5 py-1.5 backdrop-blur">
            Loading 3D preview…
          </div>
        </div>
      )}
      <div ref={containerRef} className="h-full w-full" />
    </div>
  );
}
