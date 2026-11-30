import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { splitSolution } from '../core/solution';
import type { VisualKind, VisualSpec } from '../core/types';
import { derivativeStatement } from '../core/visual';
import { explicitAnswers, type SolutionCheck } from '../core/verifier';
import { checkAnswers } from '../core/verify';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { CheckLine } from './Agent';
import { AnswerCheckLine, collectUnits, GlyphWriter, splitStep, tokenize, tokensHtml, type Token, type TokenStyle } from './Board';
import { Icon } from './Icon';
import { MathText } from './MathText';
import './solution-video.css';
import { buildTimeline, formatClock, progress, SCENE_PLANS, VideoClock, type Timeline, type VideoHandle } from './videoClock';
import { canDraw, SceneView, useSceneDescription } from './Visuals';

/*
 * A worked solution as a short video, in the style of the animated math videos: the exercise is
 * written as a title, then each step is written glyph by glyph in the left column, from the top,
 * while the picture on the right is drawn in sync, and the final answer gets an amber box and the
 * device's check stamp. Words and formulas take the colour of what they name on the picture. One
 * clock drives everything, so pausing freezes the writing and the picture together and scrubbing
 * moves both. At the end the whole derivation stays readable. The full text of every step is in the
 * page for screen readers.
 */

const CYAN = '#22d3ee';
const VIOLET = '#a78bfa';
const AMBER = '#fbbf24';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const easeOut = (k: number) => 1 - (1 - k) ** 3;

function subscribeMotion(callback: () => void) {
  const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  query?.addEventListener?.('change', callback);
  return () => query?.removeEventListener?.('change', callback);
}
const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** The math of a formula without spacing, braces or "y =", to see which curve a step talks about. */
const squash = (tex: string) =>
  tex
    .replace(/\\left|\\right|\\[,;:!]|\s|[{}]/g, '')
    .replace(/\\cdot|\\times/g, '*')
    .replace(/−/g, '-')
    .replace(/\*\*/g, '^')
    .replace(/^(?:y|f\(x\)|g\(x\))=/, '');

/** A formula's sides: the TeX between the "=" signs that are not inside a group. Null with no "=". */
export function topLevelSides(tex: string): string[] | null {
  const sides: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < tex.length; i += 1) {
    const c = tex[i];
    if (c === '\\') {
      const command = /^\\([a-zA-Z]+|.)/.exec(tex.slice(i));
      if (command) {
        if (command[1] === 'left') depth += 1;
        else if (command[1] === 'right') depth -= 1;
        i += command[0].length - 1;
      }
      continue;
    }
    if (c === '{' || c === '(' || c === '[') depth += 1;
    else if (c === '}' || c === ')' || c === ']') depth -= 1;
    else if (c === '=' && depth === 0) {
      sides.push(tex.slice(start, i));
      start = i + 1;
    }
  }
  sides.push(tex.slice(start));
  return sides.length > 1 ? sides : null;
}

/**
 * The formula with each side that is a curve on the picture in that curve's colour: in
 * "x² − 2 = 2x + 1" the parabola's side is violet and the line's cyan, as they are drawn; "y = f"
 * is coloured whole, like the curve's own label. Null when no side is on the picture.
 */
export function tintFormula(tex: string, spec: VisualSpec | null): string | null {
  if (!spec || spec.kind === 'unit_circle' || spec.kind === 'parametric') return null;
  const sides = topLevelSides(tex);
  if (!sides) return null;
  const f = squash(spec.f);
  const g = spec.g && spec.kind === 'intersection' ? squash(spec.g) : null;
  const colourOf = (side: string) => {
    const s = squash(side);
    if (s.length < 2) return null;
    return s === f ? CYAN : g && s === g ? VIOLET : null;
  };
  if (sides.length === 2 && /^\s*(?:y|f\(x\)|g\(x\))\s*$/.test(sides[0])) {
    const colour = colourOf(sides[1]);
    return colour ? `\\textcolor{${colour}}{${tex}}` : null;
  }
  let changed = false;
  const out = sides.map((side) => {
    const colour = colourOf(side);
    if (!colour) return side;
    changed = true;
    return `\\textcolor{${colour}}{${side}}`;
  });
  return changed ? out.join('=') : null;
}

/**
 * Words that name something drawn on the picture take its colour, as "secant line" does in the
 * reference. Words for the answers (roots, solutions) only on the final line, where the answers are:
 * earlier, "raíz" may well be a square root.
 */
