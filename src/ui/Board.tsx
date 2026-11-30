import katex from 'katex';
import { useMemo } from 'react';
import { checkAnswers } from '../core/verify';
import { useI18n } from '../i18n';

/*
 * Writing on the board, the way Manim writes a formula: every glyph is drawn as a thin outline from
 * left to right and then filled in, one after another. The text is set once with KaTeX (words too,
 * so letters and math share the same Computer Modern type), each glyph gets its own box, and the
 * clock of the video paints each one from its start time. Nothing is re-rendered while it plays.
 */

/** A word, or one piece of math. `space` says whether a space comes before it. */
export type Token = { kind: 'word'; text: string; bold?: boolean; space: boolean } | { kind: 'math'; tex: string; space: boolean };

// Closing "$" may not be followed by a digit, so "$10 and $20" stays plain text. Same rule as MathText.
const INLINE = /(\$\$[^$]+\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)|\*\*[^*\n]+\*\*)/;

/** Splits a line into words and math, keeping where the spaces were. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let spaceBefore = false;
  for (const piece of text.split(new RegExp(INLINE.source, 'g'))) {
    if (!piece) continue;
    const math = /^\$\$[\s\S]+\$\$$/.test(piece) && piece.length > 4 ? piece.slice(2, -2) : /^\$[^$]+\$$/.test(piece) ? piece.slice(1, -1) : null;
    if (math !== null && INLINE.test(piece)) {
      out.push({ kind: 'math', tex: math.trim(), space: spaceBefore });
      spaceBefore = false;
      continue;
    }
    const bold = /^\*\*[^*]+\*\*$/.test(piece);
    const body = bold ? piece.slice(2, -2) : piece;
    const parts = body.split(/(\s+)/);
    parts.forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) {
        spaceBefore = true;
        return;
      }
      out.push({ kind: 'word', text: part, bold: bold || undefined, space: spaceBefore });
      spaceBefore = false;
    });
  }
  if (out.length > 0) out[0] = { ...out[0], space: false };
  return out;
}

const CONNECTOR = /^(?:y|o|u|e|ó|ni|and|or|nor|then|entonces|luego|,|;|·|=|⇒|→)$/i;
const PUNCTUATION = /^[.,;:!?…)\]]+$/;

export interface StepParts {
  /** The words of a step, set small above its formula. */
  caption: Token[];
  /** The math the step arrives at, set large: its last pieces of math and the short words between them. */
  formula: Token[];
}

/**
 * "Factorizamos: $(x+3)(x-1)=0$" becomes the caption "Factorizamos" over the formula "(x+3)(x−1)=0",
 * and "Las soluciones son $x=-3$ y $x=1$" keeps "x = −3 y x = 1" together as the formula. A step
 * with no math at its end is all caption.
 */
export function splitStep(text: string): StepParts {
  const tokens = tokenize(text);
  let j = tokens.length;
  while (j > 0) {
    const token = tokens[j - 1];
    if (token.kind === 'math' || CONNECTOR.test(token.text) || PUNCTUATION.test(token.text)) j -= 1;
    else break;
  }
  while (j < tokens.length && tokens[j].kind !== 'math') j += 1;
  if (j >= tokens.length) return { caption: tokens, formula: [] };
  const caption = tokens.slice(0, j);
  const formula = tokens.slice(j).map((token, k) => (k === 0 ? { ...token, space: false } : token));
  while (formula.length > 1) {
    const end = formula[formula.length - 1];
    if (end.kind === 'word' && (PUNCTUATION.test(end.text) || CONNECTOR.test(end.text))) formula.pop();
    else break;
  }
  const lastWord = caption[caption.length - 1];
  if (lastWord?.kind === 'word') {
    const trimmed = lastWord.text.replace(/[:,;—–-]+$/, '');
    if (trimmed) caption[caption.length - 1] = { ...lastWord, text: trimmed };
    else caption.pop();
  }
  return { caption, formula };
}

const TEXT_ESCAPES: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  $: '\\$',
  '&': '\\&',
  '#': '\\#',
  '%': '\\%',
  _: '\\_',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const rendered = new Map<string, string>();

/** KaTeX's HTML for `tex`, or '' when KaTeX cannot read it. Cached: the same words come back often. */
export function katexHtml(tex: string, display = false): string {
  const key = `${display ? 'D' : 'T'}${tex}`;
  const hit = rendered.get(key);
  if (hit !== undefined) return hit;
  let html = '';
  try {
    html = katex.renderToString(display ? `\\displaystyle ${tex}` : tex, {
      throwOnError: true,
      output: 'html',
      strict: 'ignore',
      trust: false,
      maxExpand: 200,
    });
  } catch {
    html = '';
  }
  if (rendered.size > 800) rendered.clear();
  rendered.set(key, html);
  return html;
}

