"use client";

import { useLoad } from "@/hooks/useLoad";
import { getJson, type Progress } from "@/lib/api";
import { comeBack } from "@/lib/review";

/** When to come back, asked for at the end of a session, which has changed it. Nothing if that cannot be had. */
export function ComeBack() {
  const { state } = useLoad(() => getJson<Progress>("/api/progress"), { fresh: () => true });
  const text = state.status === "ready" && state.data && comeBack(state.data);
  return text ? <p className="text-center text-sm text-muted">{text}</p> : null;
}
