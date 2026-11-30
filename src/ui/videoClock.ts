import type { VisualKind } from '../core/types';

/*
 * The clock and the script of a solution video. Everything in a video reads one number, the time in
 * milliseconds: the glyphs being written, the dimming of older lines, the teleprompter scroll, the
 * scene and the check stamp. Pausing stops that number and scrubbing sets it, so the writing and the
 * picture always move together. A single requestAnimationFrame loop drives every clock that plays,
 * so a page with several videos still runs one loop.
 */

type FrameFn = (time: number) => void;

const playing = new Set<VideoClock>();
let frame = 0;
let lastNow = 0;

function loop(now: number) {
  // Real time, so a slow device drops frames instead of slowing down; but coming back to a hidden
  // tab never makes the video jump ahead.
  const dt = lastNow ? Math.min(250, Math.max(0, now - lastNow)) : 16;
  lastNow = now;
  for (const clock of [...playing]) clock.advance(dt);
  frame = playing.size > 0 ? requestAnimationFrame(loop) : 0;
  if (!frame) lastNow = 0;
}

function startTicking(clock: VideoClock) {
  playing.add(clock);
  if (!frame) {
    lastNow = 0;
    frame = requestAnimationFrame(loop);
  }
}

export interface ClockState {
  playing: boolean;
  ended: boolean;
}

export class VideoClock {
  time = 0;
  duration = 0;
  private isPlaying = false;
  private readonly frames = new Set<FrameFn>();
  private readonly listeners = new Set<() => void>();
  private snapshot: ClockState = { playing: false, ended: false };

  get playing(): boolean {
    return this.isPlaying;
  }

  get ended(): boolean {
    return this.duration > 0 && this.time >= this.duration;
  }

  setDuration(ms: number): void {
    this.duration = Math.max(0, ms);
    if (this.time > this.duration) this.time = this.duration;
    this.emitState();
  }

  play(): void {
    if (this.duration <= 0) return;
    if (this.ended) {
      this.time = 0;
      this.emitFrame();
    }
    if (this.isPlaying) return;
    this.isPlaying = true;
    startTicking(this);
    this.emitState();
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    playing.delete(this);
    this.emitState();
  }

  toggle(): void {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  seek(ms: number): void {
    this.time = Math.min(this.duration, Math.max(0, ms));
    this.emitFrame();
    this.emitState();
  }

  /** Called by the shared loop. */
  advance(dt: number): void {
    this.time = Math.min(this.duration, this.time + dt);
    this.emitFrame();
    if (this.time >= this.duration) this.pause();
  }

  /** Runs `fn` now with the current time, then on every frame and every seek. */
  onFrame(fn: FrameFn): () => void {
    this.frames.add(fn);
    fn(this.time);
    return () => {
      this.frames.delete(fn);
    };
  }

  /** Re-sends the current frame, for parts that were just laid out again. */
  refresh(): void {
    this.emitFrame();
  }

  /** For useSyncExternalStore: play, pause and end, never every frame. */
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): ClockState => this.snapshot;

  /** Stops ticking. The clock can play again: React may mount the same video twice in development. */
  stop(): void {
    this.isPlaying = false;
    playing.delete(this);
    this.emitState();
  }

  private emitFrame() {
    for (const fn of this.frames) fn(this.time);
  }

  private emitState() {
    const ended = this.ended;
    if (this.snapshot.playing === this.isPlaying && this.snapshot.ended === ended) return;
    this.snapshot = { playing: this.isPlaying, ended };
    for (const fn of this.listeners) fn();
  }
}

/** "0:07" for 7 s. */
export function formatClock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/* ------------------------------------------------------------------------------------------------
 * The script: when each glyph is written and when each part of the picture moves.
 * ---------------------------------------------------------------------------------------------- */

/** A run of glyphs written together: a word, or one piece of math. */
export interface GlyphUnit {
  count: number;
  math: boolean;
}