/** A word set in KaTeX's text font, so "ecuación" gets the same accents and letters as the math. */
export function wordHtml(word: string, bold = false): string {
  const tex = `${bold ? '\\textbf' : '\\text'}{${word.replace(/[\\{}$&#%_^~]/g, (c) => TEXT_ESCAPES[c])}}`;
  return katexHtml(tex) || `<span class="sv-plain">${escapeHtml(word)}</span>`;
}

/** How one token is set: its TeX rewritten (for colour inside a formula), or a colour or class for the whole token. */
export interface TokenStyle {
  tex?: string;
  color?: string;
  className?: string;
}

/**
 * HTML for a run of tokens: one span per word (`sv-w`) and per piece of math (`sv-m`), with the
 * original spaces between them so the line can wrap. `display` sets the math in display style, with
 * full-size fractions and limits under the operator, as in a derivation. `style` can colour a token.
 */
export function tokensHtml(tokens: Token[], display = false, style?: (token: Token, index: number) => TokenStyle | null): string {
  const inner = (token: Token, index: number) => {
    const look = style?.(token, index) ?? null;
    const html =
      token.kind === 'math'
        ? katexHtml(look?.tex ?? token.tex, display) || katexHtml(token.tex, display) || `<span class="sv-plain">${escapeHtml(token.tex)}</span>`
        : wordHtml(token.text, token.bold);
    if (!look?.color && !look?.className) return html;
    const attrs = `${look.className ? ` class="${look.className}"` : ''}${look.color ? ` style="color:${look.color}"` : ''}`;
    return `<span${attrs}>${html}</span>`;
  };
  // Tokens written with no space between them ("$x=1$,") stay together on one line.
  const groups: { token: Token; index: number }[][] = [];
  tokens.forEach((token, index) => {
    if (index > 0 && !token.space) groups[groups.length - 1].push({ token, index });
    else groups.push([{ token, index }]);
  });
  return groups
    .map((group, i) => {
      const space = i > 0 ? ' ' : '';
      const kind = group[0].token.kind === 'math' ? 'sv-m' : 'sv-w';
      // A glued group ("$P = 0.7$,") never breaks between its pieces.
      const glue = group.length > 1 ? ' sv-glue' : '';
      return `${space}<span class="${kind}${glue}">${group.map(({ token, index }) => inner(token, index)).join('')}</span>`;
    })
    .join('');
}

/* ------------------------------------------------------------------------------------------------
 * Glyphs: the smallest pieces that are written one by one, in the order a hand would write them.
 * ---------------------------------------------------------------------------------------------- */

export type GlyphKind = 'text' | 'box' | 'bar' | 'svg';

export interface Glyph {
  el: HTMLElement | SVGElement;
  kind: GlyphKind;
}

const BARS = ['frac-line', 'overline-line', 'underline-line', 'rule', 'hline', 'hdashline'];
const INVISIBLE = /[\s\u200b\u200c\u200d\ufeff]/;

/**
 * Every glyph inside `root`, in writing order: left to right, and top to bottom inside a stack, so a
 * fraction is written numerator, bar, denominator (KaTeX stores its stacks bottom to top). Each
 * visible character gets an inline-block of its own (`sv-g`), which is what the writer clips and
 * fills. Calling it again on the same element finds the same glyphs.
 */
export function collectGlyphs(root: Element): Glyph[] {
  const out: Glyph[] = [];
  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      splitText(node as Text, out);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const list = el.classList;
    if (list.contains('katex-mathml')) return;
    if (list.contains('sv-g')) {
      out.push({ el: el as HTMLElement, kind: 'text' });
      return;
    }
    if (el.localName === 'svg') {
      out.push({ el: el as SVGElement, kind: 'svg' });
      return;
    }
    if (list.contains('katex-accent') || list.contains('accent')) {
      const box = el.querySelector(':scope > .vlist-t') ?? el;
      out.push({ el: box as HTMLElement, kind: 'box' });
      return;
    }
    if (BARS.some((name) => list.contains(name))) {
      out.push({ el: el as HTMLElement, kind: 'bar' });
      return;
    }
    const children = [...el.childNodes];
    if (list.contains('vlist')) children.reverse();
    children.forEach(visit);
  };
  visit(root);
  return out;
}

