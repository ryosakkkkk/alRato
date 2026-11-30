import { memo, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { VisualKind, VisualSpec } from '../core/types';
import { explicitAnswers } from '../core/verifier';
import {
  angleTex,
  derivativeStatement,
  equalScale,
  exactTex,
  integrate,
  makePlot,
  niceTicks,
  plainToTex,
  plotTrace,
  slope,
  traceAt,
  traceOf,
  tracePolylines,
  visualModel,
  type Plot,
  type Trace,
  type VisualModel,
} from '../core/visual';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { collectGlyphs, GlyphWriter, katexHtml, type Glyph } from './Board';
import './solution-video.css';
import { answerTime, buildTimeline, progress, timeGroup, VideoClock, WRITE, type Span, type Timeline, type VideoHandle } from './videoClock';

/*
 * The pictures of a solution video, made the way Manim draws: arrow axes grow first, the curve is
 * traced by a glowing point, secondary objects come in while the middle steps are written, and the
 * answers appear on the picture at the moment they are written in the text, in the same amber. Each
 * scene is drawn at its real size in pixels (so lines stay one or two pixels thin) and every moving
 * part is set from the video's clock through refs: React renders a scene only when its size changes.
 * The solver only names the picture and its formulas; every coordinate is computed on the device,
 * lengths included, so drawing a frame never asks the browser for layout.
 */

const CYAN = '#22d3ee';
const AMBER = '#fbbf24';
const VIOLET = '#a78bfa';
const ROSE = '#fb7185';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** Manim's "smooth": slow in, slow out. */
const smooth = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const easeOut = (k: number) => 1 - (1 - k) ** 3;
const part = ([a, b]: Span, from: number, to: number): Span => [a + (b - a) * from, a + (b - a) * to];
const span = (tl: Timeline, name: string): Span => tl.phases[name] ?? [0, 1];
const num = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : '0');

/** Writes an attribute, a style or a text only when it changes, so a still frame costs nothing. */
class Painter {
  private readonly memo = new WeakMap<Element, Map<string, string>>();

  private changed(el: Element, key: string, value: string): boolean {
    let seen = this.memo.get(el);
    if (!seen) {
      seen = new Map();
      this.memo.set(el, seen);
    }
    if (seen.get(key) === value) return false;
    seen.set(key, value);
    return true;
  }

  attr(el: Element | null | undefined, name: string, value: number | string): void {
    if (!el) return;
    const v = typeof value === 'number' ? num(value) : value;
    if (this.changed(el, name, v)) el.setAttribute(name, v);
  }

  css(el: Element | null | undefined, prop: string, value: string): void {
    if (!el) return;
    if (this.changed(el, `css:${prop}`, value)) (el as HTMLElement).style.setProperty(prop, value);
  }

  text(el: Element | null | undefined, value: string): void {
    if (!el) return;
    if (this.changed(el, 'text', value)) el.textContent = value;
  }

  /** A line or path drawn from its start up to `k` of its length. */
  draw(el: Element | null | undefined, length: number, k: number): void {
    if (!el) return;
    this.attr(el, 'stroke-dasharray', `${num(length)} ${num(length + 2)}`);
    this.attr(el, 'stroke-dashoffset', length * (1 - k));
    this.attr(el, 'opacity', k > 0.001 ? 1 : 0);
  }

  /** A line grown by moving its end, so its own dash pattern stays. */
  grow(el: Element | null | undefined, x1: number, y1: number, x2: number, y2: number, k: number): void {
    if (!el) return;
    this.attr(el, 'x1', x1);
    this.attr(el, 'y1', y1);
    this.attr(el, 'x2', x1 + (x2 - x1) * k);
    this.attr(el, 'y2', y1 + (y2 - y1) * k);
    this.attr(el, 'opacity', k > 0.001 ? 1 : 0);
  }
}

type Refs = Record<string, Element | null>;
type Bind = (name: string) => (el: Element | null) => void;

/** Named refs with stable callbacks, so React does not detach and attach them on every render. */
function useRefs(): [Refs, Bind] {
  const store = useRef<Refs>({});
  const bind = useMemo(() => {
    const cache = new Map<string, (el: Element | null) => void>();
    return (name: string) => {
      let fn = cache.get(name);
      if (!fn) {
        fn = (el: Element | null) => {
          store.current[name] = el;
        };
        cache.set(name, fn);
      }
      return fn;
    };
  }, []);
  return [store.current, bind];
}

/** Subscribes a scene to its video's clock. It draws only once the video's script exists. */
function useFrame(video: VideoHandle, draw: (time: number, tl: Timeline) => void, deps: unknown[]): void {
  useLayoutEffect(
    () =>
      video.clock.onFrame((time) => {
        if (video.timeline) draw(time, video.timeline);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [video, ...deps],
  );
}

/** Live numbers for the HUD, in the reader's language; a pair is "(1,00; 2,00)" where the comma is the decimal mark. */
function useReadout() {
  const { lang } = useI18n();
  return useMemo(() => {
    const format = new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const read = (v: number) => (Number.isFinite(v) ? format.format(Math.abs(v) < 0.005 ? 0 : v).replace('-', '−') : '—');
    const comma = format.format(1.5).includes(',');
    const pair = (a: number, b: number) => `(${read(a)}${comma ? '; ' : ', '}${read(b)})`;
    return { read, pair };
  }, [lang]);
}

/** Tick numbers in the reader's language: 0,5 in Spanish, 0.5 in English. */
function useTickFormat() {
  const { lang } = useI18n();
  return useMemo(() => {
    const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 3 });
    return (v: number) => format.format(v).replace('-', '−');
  }, [lang]);
}

/* ------------------------------------------------------------------------------------------------
 * Where labels go: real sizes, measured once KaTeX has set them, kept clear of curves, lines, axes
 * and each other. An answer on the axis comes first and the tick numbers under it step aside.
 * ---------------------------------------------------------------------------------------------- */

type Anchor = 'c' | 'l' | 'r' | 't' | 'b' | 'tl' | 'tr' | 'bl' | 'br';

const ANCHORS: Record<Anchor, string> = {
  c: 'translate(-50%, -50%)',
  l: 'translate(0, -50%)',
  r: 'translate(-100%, -50%)',
  t: 'translate(-50%, 0)',
  b: 'translate(-50%, -100%)',
  tl: 'none',
  tr: 'translate(-100%, 0)',
  bl: 'translate(0, -100%)',
  br: 'translate(-100%, -100%)',
};

/** Which way a label's box lies from its spot, to push it further out when the spot is taken. */
const AWAY: Record<Anchor, [number, number]> = {
  c: [0, 0],
  l: [1, 0],
  r: [-1, 0],
  t: [0, 1],
  b: [0, -1],
  tl: [0.71, 0.71],
  tr: [-0.71, 0.71],
  bl: [0.71, -0.71],
  br: [-0.71, -0.71],
};

interface Spot {
  x: number;
  y: number;
  anchor: Anchor;
  /** A label far from its point gets a thin line back to it. */
  leader?: { x: number; y: number };
}

export interface Box {
  left: number;
  top: number;
  w: number;
  h: number;
}

interface Label {
  key: string;
  tex: string;
  color: string;
  /** Places to try, best first. */
  spots: Spot[];
  /** When the label starts to be written. */
  at: (tl: Timeline) => number;
  size?: 'sm' | 'md';
  /** Left out when every place is taken, rather than written over something. */
  optional?: boolean;
  /** Placed before the tick numbers, which step aside for it: an answer on the axis. */
  priority?: boolean;
  /** Moved by the scene on every frame (h and Δy): the layout leaves it alone. */
  free?: boolean;
  /** The x of the point an answer names on the axis, where the tick number gives way. */
  near?: number;
}

/** What labels keep clear of, in the scene's pixels. */
export interface Obstacles {
  /** Curves and lines, as flat polylines [x0, y0, x1, y1, ...]. */
  lines: ArrayLike<number>[];
  /** Dots, arrow tips and other small things. */
  boxes: Box[];
}

export function boxOf(spot: Spot, w: number, h: number): Box {
  const dx = spot.anchor.includes('l') ? 0 : spot.anchor.includes('r') ? -w : -w / 2;
  const dy = spot.anchor.startsWith('t') ? 0 : spot.anchor.startsWith('b') ? -h : -h / 2;
  return { left: spot.x + dx, top: spot.y + dy, w, h };
}

/** Whether two boxes come closer than `gap` pixels. */
const overlaps = (a: Box, b: Box, gap = 4) => a.left < b.left + b.w + gap && b.left < a.left + a.w + gap && a.top < b.top + b.h + gap && b.top < a.top + a.h + gap;

