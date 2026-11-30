import { compileExpression, compileFunction, frameFunction, type Fn } from './plot';
import type { VisualSpec } from './types';

/*
 * The geometry behind the pictures under a solution: where the curves go, where they meet, how much
 * area they hold. Pure numbers, computed on the device; the drawing itself is in ui/Visuals.tsx.
 */

export const VIEW_W = 300;
export const VIEW_H = 170;

export interface Window {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Simpson's rule. Null when the function is not finite somewhere on the interval. */
export function integrate(f: Fn, a: number, b: number, n = 1000): number | null {
  const steps = n % 2 === 0 ? n : n + 1;
  const h = (b - a) / steps;
  let sum = f(a) + f(b);
  for (let k = 1; k < steps; k += 1) sum += f(a + k * h) * (k % 2 === 1 ? 4 : 2);
  const value = (sum * h) / 3;
  return Number.isFinite(value) ? value : null;
}

export function slope(f: Fn, x: number): number {
  const h = 1e-5 * Math.max(1, Math.abs(x));
  return (f(x + h) - f(x - h)) / (2 * h);
}

/** The vertical range that shows these functions on [x0, x1], ignoring the extremes of an asymptote. */
export function yRange(fns: Fn[], x0: number, x1: number, includeZero = true): { y0: number; y1: number } {
  const ys: number[] = [];
  for (const fn of fns) {
    for (let k = 0; k <= 240; k += 1) {
      const y = fn(x0 + ((x1 - x0) * k) / 240);
      if (Number.isFinite(y)) ys.push(y);
    }
  }
  ys.sort((a, b) => a - b);
  let y0 = ys.length ? ys[Math.floor(ys.length * 0.03)] : -1;
  let y1 = ys.length ? ys[Math.ceil(ys.length * 0.97) - 1] : 1;
  if (includeZero) {
    y0 = Math.min(y0, 0);
    y1 = Math.max(y1, 0);
  }
  if (y1 - y0 < 1e-6) {
    y0 -= 1;
    y1 += 1;
  }
  const pad = (y1 - y0) * 0.14;
  return { y0: y0 - pad, y1: y1 + pad };
}

export interface Projector {
  px: (x: number) => number;
  py: (y: number) => number;
}

export function projector(w: Window): Projector {
  return {
    px: (x) => ((x - w.x0) / (w.x1 - w.x0)) * VIEW_W,
    py: (y) => ((w.y1 - y) / (w.y1 - w.y0)) * VIEW_H,
  };
}

/** An SVG path of y = fn(x) across the window. The pen lifts at gaps and at asymptotes. */
export function curvePath(fn: Fn, w: Window, from = w.x0, to = w.x1, samples = 240): string {
  const { px, py } = projector(w);
  const span = w.y1 - w.y0;
  let d = '';
  let pen = false;
  let prev: number | null = null;
  for (let k = 0; k <= samples; k += 1) {
    const x = from + ((to - from) * k) / samples;
    const y = fn(x);
    if (!Number.isFinite(y)) {
      pen = false;
      prev = null;
      continue;
    }
    if (prev !== null && Math.abs(y - prev) > span) pen = false;
    const cy = Math.max(-VIEW_H, Math.min(2 * VIEW_H, py(y)));
    d += `${pen ? 'L' : 'M'}${px(x).toFixed(1)} ${cy.toFixed(1)} `;
    pen = true;
    prev = y;
  }
  return d.trim();
}

/** Where f and g meet, from the zeros of f − g, with a window around them. */
export function meetings(f: Fn, g: Fn): { points: { x: number; y: number }[]; window: Window } {
  const frame = frameFunction((x) => f(x) - g(x));
  const points = frame.roots.map((x) => ({ x, y: f(x) })).filter((p) => Number.isFinite(p.y));
  const x0 = frame.x0;
  const x1 = frame.x1;
  return { points, window: { x0, x1, ...yRange([f, g], x0, x1) } };
}

/** Points of a curve x(t), y(t), and a window with the same scale on both axes so circles stay round. */
export function curvePoints(xt: Fn, yt: Fn, a: number, b: number, samples = 400): { points: [number, number][]; window: Window } {
  const points: [number, number][] = [];
  for (let k = 0; k <= samples; k += 1) {
    const t = a + ((b - a) * k) / samples;
    const x = xt(t);
    const y = yt(t);
    if (Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) < 1e6 && Math.abs(y) < 1e6) points.push([x, y]);
  }
  if (points.length < 2) return { points, window: { x0: -1, x1: 1, y0: -1, y1: 1 } };
  let x0 = Math.min(...points.map((p) => p[0]));
  let x1 = Math.max(...points.map((p) => p[0]));
  let y0 = Math.min(...points.map((p) => p[1]));
  let y1 = Math.max(...points.map((p) => p[1]));
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  // Fit the larger extent and keep one unit the same length across and up.
  const half = Math.max((x1 - x0) / 2 / VIEW_W, (y1 - y0) / 2 / VIEW_H, 1e-6) * 1.15;
  x0 = cx - half * VIEW_W;
  x1 = cx + half * VIEW_W;
  y0 = cy - half * VIEW_H;
  y1 = cy + half * VIEW_H;
  return { points, window: { x0, x1, y0, y1 } };
}

