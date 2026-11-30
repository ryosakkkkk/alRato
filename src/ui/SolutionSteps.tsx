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
import type { VisualSpec } from '../core/types';
import type { SolutionCheck } from '../core/verifier';
import { checkAnswers } from '../core/verify';
import { useI18n } from '../i18n';
import { CheckLine } from './Agent';
import { AnswerCheckLine, collectUnits, GlyphWriter, splitStep, tokenize, tokensHtml, type Token } from './Board';
import { Icon } from './Icon';
import { MathText } from './MathText';
import './solution-video.css';
import { buildTimeline, formatClock, progress, VideoClock, type Timeline, type VideoHandle } from './videoClock';
import { canDraw, SceneView, useSceneDescription } from './Visuals';

/*
 * A worked solution as a short video, in the style of the animated math videos: the exercise is
 * written as a title, then each step is written glyph by glyph on the left while the picture on the
 * right is drawn in sync, and the final answer gets an amber box and the device's check stamp. One
 * clock drives everything, so pausing freezes the writing and the picture together and scrubbing
 * moves both. The full text of every step stays in the page for screen readers.
 */

const CYAN = '#22d3ee';
const VIOLET = '#a78bfa';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const easeOut = (k: number) => 1 - (1 - k) ** 3;
const backOut = (k: number) => 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2;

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

/** Whether `expr` appears in `math` as a whole side of an equation, not as the start of a longer one. */
function containsExpression(math: string, expr: string): boolean {
  if (expr.length < 2) return false;
  for (let at = math.indexOf(expr); at >= 0; at = math.indexOf(expr, at + 1)) {
    const before = at === 0 ? '' : math[at - 1];
    const after = math[at + expr.length] ?? '';
    if (/^$|[=(,; ]/.test(before) && /^$|[=),; \\]/.test(after)) return true;
  }
  return false;
}

/** A step whose formula is the curve on the picture is written in that curve's colour. */
function tintOf(formula: Token[], spec: VisualSpec | null): string | null {
  if (!spec || spec.kind === 'unit_circle' || spec.kind === 'parametric') return null;
  const math = formula
    .filter((token) => token.kind === 'math')
    .map((token) => (token.kind === 'math' ? squash(token.tex) : ''))
    .join(' ');
  if (!math) return null;
  const hasF = containsExpression(math, squash(spec.f));
  const hasG = spec.g ? containsExpression(math, squash(spec.g)) : false;
  if (hasF && !hasG) return CYAN;
  if (hasG && !hasF) return spec.kind === 'intersection' ? VIOLET : null;
  return null;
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

interface Layout {
  colH: number;
  tops: number[];
  bottoms: number[];
  contentH: number;
  box: { x: number; y: number; w: number; h: number } | null;
}

/** Where each step sits in the column, and the tight box around the glyphs of the final answer. */
function measure(col: HTMLElement, content: HTMLElement, items: HTMLElement[]): Layout {
  const tops = items.map((el) => el.offsetTop);
  const bottoms = items.map((el) => el.offsetTop + el.offsetHeight);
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
  return { colH: col.clientHeight, tops, bottoms, contentH: bottoms[bottoms.length - 1] ?? 0, box };
}

/**
 * How far the column has scrolled when step i is being written: just enough for whole steps, the
 * oldest ones leaving at the top, like a teleprompter. Negative when everything fits: then the
 * derivation is centred in its column.
 */
function scrollTargets(layout: Layout): number[] {
  const { colH, tops, bottoms, contentH } = layout;
  const n = bottoms.length;
  if (contentH + 18 <= colH) return bottoms.map(() => -Math.max(0, (colH - contentH) / 2));
  return bottoms.map((bottom, i) => {
    const need = bottom + (i === n - 1 ? 16 : 8);
    for (let j = 0; j <= i; j += 1) if (need - tops[j] <= colH) return Math.max(0, tops[j] - 2);
    return Math.max(0, need - colH);
  });
}

/** Writes a style or a text only when it changes. */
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
    else (el as HTMLElement).style.setProperty(prop, value);
  }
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
}

