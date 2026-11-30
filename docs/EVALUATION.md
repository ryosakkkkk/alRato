# How well does alRato solve? A measured evaluation

alRato shows a full worked solution the moment an exercise is read, so the solver has to be right. We measured it instead of assuming it. This page describes the method, the results, and what we changed because of them.

## Method

- **Exercises.** 51 exercises in Spanish: 48 taken from public textbooks and university problem sets, plus 3 smoke tests. The sources include the Universitat de València, the Tecnológico de Costa Rica, the UNAM (CCH), OpenStax *Cálculo* and *Precálculo* in Spanish, and the Universidad de Cantabria. There are 17 basic, 19 medium and 12 hard exercises in six groups: algebra, systems, derivatives, integrals, trigonometry and arithmetic, and word problems. Every reference answer was worked out again by an independent solver and kept only when the two agreed (`tests/eval/exercises.json`).
- **The real pipeline.** Each exercise is solved by the app's own agent (`requestHelp`, level 4) through **Firebase AI Logic**, with App Check, the production prompts, the device check and its single correction. The evaluation page (`src/ui/DevEval.tsx`) exists only in development builds. `scripts/eval-solver.mjs` drives it in a headless browser.
- **Grading.** `src/core/grade.ts` compares the final answer with the known one: the roots, the values of a system, a function compared at sample points (an antiderivative up to a constant), or a number. The grader is separate from the device check. The device never knows the answer; the grader does.
- **One model at a time.** Each run fixed `model_reasoning` to a single model with high thinking (`solution_thinking: high`), on the Gemini Developer API **free tier**.

## Headline: the app as shipped (November 30, 2026)

The final run used the production setup with no override: `model_reasoning` from Remote Config (gemini-3.5-flash-lite first, with high thinking), the stricter device check and the escalation to `model_repair`. All 51 exercises ran with no errors.

| | Result |
|---|---|
| Correct final answer | **50 of 50 that could be graded**. The 51st (D4, x = ±√6) was also right, but a formatting glitch hid it from the grader. That glitch is now fixed. |
| Confirmed by the device check, with no AI | **30 of 51** (59%) |
| False "Checked on this device" | **0** |
| Correct answers the device flagged as wrong | **0** |
| Time to the full solution | median **10.4 s**, p90 16.4 s, max 21 s |

A second, offline re-grade of the saved solutions with the final checker gave the same picture: 50 right, 0 wrong, no false confirmation and no false alarm.

## Choosing the solver (November 29–30, 2026)

| Solver model (high thinking) | Correct final answer | Median time | Device check confirmed | Notes |
|---|---|---|---|---|
| **gemini-3.5-flash-lite** | **49 of 50 answered**¹ | **8.3 s** (p90 11.4 s) | 28 | 1 timeout. Large free quota. |
| gemini-3.5-flash | 21 of 21 answered | 15.7 s (p90 19.7 s) | 15 | 1 timeout. Free quota ran out after about 22 requests. |
| gemini-4-hydrogen | 10 of 10 answered | 15.8 s | 8 | 1 timeout. Free quota ran out after about 12 requests. |
| gemini-3.8-flash | — | — | — | Never answered within 150 s on the free tier (timeouts at every thinking level). |

¹ The one miss (S1) had the right values (x = 3, y = −3), but the model escaped a line break twice, so the last step came out garbled. That is fixed now: `unescapeStepBreaks` in `src/ai/validate.ts`, with a test.

**No false greens.** Across every run, the device never marked a wrong answer as "Checked on this device". When it could not prove an answer, it said nothing. Twice it proved a first answer wrong, and the single correction fixed it (exercises A6 and A8).

## What we changed because of it

1. **The solver model.** The old default, gemini-3.8-flash, never answered, so every solution waited out a timeout before falling back. `model_reasoning` now starts with gemini-3.5-flash-lite: right on every exercise we could grade, about twice as fast, and with enough free quota for a classroom.
2. **Escalation, not repetition.** When the device proves an answer wrong, the one correction goes to `model_repair`, with the strongest models first (gemini-3.5-flash, then gemini-4-hydrogen). The scarce strong-model quota is spent only where the device found a real mistake.
3. **A budget for thinking.** The solver gets its own timeout (`solution_timeout_ms`, 40 s), a larger output budget for thinking tokens (`solution_max_tokens`) and an explicit thinking level. A truncated answer moves on to the next model instead of failing.
4. **A stricter device check.** An answer that holds but leaves out a real solution is no longer marked as checked (x³ = x answered with ±1 misses 0). Rejected values ("x = −1 es extraña") are ignored, and the parser now reads sin²x, sin 3x and log₁₀ correctly.
5. **One line for every answer.** The prompt now asks for every answer on the last line, so the student and the device both see all of them.

All of these settings live in Remote Config, so they can be changed during judging without a new build.

## Limits

- One run per model, on one day. Latency on the free tier varies with load. Three exercises timed out at 60 s on otherwise fast models, which looks like a stalled request rather than a hard problem.
- The exercises are in Spanish and come from school and early university courses.
- The grader reads common notations. Answers it cannot read are reported as ungraded, never as correct.

## Reproduce it

```bash
npm run dev -- --port 5174          # development server with the App Check debug token
node scripts/eval-solver.mjs --models=gemini-3.5-flash-lite --thinking=high --tag=fl35
node scripts/eval-solver.mjs --probe=gemini-3.5-flash-lite:high,gemini-3.5-flash:high   # time single raw calls
```

Each exercise costs one or two real model requests against the project's quota. The results are written to `.local/eval/`.