export interface StepUnits {
  caption: GlyphUnit[];
  formula: GlyphUnit[];
}

export interface ScriptInput {
  title: GlyphUnit[];
  steps: StepUnits[];
  kind: VisualKind | null;
  /** Whether the device check stamp follows the answer box. */
  hasCheck: boolean;
}

export interface GroupTiming {
  /** When each glyph starts to be written, in order. */
  times: number[];
  /** How long one glyph takes. */
  dur: number;
  start: number;
  end: number;
  /** When the last glyph of each unit is down. */
  unitEnds: number[];
}

export interface StepTiming {
  start: number;
  end: number;
  caption: GroupTiming;
  formula: GroupTiming;
  writeEnd: number;
}

export type Span = [number, number];

/** What the parts of one video share: its clock, and its script once the glyphs are counted. */
export interface VideoHandle {
  clock: VideoClock;
  timeline: Timeline | null;
}

export interface Timeline {
  total: number;
  title: GroupTiming;
  steps: StepTiming[];
  /** The rectangle drawn around the final answer. */
  box: Span;
  /** The device check stamp. */
  stamp: Span;
  /** Every phase of the scene by name, in milliseconds. */
  phases: Record<string, Span>;
  /** When each answer in the final line is written: its dot and label appear then. */
  answers: number[];
}

interface WriteSpec {
  stagger: number;
  dur: number;
  gap: number;
  /** Longer runs are written faster, so no line takes more than this. */
  budget: number;
}

/** The pace of the writing: the title and captions like quick handwriting, formulas slower, like chalk. */
export const WRITE: Record<'title' | 'caption' | 'formula' | 'label', WriteSpec> = {
  title: { stagger: 32, dur: 420, gap: 60, budget: 1500 },
  caption: { stagger: 24, dur: 320, gap: 45, budget: 1300 },
  formula: { stagger: 60, dur: 460, gap: 120, budget: 1900 },
  label: { stagger: 45, dur: 380, gap: 80, budget: 900 },
};

const LEAD = 250;
const READ_BASE = 650;
const READ_PER_GLYPH = 9;
const READ_MAX = 1500;

export function timeGroup(units: GlyphUnit[], start: number, spec: WriteSpec): GroupTiming {
  const count = units.reduce((sum, unit) => sum + unit.count, 0);
  const stagger = count > 0 ? Math.max(14, Math.min(spec.stagger, spec.budget / count)) : spec.stagger;
  const times: number[] = [];
  const unitEnds: number[] = [];
  let t = start;
  units.forEach((unit, i) => {
    if (i > 0 && times.length > 0) t += spec.gap;
    for (let k = 0; k < unit.count; k += 1) {
      times.push(t);
      t += stagger;
    }
    unitEnds.push(times.length > 0 ? times[times.length - 1] + spec.dur : start);
  });
  const end = times.length > 0 ? times[times.length - 1] + spec.dur : start;
  return { times, dur: spec.dur, start, end, unitEnds };
}

interface PhaseSpec {
  name: string;
  /** The shortest time this phase may take, in milliseconds. */
  min: number;
}

/**
 * What each picture does, and when, as data. Intro phases play while the title is written, main
 * phases during the first step, support phases across the middle steps and answer phases while the
 * final line is written, so the answers on the picture appear with the answers in the text.
 */
