import { describe, expect, it } from 'vitest';
import { explicitAnswers, statedAnswers, verifySolution } from '../src/core/verifier';

/*
 * How the device reads the answers on a final line, and the verdicts that depend on it. Every case
 * here came from an independent review: a wrong reading here means a false "checked" or a correct
 * solution flagged as wrong.
 */

describe('answers that the text rejects', () => {
  it('never lets a rejection spill onto the next answer, so a wrong kept answer is caught', () => {
    // Only x = -1 solves sqrt(x + 2) = -x; the solution rejects it and keeps the wrong x = 2.
    for (const line of [
      '$x = -1$ no es solución, por tanto $x = 2$',
      '$x = -1$ es extraña; $x = 2$',
      '$x = -1$ fails; $x = 2$',
      '$x = -1$ is extraneous, so $x = 2$',
    ]) {
      expect(statedAnswers(line).kept, line).toEqual([2]);
      expect(verifySolution('Resuelve $\\sqrt{x + 2} = -x$', line)?.status, line).toBe('mismatch');
    }
  });

  it('reads the rejection in the clause after the value, and a verb before it', () => {
    expect(statedAnswers('$x = 2$; $x = 0$, que no cumple la ecuación')).toEqual({ kept: [2], rejected: [0] });
    expect(statedAnswers('Descartamos $x = -1$ y nos quedamos con $x = 2$')).toEqual({ kept: [2], rejected: [-1] });
    expect(statedAnswers('Son $x = 6$ amigos ($x = -8$ se descarta por ser negativo)')).toEqual({ kept: [6], rejected: [-8] });
  });

  it('ignores negated rejections', () => {
    expect(explicitAnswers('$x = 2$ y $x = 3$ (ninguna es extraña)')).toEqual([2, 3]);
    expect(explicitAnswers('Both roots check out, none is extraneous: $x = 2$ and $x = 3$')).toEqual([2, 3]);
    expect(verifySolution('Resuelve $x^2 - 5x + 6 = 0$', '$x = 2$ y $x = 3$; no hay que descartar ninguna')?.status).toBe('verified');
  });

  it('flags an answer that rejects a genuine root of the equation', () => {
    expect(verifySolution('Resuelve $x^3 = x$', '$x = 1$ y $x = -1$; $x = 0$ se descarta')?.status).toBe('mismatch');
  });

  it('does not confirm a line whose only numbers are rejected', () => {
    expect(verifySolution('Resuelve $\\sqrt{x + 2} = -x$', '$x = -1$ no es solución, así que no hay solución real')?.status).not.toBe('verified');
  });
});

describe('answers written in other common ways', () => {
  it('reads answers after an arrow, "therefore", \\quad or a line break', () => {
    const note = 'Resuelve $x^2 - 5x + 6 = 0$';
    for (const line of [
      '$(x-2)(x-3) = 0 \\Rightarrow x = 2$ o $x = 3$',
      '$x^2 - 5x + 6 = 0 \\implies x = 2$ o $x = 3$',
      '$\\therefore x = 2$ o $x = 3$',
      '$x_1 = 2 \\quad x_2 = 3$',
      '$x_1 = 2 \\\\ x_2 = 3$',
    ]) {
      expect(verifySolution(note, line)?.status, line).toBe('verified');
    }
  });

  it('continues a list with fractions and roots inside one piece of math', () => {
    expect(explicitAnswers('$x = -3, \\frac{1}{2}$')).toEqual([-3, 0.5]);
    expect(verifySolution('Resuelve $2x^2 + 5x - 3 = 0$', '$x = -3, \\frac{1}{2}$')?.status).toBe('verified');
    expect(verifySolution('Resuelve $x^2 = 2$', '$x = \\sqrt{2}, -\\sqrt{2}$')?.status).toBe('verified');
  });

  it('does not take unrelated numbers in other pieces as answers', () => {
    expect(explicitAnswers('$x = 1$ (multiplicidad $2$) y $x = -2$')).toEqual([1, -2]);
    expect(verifySolution('Resuelve $x^3 - 3x + 2 = 0$', '$x = 1$ (multiplicidad $2$) y $x = -2$')?.status).toBe('verified');
    expect(verifySolution('Resuelve $x^2 + 2x - 3 = 0$', '$x = 1$ y $x = -3$ ($2$ soluciones reales)')?.status).toBe('verified');
  });

  it('accepts rounded answers for both roots', () => {
    expect(verifySolution('Resuelve $x^2 = 99.5$', '$x \\approx 10.0$ o $x \\approx -10.0$')?.status).toBe('verified');
  });
});

