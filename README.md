# alRato

**Snap an exercise in class. alRato solves it, plays the solution like an animated math video, checks the answer on your device, and brings the idea back as practice.**

alRato is for students who photograph an exercise or the board in class and then get lost in the steps at home. The photo goes through Firebase AI Logic: Gemini in the cloud reads it and solves it, and the device does the rest without any model. It checks the final answer with plain arithmetic, draws the solution, remembers what the student finds hard and schedules spaced practice. On a computer with Gemini Nano, hints and private notes run on the device through the same SDK. "Al rato" is Latin American Spanish for "in a little while".

**Try it:** [alrato-e3564.web.app](https://alrato-e3564.web.app), no account needed. On the home screen, **Try an exercise › Quadratic** runs the whole pipeline without a camera. · **Demo video:** link added with the submission (under 3 minutes, English captions) <!-- TODO: replace with the public YouTube link --> · **Spanish guide to the system and the Android app:** [docs/COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md)

| | |
|---|---|
| **Who it is for** | Students in school and early university math who photograph an exercise in class and get stuck on the steps later. |
| **What it does** | **Solve first.** The photo is read, organized and solved straight away. The solution plays like an animated math video, the device checks the answer, and then come feedback (method, key idea, common mistake) and a practice question that comes back on a schedule of 1, 3, 7, 16 or 35 days. **Hints first**, a choice in **Your AI**, is there for students who want to try on their own. |
| **Firebase AI Logic** | Every model call goes through Firebase AI Logic. [`decideRoute()`](src/ai/router.ts) picks the SDK inference mode for each task: private notes use `ONLY_ON_DEVICE`; with Gemini Nano ready, reading, organizing and the full solution use `PREFER_IN_CLOUD` and hints use `PREFER_ON_DEVICE`; without it, as on every phone, everything that is not private runs in the cloud. With no route available, the note waits and resumes by itself. |
| **A small agent** | Each job goes to whatever does it best, and the model for each role is set in Remote Config. A fast thinking Gemini model solves; the device checks the answer with arithmetic and no model. Only when the device proves an answer wrong does the one correction escalate to the strongest model. |
| **Measured, not assumed** | The solver was chosen by running 51 exercises with known answers through the real pipeline. gemini-3.5-flash-lite with high thinking got 49 of the 50 it answered right, with a median of 8.3 s, and the device never marked a wrong answer as checked ([docs/EVALUATION.md](docs/EVALUATION.md)). |
| **Proof on every answer** | A receipt shows the SDK's own `response.inferenceSource`, the bytes sent and the time. Under each solution or hint, a count the browser itself measured: "Measured by your browser: 1 request to the cloud model for this answer." Zero means the answer never left the device. |
| **An SDK behavior we guard against** | In SDK 13.4, `ONLY_ON_DEVICE` in a browser without the Prompt API silently goes to the cloud. alRato refuses that call before the SDK runs: see `assertOnDevicePossible` in [`src/ai/engine.ts`](src/ai/engine.ts) and [`tests/engine.test.ts`](tests/engine.test.ts). |

**Read next:** [How it uses Firebase AI Logic](#how-firebase-ai-logic-is-used) · [Measured, not assumed](#measured-not-assumed) · [Privacy model](#privacy-model) · [Testing instructions for judges](#testing-instructions-for-judges) · [Architecture](docs/ARCHITECTURE.md) · [Decision record](docs/ADR-001-hybrid-inference.md)

## The problem, and what the research says

A photo of an exercise feels like studying. At home, the step that made sense in class no longer does. An AI answer arrives fast, but it can be wrong, and an answer that is only read is soon forgotten. Before designing anything, we read what is known about that moment.

- **Worked examples help beginners.** In algebra experiments with high school students, those who learned from worked examples, rather than by solving every problem themselves, then solved similar problems faster and with fewer errors. The advantage did not extend to problems unlike the examples (Sweller & Cooper, 1985). That is why alRato shows the full worked solution first, and why practice follows it.
- **Unguarded AI help can backfire.** In a field experiment with nearly a thousand high school math students, unrestricted GPT-4 raised practice grades by 48% and lowered grades on a later unassisted exam by 17%. A version with learning safeguards largely removed that harm (Bastani et al., 2025). That is why a solution in alRato never comes alone: the device checks it, the feedback names the key idea and the usual mistake, the idea comes back as spaced practice, and **Hints first** stays available for a student who wants to try first. We have not measured whether this avoids the harm Bastani et al. found.
- **Recalling beats rereading.** On delayed tests, students who practiced recalling a text remembered substantially more than students who restudied it (Roediger & Karpicke, 2006).
- **Spacing works, and the best gap grows with how long you need to remember** (Cepeda et al., 2006). Of ten study techniques reviewed by Dunlosky et al. (2013), practice testing and distributed practice were the only two rated high utility.
- **Prior knowledge helps when it is activated, relevant and consistent with the new material** (Brod, 2021). It does not help automatically: a meta-analysis of 8,776 effect sizes found that prior knowledge strongly predicts later knowledge but, on average, not how much a student gains (Simonsmeier et al., 2022). That is why alRato points to one specific earlier note instead of saying "review the basics".
- **The photo is not the learning.** Results on photographing lecture slides are mixed. In-person experiments found it impairs memory for the slide content (Trego et al., 2025), and longhand notes beat photos for a recorded lecture (Wong & Lim, 2023), while online experiments found a benefit (Ditta et al., 2023; Trego et al., 2025). We do not claim that photos help. In alRato a photo is only the start.

alRato is designed around these findings. It has not been evaluated with students yet, so we make no claim about learning gains. Full references are at the [end of this file](#references).

## What it does

1. **Snap.** The camera opens full screen with a frame to aim at one **exercise** or the whole **board**; its corners can be dragged, and only what is inside the frame is kept. The first time, the camera permission is asked right there, with a line on why. The gallery, an optional line of context and an **Only on this device** switch sit around the shutter. The photo is saved locally and the note opens at once. No camera? **Try an exercise** on the home screen has six one-tap exercises (quadratic, two curves, integral, derivative, trigonometry, square root), each drawn as a whiteboard image and sent through the same real pipeline ([`src/core/samples.ts`](src/core/samples.ts)).
2. **Read and organize.** A background queue sends the photo to Gemini through Firebase AI Logic, which transcribes it with the math in LaTeX, then labels the note: kind, title, subject, topic, what it teaches and what it needs. If no route is available, the note waits and continues by itself.
3. **Solve first.** As soon as an exercise is read and organized, the open note solves it, once per visit, with no button to press ([`src/ui/DetailScreen.tsx`](src/ui/DetailScreen.tsx); Remote Config `auto_solve`). While the thinking model works, a dark board fills with moving math characters, with a counter ("Solving… 6 s") ([`src/ui/SolvingField.tsx`](src/ui/SolvingField.tsx)). If the reading looks doubtful, the note waits for the student to check the text and tap **Solve it**.
4. **Watch the solution.** The solution plays like an animated math video on one dark stage ([`src/ui/SolutionSteps.tsx`](src/ui/SolutionSteps.tsx)). Under a title that names the exercise and, when it is short, its equation, each step is written glyph by glyph; on a computer the derivation is on the left and the picture on the right, and on a phone they stack. The picture is drawn in sync with the lines: first the axes, then the curve traced by a moving point, then each answer appears on the graph as it is written in the text. Labels take the colour of what they name, the final answer gets a box, and then the device's check is stamped under it. One clock drives the writing and the picture ([`src/ui/videoClock.ts`](src/ui/videoClock.ts)), so play/pause, the scrubber, the step counter, **Replay** and **Show all** move both together. The full text stays in the page for screen readers, and a student who asked the system for less motion gets the finished frame. The solver only names the picture and its formulas; the device computes every coordinate and draws one of six scenes: a graph with its zeros, two curves meeting, the area under a curve filled by rectangles, secant lines turning into the tangent, a point on the unit circle drawing the sine wave, or a parametric curve ([`src/ui/Visuals.tsx`](src/ui/Visuals.tsx)).
5. **Check it on the device, with no AI.** [`src/core/verifier.ts`](src/core/verifier.ts) reads the exercise from the note and the final line of the solution, and does the arithmetic: it puts each answer back into the equation, compares a derivative with the slope of the function at sample points, integrates numerically, or evaluates both sides of a calculation. It covers equations in *x*, systems of two functions, derivatives (also at a point), definite and indefinite integrals, and calculations with no unknown. An answer that holds but leaves out a real solution is not marked as checked (for x³ = x, the answer ±1 misses 0). Values the solution rejects as extraneous are not taken as answers, but rejecting a value that really solves the equation counts as leaving it out. Formulas are read by a small parser with no `eval` ([`src/core/plot.ts`](src/core/plot.ts)), which understands sin²x, sin 3x and log₁₀. When the check passes, a green stamp says **Checked on this device, without AI**, for example "f(−3) = 0 · f(1) = 0". When the device cannot tell, it says nothing rather than guess. When it proves the answer wrong, one correction is asked for, from the strongest model, which is told exactly what failed; the corrected solution is checked again ([`src/ai/help.ts`](src/ai/help.ts)).
6. **Feedback.** After the solution comes a card written by the solver for that exercise: the **Method**, the **Key idea** that unlocks it and the **Common mistake** in exactly this kind of exercise, plus what the student's history on this device says when it has something to say. It arrives with the solution; there is no second model call.
7. **Practice.** The solution also proposes a short question. The student answers from memory, reveals the answer and rates themselves, and the card comes back on a Leitner-style schedule of 1, 3, 7, 16 or 35 days ([`src/core/srs.ts`](src/core/srs.ts)). A question whose answer key the device can prove wrong is dropped.
8. **Connect.** An answer can link to one earlier note under **Connected to your note**, with one sentence that starts from what the student already knows. On-device retrieval matches what the new note *needs* against what older notes *teach*, so a Bellman equation exercise can connect to a weighted-average note even though they share almost no words.
9. **Learn about the student.** From the help each exercise needed and how practice went, [`src/core/learner.ts`](src/core/learner.ts) keeps a mastery estimate per concept, on the device. The solver is told which concepts are hard for this student and which are known. No model is trained; Gemini arrives trained by Google.
10. **Hints first, for students who want to try.** In **Your AI › When you photograph an exercise**, the student can switch from **Solve it right away** to **Hints first**. Then an exercise gets a ladder of four rungs: nudge, hint, first step and full solution, following the classic tutoring sequence of pointing, teaching and bottom-out hints (VanLehn, 2006).
11. **See the proof.** Every answer has a receipt. Under a solution, **How alRato solved it** lists each step of the agent and where it ran, and **Your AI** shows which model does each job and how many answers ran on the device and in the cloud.

The app is white by default, with a dark theme in **Your AI › Appearance**. The phone navigation is a bottom bar: Home · Library · the camera in the centre · Practice · Your AI. With **optional sync**, a student can snap on a phone and study on a laptop with Gemini Nano. Sync is off until the student turns it on, and private notes never sync.

## How Firebase AI Logic is used

Every model call in alRato goes through Firebase AI Logic, on the Gemini Developer API (`GoogleAIBackend`), using its no-cost tier. Two files hold the design:

- **[`src/ai/router.ts`](src/ai/router.ts)** is the policy. `decideRoute()` picks an SDK inference mode for each task, or decides that the task must wait.
- **[`src/ai/engine.ts`](src/ai/engine.ts)** is the execution. It builds the hybrid model, runs the privacy gate, calls `generateContent`, reads `response.inferenceSource`, walks the model chain for the role, falls back when needed and writes the receipt.

```ts
// src/ai/engine.ts, simplified
const model = getGenerativeModel(ai, {
  mode, // chosen per task by decideRoute()
  inCloudParams: {
    model: cloudModel, // the role's chain from Remote Config, first choice first
    systemInstruction,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema,
      maxOutputTokens,
      thinkingConfig: { thinkingLevel }, // only the solver asks for one (solution_thinking)
    },
  },
  onDeviceParams: {
    createOptions: { expectedInputs, expectedOutputs, initialPrompts: [{ role: 'system', content: system }] },
    promptOptions: { responseConstraint: responseSchema },
  },
}, { timeout });
const result = await model.generateContent(parts);
const source = result.response.inferenceSource; // ON_DEVICE or IN_CLOUD, shown on the receipt
```

What we use from the platform:

- **Hybrid inference** with all four modes.
- **One JSON Schema for both routes** ([`src/ai/schemas.ts`](src/ai/schemas.ts)): `responseSchema` in the cloud and `responseConstraint` on Gemini Nano, so the app handles one shape.
- **Text and image prompts** on both routes.
- **A thinking level** (`thinkingConfig`) and a larger output budget for the solver only, and a per-request timeout.
- **`initializeDeviceModel()`** with a progress callback, started from a button because Chrome requires a user gesture for the download.
- **App Check** with reCAPTCHA Enterprise ([`src/firebase/app.ts`](src/firebase/app.ts)). Without it, the cloud route stays closed.
- **Remote Config** ([`src/firebase/remoteConfig.ts`](src/firebase/remoteConfig.ts)) for the model chain of each role, the solver's thinking level, token budget and timeout, the daily cap and `auto_solve`, so a model can be swapped during judging without a rebuild.

### The agent: each model on what it does best

| Role | Who does it | Where | Why |
|---|---|---|---|
| Read the photo | `model_vision`: gemini-3.5-flash-lite first | Cloud; Gemini Nano on paid mobile data | Handwriting and math need strong vision |
| Organize the note | `model_text`: gemini-3.5-flash-lite first | Cloud when allowed | Its kind decides whether the note is solved |
| Solve: the full worked solution | `model_reasoning`: gemini-3.5-flash-lite first, high thinking | Cloud | Chosen by measurement: right on 49 of the 50 exercises it answered, median 8.3 s, with a large free quota |
| Check the answer | [`src/core/verifier.ts`](src/core/verifier.ts), no model | Device | Exact arithmetic: private, free and instant |
| Correct a proven mistake | `model_repair`: gemini-3.5-flash first, then gemini-4-hydrogen | Cloud | Escalation: the strong models have small free quotas, so they are spent only where the device found a real mistake |
| Hints, in Hints first mode | Gemini Nano when it is ready; otherwise `model_text` | Device, or cloud | Short and frequent: instant, free and private on the device |
| Draw the idea | [`src/ui/Visuals.tsx`](src/ui/Visuals.tsx), no model | Device | The solver only names the picture and its formulas |
| Remember the student | [`src/core/learner.ts`](src/core/learner.ts), no model | Device | Mastery per concept, from help and practice |
| Count the requests | [`src/ai/network.ts`](src/ai/network.ts), the browser's Resource Timing | Device | Proof measured by the browser itself, not by the app's own bookkeeping |

**Escalation, not repetition.** The solver is right most of the time, and it is fast. When the device proves an answer wrong, asking the same model again would spend another request on the same blind spot, so the one correction goes to `model_repair`, whose chain starts with the strongest models. The correction is told in words what the device found (which answer leaves what instead of 0, which slope or integral it computed, or which real solution is missing) and gets the earlier attempt, and its answer is checked again. It happens at most once per solution.

**Backups and the free tier.** Each role has a chain of models in Remote Config, and [`attemptWithBackups()`](src/ai/engine.ts) walks it in order. When the API says a model's free daily quota is gone, this device skips that model until midnight Pacific time and the next one answers ([`src/ai/quota.ts`](src/ai/quota.ts)). A timeout or an overloaded model moves to the next one. For the solver, a retired model moves on too, a model that does not accept a thinking level is asked once more without one, and an answer cut off by its token budget or malformed goes to the next model. A cap of 40 cloud calls per browser per day keeps one heavy user from using up the quota every visitor shares.

**On phones.** Firebase AI Logic's on-device inference on the web is Chrome's Prompt API with Gemini Nano, and Chrome for Android does not offer it to web pages. So on a phone, the Android app included, every AI task runs in the cloud through Firebase AI Logic after the student's consent, and a private note waits on the device. The check, the drawing, the memory and the practice need no model, so they run on every phone. The code also holds an experimental phone model (WebLLM on WebGPU), but it is compiled out of this build because the contest asks that all AI inference go through Firebase AI Logic ([`src/env.d.ts`](src/env.d.ts), [`vite.config.ts`](vite.config.ts), [`src/ai/localModel.ts`](src/ai/localModel.ts)). In this build, the only model on the device is Gemini Nano.

### Which task uses which mode, and why

`decideRoute()` evaluates these rules in order. The first match wins.

| # | Situation | Inference mode | Why | Receipt or wait reason |
|---|---|---|---|---|
| 1 | Private note, Gemini Nano ready | `ONLY_ON_DEVICE` | The student said it stays here | `private_note` |
| 2 | Private note, no Gemini Nano | No call: waits in the queue | It must never fall back to the cloud | `private_needs_device` |
| 3 | No usable cloud (offline, not configured, no consent, daily cap reached or App Check paused), Gemini Nano ready | `ONLY_ON_DEVICE` | The device is the only route | `offline`, `user_local`, `cloud_cap`, `no_cloud` |
| 4 | No usable cloud, no Gemini Nano | No call: waits in the queue | It resumes when a route opens | `offline_no_model`, `needs_consent`, `cloud_declined`, `app_check_paused`, `cloud_cap_no_model`, `cloud_unavailable` |
| 5 | Online, no Gemini Nano (every phone today) | `PREFER_ON_DEVICE` | Runs in the cloud now, and picks up Gemini Nano as soon as it is ready | `no_local_model` |
| 6 | Student chose **Device first** | `PREFER_ON_DEVICE` | The student's call | `user_local` |
| 7 | Student chose **Best quality** | `PREFER_IN_CLOUD` | The student's call | `user_quality` |
| 8 | Reading a photo on paid mobile data | `PREFER_ON_DEVICE` | Saves the student's data | `save_data` |
| 9 | Reading a photo on a normal connection | `PREFER_IN_CLOUD` | Handwriting and math need the stronger vision model | `vision_quality` |
| 10 | Organizing a note | `PREFER_IN_CLOUD` | The kind and the links decide what the student sees next | `classify_quality` |
| 11 | The full worked solution | `PREFER_IN_CLOUD` | Long reasoning by a thinking model, once per exercise; the device then checks it | `solution_quality` |
| 12 | Input over 3,500 characters | `PREFER_IN_CLOUD` | Long prompts go to the model with more room | `long_input` |
| 13 | Hints and other short help | `PREFER_ON_DEVICE` | Short, frequent and interactive: no network, no API cost | `everyday_local` |

The engine then covers what the SDK does not. If an on-device call fails or returns unusable output and the note is not private, it retries with `ONLY_IN_CLOUD` (`device_failed_fallback`); the SDK does not do this by itself once it has committed to the device. If every cloud model fails for a passing reason and Gemini Nano is ready, it finishes on the device. If App Check refuses the browser, the cloud pauses there for about a day and the note says so.

### Architecture

```mermaid
flowchart TB
    subgraph Browser["Student's browser (the PWA, or the Android app)"]
        direction TB
        UI["UI: camera, solution video, feedback, practice"]
        Store[("IndexedDB<br/>photos, notes, solutions, cards, receipts")]
        Agent["Agent: read, organize, solve<br/>with on-device retrieval and memory"]
        Check["Device check, no AI<br/>src/core/verifier.ts"]
        Router["Router picks the mode<br/>src/ai/router.ts"]
        Engine["Engine and privacy gate<br/>src/ai/engine.ts"]
        Nano["Gemini Nano<br/>Chrome Prompt API, desktop"]
        UI --> Agent
        Store <--> Agent
        Agent --> Router
        Router --> Engine
        Agent --> Check
        Check -- "proven wrong: one correction" --> Agent
        Engine -- "on device" --> Nano
    end

    subgraph Firebase["Firebase"]
        direction TB
        AppCheck["App Check<br/>reCAPTCHA Enterprise"]
        AILogic["AI Logic"]
        RemoteConfig["Remote Config"]
        Sync[("Auth and Firestore<br/>optional, opt-in")]
        AppCheck --> AILogic
    end

    Gemini["Gemini in the cloud<br/>gemini-3.5-flash-lite reads, organizes and solves<br/>gemini-3.5-flash first for a correction"]

    Engine -- "in cloud, never for private notes" --> AppCheck
    AILogic --> Gemini
    RemoteConfig -. "model chains, thinking, timeouts, caps" .-> Engine
    Store -. "opt-in sync, never private notes" .-> Sync
```

The full design, with sequence and state diagrams, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The reasoning behind the split between client and cloud is in [docs/ADR-001-hybrid-inference.md](docs/ADR-001-hybrid-inference.md). A plain-language guide in Spanish, covering which machine does each part of the work, what travels over the network and how the Android app works, is in [docs/COMO-FUNCIONA.md](docs/COMO-FUNCIONA.md).

## Measured, not assumed

alRato shows a full solution the moment an exercise is read, so the solver has to be right. We chose it by measurement, not by its name. [`scripts/eval-solver.mjs`](scripts/eval-solver.mjs) solves 51 exercises in Spanish with known answers (48 from public textbooks and university problem sets, plus 3 smoke tests; 17 basic, 19 medium and 12 hard) with the app's own agent, through Firebase AI Logic, with App Check, the production prompts, the device check and its single correction. A separate grader ([`src/core/grade.ts`](src/core/grade.ts)) compares each final answer with the known one; the device check never sees the answer key.

**The app as shipped** (November 30, production Remote Config, no override): **50 of 50 gradable answers correct** (the 51st, x = ±√6, was also right but hidden from the grader by a formatting glitch, now fixed), **30 of 51 confirmed by the device with no AI**, **no false "Checked on this device" and no correct answer flagged as wrong**, median 10.4 s to the full solution (p90 16.4 s, max 21 s). Details in [docs/EVALUATION.md](docs/EVALUATION.md).

To choose the solver, earlier runs fixed it to one model at a time, with high thinking, on the free tier:

| Solver model (high thinking) | Correct final answer | Median time | Device check confirmed | Notes |
|---|---|---|---|---|
| **gemini-3.5-flash-lite** | **49 of 50 answered** | **8.3 s** (p90 11.4 s) | 28 | 1 timeout. Large free quota |
| gemini-3.5-flash | 21 of 21 answered | 15.7 s (p90 19.7 s) | 15 | 1 timeout. Free quota ran out after about 22 requests |
| gemini-4-hydrogen | 10 of 10 answered | 15.8 s | 8 | 1 timeout. Free quota ran out after about 12 requests |
| gemini-3.8-flash | — | — | — | Never answered within 150 s on the free tier |

"Device check confirmed" counts the answers the device proved right on its own; on the rest it stayed quiet. The one miss (exercise S1) had the right values, x = 3 and y = −3, but the model escaped a line break twice and the last step came out garbled; `unescapeStepBreaks` in [`src/ai/validate.ts`](src/ai/validate.ts) now repairs that, with a test. **No false greens:** across every run, the device never marked a wrong answer as "Checked on this device". Twice it proved a first answer wrong, and the single correction fixed it.

What we changed because of it:

1. **The solver.** The old default, gemini-3.8-flash, never answered on the free tier, so every solution waited out a timeout before falling back. `model_reasoning` now starts with gemini-3.5-flash-lite.
2. **Escalation, not repetition.** The one correction goes to `model_repair`, strongest model first, so the scarce strong-model quota is spent only where the device found a real mistake.
3. **A budget for thinking.** The solver gets its own timeout (`solution_timeout_ms`, 40 s), a larger output budget (`solution_max_tokens`, 12,288 tokens, which on thinking models covers the thinking and the answer) and an explicit thinking level (`solution_thinking`, high).
4. **A stricter device check:** missing roots, rejected values, and a parser that reads sin²x, sin 3x and log₁₀.
5. **One line for every answer.** The prompt asks for all the answers together on the last line, so the student and the device both see all of them.

The limits are in [docs/EVALUATION.md](docs/EVALUATION.md), with the method and the commands to reproduce it: one run per model on one day, free-tier latency that varies with load, and exercises in Spanish from school and early university courses.

## Privacy model

**Stored on the device.** Photos, notes, solutions, hints, practice cards and usage history live in IndexedDB. The app needs no server of ours, and nothing is synced unless the student opts in.

**Cloud AI asks first.** Nothing goes to the cloud until the student agrees. The first time a note needs the cloud, a short sheet explains in plain words what the free tier of the Gemini Developer API means: what is sent, that Google may use it to improve its products and people may read it, the age limit and the regions where it is not offered. Declining keeps everything on the device: notes run on Gemini Nano when it is there and otherwise wait. The choice can be changed at any time under **Your AI › Cloud AI**.

**What can leave the device.** Only for notes that are not private, only after that consent, and only what the task needs:

| Task | Sent to the cloud route |
|---|---|
| Read | The photo (a JPEG of at most 1600 px), the instructions and the optional comment |
| Organize | The transcription (up to 2,400 characters) and the comment |
| Solve, and hints | The note's text, the comment, any hints already given, up to five concept names from the student's history, and short snippets (260 characters each) of up to three related notes that are not private. Never the photo |
| Correction | The same, plus what the device found wrong and the earlier attempt (up to 1,500 characters) |

**Private notes** are protected in six places:

1. The router only ever gives them `ONLY_ON_DEVICE`, or makes them wait.
2. `assertOnDevicePossible()` refuses the call before the SDK runs if the browser has no Prompt API.
3. If a private answer ever reported a source other than on-device, the engine would discard it.
4. A failed private call is never retried in the cloud.
5. `retrievalPool()` in [`src/ai/help.ts`](src/ai/help.ts) and the learner profile keep private notes out of any prompt that could reach the cloud.
6. If a note is marked private while a model is working on it, the queue in [`src/core/queue.ts`](src/core/queue.ts) discards that answer and sends the note back to wait under the private rule, so nothing more about it goes out.

**Optional sync** ([`src/firebase/sync.ts`](src/firebase/sync.ts)) is off by default and needs Google sign-in. It uploads each non-private note's photo, thumbnail, text, comment and labels to the student's own Firestore space. Hints, solutions, practice and receipts stay on the device. Private notes cannot be serialized for upload, [`firestore.rules`](firestore.rules) rejects any document marked private, and marking a synced note private deletes its cloud copy.

### The SDK behavior we guard against

The Firebase documentation says that `ONLY_ON_DEVICE` throws when no on-device model is available. In SDK 13.4 that holds only when Chrome's Prompt API exists. In a browser without it, the SDK creates no Chrome adapter, and `callCloudOrDevice` starts like this:

```js
// node_modules/@firebase/ai/dist/esm/index.esm.js (13.4.0)
async function callCloudOrDevice(request, chromeAdapter, onDeviceCall, inCloudCall) {
    if (!chromeAdapter) {
        return { response: await inCloudCall(), inferenceSource: InferenceSource.IN_CLOUD };
    }
```

So on a phone, an app that trusts the mode would send a "device only" note to the cloud with no error. [`tests/engine.test.ts`](tests/engine.test.ts) pins this behavior against the real SDK and proves that alRato's gate stops it, so the test will flag any change in a future SDK version.

**What the promise covers.** "Only on this device" is a promise from the moment of capture. Turning it on later cannot recall what already left, including a request that is already on its way. Its answer is discarded and nothing more is sent (see [Known limitations](#known-limitations)).

## Features

- Full-screen camera with a draggable frame for one exercise or the whole board, gallery import, an optional line of context and an **Only on this device** switch
- **Try an exercise:** six one-tap sample exercises that run the real pipeline with no camera
- **Solve it right away** (the default) or **Hints first**, chosen in **Your AI**
- Solutions that play like animated math videos, with play/pause, a scrubber, a step counter, **Replay** and **Show all**; keyboard controls; the full text for screen readers; the finished frame for students who asked for less motion
- Six animated pictures drawn on the device: a graph with its zeros, two curves meeting, an area, a tangent, the unit circle and a parametric curve
- The device check with no AI, and one correction escalated to the strongest model when it proves an answer wrong
- Feedback after the solution: method, key idea and common mistake
- Spaced practice with self-rated recall, on intervals of 1, 3, 7, 16 or 35 days
- "Connected to your note" links; the model can cite only notes the app offered it
- A receipt on every AI answer, a browser-measured request count, the agent's trace under each solution, and a **Your AI** screen with the team of models and the on-device and cloud counts
- Route preference: **Smart**, **Device first** or **Best quality**
- Cloud AI only after the student agrees to a plain-words notice; declining keeps every note on the device
- Offline-tolerant queue with automatic retries that resumes on reconnect, when a model becomes ready, or when the app is reopened
- Transcription with math rendered by KaTeX, always editable by the student; labels the student sets are never overwritten
- Library search that ignores case and accents
- English and Spanish, in the interface and in the model's answers
- White by default, dark as an option
- Installable PWA that opens offline after the first visit, and an Android app
- A single button to erase everything on the device
- Optional Google sign-in with Firestore sync between devices, off by default; private notes never sync

## Setup

You need Node 22 and npm 10.

### 1. Run it locally, no Firebase project needed

```bash
npm install
npm run dev
```

Open the local URL Vite prints. Capture, library, practice and on-device inference work without a backend. Cloud tasks wait in the queue, and the badge says **AI not connected**.

### 2. Create a Firebase project

1. In the [Firebase console](https://console.firebase.google.com/), create a project. Google Analytics is not needed.
2. Register a **Web app** and keep its config values for step 5.

### 3. Turn on Firebase AI Logic with the Gemini Developer API

1. Go to **AI Services > AI Logic** and click **Get started**.
2. Choose the **Gemini Developer API**, which has a no-cost tier, and finish the guided setup. It enables the required APIs and enforces App Check for AI Logic.

Do not add a Gemini API key to the app or to this repository. Firebase AI Logic does not need one in client code.

### 4. Set up App Check

1. **Create a site key.** In the Google Cloud console, open the reCAPTCHA page (listed as **Fraud Defense**) for your project, enable the API if prompted, and create a **Web**, score-based key with the checkbox challenge off. Add your production domains. Do not add `localhost`.
2. **Register the app.** In Firebase, go to **Security > App Check > Apps**, register the web app with **reCAPTCHA Enterprise**, and paste the site key.
3. **Get a debug token for local development.** Run `npm run dev` with your config in place, open the browser console and copy the value after `AppCheck debug token:`. In **Security > App Check > Apps**, open your app's menu, choose **Manage debug tokens** and register it. Keep this token private and never commit it.
4. **Confirm enforcement.** In **Security > App Check > APIs**, the Firebase AI Logic row must say **Enforced**.

### 5. Create `.env.local`

```bash
cp .env.example .env.local
```

Fill in the Firebase config values, `VITE_RECAPTCHA_ENTERPRISE_KEY`, and optionally `VITE_APPCHECK_DEBUG_TOKEN` for local development. `.env.local` is git-ignored.

### 6. Remote Config (optional)

The app ships with the same defaults in code, so this step is optional. To change them from the console, deploy [`remoteconfig.template.json`](remoteconfig.template.json). Model settings are comma-separated: the first model is preferred, the rest are backups.

| Parameter | Default | Purpose |
|---|---|---|
| `model_vision` | `gemini-3.5-flash-lite,gemini-3.5-flash,gemini-4-hydrogen` | Cloud models that read handwriting and math from a photo |
| `model_text` | `gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.5-flash` | Cloud models that organize notes and write hints |
| `model_reasoning` | `gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.1-flash-lite` | Cloud models that write the full worked solution, chosen by measurement ([docs/EVALUATION.md](docs/EVALUATION.md)) |
| `model_repair` | `gemini-3.5-flash,gemini-4-hydrogen,gemini-3.5-flash-lite` | The one correction after the device proved a solution wrong: the strongest first |
| `solution_timeout_ms` | `40000` | How long the solver may think before the next model in its chain takes over |
| `solution_max_tokens` | `12288` | Output budget of a full solution; on thinking models it covers the thinking and the answer |
| `solution_thinking` | `high` | Thinking level of the solver: `minimal`, `low`, `medium` or `high`; anything else leaves the model's default |
| `auto_solve` | `true` | Solve an exercise as soon as it is read. Off: the student taps **Solve it** |
| `long_input_chars` | `3500` | Above this, text tasks prefer the cloud |
| `daily_cloud_cap` | `40` | Cloud calls per browser per day before the device or the queue takes over |

### 7. Firestore and Google sign-in (optional)

Only needed for opt-in sync.

1. In the console, create a **Firestore** database and enable **Authentication > Sign-in method > Google**.
2. Under **Authentication > Settings > Authorized domains**, make sure your Hosting domain is listed.
3. Deploy the security rules in [`firestore.rules`](firestore.rules) (see step 8). They limit each student to their own data and reject any document marked private.

### 8. Deploy to Firebase Hosting

[`firebase.json`](firebase.json) is already configured.

```bash
npm run build
npx firebase-tools login
npx firebase-tools use --add
npx firebase-tools deploy --only hosting,remoteconfig
# with opt-in sync enabled:
npx firebase-tools deploy --only firestore
```

Then add your `*.web.app` and `*.firebaseapp.com` domains to the reCAPTCHA key from step 4.

The experimental phone model stays out of every build unless you set `VITE_LOCAL_MODEL=on`. Do not set it for a contest build: that model does not run through Firebase AI Logic.

## Android app (APK)

alRato also ships as an Android app. It is a [Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity) built with Bubblewrap from [`android/twa-manifest.json`](android/twa-manifest.json): Chrome opens the hosted PWA full screen, and [`public/.well-known/assetlinks.json`](public/.well-known/assetlinks.json) proves the app and the site belong together, so there is no address bar. It is the same app, the same code and the same privacy rules, and it updates when the site is deployed. The APK (package `app.alrato`, version 1.0.2, about 1.1 MB) holds no app code, no AI model and no keys.

**How the AI behaves on a phone.** The router is the same. Chrome for Android does not offer Gemini Nano to web pages, so every AI task runs in the cloud through Firebase AI Logic with App Check, after the student's consent, exactly as on the web; a private note is saved and waits on the device (rows 2 and 5 of the routing table). Every receipt says which route was taken. The device check, the drawing and the practice need no model, so they run on every phone.

**Install on a phone.** The APK is not in the repository, so build it as below, copy the signed APK to the phone and open it; Android asks once to allow installs from that source. Opening [alrato-e3564.web.app](https://alrato-e3564.web.app) in Chrome gives the same app without installing anything.

**Build it** (JDK 17 and the Android SDK; the signing key is kept outside the repository):

```bash
npm install --prefix ./.local/bubblewrap @bubblewrap/cli
cd android
node ../.local/bubblewrap/node_modules/@bubblewrap/cli/bin/bubblewrap.js update --skipVersionUpgrade
node ../.local/bubblewrap/node_modules/@bubblewrap/cli/bin/bubblewrap.js build --skipPwaValidation
```

For Google Play, upload the `.aab` and add Play App Signing's SHA-256 fingerprint to `assetlinks.json`, next to the one already there.

## Enable and check Gemini Nano in Chrome

On-device inference through Firebase AI Logic needs **Chrome on desktop**. Chrome on Android and iOS does not offer it to web pages; on phones, alRato uses the cloud.

| Requirement | Value |
|---|---|
| Browser | Chrome 148 or later (the Prompt API shipped to the web in 148; Firebase AI Logic needs 139 or later) |
| Languages | English and Spanish, among others, from Chrome 149 |
| OS | Windows 10 or 11, macOS 13+, Linux, or ChromeOS on Chromebook Plus |
| Storage | At least 22 GB free on the volume that holds the Chrome profile |
| Hardware | A GPU with more than 4 GB of VRAM, or 16 GB of RAM with at least 4 CPU cores |
| Network | An unmetered connection for the first download only |

1. Update Chrome. Firebase's hybrid guide also asks you to set `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` to **Enabled** and relaunch. Do this if `LanguageModel` is undefined or image input reports `unavailable`.
2. Open alRato, go to **Your AI** and click **Download on-device AI**. The button appears when Chrome reports the model as downloadable.
3. Check it in the DevTools console, using the options alRato asks for:

   ```js
   await LanguageModel.availability({
     expectedInputs: [{ type: 'text', languages: ['en', 'es'] }, { type: 'image' }],
     expectedOutputs: [{ type: 'text', languages: ['en'] }],
   });
   // "available" means the model is ready.
   ```

4. For more detail, open `chrome://on-device-internals`. When the model is ready, the badge in the app says **On-device AI ready**.

## Testing instructions for judges

### The five-minute path: solve first, no camera needed

1. Open [alrato-e3564.web.app](https://alrato-e3564.web.app) in any modern browser. No account is needed. English is the default unless your browser is set to Spanish; you can switch under **Your AI › Language**.
2. On the home screen, under **Try an exercise**, click **Quadratic**. This creates a whiteboard image of −x² − 2x + 3 = 0 and sends it through the real pipeline; nothing is pre-filled.
3. The first time, a sheet explains the cloud route. Choose **I am 18+ and I agree** to continue, or **Keep everything on this device** to see the note wait instead.
4. Watch **Reading your photo…** and **Organizing your note…**. Each step leaves a receipt: **In the cloud**, the size sent, whether the photo was included, and the time. Click a receipt to see why that route was chosen and which model answered.
5. The exercise is solved straight away. While the thinking model works, a dark board fills with moving math characters and counts the seconds (the median in our evaluation was 8.3 s).
6. The solution plays as a video: each step is written glyph by glyph while the parabola is drawn, the answers x = −3 and x = 1 land on the graph as they are written, the final line is boxed, and a green stamp such as **Checked on this device, without AI: f(−3) = 0 · f(1) = 0** appears. Try pause, the scrubber, **Replay** and **Show all**.
7. Under the video: **How alRato solved it**, which lists each step and where it ran; the receipt; and **Measured by your browser: 1 request to the cloud model for this answer.** In DevTools › Network, filter by `generateContent` to compare. Below them comes the **Feedback** card: method, key idea and common mistake.
8. Click **Practice**, answer, click **See answer** and rate yourself. **I remembered** brings the question back in 3 days; **I needed help**, tomorrow.
9. Back on Home, try the other five: **Two curves**, **Integral**, **Derivative**, **Trigonometry** and **Square root**. Each one is chosen so the solver can ask for a picture (two curves meeting, an area, a tangent, the unit circle) and the device can check the answer. In **Square root**, a value the solution rejects as extraneous is left out of the check.
10. Open **Your AI**. **Your agent: each model on what it does best** shows which model does each job and where it runs, read from Remote Config. Under **When you photograph an exercise**, switch to **Hints first** and try one more exercise: it now climbs nudge, hint, first step and full solution.

To see a connection to an older note, start from an empty library (or **Your AI › Erase everything on this device**): click **Try it with sample notes**, then **Add the Bellman board**. When the model judges the older note helpful, **Connected to your note** links the exercise to *Weighted average*.

### See each route

| Route | How to trigger it | What you should see |
|---|---|---|
| **Cloud** | Any phone, or any browser without Gemini Nano | Receipts **In the cloud**, with the size sent; "Measured by your browser: 1 request to the cloud model for this answer"; DevTools › Network shows `generateContent` requests |
| **On-device** | Desktop Chrome with Gemini Nano (see above). **Your AI › Hints first**, then ask for a hint | Receipt **On this device · nothing sent** and "Measured by your browser: no request left this device for this answer." No `generateContent` request |
| **Private** | Turn on **Only on this device** before taking the photo, or before choosing one from the gallery | With Gemini Nano: **On this device**. Without it: the note waits with "Private note. It stays here until this device has a local AI model." In both cases, no `generateContent` request |
| **Offline, with Gemini Nano** | DevTools › Network › **Offline**, then ask for a hint | **On this device**. Open the receipt: "You are offline, so Gemini Nano handled it right here." In solve-first mode the full solution also runs on Gemini Nano, and the device still checks it |
| **Offline, no model** | Turn on airplane mode on a phone, or DevTools › **Offline**, and take a photo | "Saved. alRato will read it when you are back online." Reconnect and it finishes by itself |
| **Paid data, with Gemini Nano** | Throttle the network to **3G** in DevTools, then add a photo | Open the receipt: "You are on mobile data, so the photo was processed here to save it." |
| **Student preference** | **Your AI › Where should AI run?** › **Device first** or **Best quality** | The receipt reason changes to match |
| **The agent and the device check** | Any sample exercise | The stamp **Checked on this device, without AI**, and **How alRato solved it** with every step and where it ran |

If a note says today's AI allowance is used up, the free quota that every visitor shares, or this browser's daily cap, has run out; the note continues by itself the next day. If App Check cannot verify the browser (for example, when an extension blocks reCAPTCHA), the note says that cloud AI is paused in that browser.

The rules behind this table are unit-tested in [`tests/router.test.ts`](tests/router.test.ts). If you cannot get Gemini Nano on your machine, [`tests/engine.test.ts`](tests/engine.test.ts) exercises the on-device path through the real SDK against a stubbed Prompt API.

## Run the tests

```bash
npm test            # Vitest
npx tsc --noEmit    # type check
npm run test:e2e    # the production build in the installed Chrome, phone and desktop, English and Spanish
```

The unit tests run the browser build of the real Firebase AI Logic SDK with `fetch` and Chrome's `LanguageModel` stubbed, so no test calls a real service. They cover the routing policy, the privacy gate, the SDK behavior above, model backups, quotas and the escalation of a correction, the offline queue, retrieval, scheduling, output validation, the device check ([`tests/verifier.test.ts`](tests/verifier.test.ts), [`tests/verifier-answers.test.ts`](tests/verifier-answers.test.ts)), the formula parser, the solution video's timing and sync. The Firestore security-rule tests in [`tests/sync.rules.test.ts`](tests/sync.rules.test.ts) run only against the local emulator and are skipped otherwise. The command is at the top of that file.

The end-to-end script, [`scripts/e2e.mjs`](scripts/e2e.mjs), builds the app with obviously fake Firebase values, serves it with `vite preview` and drives Chrome over the DevTools protocol with real taps and clicks. The Firebase SDK, App Check, the service worker and IndexedDB all run for real. The network answers are canned on purpose: Chrome's DNS is switched off, the script answers the Gemini, App Check and Remote Config endpoints itself and counts every Gemini request, and a fake `window.LanguageModel` stands in for Gemini Nano in the on-device journeys. Its journeys cover solve first and its feedback, the full product on a first run, receipts, private notes, offline, races, failures, the camera and search, and a quality sweep. So it proves how the product behaves around the models, never how good a model's answers are; that is what [the evaluation](#measured-not-assumed) measures. Screenshots go to `.local/shots`. Set `CHROME_PATH` if Chrome is not in its default Windows location.

## Built during the contest

alRato was written from scratch during the contest period, starting from an empty folder. That includes the React app, the hybrid router and engine on Firebase AI Logic, the privacy gate, the offline queue, the solve-first flow and the hint ladder, the solution video and its animated pictures, the device check and the escalated correction, the feedback, teaches/needs retrieval, the learner model, spaced practice, the receipts and the browser-measured request count, the sample exercises, the solver evaluation, the English and Spanish interface, the Android app, the tests, the Firebase configuration and this documentation. The only pre-existing code is the third-party libraries listed below.

### Built with Claude Code

alRato is built with **[Claude Code](https://claude.com/claude-code)**, an AI coding assistant. It was used throughout the project, under the direction of the project's authors, to write and test the code, review it for bugs and draft this documentation.

## Third-party libraries

| Library | Version | License | Used for |
|---|---|---|---|
| [Firebase JS SDK](https://github.com/firebase/firebase-js-sdk) | 13.4.0 | Apache-2.0 | AI Logic, App Check, Remote Config, optional Auth and Firestore |
| [React](https://react.dev/) and React DOM | 19.3.1 | MIT | UI |
| [Dexie](https://dexie.org/) and dexie-react-hooks | 4.4.7, 4.4.0 | Apache-2.0 | IndexedDB storage |
| [KaTeX](https://katex.org/) | 0.19.1 | MIT | Math rendering, and the glyphs the solution video writes |
| [Fraunces](https://fontsource.org/fonts/fraunces), [Inter](https://fontsource.org/fonts/inter), [Caveat](https://fontsource.org/fonts/caveat) via Fontsource | 5.3.0 | OFL-1.1 | Typefaces |
| [Vite](https://vite.dev/) and @vitejs/plugin-react | 8.3.8, 6.3.0 | MIT | Build |
| [vite-plugin-pwa](https://github.com/vite-pwa/vite-plugin-pwa) with Workbox | 2.0.0, 7.4.1 | MIT | Service worker and offline shell |
| [TypeScript](https://www.typescriptlang.org/) | 7.0.2 | Apache-2.0 | Type checking |
| [Vitest](https://vitest.dev/), [jsdom](https://github.com/jsdom/jsdom) | 5.1.1, 29.1.1 | MIT | Tests |
| [fake-indexeddb](https://github.com/dumbmatter/fakeIndexedDB) | 6.2.8 | Apache-2.0 | Tests |
| [android-browser-helper](https://github.com/GoogleChrome/android-browser-helper), via [Bubblewrap](https://github.com/GoogleChromeLabs/bubblewrap) | 2.8.0 | Apache-2.0 | The Android app's launcher (Trusted Web Activity) |
| [WebLLM](https://github.com/mlc-ai/web-llm) | 0.2.89 | Apache-2.0 | Installed for a disabled experiment (a phone model on WebGPU). It is compiled out of the contest build and is not in the bundle |

Firebase, Gemini and Chrome are trademarks of Google LLC. alRato is an independent project and is not endorsed by Google.

## Known limitations

- **No learning evaluation yet.** The design follows published research, but alRato has not been tested with students, so we make no claim about learning gains, for **Solve it right away** or for **Hints first**.
- **The solver evaluation is small.** One run per model, on one day, on 51 exercises in Spanish from school and early university courses ([docs/EVALUATION.md](docs/EVALUATION.md)). Free-tier latency varies with load.
- **Not tested on a real phone yet**, neither the web app nor the Android app. The end-to-end tests run in desktop Chrome at phone and desktop sizes.
- **Gemini Nano is not available on the computer used for the demo video**, so every AI answer in the video comes from the cloud. The team's own computers and phones cannot run it. Gemini Nano ran for real once, on CPU only, in a free cloud virtual machine (4 cores, 16 GB RAM, Chrome 158 on Linux): the model took 152 seconds to download, and single runs took 4.3 s for a Spanish sentence, 3.2 s for JSON and 6.9 s for a short board image. On that run it filed the sample exercise as a formula in three of four tries, which is why organizing runs in the cloud when it is allowed. <!-- MEASURE: on-device latency on a machine that meets the requirements -->
- **No AI on the phone itself in this build.** Chrome for Android does not offer Gemini Nano to web pages, and the experimental phone model is compiled out, so on a phone every AI task needs the cloud and a private note waits.
- **The free cloud tier is shared.** Gemini's free tier counts requests per Google Cloud project, so every visitor of the hosted app shares it. On Nov 24, 2026, Google AI Studio showed 500 requests a day each for gemini-3.5-flash-lite and gemini-3.1-flash-lite; in the evaluation runs, the free quota of gemini-3.5-flash ran out after about 22 requests and that of gemini-4-hydrogen after about 12. When a model's daily quota is gone, a device stops asking that model until midnight Pacific time and moves to the next one, or answers on the device, or waits. A cap of 40 cloud calls per browser per day keeps one heavy user from using up the shared quota.
- **Only the solver is measured.** We have no accuracy figures for reading handwriting and math on either route, for organizing, or for how often teaches/needs extraction finds the right link. A connection appears only if the model names a matching prerequisite and agrees the note helps. <!-- MEASURE: transcription accuracy on real board photos, cloud vs Nano --> <!-- MEASURE: precision of "Connected to your note" on real notes -->
- **The device check is narrow on purpose.** It covers equations in *x*, systems of two functions, derivatives, integrals and calculations with no unknown, and stays quiet otherwise. It looks for real solutions between x = −12 and 12, and the missing-root rule stays quiet for periodic equations, restricted domains, word problems, notes with several equations, and equations taken from the solver's picture. A correction is requested at most once per solution.
- **The browser's count is a time window.** It counts the requests to the Firebase AI Logic model endpoint between the moment an answer was requested and the moment it arrived. When another AI task started in that window, such as a note being read in the background, the line is left out rather than guessed.
- **Privacy starts at capture.** Marking an existing note private cannot recall what was already sent, including a request already on its way. Its answer is discarded and nothing more is sent. Set the switch before you take the photo.
- **Cloud help can include related notes.** A solution or hint on a non-private note may send short snippets of up to three related non-private notes. The receipt reports the size.
- **Sync is simple on purpose.** It keeps the most recent version of a note (last writer wins), and a note that cannot fit in one Firestore document after compression stays on the device.
- **Receipts count payload, not traffic.** `bytesSent` counts the prompt, instructions and encoded image. It leaves out HTTP headers and the JSON envelope.
- **The daily cloud cap is a client-side guard.** It protects the free quota from accidents. It is not a security boundary, and a fallback after weak on-device output can exceed it. App Check and backend quotas do the real enforcement.
- **App Check replay protection is off.** The app does not request limited-use tokens yet.
- **Mobile-data detection is best effort.** It relies on the Network Information API, which not every browser exposes.
- **Practice is self-rated**, and the Leitner intervals are sensible starting values, not fitted to data.

## References

- Bastani, H., Bastani, O., Sungu, A., Ge, H., Kabakcı, Ö., & Mariman, R. (2025). Generative AI without guardrails can harm learning: Evidence from high school mathematics. *Proceedings of the National Academy of Sciences, 122*(26), e2422633122. https://doi.org/10.1073/pnas.2422633122
- Brod, G. (2021). Toward an understanding of when prior knowledge helps or hinders learning. *npj Science of Learning, 6*(1), 24. https://doi.org/10.1038/s41539-021-00103-w
- Cepeda, N. J., Pashler, H., Vul, E., Wixted, J. T., & Rohrer, D. (2006). Distributed practice in verbal recall tasks: A review and quantitative synthesis. *Psychological Bulletin, 132*(3), 354–380. https://doi.org/10.1037/0033-2909.132.3.354
- Ditta, A. S., Soares, J. S., & Storm, B. C. (2023). What happens to memory for lecture content when students take photos of the lecture slides? *Journal of Applied Research in Memory and Cognition, 12*(3), 421–430. https://doi.org/10.1037/mac0000069
- Dunlosky, J., Rawson, K. A., Marsh, E. J., Nathan, M. J., & Willingham, D. T. (2013). Improving students' learning with effective learning techniques: Promising directions from cognitive and educational psychology. *Psychological Science in the Public Interest, 14*(1), 4–58. https://doi.org/10.1177/1529100612453266
- Roediger, H. L., & Karpicke, J. D. (2006). Test-enhanced learning: Taking memory tests improves long-term retention. *Psychological Science, 17*(3), 249–255. https://doi.org/10.1111/j.1467-9280.2006.01693.x
- Simonsmeier, B. A., Flaig, M., Deiglmayr, A., Schalk, L., & Schneider, M. (2022). Domain-specific prior knowledge and learning: A meta-analysis. *Educational Psychologist, 57*(1), 31–54. https://doi.org/10.1080/00461520.2021.1939700
- Sweller, J., & Cooper, G. A. (1985). The use of worked examples as a substitute for problem solving in learning algebra. *Cognition and Instruction, 2*(1), 59–89. https://doi.org/10.1207/s1532690xci0201_3
- Trego, M. M., Soares, J. S., & Ditta, A. S. (2025). Snap & Write: Examining the effect of taking photos and notes on memory for lecture content. *Behavioral Sciences, 15*(5), 561. https://doi.org/10.3390/bs15050561
- VanLehn, K. (2006). The behavior of tutoring systems. *International Journal of Artificial Intelligence in Education, 16*(3), 227–265.
- Wong, S. S. H., & Lim, S. W. H. (2023). Take notes, not photos: Mind-wandering mediates the impact of note-taking strategies on video-recorded lecture learning performance. *Journal of Experimental Psychology: Applied, 29*(1), 124–135. https://doi.org/10.1037/xap0000375

## License

alRato is open source under the [Apache License 2.0](LICENSE).
