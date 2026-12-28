import type { Mouth } from '../motion/speech';
import { AssetManager } from './AssetManager';
import { BackgroundController } from './BackgroundController';
import {
  NAINA_V2_ANCHORS,
  NAINA_V2_ASSETS,
  getBlinkAsset,
  getExpressionAsset,
  getGestureAsset,
  getVisemeAsset,
} from './characterManifest';
import { CharacterStateMachine, type StateMachineInput } from './CharacterStateMachine';
import type {
  CharacterFacialExpression,
  CharacterGesturePose,
  CharacterStateSnapshot,
  CharacterV2Settings,
  CharacterVisemeKey,
} from './characterTypes';
import { ExpressionController } from './ExpressionController';
import { EyeController } from './EyeController';
import { CompanionGestureController, type GestureCheckContext } from './GestureController';
import { LipSyncController } from './LipSyncController';

export interface RenderDrawMetrics {
  drawCalls: number;
  skippedNoChange: number;
  lastFrameDurationMs: number;
}

/**
 * Coordinates Naina v2 character state, eyes, lip sync, expressions, gestures,
 * and dirty-checked Canvas 2D layer compositing without continuous redundant redraws.
 */
export class CharacterController {
  readonly assets: AssetManager;
  readonly stateMachine = new CharacterStateMachine();
  readonly eyeController = new EyeController();
  readonly lipSyncController = new LipSyncController();
  readonly expressionController = new ExpressionController(180);
  readonly gestureController = new CompanionGestureController();
  readonly backgroundController = new BackgroundController('auto');

  private lastSignature = '';
  private baseCacheCanvas: HTMLCanvasElement | null = null;
  private baseCacheKey = '';
  private metrics: RenderDrawMetrics = {
    drawCalls: 0,
    skippedNoChange: 0,
    lastFrameDurationMs: 0,
  };

  constructor(assets?: AssetManager) {
    this.assets = assets ?? new AssetManager();
  }

  getMetrics(): RenderDrawMetrics {
    return { ...this.metrics };
  }

  step(
    machineInput: StateMachineInput,
    settings: CharacterV2Settings,
    readMouth: () => Mouth | undefined,
    nowMs: number
  ): {
    snapshot: CharacterStateSnapshot;
    needsContinuousAnimation: boolean;
    nextWakeMs: number;
  } {
    this.backgroundController.setPreference(settings.backgroundMode);
    const environment = this.backgroundController.resolve();
    const resolved = this.stateMachine.resolve({ ...machineInput, nowMs });

    const effectiveAnimations = settings.animationsEnabled && !settings.reducedMotion;
    const isHidden = resolved.lifecycleState === 'HIDDEN';

    const gestureCtx: GestureCheckContext = {
      enabled: effectiveAnimations && settings.handGestures,
      reducedMotion: settings.reducedMotion,
      isLiveCall:
        machineInput.sessionStatus === 'listening' ||
        machineInput.sessionStatus === 'speaking',
      isSpeaking: machineInput.sessionStatus === 'speaking',
      isListening:
        machineInput.sessionStatus === 'listening' ||
        machineInput.sessionStatus === 'mic_testing',
      isQuiet: machineInput.quietModeActive,
      isMicMuted: machineInput.micMuted,
      pendingApprovalCount: machineInput.pendingApprovalCount,
      emergencyStopped: machineInput.emergencyStopped,
    };

    const activeGesture: CharacterGesturePose =
      resolved.gesture !== 'none'
        ? resolved.gesture
        : this.gestureController.resolve(nowMs, gestureCtx);

    this.expressionController.setTarget(resolved.facialExpression, nowMs);
    const exprState = this.expressionController.getState(nowMs);

    const blink = this.eyeController.step(nowMs, {
      enabled: effectiveAnimations && settings.naturalBlinking && resolved.allowBlinking,
      hidden: isHidden,
      reducedMotion: settings.reducedMotion,
    });

    const viseme: CharacterVisemeKey =
      resolved.allowLipSync && !machineInput.outputMuted && effectiveAnimations && settings.lipSync
        ? this.lipSyncController.step({
            allowLipSync: true,
            enabled: true,
            reducedMotion: settings.reducedMotion,
            mouth: readMouth(),
            nowMs,
          })
        : this.lipSyncController.reset();

    const snapshot: CharacterStateSnapshot = {
      state: resolved.lifecycleState,
      expression: exprState.current,
      gesture: activeGesture,
      blink,
      viseme,
      environment,
      hidden: isHidden,
      speaking: resolved.allowLipSync,
      quiet: machineInput.quietModeActive,
      micMuted: machineInput.micMuted,
    };

    const needsContinuousAnimation =
      !isHidden &&
      (resolved.allowLipSync ||
        blink !== 'open' ||
        (effectiveAnimations && exprState.transitioning));

    const nextWakeMs = isHidden
      ? 2000
      : needsContinuousAnimation
        ? 16
        : this.eyeController.msUntilNextChange(nowMs, {
            enabled: effectiveAnimations && settings.naturalBlinking && resolved.allowBlinking,
            hidden: isHidden,
            reducedMotion: settings.reducedMotion,
          });

    return { snapshot, needsContinuousAnimation, nextWakeMs };
  }

