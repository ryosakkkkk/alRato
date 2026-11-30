# Devpost submission: alRato

Ready-to-paste text for every field of the #BuildHybridAI entry. Copy what is inside each box. The notes outside the boxes are for the team and do not go on Devpost.

## Submission status

Last updated November 30, 2026. The deadline is **November 30, 2026, 2:00 PM PT**.

Done: the Firebase project with AI Logic, App Check and Remote Config, the public repository, and Devpost steps 1 to 4 except the demo video link, filled with the texts of November 27. The solve-first code is committed and pushed (commit `5bffbd3`, November 30), and on November 30 the hosted app was serving that build, which has no WebLLM chunk.

Still open, in this order:

1. **Commit and push these three documents** (`README.md`, this file and [`docs/demo/VIDEO_SCRIPT.md`](../demo/VIDEO_SCRIPT.md)), so the repository matches these texts. Leave the untracked `tests/tmp-regrade.test.ts` out: it reads local evaluation files and would fail `npm test` on a clean clone.
2. **Make sure the Remote Config template is deployed** (`npx firebase-tools deploy --only remoteconfig`). Values on the server override the defaults in the code, and the earlier template put gemini-3.8-flash first in `model_reasoning`. If the code changes again, run `npm run build` before `npx firebase-tools deploy --only hosting`: Hosting serves whatever is in `dist`.
3. **Replace the Devpost texts with the ones below.** The November 27 texts still describe the hint ladder as the main flow and list the phone model that is now compiled out.
4. **The demo video must still be uploaded to YouTube** as a public video, in English, under 3 minutes ([`docs/demo/VIDEO_SCRIPT.md`](../demo/VIDEO_SCRIPT.md)). Then paste its link into the Devpost video field and into the README, where a TODO marks the place.
5. **Tick the eligibility and attestation checkboxes.**
6. **The final Submit must be pressed by the team.** Saving a draft is not submitting.

| Contest requirement | Where it is met |
|---|---|
| Public repository with a visible open source license | [`LICENSE`](../../LICENSE) (Apache-2.0) |
| Firebase AI Logic imported and really called | [`src/ai/engine.ts`](../../src/ai/engine.ts) |
| All of the app's AI inference goes through Firebase AI Logic | Every model call is in [`src/ai/engine.ts`](../../src/ai/engine.ts). The experimental WebLLM phone model is compiled out of the contest build ([`src/env.d.ts`](../../src/env.d.ts), [`vite.config.ts`](../../vite.config.ts), [`src/ai/localModel.ts`](../../src/ai/localModel.ts)) |
| English description: how AI Logic is used, features, value | Section 3 and the [README](../../README.md) |
| Video of 3 minutes or less, public on YouTube, in English | [`docs/demo/VIDEO_SCRIPT.md`](../demo/VIDEO_SCRIPT.md): about 2 minutes, English captions burned in. **Upload pending** |
| First 30 seconds: who it is for, the problem, how Firebase AI Logic is used | Title cards at 0:00 and about 0:05 in the video |
| App supports English | English and Spanish ([`src/i18n/`](../../src/i18n)) |
| App Check | [`src/firebase/app.ts`](../../src/firebase/app.ts) |
| No keys, secrets or personal data | Config comes from a git-ignored `.env.local` |
| No third-party logos as endorsement | Text mentions only, with a trademark note in the README |
| AI coding assistants disclosed | Sections 3 and 7, and the README |

---

## 1. Project name

```text
alRato
```

## 2. Elevator pitch

183 characters (limit: 200).

```text
Snap a math exercise. Gemini solves it in the cloud through Firebase AI Logic, your device checks the answer with plain arithmetic, and the solution plays like an animated math video.
```

## 3. Project story

<!-- Every number below comes from docs/EVALUATION.md or the README. Do not add a number that was not measured. -->

````markdown
## Inspiration

When the professor finishes an exercise on the board, the phones go up. At home the photo is all that is left, and the step that made sense in class no longer does. An AI can give the answer in seconds, but it can be confidently wrong, and an answer that is only read does not stay.

We read the research before designing anything, and it shaped the product. For a beginner, a worked example teaches more than struggling alone: in algebra experiments, students who learned from worked examples then solved similar problems faster and with fewer errors (Sweller & Cooper, 1985). But unguarded AI help can backfire: in a field experiment, unrestricted GPT-4 raised practice grades by 48% and lowered later exam grades by 17% (Bastani et al., 2025). And what makes learning last is recalling it later (Roediger & Karpicke, 2006), spaced over days (Cepeda et al., 2006).

So alRato shows the full worked solution first, and never alone: the device checks it with arithmetic, the feedback names the key idea and the usual mistake, and the idea comes back as practice over the following weeks. A student who wants to try first switches to **Hints first**. "Al rato" is Latin American Spanish for "in a little while".