/** Whether the segment from (x0, y0) to (x1, y1) passes through the box (Liang–Barsky). */
export function segmentHits(x0: number, y0: number, x1: number, y1: number, box: Box): boolean {
  const right = box.left + box.w;
  const bottom = box.top + box.h;
  if (Math.max(x0, x1) < box.left || Math.min(x0, x1) > right || Math.max(y0, y1) < box.top || Math.min(y0, y1) > bottom) return false;
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const edges: [number, number][] = [
    [-dx, x0 - box.left],
    [dx, right - x0],
    [-dy, y0 - box.top],
    [dy, bottom - y0],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t0 <= t1;
}

/** Whether two segments cross. */
function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** How many segments of the polylines pass through the box. */
function hits(lines: ArrayLike<number>[], box: Box, stopAt = Infinity): number {
  let count = 0;
  for (const line of lines) {
    for (let k = 2; k + 1 < line.length; k += 2) {
      if (segmentHits(line[k - 2], line[k - 1], line[k], line[k + 1], box)) {
        count += 1;
        if (count >= stopAt) return count;
      }
    }
  }
  return count;
}

const inflate = (box: Box, by: number): Box => ({ left: box.left - by, top: box.top - by, w: box.w + 2 * by, h: box.h + 2 * by });

interface Placed {
  box: Box;
  spot: Spot;
  /** Nothing crosses it. When false, the label gets a solid backing so no line runs through its letters. */
  clear: boolean;
}

interface PlaceInput {
  key: string;
  spots: Spot[];
  w: number;
  h: number;
  optional?: boolean;
  priority?: boolean;
  /** The x of the point an answer names on the axis: a tick number right there gives way to it. */
  near?: number;
}

/** The part of a leader line that matters: from a little off its point to the label's nearest side. */
function leaderSegment(spot: Spot, box: Box): [number, number, number, number] | null {
  if (!spot.leader) return null;
  const { x, y } = spot.leader;
  const tx = Math.max(box.left, Math.min(box.left + box.w, x));
  const ty = Math.max(box.top, Math.min(box.top + box.h, y));
  const length = Math.hypot(tx - x, ty - y);
  if (length < 12) return null;
  const k = 9 / length;
  return [x + (tx - x) * k, y + (ty - y) * k, tx, ty];
}

/**
 * Where each label goes, from its real size. Answers (priority) are placed first and only keep
 * clear of the picture; then tick numbers that would sit under a label, or that a curve crosses,
 * are hidden; then the other labels are placed clear of everything left. When none of a label's
 * spots is free, it is pushed further out from them step by step; an optional label that still
 * finds no room is left out, any other takes the place with the fewest collisions.
 */
export function placeLabels(
  items: PlaceInput[],
  obstacles: Obstacles,
  bounds: { w: number; h: number; bottom: number },
  ticks: (Box & { xAxis?: boolean })[],
): { placed: Map<string, Placed | null>; hiddenTicks: Set<number> } {
  const placed = new Map<string, Placed | null>();
  const taken: Box[] = [];
  const hiddenTicks = new Set<number>();
  const outside = (box: Box) => box.left < 3 || box.top < 2 || box.left + box.w > bounds.w - 3 || box.top + box.h > bounds.bottom;
  const score = (box: Box, avoidTicks: boolean, stopAt = Infinity): number => {
    let s = outside(box) ? 100 : 0;
    for (const other of taken) if (overlaps(box, other, 5)) s += 8;
    for (const other of obstacles.boxes) if (overlaps(box, other, 2)) s += 4;
    if (avoidTicks) ticks.forEach((tick, i) => {
      if (!hiddenTicks.has(i) && overlaps(box, tick, 3)) s += 3;
    });
    if (s >= stopAt) return s;
    return s + hits(obstacles.lines, inflate(box, 3), stopAt - s);
  };
  const place = (item: PlaceInput, avoidTicks: boolean) => {
    let best: Placed | null = null;
    let bestScore = Infinity;
    for (let step = 0; step <= 6 && bestScore > 0; step += 1) {
      for (const spot of item.spots) {
        const [ax, ay] = AWAY[spot.anchor];
        if (step > 0 && ax === 0 && ay === 0) continue;
        const moved = step === 0 ? spot : { ...spot, x: spot.x + ax * 8 * step, y: spot.y + ay * 8 * step };
        const box = boxOf(moved, item.w, item.h);
        const own = score(box, avoidTicks, bestScore);
        let s = own;
        // A leader line that crosses the picture is a collision too, and a long one is worse.
        const leader = leaderSegment(moved, box);
        if (leader && s < bestScore) {
          const [x0, y0, x1, y1] = leader;
          s += 1 + Math.hypot(x1 - x0, y1 - y0) / 400;
          for (const line of obstacles.lines) {
            for (let k = 2; k + 1 < line.length; k += 2) if (segmentsCross(x0, y0, x1, y1, line[k - 2], line[k - 1], line[k], line[k + 1])) s += 3;
          }
        }
        if (s < bestScore) {
          bestScore = s;
          best = { box, spot: moved, clear: own === 0 };
          if (s === 0) break;
        }
      }
    }
    if (!best || (bestScore > 0 && item.optional)) {
      placed.set(item.key, null);
      return;
    }
    placed.set(item.key, best);
    taken.push(best.box);
  };
  for (const item of items) if (item.priority) place(item, false);
  // Tick numbers give way to the answers (and to the point an answer names), and to any curve or line that crosses them.
  const nears = items.filter((item) => item.priority && item.near !== undefined && placed.get(item.key)).map((item) => item.near as number);
  ticks.forEach((tick, i) => {
    const centre = tick.left + tick.w / 2;
    const named = tick.xAxis === true && nears.some((x) => Math.abs(x - centre) < 14);
    if (named || taken.some((box) => overlaps(box, tick, 3)) || hits(obstacles.lines, inflate(tick, 1), 1) > 0) hiddenTicks.add(i);
  });
  for (const item of items) if (!item.priority) place(item, true);
  ticks.forEach((tick, i) => {
    if (taken.some((box) => overlaps(box, tick, 2))) hiddenTicks.add(i);
  });
  return { placed, hiddenTicks };
}

const NO_OBSTACLES: Obstacles = { lines: [], boxes: [] };

/** The labels of a scene: KaTeX, written glyph by glyph like the text, in the colour of their object. */
function SceneLabels({
  labels,
  video,
  size,
  obstacles = NO_OBSTACLES,
  registry,
}: {
  labels: Label[];
  video: VideoHandle;
  size: { w: number; h: number };
  obstacles?: Obstacles;
  registry?: Record<string, HTMLElement>;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = host.current;
    if (!root) return;
    const elements = new Map<string, HTMLElement>();
    const glyphs = new Map<string, Glyph[]>();
    root.querySelectorAll<HTMLElement>('[data-label]').forEach((el) => {
      const key = el.dataset.label ?? '';
      elements.set(key, el);
      if (registry) registry[key] = el;
      glyphs.set(key, collectGlyphs(el));
    });
    const leaders = new Map<string, HTMLElement>();
    root.querySelectorAll<HTMLElement>('[data-leader]').forEach((el) => leaders.set(el.dataset.leader ?? '', el));
    const ticks = [...(root.parentElement?.querySelectorAll<SVGGraphicsElement>('[data-tick]') ?? [])];
    const solid = new Set<string>();

    const layout = () => {
      const items: PlaceInput[] = [];
      for (const label of labels) {
        const el = elements.get(label.key);
        if (!el || label.free) continue;
        items.push({ key: label.key, spots: label.spots, w: el.offsetWidth + 2, h: el.offsetHeight + 2, optional: label.optional, priority: label.priority, near: label.near });
      }
      const tickBoxes = ticks.map((tick) => {
        const xAxis = !tick.classList.contains('sv-tick-y');
        try {
          const b = tick.getBBox();
          return { left: b.x, top: b.y, w: b.width, h: b.height, xAxis };
        } catch {
          return { left: -99, top: -99, w: 0, h: 0, xAxis };
        }
      });
      const { placed, hiddenTicks } = placeLabels(items, obstacles, { w: size.w, h: size.h, bottom: size.h - 15 }, tickBoxes);
      ticks.forEach((tick, i) => tick.style.setProperty('visibility', hiddenTicks.has(i) ? 'hidden' : ''));
      for (const item of items) {
        const el = elements.get(item.key);
        const spot = placed.get(item.key);
        if (!el) continue;
        el.style.display = spot ? '' : 'none';
        const line = leaders.get(item.key);
        if (line) line.style.display = 'none';
        if (!spot) continue;
        // No free place on a small picture: a solid patch of the board under the letters keeps them readable.
        el.classList.toggle('sv-label-solid', !spot.clear);
        if (spot.clear) solid.delete(item.key);
        else solid.add(item.key);
        el.style.left = `${num(spot.box.left + 1)}px`;
        el.style.top = `${num(spot.box.top + 1)}px`;
        el.style.transform = 'none';
        if (line && spot.spot.leader) {
          // From the point to the nearest side of the label.
          const { x, y } = spot.spot.leader;
          const tx = Math.max(spot.box.left, Math.min(spot.box.left + spot.box.w, x));
          const ty = Math.max(spot.box.top, Math.min(spot.box.top + spot.box.h, y));
          const length = Math.hypot(tx - x, ty - y);
          line.style.display = length > 6 ? '' : 'none';
          line.style.left = `${num(x)}px`;
          line.style.top = `${num(y)}px`;
          line.style.width = `${num(Math.max(0, length - 3))}px`;
          line.style.transform = `rotate(${num((Math.atan2(ty - y, tx - x) * 180) / Math.PI)}deg)`;
        }
      }
    };
    layout();
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) layout();
    });

    let writer: GlyphWriter | null = null;
    let builtFor: Timeline | null = null;
    const off = video.clock.onFrame((time) => {
      const tl = video.timeline;
      if (!tl) return;
      if (tl !== builtFor) {
        writer = new GlyphWriter();
        for (const label of labels) {
          const list = glyphs.get(label.key);
          if (!list || list.length === 0) continue;
          const timing = timeGroup([{ count: list.length, math: true }], label.at(tl), WRITE.label);
          writer.add(list, timing.times, timing.dur);
        }
        builtFor = tl;
      }
      writer?.render(time);
      for (const label of labels) {
        const line = leaders.get(label.key);
        const k = smooth(progress(time, [label.at(tl), label.at(tl) + 320]));
        if (line) line.style.opacity = (0.7 * k).toFixed(3);
        // The backing comes with the label, so the line under it is whole until the label is written.
        if (solid.has(label.key)) elements.get(label.key)?.style.setProperty('--sv-solid', k.toFixed(3));
      }
    });
    return () => {
      alive = false;
      off();
    };
  }, [labels, video, registry, obstacles, size.w, size.h]);
  return (
    <div ref={host} className="sv-labels" aria-hidden="true">
      {labels.map((label) => (
        <div key={label.key}>
          {label.spots.some((spot) => spot.leader) && <i className="sv-leader" data-leader={label.key} style={{ background: label.color, display: 'none' }} />}
          <div
            data-label={label.key}
            className={label.size === 'sm' ? 'sv-label sv-label-sm' : 'sv-label'}
            style={{ left: label.spots[0]?.x ?? 0, top: label.spots[0]?.y ?? 0, transform: ANCHORS[label.spots[0]?.anchor ?? 'c'], color: label.color }}
            // An answer's fraction is set full size, as in the text: small digits are unreadable at this size.
            dangerouslySetInnerHTML={{ __html: katexHtml(label.tex, label.size !== 'sm' && label.tex.includes('\\frac')) }}
          />
        </div>
      ))}
    </div>
  );
}

/** The small instrument line under a scene: its name on the left, live numbers on the right. */
function Hud({ kind, color, bind }: { kind: VisualKind; color: string; bind: Bind }) {
  const { t } = useI18n();
  return (
    <div className="sv-hud" aria-hidden="true">
      <span className="sv-hud-kind">
        <i style={{ background: color }} />
        {t(`scene.${kind}` as MessageKey)}
      </span>
      <span className="sv-hud-read" ref={bind('read')} />
    </div>
  );
}

/**
 * The soft light of the strokes: a blur of the same solid colour under each one, subtle on every
 * curve and line, stronger on the pen's tip. Plus the clip that keeps curves inside the picture.
 */
