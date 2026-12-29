import { hasHand } from "@/lib/handWatch";
import { actingAs, getJson, request, RequestError } from "@/lib/request";
import { FRAME_SIZE, HAND_POINTS, POSE, POSE_POINTS } from "@/lib/tracking/features";

/** One clip saved on /record (GET /api/clips). The length is null when the file is damaged. */
export type Clip = { id: string; saved_at: string; frames: number | null; fps: number | null };
export type ClipPage = { clips: Clip[]; next: string | null };
/** One in which no hand was seen for over a quarter of the time: `hand` is the number of frames with one. */
export type UnseenClip = Clip & { frames: number; fps: number; hand: number };

const PAGE = 20;
/** The most the server gives at once. */
const MAX_PAGE = 100;

/** The user's clips of a sign, newest first, from `before` on; null when signed out. It asks for as many as are `shown` already. */
export function fetchClips(user: number, label: string, { before, shown = 0 }: { before?: string; shown?: number } = {}): Promise<ClipPage | null> {
  const limit = Math.min(Math.max(PAGE, shown), MAX_PAGE);
  const query = new URLSearchParams({ label, limit: String(limit), ...(before && { before }) });
  return getJson<ClipPage>(`/api/clips?${query}`, { headers: actingAs(user) });
}

/** Those among the user's clips of a sign, of every page of the list, newest first; null when signed out. */
export function fetchUnseen(user: number, label: string): Promise<UnseenClip[] | null> {
  return getJson<UnseenClip[]>(`/api/clips/unseen?${new URLSearchParams({ label })}`, { headers: actingAs(user) });
}

/** A clip frame by frame; null when signed out. */
export async function clipFrames(user: number, label: string, id: string): Promise<Float32Array[] | null> {
  const answer = await request(`/api/clips/${label}/${id}`, { headers: actingAs(user) });
  if (answer.status === 401) return null;
  if (answer.status === 404) throw new RequestError("This clip has been deleted.", 404);
  if (answer.status === 422) throw new RequestError("This clip is damaged and cannot be shown.", 422);
  if (!answer.ok) throw new RequestError("The clip could not be loaded.", answer.status);
  return splitFrames(answer.bytes());
}

export function splitFrames(bytes: ArrayBuffer): Float32Array[] {
  const size = FRAME_SIZE * 4;
  return Array.from({ length: Math.floor(bytes.byteLength / size) }, (_, i) => new Float32Array(bytes, i * size, FRAME_SIZE));
}

/** The points of a hand or the body that begin at `start` in a frame, or null when it was not seen. */
export function pointsOf(frame: Float32Array, start: number) {
  const count = start === POSE ? POSE_POINTS : HAND_POINTS;
  const values = frame.subarray(start, start + count * 3);
  if (values.every((v) => v === 0)) return null;
  return Array.from({ length: count }, (_, i) => ({
    x: values[i * 3],
    y: values[i * 3 + 1],
    z: values[i * 3 + 2],
    visibility: 1,
  }));
}

/** What the frames prove, and no more. */
export const handText = (frames: Float32Array[]) =>
  `A hand was seen in ${frames.filter(hasHand).length} of ${frames.length} frames.`;

export const lengthText = ({ frames, fps }: Clip) =>
  frames && fps ? `${(frames / fps).toFixed(1)} seconds` : "Damaged: length unknown";

export const unseenText = ({ frames, fps, hand }: UnseenClip) => `no hand seen for ${((frames - hand) / fps).toFixed(1)} of them`;
