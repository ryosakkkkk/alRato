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

/**
 * Fixed examples of the step-by-step solver for the home screen: an equation, an integral and an
 * angle, played as the same video as the real solutions and checked by the same arithmetic on the
 * device. They are not answers from a model and not taken from the student's notes, and the card
 * says so. They play while the card is on screen, one after another.
 */
export function SolveDemo() {
  const { t } = useI18n();
  const [example, setExample] = useState(0);
  const [holding, setHolding] = useState(false);
  const current = EXAMPLES[example];
  const lines = useMemo(
    () => current.steps.map((step) => `${t(step.label)}: ${step.math.replace('\\text{·}', `\\text{${t('demo.or')}}`)}`),
    [current, t],
  );
  const check = useMemo(() => verifySolution(current.exercise, lines[lines.length - 1], current.visual.f), [current, lines]);

  useEffect(() => {
    if (!holding) return;
    const timer = window.setTimeout(() => {
      setHolding(false);
      setExample((n) => (n + 1) % EXAMPLES.length);
    }, HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [holding]);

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
              onClick={() => {
                setHolding(false);
                setExample(i);
              }}
            />
          ))}
        </span>
      </div>
      {/* A new example gets a new video, so its clock and its writing start from the beginning. */}
      <SolutionVideo key={example} title={t(current.title)} lines={lines} spec={current.visual} check={check} demo onEnded={onEnded} onPlay={onPlay} />
      <p className="solve-note">{t('demo.note')}</p>
    </section>
  );
}
