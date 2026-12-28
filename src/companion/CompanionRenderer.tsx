import { useEffect, useRef, useState } from 'react';
import type { PortraitRig } from './PortraitRig';
import type { Mouth } from '../motion/speech';
import {
  NAINA_V2_ASSETS,
  getBackgroundAsset,
  getFloatingPresetAsset,
} from './characterManifest';
import { CharacterController } from './CharacterController';
import type { StateMachineInput } from './CharacterStateMachine';
import type {
  CharacterFacialExpression,
  CharacterGesturePose,
  CharacterLifecycleState,
  CharacterStateSnapshot,
  CharacterV2Settings,
  ResolvedEnvironment,
} from './characterTypes';

export interface CompanionRendererProps {
  settings: CharacterV2Settings;
  floatingMode: boolean;
  hidden: boolean;
  hasCriticalError: boolean;
  emergencyStopped: boolean;
  quietModeActive: boolean;
  sessionStatus: 'disconnected' | 'connecting' | 'listening' | 'speaking' | 'mic_testing' | 'error';
  micMuted: boolean;
  outputMuted: boolean;
  interrupted: boolean;
  pendingApprovalCount: number;
  isExecutingTool: boolean;
  contextualReaction: {
    id: number;
    expression: CharacterFacialExpression;
    gesture?: CharacterGesturePose;
    expiresAt: number;
  } | null;
  gestureSignal?: { id: number; name: CharacterGesturePose; replyText?: string } | null;
  previewState?: CharacterLifecycleState | null;
  readMouth: () => Mouth | undefined;
  onReady?: () => void;
  onFailure?: (reason: string) => void;
  onSnapshotChange?: (snapshot: CharacterStateSnapshot) => void;
}