/** The solution video: the stage, the slim controls under it, and the full text for screen readers. */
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
}: SolutionVideoProps) {
  const { t } = useI18n();
  const [video] = useState<VideoHandle>(() => ({ clock: new VideoClock(), timeline: null }));
  const clock = video.clock;
  const state = useSyncExternalStore(clock.subscribe, clock.getSnapshot);
  const reduced = useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => false);
  const drawable = useMemo(() => canDraw(spec), [spec]);
  const description = useSceneDescription(drawable ? spec : null);
  const [meta, setMeta] = useState<{ total: number; marks: number[] }>({ total: 0, marks: [] });

  const steps = useMemo(() => lines.map(splitStep), [lines]);
  const last = steps.length - 1;
  const finalLine = lines[last] ?? '';
  const mismatch = check?.status === 'mismatch';
  const hasCheck = !!check || !!legacyPlot;
  const titleHtml = useMemo(() => tokensHtml(shortTitle(tokenize(title))), [title]);
  const rows = useMemo(
    () =>
      steps.map((step, i) => {
        const number = `<span class="sv-n">${i + 1}</span>`;
        const cap = step.caption.length > 0 ? `${number} ${tokensHtml(step.caption, false)}` : '';
        const eq = step.formula.length > 0 ? `${cap ? '' : `${number} `}${tokensHtml(step.formula, true)}` : '';
        return { cap, eq, tint: i < last ? tintOf(step.formula, spec) : null };
      }),
    [steps, last, spec],
  );
  const contentKey = useMemo(() => [titleHtml, ...rows.map((row) => `${row.cap}\u0001${row.eq}\u0001${row.tint}`)].join('\u0002'), [titleHtml, rows]);

  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const col = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const boxSvg = useRef<SVGSVGElement>(null);
  const boxRect = useRef<SVGRectElement>(null);
  const badge = useRef<HTMLSpanElement>(null);
  const stamp = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLSpanElement>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const seek = useRef<HTMLInputElement>(null);
  const timeText = useRef<HTMLSpanElement>(null);
  const stepText = useRef<HTMLSpanElement>(null);
  const live = useRef<HTMLParagraphElement>(null);
  const translate = useRef(t);
  translate.current = t;

  // The script: count the glyphs, time everything, and paint every frame from the clock.
  useLayoutEffect(() => {
    const colEl = col.current;
    const contentEl = content.current;
    const titleEl = titleRef.current;
    if (!colEl || !contentEl || !titleEl) return;
    const titleSet = collectUnits(titleEl);
    const items = [...contentEl.querySelectorAll<HTMLElement>('.sv-step')];
    const sets = items.map((li) => ({ cap: collectUnits(li.querySelector('.sv-cap')), eq: collectUnits(li.querySelector('.sv-eq')) }));
    const timeline: Timeline = buildTimeline({
      title: titleSet.units,
      steps: sets.map((set) => ({ caption: set.cap.units, formula: set.eq.units })),
      kind: drawable && spec ? spec.kind : null,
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

    let layout = measure(colEl, contentEl, items);
    const styler = new Styler();
    const n = items.length;
    let shownStep = -1;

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
      // The teleprompter: when the steps do not fit, older ones slide up as new ones arrive.
      let offset = targets[0] ?? 0;
      for (let i = 1; i < n; i += 1) {
        const k = smooth(clamp01((time - (timeline.steps[i].start - 320)) / 680));
        if (k <= 0) break;
        offset = targets[i - 1] + (targets[i] - targets[i - 1]) * k;
      }
      styler.set(contentEl, 'transform', `translate3d(0, ${(-offset).toFixed(1)}px, 0)`);
      // The step being written is bright, the ones before it step back, and a step leaving the top fades out.
      items.forEach((el, i) => {
        const next = timeline.steps[i + 1];
        const dim = next && i < n - 1 ? smooth(clamp01((time - next.start) / 450)) : 0;
        const leaving = offset > 0 ? clamp01((offset - layout.tops[i] + 2) / 22) : 0;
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
      styler.set(badge.current, 'transform', `translate(-50%, -50%) scale(${(ks > 0 ? backOut(ks) : 0).toFixed(3)})`);
      styler.set(stamp.current, 'opacity', easeOut(ks).toFixed(3));
      styler.set(stamp.current, 'transform', `translateY(${((1 - easeOut(ks)) * 8).toFixed(1)}px)`);
      // The controls.
      const total = timeline.total;
      const at = total > 0 ? time / total : 0;
      styler.set(fill.current, 'transform', `scaleX(${at.toFixed(4)})`);
      styler.set(knob.current, 'transform', `translateX(${(at * 100).toFixed(2)}%)`);
      const clockText = `${formatClock(time)} / ${formatClock(total)}`;
      styler.set(timeText.current, 'text', clockText);
      if (seek.current && document.activeElement !== seek.current) seek.current.value = String(Math.round(time));
      styler.set(seek.current, '@aria-valuetext', translate.current('video.time', { a: formatClock(time), b: formatClock(total) }));
      let current = 0;
      timeline.steps.forEach((step, i) => {
        if (time >= step.start - 1) current = i;
      });
      if (current !== shownStep) {
        shownStep = current;
        const label = translate.current('video.step', { n: current + 1, total: n });
        styler.set(stepText.current, 'text', label);
        if (clock.playing && live.current) live.current.textContent = label;
      }
    };

    const relayout = () => {
      layout = measure(colEl, contentEl, items);
      targets = scrollTargets(layout);
      paintBox();
      clock.refresh();
    };
    const observer = new ResizeObserver(relayout);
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
      off();
      observer.disconnect();
      video.timeline = null;
    };
    // `spec` only matters through `drawable` and its kind, which are in the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey, drawable, spec?.kind, hasCheck, video, clock]);

  // Plays when it comes into view, pauses when it leaves, and picks up again when it comes back.
  useEffect(() => {
    if (reduced || autoplay === 'none') return;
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
  }, [clock, autoplay, reduced, contentKey]);

  // The end of a video that was playing (not a jump to the end) tells the home example to move on.
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (state.playing) {
      if (!wasPlaying.current) onPlay?.();
      wasPlaying.current = true;
    } else if (state.ended && wasPlaying.current) {
      wasPlaying.current = false;
      onEnded?.();
    } else wasPlaying.current = false;
  }, [state, onEnded, onPlay]);

  const resume = useRef(false);
  const toggle = () => clock.toggle();
  const replay = () => {
    clock.seek(0);
    clock.play();
  };
  const showAll = () => {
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
    if (event.key === ' ' || event.key === 'k' || event.key === 'K') {
      event.preventDefault();
      toggle();
    } else if (!onSlider && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      clock.seek(clock.time + (event.key === 'ArrowRight' ? 2000 : -2000));
    } else if (!onSlider && event.key === 'Home') {
      event.preventDefault();
      clock.seek(0);
    } else if (!onSlider && event.key === 'End') {
      event.preventDefault();
      showAll();
    }
  };

  const stageClass = ['sv-stage', drawable ? '' : 'sv-noscene', hasCheck ? 'sv-has-stamp' : ''].filter(Boolean).join(' ');
  return (
    <section ref={root} className={demo ? 'sv sv-demo' : 'sv'} aria-label={t('video.player')} tabIndex={0} onKeyDown={onKeyDown}>
      <div ref={stage} className={stageClass} onClick={onStageClick}>
        <i className="sv-corner sv-corner-tl" aria-hidden="true" />
        <i className="sv-corner sv-corner-tr" aria-hidden="true" />
        <i className="sv-corner sv-corner-bl" aria-hidden="true" />
        <i className="sv-corner sv-corner-br" aria-hidden="true" />
        <div ref={titleRef} className="sv-title" aria-hidden="true" dangerouslySetInnerHTML={{ __html: titleHtml }} />
        <div ref={col} className="sv-col" aria-hidden="true">
          <div ref={content} className="sv-lines">
            <ol className="sv-steps">
              {rows.map((row, i) => (
                <li
                  key={i}
                  className={['sv-step', i === last ? 'sv-final' : '', row.eq ? '' : 'sv-textonly', i === last && mismatch ? 'sv-miss' : ''].filter(Boolean).join(' ')}
                >
                  {row.cap && <div className="sv-cap" dangerouslySetInnerHTML={{ __html: row.cap }} />}
                  {row.eq && <div className="sv-eq" style={row.tint ? { color: row.tint } : undefined} dangerouslySetInnerHTML={{ __html: row.eq }} />}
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
            step={10}
            defaultValue={0}
            aria-label={t('video.seek')}
            onChange={(event) => clock.seek(Number(event.currentTarget.value))}
            onPointerDown={() => {
              resume.current = clock.playing;
              clock.pause();
            }}
            onPointerUp={() => {
              if (resume.current) clock.play();
              resume.current = false;
            }}
          />
        </span>
        <span ref={timeText} className="sv-time" aria-hidden="true" />
        <span ref={stepText} className="sv-stepno" aria-hidden="true" />
        <button type="button" className="sv-btn" onClick={replay} aria-label={t('solution.replay')} title={t('solution.replay')}>
          <Icon name="replay" size={17} />
        </button>
        {!demo && (
          <button type="button" className="sv-btn sv-all" onClick={showAll} disabled={state.ended} aria-label={t('video.end')} title={t('video.end')}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 3.2v9.6a.5.5 0 0 0 .8.4l6.4-4.8a.5.5 0 0 0 0-.8L3.3 2.8a.5.5 0 0 0-.8.4Z" fill="currentColor" />
              <rect x="11" y="2.6" width="2.4" height="10.8" rx="0.8" fill="currentColor" />
            </svg>
            <span className="sv-all-text">{t('video.end')}</span>
          </button>
        )}
      </div>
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
      <p ref={live} className="sr-only" aria-live="polite" />
    </section>
  );
}

/**
 * A worked solution. When it has steps, it plays as a video; an answer without steps is shown as
 * plain text, so a model that ignores the format is still readable.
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
  const lines = useMemo(() => splitSolution(text).map((line) => line.text), [text]);
  const spec = useMemo<VisualSpec | null>(() => visual ?? (plot ? { kind: 'graph', f: plot } : null), [visual, plot]);
  const finalLine = lines[lines.length - 1] ?? '';
  // Older solutions have no saved check: when the plot confirms every answer, this device says so.
  const legacy = useMemo(() => (check === undefined && plot && checkAnswers(plot, finalLine) ? plot : null), [check, plot, finalLine]);
  if (lines.length === 0) return <MathText text={text} />;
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
