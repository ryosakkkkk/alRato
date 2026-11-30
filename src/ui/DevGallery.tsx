import { InferenceMode } from 'firebase/ai';
import { useEffect, useMemo, useState } from 'react';
import { splitSolution } from '../core/solution';
import type { Capture, Receipt, StudyAid, VisualSpec } from '../core/types';
import { verifySolution } from '../core/verifier';
import { AgentTrace } from './Agent';
import { SolutionVideo } from './SolutionSteps';
import { SolvingField } from './SolvingField';

/*
 * Development only (#/dev/gallery): every kind of solution video and device check, with no model
 * call, so the animations can be reviewed and recorded. `#/dev/gallery?only=3` shows one example,
 * `?field` only the waiting animation. The videos here play as soon as the page opens, all at
 * once, so screenshots at fixed times show every example. The production build never includes it.
 */

interface Example {
  title: string;
  note: string;
  solution: string;
  visual: VisualSpec | null;
}

const EXAMPLES: Example[] = [
  {
    title: 'Ecuación cuadrática',
    note: 'Resuelve: $-x^2-2x=-3$',
    solution: '1. Pasamos todo a un lado: $x^2 + 2x - 3 = 0$\n2. Factorizamos: $(x+3)(x-1) = 0$\n3. Las soluciones son $x = -3$ y $x = 1$',
    visual: { kind: 'graph', f: 'x^2+2x-3' },
  },
  {
    title: 'Sistema de ecuaciones',
    note: 'Resuelve el sistema $y = 2x + 1$, $y = x^2 - 2$',
    solution: '1. Igualamos: $x^2 - 2 = 2x + 1$\n2. Ordenamos: $x^2 - 2x - 3 = 0$\n3. Las soluciones son $x = 3$ y $x = -1$',
    visual: { kind: 'intersection', f: '2x+1', g: 'x^2-2' },
  },
  {
    title: 'Integral definida',
    note: 'Calcula $\\int_0^2 x^2\\,dx$',
    solution: '1. Una antiderivada de $x^2$ es $\\frac{x^3}{3}$\n2. Evaluamos en los límites: $\\frac{2^3}{3} - \\frac{0^3}{3} = \\frac{8}{3}$\n3. Resultado: $\\int_0^2 x^2\\,dx = \\frac{8}{3}$',
    visual: { kind: 'area', f: 'x^2', a: 0, b: 2 },
  },
  {
    title: 'Derivada en un punto',
    note: "Halla $f'(1)$ si $f(x) = x^3 - 2x$",
    solution: "1. Derivamos: $f'(x) = 3x^2 - 2$\n2. Evaluamos en $x = 1$: $3(1)^2 - 2 = 1$\n3. Resultado: $f'(1) = 1$",
    visual: { kind: 'tangent', f: 'x^3-2x', a: 1 },
  },
  {
    title: 'Trigonometría',
    note: 'Calcula $\\sin\\left(\\frac{\\pi}{6}\\right)$',
    solution:
      '1. El ángulo $\\frac{\\pi}{6}$ son $30°$\n2. En el círculo unitario, la altura del punto es el seno\n3. Resultado: $\\sin\\left(\\frac{\\pi}{6}\\right) = \\frac{1}{2}$',
    visual: { kind: 'unit_circle', f: 'sin', a: Math.PI / 6 },
  },
  {
    title: 'Curva paramétrica',
    note: 'Dibuja la curva $x = \\sin(3t)$, $y = \\sin(2t)$',
    solution: '1. Es una curva de Lissajous\n2. Frecuencias $3$ y $2$\n3. Se cierra en $t = 2\\pi$',
    visual: { kind: 'parametric', f: 'sin(3t)', g: 'sin(2t)', a: 0, b: 2 * Math.PI },
  },
  {
    title: 'Derivada por definición (derivación larga)',
    note: 'Deriva $f(x)=\\frac{1}{2}x^2$ por definición',
    solution: [
      "1. Definición: $f'(x)=\\lim_{h\\to 0}\\frac{f(x+h)-f(x)}{h}$",
      '2. Sustituimos: $=\\lim_{h\\to 0}\\frac{\\frac{1}{2}(x+h)^2-\\frac{1}{2}x^2}{h}$',
      '3. Expandimos: $=\\lim_{h\\to 0}\\frac{xh+\\frac{1}{2}h^2}{h}$',
      '4. Simplificamos: $=\\lim_{h\\to 0}\\left(x+\\frac{1}{2}h\\right)$',
      "5. Resultado: $f'(x)=x$",
    ].join('\n'),
    visual: { kind: 'tangent', f: '0.5x^2', a: 1 },
  },
  {
    title: 'Sin dibujo',
    note: "Calcula $V(s)$ si $P = 0.7$, $r = 2$, $\\gamma = 0.9$, $V(s') = 10$",
    solution: "1. Sustituimos: $V(s) = 0.7\\,(2 + 0.9 \\cdot 10)$\n2. Sumamos dentro del paréntesis: $2 + 9 = 11$\n3. Multiplicamos: $0.7 \\cdot 11 = 7.7$",
    visual: null,
  },
  {
    title: 'Respuesta equivocada (la detecta el dispositivo)',
    note: 'Resuelve: $x^2 + 2x - 3 = 0$',
    solution: '1. Factorizamos: $(x+3)(x-1) = 0$\n2. Las soluciones son $x = 2$ y $x = -3$',
    visual: { kind: 'graph', f: 'x^2+2x-3' },
  },
  {
    title: 'Una sola frase (también es un video)',
    note: 'Resuelve $x - 3 = 0$',
    solution: 'La solución es $x = 3$',
    visual: { kind: 'graph', f: 'x-3' },
  },
  {
    title: 'Derivación larga (8 pasos)',
    note: 'Ecuación cuadrática: $x^2 - 5x + 6 = 0$ usando la fórmula general',
    solution: [
      '1. Identificamos los coeficientes: $a = 1$, $b = -5$, $c = 6$',
      '2. Escribimos la fórmula general: $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$',
      '3. Sustituimos: $x = \\frac{5 \\pm \\sqrt{25 - 24}}{2}$',
      '4. Calculamos el discriminante: $25 - 24 = 1$',
      '5. Su raíz es $\\sqrt{1} = 1$',
      '6. Con el signo más: $x = \\frac{5 + 1}{2} = 3$',
      '7. Con el signo menos: $x = \\frac{5 - 1}{2} = 2$',
      '8. Las soluciones son $x = 2$ y $x = 3$',
    ].join('\n'),
    visual: { kind: 'graph', f: 'x^2-5x+6' },
  },
];

