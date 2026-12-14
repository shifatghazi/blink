/**
 * Lenses: a colour grade plus optional face-tracked overlays drawn on canvas.
 *
 * Overlays receive landmarks in normalized [0, 1] coordinates and the canvas
 * size. They draw in un-mirrored video space; the camera applies the mirror
 * transform once for the whole frame, so overlays line up for free.
 */
import type { Landmarks } from "./faceTracker";

export interface Lens {
  id: string;
  name: string;
  /** Short label for the picker. */
  icon: string;
  /** CSS canvas filter applied to the camera frame. */
  colorFilter?: string;
  /** True if the lens needs the face tracker. */
  needsFace: boolean;
  draw?: (ctx: CanvasRenderingContext2D, faces: Landmarks[], w: number, h: number, t: number) => void;
}

// MediaPipe face mesh landmark indices used below.
const EYE_R_OUTER = 33;
const EYE_L_OUTER = 263;
const NOSE_BRIDGE = 168;
const FOREHEAD = 10;
const CHIN = 152;
const CHEEK_R = 205;
const CHEEK_L = 425;
const SIDE_R = 234;
const SIDE_L = 454;
/** Face silhouette, in order around the face. */
export const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148,
  176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];

interface Pt {
  x: number;
  y: number;
}

/** Face pose derived from landmarks, in pixels. */
export interface FacePose {
  at: (i: number) => Pt;
  angle: number; // roll, radians
  eyeDist: number;
  faceWidth: number;
  faceHeight: number;
}

export function facePose(lm: Landmarks, w: number, h: number): FacePose {
  const at = (i: number): Pt => ({ x: lm[i].x * w, y: lm[i].y * h });
  const r = at(EYE_R_OUTER);
  const l = at(EYE_L_OUTER);
  const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  return {
    at,
    angle: Math.atan2(l.y - r.y, l.x - r.x),
    eyeDist: dist(r, l),
    faceWidth: dist(at(SIDE_R), at(SIDE_L)),
    faceHeight: dist(at(FOREHEAD), at(CHIN)),
  };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * 0.28;
    ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
}

// ---------------------------------------------------------------------------

function drawShades(ctx: CanvasRenderingContext2D, faces: Landmarks[], w: number, h: number) {
  for (const lm of faces) {
    const p = facePose(lm, w, h);
    const c = p.at(NOSE_BRIDGE);
    const lensW = p.eyeDist * 0.6;
    const lensH = p.eyeDist * 0.42;
    const gap = p.eyeDist * 0.1;
    ctx.save();
    ctx.translate(c.x, c.y + p.eyeDist * 0.02);
    ctx.rotate(p.angle);
    for (const side of [-1, 1]) {
      const x = side < 0 ? -gap / 2 - lensW : gap / 2;
      const grad = ctx.createLinearGradient(0, -lensH / 2, 0, lensH / 2);
      grad.addColorStop(0, "rgba(30,20,60,0.95)");
      grad.addColorStop(1, "rgba(255,90,140,0.85)");
      ctx.fillStyle = grad;
      roundRect(ctx, x, -lensH / 2, lensW, lensH, lensH * 0.45);
      ctx.fill();
      ctx.lineWidth = Math.max(2, p.eyeDist * 0.03);
      ctx.strokeStyle = "#111";
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.35)"; // glint
      roundRect(ctx, x + lensW * 0.15, -lensH * 0.32, lensW * 0.25, lensH * 0.14, lensH * 0.07);
      ctx.fill();
    }
    ctx.beginPath(); // bridge
    ctx.moveTo(-gap / 2, -lensH * 0.15);
    ctx.quadraticCurveTo(0, -lensH * 0.32, gap / 2, -lensH * 0.15);
    ctx.stroke();
    ctx.restore();
  }
}