export function CompanionRenderer(props: CompanionRendererProps) {
  const {
    settings,
    floatingMode,
    hidden,
    hasCriticalError,
    emergencyStopped,
    quietModeActive,
    sessionStatus,
    micMuted,
    outputMuted,
    interrupted,
    pendingApprovalCount,
    isExecutingTool,
    contextualReaction,
    gestureSignal,
    previewState,
    onReady,
    onFailure,
  } = props;

  const controllerRef = useRef<CharacterController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new CharacterController();
  }
  const controller = controllerRef.current;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const latestPropsRef = useRef(props);
  latestPropsRef.current = props;

  const lastGestureSignalIdRef = useRef(0);
  const lastSessionStatusRef = useRef(sessionStatus);
  const [masterReady, setMasterReady] = useState(false);
  const [masterFailed, setMasterFailed] = useState(false);
  const [environment, setEnvironment] = useState<ResolvedEnvironment>(() => {
    controller.backgroundController.setPreference(settings.backgroundMode);
    return controller.backgroundController.resolve();
  });
  const [snapshotMeta, setSnapshotMeta] = useState<{
    state: CharacterLifecycleState;
    expression: CharacterFacialExpression;
    gesture: CharacterGesturePose;
    blink: string;
    viseme: string;
  }>({
    state: 'IDLE',
    expression: 'neutral',
    gesture: 'none',
    blink: 'open',
    viseme: 'rest',
  });
  const lastReportedSnapshotKey = useRef('');

  // Resolve environment when preference changes or on local time check (once per minute in auto)
  useEffect(() => {
    controller.backgroundController.setPreference(settings.backgroundMode);
    const updateEnv = () => {
      const next = controller.backgroundController.resolve();
      setEnvironment(next);
    };
    updateEnv();
    if (settings.backgroundMode !== 'auto') return undefined;
    const id = setInterval(updateEnv, 60_000);
    return () => clearInterval(id);
  }, [controller, settings.backgroundMode]);

  // Preload essential assets once on mount, then lazily schedule secondary assets
  useEffect(() => {
    let disposed = false;
    void controller.assets
      .load(NAINA_V2_ASSETS.masterIdle.url)
      .then((masterImg) => {
        if (disposed) return;
        if (!masterImg) {
          setMasterFailed(true);
          onFailure?.(`Failed to decode ${NAINA_V2_ASSETS.masterIdle.url}`);
          return;
        }
        setMasterReady(true);
        onReady?.();
        void controller.assets.preloadEssentials().then(() => {
          if (!disposed) {
            controller.invalidateDrawCache();
            controller.assets.scheduleSecondaryPreload();
          }
        });
      });

    return () => {
      disposed = true;
    };
  }, [controller]);

  // Handle explicit gesture triggers (greeting once at call start, explaining selectively)
  useEffect(() => {
    const prevStatus = lastSessionStatusRef.current;
    lastSessionStatusRef.current = sessionStatus;
    const nowMs = Date.now();
    const isLive = sessionStatus === 'listening' || sessionStatus === 'speaking';

    if (sessionStatus === 'disconnected') {
      controller.gestureController.resetForDisconnect();
      return;
    }

    if (quietModeActive || emergencyStopped || pendingApprovalCount > 0) {
      controller.gestureController.stopImmediately();
      return;
    }

    const ctx = {
      enabled: settings.animationsEnabled && !settings.reducedMotion && settings.handGestures,
      reducedMotion: settings.reducedMotion,
      isLiveCall: isLive,
      isSpeaking: sessionStatus === 'speaking',
      isListening: sessionStatus === 'listening' || sessionStatus === 'mic_testing',
      isQuiet: quietModeActive,
      isMicMuted: micMuted,
      pendingApprovalCount,
      emergencyStopped,
    };

    if (
      prevStatus === 'connecting' &&
      (sessionStatus === 'speaking' || sessionStatus === 'listening')
    ) {
      controller.gestureController.tryTriggerGreeting(nowMs, ctx);
    }

    if (gestureSignal && gestureSignal.id !== lastGestureSignalIdRef.current) {
      lastGestureSignalIdRef.current = gestureSignal.id;
      if (gestureSignal.name === 'greeting') {
        controller.gestureController.tryTriggerGreeting(nowMs, ctx);
      } else if (gestureSignal.name === 'explaining') {
        controller.gestureController.tryTriggerExplaining(
          nowMs,
          gestureSignal.replyText || '',
          ctx
        );
      }
    }
  }, [
    controller,
    sessionStatus,
    quietModeActive,
    emergencyStopped,
    pendingApprovalCount,
    micMuted,
    settings.animationsEnabled,
    settings.reducedMotion,
    settings.handGestures,
    gestureSignal,
  ]);

  const isFloatingFullBody = floatingMode && settings.floatingStyle === 'fullbody';

  const rigRef = useRef<PortraitRig | null>(null);
  const [rigReady, setRigReady] = useState(false);
  const [noGL, setNoGL] = useState(false);
  useEffect(() => {
    const stage = stageRef.current;
    if (!masterReady || !stage || isFloatingFullBody || noGL) return;
    const img = controller.assets.getCached(NAINA_V2_ASSETS.masterIdle.url);
    if (!img) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'naina-v2-canvas portrait-gl';
    canvas.setAttribute('aria-hidden','true');
    let cancelled = false;
    const fail = () => { if (!cancelled) setNoGL(true); };
    canvas.addEventListener('webglcontextlost',fail);
    void import('./PortraitRig').then(({PortraitRig})=>{
      if (cancelled) return;
      rigRef.current = new PortraitRig(canvas,img);
      stage.appendChild(canvas);
      setRigReady(true);
    }).catch(fail);
    return () => {
      cancelled = true;
      canvas.removeEventListener('webglcontextlost',fail);
      rigRef.current?.dispose();
      rigRef.current = null;
      canvas.remove();
      setRigReady(false);
    };
  },[controller,masterReady,isFloatingFullBody,floatingMode,noGL]);

  // Main dirty-checked rendering scheduler (runs in both full desktop & compact floating mode; paused only in hidden/fullbody static mode)
  useEffect(() => {
    if (!masterReady || isFloatingFullBody) return undefined;
    const canvas = canvasRef.current;
    const host = stageRef.current;
    if (!canvas || !host) return undefined;

    let disposed = false;
    let rafId = 0;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let forceNextDraw = true;

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const syncCanvasSize = () => {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.65, 1600/Math.max(rect.width,rect.height));
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        forceNextDraw = true;
      }
    };

    syncCanvasSize();
    const ro = new ResizeObserver(() => {
      syncCanvasSize();
      scheduleTick(0);
    });
    ro.observe(host);

    const scheduleTick = (delayMs: number) => {
      if (disposed) return;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      if (delayMs <= 20) {
        rafId = requestAnimationFrame(tick);
      } else {
        timerId = setTimeout(() => {
          timerId = null;
          if (!disposed) rafId = requestAnimationFrame(tick);
        }, delayMs);
      }
    };

    const tick = () => {
      rafId = 0;
      if (disposed) return;
      const p = latestPropsRef.current;
      const nowMs = Date.now();
      const reducedMotion = p.settings.reducedMotion || !!reduce?.matches;
      const suppressedOverride = p.quietModeActive || p.emergencyStopped || p.hidden || document.hidden;
      const effectivePreview = suppressedOverride ? null : p.previewState;
      const input: StateMachineInput = {
        hidden: p.hidden || document.hidden,
        hasCriticalError: p.hasCriticalError,
        emergencyStopped: p.emergencyStopped,
        quietModeActive: p.quietModeActive,
        sessionStatus: p.sessionStatus,
        micMuted: p.micMuted,
        outputMuted: p.outputMuted,
        interrupted: p.interrupted,
        pendingApprovalCount: p.pendingApprovalCount,
        isExecutingTool: p.isExecutingTool,
        contextualReaction: p.contextualReaction,
        activeGesture: null,
        previewState: effectivePreview,
        nowMs,
      };

      const mouthReader =
        effectivePreview === 'SPEAKING'
          ? () => {
              const live = p.readMouth();
              if (live && live.open > 0.05) return live;
              return { open: 0.45, round: 0.15, wide: 0.3, viseme: 'A' as const };
            }
          : p.readMouth;

      const audio = !p.outputMuted && !p.interrupted && !suppressedOverride &&
        (p.sessionStatus === 'speaking' || effectivePreview === 'SPEAKING') ? mouthReader() : undefined;
      const { snapshot, needsContinuousAnimation, nextWakeMs } = controller.step(
        input,
        reducedMotion ? {...p.settings,reducedMotion:true} : p.settings,
        () => audio,
        nowMs
      );

      if (!snapshot.hidden) {
        const rig = rigRef.current;
        if (rig && rigReady) {
          try {
            rig.draw(snapshot, snapshot.speaking && p.settings.lipSync ? audio : undefined,
              controller.eyeController.closure(nowMs), p.settings.animationsEnabled &&
              !reducedMotion && !p.emergencyStopped, p.floatingMode,canvas.width,canvas.height);
          } catch { setNoGL(true); }
        } else controller.drawToCanvas(canvas, snapshot, nowMs, forceNextDraw, {
          fitMode: p.floatingMode ? 'contain-floating' : 'cover',
        });
        forceNextDraw = false;
      }

      const snapKey = `${snapshot.state}|${snapshot.expression}|${snapshot.gesture}|${snapshot.blink}|${snapshot.viseme}|${snapshot.environment}`;
      if (snapKey !== lastReportedSnapshotKey.current) {
        lastReportedSnapshotKey.current = snapKey;
        setSnapshotMeta({
          state: snapshot.state,
          expression: snapshot.expression,
          gesture: snapshot.gesture,
          blink: snapshot.blink,
          viseme: snapshot.viseme,
        });
        p.onSnapshotChange?.(snapshot);
      }

      if (!snapshot.hidden) {
        const moving = rigReady && p.settings.animationsEnabled && !reducedMotion && !p.emergencyStopped;
        const activeFrame =
          needsContinuousAnimation && !reducedMotion
            ? snapshot.blink !== 'open' || snapshot.speaking || snapshot.gesture !== 'none'
              ? 16
              : 20
            : moving
              ? Math.min(24, nextWakeMs)
              : reducedMotion
                ? 500
                : nextWakeMs;
        scheduleTick(activeFrame);
      }
    };

    const onVisibility = () => {
      if (!document.hidden) {
        forceNextDraw = true;
        scheduleTick(0);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    scheduleTick(0);

    return () => {
      disposed = true;
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [
    controller,
    masterReady,
    rigReady,
    isFloatingFullBody,
    floatingMode,
    hidden,
    hasCriticalError,
    emergencyStopped,
    quietModeActive,
    sessionStatus,
    micMuted,
    outputMuted,
    interrupted,
    pendingApprovalCount,
    isExecutingTool,
    contextualReaction,
    previewState,
    settings,
  ]);

  // Expose lightweight performance / animation debug hook for automated verification
  useEffect(() => {
    if (typeof window === 'undefined') return;
    (window as unknown as { __nainaCompanionStats?: unknown }).__nainaCompanionStats = () => ({
      ...controller.getMetrics(),
      ...snapshotMeta,
      environment,
    });
  }, [controller, snapshotMeta, environment]);

  if (masterFailed) {
    return null;
  }

  if (floatingMode) {
    const useFullBody = settings.floatingStyle === 'fullbody';
    const floatAsset = useFullBody
      ? NAINA_V2_ASSETS.fullbody.overlay
      : getFloatingPresetAsset(settings.floatingSize);

    return (
      <div
        ref={stageRef}
        className={`portrait anime-portrait anime-portrait-floating ${
          useFullBody ? 'is-fullbody' : `is-compact size-${settings.floatingSize}`
        }`}
        data-testid="anime-portrait-stage"
        data-avatar-status={masterReady ? 'ready' : 'loading'}
        data-portrait-mode={useFullBody ? 'floating-fullbody' : 'floating-compact-animated'}
        data-floating-style={settings.floatingStyle}
        data-floating-size={settings.floatingSize}
        data-character-state={snapshotMeta.state}
        data-expression={snapshotMeta.expression}
        data-blink={snapshotMeta.blink}
        data-viseme={snapshotMeta.viseme}
        data-floating-mode="true"
      >
        {!useFullBody && (
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="Naina, floating interactive companion"
            className="naina-v2-canvas"
            data-testid="floating-compact-canvas"
            style={{ opacity: masterReady && !rigReady ? 1 : 0 }}
          />
        )}
        {(useFullBody || !masterReady) && (
          <img
            src={floatAsset.url}
            alt="Naina"
            draggable={false}
            decoding="async"
            data-testid={useFullBody ? 'floating-fullbody-img' : 'floating-compact-img'}
            onLoad={() => {
              setMasterReady(true);
              onReady?.();
            }}
            onError={(e) => {
              const imgEl = e.currentTarget;
              if (!imgEl.dataset.fallbackTried) {
                imgEl.dataset.fallbackTried = '1';
                imgEl.src = NAINA_V2_ASSETS.masterIdle.url;
              } else {
                setMasterFailed(true);
                onFailure?.('Floating asset failed to load');
              }
            }}
          />
        )}
      </div>
    );
  }

  const bgUrl = getBackgroundAsset(environment).url;

  return (
    <div
      ref={stageRef}
      className="portrait anime-portrait naina-v2-stage"
      data-testid="anime-portrait-stage"
      data-avatar-status={masterReady ? 'ready' : 'loading'}
      data-portrait-mode={rigReady ? 'portrait-3d' : 'layered-2d'}
      data-environment={environment}
      data-character-state={snapshotMeta.state}
      data-expression={snapshotMeta.expression}
      data-gesture={snapshotMeta.gesture}
      data-blink={snapshotMeta.blink}
      data-viseme={snapshotMeta.viseme}
      data-floating-mode="false"
    >
      <img
        src={bgUrl}
        alt=""
        aria-hidden="true"
        draggable={false}
        decoding="async"
        className="naina-v2-bg"
        data-testid="companion-environment-bg"
      />
      <div className="naina-v2-bg-scrim" aria-hidden="true" />
      {!masterReady && (
        <img
          src={NAINA_V2_ASSETS.masterIdle.url}
          alt="Naina"
          draggable={false}
          decoding="async"
          className="naina-v2-preload-img"
          data-testid="anime-portrait-scene"
        />
      )}
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Naina, interactive anime companion"
        className="naina-v2-canvas"
        data-testid="naina-character-canvas"
        style={{ opacity: masterReady && !rigReady ? 1 : 0 }}
      />
    </div>
  );
}
