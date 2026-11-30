import { mainMath } from './morph';
import { compileExpression, evaluateConstant, frameFunction, plainMath, type Fn } from './plot';
import { statedNumbers } from './verify';

/*
 * The verifier: the device's own check of a worked solution, with no model involved. It reads the
 * exercise from the student's note, recognises what kind of task it is, and tests the final answer
 * with arithmetic: an equation's answers are put back into it, a derivative is compared with the
 * slope of the function, an integral with a numeric integration. When it cannot tell, it says
 * nothing rather than guess.
 */

export type CheckStatus = 'verified' | 'mismatch';

export type SolutionCheck =
  | {
      kind: 'equation';
      status: CheckStatus;
      /** Each answer the solution gives, the value of left side minus right side there, and whether it holds. */
      values: { x: number; y: number; ok: boolean }[];
      /** Where the equation really holds, as far as the device can find them. */
      roots: number[];
      /** Real solutions the device found that the final answer leaves out. */
      missing?: number[];
    }
  | {
      kind: 'derivative' | 'antiderivative';
      status: CheckStatus;
      /** How many sample points were compared. */
      points: number;
      /** The point that disagrees most, when there is one. */
      worst: { x: number; expected: number; stated: number } | null;
    }
  | {
      kind: 'derivative_at';
      status: CheckStatus;
      at: number;
      computed: number;
      stated: number;
    }
  | {
      /** A calculation with no unknown, such as sin(π/6) = 1/2: both sides are evaluated. */
      kind: 'integral' | 'arithmetic';
      status: CheckStatus;
      computed: number;
      stated: number;
    };

type Task =
  | { kind: 'integral'; f: Fn; a: number; b: number }
  | { kind: 'antiderivative'; f: Fn }
  | { kind: 'derivative'; f: Fn; at: number | null }
  /** `fromModel`: the equation came from the solver's picture, not from the note, so its domain may be wider. */
  | { kind: 'equation'; F: Fn; fromModel?: boolean };

const MATH = /\$\$([^$]+)\$\$|\$([^$\n]+)\$/g;
const mathOf = (text: string): string[] => [...text.matchAll(MATH)].map((m) => (m[1] ?? m[2]).trim());
/** The math of a note: its $...$ pieces, or the whole text when it has none. */
const mathPieces = (text: string): string[] => {
  const pieces = mathOf(text);
  return pieces.length > 0 ? pieces : text.split('\n');
};

const MAX_EXPR = 200;

/** Takes off one pair of brackets around the whole expression: "(x^3 + 1)" but not "(x+1)(x-1)". */
function unwrap(source: string): string {
  const s = source.trim();
  if (!/^[[(]/.test(s)) return s;
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '(' || s[i] === '[') depth += 1;
    else if (s[i] === ')' || s[i] === ']') depth -= 1;
    if (depth === 0 && i < s.length - 1) return s;
  }
  return depth === 0 ? s.slice(1, -1) : s;
}
const fnOf = (source: string, requireVariable = true): Fn | null =>
  compileExpression(source.trim(), { maxChars: MAX_EXPR, requireVariable });
const unbrace = (s: string) => s.trim().replace(/^\{([^{}]*)\}$/, '$1');
const tidyIntegral = (s: string) =>
  s
    .replace(/∫/g, '\\int ')
    .replace(/\\mathrm\s*\{\s*d\s*\}/g, 'd')
    .replace(/\\[dt]?frac\s*\{\s*d\s*\}\s*\{\s*d\s*x\s*\}/g, '\\ddx ');

