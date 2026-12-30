export { getJson } from "@/lib/request";

export type Me = { id: number; email: string; name: string; avatar_url: string | null };
/** What there is of the signed-in user (GET /api/me/stored). */
export type Stored = {
  id: number;
  email: string;
  name: string;
  attempts: number;
  /** Signs with progress. */
  progress: number;
  translations: number;
  clips: number;
};
export type LessonSummary = {
  slug: string;
  title: string;
  summary: string;
  sign_count: number;
  /** How many of them the sign model can score; null when it cannot be known. */
  can_score_count: number | null;
};
export type Sign = {
  id: number;
  gloss: string;
  description: string | null;
  demo_path: string | null;
  sign_bank_url: string | null;
  /** False when the sign model has not learnt this sign; null when there is no model to ask. */
  can_score: boolean | null;
};
export type Lesson = { slug: string; title: string; summary: string; signs: Sign[] };
export type SignProgress = {
  sign_id: number;
  gloss: string;
  category: string;
  mastery: number;
  streak: number;
  next_review_at: string | null;
  /** As in Sign. */
  can_score: boolean | null;
  /** Never of a sign that the model has not learnt. */
  due: boolean;
};
export type Translation = {
  id: number;
  /** The signs the model read. */
  glosses: string[];
  /** What aSigner wrote for them: the signs themselves, or a sentence the language model put around them. */
  sentence: string;
  /** What the user says was meant instead. Older servers do not send it. */
  corrected?: string | null;
  created_at: string;
};
export type Progress = {
  /** Whose it is. Older servers do not say. */
  user_id?: number;
  max_mastery: number;
  signs: SignProgress[];
};

/**
 * WebSockets connect straight to the API server (Next rewrites only proxy HTTP).
 * The session cookie still applies because cookies are not scoped by port;
 * in production put both behind one reverse proxy and set this to its wss:// URL.
 */
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000";

/** What the server says about the sign model (server/app/services/model_info.py). */
export type ModelInfo = {
  known: boolean;
  /** True when the model was trained or tested on too little to trust its marks. */
  limited: boolean;
  clips?: number | null;
  signers?: number | null;
  top1?: number | null;
  test_clips?: number | null;
  untested_signs?: number | null;
  /** Training clips converted from footage outside the app's own recorder. */
  outside_clips?: number | null;
  /** The public dataset the model was pretrained on, if any. */
  pretrained?: string | null;
  trained_at?: string | null;
  /** Every sign the model can output; the counts are null for models trained before they were recorded. */
  signs?: SignStat[];
};

/** One sign the model was trained on (server/app/services/model_info.py). */
export type SignStat = {
  label: string;
  /** Training clips of this sign. */
  clips: number | null;
  /** Held-out clips of this sign the accuracy was measured on. */
  test_clips: number | null;
  /** Share of those held-out clips read as this sign; null when it had none. */
  top1: number | null;
};
