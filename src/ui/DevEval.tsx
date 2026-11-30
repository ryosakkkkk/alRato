import { useState } from 'react';
import { getAI, getGenerativeModel, GoogleAIBackend, ThinkingLevel } from 'firebase/ai';
import { requestHelp } from '../ai/help';
import { HELP_SCHEMA } from '../ai/schemas';
import { firebaseApp } from '../firebase/app';
import { setRemoteOverrides, type RemoteValues } from '../firebase/remoteConfig';
import { setCloudConsent } from '../core/consent';
import { db } from '../core/db';
import { finalLineOf, gradeSolution, type KnownAnswer } from '../core/grade';
import type { Capture } from '../core/types';

/*
 * Development only (#/dev/eval): runs the real solver (Firebase AI Logic, with the development App
 * Check debug token) on a list of exercises with known answers, and grades every full solution.
 * scripts/eval-solver.mjs drives it in a headless browser. The production build never includes it.
 */

export interface EvalExercise extends KnownAnswer {
  id: string;
  category: string;
  statement: string;
  visual: string;
}

export interface EvalResult {
  id: string;
  category: string;
  correct: boolean | null;
  reason: string;
  stated: string;
  check: string;
  repaired: boolean;
  visual: string;
  expectedVisual: string;
  models: string[];
  ms: number;
  error: string | null;
  finalLine: string;
  body: string;
}

function noteFor(ex: EvalExercise): Capture {
  const now = Date.now();
  return {
    id: `eval-${ex.id}-${now}`,
    createdAt: now,
    updatedAt: now,
    image: new Blob(),
    thumb: new Blob(),
    comment: '',
    text: ex.statement,
    textBy: 'student',
    legibility: 'high',
    kind: 'exercise',
    title: ex.id,
    subject: 'Eval',
    topic: ex.category,
    teaches: [],
    teachesKeys: [],
    needsKeys: [],
    status: 'ready',
    waitReason: null,
    errorCode: null,
    attempts: 0,
    nextAttemptAt: 0,
    revision: 1,
    analyzedRevision: 1,
    locked: {},
    isPrivate: false,
    isSample: false,
    receipts: [],
  };
}

async function runOne(ex: EvalExercise): Promise<EvalResult> {
  const note = noteFor(ex);
  await db.captures.put(note);
  // The eval makes many cloud calls; the per-browser daily cap must not cut it short.
  await db.usage.clear();
  const started = performance.now();
  try {
    const aid = await requestHelp(note.id, 4);
    const grade = gradeSolution(aid.body, ex);
    return {
      id: ex.id,
      category: ex.category,
      correct: grade.correct,
      reason: grade.reason,
      stated: grade.stated,
      check: aid.check ? `${aid.check.kind}:${aid.check.status}` : 'none',
      repaired: aid.repaired === true,
      visual: aid.visual?.kind ?? 'none',
      expectedVisual: ex.visual,
      models: (aid.attempts ?? [aid.receipt]).map((r) => `${r.model}@${r.source}`),
      ms: Math.round(performance.now() - started),
      error: null,
      finalLine: finalLineOf(aid.body),
      body: aid.body,
    };
  } catch (error) {
    const e = error as { failure?: string; reason?: string; message?: string };
    return {
      id: ex.id,
      category: ex.category,
      correct: null,
      reason: 'error',
      stated: '',
      check: 'none',
      repaired: false,
      visual: 'none',
      expectedVisual: ex.visual,
      models: [],
      ms: Math.round(performance.now() - started),
      error: e.failure ?? e.reason ?? e.message ?? String(error),
      finalLine: '',
      body: '',
    };
  } finally {
    await db.aids.where('captureId').equals(note.id).delete();
    await db.captures.delete(note.id);
  }
}

export interface ProbeResult {
  model: string;
  thinking: string;
  ms: number;
  ok: boolean;
  finishReason: string | null;
  thoughtsTokens: number | null;
  outputTokens: number | null;
  chars: number;
  error: string | null;
}

/** One raw solver call to one model, outside the router: how long it takes, and how it ends. */
async function probe(model: string, thinking: string, prompt: string, timeoutMs = 150_000): Promise<ProbeResult> {
  const ai = getAI(firebaseApp, { backend: new GoogleAIBackend() });
  const level = ({ minimal: ThinkingLevel.MINIMAL, low: ThinkingLevel.LOW, medium: ThinkingLevel.MEDIUM, high: ThinkingLevel.HIGH } as Record<string, string>)[thinking];
  const generative = getGenerativeModel(
    ai,
    {
      model,
      generationConfig: {
        maxOutputTokens: 12_288,
        responseMimeType: 'application/json',
        responseSchema: HELP_SCHEMA as never,
        ...(level ? { thinkingConfig: { thinkingLevel: level as never } } : {}),
      },
    },
    { timeout: timeoutMs },
  );
  const started = performance.now();
  try {
    const result = await generative.generateContent(prompt);
    const candidate = result.response.candidates?.[0];
    const usage = result.response.usageMetadata;
    const text = result.response.text();
    return {
      model,
      thinking,
      ms: Math.round(performance.now() - started),
      ok: true,
      finishReason: candidate?.finishReason ?? null,
      thoughtsTokens: usage?.thoughtsTokenCount ?? null,
      outputTokens: usage?.candidatesTokenCount ?? null,
      chars: text.length,
      error: null,
    };
  } catch (error) {
    const e = error as { message?: string; customErrorData?: { status?: number } };
    return {
      model,
      thinking,
      ms: Math.round(performance.now() - started),
      ok: false,
      finishReason: null,
      thoughtsTokens: null,
      outputTokens: null,
      chars: 0,
      error: `${e.customErrorData?.status ?? ''} ${e.message ?? String(error)}`.slice(0, 400),
    };
  }
}

declare global {
  interface Window {
    __evalRun?: (list: EvalExercise[], pauseMs?: number, overrides?: Partial<RemoteValues>) => Promise<EvalResult[]>;
    __evalProgress?: { done: number; total: number; results: EvalResult[] };
    __probe?: typeof probe;
  }
}

export default function DevEval() {
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  window.__probe = probe;
  window.__evalRun = async (list, pauseMs = 1500, overrides = {}) => {
    setRemoteOverrides(overrides);
    setCloudConsent('granted');
    const results: EvalResult[] = [];
    window.__evalProgress = { done: 0, total: list.length, results };
    setProgress({ done: 0, total: list.length });
    for (const ex of list) {
      results.push(await runOne(ex));
      window.__evalProgress = { done: results.length, total: list.length, results };
      setProgress({ done: results.length, total: list.length });
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    return results;
  };
  return (
    <div className="stack">
      <h1 className="page-title">Eval</h1>
      <p className="muted">
        {progress.done} / {progress.total}
      </p>
    </div>
  );
}