const ANSWER_WORDS: Partial<Record<VisualKind, RegExp>> = {
  graph: /^(?:ra[ií]z|ra[ií]ces|ceros?|soluci[oó]n|soluciones|roots?|zeros?|solutions?)$/i,
  intersection: /^(?:cortan?|corte|intersecci[oó]n|intersecciones|puntos?|soluci[oó]n|soluciones|meet|intersections?|points?|solutions?)$/i,
};
const WORDS: Record<VisualKind, [RegExp, string][]> = {
  graph: [[/^(?:par[aá]bola|curva|gr[aá]fica|parabola|curve|graph)$/i, CYAN]],
  intersection: [],
  area: [
    [/^(?:[aá]rea|area)$/i, AMBER],
    [/^(?:curva|curve|par[aá]bola|parabola)$/i, CYAN],
    [/^(?:l[ií]mites|limits|bounds)$/i, VIOLET],
  ],
  tangent: [
    [/^(?:secante|secant)$/i, VIOLET],
    [/^(?:pendiente|slope|derivada|derivative)$/i, AMBER],
    [/^(?:curva|curve|par[aá]bola|parabola)$/i, CYAN],
  ],
  unit_circle: [
    [/^(?:seno|sine|altura|height|coseno|cosine)$/i, CYAN],
    [/^(?:[aá]ngulo|angle)$/i, VIOLET],
  ],
  parametric: [[/^(?:curva|curve|lissajous)$/i, CYAN]],
};

function wordColour(word: string, kind: VisualKind, tangentWord: string, final: boolean): string | null {
  const bare = word.replace(/[^\p{L}]/gu, '');
  if (!bare) return null;
  // The tangent is amber when it is the answer, violet when the secant becomes it on the way to f'(x).
  if (kind === 'tangent' && /^(?:tangente|tangent)$/i.test(bare)) return tangentWord;
  if (final && ANSWER_WORDS[kind]?.test(bare)) return AMBER;
  for (const [pattern, colour] of WORDS[kind]) if (pattern.test(bare)) return colour;
  return null;
}

/** The pieces of the final formula that state an answer the device found wrong. */
function wrongPieces(formula: Token[], check: SolutionCheck | null): Set<number> | null {
  if (!check || check.status !== 'mismatch' || check.kind !== 'equation') return null;
  const bad = check.values.filter((v) => !v.ok).map((v) => v.x);
  if (bad.length === 0) return null;
  const out = new Set<number>();
  formula.forEach((token, i) => {
    if (token.kind !== 'math') return;
    const values = explicitAnswers(`$${token.tex}$`);
    if (values.some((x) => bad.some((b) => Math.abs(b - x) <= Math.max(0.006, 0.002 * Math.abs(b))))) out.add(i);
  });
  return out.size > 0 ? out : null;
}

/** A title fits on one or two lines: a long statement is cut at a word, never inside math. */
function shortTitle(tokens: Token[]): Token[] {
  const out: Token[] = [];
  let length = 0;
  for (const token of tokens) {
    length += token.kind === 'math' ? Math.min(40, token.tex.length * 0.6) : token.text.length + 1;
    if (length > 96 && out.length > 0) {
      out.push({ kind: 'word', text: '…', space: false });
      break;
    }
    out.push(token);
  }
  return out;
}

export interface ColumnLayout {
  /** The height the column may show: its max-height when it has one, otherwise its own height. */
  room: number;
  tops: number[];
  bottoms: number[];
  /** The height of everything written, padding included. */
  contentH: number;
}

interface Layout extends ColumnLayout {
  box: { x: number; y: number; w: number; h: number } | null;
}

/** Where each step sits in the column, and the tight box around the glyphs of the final answer. */
function measure(col: HTMLElement, content: HTMLElement, items: HTMLElement[]): Layout {
  const tops = items.map((el) => el.offsetTop);
  const bottoms = items.map((el) => el.offsetTop + el.offsetHeight);
  const max = parseFloat(getComputedStyle(col).maxHeight);
  const room = Number.isFinite(max) ? max : col.clientHeight;
  const last = items[items.length - 1];
  const row = last?.querySelector('.sv-eq') ?? last?.querySelector('.sv-cap');
  let box: Layout['box'] = null;
  if (row) {
    const base = content.getBoundingClientRect();
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const glyph of row.querySelectorAll('.sv-g, .frac-line, svg')) {
      if (glyph.closest('.sv-n')) continue;
      const rect = glyph.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      left = Math.min(left, rect.left);
      top = Math.min(top, rect.top);
      right = Math.max(right, rect.right);
      bottom = Math.max(bottom, rect.bottom);
    }
    if (left < right) box = { x: left - base.left, y: top - base.top, w: right - left, h: bottom - top };
  }
  return { room, tops, bottoms, contentH: Math.max(content.offsetHeight, bottoms[bottoms.length - 1] ?? 0), box };
}