export const SCENE_PLANS: Record<VisualKind, Record<'intro' | 'main' | 'support' | 'answer', PhaseSpec[]>> = {
  graph: {
    intro: [{ name: 'axes', min: 1200 }],
    main: [{ name: 'curve', min: 2300 }],
    support: [{ name: 'zero', min: 1500 }],
    answer: [{ name: 'roots', min: 900 }],
  },
  intersection: {
    intro: [{ name: 'axes', min: 1200 }],
    main: [{ name: 'curve', min: 2200 }],
    support: [{ name: 'curve2', min: 2200 }],
    answer: [{ name: 'points', min: 900 }],
  },
  area: {
    intro: [{ name: 'axes', min: 1200 }],
    main: [{ name: 'curve', min: 2100 }],
    support: [
      { name: 'bounds', min: 1200 },
      { name: 'sweep', min: 2400 },
    ],
    answer: [{ name: 'value', min: 900 }],
  },
  tangent: {
    intro: [{ name: 'axes', min: 1200 }],
    main: [{ name: 'curve', min: 2100 }],
    support: [
      { name: 'secant', min: 1500 },
      { name: 'limit', min: 2400 },
    ],
    answer: [{ name: 'tangent', min: 1000 }],
  },
  unit_circle: {
    intro: [{ name: 'circle', min: 1500 }],
    main: [{ name: 'angle', min: 1900 }],
    support: [
      { name: 'height', min: 1300 },
      { name: 'wave', min: 2600 },
    ],
    answer: [{ name: 'value', min: 900 }],
  },
  parametric: {
    intro: [{ name: 'axes', min: 1200 }],
    main: [{ name: 'trace', min: 2600 }],
    support: [{ name: 'trace2', min: 2000 }],
    answer: [{ name: 'close', min: 900 }],
  },
};

const need = (list: PhaseSpec[]) => list.reduce((sum, phase) => sum + phase.min, 0);

/** No motion is slowed down more than this to fill a long step: the picture holds instead. */
export const MAX_STRETCH = 1.5;

/**
 * Lays the phases one after another from the start of a span, each in proportion to its minimum,
 * but never slower than MAX_STRETCH times it: in a long step the motion ends early and the picture
 * holds, so a long derivation never makes a line crawl.
 */
function spread(list: PhaseSpec[], [from, to]: Span, out: Record<string, Span>) {
  const total = need(list) || 1;
  const scale = Math.min(Math.max(0, to - from) / total, MAX_STRETCH);
  let t = from;
  for (const phase of list) {
    const length = phase.min * scale;
    out[phase.name] = [t, t + length];
    t += length;
  }
}

/**
 * Which middle step hosts each support phase when there are enough of them: the first phase with
 * the first middle step and the last with the last, the rest spread between. Null when the phases
 * must share the middle steps.
 */
export function supportHosts(phases: number, middle: number): number[] | null {
  if (phases === 0 || middle < phases) return null;
  if (phases === 1) return [0];
  return Array.from({ length: phases }, (_, j) => Math.round((j * (middle - 1)) / (phases - 1)));
}

const unitsCount = (units: GlyphUnit[]) => units.reduce((sum, unit) => sum + unit.count, 0);

/**
 * The whole video from the size of its parts. The title is written first while the axes are drawn;
 * each step is written and then held long enough to read it and for its part of the picture; the
 * final answer gets a box and then the device's stamp.
 */
