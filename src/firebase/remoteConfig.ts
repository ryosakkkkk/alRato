import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';
import { firebaseApp, isFirebaseConfigured } from './app';

/**
 * Values we can change from the Firebase console without shipping a new build:
 * swap a model that gets deprecated, or tune the router during judging.
 * Model settings are comma-separated: the first is preferred, the rest are backups.
 */
export const RC_DEFAULTS = {
  model_vision: 'gemini-3.5-flash-lite,gemini-3.5-flash,gemini-4-hydrogen',
  model_text: 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.5-flash',
  /**
   * The solver, chosen by measurement (scripts/eval-solver.mjs, 51 verified exercises): with high
   * thinking, gemini-3.5-flash-lite was right on every exercise it could be graded on, in about 7 s,
   * and its free quota is large. The stronger models are kept for the correction below.
   */
  model_reasoning: 'gemini-3.5-flash-lite,gemini-3.5-flash,gemini-3.1-flash-lite',
  /** The correction, after the device proved an answer wrong: the strongest models first. */
  model_repair: 'gemini-3.5-flash,gemini-4-hydrogen,gemini-3.5-flash-lite',
  long_input_chars: 3500,
  daily_cloud_cap: 40,
  /** The solver thinks: it gets more time and tokens than a hint, and a thinking level. */
  solution_timeout_ms: 40_000,
  solution_max_tokens: 12_288,
  solution_thinking: 'high',
  /** Solve an exercise as soon as it is read: the solution first, the feedback after. */
  auto_solve: true,
};

export type RemoteValues = typeof RC_DEFAULTS;

let values: RemoteValues = { ...RC_DEFAULTS };
/** Settings fixed for this page by an evaluation run; they win over anything fetched later. */
let overrides: Partial<RemoteValues> = {};

export const remote = (): RemoteValues => values;

/** Development and evaluation only: try other settings (for example another solver model) without the console. */
export function setRemoteOverrides(partial: Partial<RemoteValues>): void {
  overrides = { ...overrides, ...partial };
  values = { ...values, ...overrides };
}

export async function loadRemoteConfig(): Promise<void> {
  if (!isFirebaseConfigured || !navigator.onLine) return;
  try {
    const rc = getRemoteConfig(firebaseApp);
    rc.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 60_000 : 3_600_000;
    rc.settings.fetchTimeoutMillis = 6_000;
    rc.defaultConfig = { ...RC_DEFAULTS };
    await fetchAndActivate(rc);
    values = {
      model_vision: getValue(rc, 'model_vision').asString() || RC_DEFAULTS.model_vision,
      model_text: getValue(rc, 'model_text').asString() || RC_DEFAULTS.model_text,
      model_reasoning: getValue(rc, 'model_reasoning').asString() || RC_DEFAULTS.model_reasoning,
      model_repair: getValue(rc, 'model_repair').asString() || RC_DEFAULTS.model_repair,
      long_input_chars: getValue(rc, 'long_input_chars').asNumber() || RC_DEFAULTS.long_input_chars,
      daily_cloud_cap: getValue(rc, 'daily_cloud_cap').asNumber() || RC_DEFAULTS.daily_cloud_cap,
      // Below the device deadline (180 s), so a slow cloud answer is never mistaken for a device failure.
      solution_timeout_ms: Math.min(170_000, getValue(rc, 'solution_timeout_ms').asNumber() || RC_DEFAULTS.solution_timeout_ms),
      solution_max_tokens: getValue(rc, 'solution_max_tokens').asNumber() || RC_DEFAULTS.solution_max_tokens,
      solution_thinking: getValue(rc, 'solution_thinking').asString() || RC_DEFAULTS.solution_thinking,
      auto_solve: getValue(rc, 'auto_solve').getSource() === 'static' ? RC_DEFAULTS.auto_solve : getValue(rc, 'auto_solve').asBoolean(),
      ...overrides,
    };
  } catch {
    // Remote Config is an optimization. Safe defaults keep the app working.
  }
}
