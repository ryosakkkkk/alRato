import { describe, expect, it } from 'vitest';
import { splitSolution } from '../src/core/solution';

describe('splitSolution', () => {
  it('keeps the step numbers the model wrote and drops the markers', () => {
    const steps = splitSolution('1. Multiply by -1: $x^2+2x-3=0$\n2) Factor: $(x+3)(x-1)=0$\n3. Answer: $x=1$');
    expect(steps).toEqual([
      { n: 1, text: 'Multiply by -1: $x^2+2x-3=0$' },
      { n: 2, text: 'Factor: $(x+3)(x-1)=0$' },
      { n: 3, text: 'Answer: $x=1$' },
    ]);
  });

  it('reads bullets and plain lines as steps without a number', () => {
    expect(splitSolution('- Isolate $x$\n* Divide by 2\nDone')).toEqual([
      { n: null, text: 'Isolate $x$' },
      { n: null, text: 'Divide by 2' },
      { n: null, text: 'Done' },
    ]);
  });

  it('skips blank lines and empty items', () => {
    expect(splitSolution('\n1.\n\n2. Second\n-\n3. Third\n')).toEqual([
      { n: 2, text: 'Second' },
      { n: 3, text: 'Third' },
    ]);
  });

  it('returns no steps for a single sentence, so the caller shows plain text', () => {
    expect(splitSolution('Only one sentence with $x$.')).toEqual([]);
    expect(splitSolution('')).toEqual([]);
  });

  it('turns a paragraph into one step per sentence, never splitting inside math', () => {
    const prose =
      'First, substitute the values: $2 + 0.9 \\cdot 10$. Next, add the reward: $2+9=11$. Finally, multiply: $0.7 \\cdot 11 = 7.7$. Thus, $V(s)=7.7$.';
    expect(splitSolution(prose).map((s) => s.text)).toEqual([
      'First, substitute the values: $2 + 0.9 \\cdot 10$.',
      'Next, add the reward: $2+9=11$.',
      'Finally, multiply: $0.7 \\cdot 11 = 7.7$.',
      'Thus, $V(s)=7.7$.',
    ]);
  });

  it('pulls a result back inside the math when the model closed it too early', () => {
    expect(splitSolution('1. Multiply $0.9 \\cdot 10 = $ 9\n2. Add $2 + 9 =$11\n3. So $V(s) = $ 7.7.').map((s) => s.text)).toEqual([
      'Multiply $0.9 \\cdot 10 = 9$',
      'Add $2 + 9 = 11$',
      'So $V(s) = 7.7$.',
    ]);
    expect(splitSolution('1. It costs $5 and\n2. then $x = 2$').map((s) => s.text)).toEqual(['It costs $5 and', 'then $x = 2$']);
  });

  it('splits Spanish sentences that start with an accent or an opening mark', () => {
    expect(splitSolution('Primero suma. Ésta es la clave. ¿Ves el patrón?').map((s) => s.text)).toEqual([
      'Primero suma.',
      'Ésta es la clave.',
      '¿Ves el patrón?',
    ]);
  });

  it('takes off the next step number from a paragraph numbered inline', () => {
    // What the solver wrote on November 30, 2026: every step in one paragraph, then the answers.
    const paragraph =
      '1. Factor the quadratic expression $(x - 3)(x + 1) = 0$. 2. Set the first factor to zero $x - 3 = 0$. ' +
      '3. Add three to both sides $x = 3$. 4. Set the second factor to zero $x + 1 = 0$. ' +
      '5. Subtract one from both sides $x = -1$. Solutions: $x = -1$ and $x = 3$';
    expect(splitSolution(paragraph).map((s) => s.text)).toEqual([
      'Factor the quadratic expression $(x - 3)(x + 1) = 0$.',
      'Set the first factor to zero $x - 3 = 0$.',
      'Add three to both sides $x = 3$.',
      'Set the second factor to zero $x + 1 = 0$.',
      'Subtract one from both sides $x = -1$.',
      'Solutions: $x = -1$ and $x = 3$',
    ]);
    // Without the full stop, after the math.
    expect(splitSolution('1. Factor $(x - 3)(x + 1) = 0$ 2. Solve $x = 3$').map((s) => s.text)).toEqual([
      'Factor $(x - 3)(x + 1) = 0$',
      'Solve $x = 3$',
    ]);
  });

  it('closes math the model opened with "$(" and ended with ")"', () => {
    // Also written by the solver on November 30, 2026.
    const text =
      '1. Factor the expression: $(x^2 - 2x - 3 = (x - 3)(x + 1) = 0)\n2. Set first factor to zero: $(x - 3 = 0)\n' +
      '3. Solve first equation: $(x - 3 = 0 \\implies x = 3).\n4. Solutions: $x = 3$ and $x = -1$';
    expect(splitSolution(text).map((s) => s.text)).toEqual([
      'Factor the expression: $x^2 - 2x - 3 = (x - 3)(x + 1) = 0$',
      'Set first factor to zero: $x - 3 = 0$',
      'Solve first equation: $x - 3 = 0 \\implies x = 3$.',
      'Solutions: $x = 3$ and $x = -1$',
    ]);
    // Balanced math and prices are left alone.
    expect(splitSolution('1. Expand $(a + b)^2$\n2. It costs $5 (about)').map((s) => s.text)).toEqual([
      'Expand $(a + b)^2$',
      'It costs $5 (about)',
    ]);
  });

  it('keeps a number that ends a sentence when it is not the next step', () => {
    expect(splitSolution('Divide both sides by 2. Then add 3. Finally $x = 4$.').map((s) => s.text)).toEqual([
      'Divide both sides by 2.',
      'Then add 3.',
      'Finally $x = 4$.',
    ]);
    // Out of order: left as it was written.
    expect(splitSolution('1. Factor $x^2 - 1 = 0$. 3. Solve $x = 1$.').map((s) => s.text)).toEqual([
      'Factor $x^2 - 1 = 0$. 3.',
      'Solve $x = 1$.',
    ]);
  });
});

