import {
  DEFAULT_CHARACTER_SETTINGS,
  type CharacterSettings,
} from './animationController';
import {
  createNeutralPose,
  EXPRESSION_PRESETS,
  interpolatePose,
  scalePoseForIntensity,
  type ExpressionPose,
  type ExpressionState,
} from './emotion';
import { drawFacialOverlays } from './face';
import { GestureController, type Gesture } from './gestureController';
import { rest, unit, type Mouth } from './speech';

export type { Gesture };
export type Mode = 'ready' | 'listening' | 'speaking';

export interface CharacterFrame {
  mode: Mode;
  expression?: ExpressionState;
  mouth: Mouth;
  level: number;
  reduced: boolean;
  settings?: CharacterSettings;
}

const ease = (v: number) => {
  const q = unit(v);
  return q * q * (3 - 2 * q);
};
const pulse = (t: number, up: number, hold: number, down: number) =>
  ease(t / up) * (1 - ease((t - up - hold) / down));
const approach = (v: number, target: number, dt: number, tau: number) =>
  v + (target - v) * (1 - Math.exp(-dt / tau));

// The silhouette is traced in the SOURCE art's native coordinates. Split the
// character at the collar. The headset hand travels with the head, while
// the torso pivots from below the desk. Independent artwork fills the room.
const outline = `M 271 1512 Q 263 1312 343 1112
 C 277 1126 219 1091 216 1028 Q 234 1117 342 1091
 Q 354 978 459 900 Q 493 861 511 820
 C 539 763 604 686 647 641 Q 640 562 724 440
 Q 769 370 816 281 C 882 158 965 63 1163 94
 Q 1345 85 1427 261 Q 1529 421 1516 531
 Q 1506 464 1475 409 Q 1494 527 1467 582
 L 1517 619 L 1548 694 L 1555 765
 Q 1601 816 1628 873 Q 1688 894 1699 925
 Q 1730 946 1748 974 Q 1878 1009 1913 910
 Q 1899 1003 1762 997 Q 1996 1190 1882 1345
 Q 1917 1288 1901 1225 Q 1873 1314 1829 1343
 Q 1831 1519 1515 1456 L 1509 1512 Z
 M 665 617 C 670 529 727 456 781 381
 Q 764 459 743 508 Q 718 559 665 617 Z
 M 666 641 Q 701 599 738 558 Q 691 637 673 683 Z
 M 523 827 Q 553 761 649 657 L 665 715 Q 631 758 591 780 Z
 M 389 1078 C 385 1000 430 949 483 910
 Q 465 959 479 1024 L 393 1084 Z`;

function layer(photo: HTMLImageElement, head: boolean) {
  const c = document.createElement('canvas');
  const top = head ? 0 : 800;
  c.width = 1790;
  c.height = head ? 975 : 712;
  const g = c.getContext('2d')!;
  g.translate(-180, -top);
  g.clip(new Path2D(outline), 'evenodd');
  g.drawImage(photo, 0, 0);
  if (head) {
    g.globalCompositeOperation = 'destination-in';
    const a = g.createLinearGradient(0, 816, 0, 974);
    a.addColorStop(0, '#000');
    a.addColorStop(1, 'transparent');
    g.fillStyle = a;
    g.fillRect(180, 0, 1790, 975);
  }
  return c;
}