function drawCrown(ctx: CanvasRenderingContext2D, faces: Landmarks[], w: number, h: number, t: number) {
  for (const lm of faces) {
    const p = facePose(lm, w, h);
    const top = p.at(FOREHEAD);
    const cw = p.faceWidth * 0.75;
    const ch = cw * 0.45;
    ctx.save();
    ctx.translate(top.x, top.y);
    ctx.rotate(p.angle);
    ctx.translate(0, -p.faceHeight * 0.08); // sit just above the hairline
    const grad = ctx.createLinearGradient(0, -ch, 0, 0);
    grad.addColorStop(0, "#fff3a3");
    grad.addColorStop(1, "#e0a100");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-cw / 2, 0);
    ctx.lineTo(-cw / 2, -ch * 0.55);
    ctx.lineTo(-cw / 4, -ch * 0.25);
    ctx.lineTo(0, -ch);
    ctx.lineTo(cw / 4, -ch * 0.25);
    ctx.lineTo(cw / 2, -ch * 0.55);
    ctx.lineTo(cw / 2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = Math.max(2, cw * 0.015);
    ctx.strokeStyle = "#8a5a00";
    ctx.stroke();
    const pulse = 0.85 + 0.15 * Math.sin(t / 250);
    const gems: [number, string][] = [
      [-cw / 3, "#ff4f7b"],
      [0, "#3ad6ff"],
      [cw / 3, "#7cff6b"],
    ];
    for (const [gx, color] of gems) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(gx, -ch * 0.14, cw * 0.045 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawSparkle(ctx: CanvasRenderingContext2D, faces: Landmarks[], w: number, h: number, t: number) {
  for (const lm of faces) {
    const p = facePose(lm, w, h);
    for (const idx of [CHEEK_R, CHEEK_L]) {
      const c = p.at(idx);
      const r = p.faceWidth * 0.12;
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
      g.addColorStop(0, "rgba(255,105,150,0.55)");
      g.addColorStop(1, "rgba(255,105,150,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Stars orbiting the head.
    const center = p.at(NOSE_BRIDGE);
    const rx = p.faceWidth * 0.75;
    const ry = p.faceHeight * 0.75;
    for (let i = 0; i < 7; i++) {
      const a = t / 1400 + (i * Math.PI * 2) / 7;
      const x = center.x + Math.cos(a) * rx;
      const y = center.y - p.faceHeight * 0.15 + Math.sin(a) * ry * 0.45;
      const twinkle = 0.6 + 0.4 * Math.sin(t / 180 + i * 1.7);
      ctx.fillStyle = `rgba(255,245,200,${twinkle})`;
      star(ctx, x, y, p.faceWidth * 0.08 * twinkle);
    }
  }
}

function drawNeon(ctx: CanvasRenderingContext2D, faces: Landmarks[], w: number, h: number, t: number) {
  const hue = (t / 20) % 360;
  for (const lm of faces) {
    const p = facePose(lm, w, h);
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(3, p.faceWidth * 0.02);
    ctx.strokeStyle = `hsl(${hue} 100% 65%)`;
    ctx.shadowColor = `hsl(${hue} 100% 55%)`;
    ctx.shadowBlur = p.faceWidth * 0.08;
    ctx.beginPath();
    FACE_OVAL.forEach((i, k) => {
      const q = p.at(i);
      if (k === 0) ctx.moveTo(q.x, q.y);
      else ctx.lineTo(q.x, q.y);
    });
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }
}

export const LENSES: Lens[] = [
  { id: "none", name: "Clear", icon: "○", needsFace: false },
  { id: "shades", name: "Shades", icon: "◐", needsFace: true, draw: drawShades },
  { id: "crown", name: "Crown", icon: "♛", needsFace: true, draw: drawCrown },
  { id: "sparkle", name: "Sparkle", icon: "✦", needsFace: true, draw: drawSparkle },
  {
    id: "neon",
    name: "Neon",
    icon: "◎",
    needsFace: true,
    colorFilter: "brightness(0.7) contrast(1.2)",
    draw: drawNeon,
  },
  { id: "noir", name: "Noir", icon: "◑", needsFace: false, colorFilter: "grayscale(1) contrast(1.35)" },
  {
    id: "golden",
    name: "Golden",
    icon: "☀",
    needsFace: false,
    colorFilter: "sepia(0.35) saturate(1.4) brightness(1.06)",
  },
  { id: "vapor", name: "Vapor", icon: "◇", needsFace: false, colorFilter: "hue-rotate(200deg) saturate(1.6)" },
];

/**
 * Exponential moving average over landmarks to remove jitter between detector
 * frames. Higher alpha follows motion faster; lower alpha is smoother.
 */
export function smoothFaces(prev: Landmarks[] | null, next: Landmarks[], alpha = 0.55): Landmarks[] {
  if (!prev || prev.length !== next.length) return next;
  return next.map((face, f) => {
    const old = prev[f];
    if (!old || old.length !== face.length) return face;
    return face.map((pt, i) => ({
      x: old[i].x + (pt.x - old[i].x) * alpha,
      y: old[i].y + (pt.y - old[i].y) * alpha,
      z: old[i].z + (pt.z - old[i].z) * alpha,
      visibility: pt.visibility,
    }));
  });
}
