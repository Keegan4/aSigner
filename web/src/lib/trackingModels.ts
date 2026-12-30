/**
 * Where the hand tracker's models are: on our own server, compressed, where `npm install` could fetch them
 * (scripts/mediapipe.mjs; next.config.ts looks when the app is built), and else at Google.
 */
export const OWN_MODELS = process.env.NEXT_PUBLIC_OWN_MODELS === "1";
export const MODELS = OWN_MODELS ? "/mediapipe/models" : "https://storage.googleapis.com/mediapipe-models";
