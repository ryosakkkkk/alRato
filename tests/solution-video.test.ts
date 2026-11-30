import katex from 'katex';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { angleTex, derivativeStatement, exactTex, makePlot, plainToTex, plotTrace, traceAt } from '../src/core/visual';
import { I18nProvider } from '../src/i18n';
import { collectGlyphs, splitStep, tokenize, tokensHtml } from '../src/ui/Board';
import { scrollTargets, SolutionSteps, tintFormula, topLevelSides } from '../src/ui/SolutionSteps';
import { SolvingField } from '../src/ui/SolvingField';
import { answerTime, buildTimeline, formatClock, MAX_STRETCH, SCENE_PLANS, supportHosts, timeGroup, VideoClock, WRITE, type ScriptInput } from '../src/ui/videoClock';
import { placeLabels, segmentHits } from '../src/ui/Visuals';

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

  it('never slows a motion down past its limit to fill a long derivation', () => {
    const step = { caption: [unit(14, false)], formula: [unit(16)] };
    for (const kind of Object.keys(SCENE_PLANS) as (keyof typeof SCENE_PLANS)[]) {
      const tl = buildTimeline({ ...quadratic, steps: Array.from({ length: 8 }, () => step), kind });
      const plan = SCENE_PLANS[kind];
      for (const phase of [...plan.main, ...plan.support, ...plan.answer]) {
        const [from, to] = tl.phases[phase.name];
        expect(to - from).toBeLessThanOrEqual(phase.min * MAX_STRETCH + 1);
      }
    }
  });

  it('plays each support phase with its own middle step when there are enough of them', () => {
    expect(supportHosts(2, 3)).toEqual([0, 2]);
    expect(supportHosts(1, 4)).toEqual([0]);
    expect(supportHosts(2, 1)).toBeNull();
    // The derivative by definition: the secant while the substitution is written, the limit while it is simplified.
    const step = { caption: [unit(10, false)], formula: [unit(20)] };
    const tl = buildTimeline({ ...quadratic, steps: Array.from({ length: 5 }, () => step), kind: 'tangent' });
    expect(tl.phases.secant[0]).toBeGreaterThanOrEqual(tl.steps[1].start);
    expect(tl.phases.secant[1]).toBeLessThanOrEqual(tl.steps[1].end);
    expect(tl.phases.limit[0]).toBeGreaterThanOrEqual(tl.steps[3].start);
    expect(tl.phases.limit[1]).toBeLessThanOrEqual(tl.steps[3].end);
    expect(tl.steps[3].end - tl.steps[3].start).toBeGreaterThanOrEqual(SCENE_PLANS.tangent.support[1].min);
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

  it('writes a decimal coefficient as the fraction the text uses', () => {
    expect(plainToTex('0.5x^2')).toBe('\\frac{1}{2}x^2');
    expect(plainToTex('1.5*x')).toBe('\\frac{3}{2}x');
    expect(plainToTex('0.3x')).toBe('0.3x');
    expect(plainToTex('x^0.5')).toBe('x^{0.5}');
  });

  it('tells a derivative stated as a function from a slope at a point', () => {
    expect(derivativeStatement("Resultado: $f'(x)=x$")).toBe("f'(x)=x");
    expect(derivativeStatement("$f'(x) = 3x^2 - 2$")).toBe("f'(x) = 3x^2 - 2");
    expect(derivativeStatement("Resultado: $f'(1) = 1$")).toBeNull();
    expect(derivativeStatement('$x = 2$')).toBeNull();
  });
});

describe('a curve on the picture', () => {
  const plot = makePlot(400, 300, { x0: -3, x1: 3, y0: -2, y1: 4 });

  it('lifts the pen where the curve leaves the picture, so only what is seen is drawn', () => {
    const trace = plotTrace((x) => x * x * x, plot);
    expect(trace.runs.length).toBeGreaterThanOrEqual(1);
    for (const run of trace.runs) {
      for (let k = 1; k < run.pts.length; k += 2) {
        expect(run.pts[k]).toBeGreaterThanOrEqual(plot.top - 6.01);
        expect(run.pts[k]).toBeLessThanOrEqual(plot.bottom + 6.01);
      }
    }
    // Its length is the sum of what is drawn, measured here: no layout is needed, before or after a resize.
    expect(trace.total).toBeCloseTo(
      trace.runs.reduce((sum, run) => sum + run.length, 0),
      6,
    );
    const wide = plotTrace((x) => x * x * x, makePlot(800, 300, plot.win));
    expect(wide.total).toBeGreaterThan(trace.total);
  });

  it('finds the pen at any length along the curve', () => {
    const trace = plotTrace((x) => x / 2, plot);
    const start = traceAt(trace, 0);
    const end = traceAt(trace, trace.total);
    const run = trace.runs[0];
    expect(start).toEqual({ x: run.pts[0], y: run.pts[1] });
    expect(end?.x).toBeCloseTo(run.pts[run.pts.length - 2], 6);
    const middle = traceAt(trace, trace.total / 2);
    expect(middle?.x).toBeCloseTo(plot.px(0), 0);
    expect(middle?.y).toBeCloseTo(plot.py(0), 0);
  });
});