/**
 * How far the column has scrolled while step i is written. The derivation starts at the top, under
 * the title, as in the reference videos, and stays there while it fits; when it does not, it moves
 * up to show the step being written, like a teleprompter: just enough, or a little more when that
 * puts the top edge between two steps, so no line is left cut in half.
 */
export function scrollTargets({ room, tops, bottoms, contentH }: Pick<ColumnLayout, 'room' | 'tops' | 'bottoms' | 'contentH'>): number[] {
  if (contentH <= room + 0.5) return bottoms.map(() => 0);
  const most = contentH - room;
  const last = bottoms.length - 1;
  return bottoms.map((bottom, i) => {
    const least = Math.max(0, (i === last ? contentH : bottom + 8) - room);
    if (least <= 0) return 0;
    const between = tops
      .slice(0, i + 1)
      .map((top) => top - 6)
      .find((edge) => edge >= least);
    const offset = between !== undefined && between - least <= room * 0.3 ? between : least;
    return Math.min(most, offset);
  });
}

/** Writes a style, an attribute or a text only when it changes. */
class Styler {
  private readonly memo = new WeakMap<Element, Map<string, string>>();
  set(el: Element | null | undefined, prop: string, value: string): void {
    if (!el) return;
    let seen = this.memo.get(el);
    if (!seen) {
      seen = new Map();
      this.memo.set(el, seen);
    }
    if (seen.get(prop) === value) return;
    seen.set(prop, value);
    if (prop === 'text') el.textContent = value;
    else if (prop.startsWith('@')) el.setAttribute(prop.slice(1), value);
    else if (prop.startsWith('.')) el.classList.toggle(prop.slice(1), value === '1');
    else (el as HTMLElement).style.setProperty(prop, value);
  }
}

/** Lets a run of math wrap only when it cannot fit on one line. */
function fitWrap(el: Element | null): void {
  if (!(el instanceof HTMLElement)) return;
  el.classList.remove('sv-wrap');
  if (el.scrollWidth > el.clientWidth + 1) el.classList.add('sv-wrap');
}

export interface SolutionVideoProps {
  /** The exercise, written as the video's title. May contain $math$. */
  title: string;
  /** One line per step. */
  lines: string[];
  spec: VisualSpec | null;
  check: SolutionCheck | null;
  /** Older solutions: the function whose answers this device checks, when there is no saved check. */
  legacyPlot?: string | null;
  repaired?: boolean;
  /** 'visible' plays once the video scrolls into view; 'mount' plays at once; 'none' waits for the student. */
  autoplay?: 'visible' | 'mount' | 'none';
  /** The home example: no "show all", and `onEnded` moves on to the next example. */
  demo?: boolean;
  /** Called when a video that was playing reaches its end. */
  onEnded?: () => void;
  /** Called when the video starts playing. */
  onPlay?: () => void;
  /** Opens the video at this time, in milliseconds (a still frame for reviews and thumbnails). */
  startAt?: number;
  /** While true, the video is stopped on its first frame (the home examples waiting their turn). */
  rewind?: boolean;
}

/**
 * The solution video: the stage, the slim controls under it, and the full text for screen readers.
 * For recordings, the section carries `data-duration` (milliseconds) and `data-state` (playing,
 * paused or ended), and fires a bubbling `sv-ended` event when playback reaches the end.
 */
