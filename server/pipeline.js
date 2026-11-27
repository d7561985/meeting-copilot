// Конвейер встречи: законченная реплика → стенограмма → маршрутизатор → карточка или агент.
// Кого судить, решает режим: manual — никого (только «↗» и «Спросить»), others — собеседников, all — всех, включая владельца.
// Каждый вопрос тебе — ветка: вопрос, карточка, ответ агента и твои уточнения в той же сессии агента.
// «Новая встреча» обнуляет контекст, ветки и повторы карточек.
import { askAgent, askNow, followUp, resetSession } from "./agent.js";
import { profile as P } from "./profile.js";
import { CHANNEL_ME, CHANNEL_THEM } from "./deepgram.js";
import { CONTEXT_LINES, judgeHaiku, judgeJev } from "./router.js";

// Одну карточку не показываем повторно в течение минуты: вопрос, разрезанный паузой, даёт её дважды.
export const SAME_CARD_PAUSE_MS = 60_000;

export const JUDGE_MODES = ["manual", "others", "all"];

// meeting() — текущий контекст встречи (файлы, тема, карточки встречи, «горячая» сессия агента).
const NO_MEETING = { cards: () => ({}), agentArgs: () => [], brief: () => "", webDomains: () => [], topic: "" };

export function createPipeline({ cards, typesafeKey, broadcast, log = console.log, judge: judgeOverride, agent = {}, meeting: getMeeting = () => NO_MEETING, mode = "others" }) {
  let judgeMode = JUDGE_MODES.includes(mode) ? mode : "others";
  const allCards = () => ({ ...cards, ...getMeeting().cards() });
  const extra = () => getMeeting().agentArgs();
  const dirsOnly = () => getMeeting().agentArgs({ fresh: true });
  const brief = () => getMeeting().brief?.() ?? "";
  const domains = () => getMeeting().webDomains?.() ?? [];
  // agent — подмена вызовов агента в тестах; по умолчанию — настоящий Claude Code.
  const ag = { auto: askAgent, now: askNow, followUp, ...agent };
  let lines = [];
  let shownAt = new Map(); // id карточки → время показа
  let threads = new Map(); // id ветки → {question, who, context, cardId, answer, sessionId}
  let nextThread = 1;
  let nextLine = 1;
  let meeting = 1; // ответы прошлой встречи, пришедшие после сброса, не показываем
  const judge = judgeOverride ?? (typesafeKey ? (a) => judgeJev({ key: typesafeKey, ...a }) : judgeHaiku);
  broadcast({ kind: "status", text: `судья: ${typesafeKey ? "Jev" : "Haiku по подписке (нет ключа TypeSafe)"}` });

  async function route(line) {
    const m = meeting;
    const context = lines.slice(-CONTEXT_LINES - 1, -1).map(fmt);
    let d;
    try {
      d = await judge({ context, last: fmt(line), cards: allCards(), topic: getMeeting().topic, mine: line.channel === CHANNEL_ME });
    } catch (e) {
      return broadcast({ kind: "error", text: `судья: ${e.message}` });
    }
    if (m !== meeting) return;
    log(`[${d.judge} ${d.ms} мс] ${d.route}${d.cardId ? " " + d.cardId : ""} ← ${line.who}: ${line.text.slice(0, 80)}`);
    if (d.route === "none") return;
    if (d.cardId) {
      if (Date.now() - (shownAt.get(d.cardId) ?? -Infinity) < SAME_CARD_PAUSE_MS) return log(`  ${d.cardId} уже показана — повтор пропущен`);
      shownAt.set(d.cardId, Date.now());
    }
    const threadId = nextThread++;
    const thread = { question: line.text, who: line.who, context, cardId: d.cardId, answer: null, sessionId: null };
    threads.set(threadId, thread);
    broadcast({ kind: "card", threadId, who: line.who, question: line.text, cardId: d.cardId, card: d.cardId ? allCards()[d.cardId] : null, decision: d, at: Date.now() });
    if (d.route !== "agent") return;
    broadcast({ kind: "agent", threadId, state: "start", question: line.text, model: d.agentModel });
    try {
      const r = await ag.auto({ question: line.text, speaker: line.who, context, model: d.agentModel, extra: extra(), brief: brief(), domains: domains() });
      if (m !== meeting) return;
      if (r.skipped) return broadcast({ kind: "agent", threadId, state: "skipped", question: line.text, text: r.skipped, code: r.code, params: r.params });
      thread.answer = r.text;
      thread.sessionId = r.sessionId;
      log(`[${P.agentName} ${r.model} ${r.ms} мс, ходов ${r.turns}] ${r.text.slice(0, 80)}`);
      broadcast({ kind: "agent", threadId, state: "done", question: line.text, text: r.text, ms: r.ms, model: r.model });
    } catch (e) {
      broadcast({ kind: "agent", threadId, state: "error", question: line.text, text: e.message });
    }
  }

  return {
    // name — имя из субтитров Meet, если сервер его сопоставил; иначе номер голоса Deepgram.
    onUtterance({ channel, speaker, text, name }) {
      const who = channel === CHANNEL_ME ? W.me : name || (speaker != null ? `${W.speaker} ${speaker + 1}` : W.speaker);
      const line = { id: nextLine++, channel, who, text, at: Date.now() };
      lines.push(line);
      log(`${who}: ${text}`);
      broadcast({ kind: "line", ...line });
      if (judgeMode === "all" || (judgeMode === "others" && channel === CHANNEL_THEM)) route(line);
    },

    setMode(m) {
      if (JUDGE_MODES.includes(m)) judgeMode = m;
      return judgeMode;
    },
    getMode: () => judgeMode,

    // Уточнение владельца из панели по ветке threadId.
    async onFollowUp(threadId, text) {
      const t = threads.get(threadId);
      if (!t || !text?.trim()) return broadcast({ kind: "error", code: "err.noThread", text: "уточнение: ветка не найдена — возможно, началась новая встреча" });
      const m = meeting;
      broadcast({ kind: "followup", threadId, role: "me", text, at: Date.now() });
      broadcast({ kind: "followup", threadId, role: "agent", state: "start" });
      try {
        const r = await ag.followUp({
          sessionId: t.sessionId,
          question: t.question,
          speaker: t.who,
          cardText: t.cardId ? allCards()[t.cardId]?.full : null,
          answer: t.answer,
          text,
          extra: extra(),
          dirs: dirsOnly(),
          brief: brief(),
          domains: domains(),
        });
        if (m !== meeting) return;
        t.sessionId = r.sessionId ?? t.sessionId;
        t.answer = r.text;
        log(`[уточнение ${r.ms} мс] ${text.slice(0, 60)} → ${r.text.slice(0, 60)}`);
        broadcast({ kind: "followup", threadId, role: "agent", state: "done", text: r.text, ms: r.ms, at: Date.now() });
      } catch (e) {
        broadcast({ kind: "followup", threadId, role: "agent", state: "error", text: e.message });
      }
    },

    // Явная просьба владельца «спросить агента»: по реплике стенограммы (lineId) или своим текстом.
    // Судья тут не решает «мне ли это» — только подбирает карточку из банка, если подходит.
    async askExplicit({ lineId, text }) {
      const m = meeting;
      const idx = lineId ? lines.findIndex((l) => l.id === lineId) : -1;
      const src = idx >= 0 ? lines[idx] : null;
      const question = (src?.text ?? text ?? "").trim().slice(0, 2000);
      if (!question) return;
      const who = src ? src.who : W.manual;
      const context = (idx >= 0 ? lines.slice(Math.max(0, idx - CONTEXT_LINES), idx) : lines.slice(-CONTEXT_LINES)).map(fmt);
      let cardId = null;
      let ms = 0;
      try {
        const d = await judge({ context, last: `${who}: ${question}`, cards: allCards(), topic: getMeeting().topic });
        ms = d.ms;
        if (d.scores?.fits >= 0.5 && d.scores?.cardP >= 0.5) cardId = d.scores.cardChoice ?? d.cardId;
      } catch {
        /* без карточки — агент ответит сам */
      }
      if (m !== meeting) return;
      const threadId = nextThread++;
      const thread = { question, who, context, cardId, answer: null, sessionId: null };
      threads.set(threadId, thread);
      const decision = { judge: "вручную", ms, scores: { toMe: 1 } };
      broadcast({ kind: "card", threadId, who, question, cardId, card: cardId ? allCards()[cardId] : null, decision, manual: true, at: Date.now() });
      broadcast({ kind: "agent", threadId, state: "start", question, model: "sonnet" });
      log(`[вручную] агенту: ${question.slice(0, 80)}${cardId ? " · карточка " + cardId : ""}`);
      try {
        const r = await ag.now({ question, speaker: who, context, model: "sonnet", extra: extra(), brief: brief(), domains: domains() });
        if (m !== meeting) return;
        thread.answer = r.text;
        thread.sessionId = r.sessionId;
        log(`[${P.agentName} вручную ${r.ms} мс] ${r.text.slice(0, 80)}`);
        broadcast({ kind: "agent", threadId, state: "done", question, text: r.text, ms: r.ms, model: r.model });
      } catch (e) {
        broadcast({ kind: "agent", threadId, state: "error", question, text: e.message });
      }
    },

    newMeeting() {
      meeting += 1;
      lines = [];
      shownAt = new Map();
      threads = new Map();
      resetSession();
      log("— новая встреча —");
    },
  };
}

const fmt = (l) => `${l.who}: ${l.text}`;
// Подписи говорящих — на языке профиля: так их видят судья, агент и стенограмма; панель переводит сама.
const W = P.lang === "en" ? { me: "Me", speaker: "Speaker", manual: "Me (manual)" } : { me: "Я", speaker: "Собеседник", manual: "Я (вручную)" };
