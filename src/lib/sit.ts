import { api, sittingPaper } from "../api.ts";
import { navigate } from "../router.ts";

/** Starts a sitting and opens it, at a given question when the visitor picked one. */
export async function startSitting(paperId: string, name = "", start?: string) {
  const { sittingId, paper } = await api.sit(paperId, name.trim());
  sittingPaper.remember(sittingId, paper.id);
  navigate(`/s/${sittingId}${start ? `?q=${encodeURIComponent(start)}` : ""}`);
}