## What it does

1. **Snap.** A full-screen camera, like a math scanner: frame one exercise and shoot. No camera? **Try an exercise** sends any of six sample exercises through the same pipeline in one tap.
2. **Read and organize.** Gemini reads the handwriting and math through Firebase AI Logic and labels the note.
3. **Solve first.** An exercise is solved straight away by a thinking Gemini model. While it thinks, a dark board fills with moving math characters and a counter.
4. **Watch it.** The solution plays like an animated math video: each line is written glyph by glyph while the graph is drawn in sync, the answers land on the picture as they are written, the final answer gets a box, and the device's check is stamped under it. Play, pause, scrub, replay or show all.
5. **Check it, with no AI.** The device puts the answers back into the equation, compares a derivative with the slope, integrates numerically or evaluates both sides of a calculation. An answer that holds but leaves out a real solution is not marked as checked. If the device proves the answer wrong, the one correction escalates to the strongest model.
6. **Feedback.** The method, the key idea and the common mistake for that exercise, plus what the student's history on the device says, when it has something to say.
7. **Practice.** A short question comes back on a schedule of 1, 3, 7, 16 or 35 days, depending on how well the student remembered it.
8. **Proof.** Every AI answer has a receipt with the SDK's `inferenceSource`, the bytes sent and the time. Each solution also lists the agent's steps and where each ran, and under each solution or hint is a count measured by the browser itself: "Measured by your browser: 1 request to the cloud model for this answer." Zero means the answer never left the device.

It also links a new exercise to an older note the student already has, keeps private notes on the device, waits offline and resumes by itself, works in English and Spanish, and installs as a PWA or as an Android app.

## How we built it

**Firebase AI Logic hybrid inference, chosen per task.** One policy function, `decideRoute()` in `src/ai/router.ts`, picks an SDK inference mode for each call:

- **Private notes** use `ONLY_ON_DEVICE` (Gemini Nano). If the device has no model, they wait, even on a perfect connection.
- **Reading a photo, organizing a note and the full solution** use `PREFER_IN_CLOUD` when Gemini Nano is ready. On paid mobile data, reading prefers the device.
- **Hints** use `PREFER_ON_DEVICE`: with Gemini Nano, no network and no API cost.
- **Without Gemini Nano** (every phone today, and any computer that has not downloaded it), everything that is not private uses `PREFER_ON_DEVICE`, which runs in the cloud until a local model is ready.
- **No route available:** the note waits in a queue and resumes by itself.

`src/ai/engine.ts` runs that decision through `getGenerativeModel` with `inCloudParams` and `onDeviceParams`. One JSON Schema configures both routes (`responseSchema` in the cloud, `responseConstraint` on Gemini Nano), so the app handles a single shape. Only the solver gets a thinking level (`thinkingConfig`) and a larger token budget. App Check with reCAPTCHA Enterprise protects the cloud route.

**A small agent: each model on what it does best.** Remote Config holds a chain of models for each role. gemini-3.5-flash-lite reads, organizes and solves; gemini-3.5-flash and gemini-4-hydrogen lead the correction chain and otherwise serve only as backups. The device checks, draws and remembers the student with no model at all. Only a mistake the device has proved escalates to the strong models, whose free quotas are small. When a model's free daily quota runs out, the next model in the chain answers.

**Chosen by measurement.** We ran 51 exercises with known answers through the real pipeline, one solver model at a time, on the free tier. Our first default, gemini-3.8-flash, never answered within 150 s. gemini-3.5-flash-lite with high thinking got 49 of the 50 it answered right, with a median of 8.3 s, so it solves now. The whole method is in `docs/EVALUATION.md`.

**A check that is not a model.** Instead of asking a second model to judge the first, the device reads the exercise and the final line with a small parser (no `eval`) and does the arithmetic. It is narrow on purpose and says nothing when it cannot tell.

**The video is drawn on the device.** The solver only names a picture and its formulas. The device computes every coordinate, sets each glyph with KaTeX and drives the writing and the picture from one clock, so pausing and scrubbing move both together.

**Proof from the browser.** Besides the receipts, alRato counts the requests to the Firebase AI Logic endpoint in the browser's own Resource Timing entries, for each solution or hint.

**Inside the rules.** We had built an experimental phone model with WebLLM on WebGPU. The rules ask that all of the app's AI inference go through Firebase AI Logic, so it is compiled out of the contest build. On-device AI is Gemini Nano through Chrome's Prompt API, via Firebase AI Logic. On phones, where Chrome for Android does not offer Gemini Nano to web pages, the AI runs in the cloud through Firebase AI Logic and private notes wait. The project stays on the no-cost tier.

