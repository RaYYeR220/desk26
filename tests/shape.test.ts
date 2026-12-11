import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { questionShape } from "../server/shape.ts";

// Every question the real writer drafted on our first test papers.
const real: string[] = JSON.parse(readFileSync(new URL("./fixtures/real-drafts.json", import.meta.url), "utf8"));

describe("questionShape", () => {
  it("rejects exactly the two-part questions among the real drafts", () => {
    const rejected = real.map((q, i) => (questionShape(q) ? i : -1)).filter((i) => i >= 0);
    expect(rejected).toEqual([0, 1, 4, 6, 7, 36]);
  });

  it.each([
    "What changed, and how long did it take?",
    "Which tool did they pick and why did it win?",
    "Did the migration work? Why or why not?",
    "Which database did the team choose, and did it ship on time?",
    "What does the author call it; and where does the name come from?",
    "What does the new experience let you do, and through which tools?",
    "What did the team cut, and by how much?",
  ])("rejects %s", (q) => expect(questionShape(q)).not.toBeNull());

  it.each([
    "What were the hit rates before and after the change?",
    "Why did reads and writes diverge in the author's benchmark?",
    "How does the author compare Postgres and SQLite for small apps?",
    "What did the team do with the 1,400 keys and the origin bandwidth?",
    "According to the piece, what does the founder's boast imply about source code, which the author calls absurd?",
    "Why does the author say the web is now open to millions, maybe billions, of new users?",
    "What did the author find when she sat down and wrote the first version?",
    "What did the team learn from customers and from which support channel did most tickets arrive?",
  ])("accepts %s", (q) => expect(questionShape(q)).toBeNull());

  it("explains why it rejected", () => {
    expect(questionShape("What is it? Why?")).toMatch(/more than one question/);
    expect(questionShape("What is it, and why does it matter?")).toMatch(/two questions/);
  });
});

describe("reading a rewrite", () => {
  it("takes the question and answer from labelled lines, with or without markdown", async () => {
    const { parseRewrite } = await import("../server/board.ts");
    expect(parseRewrite("Q: How many servers run on it?\nA: More than 10,000", "k")).toEqual({ question: "How many servers run on it?", answerKey: "More than 10,000" });
    expect(parseRewrite("**Q:** How many servers run on it?\n**A:** More than 10,000", "k")).toEqual({ question: "How many servers run on it?", answerKey: "More than 10,000" });
    expect(parseRewrite("Question: Why was it rewritten?\nAnswer: Bugs", "k").question).toBe("Why was it rewritten?");
  });

  it("falls back to the first line that asks something, and never throws", async () => {
    const { parseRewrite } = await import("../server/board.ts");
    expect(parseRewrite("Here it is:\nWhy does the agent lack production access?", "the key")).toEqual({ question: "Why does the agent lack production access?", answerKey: "the key" });
    expect(parseRewrite("Sorry, I can't.", "k").question).toBe("");
  });
});