export async function loadImage(url: string) {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

type Ctx = CanvasRenderingContext2D;
function arm(g: Ctx, hands: HTMLImageElement, type: 'wave' | 'point', t: number, narrow: number) {
  if (t < 0 || t > 2.8) return;
  const wave = type === 'wave';
  const rise = pulse(t, 0.53, wave ? 1.6 : 1.42, 0.61);
  if (!rise) return;
  const cycle = Math.max(0, t - 0.36);
  const beat = Math.sin(7.8 * cycle);
  // Elbow leads, then the wrist follows. Keep the cuff joined to the forearm.
  const size = 1.04 - 0.19 * narrow;
  const wx = 735 + 151 * narrow - 95 * rise + (wave ? 27 * beat : 9 * Math.sin(cycle * 4)) * rise;
  const wy =
    2040 -
    (1152 + 38 * (wave ? Math.sin(cycle * 3.9) : Math.sin(cycle * 6))) * rise +
    55 * narrow;
  const forearm = (wave ? -0.04 : -0.17) + 0.105 * beat * rise + 0.25 * (1 - rise);
  const wrist = wave
    ? 0.18 + 0.225 * Math.sin(7.8 * cycle - 0.6) * rise
    : 0.015 + 0.085 * Math.sin(5 * cycle);
  const center = wave ? 425 : 1161;
  g.save();
  g.translate(wx, wy);
  g.scale(size, size);
  g.rotate(forearm);
  const draw = (y: number, h: number) =>
    g.drawImage(hands, center - 265, y, 530, h, -265, y - 395, 530, h);
  g.drawImage(hands, center - 265, 971, 530, 53, -265, 628, 530, 360);
  draw(395, 629);
  g.save();
  g.beginPath();
  g.moveTo(-250, -395);
  g.lineTo(250, -395);
  g.lineTo(250, -20);
  g.lineTo(66, 5);
  g.lineTo(51, 34);
  g.quadraticCurveTo(0, 45, -50, 33);
  g.lineTo(-65, 5);
  g.lineTo(-250, -20);
  g.closePath();
  g.clip();
  g.translate(0, 23);
  g.rotate(wrist);
  g.translate(0, -23);
  draw(0, 434);
  g.restore();
  g.restore();
}

export class Character {
  private g: Ctx;
  private body: HTMLCanvasElement;
  private head: HTMLCanvasElement;
  private gestures = new GestureController();
  private pose: ExpressionPose = createNeutralPose();
  private last = 0;
  private lookAt = 1.25;
  private lookX = 0;
  private lookY = 0;
  private x = 0;
  private y = 0;
  private speaking = 0;
  private listening = 0;
  private lips: Mouth = { ...rest };
  private mode: Mode = 'ready';
  private expression: ExpressionState = 'neutral';
  private greeted = false;
  private spoken = 0;
  private start: number | undefined;
  private width = 1;
  private height = 1;
  private logicalW = 1;
  private logicalH = 1;

  constructor(
    private canvas: HTMLCanvasElement,
    private photo: HTMLImageElement,
    private room: HTMLImageElement,
    private hands: HTMLImageElement
  ) {
    this.g = canvas.getContext('2d', { alpha: false })!;
    this.body = layer(photo, false);
    this.head = layer(photo, true);
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2, 1920 / width, 1350 / height);
    this.width = this.canvas.width = Math.round(width * ratio);
    this.height = this.canvas.height = Math.round(height * ratio);
    this.logicalH = Math.min(2450, Math.max(1512, (1190 * height) / width));
    this.logicalW = (this.logicalH * width) / height;
  }

  gesture(name: Gesture, options: { allowHands?: boolean; bypassCooldown?: boolean } = {}) {
    return this.gestures.trigger(name, this.last, options);
  }

  draw(now: number, frame: CharacterFrame) {
    this.start ??= now;
    const t = (now - this.start) / 1000;
    const dt = Math.max(0, Math.min(0.12, t - this.last));
    this.last = t;

    const g = this.g;
    const settings = frame.settings ?? DEFAULT_CHARACTER_SETTINGS;
    const activeMotion = settings.enabled && !frame.reduced;
    const { mode, mouth, level } = frame;
    const targetExpr: ExpressionState = frame.expression ?? (mode === 'listening' ? 'listening' : 'neutral');

    if (mode !== this.mode) {
      if (mode === 'listening') {
        this.gestures.trigger('nod', t, { allowHands: settings.handGestures });
      }
      if (mode === 'speaking') {
        this.spoken = t;
        if (!this.greeted && settings.handGestures && activeMotion) {
          this.gestures.trigger('wave', t, { allowHands: true });
          this.greeted = true;
        } else {
          this.gestures.trigger('nod', t, { allowHands: settings.handGestures });
        }
      }
      if (mode === 'ready') {
        this.greeted = false;
      }
      this.mode = mode;
    }

    if (targetExpr !== this.expression) {
      this.expression = targetExpr;
      if (targetExpr === 'greeting' && settings.handGestures && activeMotion) {
        this.gestures.trigger('wave', t, { allowHands: true });
      } else if (targetExpr === 'playful' && activeMotion) {
        this.gestures.trigger('wink', t, { bypassCooldown: true });
      } else if (targetExpr === 'success' && activeMotion) {
        this.gestures.trigger('nod', t, { bypassCooldown: true });
      } else if (targetExpr === 'confused' && activeMotion) {
        this.gestures.trigger('shake', t);
      }
    }

    if (
      activeMotion &&
      settings.handGestures &&
      mode === 'speaking' &&
      mouth.open > 0.22 &&
      t - this.spoken > 3 &&
      this.gestures.canTriggerSpeakingPoint(t)
    ) {
      this.gestures.trigger('point', t, { allowHands: true });
    }

    const basePreset = EXPRESSION_PRESETS[targetExpr] ?? EXPRESSION_PRESETS.neutral;
    const scaledPreset = scalePoseForIntensity(basePreset, settings.intensity);
    this.pose = activeMotion
      ? interpolatePose(this.pose, scaledPreset, dt, 0.28)
      : scaledPreset;

    const blinkElapsed = this.gestures.stepBlinks(t, activeMotion && settings.naturalBlinking);
    const naturalBlink = activeMotion && settings.naturalBlinking
      ? pulse(blinkElapsed, 0.072, 0.036, 0.115)
      : 0;
    const winkPulse = activeMotion ? pulse(this.gestures.getWinkElapsed(t), 0.09, 0.16, 0.14) : 0;
    const blinkLeft = naturalBlink;
    const blinkRight = Math.max(naturalBlink, winkPulse);

    if (t > this.lookAt) {
      // Irregular idle gaze timing feels much more alive than a constant metronome.
      this.lookAt = t + (targetExpr === 'idle' ? 2.4 + Math.random() * 2.8 : 1.2 + Math.random() * 2.1);
      const jitter = targetExpr === 'idle' ? 5 : 8;
      this.lookX = Math.random() < 0.4 ? 0 : Math.random() * jitter - jitter / 2;
      this.lookY = Math.random() * 3 - 1.5;
    }

    this.x = approach(this.x, activeMotion ? this.lookX + this.pose.gazeBiasX : 0, dt, 0.07);
    this.y = approach(this.y, activeMotion ? this.lookY + this.pose.gazeBiasY : 0, dt, 0.075);
    this.speaking = approach(this.speaking, mode === 'speaking' ? 1 : 0, dt, 0.19);
    this.listening = approach(this.listening, mode === 'listening' ? 1 : 0, dt, 0.21);

    const a = this.lips;
    if (mode !== 'speaking' || !settings.lipSync) {
      if (targetExpr === 'surprised' && activeMotion) {
        a.open = approach(a.open, 0.16, dt, 0.08);
        a.round = approach(a.round, 0.86, dt, 0.08);
        a.wide = approach(a.wide, 0, dt, 0.08);
        a.viseme = 'O';
      } else {
        Object.assign(a, rest);
      }
    } else {
      a.open = approach(a.open, mouth.open, dt, mouth.open > a.open ? 0.031 : 0.041);
      a.round = approach(a.round, mouth.round, dt, 0.057);
      a.wide = approach(a.wide, mouth.wide, dt, 0.05);
      a.viseme = mouth.viseme;
    }

    const headScale = activeMotion && settings.headMovement ? this.pose.motionScale : 0;
    const breathScale = activeMotion ? 1 : 0;
    const breath = Math.sin(t * 1.46 * this.pose.breathRate) * breathScale;
    const lean =
      (activeMotion ? Math.sin(0.83 * t) * 0.008 * this.pose.motionScale : 0) +
      (settings.headMovement ? this.pose.leanBias + 0.011 * this.listening : 0);
    const nod = headScale ? pulse(this.gestures.getNodElapsed(t), 0.22, 0.04, 0.38) : 0;
    const shake = headScale
      ? pulse(this.gestures.getShakeElapsed(t), 0.15, 0.32, 0.25) * Math.sin(t * 11.5)
      : 0;
    const bob =
      nod * 14 +
      headScale * this.speaking * (Math.sin(t * 5.1) * 3.2 + 5.5 * a.open);
    const turn =
      headScale *
        (0.017 * Math.sin(0.93 * t + 0.4) +
          0.01 * Math.sin(0.51 * t) +
          this.listening * 0.016 -
          this.speaking * 0.014 -
          0.02 * nod +
          shake * 0.035) +
      (settings.headMovement ? this.pose.headTilt : 0);

    const w = this.logicalW;
    const h = this.logicalH;
    const narrow = unit((1590 - w) / 405);
    const left =
      Math.max(0, Math.min(2688 - w, 1120 - 64 * narrow - w * 0.5)) -
      Math.max(0, w - 2688) * 0.43;
    const scale = this.height / h;
    const margin = (h - 1512) * 0.29;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#141329';
    g.fillRect(0, 0, this.width, this.height);
    g.setTransform(scale, 0, 0, scale, -left * scale, margin * scale);
    // Room background renders independently of character tilt/motion.
    g.drawImage(this.room, Math.min(0, left), -margin, Math.max(2688, w), 1512 + margin);

    g.save();
    g.translate(1090, 1520 - 5 * breath);
    g.rotate(lean);
    g.translate(-1090, -1520);
    g.drawImage(this.body, 180, 800);

    g.translate(1130, 880 + bob);
    g.rotate(turn);
    g.translate(-1130, -880);
    g.drawImage(this.head, 180, 0);

    drawFacialOverlays(
      g,
      this.photo,
      a,
      this.pose,
      blinkLeft,
      blinkRight,
      this.x,
      this.y,
      activeMotion && settings.naturalBlinking
    );

    const glow = mode === 'speaking' ? a.open : level;
    if (glow > 0.005 && activeMotion) {
      g.globalCompositeOperation = 'screen';
      const l = g.createRadialGradient(838, 540, 5, 838, 540, 127);
      l.addColorStop(0, mode === 'speaking' ? '#d897ff' : '#8abaff');
      l.addColorStop(1, 'transparent');
      g.globalAlpha = unit(glow) * 0.6;
      g.fillStyle = l;
      g.fillRect(707, 409, 262, 262);
    }
    g.restore();

    const armState = this.gestures.getArmState(t);
    if (activeMotion && settings.handGestures && armState.active) {
      arm(g, this.hands, armState.type, armState.elapsed, narrow);
    }

    if (margin > 0) {
      const fade = g.createLinearGradient(0, 1100, 0, 1511);
      fade.addColorStop(0, 'rgba(20,19,41,0)');
      fade.addColorStop(1, '#141329');
      g.fillStyle = fade;
      g.fillRect(left, 1100, w, h - 1100);
    }
  }
}