describe('cases from the second review', () => {
  it('reads a rejection label as rejecting the value after it, not the one before', () => {
    expect(statedAnswers('Solución: $x = 2$ (raíz extraña: $x = -1$)')).toEqual({ kept: [2], rejected: [-1] });
    expect(verifySolution('Resuelve $\\sqrt{x + 2} = -x$', 'Solución: $x = 2$ (raíz extraña: $x = -1$)')?.status).toBe('mismatch');
  });

  it('treats "no ... extrañas" as a negation', () => {
    expect(verifySolution('Resuelve $x^2 - 5x + 6 = 0$', '$x = 2$ y $x = 3$ (no hay soluciones extrañas)')?.status).toBe('verified');
  });

  it('does not count the numbers inside an equation as answers', () => {
    expect(verifySolution('Resuelve $x^3 - x = 0$', '$x^2 - 1 = 0 \\Rightarrow x = 1$ o $x = -1$')?.status).toBe('mismatch');
  });

  it('accepts one root when the exercise asks for one', () => {
    expect(verifySolution('Find the larger root of $x^2 - 5x + 6 = 0$.', '$x = 3$')?.status).toBe('verified');
    expect(verifySolution('Resuelve en $\\mathbb{N}$: $x^2 - x - 6 = 0$', '$x = 3$')?.status).toBe('verified');
  });

  it('gives no verdict when it is unclear which value a rejection means', () => {
    const note = 'Resuelve $\\sqrt{x + 2} = -x$';
    for (const line of [
      'Solution: $x = 2$ (extraneous root $x = -1$)',
      'Solución: $x = 2$ (se descartó $x = -1$)',
      'Solución: $x = 2$ (se elimina $x = -1$)',
      'Candidatas: $x = -1$ y $x = 2$, pero la primera es extraña',
      'Candidates $x = -1$ and $x = 2$, but the first one is extraneous',
    ]) {
      expect(verifySolution(note, line)?.status, line).not.toBe('verified');
    }
  });

  it('keeps both values of "neither … nor … is extraneous"', () => {
    expect(verifySolution('Resuelve $x^2 - 5x + 6 = 0$', 'Neither $x = 2$ nor $x = 3$ is extraneous')?.status).toBe('verified');
  });

  it('knows more ways an exercise limits its answers', () => {
    expect(verifySolution('Resuelve en $\\mathbb{R}^+$: $x^2 = 4$', '$x = 2$')?.status).toBe('verified');
    expect(verifySolution('Resuelve $x^2 = 4$ en $(0, 5)$', '$x = 2$')?.status).toBe('verified');
  });

  it('drops a candidate that the line later rejects', () => {
    const line = 'Los candidatos son $x = -1$ y $x = 2$; como $x = -1$ no cumple, la solución es $x = 2$';
    expect(statedAnswers(line).kept).toEqual([2]);
    expect(verifySolution('Resuelve $\\sqrt{x + 2} = x$', line)?.status).toBe('verified');
  });
});

describe('false alarms found on real solutions', () => {
  it('reads a derivative at a point written with \\left( \\right)', () => {
    const check = verifySolution('Sea $f(x) = \\sin^3(3x)$. Calcula $f\'\\left(\\frac{\\pi}{9}\\right)$.', "Resultado: $f'\\left(\\frac{\\pi}{9}\\right) = \\frac{27}{8}$.");
    expect(check?.kind).toBe('derivative_at');
    expect(check?.status).toBe('verified');
  });

  it('never compares a number with a whole derivative function', () => {
    expect(verifySolution("Sea $f(x) = x^3$. Calcula la derivada en el punto pedido.", "$f' = 12$")).toBeNull();
  });

  it('does not take a given value such as "x = 0" as the equation to solve', () => {
    const note =
      'La velocidad de una partícula es $v(t) = 5 - 2t^2$. En $t = 0$ el objeto está en $x = 0$. ¿Cuál es el desplazamiento positivo máximo?';
    expect(verifySolution(note, 'El resultado es $x = \\frac{5\\sqrt{10}}{3}$.')?.status).not.toBe('mismatch');
  });
});

describe('when the lost-root check stays quiet', () => {
  it('skips word problems and everyday words do not switch it off', () => {
    const word = 'Un grupo de amigos alquila una casa por 600 soles. Si fueran dos más, cada uno pagaría 25 soles menos. Resuelve $\\frac{600}{x} - \\frac{600}{x + 2} = 25$.';
    expect(verifySolution(word, 'Son $x = 6$ amigos ($x = -8$ se descarta por ser negativo)')?.status).toBe('verified');
    expect(verifySolution('Resuelve sin calculadora $x^3 = x$', '$x = 1$ o $x = -1$')?.status).toBe('mismatch');
    expect(verifySolution('Solve for x: $x^3 = 4x$', '$x = 2$ or $x = -2$')?.status).toBe('mismatch');
  });

  it('skips the equation taken from the solver picture, whose domain may be wider', () => {
    const typed = 'Resuelve la ecuación irracional √(x+7) = x + 1';
    expect(verifySolution(typed, '$x = 2$; $x = -3$ no cumple', 'x^2 + x - 6')?.status).toBe('verified');
  });
});
