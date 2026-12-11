const WH = "what|why|how|which|who|whom|whose|where|when|whether";
const AUX = "does|do|did|is|are|was|were|can|could|should|would|will|has|have|had";
const SUBJECT = "it|he|she|they|you|we|the|this|that|these|those|its|their|his|her|our";

const PREP = "in|on|at|for|from|with|through|by|to|of|under|after|before|during|via";

/** "…, and why does…" / "… and what…" / "…, and through which…": a second question hung on the first. */
const JOINED_WH = new RegExp(`\\band\\s+(?:${WH})\\b|,\\s*and\\s+(?:${PREP})\\s+(?:${WH})\\b`, "i");
/** "…, and did it ship?": a yes/no question after a comma. */
const JOINED_AUX = new RegExp(`[,;]\\s*and\\s+(?:${AUX})\\s+(?:${SUBJECT})\\b`, "i");

/**
 * A question must ask one thing. Two-part questions can't be marked fairly (half right is
 * neither kept nor faded) and let a blind guesser score on the easy half. Returns why a
 * question is rejected, or null if it's a single question.
 */
export function questionShape(question: string): string | null {
  const q = question.trim();
  if ((q.match(/\?/g) ?? []).length > 1) return "asks more than one question";
  if (JOINED_WH.test(q) || JOINED_AUX.test(q) || /;\s*and\s+/i.test(q)) return "joins two questions with \"and\"";
  return null;
}