The client is React 19, TypeScript and Vite, packaged as an installable PWA and as an Android Trusted Web Activity. Notes live in IndexedDB through Dexie, KaTeX renders the math, and optional Google sign-in with Firestore sync lets a student snap on a phone and study on a laptop with Gemini Nano; private notes are never synced.

We built alRato with **Claude Code**, an AI coding assistant, and we disclose that here and in the repository.

## Challenges we ran into

**The model we assumed was strongest never answered.** We started with the model we thought was best for long reasoning. On the free tier, gemini-3.8-flash did not answer within 150 s at any thinking level, so every solution waited out a timeout before falling back. Running every candidate on the same 51 exercises (the stronger ones until their small free quotas ran out) moved the default to gemini-3.5-flash-lite, and gave the stronger models that did answer, gemini-3.5-flash and gemini-4-hydrogen, a narrower job: corrections.

**An answer that holds can still be wrong.** For x³ = x, the answer ±1 satisfies the equation and misses 0. The device check now looks for real solutions the final line leaves out, ignores values the solution itself rejects as extraneous, and stays quiet where the exercise may limit the answers (periodic equations, restricted domains, word problems).

**A right answer with a broken last line.** The one miss in our evaluation had the right values, but the model escaped a line break twice and the last step came out garbled. The validator now repairs that.

**A "device only" mode that was not.** The docs say `ONLY_ON_DEVICE` throws when no local model exists. Reading the SDK source, we found that in version 13.4 a browser without the Prompt API gets no Chrome adapter, and a request with no adapter goes straight to the cloud. On any phone, a private note would have left the device with no error. We added a gate that refuses the call before the SDK runs, a second check on `inferenceSource`, and a test that pins the behavior against the real SDK.

**Staying inside the rules.** We had a phone model on WebGPU that could run hints on a phone with no network, but it was not Firebase AI Logic. We compiled it out rather than bend the rule.

**A small model got the kind wrong.** In a real on-device run, Gemini Nano filed a worked exercise as a formula in three of four tries. Since the kind now decides whether a note is solved, organizing runs in the cloud when it is allowed, and the student can fix the kind with one tap.

**Testing without the hardware.** Our computers and phones cannot run Gemini Nano, so we ran the real model in a free cloud virtual machine with 4 CPU cores and 16 GB of RAM. It downloaded the model and answered real prompts. Those were single runs, so we present them as proof that the route works, not as a benchmark.

## Accomplishments that we're proud of

- A solver chosen by measurement, then the app tested as shipped: 50 of 50 gradable exercises right on 51 real textbook exercises, 30 of them confirmed by the device with no AI, a median of 10.4 s, and not one false "checked on this device" or false alarm.
- A worked solution that plays like a math video and is drawn entirely on the device, from a few words of description by the model.
- Proof a student can check: receipts from the SDK itself and a request count measured by the browser.
- A privacy promise enforced in several independent layers and tested against the real SDK, including a behavior the documentation does not describe.
- A complete product: camera, sample exercises, offline queue, library, solve first and hints first, the device check, feedback, spaced practice, two languages, an Android app and one-tap data deletion.

## What we learned

- Measure the model before you trust it. Our assumed best model was the one that never answered.
- Hybrid is not a fallback flag. It is a policy, and each task deserves its own answer on latency, cost and privacy.
- A small exact check beats a second opinion. Arithmetic on the device costs nothing, keeps the data private and never says "correct" when it cannot tell.
- Read the SDK. The most important thing we found was not in the docs.
- The research is more careful than the slogans. Worked examples help beginners, unguarded answers can hurt, and the difference is in what comes after the answer.

## What's next

- Run alRato with real students, and measure what solve-first and hints-first each do for exam results and recall.
- Test it on real phones, and measure the solver on more courses and in English.
- Measure reading quality on real handwriting, and how often "Connected to your note" picks the right note.
- Bring on-device AI to phones through Firebase AI Logic as soon as it is available there for a web app like ours.
- Fit the review schedule to real data instead of fixed intervals.

## References

Bastani et al. (2025), *PNAS* 122(26). Cepeda et al. (2006), *Psychological Bulletin* 132(3). Roediger & Karpicke (2006), *Psychological Science* 17(3). Sweller & Cooper (1985), *Cognition and Instruction* 2(1), 59–89. Full list with DOIs in the repository README.
````

## 4. Built with

```text
firebase-ai-logic, gemini, gemini-nano, chrome-prompt-api, firebase, firebase-app-check, firebase-remote-config, firebase-hosting, firebase-authentication, cloud-firestore, recaptcha-enterprise, react, typescript, vite, indexeddb, dexie, katex, pwa, workbox, trusted-web-activity, vitest, claude-code
```

## 5. "Try it out" links

```text
https://alrato-e3564.web.app
https://github.com/ryosakkkkk/alRato
```

## 6. Testing instructions for judges

````markdown
**No account or setup is needed.** Open https://alrato-e3564.web.app in any modern browser. Desktop Chrome is best.