/** Everything a picture needs, or null when its formulas cannot be read. */
export type VisualModel =
  | { kind: 'graph'; f: Fn; window: Window; roots: number[] }
  | { kind: 'intersection'; f: Fn; g: Fn; window: Window; points: { x: number; y: number }[] }
  | { kind: 'area'; f: Fn; window: Window; a: number; b: number; value: number | null }
  | { kind: 'tangent'; f: Fn; window: Window; a: number; fa: number; m: number }
  | { kind: 'unit_circle'; trig: 'sin' | 'cos' | 'tan'; angle: number | null }
  | { kind: 'parametric'; points: [number, number][]; window: Window };

export function visualModel(spec: VisualSpec): VisualModel | null {
  switch (spec.kind) {
    case 'graph': {
      const f = compileFunction(spec.f);
      if (!f) return null;
      const frame = frameFunction(f);
      return { kind: 'graph', f, window: frame, roots: frame.roots };
    }
    case 'intersection': {
      const f = compileFunction(spec.f);
      const g = spec.g ? compileFunction(spec.g) : null;
      if (!f || !g) return null;
      const { points, window } = meetings(f, g);
      return { kind: 'intersection', f, g, window, points };
    }
    case 'area': {
      const f = compileFunction(spec.f);
      if (!f || spec.a === undefined || spec.b === undefined) return null;
      const pad = Math.max(1, (spec.b - spec.a) * 0.3);
      const x0 = spec.a - pad;
      const x1 = spec.b + pad;
      return { kind: 'area', f, a: spec.a, b: spec.b, value: integrate(f, spec.a, spec.b), window: { x0, x1, ...yRange([f], x0, x1) } };
    }
    case 'tangent': {
      const f = compileFunction(spec.f);
      if (!f || spec.a === undefined) return null;
      const fa = f(spec.a);
      const m = slope(f, spec.a);
      if (!Number.isFinite(fa) || !Number.isFinite(m)) return null;
      // Centred on the point, tall enough for the curve to bend visibly around it, not for its far ends.
      const x0 = spec.a - 2.2;
      const x1 = spec.a + 2.2;
      let reach = 1;
      for (let k = 0; k <= 40; k += 1) {
        const y = f(spec.a - 1.4 + (2.8 * k) / 40);
        if (Number.isFinite(y)) reach = Math.max(reach, Math.abs(y - fa));
      }
      reach = Math.max(reach, Math.abs(m) * 1.2);
      return { kind: 'tangent', f, a: spec.a, fa, m, window: { x0, x1, y0: fa - reach * 1.25, y1: fa + reach * 1.25 } };
    }
    case 'unit_circle':
      return { kind: 'unit_circle', trig: spec.f === 'cos' || spec.f === 'tan' ? spec.f : 'sin', angle: spec.a ?? null };
    case 'parametric': {
      const xt = compileExpression(spec.f, { variable: 't' });
      const yt = spec.g ? compileExpression(spec.g, { variable: 't' }) : null;
      if (!xt || !yt) return null;
      const { points, window } = curvePoints(xt, yt, spec.a ?? 0, spec.b ?? 2 * Math.PI);
      return points.length >= 2 ? { kind: 'parametric', points, window } : null;
    }
  }
}