const INT_DEF = /\\int\s*_\s*(\{[^{}]*\}|[^\s^{}]+)\s*\^\s*(\{[^{}]*\}|[^\s{}]+)\s*(.+?)\s*(?:\\[,;!]\s*)*d\s*x(?![a-z])/;
const INT_INDEF = /\\int\s*(?![_^\s]*[_^])(.+?)\s*(?:\\[,;!]\s*)*d\s*x(?![a-z])/;
const DERIVATIVE_WORDS = /deriv|\\ddx|f\s*'|f\s*\^\s*\{?\s*\\prime|y\s*'|d\s*y\s*\/\s*d\s*x|dy\s*\}\s*\{\s*dx/i;
const EQUATION_WORDS = /resuelv|resolver|soluci|ra[ií]z|ra[ií]ces|ceros?\b|despej|solve|roots?\b|zeros?\b|intersec|corta/i;

/** Recognises the task in a note. Only what the device can check for sure gets a task. */
function detectTask(note: string, modelEquation: string | null): Task | null {
  const pieces = mathPieces(note).map(tidyIntegral);

  for (const piece of pieces) {
    const m = INT_DEF.exec(piece);
    if (!m) continue;
    const a = evaluateConstant(unbrace(m[1]));
    const b = evaluateConstant(unbrace(m[2]));
    const f = fnOf(m[3], false);
    if (a !== null && b !== null && f && a !== b) return { kind: 'integral', f, a, b };
  }
  for (const piece of pieces) {
    const m = INT_INDEF.exec(piece);
    if (!m || /\\int\s*_/.test(piece)) continue;
    const f = fnOf(m[1], false);
    if (f) return { kind: 'antiderivative', f };
  }

  const tidyNote = tidyIntegral(note);
  if (DERIVATIVE_WORDS.test(tidyNote)) {
    let f: Fn | null = null;
    for (const piece of pieces) {
      const afterOperator = /\\ddx\s*(.+)$/.exec(piece);
      const definition = /(?:^|[^'\w])(?:[fgh]\s*\(\s*x\s*\)|y)\s*=\s*([^=]+)$/.exec(piece);
      const source = afterOperator?.[1] ?? definition?.[1];
      if (source && !/'|\\prime/.test(source)) f = fnOf(unwrap(source));
      if (f) break;
    }
    if (f) {
      const point =
        /[fgh]\s*'\s*(?:\\left\s*)?\(\s*([^)x]+?)\s*(?:\\right\s*)?\)/.exec(tidyNote) ?? /(?:en|at)\s+\$?\s*x\s*=\s*([−-]?[\d.,]+)/i.exec(note);
      const at = point ? evaluateConstant(point[1].replace('−', '-')) : null;
      return { kind: 'derivative', f, at };
    }
    return null;
  }

  // A system such as y = 2x + 1, y = x^2 - 2 holds where its two functions meet.
  const parts = pieces.flatMap((piece) => piece.split(/,(?!\d)|;|\\\\|\\quad|&|\\(?:begin|end)\{cases\}/));
  const definitions = parts
    .map((part) => /^\s*(?:[fgh]\s*\(\s*x\s*\)|y)\s*=\s*([^=]+)$/.exec(part)?.[1])
    .filter((rhs): rhs is string => Boolean(rhs && fnOf(rhs)));
  if (definitions.length >= 2) {
    const F = fnOf(`(${plainMath(definitions[0])})-(${plainMath(definitions[1])})`);
    if (F && frameFunction(F).roots.length > 0) return { kind: 'equation', F };
  }

  for (const piece of parts) {
    if (!piece.includes('=')) continue;
    // "x = 0" or "t = 0" states a given value ("en t = 0 el objeto está en x = 0"); it is not an equation to solve.
    const assignment = /^\s*[a-z]\s*=\s*([^=]+)$/i.exec(piece);
    if (assignment && evaluateConstant(assignment[1]) !== null) continue;
    const isDefinition = /^\s*(?:[fgh]\s*\(\s*x\s*\)|y)\s*=/.test(piece);
    if (isDefinition && !EQUATION_WORDS.test(note)) continue;
    const F = fnOf(piece);
    if (F && frameFunction(F).roots.length > 0) return { kind: 'equation', F };
  }
  if (modelEquation && EQUATION_WORDS.test(note)) {
    const F = fnOf(modelEquation);
    if (F) return { kind: 'equation', F, fromModel: true };
  }
  return null;
}

/**
 * Phrases that reject a value: "$x = -1$ es extraña", "$x = 0$, que no cumple", "x = -8 se descarta".
 * They are only looked for in the clause that follows a value, never across a "por tanto" or a comma
 * that starts the next answer, so a rejection never spills onto the answer that is kept.
 */
const REJECT_AFTER =
  /extrañ|extraneous|se\s+descart|descartad|se\s+rechaz|rechazad|se\s+elimin|no\s+(?:es|son)\s+(?:una\s+)?(?:soluci|v[aá]lid|admisible|posible)|no\s+v[aá]lid|inv[aá]lid|no\s+(?:cumple|satisface|sirve|verifica|pertenece|est[aá]\s+en\s+el\s+dominio)|fuera\s+del\s+dominio|(?:is|are)\s+(?:not\s+(?:a\s+)?(?:solution|valid|allowed)|invalid|rejected|discarded)|not\s+(?:a\s+)?(?:solution|valid)|outside\s+the\s+domain|does\s*n[o']t\s+(?:satisfy|work|hold|belong)|\bfails\b/i;
/** Verbs that reject the value right after them: "descartamos $x = -1$". */
const REJECT_BEFORE = /(?:descartamos|rechazamos|eliminamos|excluimos|se\s+descarta|se\s+rechaza|discard(?:ing)?|reject(?:ing)?|exclud(?:e|ing)|excepto|salvo|except)\s*:?\s*$/i;
/** "ninguna es extraña", "no hay soluciones extrañas", "none is extraneous": a negated rejection rejects nothing. */
const NEGATION =
  /\b(?:ningun[ao]?|ningún|none|neither|nor|tampoco|nothing|nada)\b|\bsin\b(?!\s+embargo)|no\s+hay\s+que|\b(?:no|not|ni|never|nunca)\b(?:\s+[a-záéíóúñ]+){0,2}\s*\(?\s*$/i;
/** "Neither $x = 2$ nor $x = 3$ is extraneous", "ni $x = 2$ ni $x = 3$ son extrañas": the values are not rejected. */
const COORDINATED_NEGATION = /\b(?:neither|nor|ni|tampoco)\s*$/i;
/** "la primera es extraña", "the first one is extraneous": a rejection that points at a value by its place. */
const BY_POSITION = /\b(?:primer[ao]?|segund[ao]|otr[ao]|[uú]ltim[ao]|first|second|other|last|former|latter)\b/i;
/** What ends the clause that follows a rejection phrase, so the phrase belongs to the value before it. */
const PHRASE_END = /[,;.)]|\bpor\s+(?:lo\s+)?tanto\b|\bluego\b|\bentonces\b|\bas[ií]\s+que\b|\bso\b|\btherefore\b|\bthus\b|\bhence\b|\bmientras\b|\bwhile\b|\bpero\b|\bbut\b/i;
/**
 * A rejection that labels the value after it: "(raíz extraña: $x = -1$)", "extraneous: $x = -1$".
 * It sits at the end of the text before that value, followed only by a colon, a dash or a bracket.
 */
const REJECT_LABEL = /(?:extrañ[ao]s?|extraneous|descartad[ao]s?|rechazad[ao]s?|no\s+v[aá]lid[ao]s?|inv[aá]lid[ao]s?|rejected|discarded|invalid)\s*[:\-–—(]?\s*$/i;
/** Where the clause of one answer ends and the next begins. */
const CLAUSE_END = /[;.]|,\s*(?:y|o|and|or)?\s*(?=$)|\bpor\s+(?:lo\s+)?tanto\b|\bluego\b|\bentonces\b|\bas[ií]\s+que\b|\bas[ií]\b|\bso\b|\btherefore\b|\bthus\b|\bhence\b|\bmientras\s+que\b|\bwhile\b/i;
/** What separates answers or steps inside one piece of math, written before the LaTeX is simplified. */
const PIECE_BREAKS = /\\(?:quad|qquad|Rightarrow|Longrightarrow|implies|iff|therefore|because|to|lor|vee|land|wedge)(?![a-zA-Z])|\\\\|⇒|→|∴/g;

interface StatedAnswers {
  /** Values the line gives as answers. */
  kept: number[];
  /** Values the line names only to reject them. */
  rejected: number[];
  /** The line rejects something, but which value it means is unclear: the device then gives no verdict. */
  ambiguous?: boolean;
}

function clauseAfter(text: string): string {
  const cut = CLAUSE_END.exec(text);
  return cut ? text.slice(0, cut.index) : text;
}

function clauseBefore(text: string): string {
  const parts = text.split(/[,;.]|\bpor\s+(?:lo\s+)?tanto\b|\bluego\b|\bentonces\b|\bso\b|\btherefore\b|\bthus\b/i);
  return parts.at(-1) ?? text;
}

/** The text between two values ends with a label that rejects the next value ("…(raíz extraña: "). */
function labelsNext(gap: string): boolean {
  const tail = clauseBefore(gap);
  const m = REJECT_LABEL.exec(tail);
  return Boolean(m) && !NEGATION.test(tail.slice(0, m!.index));
}

/** The values one piece of math states for x: "x = 1", "x_2 = -3", "x = \frac{-2 \pm 4}{2}", "S = \{1, -3\}", "x = 2, 3". */
function valuesOf(piece: string): number[] {
  const s = plainMath(piece.replace(PIECE_BREAKS, ' ; '))
    .replace(/\\pm|±/g, '±')
    .replace(/\\(?:approx|simeq)|≈/g, '=')
    .replace(/\\text\s*\{[^}]*\}/g, ' ; ')
    .replace(/\s(?:y|o|ó|u|and|or)\s/g, ' ; ');
  const split = /;|,(?!\d)/;
  const values: number[] = [];
  const evaluate = (raw: string): boolean => {
    const text = raw.replace(/[.:]+\s*$/, '').trim();
    if (!text) return false;
    const variants = text.includes('±') ? [text.replace('±', '+'), text.replace('±', '-')] : [text];
    let found = false;
    for (const variant of variants) {
      const value = evaluateConstant(variant.replace(/^\+/, ''));
      if (value !== null) {
        values.push(value);
        found = true;
      }
    }
    return found;
  };
  for (const set of s.matchAll(/\\\{([^{}]*)\\\}/g)) set[1].split(split).forEach(evaluate);
  // Inside one piece, after "x = 2", a bare constant continues the list: "x = 2, 3" and "x = -3, \frac{1}{2}".
  let continuing = false;
  for (const chunk of s.replace(/\\\{[^{}]*\\\}/g, ' ; ').split(split)) {
    const sides = chunk.split('=');
    if (sides.length < 2) {
      continuing = continuing && evaluate(chunk);
      continue;
    }
    continuing = /^\s*x\s*(?:_\s*(?:\{[^{}]*\}|\w))?\s*$/i.test(sides[0]);
    if (continuing) evaluate(sides[sides.length - 1]);
  }
  return values;
}

/** The answers a line states for x, and the values it rejects, each read from its own clause. */
export function statedAnswers(line: string): StatedAnswers {
  const matches = [...line.matchAll(MATH)];
  if (matches.length === 0) return { kept: dedupe(valuesOf(line)), rejected: [] };
  const kept: number[] = [];
  const rejected: number[] = [];
  let ambiguous = false;
  matches.forEach((m, i) => {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const last = i === matches.length - 1;
    const next = last ? line.length : (matches[i + 1].index ?? line.length);
    const previous = i > 0 ? (matches[i - 1].index ?? 0) + matches[i - 1][0].length : 0;
    const gapAfter = line.slice(end, next);
    const gapBefore = line.slice(previous, start);
    // A label at the end of the gap ("…(raíz extraña: ") belongs to the next value, never to this one.
    const after = !last && labelsNext(gapAfter) ? gapAfter.slice(0, gapAfter.length - clauseBefore(gapAfter).length) : gapAfter;
    let isRejected = REJECT_BEFORE.test(clauseBefore(gapBefore)) || (i > 0 && labelsNext(gapBefore));
    const clause = clauseAfter(after);
    const phrase = REJECT_AFTER.exec(clause);
    if (phrase && !NEGATION.test(clause.slice(0, phrase.index)) && !COORDINATED_NEGATION.test(clauseBefore(gapBefore))) {
      // What follows the phrase up to the next value (the clause itself was cut before its end mark).
      const rest = after.slice(phrase.index + phrase[0].length);
      if (BY_POSITION.test(clause)) ambiguous = true;
      // The phrase is this value's predicate only if its clause ends before the next value begins.
      else if (last || PHRASE_END.test(rest)) isRejected = true;
      else ambiguous = true;
    }
    (isRejected ? rejected : kept).push(...valuesOf((m[1] ?? m[2]).trim()));
  });
  // A value named once as a candidate and later rejected is not an answer.
  const keptOnly = kept.filter((v) => !rejected.some((r) => Math.abs(r - v) <= 1e-6 * Math.max(1, Math.abs(r))));
  return { kept: dedupe(keptOnly), rejected: dedupe(rejected), ...(ambiguous ? { ambiguous } : {}) };
}

const dedupe = (values: number[]) => [...new Set(values.map((v) => Math.round(v * 1e9) / 1e9))];

/** The values a solution states for x, leaving out the ones its text rejects. */
export function explicitAnswers(line: string): number[] {
  return statedAnswers(line).kept;
}

const slopeOf = (f: Fn): Fn => (x) => {
  const h = 1e-5 * Math.max(1, Math.abs(x));
  return (f(x + h) - f(x - h)) / (2 * h);
};

/** An answer rounded to a few decimals still counts: the allowance grows with the slope there. */
function holds(F: Fn, x: number): boolean {
  const y = F(x);
  if (!Number.isFinite(y)) return false;
  const rounding = Math.max(0.006, 0.002 * Math.abs(x));
  const slope = Math.abs(slopeOf(F)(x));
  return Math.abs(y) <= 1e-6 + 1.5 * (Number.isFinite(slope) ? slope : 0) * rounding;
}

/** Words and signs that limit where the answer may be: then a root outside that range is not missing. */
const DOMAIN_LIMIT =
  /interval|interv|dominio|domain|positiv|negativ|natural|entero|integer|[<>≤≥≠]|\\(?:le|ge|leq|geq|lt|gt|in|neq?)(?![a-z])|\[\s*[^\]\n]*,[^\]\n]*\]|\b(?:mayor|menor|larger|largest|smaller|smallest|greater|greatest|biggest|least)\b|\buna\s+(?:soluci|ra[ií]z)|\ba\s+(?:root|solution)\b|\bone\s+(?:root|solution)\b|\\mathbb\s*\{?\s*[NZQ]|\\mathbb\s*\{?\s*R\s*\}?\s*[\^_]|\(\s*[^()\n,]*,[^()\n]*\)|\]\s*[^[\]\n]*,[^[\]\n]*\[/i;
/** A quantity from the real world (a side, an age, a time...) cannot be negative, so its negative root is rightly dropped. */
const REAL_WORLD =
  /\blado(?!\s+(?:izquierdo|derecho))|longitud|\blargo|\bancho|altura|\bedad|tiempo|distancia|\bradio\b|per[ií]metro|\barea\b|área|precio|costo|velocidad|\baños|\bmetros|(?<!\b(?:each|both|left|right|other|one)\s)\bside\b|length|width|height|\bage\b|\btime\b|distance|radius|perimeter|price|\bcost\b|speed|\byears|\bmeters|personas|amigos|alumnos|estudiantes|people|friends|students/i;
/** Periodic equations have infinitely many solutions; the device only ever sees a few of them. Read in the note's math only, so "sin calculadora" does not count. */
const PERIODIC = /\\?(?:sin|sen|cos|tan|tg|cot|sec|csc)(?![a-z])/i;

/** Words outside the math: a word problem (many words) may rule roots out for reasons the equation does not show. */
function proseWords(note: string): number {
  return (note.replace(MATH, ' ').match(/[A-Za-zÀ-ÿ]{3,}/g) ?? []).length;
}

/** How many equations the note states. With several, the final line may answer only one of them. */
function equationCount(note: string): number {
  const parts = mathPieces(note).flatMap((piece) => piece.split(/,(?!\d)|;|\\\\|\\quad|&/));
  return parts.filter((part) => part.includes('=') && !/^\s*(?:[fgh]\s*\(\s*x\s*\)|y)\s*=/.test(part) && fnOf(part)).length;
}

/** Whether a stated value stands for a root: the same allowance as an answer rounded to a few decimals. */
const isNear = (a: number, r: number) => Math.abs(a - r) <= 1.5 * Math.max(0.006, 0.002 * Math.abs(r)) + 0.006;

function checkEquation(F: Fn, finalLine: string, note: string, fromModel = false): SolutionCheck | null {
  const { roots } = frameFunction(F);
  const { kept: answers, rejected, ambiguous } = statedAnswers(finalLine);
  // The line rejects a value but it is unclear which one: no verdict rather than a guess.
  if (ambiguous) return null;
  // Every number on the line, minus the ones it rejects.
  const numbers = statedNumbers(finalLine).filter((n) => !rejected.some((r) => isNear(r, n)));
  if (answers.length > 0) {
    const values = answers.map((x) => ({ x, y: F(x), ok: holds(F, x) }));
    // Every answer holds, but a real solution appears nowhere on the line: still not a correct answer.
    // The check stays quiet whenever the exercise may limit the answers, or the equation is the model's own.
    const noteMath = mathOf(note).join(' ') || note;
    const canMiss =
      !fromModel &&
      !PERIODIC.test(noteMath) &&
      !DOMAIN_LIMIT.test(note) &&
      !REAL_WORLD.test(note) &&
      equationCount(note) <= 1 &&
      proseWords(note) <= 12;
    // A root of the note's own equation is a genuine solution: rejecting it is a mistake too. Besides the
    // answers, only bare numbers count ("$x = 2$ y $3$"), never the numbers inside an equation ("= 0").
    const loose = mathOf(finalLine)
      .filter((piece) => !/x/i.test(piece))
      .flatMap((piece) => statedNumbers(`$${piece}$`))
      .filter((n) => !rejected.some((r) => isNear(r, n)));
    const mentioned = (r: number) => answers.some((a) => isNear(a, r)) || loose.some((n) => isNear(n, r));
    const missing = canMiss && values.every((v) => v.ok) ? roots.filter((r) => !mentioned(r)) : [];
    const status: CheckStatus = values.every((v) => v.ok) && missing.length === 0 ? 'verified' : 'mismatch';
    return missing.length > 0 ? { kind: 'equation', status, values, roots, missing } : { kind: 'equation', status, values, roots };
  }
  // No "x = ..." to read: confirm only when every zero the device finds is among the numbers the line keeps.
  if (roots.length === 0) return null;
  const found = roots.map((r) => numbers.find((n) => Math.abs(n - r) <= Math.max(0.006, 0.002 * Math.abs(r))));
  if (found.some((n) => n === undefined)) return null;
  return { kind: 'equation', status: 'verified', values: (found as number[]).map((x) => ({ x, y: F(x), ok: true })), roots };
}

const SAMPLES = [-2.3, -1.7, -0.9, -0.35, 0.45, 1.15, 1.85, 2.6];

function compareFunctions(expected: Fn, stated: Fn, kind: 'derivative' | 'antiderivative'): SolutionCheck | null {
  let points = 0;
  let bad = 0;
  let worst: { x: number; expected: number; stated: number } | null = null;
  let worstError = 0;
  for (const x of SAMPLES) {
    const e = expected(x);
    const s = stated(x);
    if (!Number.isFinite(e) || !Number.isFinite(s)) continue;
    points += 1;
    const error = Math.abs(e - s) / (1e-4 + 2e-3 * Math.max(1, Math.abs(e)));
    if (error > 1) {
      bad += 1;
      if (error > worstError) {
        worstError = error;
        worst = { x, expected: e, stated: s };
      }
    }
  }
  if (points < 4) return null;
  if (bad === 0) return { kind, status: 'verified', points, worst: null };
  return bad >= 2 ? { kind, status: 'mismatch', points, worst } : null;
}

/** The result a final line states: the right side of its last equals sign, without "+ C". */
export function statedResult(finalLine: string): string | null {
  const math = mainMath(finalLine) ?? finalLine;
  const parts = math.split(/=|\\approx|≈/);
  const rhs = parts[parts.length - 1]
    .replace(/\+\s*(?:\\text\s*\{\s*)?[CcKk](?:\s*\})?\s*[.,]?\s*$/, '')
    .replace(/[.:]+\s*$/, '')
    .trim();
  return rhs || null;
}

function simpson(f: Fn, a: number, b: number): number | null {
  const n = 1000;
  const h = (b - a) / n;
  let sum = f(a) + f(b);
  for (let k = 1; k < n; k += 1) sum += f(a + k * h) * (k % 2 === 1 ? 4 : 2);
  const value = (sum * h) / 3;
  return Number.isFinite(value) ? value : null;
}

const close = (computed: number, stated: number) =>
  Math.abs(computed - stated) <= 1e-3 * Math.max(1, Math.abs(computed)) + 0.006;

/**
 * Checks a worked solution against the exercise in the note. `modelEquation` is the function the
 * model said the exercise is about; it is used only when the note itself has no readable equation.
 */
export function verifySolution(note: string, finalLine: string, modelEquation: string | null = null): SolutionCheck | null {
  const task = detectTask(note, modelEquation);
  if (!task) return checkArithmetic(finalLine);
  switch (task.kind) {
    case 'equation':
      return checkEquation(task.F, finalLine, note, task.fromModel === true);
    case 'integral': {
      const computed = simpson(task.f, task.a, task.b);
      const result = statedResult(finalLine);
      const stated = (result ? evaluateConstant(result) : null) ?? statedNumbers(finalLine).at(-1) ?? null;
      if (computed === null || stated === null) return null;
      return { kind: 'integral', status: close(computed, stated) ? 'verified' : 'mismatch', computed, stated };
    }
    case 'antiderivative': {
      const result = statedResult(finalLine);
      const F = result ? fnOf(result) : null;
      return F ? compareFunctions(task.f, slopeOf(F), 'antiderivative') : null;
    }
    case 'derivative': {
      const result = statedResult(finalLine);
      if (!result) return null;
      const slope = slopeOf(task.f);
      const constant = evaluateConstant(result);
      if (constant !== null && task.at !== null) {
        const computed = slope(task.at);
        if (!Number.isFinite(computed)) return null;
        return { kind: 'derivative_at', status: close(computed, constant) ? 'verified' : 'mismatch', at: task.at, computed, stated: constant };
      }
      // A number answers a derivative at a point the device could not read: comparing it with a whole function proves nothing.
      if (constant !== null) return null;
      const stated = fnOf(result, false);
      return stated ? compareFunctions(slope, stated, 'derivative') : null;
    }
  }
}

/**
 * A final line that is a calculation with no unknown, such as "$\sin(\frac{\pi}{6}) = \frac{1}{2}$" or
 * "$0.7 \cdot 11 = 7.7$": every side is evaluated and they must agree. A side marked ≈ may be rounded.
 */
export function checkArithmetic(finalLine: string): SolutionCheck | null {
  const math = mainMath(finalLine);
  if (!math) return null;
  const sides = math.split(/=|\\approx|≈/).map((side) => side.trim());
  if (sides.length < 2 || sides.some((side) => !side)) return null;
  const values = sides.map((side) => evaluateConstant(side.replace(/[.,:;]+$/, '')));
  if (values.some((v) => v === null)) return null;
  // Only a real calculation is worth confirming: "3 = 3" says nothing.
  if (sides.every((side) => /^[−-]?\s*\d+(?:[.,]\d+)?$/.test(side))) return null;
  const numbers = values as number[];
  const agree = numbers.every((v, i) => i === 0 || close(numbers[0], v));
  return { kind: 'arithmetic', status: agree ? 'verified' : 'mismatch', computed: numbers[0], stated: numbers[numbers.length - 1] };
}

const show = (v: number) => String(Math.round(v * 10000) / 10000);

/** What the device found, in words the model can act on. Used once, to ask for a corrected solution. */
export function repairFeedback(check: SolutionCheck): string {
  switch (check.kind) {
    case 'equation': {
      if (check.missing?.length) {
        const near = check.missing.map((r) => `x ≈ ${show(r)}`).join(', ');
        return `A check on the student's device confirms your answers satisfy the equation, but your final answer leaves out a real solution near ${near}. Find the step where it was lost (for example dividing by an expression that can be zero) and write the corrected solution with every solution.`;
      }
      const wrong = check.values.filter((v) => !v.ok).map((v) => `x = ${show(v.x)} leaves ${show(v.y)}, not 0`);
      const roots = check.roots.length ? ` The device finds the real solutions near ${check.roots.map((r) => `x ≈ ${show(r)}`).join(', ')}.` : '';
      return `A check on the student's device put your final answers back into the equation (left side minus right side): ${wrong.join('; ')}.${roots} Find the mistake and write the corrected solution.`;
    }
    case 'derivative':
    case 'antiderivative': {
      const w = check.worst;
      const what = check.kind === 'derivative' ? 'your derivative' : 'the derivative of your antiderivative';
      return w
        ? `A numeric check on the student's device found that ${what} is wrong: at x = ${show(w.x)} it should be ${show(w.expected)} but yours gives ${show(w.stated)}. Find the mistake and write the corrected solution.`
        : 'A numeric check on the student\'s device found the result is wrong. Find the mistake and write the corrected solution.';
    }
    case 'derivative_at':
      return `A numeric check on the student's device gives a slope of ${show(check.computed)} at x = ${show(check.at)}, but your answer is ${show(check.stated)}. Find the mistake and write the corrected solution.`;
    case 'integral':
      return `A numeric integration on the student's device gives ${show(check.computed)} for this integral, but your answer is ${show(check.stated)}. Find the mistake and write the corrected solution.`;
    case 'arithmetic':
      return `The student's device evaluated your final calculation: the left side is ${show(check.computed)} but you wrote ${show(check.stated)}. Find the mistake and write the corrected solution.`;
  }
}
