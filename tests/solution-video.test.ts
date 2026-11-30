import katex from 'katex';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { angleTex, exactTex, plainToTex } from '../src/core/visual';
import { collectGlyphs, splitStep, tokenize, tokensHtml } from '../src/ui/Board';
import { answerTime, buildTimeline, formatClock, SCENE_PLANS, timeGroup, VideoClock, WRITE, type ScriptInput } from '../src/ui/videoClock';

const unit = (count: number, math = true) => ({ count, math });

/** A three-step solution: a title of 12 glyphs, captions and formulas of usual sizes. */
const quadratic: ScriptInput = {
  title: [unit(8, false), unit(10)],
  steps: [
    { caption: [unit(7, false), unit(4, false)], formula: [unit(9)] },
    { caption: [unit(12, false)], formula: [unit(12)] },
    { caption: [unit(3, false), unit(10, false)], formula: [unit(4), unit(1, false), unit(3)] },
  ],
  kind: 'graph',
  hasCheck: true,
};

describe('the script of a solution video', () => {
  it('writes the title first, then each step after the one before, then the box and the stamp', () => {
    const tl = buildTimeline(quadratic);
    expect(tl.title.times[0]).toBeGreaterThan(0);
    expect(tl.steps[0].start).toBeGreaterThanOrEqual(tl.title.end);
    for (let i = 1; i < tl.steps.length; i += 1) expect(tl.steps[i].start).toBeGreaterThanOrEqual(tl.steps[i - 1].writeEnd);
    const final = tl.steps[2];
    expect(tl.box[0]).toBeGreaterThan(final.writeEnd);
    expect(tl.stamp[0]).toBeGreaterThan(tl.box[1]);
    expect(tl.total).toBeGreaterThan(tl.stamp[1]);
  });

  it('gives every glyph its own start, in order, and never writes faster than the minimum pace', () => {
    const tl = buildTimeline(quadratic);
    for (const step of tl.steps) {
      for (const group of [step.caption, step.formula]) {
        for (let k = 1; k < group.times.length; k += 1) expect(group.times[k]).toBeGreaterThan(group.times[k - 1]);
      }
    }
    // A very long formula is written faster, within its budget.
    const long = timeGroup([unit(200)], 0, WRITE.formula);
    expect(long.end).toBeLessThanOrEqual(200 * 14 + WRITE.formula.dur + 1);
    expect(long.end).toBeLessThanOrEqual(Math.max(WRITE.formula.budget, 200 * 14) + WRITE.formula.dur);
  });

  it('ties the picture to the text: axes with the title, the curve with step 1, the answers with the final line', () => {
    const tl = buildTimeline(quadratic);
    const [axesFrom, axesTo] = tl.phases.axes;
    expect(axesFrom).toBeLessThan(tl.title.end);
    expect(axesTo).toBeLessThanOrEqual(tl.steps[0].start + 1);
    expect(tl.phases.curve[0]).toBeGreaterThanOrEqual(tl.steps[0].start);
    expect(tl.phases.curve[1]).toBeLessThanOrEqual(tl.steps[1].start);
    expect(tl.phases.zero[0]).toBeGreaterThanOrEqual(tl.steps[1].start);
    expect(tl.phases.zero[1]).toBeLessThanOrEqual(tl.steps[2].start);
    expect(tl.phases.roots[0]).toBeGreaterThanOrEqual(tl.steps[2].start);
    // Each answer lands when its piece of math in the final line is written: two math pieces here.
    expect(tl.answers).toHaveLength(2);
    expect(tl.answers[0]).toBe(tl.steps[2].formula.unitEnds[0]);
    expect(tl.answers[1]).toBe(tl.steps[2].formula.unitEnds[2]);
    expect(answerTime(tl, 'roots', 1, 2)).toBe(tl.answers[1]);
    // An answer the line does not state still gets a time inside the answer phase.
    const extra = answerTime(tl, 'roots', 2, 2);
    expect(extra).toBeGreaterThanOrEqual(tl.phases.roots[0]);
    expect(extra).toBeLessThanOrEqual(tl.phases.roots[1]);
  });

  it('holds a step long enough for its part of the picture', () => {
    const tiny: ScriptInput = { ...quadratic, steps: quadratic.steps.map(() => ({ caption: [unit(2, false)], formula: [unit(2)] })) };
    const tl = buildTimeline(tiny);
    const mainNeed = SCENE_PLANS.graph.main.reduce((sum, p) => sum + p.min, 0);
    expect(tl.steps[1].start - tl.steps[0].start).toBeGreaterThanOrEqual(mainNeed);
  });

  it('fits the scene into two steps, one step, or none', () => {
    const two = buildTimeline({ ...quadratic, steps: quadratic.steps.slice(1) });
    expect(two.phases.zero[1]).toBeLessThanOrEqual(two.steps[1].start);
    const one = buildTimeline({ ...quadratic, steps: quadratic.steps.slice(2) });
    expect(one.phases.curve[1]).toBeLessThanOrEqual(one.steps[0].start);
    const none = buildTimeline({ ...quadratic, kind: null, hasCheck: false });
    expect(Object.keys(none.phases)).toHaveLength(0);
    expect(none.total).toBeGreaterThan(none.box[1]);
    for (const kind of Object.keys(SCENE_PLANS) as (keyof typeof SCENE_PLANS)[]) {
      const tl = buildTimeline({ ...quadratic, kind });
      for (const [from, to] of Object.values(tl.phases)) {
        expect(to).toBeGreaterThan(from);
        expect(to).toBeLessThanOrEqual(tl.total);
      }
    }
  });

  it('reads minutes and seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(7400)).toBe('0:07');
    expect(formatClock(65000)).toBe('1:05');
  });
});