describe('labels on the picture', () => {
  const bounds = { w: 400, h: 300, bottom: 285 };

  it('moves a label off a curve, and leaves out an optional one with no room', () => {
    const line = [0, 100, 400, 100];
    const { placed } = placeLabels(
      [
        { key: 'a', w: 40, h: 16, spots: [{ x: 100, y: 100, anchor: 'c' }, { x: 100, y: 130, anchor: 'c' }] },
        { key: 'b', w: 40, h: 16, optional: true, spots: [{ x: 300, y: 100, anchor: 'c' }] },
      ],
      { lines: [line], boxes: [] },
      bounds,
      [],
    );
    const a = placed.get('a');
    expect(a?.spot.y).toBe(130);
    expect(segmentHits(0, 100, 400, 100, a!.box)).toBe(false);
    expect(placed.get('b')).toBeNull();
  });

  it('hides the tick numbers under an answer, and the one at the point it names', () => {
    const { placed, hiddenTicks } = placeLabels(
      [{ key: 'x', w: 40, h: 16, priority: true, near: 200, spots: [{ x: 205, y: 160, anchor: 'tl' }] }],
      { lines: [], boxes: [] },
      bounds,
      [
        { left: 215, top: 165, w: 10, h: 12, xAxis: true },
        { left: 195, top: 158, w: 10, h: 12, xAxis: true },
        { left: 60, top: 165, w: 10, h: 12, xAxis: true },
      ],
    );
    expect(placed.get('x')).not.toBeNull();
    expect([...hiddenTicks].sort()).toEqual([0, 1]);
  });
});

describe('the derivation column', () => {
  it('starts at the top and stays there while everything fits, even when the column is only as tall as its content', () => {
    // A phone: the column has no height of its own, so its room is its max-height.
    expect(scrollTargets({ room: 236, tops: [0, 60, 120], bottoms: [50, 110, 167], contentH: 167 })).toEqual([0, 0, 0]);
    expect(scrollTargets({ room: 360, tops: [0, 70, 140], bottoms: [60, 130, 200], contentH: 210 })).toEqual([0, 0, 0]);
  });

  it('moves up to show the step being written, with its top edge between two steps, and ends on the answer', () => {
    const tops = [0, 75, 145, 215, 285];
    const targets = scrollTargets({ room: 200, tops, bottoms: [70, 140, 210, 280, 350], contentH: 360 });
    expect(targets[0]).toBe(0);
    expect(targets[1]).toBe(0);
    // Step 3 needs 18 px; the edge between steps 1 and 2 is close, so no line is cut in half.
    expect(targets[2]).toBe(69);
    expect(targets[3]).toBe(139);
    expect(targets[4]).toBe(160);
    for (let i = 1; i < targets.length; i += 1) expect(targets[i]).toBeGreaterThanOrEqual(targets[i - 1]);
    // Far from any edge, it moves only as far as it must.
    expect(scrollTargets({ room: 100, tops: [0, 300], bottoms: [290, 330], contentH: 340 })[0]).toBe(198);
  });

  it('colours each side of an equation that is a curve on the picture', () => {
    expect(topLevelSides('\\frac{a}{b}=c')).toEqual(['\\frac{a}{b}', 'c']);
    expect(topLevelSides('x^2+1')).toBeNull();
    const tex = tintFormula('x^2 - 2 = 2x + 1', { kind: 'intersection', f: '2x+1', g: 'x^2-2' });
    expect(tex).toBe('\\textcolor{#a78bfa}{x^2 - 2 }=\\textcolor{#22d3ee}{ 2x + 1}');
    expect(tintFormula('y = x^2+2x-3', { kind: 'graph', f: 'x^2+2x-3' })).toBe('\\textcolor{#22d3ee}{y = x^2+2x-3}');
    expect(tintFormula('(x+3)(x-1) = 0', { kind: 'graph', f: 'x^2+2x-3' })).toBeNull();
    expect(katex.renderToString(tex ?? '', { throwOnError: true })).toContain('color:#a78bfa');
  });
});

describe('the video in the page', () => {
  afterEach(() => vi.unstubAllGlobals());

  const mount = async (node: ReturnType<typeof createElement>) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(I18nProvider, null, node)));
    return {
      host,
      unmount: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  };

  it('plays a one-sentence solution as a video, with its picture and the device check', async () => {
    const check = { kind: 'equation' as const, status: 'verified' as const, values: [{ x: 3, y: 0, ok: true }], roots: [3] };
    const { host, unmount } = await mount(createElement(SolutionSteps, { text: 'La solución es $x = 3$', visual: { kind: 'graph', f: 'x-3' }, check }));
    const video = host.querySelector('section.sv');
    expect(video).not.toBeNull();
    expect(host.querySelectorAll('.sv-step')).toHaveLength(1);
    expect(host.querySelector('.answer-check')).not.toBeNull();
    // What a recording script reads: the length in milliseconds and the playback state.
    expect(Number(video?.getAttribute('data-duration'))).toBeGreaterThan(1000);
    expect(['playing', 'paused', 'ended']).toContain(video?.getAttribute('data-state'));
    await unmount();
  });

  it('keeps a plain sentence as text when there is nothing to draw or check', async () => {
    const { host, unmount } = await mount(createElement(SolutionSteps, { text: 'Revisa el enunciado.' }));
    expect(host.querySelector('section.sv')).toBeNull();
    expect(host.textContent).toContain('Revisa el enunciado.');
    await unmount();
  });

  it('announces the wait once, never the ticking seconds', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { host, unmount } = await mount(createElement(SolvingField, { label: 'Resolviendo…', seconds: 9, sublabel: 'Un modelo en la nube lo razona.' }));
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toBe('Resolviendo. Un modelo en la nube lo razona.');
    expect(status?.textContent).not.toContain('9');
    expect(host.querySelector('.sv-field-chip')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('.sv-field-sec')?.textContent).toContain('9 s');
    await unmount();
  });
});