export function buildTimeline(input: ScriptInput): Timeline {
  const plan = input.kind ? SCENE_PLANS[input.kind] : null;
  const introNeed = plan ? need(plan.intro) : 0;
  const mainNeed = plan ? need(plan.main) : 0;
  const supportNeed = plan ? need(plan.support) : 0;
  const answerNeed = plan ? need(plan.answer) : 0;

  const title = timeGroup(input.title, LEAD, WRITE.title);
  let t = Math.max(title.end + 220, LEAD + introNeed);
  const intro: Span = [LEAD, t];
  const n = Math.max(1, input.steps.length);
  const last = n - 1;
  const middle = Math.max(0, n - 2);

  // A single step: the picture plays before it is written.
  let before: Span | null = null;
  if (input.steps.length === 1 && plan) {
    before = [t, t + mainNeed + supportNeed];
    t = before[1];
  }

  // Each support phase plays during one middle step when there are enough of them (the secant while
  // the substitution is written, the limit while it is simplified); otherwise they share the middle.
  const hosts = plan ? supportHosts(plan.support.length, middle) : null;
  const hostedNeed = (m: number) => (plan && hosts ? plan.support.reduce((sum, phase, j) => (hosts[j] === m ? sum + phase.min : sum), 0) : 0);

  const steps: StepTiming[] = [];
  const list = input.steps.length > 0 ? input.steps : [{ caption: [], formula: [] }];
  list.forEach((step, i) => {
    const start = t;
    const caption = timeGroup(step.caption, start, WRITE.caption);
    const formulaStart = step.caption.length > 0 ? Math.max(start, caption.end - 140) : start;
    const formula = timeGroup(step.formula, formulaStart, WRITE.formula);
    const writeEnd = Math.max(caption.end, formula.end);
    const read = Math.min(READ_MAX, READ_BASE + (unitsCount(step.caption) + unitsCount(step.formula)) * READ_PER_GLYPH);
    let sceneNeed = 0;
    if (plan && n > 1) {
      if (i === 0) sceneNeed = mainNeed + (n === 2 ? supportNeed : 0) + 200;
      else if (i < last) {
        const hosted = hosts ? hostedNeed(i - 1) : supportNeed / middle;
        sceneNeed = hosted > 0 ? hosted + 160 : 0;
      }
    }
    const end = i === last ? writeEnd : Math.max(writeEnd + read, start + sceneNeed);
    steps.push({ start, end, caption, formula, writeEnd });
    t = end;
  });

  const final = steps[last];
  const answerStart = final.formula.times.length > 0 ? final.formula.start : final.start;
  const boxStart = Math.max(final.writeEnd + 180, answerStart + answerNeed);
  const box: Span = [boxStart, boxStart + 650];
  const stamp: Span = [box[1] + 120, box[1] + 570];

  const phases: Record<string, Span> = {};
  if (plan) {
    spread(plan.intro, intro, phases);
    if (before) {
      spread([...plan.main, ...plan.support], before, phases);
    } else if (n === 2) {
      const s0 = steps[0];
      const from = s0.start + 120;
      const to = s0.end - 80;
      const mid = from + ((to - from) * mainNeed) / Math.max(1, mainNeed + supportNeed);
      spread(plan.main, [from, mid], phases);
      spread(plan.support, [mid, to], phases);
    } else {
      spread(plan.main, [steps[0].start + 120, steps[1].start - 60], phases);
      if (hosts) {
        plan.support.forEach((phase, j) => {
          const host = steps[hosts[j] + 1];
          const shared = plan.support.filter((_, k) => hosts[k] === hosts[j]);
          if (shared[0] === phase) spread(shared, [host.start + 60, host.end - 60], phases);
        });
      } else {
        spread(plan.support, [steps[1].start + 60, steps[last].start - 60], phases);
      }
    }
    spread(plan.answer, [answerStart, Math.max(box[0], answerStart + answerNeed)], phases);
  }

  const answers: number[] = [];
  list[last].formula.forEach((unit, k) => {
    if (unit.math && unit.count > 0) answers.push(final.formula.unitEnds[k]);
  });

  const phaseEnd = Object.values(phases).reduce((max, [, end]) => Math.max(max, end), 0);
  const total = Math.max((input.hasCheck ? stamp[1] : box[1]) + 1500, phaseEnd + 600);
  return { total, title, steps, box, stamp, phases, answers };
}

/**
 * When the i-th of `count` answers appears on the picture: with its piece of the final line when the
 * line has one per answer, otherwise spread across the answer phase.
 */
export function answerTime(timeline: Timeline, phase: string, i: number, count: number): number {
  if (i < timeline.answers.length && timeline.answers.length >= count) return timeline.answers[i];
  const [from, to] = timeline.phases[phase] ?? [timeline.box[0] - 600, timeline.box[0]];
  const slots = Math.max(count, i + 1);
  return from + ((to - from) * (i + 1)) / (slots + 1);
}

/** 0 before `from`, 1 after `to`, in between linearly. */
export function progress(time: number, [from, to]: Span): number {
  if (time <= from) return 0;
  if (time >= to) return 1;
  return (time - from) / (to - from);
}
