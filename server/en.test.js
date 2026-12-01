// Английский профиль: npm test запускает этот файл с COPILOT_PROFILE=profile.example.en.
import test from "node:test";
import assert from "node:assert/strict";
import { buildJevRequest, participants } from "./router.js";
import { replayLines } from "./replay.js";
import { profile } from "./profile.js";

test("en: судья спрашивает по-английски, имя без падежей, she/her", () => {
  assert.equal(profile.lang, "en");
  const body = buildJevRequest({ context: [], last: "Speaker 1: When is the release?", cards: { A1: { judge: "release", full: "…" } } });
  assert.equal(body.questions.to_me.instructions, "The last line is a question or request to Anna that she must answer now");
  assert.match(body.questions.to_me.criteria.true, /^Someone asks Anna about her plan/);
  assert.deepEqual(Object.keys(body.state), ["participants", "conversation", "last line", "cards"]);
  assert.match(participants(), /^Anna is CTO at Acme/);
});

test("en: подписи говорящих и карточки встречи — по-английски", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge: async () => ({ route: "none", judge: "stub", ms: 1, scores: {} }) });
  p.onUtterance({ channel: 0, speaker: null, text: "Hi" });
  p.onUtterance({ channel: 1, speaker: 1, text: "Hello" });
  assert.deepEqual(events.filter((e) => e.kind === "line").map((e) => e.who), ["Me", "Speaker 2"]);
  const { MeetingContext } = await import("./meeting.js");
  const m = new MeetingContext("/tmp/x");
  m.add("Peter from marketing will ask about the budget");
  assert.match(m.brief(), /^What Anna knows about the meeting:/);
  m.questions = [{ question: "When?", answer: "March 15", source: "docs/plan.md" }];
  assert.match(m.cards().M1.full, /^Answer: March 15\nSource: docs\/plan\.md/);
});

test("en: запись встречи с метками [Speaker N]", () => {
  const lines = replayLines("0:00", "0:30");
  assert.deepEqual(lines.map((l) => l.channel), [1, 0, 1, 0]);
  assert.equal(lines[2].text, "Anna, when is the release?");
});