**Start here: Try an exercise → Quadratic (no camera needed)**

1. On the home screen, under **Try an exercise**, click **Quadratic**. A whiteboard image of −x² − 2x + 3 = 0 goes through the real pipeline; nothing is pre-filled.
2. The first time, a sheet explains the cloud route. Choose **I am 18+ and I agree**, or **Keep everything on this device** to see the note wait instead.
3. **Reading your photo…** and **Organizing your note…** each leave a receipt: **In the cloud**, the size sent and the time. Click one to see why that route was chosen and which model answered.
4. **Solve first:** the exercise is solved straight away, with no button. While a thinking Gemini model works, a dark board of moving math characters counts the seconds.
5. The solution plays like a math video: each step is written glyph by glyph while the parabola is drawn in sync, the answers x = −3 and x = 1 land on the graph, the final line is boxed, and a green stamp such as **Checked on this device, without AI: f(−3) = 0 · f(1) = 0** appears. Try pause, the scrubber, **Replay** and **Show all**.
6. Under the video: **How alRato solved it** (each step and where it ran), the receipt, and **Measured by your browser: 1 request to the cloud model for this answer.** In DevTools › Network, filter by `generateContent` to compare. Below them, the **Feedback** card: method, key idea and common mistake.
7. Click **Practice**, answer, click **See answer** and rate yourself. The question comes back in 3 days, or tomorrow if you needed help.
8. Back on Home, try **Two curves**, **Integral**, **Derivative**, **Trigonometry** and **Square root** for other pictures and checks.
9. Open **Your AI**. **Your agent: each model on what it does best** shows which model does each job, read from Remote Config. Under **When you photograph an exercise**, switch to **Hints first** and try another exercise: it now climbs nudge, hint, first step and full solution.

**Other routes**

- **Private note:** open the camera and turn on **Only on this device** before the shot, or before choosing a gallery image. Without Gemini Nano the note waits: "Private note. It stays here until this device has a local AI model." No `generateContent` request is made.
- **On-device:** desktop Chrome 148 or later, with 22 GB free and either a GPU with more than 4 GB of VRAM or 16 GB of RAM and 4 CPU cores. In **Your AI**, click **Download on-device AI**, switch to **Hints first** and ask for a hint. The receipt says **On this device · nothing sent**, and the browser's count says no request left the device.
- **Offline:** set DevTools › Network to **Offline**. With Gemini Nano, help keeps working on the device. Without it, a new photo waits, then finishes by itself when you go back online.
- **Connection to an older note:** on an empty library, click **Try it with sample notes**, then **Add the Bellman board**. When the model judges it helpful, **Connected to your note** links the exercise to *Weighted average*.

**Good to know:** the free cloud quota is shared by every visitor. If a note says today's AI allowance is used up, it continues by itself the next day. The computer used for the demo video has no Gemini Nano, so every AI answer in the video comes from the cloud.

**If you cannot run Gemini Nano**, the privacy gate and the routing policy are covered by automated tests that use the real Firebase SDK with a stubbed Prompt API:

```bash
git clone https://github.com/ryosakkkkk/alRato
cd alRato
npm install
npm test
```

Full instructions are in the README, under "Testing instructions for judges".
````

## 7. What was built during the submission period

```text
alRato was written from scratch during the submission period, starting from an empty folder. This includes the React app; the per-task hybrid router and engine on Firebase AI Logic; the privacy gate that guards against the SDK's cloud path for ONLY_ON_DEVICE; the offline queue; the solve-first flow and the optional hint ladder; the solution video, with its glyph-by-glyph writing, six animated pictures, shared clock and controls; the board of moving math characters shown while the model thinks; the on-device answer check, its formula parser and the escalated correction; the feedback card; teaches/needs retrieval; the learner model; spaced practice; the receipts, the agent trace and the browser-measured request count; the six sample exercises; the solver evaluation (scripts/eval-solver.mjs and its 51 exercises) and the model choice based on it; the full-screen camera; the English and Spanish interface; optional Google sign-in with Firestore sync; the Android app (a Trusted Web Activity); the automated tests; the Firebase configuration; and the documentation.

An experimental phone model (WebLLM on WebGPU) was also written during the period. It is compiled out of the contest build, because all of the app's AI inference must go through Firebase AI Logic.

Pre-existing work is limited to third-party open source libraries, listed with their licenses in the README: the Firebase JS SDK, React, Dexie, KaTeX, Vite, vite-plugin-pwa with Workbox, TypeScript, Vitest, jsdom, fake-indexeddb, WebLLM (installed for the disabled experiment, not in the bundle), and the Fraunces, Inter and Caveat fonts. The Android app is generated with Bubblewrap and uses Google's android-browser-helper.

The project was built with Claude Code, an AI coding assistant.
```