function Defs({ id, plot }: { id: string; plot: Plot }) {
  return (
    <defs>
      <filter id={`${id}-glow`} filterUnits="userSpaceOnUse" x={0} y={0} width={plot.w} height={plot.h}>
        <feGaussianBlur in="SourceGraphic" stdDeviation="1.3" result="blur" />
        <feComponentTransfer in="blur" result="soft">
          <feFuncA type="linear" slope="0.55" />
        </feComponentTransfer>
        <feMerge>
          <feMergeNode in="soft" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id={`${id}-tip`} x="-200%" y="-200%" width="500%" height="500%">
        <feGaussianBlur in="SourceGraphic" stdDeviation="2.2" result="blur" />
        <feComponentTransfer in="blur" result="soft">
          <feFuncA type="linear" slope="0.85" />
        </feComponentTransfer>
        <feMerge>
          <feMergeNode in="soft" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <clipPath id={`${id}-clip`}>
        <rect x={plot.left - 10} y={plot.top - 8} width={plot.right - plot.left + 18} height={plot.bottom - plot.top + 16} />
      </clipPath>
    </defs>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Axes with solid arrow tips, ticks and quiet numbers, grown like Manim's Create.
 * ---------------------------------------------------------------------------------------------- */

interface Tick {
  v: number;
  at: number;
  label: string;
}

interface AxesGeo {
  plot: Plot;
  /** Pixel row of the x axis and pixel column of the y axis. */
  ax: number;
  ay: number;
  xFrom: number;
  xTo: number;
  yFrom: number;
  yTo: number;
  xticks: Tick[];
  yticks: Tick[];
  /** The axes as lines, and the arrow tips with their letters as boxes, for labels to keep clear of. */
  lines: number[][];
  marks: Box[];
}

function axesGeo(plot: Plot, format: (v: number) => string): AxesGeo {
  const { win } = plot;
  const ax = Math.round(win.y0 <= 0 && win.y1 >= 0 ? plot.py(0) : plot.bottom) + 0.5;
  const ay = Math.round(win.x0 <= 0 && win.x1 >= 0 ? plot.px(0) : plot.left) + 0.5;
  const xs = niceTicks(win.x0, win.x1, Math.max(3, Math.min(9, Math.round((plot.right - plot.left) / 62))));
  const ys = niceTicks(win.y0, win.y1, Math.max(3, Math.min(7, Math.round((plot.bottom - plot.top) / 54))));
  const xticks = xs
    .filter((v) => Math.abs(v) > 1e-9)
    .map((v) => ({ v, at: Math.round(plot.px(v)) + 0.5, label: format(v) }))
    .filter((tick) => tick.at > plot.left + 6 && tick.at < plot.right - 10 && Math.abs(tick.at - ay) > 8);
  const yticks = ys
    .filter((v) => Math.abs(v) > 1e-9)
    .map((v) => ({ v, at: Math.round(plot.py(v)) + 0.5, label: format(v) }))
    .filter((tick) => tick.at > plot.top + 10 && tick.at < plot.bottom - 6 && Math.abs(tick.at - ax) > 8);
  const xFrom = plot.left - 6;
  const xTo = plot.right + 6;
  const yFrom = plot.bottom + 6;
  const yTo = plot.top - 4;
  return {
    plot,
    ax,
    ay,
    xFrom,
    xTo,
    yFrom,
    yTo,
    xticks,
    yticks,
    lines: [
      [xFrom, ax, xTo + 10, ax],
      [ay, yFrom, ay, yTo - 10],
    ],
    marks: [
      { left: ay - 7, top: yTo - 12, w: 30, h: 22 },
      { left: xTo - 4, top: ax - 24, w: 24, h: 30 },
    ],
  };
}

function AxesView({ geo, bind }: { geo: AxesGeo; bind: Bind }) {
  const { plot, ax, ay, xFrom, xTo, yFrom, yTo } = geo;
  const below = ax + 16 < plot.h - 18;
  return (
    <g className="sv-axes">
      <line ref={bind('xaxis')} className="sv-axis" x1={xFrom} y1={ax} x2={xTo} y2={ax} opacity={0} />
      <path ref={bind('xarrow')} className="sv-arrow" d={`M${xTo + 11} ${ax}L${xTo - 1} ${ax - 4.6}L${xTo - 1} ${ax + 4.6}Z`} opacity={0} />
      <line ref={bind('yaxis')} className="sv-axis" x1={ay} y1={yFrom} x2={ay} y2={yTo} opacity={0} />
      <path ref={bind('yarrow')} className="sv-arrow" d={`M${ay} ${yTo - 11}L${ay - 4.6} ${yTo + 1}L${ay + 4.6} ${yTo + 1}Z`} opacity={0} />
      {geo.xticks.map((tick, i) => (
        <g key={`xt${tick.v}`} ref={bind(`xt${i}`)} opacity={0}>
          <line className="sv-tick" x1={tick.at} y1={ax - 4} x2={tick.at} y2={ax + 4} />
          <text className="sv-tick-label" data-tick="" x={tick.at} y={below ? ax + 17 : ax - 9}>
            {tick.label}
          </text>
        </g>
      ))}
      {geo.yticks.map((tick, i) => (
        <g key={`yt${tick.v}`} ref={bind(`yt${i}`)} opacity={0}>
          <line className="sv-tick" x1={ay - 4} y1={tick.at} x2={ay + 4} y2={tick.at} />
          <text className="sv-tick-label sv-tick-y" data-tick="" x={ay - 8} y={tick.at + 3.5}>
            {tick.label}
          </text>
        </g>
      ))}
      <text ref={bind('xlab')} className="sv-axis-label" x={xTo + 5} y={ax - 10} opacity={0}>
        x
      </text>
      <text ref={bind('ylab')} className="sv-axis-label" x={ay + 10} y={yTo + 2} opacity={0}>
        y
      </text>
    </g>
  );
}

function drawAxes(paint: Painter, refs: Refs, geo: AxesGeo, time: number, window: Span): void {
  const k = progress(time, window);
  const kx = smooth(clamp01(k / 0.62));
  const ky = smooth(clamp01((k - 0.22) / 0.62));
  const lx = geo.xTo - geo.xFrom;
  const ly = geo.yFrom - geo.yTo;
  paint.draw(refs.xaxis, lx, kx);
  paint.draw(refs.yaxis, ly, ky);
  paint.attr(refs.xarrow, 'transform', `translate(${num(-(1 - kx) * lx)} 0)`);
  paint.attr(refs.xarrow, 'opacity', kx > 0.02 ? 1 : 0);
  paint.attr(refs.yarrow, 'transform', `translate(0 ${num((1 - ky) * ly)})`);
  paint.attr(refs.yarrow, 'opacity', ky > 0.02 ? 1 : 0);
  geo.xticks.forEach((tick, i) => paint.attr(refs[`xt${i}`], 'opacity', clamp01((kx - (tick.at - geo.xFrom) / lx) / 0.12)));
  geo.yticks.forEach((tick, i) => paint.attr(refs[`yt${i}`], 'opacity', clamp01((ky - (geo.yFrom - tick.at) / ly) / 0.12)));
  paint.attr(refs.xlab, 'opacity', clamp01((kx - 0.82) / 0.18));
  paint.attr(refs.ylab, 'opacity', clamp01((ky - 0.82) / 0.18));
}

/* ------------------------------------------------------------------------------------------------
 * Curves drawn by a pen, dots and flashes.
 * ---------------------------------------------------------------------------------------------- */

/** A trace as paths, one per stretch inside the picture, each drawn by its own dash. */
function TracePaths({ trace, name, bind, stroke, className = 'sv-curve' }: { trace: Trace; name: string; bind: Bind; stroke: string; className?: string }) {
  return (
    <>
      {trace.runs.map((run, i) => (
        <path key={i} ref={bind(`${name}${i}`)} className={className} d={run.d} stroke={stroke} opacity={0} />
      ))}
    </>
  );
}

/** A trace drawn up to `k` of its length. Returns the pen's head while it moves. */
function drawTrace(paint: Painter, refs: Refs, name: string, trace: Trace, k: number): { x: number; y: number } | null {
  const s = trace.total * k;
  let before = 0;
  trace.runs.forEach((run, i) => {
    const drawn = Math.max(0, Math.min(run.length, s - before));
    paint.draw(refs[`${name}${i}`], run.length, run.length > 0 ? drawn / run.length : 0);
    before += run.length;
  });
  return k > 0.001 && k < 0.999 ? traceAt(trace, s) : null;
}

/** The glowing point at the pen's head, hidden when the pen is not moving. */
function moveTracer(paint: Painter, tracer: Element | null, head: { x: number; y: number } | null): void {
  paint.attr(tracer, 'opacity', head ? 1 : 0);
  if (head) paint.attr(tracer, 'transform', `translate(${num(head.x)} ${num(head.y)})`);
}

function Tracer({ id, bind, name = 'tracer', color = CYAN }: { id: string; bind: Bind; name?: string; color?: string }) {
  return (
    <g ref={bind(name)} className="sv-tracer" opacity={0}>
      <circle r={7} fill="none" stroke={color} strokeOpacity={0.35} strokeWidth={1} />
      <circle r={3.2} fill={color} filter={`url(#${id}-tip)`} />
      <circle r={1.3} fill="#ffffff" />
    </g>
  );
}

const RAYS = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)]);

/** Manim's Flash: short strokes that leave a point once, when an answer lands on it. */
function Flash({ bind, name, x, y, color }: { bind: Bind; name: string; x: number; y: number; color: string }) {
  return (
    <g transform={`translate(${num(x)} ${num(y)})`}>
      <g ref={bind(name)} className="sv-flash" stroke={color} opacity={0}>
        {RAYS.map(([c, s], i) => (
          <line key={i} x1={num(c * 7)} y1={num(s * 7)} x2={num(c * 11)} y2={num(s * 11)} />
        ))}
      </g>
    </g>
  );
}

/** A point that grows from its centre, smoothly, with a flash: radius and flash from the clock. */
function drawPop(paint: Painter, dot: Element | null | undefined, flash: Element | null | undefined, time: number, at: number, radius = 4.4): void {
  const k = smooth(progress(time, [at, at + 360]));
  paint.attr(dot, 'r', radius * k);
  const kf = progress(time, [at + 90, at + 430]);
  const on = kf > 0 && kf < 1;
  paint.attr(flash, 'opacity', on ? 1 - kf : 0);
  if (on) paint.attr(flash, 'transform', `scale(${num(1 + 0.9 * easeOut(kf))})`);
}

/* ------------------------------------------------------------------------------------------------
 * Label spots.
 * ---------------------------------------------------------------------------------------------- */

type Fn = (x: number) => number;

/** About how wide a label is, from its TeX, to space the places tried along a curve. */
function texWidth(tex: string): number {
  const visible = tex
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, (_, a: string, b: string) => (a.length > b.length ? a : b))
    .replace(/\\(?:left|right|,|;|!)/g, '')
    .replace(/\\[a-zA-Z]+/g, 'x')
    .replace(/[{}^_\s]/g, '');
  return visible.length * 8 + 8;
}

/** The last point of a trace, from the right, that is inside the plot: where a curve's name goes. */
function traceEnd(trace: Trace, plot: Plot): { x: number; y: number } | null {
  for (let r = trace.runs.length - 1; r >= 0; r -= 1) {
    const pts = trace.runs[r].pts;
    for (let k = pts.length - 2; k >= 0; k -= 2) {
      const x = pts[k];
      const y = pts[k + 1];
      if (y >= plot.top + 2 && y <= plot.bottom - 2 && x >= plot.left && x <= plot.right) return { x, y };
    }
  }
  return null;
}

/** A curve's name: next to the end of the curve, above or below it, sliding back along it if needed. */
function curveSpots(trace: Trace, plot: Plot, tex: string): Spot[] {
  const end = traceEnd(trace, plot);
  if (!end) return [{ x: plot.right - 4, y: plot.top + 4, anchor: 'tr' }];
  const ex = Math.min(end.x - 6, plot.right - 2);
  const w = texWidth(tex);
  const spots: Spot[] = [];
  for (const shift of [0, w * 0.55, w * 1.1, w * 1.7]) {
    spots.push({ x: ex - shift, y: end.y - 8, anchor: 'br' }, { x: ex - shift, y: end.y + 8, anchor: 'tr' });
  }
  spots.push({ x: end.x + 8, y: end.y - 6, anchor: 'bl' }, { x: end.x + 8, y: end.y + 6, anchor: 'tl' });
  // On a narrow picture the end may have no room: then along the top, between the branches.
  for (const f of [0.5, 0.28, 0.72, 0.12, 0.88]) spots.push({ x: plot.left + f * (plot.right - plot.left), y: plot.top + 2, anchor: 't' });
  return spots;
}

/**
 * An answer on the x axis, where the curve is not: a curve that rises through the axis leaves the
 * lower right free, one that falls leaves the lower left; above the axis if those are taken.
 */
function axisSpots(fn: Fn | null, x: number, px: number, ax: number, prefer: 'below' | 'above' = 'below'): Spot[] {
  const rising = fn ? fn(x + 1e-4) - fn(x - 1e-4) > 0 : true;
  const near: Spot[] = rising
    ? [
        { x: px + 5, y: ax + 7, anchor: 'tl' },
        { x: px - 5, y: ax - 7, anchor: 'br' },
      ]
    : [
        { x: px - 5, y: ax + 7, anchor: 'tr' },
        { x: px + 5, y: ax - 7, anchor: 'bl' },
      ];
  const below: Spot[] = [
    { x: px, y: ax + 8, anchor: 't' },
    { x: px - 5, y: ax + 7, anchor: 'tr' },
    { x: px + 5, y: ax + 7, anchor: 'tl' },
  ];
  const above: Spot[] = [
    { x: px, y: ax - 8, anchor: 'b' },
    { x: px - 5, y: ax - 7, anchor: 'br' },
    { x: px + 5, y: ax - 7, anchor: 'bl' },
  ];
  return fn ? [...near, ...below, ...above] : prefer === 'above' ? [...above, ...below] : [...below, ...above];
}

/** A small box around a dot, for labels to keep clear of. */
const dotBox = (x: number, y: number, r = 6): Box => ({ left: x - r, top: y - r, w: 2 * r, h: 2 * r });

/** The answers the final line states, in its order; each found value gets its place in that order. */
function answerOrder(values: number[], finalLine: string): number[] {
  const stated = explicitAnswers(finalLine);
  const order: number[] = [];
  let next = stated.length;
  values.forEach((value) => {
    const k = stated.findIndex((s) => Math.abs(s - value) <= Math.max(0.006, 0.002 * Math.abs(value)));
    order.push(k >= 0 ? k : next++);
  });
  return order;
}

const answerTex = (name: string, value: number, comma: boolean) => {
  const { tex, exact } = exactTex(value, comma);
  return `${name} ${exact ? '=' : '\\approx'} ${tex}`;
};

type SceneArgs<K extends VisualModel['kind']> = {
  model: Extract<VisualModel, { kind: K }>;
  spec: VisualSpec;
  size: { w: number; h: number };
  video: VideoHandle;
  finalLine: string;
};

const PAD = { l: 30, r: 28, t: 22, b: 40 };

/* ------------------------------------------------------------------------------------------------
 * The scenes.
 * ---------------------------------------------------------------------------------------------- */