function splitText(node: Text, out: Glyph[]) {
  const text = node.data;
  if (!text || !/[^\s\u200b\u200c\u200d\ufeff]/.test(text)) return;
  const fragment = document.createDocumentFragment();
  let pending = '';
  for (const char of Array.from(text)) {
    if (INVISIBLE.test(char)) {
      pending += char;
      continue;
    }
    if (pending) {
      fragment.appendChild(document.createTextNode(pending));
      pending = '';
    }
    const span = document.createElement('span');
    span.className = 'sv-g';
    span.textContent = char;
    fragment.appendChild(span);
    out.push({ el: span, kind: 'text' });
  }
  if (pending) fragment.appendChild(document.createTextNode(pending));
  node.replaceWith(fragment);
}

/** The glyphs of each token span in a row, as units for the script. */
export function collectUnits(row: Element | null): { glyphs: Glyph[]; units: { count: number; math: boolean }[] } {
  const glyphs: Glyph[] = [];
  const units: { count: number; math: boolean }[] = [];
  if (!row) return { glyphs, units };
  for (const child of row.children) {
    const found = collectGlyphs(child);
    if (found.length === 0) continue;
    glyphs.push(...found);
    units.push({ count: found.length, math: child.classList.contains('sv-m') });
  }
  return { glyphs, units };
}

const easeOut = (k: number) => 1 - (1 - k) ** 3;

/**
 * One glyph at `p` of its writing, from 0 (not there) to 1 (written). First a pen wipes the outline
 * in from left to right, then the ink fills it, all in the glyph's own colour.
 */
export function paintGlyph(glyph: Glyph, p: number): void {
  const style = glyph.el.style;
  if (p <= 0 || p >= 1) {
    style.opacity = p <= 0 ? '0' : '';
    style.removeProperty('clip-path');
    style.removeProperty('-webkit-text-stroke');
    style.removeProperty('-webkit-text-fill-color');
    if (glyph.kind === 'bar') style.removeProperty('transform');
    return;
  }
  style.opacity = '1';
  const wipe = easeOut(Math.min(1, p / 0.6));
  if (glyph.kind === 'bar') {
    style.transformOrigin = '0 50%';
    style.transform = `scaleX(${wipe.toFixed(3)})`;
    return;
  }
  style.clipPath = `inset(-45% ${(100 - wipe * 125).toFixed(1)}% -45% -30%)`;
  if (glyph.kind === 'svg') return;
  const k = Math.max(0, Math.min(1, (p - 0.32) / 0.68));
  const fill = k * k * (3 - 2 * k);
  style.setProperty('-webkit-text-stroke', `${(0.04 * (1 - fill)).toFixed(4)}em currentColor`);
  style.setProperty('-webkit-text-fill-color', `color-mix(in srgb, currentColor ${(fill * 100).toFixed(1)}%, transparent)`);
}

interface Scheduled {
  glyph: Glyph;
  start: number;
  dur: number;
  p: number;
}

/** Paints a set of glyphs from the clock. Only glyphs whose state changed are touched. */
export class GlyphWriter {
  private items: Scheduled[] = [];

  add(glyphs: Glyph[], times: number[], dur: number): void {
    glyphs.forEach((glyph, i) => {
      const start = times[i] ?? times[times.length - 1] ?? 0;
      this.items.push({ glyph, start, dur, p: Number.NaN });
    });
  }

  render(time: number): void {
    for (const item of this.items) {
      const raw = (time - item.start) / item.dur;
      const p = raw <= 0 ? 0 : raw >= 1 ? 1 : raw;
      if (p === item.p) continue;
      item.p = p;
      paintGlyph(item.glyph, p);
    }
  }

  /** Leaves every glyph written, as if the writer were never there. */
  release(): void {
    for (const item of this.items) paintGlyph(item.glyph, 1);
    this.items = [];
  }
}

/**
 * The device's half of the hybrid solution for older saved solutions: it puts each stated answer
 * into the function and shows the result. Shown only when every zero of the function is among the
 * answers.
 */
export function AnswerCheckLine({ plot, finalLine }: { plot: string; finalLine: string }) {
  const { t, lang } = useI18n();
  const check = useMemo(() => checkAnswers(plot, finalLine), [plot, finalLine]);
  if (!check) return null;
  const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 3 });
  // Anything that rounds to zero is written 0, never "−0".
  const show = (v: number) => number.format(Math.abs(v) < 0.0005 ? 0 : v).replace('-', '−');
  const values = check.values.map((v) => `f(${show(v.x)}) = ${show(v.y)}`).join('  ·  ');
  return (
    <p className="answer-check">
      <span className="answer-check-mark" aria-hidden="true">
        ✓
      </span>
      <span>
        <strong>{t('solution.checked')}</strong> {values}
      </span>
    </p>
  );
}