const receipt = (task: Receipt['task'], source: Receipt['source'], model: string, latencyMs: number): Receipt => ({
  task,
  source,
  mode: InferenceMode.PREFER_IN_CLOUD,
  reason: 'solution_quality',
  latencyMs,
  bytesSent: 0,
  imageSent: false,
  model,
  at: 0,
});

function GalleryVideo({ example, trace, at }: { example: Example; trace: boolean; at?: number }) {
  const lines = useMemo(() => {
    const steps = splitSolution(example.solution).map((line) => line.text);
    return steps.length > 0 ? steps : [example.solution];
  }, [example]);
  const check = useMemo(() => verifySolution(example.note, lines[lines.length - 1] ?? '', example.visual?.f ?? null), [example, lines]);
  const capture = { receipts: [receipt('read', 'in_cloud', 'gemini-3.5-flash-lite', 1800), receipt('analyze', 'in_cloud', 'gemini-3.5-flash-lite', 900)], textBy: 'ai' } as unknown as Capture;
  const aid = {
    plan: 'Factorizar y usar el producto nulo',
    memory: ['factorización'],
    attempts: [receipt('help', 'in_cloud', 'gemini-3.8-flash', 4100)],
    receipt: receipt('help', 'in_cloud', 'gemini-3.8-flash', 4100),
    check,
    repaired: false,
    visual: example.visual,
  } as unknown as StudyAid;
  return (
    <article className="aid">
      <h3>{example.title}</h3>
      <SolutionVideo title={example.note} lines={lines} spec={example.visual} check={check} autoplay={at === undefined ? 'mount' : 'none'} startAt={at} />
      {trace && <AgentTrace capture={capture} aid={aid} />}
    </article>
  );
}

/** The waiting board, with a clock that counts like the real one will, and the real sentence under it. */
function FieldDemo() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <article className="aid">
      <h3>Esperando a la nube</h3>
      <SolvingField label="Resolviendo…" seconds={seconds} sublabel="Un modelo en la nube lo razona; luego este dispositivo comprueba la respuesta, sin IA." />
    </article>
  );
}

export default function DevGallery() {
  const query = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
  const only = query.get('only');
  const fieldOnly = query.has('field');
  // `?at=5000` opens every video paused at 5 s, for still frames that do not depend on load times.
  const at = query.has('at') ? Number(query.get('at')) : undefined;
  const shown = only !== null ? EXAMPLES.filter((_, i) => String(i) === only) : fieldOnly ? [] : EXAMPLES;
  return (
    <div className="stack">
      <h1 className="page-title">Visuals</h1>
      {shown.map((example) => (
        <GalleryVideo key={example.title} example={example} trace={example === EXAMPLES[0]} at={at} />
      ))}
      {(only === null || fieldOnly) && <FieldDemo />}
    </div>
  );
}