/** f(x) = 0: the curve is traced, the line y = 0 is lit, and each zero lands when it is written. */
function GraphScene({ model, spec, size, video, finalLine }: SceneArgs<'graph'>) {
  const id = useId().replace(/:/g, '');
  const { lang } = useI18n();
  const { read } = useReadout();
  const format = useTickFormat();
  const [refs, bind] = useRefs();
  const geo = useMemo(() => {
    const plot = makePlot(size.w, size.h, model.window, PAD);
    const order = answerOrder(model.roots, finalLine);
    // An answer the final line states that is not a zero of the curve: drawn in rose, with the
    // height the curve really has there, so the picture shows why it is wrong.
    const wrong = explicitAnswers(finalLine)
      .map((x, k) => ({ x, order: k, y: model.f(x) }))
      .filter(({ x, y }) => Number.isFinite(y) && x > model.window.x0 && x < model.window.x1 && !model.roots.some((r) => Math.abs(r - x) <= Math.max(0.006, 0.002 * Math.abs(x))))
      .map((w) => ({ ...w, py: Math.max(plot.top, Math.min(plot.bottom, plot.py(w.y))) }));
    const axes = axesGeo(plot, format);
    return { plot, axes, order, wrong, curve: plotTrace(model.f, plot) };
  }, [size, model, finalLine, format]);
  const paint = useMemo(() => new Painter(), [geo]);
  const { plot, axes } = geo;
  const count = model.roots.length;
  const slots = useMemo(() => Math.max(count, explicitAnswers(finalLine).length), [count, finalLine]);

  const obstacles = useMemo<Obstacles>(
    () => ({
      lines: [...tracePolylines(geo.curve), ...axes.lines, ...geo.wrong.map((w) => [plot.px(w.x), axes.ax, plot.px(w.x), w.py])],
      boxes: [...axes.marks, ...model.roots.map((r) => dotBox(plot.px(r), axes.ax)), ...geo.wrong.flatMap((w) => [dotBox(plot.px(w.x), axes.ax), dotBox(plot.px(w.x), w.py)])],
    }),
    [geo, plot, axes, model.roots],
  );

  const labels = useMemo<Label[]>(() => {
    const comma = lang === 'es';
    const list: Label[] = [];
    // The answers first: they get the best places.
    model.roots.forEach((r, i) => {
      list.push({
        key: `r${i}`,
        tex: answerTex('x', r, comma),
        color: AMBER,
        spots: axisSpots(model.f, r, plot.px(r), axes.ax),
        priority: true,
        near: plot.px(r),
        at: (tl) => answerTime(tl, 'roots', geo.order[i], slots) + 40,
      });
    });
    geo.wrong.forEach((w, i) => {
      list.push({
        key: `w${i}`,
        tex: answerTex('x', w.x, comma),
        color: ROSE,
        spots: axisSpots(null, w.x, plot.px(w.x), axes.ax, w.y > 0 ? 'below' : 'above'),
        priority: true,
        near: plot.px(w.x),
        at: (tl) => answerTime(tl, 'roots', w.order, slots) + 40,
      });
    });
    const fTex = `y=${plainToTex(spec.f)}`;
    list.push({ key: 'f', tex: fTex, color: CYAN, spots: curveSpots(geo.curve, plot, fTex), at: (tl) => part(span(tl, 'curve'), 0.74, 1)[0] });
    list.push({
      key: 'zero',
      tex: 'y=0',
      color: VIOLET,
      size: 'sm',
      optional: true,
      spots: [
        { x: plot.right - 22, y: axes.ax - 6, anchor: 'br' },
        { x: plot.right - 22, y: axes.ax + 6, anchor: 'tr' },
        { x: plot.left + 8, y: axes.ax - 6, anchor: 'bl' },
        { x: plot.left + 8, y: axes.ax + 6, anchor: 'tl' },
      ],
      at: (tl) => part(span(tl, 'zero'), 0.5, 1)[0],
    });
    return list;
  }, [geo, plot, axes, model, spec.f, lang, slots]);

  useFrame(
    video,
    (time, tl) => {
      drawAxes(paint, refs, axes, time, span(tl, 'axes'));
      const kc = smooth(progress(time, part(span(tl, 'curve'), 0, 0.78)));
      const head = drawTrace(paint, refs, 'curve', geo.curve, kc);
      moveTracer(paint, refs.tracer, head);
      const zero = span(tl, 'zero');
      const kz = smooth(progress(time, part(zero, 0, 0.55)));
      paint.draw(refs.zero, plot.right - plot.left + 10, kz);
      const roots = span(tl, 'roots');
      paint.attr(refs.zero, 'stroke-opacity', 0.9 - 0.5 * progress(time, [roots[0], roots[0] + 600]));
      let landed = 0;
      model.roots.forEach((_, i) => {
        const at = answerTime(tl, 'roots', geo.order[i], slots);
        drawPop(paint, refs[`dot${i}`], refs[`flash${i}`], time, at);
        if (time >= at) landed += 1;
      });
      geo.wrong.forEach((w, i) => {
        const at = answerTime(tl, 'roots', w.order, slots);
        drawPop(paint, refs[`wdot${i}`], refs[`wflash${i}`], time, at);
        paint.grow(refs[`wdrop${i}`], plot.px(w.x), axes.ax, plot.px(w.x), w.py, smooth(progress(time, [at + 150, at + 700])));
        drawPop(paint, refs[`wend${i}`], null, time, at + 650, 3.2);
      });
      let readout = '';
      if (head) {
        const x = plot.ix(head.x);
        readout = `x = ${read(x)}   y = ${read(model.f(x))}`;
      } else if (landed > 0) {
        readout = model.roots.map((r) => `x = ${read(r)}`).join('   ');
      } else if (time >= zero[0] && kz > 0) {
        readout = 'y = 0';
      }
      paint.text(refs.read, readout);
    },
    [geo, labels, paint],
  );

  return (
    <>
      <svg className="sv-svg" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
        <Defs id={id} plot={plot} />
        <AxesView geo={axes} bind={bind} />
        <g filter={`url(#${id}-glow)`}>
          <line ref={bind('zero')} className="sv-zero" x1={plot.left - 6} y1={axes.ax} x2={plot.right + 4} y2={axes.ax} stroke={VIOLET} opacity={0} />
          <g clipPath={`url(#${id}-clip)`}>
            <TracePaths trace={geo.curve} name="curve" bind={bind} stroke={CYAN} />
          </g>
        </g>
        {model.roots.map((r, i) => (
          <g key={i}>
            <Flash bind={bind} name={`flash${i}`} x={plot.px(r)} y={axes.ax} color={AMBER} />
            <circle ref={bind(`dot${i}`)} className="sv-dot" cx={plot.px(r)} cy={axes.ax} r={0} fill={AMBER} />
          </g>
        ))}
        {geo.wrong.map((w, i) => (
          <g key={`w${i}`}>
            <line ref={bind(`wdrop${i}`)} className="sv-drop" stroke={ROSE} opacity={0} />
            <Flash bind={bind} name={`wflash${i}`} x={plot.px(w.x)} y={axes.ax} color={ROSE} />
            <circle ref={bind(`wdot${i}`)} className="sv-dot" cx={plot.px(w.x)} cy={axes.ax} r={0} fill={ROSE} />
            <circle ref={bind(`wend${i}`)} className="sv-dot" cx={plot.px(w.x)} cy={w.py} r={0} fill={ROSE} />
          </g>
        ))}
        <Tracer id={id} bind={bind} />
      </svg>
      <SceneLabels labels={labels} video={video} size={size} obstacles={obstacles} />
      <Hud kind="graph" color={CYAN} bind={bind} />
    </>
  );
}

/** Two curves, one after the other; where they meet is dropped to the x axis and labelled. */
function IntersectionScene({ model, spec, size, video, finalLine }: SceneArgs<'intersection'>) {
  const id = useId().replace(/:/g, '');
  const { lang } = useI18n();
  const { read, pair } = useReadout();
  const format = useTickFormat();
  const [refs, bind] = useRefs();
  const geo = useMemo(() => {
    const plot = makePlot(size.w, size.h, model.window, PAD);
    const axes = axesGeo(plot, format);
    const order = answerOrder(
      model.points.map((p) => p.x),
      finalLine,
    );
    return { plot, axes, order, f: plotTrace(model.f, plot), g: plotTrace(model.g, plot) };
  }, [size, model, finalLine, format]);
  const paint = useMemo(() => new Painter(), [geo]);
  const { plot, axes } = geo;
  const count = model.points.length;
  const stated = useMemo(() => explicitAnswers(finalLine).length, [finalLine]);

  const obstacles = useMemo<Obstacles>(
    () => ({
      lines: [...tracePolylines(geo.f), ...tracePolylines(geo.g), ...axes.lines, ...model.points.map((p) => [plot.px(p.x), plot.py(p.y), plot.px(p.x), axes.ax])],
      boxes: [...axes.marks, ...model.points.map((p) => dotBox(plot.px(p.x), plot.py(p.y)))],
    }),
    [geo, plot, axes, model.points],
  );

  const labels = useMemo<Label[]>(() => {
    const comma = lang === 'es';
    const list: Label[] = [];
    model.points.forEach((p, i) => {
      list.push({
        key: `p${i}`,
        tex: answerTex('x', p.x, comma),
        color: AMBER,
        // On the other side of the axis from the point, at the end of its dashed drop.
        spots: axisSpots(null, p.x, plot.px(p.x), axes.ax, p.y < 0 ? 'above' : 'below'),
        priority: true,
        near: plot.px(p.x),
        at: (tl) => answerTime(tl, 'points', geo.order[i], Math.max(count, stated)) + 120,
      });
    });
    const fTex = `y=${plainToTex(spec.f)}`;
    const gTex = `y=${plainToTex(spec.g ?? '')}`;
    list.push({ key: 'f', tex: fTex, color: CYAN, spots: curveSpots(geo.f, plot, fTex), at: (tl) => part(span(tl, 'curve'), 0.74, 1)[0] });
    list.push({ key: 'g', tex: gTex, color: VIOLET, spots: curveSpots(geo.g, plot, gTex), at: (tl) => part(span(tl, 'curve2'), 0.74, 1)[0] });
    return list;
  }, [geo, plot, axes, model, spec.f, spec.g, lang, count, stated]);

  useFrame(
    video,
    (time, tl) => {
      drawAxes(paint, refs, axes, time, span(tl, 'axes'));
      const kf = smooth(progress(time, part(span(tl, 'curve'), 0, 0.78)));
      const kg = smooth(progress(time, part(span(tl, 'curve2'), 0, 0.78)));
      const headF = drawTrace(paint, refs, 'f', geo.f, kf);
      const headG = drawTrace(paint, refs, 'g', geo.g, kg);
      moveTracer(paint, refs.tracer, headF);
      moveTracer(paint, refs.tracer2, headG);
      let landed = 0;
      model.points.forEach((p, i) => {
        const at = answerTime(tl, 'points', geo.order[i], Math.max(count, stated));
        drawPop(paint, refs[`dot${i}`], refs[`flash${i}`], time, at);
        paint.grow(refs[`drop${i}`], plot.px(p.x), plot.py(p.y), plot.px(p.x), axes.ax, smooth(progress(time, [at + 80, at + 520])));
        if (time >= at) landed += 1;
      });
      const head = headF ?? headG;
      let readout = '';
      if (head) {
        const x = plot.ix(head.x);
        readout = `x = ${read(x)}   f − g = ${read(model.f(x) - model.g(x))}`;
      } else if (landed > 0) {
        readout = model.points.map((p) => pair(p.x, p.y)).join('   ');
      }
      paint.text(refs.read, readout);
    },
    [geo, labels, paint],
  );

  return (
    <>
      <svg className="sv-svg" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
        <Defs id={id} plot={plot} />
        <AxesView geo={axes} bind={bind} />
        <g clipPath={`url(#${id}-clip)`}>
          <g filter={`url(#${id}-glow)`}>
            <TracePaths trace={geo.f} name="f" bind={bind} stroke={CYAN} />
            <TracePaths trace={geo.g} name="g" bind={bind} stroke={VIOLET} className="sv-curve sv-curve-2" />
          </g>
        </g>
        {model.points.map((p, i) => (
          <g key={i}>
            <line ref={bind(`drop${i}`)} className="sv-drop" x1={plot.px(p.x)} y1={plot.py(p.y)} x2={plot.px(p.x)} y2={axes.ax} stroke={AMBER} opacity={0} />
            <Flash bind={bind} name={`flash${i}`} x={plot.px(p.x)} y={plot.py(p.y)} color={AMBER} />
            <circle ref={bind(`dot${i}`)} className="sv-dot" cx={plot.px(p.x)} cy={plot.py(p.y)} r={0} fill={AMBER} />
          </g>
        ))}
        <Tracer id={id} bind={bind} />
        <Tracer id={id} bind={bind} name="tracer2" color={VIOLET} />
      </svg>
      <SceneLabels labels={labels} video={video} size={size} obstacles={obstacles} />
      <Hud kind="intersection" color={CYAN} bind={bind} />
    </>
  );
}

