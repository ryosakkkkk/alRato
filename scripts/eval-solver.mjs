#!/usr/bin/env node
/**
 * Evaluates the real solver: every exercise in tests/eval/exercises.json is solved by the live
 * cloud model through Firebase AI Logic (rung 4, the full solution), checked by the device, and
 * graded against its known answer.
 *
 *   npm run dev -- --port 5174          # the development server, with the App Check debug token
 *   node scripts/eval-solver.mjs [--only=A1,D3] [--pause=1500]
 *
 * It drives #/dev/eval (a development-only page) in a headless Chrome with a throwaway profile
 * under .local, and writes the results to .local/eval/. Each exercise costs one or two real model
 * calls, so it counts against the project's Gemini quota.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PROFILE = join(ROOT, '.local', `eval-profile-${process.argv.find((a) => a.startsWith('--tag='))?.split('=')[1] ?? 'run'}`);
const OUT = join(ROOT, '.local', 'eval');
const URL = process.env.EVAL_URL ?? 'http://localhost:5174/#/dev/eval';
const argv = process.argv.slice(2);
const option = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const only = option('only')?.split(',');
const pause = Number(option('pause') ?? 1500);
// --models=gemini-3.5-flash measures one solver chain; --thinking=medium another thinking level; --tag names the run.
const overrides = {
  ...(option('models') ? { model_reasoning: option('models') } : {}),
  ...(option('thinking') ? { solution_thinking: option('thinking') } : {}),
};
const tag = option('tag') ?? 'run';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const all = JSON.parse(readFileSync(join(ROOT, 'tests', 'eval', 'exercises.json'), 'utf8'));
const list = only ? all.filter((e) => only.includes(e.id)) : all;
if (list.length === 0) throw new Error('no exercises selected');

mkdirSync(OUT, { recursive: true });
rmSync(PROFILE, { recursive: true, force: true });
const child = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], {
  stdio: 'ignore',
});

let wsUrl;
for (let i = 0; i < 300 && !wsUrl; i += 1) {
  await sleep(100);
  const file = join(PROFILE, 'DevToolsActivePort');
  if (!existsSync(file)) continue;
  try {
    const [port, path] = readFileSync(file, 'utf8').trim().split('\n');
    if (port && path) wsUrl = `ws://127.0.0.1:${port}${path}`;
  } catch {
    // Chrome is still writing the file.
  }
}
if (!wsUrl) throw new Error('Chrome did not start');

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let nextId = 0;
const pending = new Map();
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
const send = (method, params = {}, sessionId) =>
  new Promise((ok, fail) => {
    const id = ++nextId;
    pending.set(id, (msg) => (msg.error ? fail(new Error(`${method}: ${msg.error.message}`)) : ok(msg.result)));
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
const page = (method, params) => send(method, params, sessionId);
const evaluate = async (expression) => (await page('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
await page('Page.enable');
await page('Runtime.enable');
await page('Page.addScriptToEvaluateOnNewDocument', { source: "try { sessionStorage.setItem('alrato.intro', '1'); } catch (e) {}" });
await page('Page.navigate', { url: URL });

let loaded = false;
for (let i = 0; i < 120 && !loaded; i += 1) {
  await sleep(500);
  loaded = await evaluate('typeof window.__evalRun === "function"');
}
if (!loaded) {
  await send('Browser.close').catch(() => {});
  throw new Error(`the eval page did not load at ${URL} (does the app build?)`);
}

// --probe=gemini-3.8-flash:high,gemini-3.5-flash-lite:medium times one raw solver call per model and level.
const probes = option('probe')?.split(',');
if (probes) {
  const prompt =
    'Write the full worked solution of this exercise as JSON (body: numbered steps, one per line, math in $...$, the last line states the answer). Exercise: ' +
    (list[0]?.statement ?? 'Resuelve $x^2 - 5x + 6 = 0$');
  for (const spec of probes) {
    const [model, thinking = 'default'] = spec.split(':');
    const r = await evaluate(`window.__probe(${JSON.stringify(model)}, ${JSON.stringify(thinking)}, ${JSON.stringify(prompt)})`);
    console.log(`${model} ${thinking}: ${r.ok ? 'ok' : 'FAILED'} ${r.ms} ms finish=${r.finishReason} thoughts=${r.thoughtsTokens} out=${r.outputTokens} chars=${r.chars} ${r.error ?? ''}`);
  }
  await send('Browser.close').catch(() => {});
  process.exit(0);
}
console.log(`Running ${list.length} exercises against ${URL} ${JSON.stringify(overrides)} ...`);
await evaluate(`window.__evalRun(${JSON.stringify(list)}, ${pause}, ${JSON.stringify(overrides)}).then((r) => { window.__evalDone = r; }); true`);

let last = -1;
let lastChange = Date.now();
for (;;) {
  await sleep(4000);
  const progress = await evaluate('window.__evalProgress ? { done: window.__evalProgress.done, total: window.__evalProgress.total, last: window.__evalProgress.results.at(-1) } : null');
  // One exercise may take a few minutes with its correction; ten minutes of silence means the page is stuck.
  if (Date.now() - lastChange > 600_000) throw new Error(`no progress for 10 minutes (${last} done)`);
  if (progress && progress.done !== last) {
    lastChange = Date.now();
    last = progress.done;
    const r = progress.last;
    if (r) console.log(`  ${progress.done}/${progress.total} ${r.id} ${r.correct === true ? 'OK ' : r.correct === false ? 'BAD' : '-- '} check=${r.check}${r.repaired ? ' repaired' : ''} ${r.error ?? r.reason} [${r.models.join(' > ')}] ${r.ms} ms`);
  }
  if (await evaluate('Array.isArray(window.__evalDone)')) break;
}
const results = await evaluate('window.__evalDone');
await send('Browser.close').catch(() => {});
ws.close();
await sleep(500);
if (child.exitCode === null) child.kill();

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = join(OUT, `results-${tag}-${stamp}.json`);
writeFileSync(file, JSON.stringify(results, null, 2));

const graded = results.filter((r) => r.correct !== null);
const right = graded.filter((r) => r.correct).length;
const byCategory = {};
for (const r of results) {
  const c = (byCategory[r.category] ??= { total: 0, right: 0, wrong: 0, ungraded: 0 });
  c.total += 1;
  if (r.correct === true) c.right += 1;
  else if (r.correct === false) c.wrong += 1;
  else c.ungraded += 1;
}
const checked = results.filter((r) => r.check.endsWith(':verified')).length;
const caught = results.filter((r) => r.check.endsWith(':mismatch')).length;
const falseVerified = results.filter((r) => r.check.endsWith(':verified') && r.correct === false).map((r) => r.id);
console.log(`\nCorrect: ${right}/${graded.length} graded (${results.length} run, ${results.filter((r) => r.error).length} errors)`);
console.log(`Device check: ${checked} verified, ${caught} still flagged, ${results.filter((r) => r.repaired).length} repaired`);
if (falseVerified.length) console.log(`WARNING verified but wrong: ${falseVerified.join(', ')}`);
console.table(byCategory);
const times = results.filter((r) => !r.error).map((r) => r.ms).sort((a, b) => a - b);
const pct = (p) => (times.length ? Math.round(times[Math.min(times.length - 1, Math.floor(p * times.length))] / 100) / 10 : 0);
console.log(`Time per exercise: p50 ${pct(0.5)} s, p90 ${pct(0.9)} s, max ${pct(1)} s`);
const answeredBy = {};
for (const r of results) for (const m of r.models) answeredBy[m] = (answeredBy[m] ?? 0) + 1;
console.log(`Answered by: ${JSON.stringify(answeredBy)}`);
console.log(`Results: ${file}`);
