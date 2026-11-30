/*
 * Proof, not a claim: the browser itself records every request a page makes (Resource Timing). alRato
 * counts the ones that reached the Firebase AI Logic endpoint, so the student can see that an answer
 * made on the device sent nothing, and how many calls a cloud answer took. No code of ours reports
 * these numbers; the browser measures them.
 */

const AI_HOST = 'firebasevertexai.googleapis.com';
const GENERATE = /:(?:generateContent|streamGenerateContent)\b/;

/** Keeps enough entries for a long study session (the browser keeps 250 by default). */
export function startMeasuringRequests(): void {
  try {
    performance.setResourceTimingBufferSize(4000);
  } catch {
    // Older browsers: the default buffer is still enough for a short session.
  }
}

const aiRequests = (): PerformanceEntry[] =>
  typeof performance === 'undefined' || !performance.getEntriesByType
    ? []
    : performance.getEntriesByType('resource').filter((entry) => entry.name.includes(AI_HOST) && GENERATE.test(entry.name));

/** Requests to the Firebase AI Logic models that started between two moments (performance.now() values). */
export function cloudRequestsBetween(from: number, to = performance.now()): number {
  return aiRequests().filter((entry) => entry.startTime >= from && entry.startTime <= to).length;
}

/** Every request to the Firebase AI Logic models since this page was opened. */
export const cloudRequestsThisSession = (): number => aiRequests().length;