const BARS = 8;

/** The curve, its bounds, rectangles that become the area, and the value written inside it in amber. */
function AreaScene({ model, spec, size, video }: SceneArgs<'area'>) {
  const id = useId().replace(/:/g, '');
  const { lang } = useI18n();
  const { read } = useReadout();
  const format = useTickFormat();
  const [refs, bind] = useRefs();
  const { f, a, b } = model;
  const geo = useMemo(() => {
    const plot = makePlot(size.w, size.h, model.window, PAD);
    const axes = axesGeo(plot, format);
    const base = axes.ax;
    const top = (x: number) => Math.max(-plot.h, Math.min(2 * plot.h, plot.py(f(x))));
    let fill = `M${plot.px(a).toFixed(1)} ${base.toFixed(1)}`;
    for (let k = 0; k <= 160; k += 1) {
      const x = a + ((b - a) * k) / 160;
      if (Number.isFinite(f(x))) fill += `L${plot.px(x).toFixed(1)} ${top(x).toFixed(1)}`;
    }
    fill += `L${plot.px(b).toFixed(1)} ${base.toFixed(1)}Z`;
    const width = (b - a) / BARS;
    const bars = Array.from({ length: BARS }, (_, i) => {
      const left = a + i * width;
      const y = f(left + width / 2);
      const ty = Number.isFinite(y) ? top(left + width / 2) : base;
      return { x: plot.px(left) + 0.5, w: Math.max(1, plot.px(left + width) - plot.px(left) - 1.5), y: Math.min(ty, base), h: Math.abs(ty - base) };
    });
    // The value sits at the centre of mass of the area, kept inside the plot.
    const mass = integrate(f, a, b, 200) ?? 0;
    const mx = mass !== 0 ? (integrate((x) => x * f(x), a, b, 200) ?? 0) / mass : (a + b) / 2;
    const my = mass !== 0 ? (integrate((x) => (f(x) * f(x)) / 2, a, b, 200) ?? 0) / mass : 0;
    const cx = Math.max(plot.left + 40, Math.min(plot.right - 40, plot.px(mx)));
    const cy = Math.max(plot.top + 14, Math.min(plot.bottom - 14, plot.py(my)));
    const ya = Math.max(plot.top - 6, top(a));
    const yb = Math.max(plot.top - 6, top(b));
    return { plot, axes, curve: plotTrace(f, plot), fill, bars, cx, cy, ya, yb };
  }, [size, model, f, a, b, format]);
  const paint = useMemo(() => new Painter(), [geo]);
  const { plot, axes } = geo;

  const obstacles = useMemo<Obstacles>(
    () => ({
      lines: [...tracePolylines(geo.curve), ...axes.lines, [plot.px(a), axes.ax, plot.px(a), geo.ya], [plot.px(b), axes.ax, plot.px(b), geo.yb]],
      boxes: axes.marks,
    }),
    [geo, plot, axes, a, b],
  );

  const labels = useMemo<Label[]>(() => {
    const comma = lang === 'es';
    const valueTex = model.value === null ? 'A' : answerTex('A', model.value, comma);
    const fTex = `y=${plainToTex(spec.f)}`;
    // The value goes inside the area: at its centre of mass, or in the middle of the band the region
    // leaves free across the label's whole width at another x.
    const inside: Spot[] = [{ x: geo.cx, y: geo.cy, anchor: 'c' }];
    const half = texWidth(valueTex) / 2 + 6;
    for (const q of [0.62, 0.72, 0.5, 0.82, 0.4, 0.3]) {
      const px = plot.px(a + (b - a) * q);
      let edge: number | null = null;
      for (let k = 0; k <= 6; k += 1) {
        const y = f(plot.ix(px - half + (2 * half * k) / 6));
        if (!Number.isFinite(y)) continue;
        const py = Math.max(plot.top, Math.min(plot.bottom, plot.py(y)));
        // Above the axis the lowest point of the curve bounds the band; below it, the highest.
        edge = edge === null ? py : py < axes.ax ? Math.max(edge, py) : Math.min(edge, py);
      }
      if (edge !== null) inside.push({ x: px, y: (edge + axes.ax) / 2, anchor: 'c' });
    }
    const bound = (x: number): Spot[] => {
      const px = plot.px(x);
      return [
        { x: px, y: axes.ax + 7, anchor: 't' },
        { x: px - 4, y: axes.ax + 6, anchor: 'tr' },
        { x: px + 4, y: axes.ax + 6, anchor: 'tl' },
        { x: px, y: axes.ax - 7, anchor: 'b' },
        { x: px - 4, y: axes.ax - 6, anchor: 'br' },
        { x: px + 4, y: axes.ax - 6, anchor: 'bl' },
      ];
    };
    return [
      {
        key: 'v',
        tex: valueTex,
        color: AMBER,
        spots: inside,
        priority: true,
        at: (tl) => answerTime(tl, 'value', 0, 1),
      },
      { key: 'a', tex: exactTex(a, comma).tex, color: VIOLET, size: 'sm', spots: bound(a), priority: true, near: plot.px(a), at: (tl) => part(span(tl, 'bounds'), 0.35, 1)[0] },
      { key: 'b', tex: exactTex(b, comma).tex, color: VIOLET, size: 'sm', spots: bound(b), priority: true, near: plot.px(b), at: (tl) => part(span(tl, 'bounds'), 0.55, 1)[0] },
      { key: 'f', tex: fTex, color: CYAN, spots: curveSpots(geo.curve, plot, fTex), at: (tl) => part(span(tl, 'curve'), 0.74, 1)[0] },
    ];
  }, [geo, plot, axes, spec.f, f, a, b, model.value, lang]);

  useFrame(
    video,
    (time, tl) => {
      drawAxes(paint, refs, axes, time, span(tl, 'axes'));
      const kc = smooth(progress(time, part(span(tl, 'curve'), 0, 0.78)));
      const head = drawTrace(paint, refs, 'curve', geo.curve, kc);
      moveTracer(paint, refs.tracer, head);
      const bounds = span(tl, 'bounds');
      paint.grow(refs.ba, plot.px(a), axes.ax, plot.px(a), geo.ya, smooth(progress(time, part(bounds, 0, 0.55))));
      paint.grow(refs.bb, plot.px(b), axes.ax, plot.px(b), geo.yb, smooth(progress(time, part(bounds, 0.25, 0.8))));
      const sweep = span(tl, 'sweep');
      const value = span(tl, 'value');
      const at = answerTime(tl, 'value', 0, 1);
      const fade = progress(time, part(sweep, 0.55, 0.85));
      geo.bars.forEach((bar, i) => {
        const k = easeOut(progress(time, part(sweep, (i / BARS) * 0.45, (i / BARS) * 0.45 + 0.12)));
        const el = refs[`bar${i}`];
        const up = bar.y < axes.ax;
        paint.attr(el, 'height', bar.h * k);
        paint.attr(el, 'y', up ? axes.ax - bar.h * k : axes.ax);
        paint.attr(el, 'opacity', k > 0 ? 1 - fade : 0);
      });
      const ks = smooth(progress(time, part(sweep, 0.5, 1)));
      paint.attr(refs.sweepRect, 'width', Math.max(0, (plot.px(b) - plot.px(a)) * ks + 1));
      paint.attr(refs.fill, 'opacity', ks > 0 ? 1 : 0);
      const ka = smooth(progress(time, [at - 200, at + 500]));
      paint.attr(refs.fillAnswer, 'opacity', ka);
      paint.attr(refs.fill, 'fill-opacity', 0.2 * (1 - ka));
      let readout = '';
      if (head) {
        const x = plot.ix(head.x);
        readout = `x = ${read(x)}   y = ${read(f(x))}`;
      } else if (ks > 0 && ks < 1) {
        const x = a + (b - a) * ks;
        readout = `x = ${read(x)}   A = ${read(integrate(f, a, x, 120) ?? 0)}`;
      } else if (time >= value[0] && model.value !== null) {
        readout = `A = ${read(model.value)}`;
      }
      paint.text(refs.read, readout);
    },
    [geo, labels, paint],
  );

  return (
    <>
      <svg className="sv-svg" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
        <Defs id={id} plot={plot} />
        <defs>
          <clipPath id={`${id}-sweep`}>
            <rect ref={bind('sweepRect')} x={plot.px(a)} y={0} width={0} height={size.h} />
          </clipPath>
        </defs>
        <AxesView geo={axes} bind={bind} />
        <g clipPath={`url(#${id}-clip)`}>
          {geo.bars.map((bar, i) => (
            <rect key={i} ref={bind(`bar${i}`)} className="sv-bar" x={bar.x} y={axes.ax} width={bar.w} height={0} opacity={0} />
          ))}
          <g clipPath={`url(#${id}-sweep)`}>
            <path ref={bind('fill')} d={geo.fill} fill={CYAN} fillOpacity={0.2} opacity={0} />
            <path ref={bind('fillAnswer')} d={geo.fill} fill={AMBER} fillOpacity={0.24} opacity={0} />
          </g>
          <g filter={`url(#${id}-glow)`}>
            <TracePaths trace={geo.curve} name="curve" bind={bind} stroke={CYAN} />
          </g>
        </g>
        <line ref={bind('ba')} className="sv-bound" x1={plot.px(a)} y1={axes.ax} x2={plot.px(a)} y2={geo.ya} stroke={VIOLET} opacity={0} />
        <line ref={bind('bb')} className="sv-bound" x1={plot.px(b)} y1={axes.ax} x2={plot.px(b)} y2={geo.yb} stroke={VIOLET} opacity={0} />
        <Tracer id={id} bind={bind} />
      </svg>
      <SceneLabels labels={labels} video={video} size={size} obstacles={obstacles} />
      <Hud kind="area" color={CYAN} bind={bind} />
    </>
  );
}

/**
 * Secant through P and Q with its rise and run; Q slides into P and the secant becomes the tangent.
 * A slope at a point ends with the tangent in amber and its slope; a derivative stated as a function
 * (f'(x) = x) keeps the tangent and draws that function in amber, as the reference video does.
 */