/* ------------------------------------------------------------------------------------------------
 * Pixel space: the video draws each scene at its real size, so lines stay one pixel thin.
 * ---------------------------------------------------------------------------------------------- */

/** A plot area in pixels and the window of the plane it shows. */
export interface Plot {
  w: number;
  h: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  win: Window;
  px: (x: number) => number;
  py: (y: number) => number;
  /** The x of the plane under a pixel column. */
  ix: (p: number) => number;
}

export function makePlot(w: number, h: number, win: Window, pad = { l: 30, r: 24, t: 18, b: 34 }): Plot {
  const left = pad.l;
  const right = Math.max(left + 10, w - pad.r);
  const top = pad.t;
  const bottom = Math.max(top + 10, h - pad.b);
  const px = (x: number) => left + ((x - win.x0) / (win.x1 - win.x0)) * (right - left);
  const py = (y: number) => bottom - ((y - win.y0) / (win.y1 - win.y0)) * (bottom - top);
  const ix = (p: number) => win.x0 + ((p - left) / (right - left)) * (win.x1 - win.x0);
  return { w, h, left, right, top, bottom, win, px, py, ix };
}

/** The same window widened so one unit has the same length across and up, for circles and curves. */
export function equalScale(win: Window, w: number, h: number): Window {
  const cx = (win.x0 + win.x1) / 2;
  const cy = (win.y0 + win.y1) / 2;
  const unit = Math.max((win.x1 - win.x0) / Math.max(1, w), (win.y1 - win.y0) / Math.max(1, h));
  return { x0: cx - (unit * w) / 2, x1: cx + (unit * w) / 2, y0: cy - (unit * h) / 2, y1: cy + (unit * h) / 2 };
}

/** y = fn(x) as an SVG path in the plot's pixels. The pen lifts at gaps and at asymptotes. */
export function plotPath(fn: Fn, plot: Plot, from = plot.win.x0, to = plot.win.x1, samples = 320): string {
  const span = plot.win.y1 - plot.win.y0;
  let d = '';
  let pen = false;
  let prev: number | null = null;
  for (let k = 0; k <= samples; k += 1) {
    const x = from + ((to - from) * k) / samples;
    const y = fn(x);
    if (!Number.isFinite(y)) {
      pen = false;
      prev = null;
      continue;
    }
    if (prev !== null && Math.abs(y - prev) > span * 1.5) pen = false;
    const cy = Math.max(-plot.h, Math.min(2 * plot.h, plot.py(y)));
    d += `${pen ? 'L' : 'M'}${plot.px(x).toFixed(1)} ${cy.toFixed(1)}`;
    pen = true;
    prev = y;
  }
  return d;
}

