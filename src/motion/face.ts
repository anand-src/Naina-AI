import type { ExpressionPose } from './emotion';
import { unit, type Mouth } from './speech';

type Ctx = CanvasRenderingContext2D;
type Paint = string | CanvasGradient;

function fill(g: Ctx, d: string, color: Paint) {
  g.fillStyle = color;
  g.fill(new Path2D(d));
}

// Work in the uploaded painting's 2688 x 1512 coordinate system. Each eye
// has its own lash curve and lid margins; the far eye is foreshortened.
const eyes = [
  { x: 1017, y: 526, angle: 0.16, sx: 1, sy: 1, px: 1082, py: 543, rx: 35, ry: 36 },
  { x: 1359, y: 578, angle: 0.106, sx: -0.79, sy: 0.9, px: 1291, py: 584, rx: 28, ry: 32 },
];

export interface FaceEyeOptions {
  blinkLeft: number;
  blinkRight: number;
  dx: number;
  dy: number;
  browLeft: number;
  browRight: number;
  eyeOpen: number;
  happySquint: number;
}

export function drawEyes(
  g: Ctx,
  photo: HTMLImageElement,
  blinkOrOpts: number | FaceEyeOptions,
  dx = 0,
  dy = 0
) {
  const opts: FaceEyeOptions =
    typeof blinkOrOpts === 'number'
      ? {
          blinkLeft: blinkOrOpts,
          blinkRight: blinkOrOpts,
          dx,
          dy,
          browLeft: 0,
          browRight: 0,
          eyeOpen: 1,
          happySquint: 0,
        }
      : blinkOrOpts;

  eyes.forEach((e, idx) => {
    const rawBlink = idx === 0 ? opts.blinkLeft : opts.blinkRight;
    const rawBrow = idx === 0 ? opts.browLeft : opts.browRight;
    const b = unit(rawBlink);

    g.save();
    g.translate(e.x, e.y);
    g.rotate(e.angle);
    g.scale(e.sx, e.sy);

    // Subtle animated eyebrow above each eye matching Naina's dark brown hair tone.
    if (Math.abs(rawBrow) > 0.04 || b > 0.1) {
      const lift = -rawBrow * 15 + b * 6;
      const tilt = rawBrow * (idx === 0 ? -6 : 6);
      const browAlpha = Math.min(0.84, 0.34 + Math.abs(rawBrow) * 0.48 + b * 0.2);
      g.save();
      g.globalAlpha = browAlpha;
      g.strokeStyle = '#311c22';
      g.lineWidth = 5.4;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(4, -50 + lift - tilt * 0.4);
      g.quadraticCurveTo(64, -66 + lift, 122, -46 + lift + tilt);
      g.stroke();
      g.restore();
    }

    const widenOffset = Math.max(-7, Math.min(8, (opts.eyeOpen - 1) * -28));
    const lid = (o: number, c: number) => (o + (c - o) * b).toFixed(2);
    const start = lid(0, 14);
    const topPeakY = -49 + widenOffset;
    const edge =
      'M 0 ' +
      start +
      ' C 30 ' +
      lid(-31 + widenOffset * 0.7, 44) +
      ' 94 ' +
      lid(topPeakY, 55) +
      ' 128 ' +
      lid(0, 20);
    const lowerCurveY = 49 - opts.happySquint * 10;
    const boundary = new Path2D(
      edge + ' C 118 ' + (36 - opts.happySquint * 8) + ' 94 ' + lowerCurveY + ' 62 ' + (44 - opts.happySquint * 8) + ' Q 13 39 0 ' + start + 'Z'
    );

    if (b > 0.001 || opts.happySquint > 0.08) {
      const skin = g.createLinearGradient(0, -28, 0, 51);
      skin.addColorStop(0, e.sx > 0 ? '#dfaa97' : '#ebbfab');
      skin.addColorStop(0.58, e.sx > 0 ? '#e6b5a3' : '#eac2ac');
      skin.addColorStop(1, e.sx > 0 ? '#eab5a7' : '#ebc5b1');
      g.globalAlpha = Math.max(unit(b * 4), unit(opts.happySquint * 0.7));
      fill(
        g,
        'M -7 -5 C 26 -32 82 -58 116 -21 Q 142 -2 125 33 C 111 50 64 57 30 39 Q 6 29 -7 -5',
        skin
      );
      g.globalAlpha = 1;
    }

    if (b < 0.97) {
      g.save();
      g.clip(boundary);
      g.scale(1 / e.sx, 1 / e.sy);
      g.rotate(-e.angle);
      g.translate(-e.x, -e.y);
      if (b > 0.001) {
        g.drawImage(photo, e.px - 90, e.py - 65, 180, 135, e.px - 90, e.py - 65, 180, 135);
      }
      if (Math.abs(opts.dx) + Math.abs(opts.dy) > 0.03) {
        g.beginPath();
        g.ellipse(e.px, e.py, e.rx + 5, e.ry + 1, e.sx > 0 ? 0.08 : 0.46, 0, 2 * Math.PI);
        g.clip();
        g.drawImage(
          photo,
          e.px - 58,
          e.py - 52,
          116,
          105,
          e.px - 58 + opts.dx,
          e.py - 52 + opts.dy,
          116,
          105
        );
      }
      g.restore();
    }

    if (b > 0.001) {
      g.globalAlpha = unit(b * 6);
      const lash = g.createLinearGradient(0, 0, 128, 0);
      lash.addColorStop(0, '#44241f');
      lash.addColorStop(0.46, '#28191f');
      lash.addColorStop(1, '#522c28');
      fill(
        g,
        edge +
          ' C 92 ' +
          lid(-61, 48) +
          ' 31 ' +
          lid(-43, 34) +
          ' -15 ' +
          lid(-5, 7) +
          ' Q -5 ' +
          start +
          ' 0 ' +
          start,
        lash
      );
      fill(
        g,
        'M 22 ' +
          lid(-15, 26) +
          ' Q 12 ' +
          lid(-13, 26) +
          ' 1 ' +
          lid(-22, 16) +
          ' Q 10 ' +
          lid(-8, 33) +
          ' 25 ' +
          lid(-9, 32),
        lash
      );
      fill(
        g,
        'M 38 ' +
          lid(-22, 32) +
          ' Q 29 ' +
          lid(-22, 32) +
          ' 20 ' +
          lid(-30, 24) +
          ' Q 25 ' +
          lid(-18, 36) +
          ' 40 ' +
          lid(-17, 37),
        lash
      );
      g.globalAlpha = 0.28 * b;
      g.strokeStyle = '#955146';
      g.lineWidth = 1.8;
      g.stroke(new Path2D('M 18 3 Q 54 -12 109 5'));
    }

    g.restore();
  });
}