function TangentScene({ model, spec, size, video, finalLine }: SceneArgs<'tangent'>) {
  const id = useId().replace(/:/g, '');
  const { lang } = useI18n();
  const { read } = useReadout();
  const format = useTickFormat();
  const [refs, bind] = useRefs();
  const { f, a, fa, m } = model;
  const registry = useMemo<Record<string, HTMLElement>>(() => ({}), []);
  const statement = useMemo(() => derivativeStatement(finalLine), [finalLine]);
  const geo = useMemo(() => {
    // Centred on the point, with the vertical scale close to the horizontal one, so a slope looks
    // like a slope; the curve may leave the picture far from the point, as in the textbooks.
    const probe = makePlot(size.w, size.h, model.window, PAD);
    const ratio = (probe.bottom - probe.top) / Math.max(1, probe.right - probe.left);
    const xHalf = 1.8;
    let spread = 0;
    for (let k = 0; k <= 40; k += 1) {
      const y = f(a - 1 + k / 20);
      if (Number.isFinite(y)) spread = Math.max(spread, Math.abs(y - fa));
    }
    const yHalf = Math.max(xHalf * ratio * 0.8, Math.min(xHalf * ratio * 2.6, spread * 1.4));
    const window = { x0: a - xHalf, x1: a + xHalf, y0: fa - yHalf, y1: fa + yHalf };
    const plot = makePlot(size.w, size.h, window, PAD);
    const axes = axesGeo(plot, format);
    // The starting gap: as wide as fits, with Q still on the screen.
    let h0 = Math.min(1.3, xHalf * 0.75);
    for (let k = 0; k < 12; k += 1) {
      const y = f(a + h0);
      if (Number.isFinite(y) && y > window.y0 && y < window.y1) break;
      h0 *= 0.8;
    }
    const line = (x: number) => fa + m * (x - a);
    return {
      plot,
      axes,
      window,
      h0,
      curve: plotTrace(f, plot),
      tangent: plotTrace(line, plot),
      deriv: statement ? plotTrace((x) => slope(f, x), plot) : null,
    };
  }, [size, model, f, a, fa, m, format, statement]);
  const paint = useMemo(() => new Painter(), [geo]);
  const { plot, axes } = geo;
  const P = { x: plot.px(a), y: plot.py(fa) };

  const obstacles = useMemo<Obstacles>(
    () => ({
      lines: [...tracePolylines(geo.curve), ...tracePolylines(geo.tangent), ...(geo.deriv ? tracePolylines(geo.deriv) : []), ...axes.lines],
      boxes: [...axes.marks, dotBox(P.x, P.y, 7)],
    }),
    [geo, axes, P.x, P.y],
  );

  const labels = useMemo<Label[]>(() => {
    const comma = lang === 'es';
    const line = (x: number) => fa + m * (x - a);
    const fTex = `y=${plainToTex(spec.f)}`;
    const list: Label[] = [];
    if (geo.deriv && statement) {
      list.push({ key: 'm', tex: statement, color: AMBER, spots: curveSpots(geo.deriv, plot, statement), priority: true, at: (tl) => answerTime(tl, 'tangent', 0, 1) + 500 });
    } else {
      const mTex = answerTex('m', m, comma);
      // The slope's label rides the tangent towards the right of the picture, clear of the curve and the axes.
      const spots: Spot[] = [];
      for (const k of [0.7, 0.5, 0.85, 0.35]) {
        const x = a + (geo.window.x1 - a) * k;
        const y = Math.max(geo.window.y0, Math.min(geo.window.y1, line(x)));
        const up = y >= 0 ? -10 : 10;
        spots.push(
          { x: plot.px(x), y: plot.py(y) + up, anchor: up < 0 ? (m >= 0 ? 'br' : 'bl') : m >= 0 ? 'tl' : 'tr' },
          { x: plot.px(x), y: plot.py(y) - up, anchor: up < 0 ? (m >= 0 ? 'tl' : 'tr') : m >= 0 ? 'br' : 'bl' },
        );
      }
      list.push({ key: 'm', tex: mTex, color: AMBER, spots, priority: true, at: (tl) => answerTime(tl, 'tangent', 0, 1) + 250 });
    }
    list.push({ key: 'f', tex: fTex, color: CYAN, spots: curveSpots(geo.curve, plot, fTex), at: (tl) => part(span(tl, 'curve'), 0.74, 1)[0] });
    list.push({ key: 'h', tex: 'h', color: VIOLET, size: 'sm', free: true, spots: [{ x: 0, y: 0, anchor: 't' }], at: (tl) => part(span(tl, 'secant'), 0.72, 1)[0] });
    list.push({ key: 'dy', tex: '\\Delta y', color: VIOLET, size: 'sm', free: true, spots: [{ x: 0, y: 0, anchor: 'l' }], at: (tl) => part(span(tl, 'secant'), 0.8, 1)[0] });
    return list;
  }, [geo, plot, spec.f, a, fa, m, lang, statement]);

  useFrame(
    video,
    (time, tl) => {
      drawAxes(paint, refs, axes, time, span(tl, 'axes'));
      const kc = smooth(progress(time, part(span(tl, 'curve'), 0, 0.78)));
      const head = drawTrace(paint, refs, 'curve', geo.curve, kc);
      const secant = span(tl, 'secant');
      const limit = span(tl, 'limit');
      const at = answerTime(tl, 'tangent', 0, 1);
      // h shrinks towards zero across the limit phase, never quite reaching it.
      const kl = smooth(progress(time, limit));
      const h = geo.h0 * (1 - 0.985 * kl);
      const qy = f(a + h);
      const ms = (qy - fa) / h;
      const Q = { x: plot.px(a + h), y: plot.py(qy) };
      const H = { x: Q.x, y: P.y };
      const grow = smooth(progress(time, part(secant, 0.2, 0.6)));
      const x0 = geo.window.x0;
      const x1 = geo.window.x1;
      const end0 = { x: plot.px(x0), y: plot.py(fa + ms * (x0 - a)) };
      const end1 = { x: plot.px(x1), y: plot.py(fa + ms * (x1 - a)) };
      // A slope at a point: the secant gives way to the amber tangent. A derivative as a function:
      // the secant, now the tangent, stays, and the derivative is drawn in amber.
      const answered = geo.deriv ? 0 : smooth(progress(time, [at, at + 650]));
      paint.attr(refs.secant, 'x1', P.x + (end0.x - P.x) * grow);
      paint.attr(refs.secant, 'y1', P.y + (end0.y - P.y) * grow);
      paint.attr(refs.secant, 'x2', P.x + (end1.x - P.x) * grow);
      paint.attr(refs.secant, 'y2', P.y + (end1.y - P.y) * grow);
      paint.attr(refs.secant, 'opacity', grow > 0 ? 1 - answered : 0);
      // The rise and run shrink with h; once they are too small to read they go, with their labels.
      const gap = h / geo.h0;
      const legs = smooth(progress(time, part(secant, 0.55, 0.9))) * clamp01((gap - 0.2) / 0.15) * (1 - answered);
      paint.attr(refs.run, 'x1', P.x);
      paint.attr(refs.run, 'y1', P.y);
      paint.attr(refs.run, 'x2', H.x);
      paint.attr(refs.run, 'y2', H.y);
      paint.attr(refs.rise, 'x1', H.x);
      paint.attr(refs.rise, 'y1', H.y);
      paint.attr(refs.rise, 'x2', Q.x);
      paint.attr(refs.rise, 'y2', Q.y);
      paint.attr(refs.run, 'opacity', legs);
      paint.attr(refs.rise, 'opacity', legs);
      paint.css(registry.h, 'left', `${num((P.x + H.x) / 2)}px`);
      paint.css(registry.h, 'top', `${num(P.y + (Q.y < P.y ? 6 : -20))}px`);
      paint.css(registry.h, 'visibility', legs > 0.05 ? 'visible' : 'hidden');
      paint.css(registry.h, 'opacity', String(clamp01(legs * 1.4)));
      paint.css(registry.dy, 'left', `${num(H.x + 6)}px`);
      paint.css(registry.dy, 'top', `${num((H.y + Q.y) / 2)}px`);
      paint.css(registry.dy, 'visibility', legs > 0.05 ? 'visible' : 'hidden');
      paint.css(registry.dy, 'opacity', String(clamp01(legs * 1.4)));
      // P and Q.
      const kp = smooth(progress(time, [secant[0], secant[0] + 380]));
      paint.attr(refs.p, 'r', 4 * kp);
      paint.attr(refs.p, 'fill', !geo.deriv && progress(time, [at, at + 650]) > 0.5 ? AMBER : '#ffffff');
      const kq = smooth(progress(time, part(secant, 0.12, 0.3)));
      paint.attr(refs.q, 'r', 3.4 * kq * clamp01(gap / 0.12) * (1 - answered));
      paint.attr(refs.q, 'cx', Q.x);
      paint.attr(refs.q, 'cy', Q.y);
      let derivHead: { x: number; y: number } | null = null;
      if (geo.deriv) {
        // The derivative itself, traced in amber once the final line states it.
        const kd = smooth(progress(time, [at, at + 1300]));
        derivHead = drawTrace(paint, refs, 'deriv', geo.deriv, kd);
        drawPop(paint, null, refs.pflash, time, at);
      } else {
        // The tangent, in the answer's amber, grows from P when the final line is written.
        const kt = smooth(progress(time, [at, at + 700]));
        const t0 = { x: plot.px(x0), y: plot.py(fa + m * (x0 - a)) };
        const t1 = { x: plot.px(x1), y: plot.py(fa + m * (x1 - a)) };
        paint.attr(refs.tangent, 'x1', P.x + (t0.x - P.x) * kt);
        paint.attr(refs.tangent, 'y1', P.y + (t0.y - P.y) * kt);
        paint.attr(refs.tangent, 'x2', P.x + (t1.x - P.x) * kt);
        paint.attr(refs.tangent, 'y2', P.y + (t1.y - P.y) * kt);
        paint.attr(refs.tangent, 'opacity', kt > 0 ? 1 : 0);
        drawPop(paint, null, refs.pflash, time, at);
      }
      moveTracer(paint, refs.tracer, head);
      moveTracer(paint, refs.tracer2, derivHead);
      let readout = '';
      if (head) {
        const x = plot.ix(head.x);
        readout = `x = ${read(x)}   y = ${read(f(x))}`;
      } else if (derivHead) {
        const x = plot.ix(derivHead.x);
        readout = `x = ${read(x)}   f′(x) = ${read(slope(f, x))}`;
      } else if (time >= at) {
        readout = `x = ${read(a)}   m = ${read(m)}`;
      } else if (time >= secant[0]) {
        readout = `h = ${read(h)}   m = ${read(ms)}`;
      }
      paint.text(refs.read, readout);
    },
    [geo, labels, paint],
  );

  return (
    <>
      <svg className="sv-svg" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
        <Defs id={id} plot={plot} />
        <AxesView geo={axes} bind={bind} />
        <g clipPath={`url(#${id}-clip)`}>
          <g filter={`url(#${id}-glow)`}>
            <TracePaths trace={geo.curve} name="curve" bind={bind} stroke={CYAN} />
            {geo.deriv && <TracePaths trace={geo.deriv} name="deriv" bind={bind} stroke={AMBER} className="sv-curve sv-curve-2" />}
            <line ref={bind('secant')} className="sv-line" stroke={VIOLET} opacity={0} />
            {!geo.deriv && <line ref={bind('tangent')} className="sv-line sv-line-answer" stroke={AMBER} opacity={0} />}
          </g>
          <line ref={bind('run')} className="sv-leg" stroke={VIOLET} opacity={0} />
          <line ref={bind('rise')} className="sv-leg" stroke={VIOLET} opacity={0} />
        </g>
        <Flash bind={bind} name="pflash" x={P.x} y={P.y} color={AMBER} />
        <circle ref={bind('q')} className="sv-dot" r={0} fill={VIOLET} />
        <circle ref={bind('p')} className="sv-dot" cx={P.x} cy={P.y} r={0} fill="#ffffff" />
        <Tracer id={id} bind={bind} />
        <Tracer id={id} bind={bind} name="tracer2" color={AMBER} />
      </svg>
      <SceneLabels labels={labels} video={video} size={size} obstacles={obstacles} registry={registry} />
      <Hud kind="tangent" color={CYAN} bind={bind} />
    </>
  );
}

