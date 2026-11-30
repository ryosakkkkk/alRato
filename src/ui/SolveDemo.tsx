import { useCallback, useEffect, useMemo, useState } from 'react';
import type { VisualSpec } from '../core/types';
import { verifySolution } from '../core/verifier';
import { useI18n } from '../i18n';
import type { MessageKey } from '../i18n/en';
import { Icon } from './Icon';
import { SolutionVideo } from './SolutionSteps';

interface Example {
  title: MessageKey;
  exercise: string;
  steps: { label: MessageKey; math: string }[];
  visual: VisualSpec;
}

const EXAMPLES: Example[] = [
  {
    title: 'video.demo1',
    exercise: '$-x^2-2x=-3$',
    steps: [
      { label: 'demo.s1', math: '$x^2+2x-3=0$' },
      { label: 'demo.s2', math: '$(x+3)(x-1)=0$' },
      { label: 'demo.s3', math: '$x=-3 \\quad \\text{·} \\quad x=1$' },
    ],
    visual: { kind: 'graph', f: 'x^2+2x-3' },
  },
  {
    title: 'video.demo2',
    exercise: '$\\int_0^2 x^2\\,dx$',
    steps: [
      { label: 'demo.b1', math: '$\\frac{x^3}{3}$' },
      { label: 'demo.b2', math: '$\\frac{2^3}{3}-\\frac{0^3}{3}$' },
      { label: 'demo.b3', math: '$\\int_0^2 x^2\\,dx=\\frac{8}{3}$' },
    ],
    visual: { kind: 'area', f: 'x^2', a: 0, b: 2 },
  },
  {
    title: 'video.demo3',
    exercise: '$\\sin\\left(\\frac{\\pi}{6}\\right)$',
    steps: [
      { label: 'demo.c1', math: '$\\frac{\\pi}{6}=30^{\\circ}$' },
      { label: 'demo.c2', math: '$\\sin\\theta=y$' },
      { label: 'demo.c3', math: '$\\sin\\left(\\frac{\\pi}{6}\\right)=\\frac{1}{2}$' },
    ],
    visual: { kind: 'unit_circle', f: 'sin', a: Math.PI / 6 },
  },
];

/** How long a finished example stays on screen before the next one starts. */
const HOLD_MS = 3200;
/** How long the finished board takes to fade out, like Manim's FadeOut. */
const FADE_MS = 450;

/** One example as a video. Waiting its turn, it is stopped on its first frame, already set and drawn. */
function DemoVideo({ index, state, onEnded, onPlay }: { index: number; state: 'on' | 'out' | 'off'; onEnded: () => void; onPlay: () => void }) {
  const { t } = useI18n();
  const current = EXAMPLES[index];
  const lines = useMemo(
    () => current.steps.map((step) => `${t(step.label)}: ${step.math.replace('\\text{·}', `\\text{${t('demo.or')}}`)}`),
    [current, t],
  );
  const check = useMemo(() => verifySolution(current.exercise, lines[lines.length - 1], current.visual.f), [current, lines]);
  return (
    <SolutionVideo
      title={t(current.title)}
      lines={lines}
      spec={current.visual}
      check={check}
      demo
      autoplay={state === 'on' ? 'visible' : 'none'}
      rewind={state === 'off'}
      onEnded={state === 'on' ? onEnded : undefined}
      onPlay={state === 'on' ? onPlay : undefined}
    />
  );
}

/**
 * Fixed examples of the step-by-step solver for the home screen: an equation, an integral and an
 * angle, played as the same video as the real solutions and checked by the same arithmetic on the
 * device. They are not answers from a model and not taken from the student's notes, and the card
 * says so. They play while the card is on screen, one after another: the next one is set up while
 * the finished one holds, and the finished one fades out over it, so a change never cuts or stalls.
 */
export function SolveDemo() {
  const { t } = useI18n();
  const [example, setExample] = useState(0);
  const [leaving, setLeaving] = useState<number | null>(null);
  const [holding, setHolding] = useState(false);
  // Examples are mounted once and kept: the card keeps the height of the tallest one it has shown.
  const [mounted, setMounted] = useState<number[]>([0]);

  const show = useCallback(
    (next: number) => {
      if (next === example) return;
      setLeaving(example);
      setExample(next);
      setHolding(false);
      setMounted((list) => (list.includes(next) ? list : [...list, next]));
    },
    [example],
  );

  useEffect(() => {
    if (!holding) return;
    const next = (example + 1) % EXAMPLES.length;
    // Set the next example up while this one holds still, so the change costs nothing on screen.
    setMounted((list) => (list.includes(next) ? list : [...list, next]));
    const timer = window.setTimeout(() => show(next), HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [holding, example, show]);

  useEffect(() => {
    if (leaving === null) return;
    const timer = window.setTimeout(() => setLeaving(null), FADE_MS + 40);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const onEnded = useCallback(() => setHolding(true), []);
  const onPlay = useCallback(() => setHolding(false), []);

  return (
    <section className="solve-demo" aria-label={t('demo.kicker')}>
      <div className="solve-head">
        <span className="tile">
          <Icon name="spark" size={16} />
        </span>
        {t('demo.kicker')}
        <span className="sv-dots">
          {EXAMPLES.map((_, i) => (
            <button
              key={i}
              type="button"
              className={i === example ? 'sv-dot-btn active' : 'sv-dot-btn'}
              aria-label={t('video.example', { n: i + 1 })}
              aria-current={i === example ? 'true' : undefined}
              onClick={() => show(i)}
            />
          ))}
        </span>
      </div>
      <div className="sv-demo-stack">
        {mounted.map((i) => {
          const state = i === example ? 'on' : i === leaving ? 'out' : 'off';
          return (
            <div key={i} className={`sv-demo-slot is-${state}`} aria-hidden={state === 'on' ? undefined : true} inert={state !== 'on'}>
              <DemoVideo index={i} state={state} onEnded={onEnded} onPlay={onPlay} />
            </div>
          );
        })}
      </div>
      <p className="solve-note">{t('demo.note')}</p>
    </section>
  );
}