describe('a transcription that forgot its $ signs', () => {
  it('shows a line of plain math as math, and keeps text as text', async () => {
    const { bareMath } = await import('../src/ui/MathText');
    expect(bareMath('-x^{2} - 2x + 3 = 0')).toBe('$-x^{2} - 2x + 3 = 0$');
    expect(bareMath('\\sin^2 x + \\cos^2 x = 1')).toBe('$\\sin^2 x + \\cos^2 x = 1$');
    expect(bareMath('Ejercicio 1')).toBe('Ejercicio 1');
    expect(bareMath('Resuelve: x = 2')).toBe('Resuelve: x = 2');
    expect(bareMath('Ya tiene $x = 2$')).toBe('Ya tiene $x = 2$');
  });
});

describe('a line break escaped twice by the model', () => {
  it('becomes a real break before a step number, and nowhere else', async () => {
    const { unescapeStepBreaks } = await import('../src/ai/validate');
    expect(unescapeStepBreaks('7. Calcular $x = 3$\\n8. Sustituir: $y = -3$')).toBe('7. Calcular $x = 3$\n8. Sustituir: $y = -3$');
    expect(unescapeStepBreaks('$a \\neq b$ y $\\nabla f$')).toBe('$a \\neq b$ y $\\nabla f$');
    expect(unescapeStepBreaks('Despejar: $x^2 = 6$\\nSoluciones: $x = \\pm\\sqrt{6}$')).toBe('Despejar: $x^2 = 6$\nSoluciones: $x = \\pm\\sqrt{6}$');
    expect(unescapeStepBreaks('$\\nu = 2$ y $\\notin A$')).toBe('$\\nu = 2$ y $\\notin A$');
  });
});