/** A radius sweeps the circle, turns to the angle, drops its height, draws the wave, and the value lands. */
function UnitCircleScene({ model, size, video }: SceneArgs<'unit_circle'>) {
  const id = useId().replace(/:/g, '');
  const { lang } = useI18n();
  const { read } = useReadout();
  const [refs, bind] = useRefs();
  const { trig } = model;
  const theta = model.angle === null ? Math.PI / 3 : ((model.angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const value = (t: number) => (trig === 'sin' ? Math.sin(t) : trig === 'cos' ? Math.cos(t) : Math.tan(t));
  const geo = useMemo(() => {
    const R = Math.round(Math.max(26, Math.min(size.h * 0.3, size.w * 0.19)));
    const cx = Math.round(Math.max(R + 28, size.w * 0.25)) + 0.5;
    const cy = Math.round(size.h * 0.46) + 0.5;
    const w0 = cx + R + 30;
    const w1 = size.w - 20;
    const wave = w1 - w0 > 70;
    const plot = makePlot(size.w, size.h, { x0: 0, x1: 1, y0: 0, y1: 1 }, { l: 0, r: 0, t: 0, b: 0 });
    return { R, cx, cy, w0, w1, wave, plot };
  }, [size]);
  const paint = useMemo(() => new Painter(), [geo]);
  const { R, cx, cy, w0, w1 } = geo;
  const waveX = (t: number) => w0 + (t / (2 * Math.PI)) * (w1 - w0);
  const waveY = (t: number) => cy - R * Math.max(-2.2, Math.min(2.2, value(t)));
  const wavePath = (upTo: number) => {
    let d = '';
    let pen = false;
    for (let k = 0; k <= 180; k += 1) {
      const t = (upTo * k) / 180;
      const v = value(t);
      if (!Number.isFinite(v) || Math.abs(v) > 2.2) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${waveX(t).toFixed(1)} ${waveY(t).toFixed(1)}`;
      pen = true;
    }
    return d || 'M0 0';
  };
  const P = { x: cx + R * Math.cos(theta), y: cy - R * Math.sin(theta) };
  const result = value(theta);
  const tanTop = cy - R * Math.max(-2.2, Math.min(2.2, Math.tan(theta)));
  // Where the value is read: on the vertical axis for the sine, the horizontal one for the cosine.
  const valueEnd = trig === 'sin' ? { x: cx, y: P.y } : trig === 'cos' ? { x: P.x, y: cy } : { x: cx + R, y: tanTop };

  const labels = useMemo<Label[]>(() => {
    const comma = lang === 'es';
    const mid = theta / 2;
    const ra = R * 0.32 + 9;
    const one = (x: number, y: number, anchor: Anchor): Spot[] => [{ x, y, anchor }];
    const list: Label[] = [
      { key: 'one', tex: '1', color: 'rgba(244,244,245,0.6)', size: 'sm', spots: one(cx + R + 5, cy + 5, 'tl'), at: (tl) => part(span(tl, 'circle'), 0.85, 1)[0] },
      {
        key: 'theta',
        // On a small circle the angle's value would crowd the picture; the text already says it.
        tex: R < 90 ? '\\theta' : `\\theta=${angleTex(theta, comma)}`,
        color: VIOLET,
        size: 'sm',
        spots: one(cx + ra * Math.cos(mid) + 3, cy - ra * Math.sin(mid), Math.cos(mid) >= 0 ? 'l' : 'r'),
        at: (tl) => part(span(tl, 'angle'), 0.62, 1)[0],
      },
    ];
    const name = `\\${trig}\\theta`;
    const segAt = (tl: Timeline) => part(span(tl, 'height'), 0.5, 1)[0];
    if (trig === 'sin') list.push({ key: 'seg', tex: name, color: CYAN, size: 'sm', spots: one(P.x + (Math.cos(theta) >= 0 ? 7 : -7), (cy + P.y) / 2, Math.cos(theta) >= 0 ? 'l' : 'r'), at: segAt });
    if (trig === 'cos') list.push({ key: 'seg', tex: name, color: CYAN, size: 'sm', spots: one((cx + P.x) / 2, cy + (Math.sin(theta) >= 0 ? 8 : -8), Math.sin(theta) >= 0 ? 't' : 'b'), at: segAt });
    if (trig === 'tan') list.push({ key: 'seg', tex: name, color: CYAN, size: 'sm', spots: one(cx + R + 7, (cy + tanTop) / 2, 'l'), at: segAt });
    if (geo.wave) {
      // Written inline (π/2, not a small stacked fraction), so they stay readable at this size.
      [
        ['\\pi/2', Math.PI / 2],
        ['\\pi', Math.PI],
        ['3\\pi/2', (3 * Math.PI) / 2],
        ['2\\pi', 2 * Math.PI],
      ].forEach(([tex, t], i) => {
        // Where the wave crosses the axis, the label steps to the side the wave is not on.
        const at = t as number;
        const crossing = Math.abs(value(at)) < 0.2;
        const belowRight = value(at + 0.25) < 0;
        const x = waveX(at);
        list.push({
          key: `w${i}`,
          tex: tex as string,
          color: 'rgba(244,244,245,0.6)',
          size: 'sm',
          // At the end of the wave the side away from it may be past the edge: then the other side.
          spots: crossing
            ? [
                { x: x + (belowRight ? -4 : 4), y: cy + 7, anchor: belowRight ? 'tr' : 'tl' },
                { x: x + (belowRight ? 4 : -4), y: cy + 7, anchor: belowRight ? 'tl' : 'tr' },
              ]
            : one(x, cy + 7, 't'),
          at: (tl) => part(span(tl, 'circle'), 0.6 + i * 0.08, 1)[0],
        });
      });
    }
    if (model.angle !== null) {
      const { tex, exact } = exactTex(result, comma);
      const valueTex = exact ? tex : `\\approx ${tex}`;
      const at = (tl: Timeline) => answerTime(tl, 'value', 0, 1) + 200;
      if (trig === 'sin') list.push({ key: 'v', tex: valueTex, color: AMBER, spots: one(cx - 8, P.y, 'r'), at });
      else if (trig === 'cos') list.push({ key: 'v', tex: valueTex, color: AMBER, spots: one(P.x, cy + (Math.sin(theta) >= 0 ? 26 : -26), Math.sin(theta) >= 0 ? 't' : 'b'), at });
      else list.push({ key: 'v', tex: valueTex, color: AMBER, spots: one(cx + R + 8, tanTop - 4, 'bl'), at });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, theta, trig, lang, model.angle]);

  useFrame(
    video,
    (time, tl) => {
      const circle = span(tl, 'circle');
      const angle = span(tl, 'angle');
      const height = span(tl, 'height');
      const wave = span(tl, 'wave');
      const at = answerTime(tl, 'value', 0, 1);
      // The frame: two thin axes, then the circle drawn by a sweeping radius.
      const kAxes = smooth(progress(time, part(circle, 0, 0.35)));
      paint.draw(refs.hx, w1 + 6 - (cx - R - 12), kAxes);
      paint.draw(refs.vy, 2 * R + 24, kAxes);
      const sweep = smooth(progress(time, part(circle, 0.25, 1)));
      const circ = 2 * Math.PI * R;
      paint.draw(refs.circle, circ, sweep);
      // The radius: it sweeps once with the circle, then turns from 0 to the angle.
      const ka = smooth(progress(time, part(angle, 0, 0.7)));
      const kw = smooth(progress(time, part(wave, 0, 0.92)));
      const phi = sweep < 1 ? sweep * 2 * Math.PI : ka * theta;
      const rx = cx + R * Math.cos(phi);
      const ry = cy - R * Math.sin(phi);
      paint.attr(refs.radius, 'x2', rx);
      paint.attr(refs.radius, 'y2', ry);
      paint.attr(refs.radius, 'opacity', sweep > 0 ? 1 : 0);
      paint.attr(refs.point, 'cx', rx);
      paint.attr(refs.point, 'cy', ry);
      paint.attr(refs.point, 'r', sweep > 0 ? 3.6 : 0);
      const answered = progress(time, [at, at + 500]);
      paint.attr(refs.point, 'fill', answered > 0.5 ? AMBER : '#ffffff');
      // The angle's arc.
      const ra = R * 0.32;
      const arcTo = ka * theta;
      paint.attr(refs.arc, 'd', arcTo > 0.01 ? `M${cx + ra} ${cy}A${ra} ${ra} 0 ${arcTo > Math.PI ? 1 : 0} 0 ${num(cx + ra * Math.cos(arcTo))} ${num(cy - ra * Math.sin(arcTo))}` : 'M0 0');
      paint.attr(refs.arc, 'opacity', arcTo > 0.01 ? 1 : 0);
      // The height (or the base, or the tangent segment) in the curve's cyan.
      const kh = smooth(progress(time, part(height, 0, 0.6)));
      if (trig === 'sin') paint.draw(refs.seg, Math.abs(cy - P.y), kh);
      else if (trig === 'cos') paint.draw(refs.seg, Math.abs(P.x - cx), kh);
      else paint.draw(refs.seg, Math.abs(cy - tanTop), kh);
      if (trig === 'tan') paint.attr(refs.ext, 'opacity', kh * 0.7);
      // The wave: a ghost point goes around again and draws it.
      if (geo.wave) {
        const ghost = kw * 2 * Math.PI;
        paint.attr(refs.wave, 'd', kw > 0 ? wavePath(ghost) : 'M0 0');
        paint.attr(refs.wave, 'opacity', kw > 0 ? 1 : 0);
        const ghostOn = kw > 0 && kw < 1;
        paint.attr(refs.ghost, 'opacity', ghostOn ? 1 : 0);
        paint.attr(refs.ghost, 'cx', cx + R * Math.cos(ghost));
        paint.attr(refs.ghost, 'cy', cy - R * Math.sin(ghost));
        const headY = waveY(ghost);
        paint.attr(refs.whead, 'opacity', ghostOn ? 1 : 0);
        paint.attr(refs.whead, 'transform', `translate(${num(waveX(ghost))} ${num(headY)})`);
        paint.attr(refs.link, 'opacity', ghostOn && trig === 'sin' ? 0.55 : 0);
        paint.attr(refs.link, 'x1', cx + R * Math.cos(ghost));
        paint.attr(refs.link, 'y1', cy - R * Math.sin(ghost));
        paint.attr(refs.link, 'x2', waveX(ghost));
        paint.attr(refs.link, 'y2', headY);
        // The point of the wave at the angle, joined to P.
        const kp = smooth(progress(time, [wave[1] - 300, wave[1] + 100]));
        paint.attr(refs.wpoint, 'r', 3.4 * kp);
        paint.attr(refs.wpoint, 'fill', answered > 0.5 ? AMBER : CYAN);
      }
      // The answer: a dashed amber line from P to the axis where the value is read.
      const kv = smooth(progress(time, [at, at + 600]));
      paint.attr(refs.val, 'opacity', kv > 0 ? 1 : 0);
      paint.attr(refs.val, 'x2', P.x + (valueEnd.x - P.x) * kv);
      paint.attr(refs.val, 'y2', P.y + (valueEnd.y - P.y) * kv);
      paint.attr(refs.wlink, 'opacity', geo.wave && trig === 'sin' ? kv * 0.8 : 0);
      drawPop(paint, refs.vdot, refs.vflash, time, at + 350, 3.6);
      const shown = sweep < 1 ? phi : kw > 0 && kw < 1 ? kw * 2 * Math.PI : ka * theta;
      const deg = (shown * 180) / Math.PI;
      paint.text(refs.read, sweep > 0 ? `θ = ${read(shown)} rad · ${Math.round(deg)}°   ${trig} θ = ${read(value(shown))}` : '');
    },
    [geo, labels, paint],
  );

  return (
    <>
      <svg className="sv-svg" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
        <Defs id={id} plot={geo.plot} />
        <g className="sv-axes">
          <line ref={bind('hx')} className="sv-axis" x1={cx - R - 12} y1={cy} x2={w1 + 6} y2={cy} opacity={0} />
          <line ref={bind('vy')} className="sv-axis" x1={cx} y1={cy + R + 12} x2={cx} y2={cy - R - 12} opacity={0} />
        </g>
        <circle ref={bind('circle')} className="sv-unit" cx={0} cy={0} r={R} transform={`translate(${cx} ${cy}) scale(1 -1)`} opacity={0} />
        <path ref={bind('arc')} className="sv-arc" stroke={VIOLET} d="M0 0" opacity={0} />
        {trig === 'tan' && <line ref={bind('ext')} className="sv-drop" x1={cx} y1={cy} x2={cx + R} y2={tanTop} stroke="#ffffff" opacity={0} />}
        <g filter={`url(#${id}-glow)`}>
          {trig === 'sin' && <line ref={bind('seg')} className="sv-seg" x1={P.x} y1={cy} x2={P.x} y2={P.y} stroke={CYAN} opacity={0} />}
          {trig === 'cos' && <line ref={bind('seg')} className="sv-seg" x1={cx} y1={cy} x2={P.x} y2={cy} stroke={CYAN} opacity={0} />}
          {trig === 'tan' && <line ref={bind('seg')} className="sv-seg" x1={cx + R} y1={cy} x2={cx + R} y2={tanTop} stroke={CYAN} opacity={0} />}
          {geo.wave && <path ref={bind('wave')} className="sv-curve" stroke={CYAN} d="M0 0" opacity={0} />}
        </g>
        {geo.wave && (
          <>
            <line ref={bind('link')} className="sv-drop" stroke="#ffffff" opacity={0} />
            <line ref={bind('wlink')} className="sv-drop" x1={P.x} y1={P.y} x2={waveX(theta)} y2={waveY(theta)} stroke={AMBER} opacity={0} />
            <circle ref={bind('ghost')} r={2.6} fill="#ffffff" opacity={0} />
            <circle ref={bind('wpoint')} className="sv-dot" cx={waveX(theta)} cy={waveY(theta)} r={0} fill={CYAN} />
            <g ref={bind('whead')} className="sv-tracer" opacity={0}>
              <circle r={3.2} fill={CYAN} filter={`url(#${id}-tip)`} />
              <circle r={1.3} fill="#ffffff" />
            </g>
          </>
        )}
        <line ref={bind('val')} className="sv-drop" x1={P.x} y1={P.y} x2={valueEnd.x} y2={valueEnd.y} stroke={AMBER} opacity={0} />
        <Flash bind={bind} name="vflash" x={valueEnd.x} y={valueEnd.y} color={AMBER} />
        <circle ref={bind('vdot')} className="sv-dot" cx={valueEnd.x} cy={valueEnd.y} r={0} fill={AMBER} />
        <line ref={bind('radius')} className="sv-radius" x1={cx} y1={cy} x2={cx + R} y2={cy} opacity={0} />
        <circle ref={bind('point')} className="sv-dot" r={0} fill="#ffffff" />
      </svg>
      <SceneLabels labels={labels} video={video} size={size} />
      <Hud kind="unit_circle" color={CYAN} bind={bind} />
    </>
  );
}

/** A curve x(t), y(t), traced by a point with a short bright trail; the end point lands in amber. */
function ParametricScene({ model, spec, size, video }: SceneArgs<'parametric'>) {
  const id = useId().replace(/:/g, '');
  const { lang } = useI18n();
  const { read, pair } = useReadout();
  const format = useTickFormat();
  const [refs, bind] = useRefs();
  const geo = useMemo(() => {
    const xs = model.points.map((p) => p[0]);
    const ys = model.points.map((p) => p[1]);
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const padX = (box.x1 - box.x0) * 0.1 || 1;
    const padY = (box.y1 - box.y0) * 0.1 || 1;
    const inner = { w: size.w - PAD.l - PAD.r, h: size.h - PAD.t - PAD.b };
    const win = equalScale({ x0: box.x0 - padX, x1: box.x1 + padX, y0: box.y0 - padY, y1: box.y1 + padY }, inner.w, inner.h);
    const plot = makePlot(size.w, size.h, win, PAD);
    const axes = axesGeo(plot, format);
    const curve = traceOf([model.points.flatMap(([x, y]) => [plot.px(x), plot.py(y)])]);
    const bounds = { left: plot.px(box.x0), right: plot.px(box.x1), top: plot.py(box.y1), bottom: plot.py(box.y0) };
    return { plot, axes, curve, bounds, d: curve.runs[0]?.d ?? 'M0 0' };
  }, [size, model, format]);
  const paint = useMemo(() => new Painter(), [geo]);
  const { plot, axes } = geo;
  const a = spec.a ?? 0;
  const b = spec.b ?? 2 * Math.PI;
  const last = model.points[model.points.length - 1];

  const obstacles = useMemo<Obstacles>(
    () => ({ lines: [...tracePolylines(geo.curve), ...axes.lines], boxes: [...axes.marks, dotBox(plot.px(last[0]), plot.py(last[1]), 7)] }),
    [geo, axes, plot, last],
  );

  const labels = useMemo<Label[]>(() => {
    const tex = `t=${angleTex(b, lang === 'es')}`;
    const ex = plot.px(last[0]);
    const ey = plot.py(last[1]);
    // Around the end point, wherever the curve is not; when the end is a crossing of the curve
    // (a closed Lissajous figure), outside the figure with a short line back to the point.
    const leader = { x: ex, y: ey };
    const { left, right, top, bottom } = geo.bounds;
    const spots: Spot[] = [
      { x: ex + 9, y: ey - 6, anchor: 'bl' },
      { x: ex - 9, y: ey - 6, anchor: 'br' },
      { x: ex + 9, y: ey + 6, anchor: 'tl' },
      { x: ex - 9, y: ey + 6, anchor: 'tr' },
      { x: right + 14, y: ey, anchor: 'l', leader },
      { x: right + 12, y: ey - 9, anchor: 'bl', leader },
      { x: right + 12, y: ey + 9, anchor: 'tl', leader },
      { x: left - 14, y: ey, anchor: 'r', leader },
      { x: left - 12, y: ey - 9, anchor: 'br', leader },
      { x: right + 12, y: top + 4, anchor: 'tl', leader },
      { x: ex, y: top - 10, anchor: 'b', leader },
      { x: ex, y: bottom + 10, anchor: 't', leader },
    ];
    return [{ key: 'end', tex, color: AMBER, spots, priority: true, at: (tl) => answerTime(tl, 'close', 0, 1) + 200 }];
  }, [plot, geo.bounds, last, b, lang]);

  useFrame(
    video,
    (time, tl) => {
      drawAxes(paint, refs, axes, time, span(tl, 'axes'));
      const total = geo.curve.total || 1;
      const k1 = smooth(progress(time, span(tl, 'trace')));
      const k2 = smooth(progress(time, span(tl, 'trace2')));
      const k = k2 > 0 ? 0.62 + 0.38 * k2 : 0.62 * k1;
      const head = drawTrace(paint, refs, 'curve', geo.curve, k);
      moveTracer(paint, refs.tracer, head);
      const s = total * k;
      const trail = Math.min(s, total * 0.07);
      paint.attr(refs.trail, 'stroke-dasharray', `0 ${num(s - trail)} ${num(trail)} ${num(total + 2)}`);
      paint.attr(refs.trail, 'opacity', head ? 0.9 : 0);
      const at = answerTime(tl, 'close', 0, 1);
      drawPop(paint, refs.end, refs.endFlash, time, at);
      let readout = '';
      if (head) {
        const cum = geo.curve.runs[0]?.cum;
        let lo = 0;
        if (cum) {
          let hi = cum.length - 1;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (cum[mid] < s) lo = mid + 1;
            else hi = mid;
          }
        }
        const point = model.points[Math.min(lo, model.points.length - 1)];
        const t = a + ((b - a) * lo) / Math.max(1, model.points.length - 1);
        readout = `t = ${read(t)}   ${pair(point[0], point[1])}`;
      }
      paint.text(refs.read, readout);
    },
    [geo, labels, paint],
  );

  return (
    <>
      <svg className="sv-svg" width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
        <Defs id={id} plot={plot} />
        <AxesView geo={axes} bind={bind} />
        <g filter={`url(#${id}-glow)`}>
          <TracePaths trace={geo.curve} name="curve" bind={bind} stroke={CYAN} />
        </g>
        <path ref={bind('trail')} className="sv-trail" d={geo.d} opacity={0} />
        <Flash bind={bind} name="endFlash" x={plot.px(last[0])} y={plot.py(last[1])} color={AMBER} />
        <circle ref={bind('end')} className="sv-dot" cx={plot.px(last[0])} cy={plot.py(last[1])} r={0} fill={AMBER} />
        <Tracer id={id} bind={bind} />
      </svg>
      <SceneLabels labels={labels} video={video} size={size} obstacles={obstacles} />
      <Hud kind="parametric" color={CYAN} bind={bind} />
    </>
  );
}

/* ------------------------------------------------------------------------------------------------
 * The scene's frame and the public parts.
 * ---------------------------------------------------------------------------------------------- */

/** Whether the device can draw this picture: its formulas can be read safely. */
export function canDraw(spec: VisualSpec | null | undefined): boolean {
  return !!spec && visualModel(spec) !== null;
}

/** A sentence that says what the picture shows, for screen readers. */
export function useSceneDescription(spec: VisualSpec | null): string {
  const { t, lang } = useI18n();
  return useMemo(() => {
    const model = spec ? visualModel(spec) : null;
    if (!spec || !model) return '';
    const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 3 });
    const show = (v: number) => format.format(v).replace('-', '−');
    switch (model.kind) {
      case 'graph':
        return t('solution.graph', { f: spec.f });
      case 'intersection':
        return t('visual.intersection', { f: spec.f, g: spec.g ?? '' });
      case 'area':
        return t('visual.area', { f: spec.f, a: show(model.a), b: show(model.b) });
      case 'tangent':
        return t('visual.tangent', { f: spec.f, a: show(model.a) });
      case 'unit_circle':
        return t('visual.unitCircle', { f: model.trig });
      case 'parametric':
        return t('visual.parametric', { f: spec.f, g: spec.g ?? '' });
    }
  }, [spec, t, lang]);
}

/**
 * The picture of a solution video, filling its box. It measures itself and draws at that size; it
 * stays hidden until the video's script exists, so nothing shows before it should.
 */
export const SceneView = memo(function SceneView({ spec, video, finalLine }: { spec: VisualSpec; video: VideoHandle; finalLine: string }) {
  const model = useMemo(() => visualModel(spec), [spec]);
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.clientWidth);
      const h = Math.round(el.clientHeight);
      setSize((old) => (old && old.w === w && old.h === h ? old : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(
    () =>
      video.clock.onFrame(() => {
        const el = host.current;
        if (el) el.style.visibility = video.timeline ? '' : 'hidden';
      }),
    [video],
  );

  if (!model) return null;
  const ready = size !== null && size.w > 60 && size.h > 60;
  const args = { spec, size: size ?? { w: 0, h: 0 }, video, finalLine };
  return (
    <div ref={host} className="sv-scene" data-kind={model.kind}>
      {ready && model.kind === 'graph' && <GraphScene model={model} {...args} />}
      {ready && model.kind === 'intersection' && <IntersectionScene model={model} {...args} />}
      {ready && model.kind === 'area' && <AreaScene model={model} {...args} />}
      {ready && model.kind === 'tangent' && <TangentScene model={model} {...args} />}
      {ready && model.kind === 'unit_circle' && <UnitCircleScene model={model} {...args} />}
      {ready && model.kind === 'parametric' && <ParametricScene model={model} {...args} />}
    </div>
  );
});

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * A picture on its own, with its own clock: it plays after `delayMs`, or shows its last frame when
 * `instant` (or when the student asked the system for less motion).
 */
export function MathVisual({ spec, delayMs, instant }: { spec: VisualSpec; delayMs: number; instant: boolean }) {
  const [video] = useState<VideoHandle>(() => ({ clock: new VideoClock(), timeline: null }));
  useLayoutEffect(() => {
    const timeline = buildTimeline({
      title: [],
      steps: [
        { caption: [], formula: [] },
        { caption: [], formula: [{ count: 4, math: true }] },
      ],
      kind: spec.kind,
      hasCheck: false,
    });
    video.timeline = timeline;
    video.clock.setDuration(timeline.total);
    const still = instant || reducedMotion();
    video.clock.seek(still ? timeline.total : 0);
    const timer = still ? 0 : window.setTimeout(() => video.clock.play(), delayMs);
    return () => {
      window.clearTimeout(timer);
      video.clock.stop();
    };
  }, [video, spec.kind, delayMs, instant]);
  return (
    <div className="sv sv-standalone">
      <SceneView spec={spec} video={video} finalLine="" />
    </div>
  );
}
