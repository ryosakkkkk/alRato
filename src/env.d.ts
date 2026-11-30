/**
 * Build-time switch for the experimental phone model (WebLLM on WebGPU). It is off in every normal
 * build: the hackathon rules ask that all of the app's AI inference goes through Firebase AI Logic,
 * so the contest build runs Gemini Nano (on the device) and Gemini (in the cloud) only. Turn it on
 * with VITE_LOCAL_MODEL=on to try the phone model after the contest.
 */
declare const __LOCAL_MODEL__: boolean;