  private ensureBaseComposite(
    gesture: CharacterGesturePose,
    expression: CharacterFacialExpression,
    prevExpression: CharacterFacialExpression,
    blend: number
  ): HTMLCanvasElement | null {
    const masterImg = this.assets.getCached(NAINA_V2_ASSETS.masterIdle.url);
    if (!masterImg) return null;

    const gestureEntry = getGestureAsset(gesture);
    const gestureImg = gestureEntry ? this.assets.getCached(gestureEntry.url) : null;
    if (gestureEntry && !gestureImg) {
      void this.assets.load(gestureEntry.url);
    }

    const exprEntry = getExpressionAsset(expression);
    const exprImg = exprEntry ? this.assets.getCached(exprEntry.url) : null;
    if (exprEntry && !exprImg) {
      void this.assets.load(exprEntry.url);
    }

    const prevExprEntry = getExpressionAsset(prevExpression);
    const prevExprImg =
      blend < 0.99 && prevExprEntry ? this.assets.getCached(prevExprEntry.url) : null;

    const key = [
      gestureImg ? gesture : 'none',
      exprImg ? expression : 'neutral',
      prevExprImg ? prevExpression : 'none',
      blend < 0.99 ? Math.round(blend * 20) : 20,
    ].join('|');

    const { canvasWidth, canvasHeight, expressionOverlayBox } = NAINA_V2_ANCHORS;
    if (!this.baseCacheCanvas && typeof document !== 'undefined') {
      this.baseCacheCanvas = document.createElement('canvas');
      this.baseCacheCanvas.width = canvasWidth;
      this.baseCacheCanvas.height = canvasHeight;
    }
    if (!this.baseCacheCanvas) return null;

    if (this.baseCacheKey === key) {
      return this.baseCacheCanvas;
    }

    const bctx = this.baseCacheCanvas.getContext('2d');
    if (!bctx) return null;
    bctx.clearRect(0, 0, canvasWidth, canvasHeight);
    bctx.drawImage(gestureImg ?? masterImg, 0, 0, canvasWidth, canvasHeight);

    if (prevExprImg && blend < 0.99) {
      bctx.save();
      bctx.globalAlpha = 1 - blend;
      bctx.drawImage(
        prevExprImg,
        expressionOverlayBox.x,
        expressionOverlayBox.y,
        expressionOverlayBox.width,
        expressionOverlayBox.height
      );
      bctx.restore();
    }

    if (exprImg) {
      bctx.save();
      bctx.globalAlpha = blend < 0.99 ? blend : 1;
      bctx.drawImage(
        exprImg,
        expressionOverlayBox.x,
        expressionOverlayBox.y,
        expressionOverlayBox.width,
        expressionOverlayBox.height
      );
      bctx.restore();
    }

    this.baseCacheKey = key;
    return this.baseCacheCanvas;
  }

  drawToCanvas(
    canvas: HTMLCanvasElement,
    snapshot: CharacterStateSnapshot,
    nowMs: number,
    forceRedraw = false,
    options: { fitMode?: 'cover' | 'contain-floating' } = {}
  ): boolean {
    if (snapshot.hidden && !forceRedraw) {
      return false;
    }

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const exprState = this.expressionController.getState(nowMs);
    const baseCanvas = this.ensureBaseComposite(
      snapshot.gesture,
      snapshot.expression,
      exprState.previous,
      exprState.blend
    );
    if (!baseCanvas) {
      return false;
    }

    const blinkEntry = getBlinkAsset(snapshot.blink);
    const blinkImg = blinkEntry ? this.assets.getCached(blinkEntry.url) : null;
    if (blinkEntry && !blinkImg) {
      void this.assets.load(blinkEntry.url);
    }

    const shouldDrawViseme =
      snapshot.speaking || snapshot.quiet || snapshot.viseme !== 'rest';
    const visemeEntry = shouldDrawViseme ? getVisemeAsset(snapshot.viseme) : null;
    const visemeImg = visemeEntry ? this.assets.getCached(visemeEntry.url) : null;
    if (visemeEntry && !visemeImg) {
      void this.assets.load(visemeEntry.url);
    }

    const fitMode = options.fitMode || 'cover';
    const sig = [
      canvas.width,
      canvas.height,
      fitMode,
      this.baseCacheKey,
      blinkImg ? snapshot.blink : 'open',
      visemeImg ? snapshot.viseme : 'expr-mouth',
    ].join('|');

    if (!forceRedraw && sig === this.lastSignature) {
      this.metrics.skippedNoChange += 1;
      return false;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    const { canvasWidth, canvasHeight, eyesOverlayBox, mouthOverlayBox } = NAINA_V2_ANCHORS;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const cw = canvas.width;
    const ch = canvas.height;
    const floating = fitMode === 'contain-floating';
    const top = floating ? .108 : (cw/ch < .88 ? .108 : .032);
    const scale = Math.min(cw/canvasWidth * 1.17, ch*(1-top)/(floating ? 1800 : 1610));
    const drawW = canvasWidth * scale;
    const drawH = canvasHeight * scale;
    const dx = (cw - drawW) / 2;
    const dy = top * ch;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(baseCanvas, dx, dy, drawW, drawH);

    if (blinkImg) {
      ctx.drawImage(
        blinkImg,
        dx + eyesOverlayBox.x * scale,
        dy + eyesOverlayBox.y * scale,
        eyesOverlayBox.width * scale,
        eyesOverlayBox.height * scale
      );
    }

    if (visemeImg) {
      ctx.drawImage(
        visemeImg,
        dx + mouthOverlayBox.x * scale,
        dy + mouthOverlayBox.y * scale,
        mouthOverlayBox.width * scale,
        mouthOverlayBox.height * scale
      );
    }
    ctx.restore();

    this.lastSignature = sig;
    this.metrics.drawCalls += 1;
    this.metrics.lastFrameDurationMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return true;
  }

  invalidateDrawCache(): void {
    this.lastSignature = '';
  }

  dispose(): void {
    this.baseCacheCanvas = null;
    this.baseCacheKey = '';
    this.lastSignature = '';
    this.assets.dispose();
  }
}