export function drawBlush(g: Ctx, blush: number) {
  if (blush <= 0.03) return;
  const alpha = Math.min(0.32, blush * 0.3);
  const spots = [
    { x: 1038, y: 635, rx: 46, ry: 22 },
    { x: 1320, y: 668, rx: 38, ry: 19 },
  ];
  g.save();
  for (const s of spots) {
    const grad = g.createRadialGradient(s.x, s.y, 4, s.x, s.y, s.rx);
    grad.addColorStop(0, `rgba(242, 128, 158, ${alpha})`);
    grad.addColorStop(1, 'rgba(242, 128, 158, 0)');
    g.save();
    g.translate(s.x, s.y);
    g.scale(1, s.ry / s.rx);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, s.rx, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  g.restore();
}

export function drawMouth(g: Ctx, { open, round, wide, viseme }: Mouth, smile = 0) {
  const effectiveSmile = Math.max(-1, Math.min(1, smile));
  const needsClosedExpression = open < 0.017 && Math.abs(effectiveSmile) >= 0.14;
  if (open < 0.017 && !needsClosedExpression) return;

  g.save();
  g.translate(1171, 717);
  g.rotate(0.175);

  const a = unit(open);
  const visemeClosedSmile = needsClosedExpression;
  const maskStrength = visemeClosedSmile
    ? unit((Math.abs(effectiveSmile) - 0.1) * 1.6)
    : unit(a * 9);

  // Smooth radial skin blend across the lip zone prevents any double-mouth overlap against the painted face.
  const skin = g.createRadialGradient(0, 4, 0, 0, 4, 54);
  skin.addColorStop(0, '#ebc6b6');
  skin.addColorStop(0.78, '#eac6b6');
  skin.addColorStop(1, 'rgba(234,194,178,0)');
  g.globalAlpha = maskStrength;
  g.save();
  g.scale(1, 0.56);
  g.fillStyle = skin;
  g.fillRect(-55, -52, 110, 112);
  g.restore();

  if (visemeClosedSmile) {
    const cornerLift = -effectiveSmile * 9.5;
    const width = 34 + Math.max(0, effectiveSmile) * 9;
    const ctrlY = cornerLift > 0 ? -cornerLift * 0.85 : 6.5;
    g.globalAlpha = Math.min(0.96, 0.72 + Math.abs(effectiveSmile) * 0.24);
    g.strokeStyle = '#753737';
    g.lineWidth = 2.2;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(-width, cornerLift);
    g.quadraticCurveTo(0, ctrlY, width, cornerLift);
    g.stroke();
    g.restore();
    return;
  }

  const r = round * a;
  const visemeWideBoost = viseme === 'E' || viseme === 'I' ? 4 : viseme === 'MBP' ? -5 : 0;
  const smileWidthBoost = Math.max(-4, effectiveSmile * 5.5);
  const smileCornerLift = -effectiveSmile * 4.5 * (1 - r * 0.7);
  const w = Math.max(16, 39 + wide * a * 10 - r * 19 + visemeWideBoost + smileWidthBoost);
  const h = Math.max(2, 2 + a * (31 + 7 * round - 6 * wide));
  const top = 4 - h * (0.32 + r * 0.23);
  const bottom = top + h;
  const corner = top + h * (0.2 + r * 0.21) + smileCornerLift;

  const mouth = new Path2D();
  mouth.moveTo(-w, corner);
  mouth.bezierCurveTo(-w * 0.53, top - 1, w * 0.4, top - 1, w, corner);
  mouth.bezierCurveTo(w * 0.56, bottom + h * 0.33, -w * 0.52, bottom + h * 0.33, -w, corner);

  const cavity = g.createLinearGradient(0, top, 0, bottom);
  cavity.addColorStop(0, '#421b24');
  cavity.addColorStop(0.7, '#8a343c');
  cavity.addColorStop(1, '#b9565c');
  g.fillStyle = cavity;
  g.fill(mouth);

  g.save();
  g.clip(mouth);
  g.fillStyle = '#dc7376';
  g.beginPath();
  g.ellipse(2, bottom + 2, w * 0.69, h * 0.45, 0, 0, Math.PI * 2);
  g.fill();
  if (a > 0.11 && viseme !== 'MBP') {
    const t = Math.min(6, h * 0.25) * (1 - 0.9 * r);
    fill(
      g,
      'M ' +
        -w +
        ' ' +
        (top - 4) +
        ' H ' +
        w +
        ' V ' +
        top +
        ' Q 0 ' +
        (top + t * 1.8) +
        ' ' +
        -w +
        ' ' +
        top,
      '#fff0dc'
    );
  }
  g.restore();

  g.strokeStyle = '#753737';
  g.lineWidth = 1.65;
  g.stroke(mouth);
  g.globalAlpha = maskStrength * 0.7;
  g.fillStyle = '#fff2e5';
  g.beginPath();
  g.ellipse(5, bottom + 5, 3.1, 1.4, 0, 0, Math.PI * 2);
  g.fill();
  g.restore();
}

export function drawFacialOverlays(
  g: Ctx,
  photo: HTMLImageElement,
  mouth: Mouth,
  pose: ExpressionPose,
  blinkLeft: number,
  blinkRight: number,
  dx: number,
  dy: number,
  enableBlinking: boolean
) {
  drawBlush(g, pose.blush);
  drawEyes(g, photo, {
    blinkLeft: enableBlinking ? Math.max(blinkLeft, pose.winkLeft) : pose.winkLeft,
    blinkRight: enableBlinking ? Math.max(blinkRight, pose.winkRight) : pose.winkRight,
    dx,
    dy,
    browLeft: pose.browLeft,
    browRight: pose.browRight,
    eyeOpen: pose.eyeOpen,
    happySquint: pose.happySquint,
  });
  drawMouth(g, mouth, pose.smile);
}