export function SolutionVideo({
  title,
  lines,
  spec,
  check,
  legacyPlot = null,
  repaired = false,
  autoplay = 'visible',
  demo = false,
  onEnded,
  onPlay,
  startAt,
  rewind = false,
}: SolutionVideoProps) {
  const { t } = useI18n();
  const [video] = useState<VideoHandle>(() => ({ clock: new VideoClock(), timeline: null }));
  const clock = video.clock;
  const state = useSyncExternalStore(clock.subscribe, clock.getSnapshot);
  const reduced = useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => false);
  const drawable = useMemo(() => canDraw(spec), [spec]);
  const kind = drawable && spec ? spec.kind : null;
  const description = useSceneDescription(drawable ? spec : null);
  const [meta, setMeta] = useState<{ total: number; marks: number[] }>({ total: 0, marks: [] });

  const steps = useMemo(() => lines.map(splitStep), [lines]);
  const last = steps.length - 1;
  const finalLine = lines[last] ?? '';
  const mismatch = check?.status === 'mismatch';
  const hasCheck = !!check || !!legacyPlot;
  const titleHtml = useMemo(() => tokensHtml(shortTitle(tokenize(title))), [title]);
  const wrong = useMemo(() => (last >= 0 ? wrongPieces(steps[last].formula, check) : null), [steps, last, check]);
  // A wrong answer is written in rose; when the device can tell which piece is wrong, only that piece.
  const allStatedHold = check?.kind === 'equation' && check.values.length > 0 && check.values.every((v) => v.ok);
  const missWhole = mismatch && !wrong && !allStatedHold;
  const rows = useMemo(() => {
    const tangentWord = derivativeStatement(finalLine) ? VIOLET : AMBER;
    const wordsOf = (final: boolean) => (token: Token): TokenStyle | null => {
      if (!kind || token.kind !== 'word') return null;
      const colour = wordColour(token.text, kind, tangentWord, final);
      return colour ? { color: colour } : null;
    };
    return steps.map((step, i) => {
      const number = `<span class="sv-n">${i + 1}</span>`;
      const words = wordsOf(i === last);
      const cap = step.caption.length > 0 ? `${number} ${tokensHtml(step.caption, false, words)}` : '';
      const style =
        i === last
          ? (token: Token, k: number): TokenStyle | null => (wrong?.has(k) ? { className: 'sv-bad' } : words(token))
          : (token: Token): TokenStyle | null => {
              if (token.kind !== 'math') return words(token);
              const tex = drawable ? tintFormula(token.tex, spec) : null;
              return tex ? { tex } : null;
            };
      const eq = step.formula.length > 0 ? `${cap ? '' : `${number} `}${tokensHtml(step.formula, true, style)}` : '';
      return { cap, eq };
    });
  }, [steps, last, spec, drawable, kind, wrong, finalLine]);
  const contentKey = useMemo(() => [titleHtml, ...rows.map((row) => `${row.cap}\u0001${row.eq}`)].join('\u0002'), [titleHtml, rows]);

  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const col = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const boxSvg = useRef<SVGSVGElement>(null);
  const boxRect = useRef<SVGRectElement>(null);
  const badge = useRef<HTMLSpanElement>(null);
  const stamp = useRef<HTMLDivElement>(null);
  const kindRef = useRef<HTMLSpanElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const seek = useRef<HTMLInputElement>(null);
  const timeText = useRef<HTMLSpanElement>(null);
  const stepText = useRef<HTMLSpanElement>(null);
  const dragging = useRef(false);
  const translate = useRef(t);
  translate.current = t;

  // The script: count the glyphs, time everything, and paint every frame from the clock.
  useLayoutEffect(() => {
    const rootEl = root.current;
    const colEl = col.current;
    const contentEl = content.current;
    const titleEl = titleRef.current;
    if (!rootEl || !colEl || !contentEl || !titleEl) return;
    const titleSet = collectUnits(titleEl);
    const items = [...contentEl.querySelectorAll<HTMLElement>('.sv-step')];
    const sets = items.map((li) => ({ cap: collectUnits(li.querySelector('.sv-cap')), eq: collectUnits(li.querySelector('.sv-eq')) }));
    const timeline: Timeline = buildTimeline({
      title: titleSet.units,
      steps: sets.map((set) => ({ caption: set.cap.units, formula: set.eq.units })),
      kind,
      hasCheck,
    });
    const writer = new GlyphWriter();
    writer.add(titleSet.glyphs, timeline.title.times, timeline.title.dur);
    sets.forEach((set, i) => {
      writer.add(set.cap.glyphs, timeline.steps[i].caption.times, timeline.steps[i].caption.dur);
      writer.add(set.eq.glyphs, timeline.steps[i].formula.times, timeline.steps[i].formula.dur);
    });
    video.timeline = timeline;
    clock.setDuration(timeline.total);
    if (startAt !== undefined && !clock.playing) clock.seek(Math.min(startAt, timeline.total));
    else if (prefersReducedMotion() && !clock.playing) clock.seek(timeline.total);
    setMeta((old) => {
      const marks = timeline.steps.map((step) => step.start / timeline.total);
      return old.total === timeline.total && old.marks.join() === marks.join() ? old : { total: timeline.total, marks };
    });
    const intro: [number, number] = kind ? (timeline.phases[SCENE_PLANS[kind].intro[0].name] ?? [0, 1]) : [0, 1];

    const fit = () => {
      fitWrap(titleEl);
      items.forEach((li) => fitWrap(li.querySelector('.sv-eq')));
    };
    fit();
    let layout = measure(colEl, contentEl, items);
    const styler = new Styler();
    const n = items.length;
    let shownStep = -1;
    let wasDone = false;
    let lastSeekWrite = -Infinity;

    const paintBox = () => {
      const box = layout.box;
      const svg = boxSvg.current;
      if (!svg || !box) return;
      const padX = 8;
      const padY = 5;
      const w = box.w + padX * 2;
      const h = box.h + padY * 2;
      svg.style.left = `${box.x - padX - 1}px`;
      svg.style.top = `${box.y - padY - 1}px`;
      svg.setAttribute('width', String(Math.ceil(w + 2)));
      svg.setAttribute('height', String(Math.ceil(h + 2)));
      const rect = boxRect.current;
      if (rect) {
        rect.setAttribute('width', String(w));
        rect.setAttribute('height', String(h));
      }
      if (badge.current) {
        // The check stamp sits beside the boxed answer; on its corner when the line is too long.
        const right = box.x - padX + w;
        const beside = right + 30 < contentEl.clientWidth;
        badge.current.style.left = `${beside ? right + 16 : right}px`;
        badge.current.style.top = `${beside ? box.y - padY + h / 2 : box.y - padY}px`;
      }
    };
    paintBox();

    let targets = scrollTargets(layout);
    const frame = (time: number) => {
      writer.render(time);
      const total = timeline.total;
      // At the end the whole derivation stays readable: it grows on a phone, and scrolls in a wide board.
      const done = time >= total - 0.5;
      styler.set(rootEl, '.sv-done', done ? '1' : '0');
      let offset = targets[0] ?? 0;
      for (let i = 1; i < n; i += 1) {
        const k = smooth(clamp01((time - (timeline.steps[i].start - 320)) / 680));
        if (k <= 0) break;
        offset = targets[i - 1] + (targets[i] - targets[i - 1]) * k;
      }
      if (done !== wasDone) {
        wasDone = done;
        colEl.scrollTop = done ? (targets[n - 1] ?? 0) : 0;
      }
      styler.set(contentEl, 'transform', done ? 'none' : `translate3d(0, ${(-offset).toFixed(1)}px, 0)`);
      // The step being written is bright, the ones before it step back, and a step leaving the top fades out.
      items.forEach((el, i) => {
        if (done) {
          styler.set(el, 'opacity', '1');
          return;
        }
        const next = timeline.steps[i + 1];
        const dim = next && i < n - 1 ? smooth(clamp01((time - next.start) / 450)) : 0;
        const height = Math.max(10, (layout.bottoms[i] - layout.tops[i]) * 0.35);
        const leaving = offset > 0 ? clamp01((offset - layout.tops[i]) / height) : 0;
        styler.set(el, 'opacity', ((1 - 0.45 * dim) * (1 - leaving)).toFixed(3));
      });
      // The answer's box, drawn around it like Manim's SurroundingRectangle, then the check stamp.
      const box = layout.box;
      const kb = smooth(progress(time, timeline.box));
      if (box && boxRect.current) {
        const perimeter = 2 * (box.w + box.h + 28);
        styler.set(boxRect.current, '@stroke-dasharray', `${perimeter.toFixed(1)} ${(perimeter + 4).toFixed(1)}`);
        styler.set(boxRect.current, '@stroke-dashoffset', (perimeter * (1 - kb)).toFixed(1));
        styler.set(boxSvg.current, 'opacity', kb > 0 ? '1' : '0');
      }
      const ks = progress(time, timeline.stamp);
      styler.set(badge.current, 'transform', `translate(-50%, -50%) scale(${smooth(ks).toFixed(3)})`);
      styler.set(stamp.current, 'opacity', easeOut(ks).toFixed(3));
      styler.set(stamp.current, 'transform', `translateY(${((1 - easeOut(ks)) * 8).toFixed(1)}px)`);
      // The scene's name, in the board's corner, comes in with the axes.
      styler.set(kindRef.current, 'opacity', smooth(progress(time, intro)).toFixed(3));
      // The controls.
      const at = total > 0 ? time / total : 0;
      styler.set(fill.current, 'transform', `scaleX(${at.toFixed(4)})`);
      styler.set(knob.current, 'transform', `translateX(${(at * 100).toFixed(2)}%)`);
      styler.set(timeText.current, 'text', formatClock(time));
      // The slider's own value is written sparingly (it costs a style pass), and never while it is dragged.
      const input = seek.current;
      if (input && !dragging.current && (Math.abs(time - lastSeekWrite) >= 250 || !clock.playing)) {
        lastSeekWrite = time;
        input.value = String(Math.round(time));
      }
      styler.set(input, '@aria-valuetext', translate.current('video.time', { a: formatClock(time), b: formatClock(total) }));
      let current = 0;
      timeline.steps.forEach((step, i) => {
        if (time >= step.start - 1) current = i;
      });
      if (current !== shownStep) {
        shownStep = current;
        styler.set(stepText.current, 'text', translate.current('video.step', { n: current + 1, total: n }));
      }
    };

    const relayout = () => {
      fit();
      layout = measure(colEl, contentEl, items);
      targets = scrollTargets(layout);
      paintBox();
      if (wasDone) colEl.scrollTop = targets[n - 1] ?? 0;
      clock.refresh();
    };
    // Laid out again on the next frame, outside the observer's callback, so a change it makes
    // (a title that now wraps) is simply seen on the next round.
    let pending = 0;
    const schedule = () => {
      if (!pending) {
        pending = requestAnimationFrame(() => {
          pending = 0;
          relayout();
        });
      }
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(colEl);
    observer.observe(contentEl);
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) relayout();
    });
    clock.refresh();
    const off = clock.onFrame(frame);
    return () => {
      alive = false;
      cancelAnimationFrame(pending);
      off();
      observer.disconnect();
      video.timeline = null;
    };
  }, [contentKey, kind, hasCheck, video, clock]);

  // Plays when it comes into view, pauses when it leaves, and picks up again when it comes back.
  useEffect(() => {
    if (reduced || autoplay === 'none' || rewind) return;
    const el = stage.current;
    if (autoplay === 'mount' || !el || typeof IntersectionObserver === 'undefined') {
      clock.play();
      return () => clock.stop();
    }
    let started = false;
    let held = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.intersectionRatio >= 0.35) {
          if (!started) {
            started = true;
            clock.play();
          } else if (held) {
            held = false;
            clock.play();
          }
        } else if (!entry.isIntersecting && clock.playing) {
          held = true;
          clock.pause();
        }
      },
      { threshold: [0, 0.35] },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      clock.stop();
    };
  }, [clock, autoplay, reduced, rewind, contentKey]);

  // A home example waiting its turn is stopped on its first frame, ready to play from the start.
  useEffect(() => {
    if (!rewind) return;
    clock.stop();
    clock.seek(0);
  }, [rewind, clock]);

  // The end of a video that was playing (not a jump to the end) tells the home example to move on.
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (state.playing) {
      if (!wasPlaying.current) onPlay?.();
      wasPlaying.current = true;
    } else if (state.ended && wasPlaying.current) {
      wasPlaying.current = false;
      root.current?.dispatchEvent(new CustomEvent('sv-ended', { bubbles: true, detail: { duration: clock.duration } }));
      onEnded?.();
    } else wasPlaying.current = false;
  }, [state, onEnded, onPlay, clock]);

  const resume = useRef(false);
  const toggle = () => clock.toggle();
  const replay = () => {
    clock.seek(0);
    clock.play();
  };
  const showAll = () => {
    if (clock.ended) return;
    clock.pause();
    clock.seek(clock.duration);
  };
  const onStageClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('a, button, .sv-stamp')) return;
    root.current?.focus({ preventScroll: true });
    // A tap on a step plays the video again from that step; anywhere else plays or pauses.
    const step = target.closest('.sv-step');
    const timeline = video.timeline;
    if (step && timeline) {
      const index = [...(step.parentElement?.children ?? [])].indexOf(step);
      const start = timeline.steps[index]?.start;
      // Only a step already on the board: the space of one not written yet is still empty.
      if (start !== undefined && clock.time >= start) {
        clock.seek(Math.max(0, start - 150));
        clock.play();
        return;
      }
    }
    toggle();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('button')) return;
    const onSlider = target === seek.current;
    const jump = (ms: number) => {
      event.preventDefault();
      clock.seek(clock.time + ms);
    };
    switch (event.key) {
      case ' ':
      case 'k':
      case 'K':
        event.preventDefault();
        toggle();
        break;
      case 'ArrowRight':
        jump(2000);
        break;
      case 'ArrowLeft':
        jump(-2000);
        break;
      case 'ArrowUp':
        if (onSlider) jump(2000);
        break;
      case 'ArrowDown':
        if (onSlider) jump(-2000);
        break;
      case 'PageUp':
        if (onSlider) jump(10000);
        break;
      case 'PageDown':
        if (onSlider) jump(-10000);
        break;
      case 'Home':
        event.preventDefault();
        clock.seek(0);
        break;
      case 'End':
        event.preventDefault();
        showAll();
        break;
    }
  };

  const stageClass = ['sv-stage', drawable ? '' : 'sv-noscene', hasCheck ? 'sv-has-stamp' : ''].filter(Boolean).join(' ');
  const playback = state.playing ? 'playing' : state.ended ? 'ended' : 'paused';
  return (
    <section
      ref={root}
      className={demo ? 'sv sv-demo' : 'sv'}
      aria-label={t('video.player')}
      aria-keyshortcuts="Space K ArrowLeft ArrowRight Home End"
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-duration={Math.round(meta.total)}
      data-state={playback}
    >
      {/* The solution as text comes first for screen readers; the drawing repeats it. */}
      <div className="sr-only">
        <MathText text={title} />
        <ol>
          {lines.map((line, i) => (
            <li key={i}>
              <MathText text={line} />
            </li>
          ))}
        </ol>
        {description && <p>{description}</p>}
      </div>
      <div ref={stage} className={stageClass} onClick={onStageClick}>
        <i className="sv-corner sv-corner-tl" aria-hidden="true" />
        <i className="sv-corner sv-corner-tr" aria-hidden="true" />
        <i className="sv-corner sv-corner-bl" aria-hidden="true" />
        <i className="sv-corner sv-corner-br" aria-hidden="true" />
        {kind && (
          <span ref={kindRef} className="sv-kind" aria-hidden="true" style={{ opacity: 0 }}>
            <i />
            {t(`scene.${kind}` as MessageKey)}
          </span>
        )}
        <div ref={titleRef} className="sv-title" aria-hidden="true" dangerouslySetInnerHTML={{ __html: titleHtml }} />
        <div ref={col} className="sv-col" aria-hidden="true">
          <div ref={content} className="sv-lines">
            <ol className="sv-steps">
              {rows.map((row, i) => (
                <li
                  key={i}
                  className={['sv-step', i === last ? 'sv-final' : '', row.eq ? '' : 'sv-textonly', i === last && missWhole ? 'sv-miss' : ''].filter(Boolean).join(' ')}
                >
                  {row.cap && <div className="sv-cap" dangerouslySetInnerHTML={{ __html: row.cap }} />}
                  {row.eq && <div className="sv-eq" dangerouslySetInnerHTML={{ __html: row.eq }} />}
                </li>
              ))}
            </ol>
            <svg ref={boxSvg} className={mismatch ? 'sv-box sv-box-miss' : 'sv-box'} width="0" height="0" aria-hidden="true">
              <rect ref={boxRect} x="1" y="1" rx="5" ry="5" />
            </svg>
            {hasCheck && (
              <span ref={badge} className={mismatch ? 'sv-badge sv-badge-miss' : 'sv-badge'} aria-hidden="true">
                {mismatch ? '!' : '✓'}
              </span>
            )}
          </div>
        </div>
        {drawable && spec && (
          <div className="sv-scene-cell" aria-hidden="true">
            <SceneView spec={spec} video={video} finalLine={finalLine} />
          </div>
        )}
        {hasCheck && (
          <div ref={stamp} className="sv-stamp">
            {check ? <CheckLine check={check} repaired={repaired} /> : legacyPlot && <AnswerCheckLine plot={legacyPlot} finalLine={finalLine} />}
          </div>
        )}
      </div>
      <div className="sv-bar">
        <button type="button" className="sv-btn sv-play" onClick={toggle} aria-label={state.playing ? t('video.pause') : t('video.play')}>
          {state.playing ? (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
              <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4.5 2.8v10.4a.6.6 0 0 0 .9.5l8.3-5.2a.6.6 0 0 0 0-1L5.4 2.3a.6.6 0 0 0-.9.5Z" fill="currentColor" />
            </svg>
          )}
        </button>
        <span className="sv-track">
          <span className="sv-rail" aria-hidden="true" />
          {meta.marks.slice(1).map((mark, i) => (
            <span key={i} className="sv-mark" style={{ left: `${(mark * 100).toFixed(2)}%` }} aria-hidden="true" />
          ))}
          <span ref={fill} className="sv-fill" aria-hidden="true" />
          {/* The knob rides a full-width layer moved by a transform, so playing never triggers layout. */}
          <span ref={knob} className="sv-knob-layer" aria-hidden="true">
            <span className="sv-knob" />
          </span>
          <input
            ref={seek}
            className="sv-seek"
            type="range"
            min={0}
            max={Math.max(1, Math.round(meta.total))}
            step={250}
            defaultValue={0}
            aria-label={t('video.seek')}
            onChange={(event) => clock.seek(Number(event.currentTarget.value))}
            onPointerDown={() => {
              dragging.current = true;
              resume.current = clock.playing;
              clock.pause();
            }}
            onPointerUp={() => {
              dragging.current = false;
              if (resume.current) clock.play();
              resume.current = false;
            }}
            onPointerCancel={() => {
              dragging.current = false;
            }}
            onLostPointerCapture={() => {
              dragging.current = false;
            }}
          />
        </span>
        <span className="sv-time" aria-hidden="true">
          <span ref={timeText}>0:00</span>
          <span className="sv-time-total"> / {formatClock(meta.total)}</span>
        </span>
        <span ref={stepText} className="sv-stepno" aria-hidden="true" />
        <button type="button" className="sv-btn" onClick={replay} aria-label={t('solution.replay')} title={t('solution.replay')}>
          <Icon name="replay" size={17} />
        </button>
        {!demo && (
          // Stays focusable at the end, so the keyboard never drops to the page.
          <button type="button" className="sv-btn sv-all" onClick={showAll} aria-disabled={state.ended} aria-label={t('video.end')} title={t('video.end')}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 3.2v9.6a.5.5 0 0 0 .8.4l6.4-4.8a.5.5 0 0 0 0-.8L3.3 2.8a.5.5 0 0 0-.8.4Z" fill="currentColor" />
              <rect x="11" y="2.6" width="2.4" height="10.8" rx="0.8" fill="currentColor" />
            </svg>
            <span className="sv-all-text">{t('video.end')}</span>
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * A worked solution. When it has steps, it plays as a video; a single sentence plays as a one-step
 * video when there is a picture or a check to show with it, and is plain text otherwise.
 */
export const SolutionSteps = memo(function SolutionSteps({
  text,
  plot = null,
  visual = null,
  check,
  repaired = false,
  title,
}: {
  text: string;
  plot?: string | null;
  /** The picture the solver chose; older solutions only have `plot`. */
  visual?: VisualSpec | null;
  /** The device's check; undefined on older solutions, which are checked here from `plot`. */
  check?: SolutionCheck | null;
  repaired?: boolean;
  /** The exercise statement, written as the video's title. */
  title?: string;
}) {
  const { t } = useI18n();
  const lines = useMemo(() => {
    const steps = splitSolution(text).map((line) => line.text);
    if (steps.length > 0) return steps;
    const single = text.replace(/\s*\n\s*/g, ' ').trim();
    return single ? [single] : [];
  }, [text]);
  // By value: a saved note read again gives a new object with the same picture, which must not redraw it.
  const spec = useMemo<VisualSpec | null>(
    () => (visual ? { kind: visual.kind, f: visual.f, g: visual.g, a: visual.a, b: visual.b } : plot ? { kind: 'graph', f: plot } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visual?.kind, visual?.f, visual?.g, visual?.a, visual?.b, plot],
  );
  const finalLine = lines[lines.length - 1] ?? '';
  // Older solutions have no saved check: when the plot confirms every answer, this device says so.
  const legacy = useMemo(() => (check === undefined && plot && checkAnswers(plot, finalLine) ? plot : null), [check, plot, finalLine]);
  const playable = lines.length >= 2 || (lines.length === 1 && (canDraw(spec) || !!check || !!legacy));
  if (!playable) return <MathText text={text} />;
  return (
    <SolutionVideo
      title={title?.trim() || t('solution.label')}
      lines={lines}
      spec={spec}
      check={check ?? null}
      legacyPlot={legacy}
      repaired={repaired}
    />
  );
});