describe('the clock of a video', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('seeks within the video, plays, pauses at the end and starts over', () => {
    const frames: ((now: number) => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (fn: (now: number) => void) => frames.push(fn));
    const clock = new VideoClock();
    clock.setDuration(1000);
    const seen: number[] = [];
    clock.onFrame((t) => seen.push(t));
    expect(seen).toEqual([0]);
    clock.seek(5000);
    expect(clock.time).toBe(1000);
    expect(clock.getSnapshot()).toEqual({ playing: false, ended: true });
    clock.play();
    expect(clock.time).toBe(0);
    expect(clock.getSnapshot().playing).toBe(true);
    clock.advance(400);
    expect(clock.time).toBe(400);
    clock.pause();
    clock.advance(0);
    clock.play();
    clock.advance(900);
    expect(clock.time).toBe(1000);
    expect(clock.getSnapshot()).toEqual({ playing: false, ended: true });
    clock.stop();
  });
});

describe('a step on the board', () => {
  it('keeps $10 and $20 as words and bold as words', () => {
    expect(tokenize('It costs $10 and $20').every((t) => t.kind === 'word')).toBe(true);
    expect(tokenize('**Answer** $x$').map((t) => t.kind)).toEqual(['word', 'math']);
  });

  it('sets a step as a caption over its formula', () => {
    const factor = splitStep('Factorizamos: $(x+3)(x-1)=0$');
    expect(factor.caption.map((t) => (t.kind === 'word' ? t.text : t.tex))).toEqual(['Factorizamos']);
    expect(factor.formula).toHaveLength(1);
    const both = splitStep('Las soluciones son $x = -3$ y $x = 1$.');
    expect(both.formula.map((t) => t.kind)).toEqual(['math', 'word', 'math']);
    expect(both.caption.map((t) => (t.kind === 'word' ? t.text : ''))).toEqual(['Las', 'soluciones', 'son']);
    const words = splitStep('En el círculo unitario, la altura del punto es el seno');
    expect(words.formula).toHaveLength(0);
    const math = splitStep('$x^2 + 2x - 3 = 0$');
    expect(math.caption).toHaveLength(0);
    expect(math.formula).toHaveLength(1);
  });

  it('writes a fraction numerator, bar, denominator, and finds the same glyphs twice', () => {
    const host = document.createElement('div');
    host.innerHTML = katex.renderToString('\\frac{x^3}{3}', { output: 'html' });
    const glyphs = collectGlyphs(host);
    const order = glyphs.map((g) => (g.kind === 'bar' ? '—' : g.el.textContent));
    expect(order).toEqual(['x', '3', '—', '3']);
    expect(collectGlyphs(host)).toHaveLength(glyphs.length);
  });

  it('sets words in the same type as the math, accents included', () => {
    const html = tokensHtml(tokenize('Ecuación $x=1$'));
    expect(html).toContain('class="sv-w"');
    expect(html).toContain('class="sv-m"');
    expect(html).not.toContain('katex-error');
  });
});

describe('the numbers on a picture', () => {
  it('writes simple values exactly and the rest rounded', () => {
    expect(exactTex(8 / 3).tex).toBe('\\frac{8}{3}');
    expect(exactTex(-3).tex).toBe('-3');
    expect(exactTex(0.5).tex).toBe('\\frac{1}{2}');
    expect(exactTex(Math.SQRT2 / 2).tex).toBe('\\frac{\\sqrt{2}}{2}');
    expect(exactTex(Math.PI)).toEqual({ tex: '3.142', exact: false });
    expect(exactTex(1.25, true).tex).toBe('\\frac{5}{4}');
    expect(exactTex(1.2345, true).tex).toBe('1{,}235');
    expect(angleTex(Math.PI / 6)).toBe('\\frac{\\pi}{6}');
    expect(angleTex(2 * Math.PI)).toBe('2\\pi');
  });

  it("sets the solver's plain notation as TeX", () => {
    expect(plainToTex('x^2+2x-3')).toBe('x^2+2x-3');
    expect(plainToTex('sqrt(x+1)')).toBe('\\sqrt{x+1}');
    expect(plainToTex('sin(3t)')).toBe('\\sin (3t)');
    expect(plainToTex('2*pi*x')).toBe('2\\cdot \\pi \\cdot x');
  });
});
