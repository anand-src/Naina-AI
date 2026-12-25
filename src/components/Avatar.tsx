import { useEffect, useRef } from 'react';
import {
  DEFAULT_CHARACTER_SETTINGS,
  frameIntervalForQuality,
  type CharacterSettings,
} from '../motion/animationController';
import { Character, loadImage, type Gesture, type Mode } from '../motion/character';
import type { ExpressionState } from '../motion/emotion';
import { rest, type Mouth } from '../motion/speech';

export interface Avatar2DUrls {
  face: string;
  room: string;
  hands: string;
}

type Props = {
  mode: Mode;
  expression?: ExpressionState;
  gestureSignal?: { id: number; name: Gesture } | null;
  settings?: CharacterSettings;
  urls?: Avatar2DUrls;
  level: number;
  readMouth: () => Mouth | undefined;
  onFailure: () => void;
};

export function Avatar(props: Props) {
  const latest = useRef(props);
  const canvas = useRef<HTMLCanvasElement>(null);
  const actorRef = useRef<Character | null>(null);
  const lastGestureId = useRef<number>(0);

  useEffect(() => {
    latest.current = props;
    if (
      props.gestureSignal &&
      props.gestureSignal.id !== lastGestureId.current &&
      actorRef.current
    ) {
      lastGestureId.current = props.gestureSignal.id;
      actorRef.current.gesture(props.gestureSignal.name, {
        allowHands: (props.settings ?? DEFAULT_CHARACTER_SETTINGS).handGestures,
      });
    }
  });

  const faceUrl = props.urls?.face ?? '/naina.png';
  const roomUrl = props.urls?.room ?? '/naina-room.png';
  const handsUrl = props.urls?.hands ?? '/naina-hands.png';

  useEffect(() => {
    const el = canvas.current!;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let disposed = false;
    let id = 0;
    let observer: ResizeObserver | undefined;
    let visHandler: (() => void) | undefined;

    Promise.all([faceUrl, roomUrl, handsUrl].map(loadImage))
      .then(([face, room, hands]) => {
        if (disposed) return;
        const actor = new Character(el, face, room, hands);
        actorRef.current = actor;
        let prev = -Infinity;
        let lastMode: Mode | undefined;
        let lastExpr: ExpressionState | undefined;

        observer = new ResizeObserver(() => {
          actor.resize();
          prev = -Infinity;
        });
        observer.observe(el);

        visHandler = () => {
          if (!document.hidden) {
            prev = -Infinity;
          }
        };
        document.addEventListener('visibilitychange', visHandler);

        const paint = (now: number) => {
          if (disposed) return;
          const {
            mode,
            expression = 'neutral',
            level,
            readMouth,
            settings = DEFAULT_CHARACTER_SETTINGS,
          } = latest.current;

          const speaking = mode === 'speaking';
          const interval = reduced.matches || !settings.enabled
            ? 500
            : frameIntervalForQuality(settings.quality, speaking);

          if (
            !document.hidden &&
            (mode !== lastMode || expression !== lastExpr || now - prev >= interval)
          ) {
            const rawMouth = speaking ? (readMouth() ?? rest) : rest;
            const gain =
              typeof settings.lipSyncGain === 'number' && Number.isFinite(settings.lipSyncGain)
                ? Math.max(0.5, Math.min(1.8, settings.lipSyncGain))
                : 1.0;
            const scaledMouth: Mouth =
              speaking && gain !== 1
                ? {
                    ...rawMouth,
                    open: Math.min(1, rawMouth.open * gain),
                  }
                : rawMouth;
            actor.draw(now, {
              mode,
              expression,
              mouth: scaledMouth,
              level,
              reduced: reduced.matches,
              settings,
            });
            lastMode = mode;
            lastExpr = expression;
            prev = now;
          }
          id = requestAnimationFrame(paint);
        };

        paint(performance.now());
      })
      .catch(() => {
        if (!disposed) latest.current.onFailure();
      });

    return () => {
      disposed = true;
      actorRef.current = null;
      cancelAnimationFrame(id);
      observer?.disconnect();
      if (visHandler) {
        document.removeEventListener('visibilitychange', visHandler);
      }
    };
  }, [faceUrl, roomUrl, handsUrl]);

  const s = props.settings ?? DEFAULT_CHARACTER_SETTINGS;
  const zoom = typeof s.cameraZoom === 'number' ? s.cameraZoom : 1.0;
  const offsetYPercent = typeof s.cameraVerticalOffset === 'number' ? -s.cameraVerticalOffset * 120 : 0;
  const brightness = typeof s.brightness === 'number' ? s.brightness : 1.0;

  return (
    <canvas
      ref={canvas}
      role="img"
      className="portrait"
      aria-label="Naina, animated voice assistant"
      style={{
        transform:
          zoom !== 1 || offsetYPercent !== 0
            ? `scale(${zoom}) translateY(${offsetYPercent}%)`
            : undefined,
        transformOrigin: '50% 35%',
        filter: brightness !== 1 ? `brightness(${brightness})` : undefined,
      }}
    />
  );
}
