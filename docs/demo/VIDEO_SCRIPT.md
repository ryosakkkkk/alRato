# alRato demo video: script and shot list

**Length: 2:18** (the contest limit is 3:00). Published at https://www.youtube.com/watch?v=MtTRmXEQql8. The video has **English captions burned in** and an **English voice-over** by a Gemini text-to-speech voice (`gemini-2.5-flash-preview-tts`, voice Sulafat, requested through Firebase AI Logic). During the solution the voice reads each step as it is written. A drawn intro replaces the first title card, a showcase of four harder exercises follows the sample exercises, and an end card shows the app at phone size on two drawn phones: the launch screen and a solved exercise in the light theme, and the home screen in the dark theme. It follows the solve-first storyline: photograph an exercise, watch it solved, drawn and checked, then the feedback, the proof, practice and privacy.

It is recorded by the team's recorder script in mode `v3` (`.local/video/record.mjs`, kept outside the repository), which drives the real app and draws the captions on top, and assembled by its `build.mjs`, which also writes the matching `.srt` file. [`subtitles-en.srt`](subtitles-en.srt) in this folder belongs to the previous video: replace it with the new build's `.srt`, and upload it to YouTube as a caption track only if the video has no burned-in captions, never both.

## Recording notes

- Start it with `.\run.ps1 v3`. The launcher sets `CONSENT=click`, so the recorder accepts the consent sheet itself in its own browser profile.
- The recorder waits for the camera shutter (`.cam .shutter:not(:disabled)`), and caption 3 says that the browser's test camera shows a prepared page.
- Caption 9 describes the feedback for this exercise; a fresh profile has no history yet, so the video does not claim personalization.

