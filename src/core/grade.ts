import { compileExpression, evaluateConstant } from './plot';
import { splitSolution } from './solution';
import { explicitAnswers, statedResult } from './verifier';
import { statedNumbers } from './verify';

/*
 * Grading a worked solution against a known answer, for the evaluation of the solver. This is not
 * the device check the student sees: the device check never knows the answer and only tests what
 * it can prove. Here the answer is known, so every exercise can be marked right or wrong.
 */

export type AnswerKind = 'roots' | 'system' | 'derivative_function' | 'derivative_value' | 'integral_value' | 'antiderivative' | 'value' | 'other';

export interface KnownAnswer {
  answerKind: AnswerKind;
  /** Plain notation: "2, 3" for roots, "3x^2+2" for a derivative, "8/3" for a value. */
  answer: string;
  /** Decimal values of the answer when it is numbers. */
  numeric: number[];
}

export interface Grade {
  /** null when the solution could not be read well enough to judge. */
  correct: boolean | null;
  reason: string;
  stated: string;
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b)) + 0.006;

/**
 * Exact values such as \frac{-1-\sqrt{7}}{3}: every coordinate of a pair "(a, b)" and every right side
 * of "x = ...", "y = ...", evaluated as a constant.
 */
function exactValues(text: string): number[] {
  const math = [...text.matchAll(/\$([^$]+)\$/g)].map((m) => m[1]).join(' ; ') || text;
  const flat = math.replace(/\\left|\\right/g, '').replace(/−/g, '-');
  const parts: string[] = [];
  // Split the inside of each "(a, b)" at its top-level comma.
  for (const m of flat.matchAll(/\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
    let depth = 0;
    let last = 0;
    const inner = m[1];
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (ch === '{' || ch === '(') depth += 1;
      else if (ch === '}' || ch === ')') depth -= 1;
      else if (ch === ',' && depth === 0) {
        parts.push(inner.slice(last, i));
        last = i + 1;
      }
    }
    parts.push(inner.slice(last));
  }
  for (const m of flat.matchAll(/[xy]\s*=\s*([^=;,]+)/g)) parts.push(m[1]);
  return parts.map((p) => evaluateConstant(p.trim())).filter((v): v is number => v !== null);
}

/** The last line of a solution, where the answer is stated. */
export function finalLineOf(body: string): string {
  const lines = splitSolution(body);
  return lines.at(-1)?.text ?? body;
}

function sameFunction(a: string, b: string, upToConstant: boolean): boolean | null {
  const fa = compileExpression(a, { maxChars: 200, requireVariable: false });
  const fb = compileExpression(b, { maxChars: 200, requireVariable: false });
  if (!fa || !fb) return null;
  const xs = [-2.3, -1.7, -0.9, -0.35, 0.45, 1.15, 1.85, 2.6];
  let offset: number | null = null;
  let compared = 0;
  for (const x of xs) {
    const va = fa(x);
    const vb = fb(x);
    if (!Number.isFinite(va) || !Number.isFinite(vb)) continue;
    compared += 1;
    const d = va - vb;
    if (upToConstant) {
      offset ??= d;
      if (Math.abs(d - offset) > 1e-3 * Math.max(1, Math.abs(vb)) + 1e-4) return false;
    } else if (!near(va, vb)) {
      return false;
    }
  }
  return compared >= 4 ? true : null;
}

/** "No tiene solución real", "sin solución", "∅", "no real solutions"... */
const NO_SOLUTION = /no\s+(?:tiene|hay|existe|existen|posee)|sin\s+soluci|ninguna\s+soluci|no\s+se\s+cortan|no\s+(?:real|solution)|has\s+no|there\s+(?:is|are)\s+no|do(?:es)?\s+not\s+(?:intersect|meet|cross)|∅|\\emptyset|\\varnothing|exterior/i;

export function gradeSolution(body: string, known: KnownAnswer): Grade {
  const finalLine = finalLineOf(body);
  // An exercise with no real solution: right only when the solution says so and gives no value.
  if ((known.answerKind === 'roots' || known.answerKind === 'system') && known.numeric.length === 0) {
    const says = NO_SOLUTION.test(finalLine) || NO_SOLUTION.test(body.slice(-400));
    const values = explicitAnswers(finalLine);
    const correct = says && values.length === 0;
    return { correct, reason: correct ? 'says there is no real solution' : says ? 'says no solution but also gives values' : 'expected no real solution', stated: finalLine };
  }
  switch (known.answerKind) {
    case 'roots': {
      const stated = explicitAnswers(finalLine);
      const expected = known.numeric;
      if (stated.length === 0) {
        const loose = statedNumbers(finalLine);
        const all = expected.length > 0 && expected.every((e) => loose.some((s) => near(s, e)));
        return { correct: all ? true : null, reason: all ? 'all roots appear in the final line' : 'no "x = ..." answer to read', stated: finalLine };
      }
      let missing = expected.filter((e) => !stated.some((s) => near(s, e)));
      const extra = stated.filter((s) => !expected.some((e) => near(s, e)));
      let split = false;
      if (missing.length > 0 && extra.length === 0) {
        // The answers split over the last two lines ("the positive one... the negative one...") still count.
        const lastTwo = splitSolution(body).slice(-2).flatMap((line) => explicitAnswers(line.text));
        const stillMissing = expected.filter((e) => !lastTwo.some((s) => near(s, e)));
        split = stillMissing.length === 0;
        if (split) missing = [];
      }
      const correct = missing.length === 0 && extra.length === 0;
      return {
        correct,
        reason: correct ? (split ? 'roots match (split over the last two lines)' : 'roots match') : `missing ${missing.join(', ') || 'none'}; extra ${extra.join(', ') || 'none'}`,
        stated: stated.join(', '),
      };
    }
    case 'system': {
      // A system's answer often spans its last lines ("x = 3", then "y = -3"), so those count too.
      const lines = splitSolution(body).map((line) => line.text);
      const tail = lines.slice(-3).join(' ');
      const found = (text: string) => {
        const values = [...statedNumbers(text), ...exactValues(text)];
        return known.numeric.filter((e) => !values.some((s) => near(s, e)));
      };
      const missing = found(finalLine).length === 0 ? [] : found(tail);
      return { correct: missing.length === 0, reason: missing.length === 0 ? 'every value appears' : `missing ${missing.join(', ')}`, stated: finalLine };
    }
    case 'derivative_function':
    case 'antiderivative': {
      const result = statedResult(finalLine);
      if (!result) return { correct: null, reason: 'no result to read', stated: finalLine };
      const same = sameFunction(result, known.answer, known.answerKind === 'antiderivative');
      return { correct: same, reason: same === null ? 'could not compare the expressions' : same ? 'expressions agree' : 'expressions differ', stated: result };
    }
    case 'derivative_value':
    case 'integral_value':
    case 'value': {
      const expected = known.numeric[0] ?? evaluateConstant(known.answer);
      if (expected === null || expected === undefined) return { correct: null, reason: 'no known value', stated: finalLine };
      const result = statedResult(finalLine);
      const value = (result ? evaluateConstant(result) : null) ?? statedNumbers(finalLine).at(-1) ?? null;
      if (value === null) return { correct: null, reason: 'no value to read', stated: finalLine };
      return { correct: near(value, expected), reason: near(value, expected) ? 'value matches' : `got ${value}, expected ${expected}`, stated: String(value) };
    }
    default:
      return { correct: null, reason: 'not graded', stated: finalLine };
  }
}