/** The last point of the curve, from the right, that is inside the plot: where its label goes. */
export function curveEnd(fn: Fn, plot: Plot): { x: number; y: number; px: number; py: number } | null {
  for (let k = 0; k <= 200; k += 1) {
    const x = plot.win.x1 - ((plot.win.x1 - plot.win.x0) * k) / 200;
    const y = fn(x);
    if (!Number.isFinite(y)) continue;
    const py = plot.py(y);
    if (py >= plot.top + 2 && py <= plot.bottom - 2) return { x, y, px: plot.px(x), py };
  }
  return null;
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

/**
 * A number as TeX, exact when it is a simple fraction or a simple root (8/3, √2/2, −3) and rounded
 * otherwise; `exact` says which, so a label can write "≈".
 */
export function exactTex(value: number, decimalComma = false): { tex: string; exact: boolean } {
  if (!Number.isFinite(value)) return { tex: '', exact: false };
  const sign = value < -1e-12 ? '-' : '';
  const a = Math.abs(value);
  if (near(a, Math.round(a))) return { tex: `${Math.round(a) === 0 ? '' : sign}${Math.round(a)}`, exact: true };
  for (let q = 2; q <= 12; q += 1) {
    const p = Math.round(a * q);
    if (p > 0 && gcd(p, q) === 1 && near(a, p / q)) return { tex: `${sign}\\frac{${p}}{${q}}`, exact: true };
  }
  const roots: [number, string][] = [
    [Math.SQRT2, '\\sqrt{2}'],
    [Math.sqrt(3), '\\sqrt{3}'],
  ];
  for (const [root, tex] of roots) {
    for (let q = 1; q <= 6; q += 1) {
      const p = Math.round((a * q) / root);
      if (p > 0 && gcd(p, q) === 1 && near(a, (p * root) / q)) {
        const top = p === 1 ? tex : `${p}${tex}`;
        return { tex: q === 1 ? `${sign}${top}` : `${sign}\\frac{${top}}{${q}}`, exact: true };
      }
    }
  }
  const text = String(Math.round(a * 1000) / 1000);
  return { tex: `${sign}${decimalComma ? text.replace('.', '{,}') : text}`, exact: false };
}

/** An angle as TeX: "\frac{\pi}{6}" for π/6, "\pi" for π, otherwise in radians. */
export function angleTex(angle: number, decimalComma = false): string {
  const k = angle / Math.PI;
  for (let q = 1; q <= 12; q += 1) {
    const p = Math.round(k * q);
    if (p !== 0 && gcd(Math.abs(p), q) === 1 && near(k, p / q)) {
      const sign = p < 0 ? '-' : '';
      const top = Math.abs(p) === 1 ? '\\pi' : `${Math.abs(p)}\\pi`;
      return q === 1 ? `${sign}${top}` : `${sign}\\frac{${top}}{${q}}`;
    }
  }
  return exactTex(angle, decimalComma).tex;
}

/** The solver's plain notation as TeX for a label: "x^2+2x-3" is set as x^{2}+2x-3, "sqrt(x)" as √x. */
export function plainToTex(plain: string): string {
  let s = plain.replace(/\s+/g, '').replace(/\*\*/g, '^');
  for (let pass = 0; pass < 6; pass += 1) {
    const next = s
      .replace(/sqrt\(([^()]*)\)/g, '\\sqrt{$1}')
      .replace(/abs\(([^()]*)\)/g, '\\left|$1\\right|')
      .replace(/\^\(([^()]*)\)/g, '^{$1}');
    if (next === s) break;
    s = next;
  }
  return s
    .replace(/\^(\d{2,}|[a-z]\w+)/g, '^{$1}')
    .replace(/(?<![a-z\\])(arcsin|arccos|arctan|sin|cos|tan|cot|sec|csc|ln|log|exp)(?![a-z])/g, '\\$1 ')
    .replace(/(?<![a-z\\])sen(?![a-z])/g, '\\operatorname{sen} ')
    .replace(/(?<![a-z\\])tg(?![a-z])/g, '\\operatorname{tg} ')
    .replace(/(?<![a-z\\])pi(?![a-z])/g, '\\pi ')
    .replace(/\*/g, '\\cdot ');
}

/** Round tick values for an axis: steps of 1, 2 or 5 times a power of ten, about `count` of them. */
export function niceTicks(min: number, max: number, count = 6): number[] {
  const span = max - min;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  const raw = span / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

const SUPERSCRIPTS: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };
const SUBSCRIPTS: Record<string, string> = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', '-': '₋' };

/** "x^2+2x-3" reads as "x² + 2x − 3": the plain notation the solver writes, set for a caption. */
export function prettyFormula(plain: string): string {
  return plain
    .replace(/\s+/g, '')
    .replace(/\^(\d)/g, (_, d: string) => SUPERSCRIPTS[d])
    .replace(/\*\*/g, '^')
    .replace(/\*/g, '·')
    .replace(/sqrt/g, '√')
    .replace(/pi/g, 'π')
    .replace(/([^eE(^])([+-])/g, '$1 $2 ')
    .replace(/-/g, '−');
}

/** A bound written under or over an integral sign: ₀ for 0, otherwise the plain number. */
export function subscriptNumber(value: number): string {
  const text = String(Math.round(value * 1000) / 1000);
  return /^-?\d+$/.test(text) ? [...text].map((c) => SUBSCRIPTS[c] ?? c).join('') : text;
}

/** A bound written over an integral sign: ² for 2. */
export function superscriptNumber(value: number): string {
  const text = String(Math.round(value * 1000) / 1000);
  return /^-?\d+$/.test(text) ? [...text].map((c) => (c === '-' ? '⁻' : SUPERSCRIPTS[c] ?? c)).join('') : text;
}