When a caption changes in the recorder, change it in [Captions](#captions) too.

## The first 30 seconds

The rules ask the video to say, in its first 30 seconds, who the app is for, the problem, and how it uses Firebase AI Logic. Two title cards do that before the app appears, and by 0:30 the camera has opened, the photo is taken and the cloud consent has been shown.

| ≈ Time | On screen | What it answers |
|---|---|---|
| 0:00 | Card: **alRato** · For students who photograph the board in class, then get lost in the steps at home. | Who it is for, and the problem |
| 0:05 | Card: **Snap it. It is solved, drawn and checked.** · Firebase AI Logic routes every task: Gemini in the cloud reads and reasons; this device checks the answer with arithmetic, draws it and keeps the student’s history. | How the work is split through Firebase AI Logic |
| 0:16 | The camera opens and takes the photo | What the student does |
| 0:21 | The consent sheet before the first cloud call | That nothing goes to the cloud without the student's OK |

## How it is made

- **Desktop, the real app, real models.** Recorded at 1280 × 720 on a Windows computer, in Microsoft Edge started by the recorder's launcher, against the hosted app at `alrato-e3564.web.app`, in a fresh browser profile. Every receipt, solution, check, feedback card and request count on screen is what the app produced during that run. Apart from the two generated images, the title cards and captions drawn over the page, and the cut waits, all described below, nothing is staged, edited or mocked.
- **The camera image is generated.** The browser's test camera (`--use-file-for-fake-video-capture`) plays a prepared image of a handwritten notebook page that reads "Exercise 3 · Solve for x", "x² − 2x − 3 = 0" and "(then sketch the parabola)". The app treats it as a live camera and crops the shot to its frame, as it would a real photo. The YouTube description says so.
- **The private board is a generated image too**, and its caption says so.
- **Consent.** The consent sheet appears before the first cloud call, and the recorder accepts it on screen, on the team's own fresh profile.
- **Cuts remove waiting, never results.** Two waits on a real model are cut: reading and organizing the photo, and the rest of the solve after about five seconds of the moving-characters board. The receipts, times and text that appear are untouched.
- **Normal speed.** The plan fits in about two minutes at 1×, so the build needs no speed-up (leave `SPEED` unset). Where a caption would be on screen too briefly to read (the build allows about 3.3 words a second, and never less than 2.8 s), the build holds the frame under it a little longer.
- **No Gemini Nano on that computer.** Every AI answer in the video comes from the cloud, and the private-note scene says so. The on-device route is covered by the automated tests and by the virtual-machine run described in the README. The video shows no on-device receipt, because none was produced.

## Shot list and timing

The times are estimates from the recorder's waits, for a solution video of about 16 seconds played at 1×. The real times come from the `.srt` that the build writes; check the length the build prints before uploading.

| ≈ Start | Scene | On screen | Caption |
|---|---|---|---|
| 0:00 | Title card 1 | Dark card | 1 |
| 0:05 | Title card 2 | Dark card | 2 |
| 0:16 | Camera | The home screen for a moment, then the camera full screen with its frame over the notebook page; the shutter | 3 |
| 0:21 | Consent | The consent sheet, then **I am 18+ and I agree** | 4 |
| 0:27 | Reading in the cloud | The note opens with the photo and **Reading your photo…** over a scanning frame; the wait is cut | 5 |
| 0:31 | Solving | The dark board of moving math characters with "Solving… N s"; the rest of the wait is cut | 6 |
| 0:37 | The solution video | Each step written glyph by glyph on the left while the parabola is drawn on the right, the answers landing on the graph as they are written | 7 |
| 0:46 | The device check | The final answer boxed, then the green stamp "Checked on this device, without AI: …" with the values the device computed | 8 |
| 0:56 | Feedback | The **Feedback** card: Method, Key idea, Common mistake | 9 |
| 1:03 | Proof | **How alRato solved it**, with each step and where it ran, the receipt, and "Measured by your browser: 1 request to the cloud model for this answer." (more when a backup model or the correction was needed) | 10 |
| 1:10 | Practice | **Practice**, **See answer**, **I remembered**, and the next review scheduled | 11 |
| 1:18 | Try an exercise | Home, with the six one-tap sample exercises | 12 |
| 1:24 | Your AI | **Your agent: each model on what it does best**: which model does each job, and where | 13 |
| 1:31 | Private capture | The camera again, **Only on this device** switched on, a board image chosen from the gallery input | 14 |
| 1:36 | The private note waits | "Private note. It stays here until this device has a local AI model." | 15 |
| 1:44 | Closing card | The project line | 16 |
| ≈1:50 | End | | |

The recorder reads the solution video's length from its clock, counting it as at least 8 and at most 24 seconds, and keeps 0.6 of that under caption 7 and the rest plus 3 seconds under caption 8. A longer solution moves every later scene by up to about 8 seconds; the total stays near 2:00, well under 2:55.

## Captions

The exact text, in order, as the recorder writes it. A title card shows a title and a line under it, separated here by "·".

1. **alRato** · For students who photograph the board in class, then get lost in the steps at home.
2. **Snap it. It is solved, drawn and checked.** · Firebase AI Logic routes every task: Gemini in the cloud reads and reasons; this device checks the answer with arithmetic, draws it and keeps the student’s history.
3. The camera opens like a math scanner. Here the browser's test camera shows a prepared notebook page.
4. The app asks before any cloud model is used. Only the student can agree to it.
5. Cloud: Gemini reads the handwriting through Firebase AI Logic, protected by App Check.
6. Cloud: a thinking Gemini model solves it. While it reasons, the board fills with moving math.
7. The solution plays like a math video: each line is written letter by letter while the graph moves with it.
8. This device: it puts the answers back into the equation. Plain arithmetic, no AI.
9. Only then the feedback: the method, the key idea and the usual mistake for this exercise.
10. Each step says where it ran. And the browser itself counts the requests that reached the cloud.
11. Practice brings the idea back over the next days, so it sticks.
12. No camera? Six exercises run the same real pipeline in one tap.
13. Your AI shows which model does each job, and where. Remote Config swaps models without a new build.
14. A handwritten board stands in for a real photo. This one is marked private before it is saved.
15. Mark a note private and it never leaves this device. This computer has no local model, so the note waits instead of going to the cloud.
16. **Snap it now. Understand it al rato.** · Open source (Apache-2.0) · Built with Firebase AI Logic · alrato-e3564.web.app

Three captions depend on the run: 4 needs the consent sheet, which a fresh profile always shows; 6 needs the moving-characters board, which is on screen while the solve is still running; 11 needs the **Practice** button, which appears when the solution proposes a question.

## What the video does not show

- An on-device receipt ("On this device · nothing sent"). That needs a computer with Gemini Nano.
- A phone, a real camera or a real photograph.
- **Hints first** and its ladder of nudge, hint, first step and full solution.
- The escalated correction. It happens only when the device proves a first answer wrong, and a recording cannot force that.
- Feedback shaped by the student's history. The recording profile is new and has no history yet, so the history line under the feedback does not appear.
- A connection to an older note, and sync between devices.

## YouTube

Title:

```text
alRato: snap a math exercise, solved, drawn and checked (Firebase AI Logic, #BuildHybridAI)
```

Description:

```text
alRato is for students who photograph exercises in class, then get lost in the steps at home. Gemini in the cloud reads and solves the exercise through Firebase AI Logic. The device checks the answer with plain arithmetic and no AI, plays the solution like an animated math video, and brings the idea back as spaced practice. On a computer with Gemini Nano, hints and private notes run on the device through the same SDK.

How this video was made: recorded at 1280 × 720 in a desktop browser against the hosted app, in a fresh profile. The camera image is a generated notebook page fed to the browser's test camera, and the private board is a generated image. The four harder exercises are typeset images imported like photos and solved by a development build of the same code; the phone pictures at the end are that build at phone size, in the light and the dark theme. Waits on model calls are cut; nothing else is edited. The narration is an AI voice (Gemini text-to-speech through Firebase AI Logic) added after recording. The recording computer has no Gemini Nano, so every AI answer here came from the cloud.

Try it: https://alrato-e3564.web.app
Code (Apache-2.0): https://github.com/ryosakkkkk/alRato
Built with Claude Code, an AI coding assistant.
```

Set the video to **Public**, then paste its link into the Devpost video field and into the README.

## Rules we kept

1. Every receipt, solution, check and count on screen comes from the run.
2. No on-device receipt appears unless Gemini Nano produced it. None does here.
3. Generated images are disclosed: the private board in its caption, the camera page in the description.
4. No third-party logos. Firebase and Gemini appear as text only.
5. No personal data: a fresh browser profile, no account, no name or email on screen.
