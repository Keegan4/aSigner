import { beforeEach, expect, it, vi } from "vitest";

import { loadTrackers } from "./landmarkers";

const make = vi.hoisted(() => ({ hands: vi.fn(), pose: vi.fn(), face: vi.fn() }));

vi.mock("@mediapipe/tasks-vision", () => ({
  FilesetResolver: { forVisionTasks: async () => ({}) },
  HandLandmarker: { createFromOptions: make.hands },
  PoseLandmarker: { createFromOptions: make.pose },
  FaceLandmarker: { createFromOptions: make.face },
}));

const model = () => ({ close: vi.fn() });

beforeEach(() => vi.resetAllMocks());

it("closes the models that loaded when another did not, and one that is still on its way once it is there", async () => {
  const [hands, face] = [model(), model()];
  let arrive: (loaded: typeof face) => void = () => {};
  make.hands.mockResolvedValue(hands);
  make.pose.mockRejectedValue(new Error("Failed to fetch"));
  make.face.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
  await expect(loadTrackers()).rejects.toThrow("Failed to fetch"); // without waiting for the last one
  await vi.waitFor(() => expect(hands.close).toHaveBeenCalledOnce());
  expect(face.close).not.toHaveBeenCalled();
  arrive(face);
  await vi.waitFor(() => expect(face.close).toHaveBeenCalledOnce());
});

it("leaves them open when all have loaded", async () => {
  const all = [model(), model(), model()];
  [make.hands, make.pose, make.face].forEach((fn, i) => fn.mockResolvedValue(all[i]));
  await loadTrackers();
  for (const { close } of all) expect(close).not.toHaveBeenCalled();
});
