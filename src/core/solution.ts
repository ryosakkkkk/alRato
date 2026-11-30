/** One line of a worked solution: a numbered step, a bullet or a plain sentence. */
export interface SolutionLine {
  /** The number the model wrote for this step, when it wrote one. */
  n: number | null;
  /** The line without its list marker. Keeps the $...$ math for MathText. */
  text: string;
}

// The text after a marker is optional, so a bare "1." or "-" is recognised and then skipped as empty.
const NUMBERED = /^(\d{1,2})[.)](?:\s+(.*))?$/;
const BULLET = /^[-*•](?:\s+(.*))?$/;
const MATH = /(\$\$[^$]+\$\$|\$[^$\n]+\$)/;

/**
 * Splits a paragraph into sentences, never inside $...$ math, so "0.7 · 11 = 7.7" stays whole.
 * A sentence ends at . ! or ? followed by a space and a capital letter or an opening mark.
 */
function sentences(paragraph: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const piece of paragraph.split(MATH)) {
    if (MATH.test(piece) && piece.startsWith('$')) {
      current += piece;
      continue;
    }
    const parts = piece.split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÑ¿¡])/);
    parts.forEach((part, i) => {
      if (i > 0) {
        out.push(current);
        current = '';
      }
      current += part;
    });
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * Models sometimes close the math before the result, as in "$2 + 9 = $ 11". The result is pulled
 * back inside, "$2 + 9 = 11$", so the step renders as one formula instead of raw dollar signs.
 */
export function tidyMath(line: string): string {
  // "$(x - 3 = 0)" with no closing $: the model opened the math with "$(" and closed it with ")".
  if ((line.match(/\$/g) ?? []).length === 1) {
    const open = /^([^$]*)\$\((.+)\)(\s*[.,;:]?\s*)$/.exec(line);
    if (open) line = `${open[1]}$${open[2]}$${open[3]}`;
  }
  return line.replace(/\$([^$\n]*?=)\s*\$\s*([−-]?\s?\d+(?:[.,]\d+)?)(?![\d$])/g, (_, expr: string, result: string) => `$${expr} ${result.replace(/\s/g, '')}$`);
}

/** A step number left at the end of a sentence, after its full stop or its math: "…= 0$. 2." */
const TRAILING_NUMBER = /([.!?:;$)])\s+(\d{1,2})[.)]$/;

/**
 * A paragraph numbered inline, "1. Factor $…$. 2. Set … 3. Add …", splits into sentences that each end
 * with the next step's number. Those numbers are taken off, but only when they count up from the
 * paragraph's own first number, so "Divide by 2." is never touched.
 */
function dropInlineNumbers(parts: string[], first: number | null): string[] {
  const found = parts.map((part, i) => (i < parts.length - 1 ? TRAILING_NUMBER.exec(part) : null));
  const numbers = found.flatMap((match) => (match ? [Number(match[2])] : []));
  const inOrder = numbers.length > 0 && numbers.every((n, i) => n === (first ?? 1) + 1 + i);
  if (!inOrder) return parts;
  return parts.map((part, i) => (found[i] ? part.replace(TRAILING_NUMBER, '$1') : part));
}

function lineOf(raw: string): SolutionLine | null {
  const line = tidyMath(raw.trim());
  if (!line) return null;
  const numbered = NUMBERED.exec(line);
  const bullet = numbered ? null : BULLET.exec(line);
  const body = (numbered ? (numbered[2] ?? '') : bullet ? (bullet[1] ?? '') : line).trim();
  return body ? { n: numbered ? Number(numbered[1]) : null, text: body } : null;
}

/**
 * Splits a worked solution into steps. The model is asked for one step per line; when it writes
 * one paragraph instead ("First, … Next, … Finally, …"), its sentences become the steps. The stepper
 * draws its own markers, so a leading "1." or "-" is taken off. Returns no steps when there is no
 * sequence at all (a single sentence), so the caller can show plain text.
 */
export function splitSolution(text: string): SolutionLine[] {
  let lines = text.split('\n').map(lineOf).filter((line): line is SolutionLine => line !== null);
  if (lines.length === 1) {
    lines = dropInlineNumbers(sentences(lines[0].text), lines[0].n).map((sentence) => ({ n: null, text: sentence }));
  }
  return lines.length >= 2 ? lines : [];
}
