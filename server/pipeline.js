// Конвейер встречи: законченная реплика → стенограмма → маршрутизатор → карточка или агент.
// Кого судить, решает режим: manual — никого (только «↗» и «Спросить»), others — собеседников, all — всех, включая владельца.
// Каждый вопрос тебе — ветка: вопрос, карточка, ответ агента и твои уточнения в той же сессии агента.
// «Новая встреча» обнуляет контекст, ветки и повторы карточек.
// Кто говорит: «я» — канал микрофона; собеседник — имя из субтитров Meet, иначе имя, которое владелец дал
// голосу Deepgram («Собеседник 2» → «Валера»), иначе единственный ожидаемый участник встречи, иначе номер голоса.
// Кому: адресат каждой реплики — Jev выбирает из участников и «всем»; собеседник один — без вызова.
import { askAgent, askNow, followUp, remaining, resetSession } from "./agent.js";
import { profile as P } from "./profile.js";
import { CHANNEL_ME, CHANNEL_THEM } from "./deepgram.js";
import { CONTEXT_LINES, EVERYONE, cleanName, guessSpeakers, judgeAddressee, judgeHaiku, judgeJev } from "./router.js";

// Одну карточку не показываем повторно в течение минуты: вопрос, разрезанный паузой, даёт её дважды.
export const SAME_CARD_PAUSE_MS = 60_000;

export const JUDGE_MODES = ["manual", "others", "all"];

// meeting() — текущий контекст встречи (файлы, тема, карточки встречи, «горячая» сессия агента).
const NO_MEETING = { cards: () => ({}), agentArgs: () => [], brief: () => "", webDomains: () => [], cwd: () => undefined, people: [], topic: "" };

// Кто есть кто: модель переспрашиваем раз в GUESS_EVERY новых реплик собеседников, пока есть голоса без имени.
export const GUESS_EVERY = 8;

export function createPipeline({ cards, typesafeKey, broadcast, log = console.log, judge: judgeOverride, addressee: addresseeOverride, guess: guessOverride, agent = {}, meeting: getMeeting = () => NO_MEETING, mode = "others", agentMs = [], onAgentMs }) {
  let judgeMode = JUDGE_MODES.includes(mode) ? mode : "others";
  // «Обычно ~N с» в оверлее — медиана последних ответов агента (переживает перезапуск через onAgentMs).
  let durations = agentMs.slice(-20);
  const typicalMs = () => (durations.length ? [...durations].sort((a, b) => a - b)[Math.floor(durations.length / 2)] : 30_000);
  const noteMs = (ms) => {
    durations = [...durations, ms].slice(-20);
    onAgentMs?.(durations);
  };
  // Шаги агента по ходу работы — в панель и оверлей.
  const stepTo = (threadId, role = "answer") => (s) => broadcast({ kind: "progress", threadId, role, ...s, at: Date.now() });
  const allCards = () => ({ ...cards, ...getMeeting().cards() });
  const extra = () => getMeeting().agentArgs();
  const dirsOnly = () => getMeeting().agentArgs({ fresh: true });
  const brief = () => getMeeting().brief?.() ?? "";
  const domains = () => getMeeting().webDomains?.() ?? [];
  // Где запускать агента: главная папка встречи. Ветка помнит свою — уточнение продолжает сессию там же.
  const cwd = () => getMeeting().cwd?.();
  // agent — подмена вызовов агента в тестах; по умолчанию — настоящий Claude Code.
  const ag = { auto: askAgent, now: askNow, followUp, remaining, ...agent };
  let limitShown = false; // «вопросы агенту кончились» — одной подсказкой за встречу, а не карточкой на каждую реплику
  let lines = [];
  let shownAt = new Map(); // id карточки → время показа
  let threads = new Map(); // id ветки → {question, who, context, cardId, answer, sessionId}
  let nextThread = 1;
  let nextLine = 1;
  let meeting = 1; // ответы прошлой встречи, пришедшие после сброса, не показываем
  let aliases = new Map(); // номер голоса Deepgram → имя, которое дал владелец
  let guesses = new Map(); // номер голоса → имя, которое угадала модель (владелец может поправить)
  let sinceGuess = 0;
  let guessing = false;
  const nameVoices = guessOverride ?? guessSpeakers;
  const toWhom = addresseeOverride ?? (typesafeKey ? (a) => judgeAddressee({ key: typesafeKey, ...a }) : null);
  const judge = judgeOverride ?? (typesafeKey ? (a) => judgeJev({ key: typesafeKey, ...a }) : judgeHaiku);
  broadcast({ kind: "status", text: `судья: ${typesafeKey ? "Jev" : "Haiku по подписке (нет ключа TypeSafe)"}` });

  // Переподписать реплики голоса: ручное имя («named») сильнее догадки модели, субтитры не трогаем.
  function relabel(speaker, to, how) {
    const changed = lines.filter((l) => l.channel === CHANNEL_THEM && l.speaker === speaker && l.how !== "captions" &&
      !(how === "guess" && l.how === "named") && (l.who !== to || l.how !== how));
    if (!changed.length) return;
    const from = [...new Set(changed.map((l) => l.who))].filter((w) => w !== to);
    for (const l of changed) Object.assign(l, { who: to, how });
    for (const t of threads.values()) if (from.includes(t.who)) t.who = to;
    log(`[имя${how === "guess" ? " по смыслу" : ""}] голос ${speaker + 1} → ${to}`);
    broadcast({ kind: "rename", speaker, from, to, how, lineIds: changed.map((l) => l.id) });
  }

  // Модель сопоставляет голоса без имени с людьми — по разговору и известным участникам. Один запрос за раз.
  async function autoName(people) {
    sinceGuess = 0;
    const unnamed = new Map(); // подпись → номер голоса
    for (const l of lines) {
      if (l.channel === CHANNEL_THEM && l.speaker != null && (l.how === "voice" || l.how === "guess" || l.how === "single") && !aliases.has(l.speaker)) unnamed.set(l.who, l.speaker);
    }
    if (guessing || !unnamed.size) return;
    guessing = true;
    const m = meeting;
    try {
      const got = await nameVoices({ people, voices: [...unnamed.keys()], lines: lines.slice(-150).map(fmt) });
      if (m !== meeting) return;
      for (const { voice, name } of got) {
        const sp = unnamed.get(voice);
        if (sp == null || aliases.has(sp)) continue;
        guesses.set(sp, name);
        relabel(sp, name, "guess");
      }
      // Методом исключения: остался один голос без имени и один известный участник без голоса — это он.
      const taken = new Set([...aliases.values(), ...guesses.values(), ...lines.filter((l) => l.how === "captions").map((l) => l.who)]);
      const leftVoices = [...unnamed.values()].filter((sp) => !aliases.has(sp) && !guesses.has(sp));
      const leftPeople = people.filter((n) => !taken.has(n));
      if (leftVoices.length === 1 && leftPeople.length === 1 && unnamed.size > 1) {
        guesses.set(leftVoices[0], leftPeople[0]);
        relabel(leftVoices[0], leftPeople[0], "guess");
      }
    } catch (e) {
      log(`[кто есть кто] ${e.message.slice(0, 160)}`);
    } finally {
      guessing = false;
    }
  }

  // Кому адресована реплика. Кандидаты — все, кто звучал на встрече, ожидаемые участники и «я», кроме говорящего.
  async function addressee(line, people) {
    const seen = lines.slice(-200).map((l) => l.who);
    const candidates = [...new Set([W.me, ...people, ...seen])].filter((w) => w !== line.who);
    let to = null;
    let by = "single";
    if (candidates.length === 1) to = candidates[0];
    else if (toWhom && candidates.length > 1) {
      const m = meeting;
      try {
        const r = await toWhom({ context: lines.slice(-CONTEXT_LINES - 1, -1).map(fmt), last: fmt(line), candidates });
        if (m !== meeting) return;
        to = r.to;
        by = "jev";
      } catch (e) {
        log(`[кому] ${e.message}`);
      }
    }
    if (!to) return broadcast({ kind: "addressee", lineId: line.id, to: null });
    line.to = to;
    broadcast({ kind: "addressee", lineId: line.id, to, all: to === EVERYONE, by });
  }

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
    const fact = d.scores?.needsFact != null && d.flagged && !d.cardId ? ` (факт ${d.scores.needsFact.toFixed(2)})` : "";
    log(`[${d.judge} ${d.ms} мс] ${d.route}${d.cardId ? " " + d.cardId : ""}${fact} ← ${line.who}: ${line.text.slice(0, 80)}`);
    // Вопрос тебе, но факт не нужен («покажи экран», мнение) — короткая плашка: видно, что разобрали, а не пропустили.
    if (d.route === "none" && d.flagged) broadcast({ kind: "heard", who: line.who, question: line.text, type: d.kind ?? "talk", at: Date.now() });
    if (d.route === "none") return;
    // Автоматические вопросы агенту кончились — не плодим карточки «не ответил»: одна подсказка, дальше — «↗» вручную.
    if (d.route === "agent" && ag.remaining && ag.remaining() <= 0) {
      if (!limitShown) broadcast({ kind: "error", code: "skip.limitReached", params: [P.maxAuto], text: `лимит ${P.maxAuto} автоматических вопросов агенту за встречу — дальше «↗» вручную` });
      limitShown = true;
      return;
    }
    if (d.cardId) {
      if (Date.now() - (shownAt.get(d.cardId) ?? -Infinity) < SAME_CARD_PAUSE_MS) return log(`  ${d.cardId} уже показана — повтор пропущен`);
      shownAt.set(d.cardId, Date.now());
    }
    const threadId = nextThread++;
    const thread = { question: line.text, who: line.who, context, cardId: d.cardId, answer: null, sessionId: null, cwd: cwd() };
    threads.set(threadId, thread);
    broadcast({ kind: "card", threadId, who: line.who, question: line.text, cardId: d.cardId, card: d.cardId ? allCards()[d.cardId] : null, decision: d, at: Date.now() });
    if (d.route !== "agent") return;
    broadcast({ kind: "agent", threadId, state: "start", question: line.text, model: d.agentModel, typicalMs: typicalMs(), at: Date.now() });
    try {
      const r = await ag.auto({ question: line.text, speaker: line.who, context, model: d.agentModel, extra: extra(), brief: brief(), domains: domains(), onStep: stepTo(threadId), cwd: thread.cwd });
      if (m !== meeting) return;
      if (r.skipped) return broadcast({ kind: "agent", threadId, state: "skipped", question: line.text, text: r.skipped, code: r.code, params: r.params });
      thread.answer = r.text;
      thread.sessionId = r.sessionId;
      noteMs(r.ms);
      log(`[${P.agentName} ${r.model} ${r.ms} мс, ходов ${r.turns}] ${r.text.slice(0, 80)}`);
      broadcast({ kind: "agent", threadId, state: "done", question: line.text, text: r.text, ms: r.ms, model: r.model });
    } catch (e) {
      broadcast({ kind: "agent", threadId, state: "error", question: line.text, text: e.message });
    }
  }

  return {
    // name — имя из субтитров Meet, если сервер его сопоставил; иначе номер голоса Deepgram.
    // how — как установлен говорящий: mic | captions | named (владелец назвал) | single (один ожидаемый) | voice.
    onUtterance({ channel, speaker, text, name }) {
      const people = getMeeting().allPeople?.() ?? getMeeting().people ?? [];
      let who, how;
      if (channel === CHANNEL_ME) [who, how] = [W.me, "mic"];
      else if (name) [who, how] = [name, "captions"];
      else if (speaker != null && aliases.has(speaker)) [who, how] = [aliases.get(speaker), "named"];
      else if (speaker != null && guesses.has(speaker)) [who, how] = [guesses.get(speaker), "guess"];
      else if (people.length === 1) [who, how] = [people[0], "single"];
      else [who, how] = [speaker != null ? `${W.speaker} ${speaker + 1}` : W.speaker, "voice"];
      const line = { id: nextLine++, channel, speaker: speaker ?? null, who, how, text, at: Date.now() };
      lines.push(line);
      log(`${who}: ${text}`);
      broadcast({ kind: "line", ...line });
      addressee(line, people);
      if (channel === CHANNEL_THEM && ++sinceGuess >= GUESS_EVERY) autoName(people);
      if (judgeMode === "all" || (judgeMode === "others" && channel === CHANNEL_THEM)) route(line);
    },

    // Владелец назвал голос: «Собеседник 2» — это Валера. Прошлые реплики этого голоса тоже переподписываем
    // (кроме подписанных по субтитрам), стенограмма и панель получают rename.
    nameSpeaker(speaker, name) {
      const to = cleanName(name);
      if (!Number.isInteger(speaker) || speaker < 0 || !to) return;
      aliases.set(speaker, to);
      guesses.delete(speaker);
      relabel(speaker, to, "named");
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
      // Есть сессия — продолжаем её в той папке, где она шла; нет — новая в текущей главной папке.
      const at = t.sessionId && t.cwd ? t.cwd : cwd();
      broadcast({ kind: "followup", threadId, role: "me", text, at: Date.now() });
      broadcast({ kind: "followup", threadId, role: "agent", state: "start", typicalMs: typicalMs(), at: Date.now() });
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
          onStep: stepTo(threadId, "followup"),
          cwd: at,
        });
        if (m !== meeting) return;
        t.sessionId = r.sessionId ?? t.sessionId;
        t.cwd = at;
        t.answer = r.text;
        noteMs(r.ms);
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
      const thread = { question, who, context, cardId, answer: null, sessionId: null, cwd: cwd() };
      threads.set(threadId, thread);
      const decision = { judge: "вручную", ms, scores: { toMe: 1 } };
      broadcast({ kind: "card", threadId, who, question, cardId, card: cardId ? allCards()[cardId] : null, decision, manual: true, at: Date.now() });
      broadcast({ kind: "agent", threadId, state: "start", question, model: "sonnet", typicalMs: typicalMs(), at: Date.now() });
      log(`[вручную] агенту: ${question.slice(0, 80)}${cardId ? " · карточка " + cardId : ""}`);
      try {
        const r = await ag.now({ question, speaker: who, context, model: "sonnet", extra: extra(), brief: brief(), domains: domains(), onStep: stepTo(threadId), cwd: thread.cwd });
        if (m !== meeting) return;
        thread.answer = r.text;
        thread.sessionId = r.sessionId;
        noteMs(r.ms);
        log(`[${P.agentName} вручную ${r.ms} мс] ${r.text.slice(0, 80)}`);
        broadcast({ kind: "agent", threadId, state: "done", question, text: r.text, ms: r.ms, model: r.model });
      } catch (e) {
        broadcast({ kind: "agent", threadId, state: "error", question, text: e.message });
      }
    },

    newMeeting() {
      meeting += 1;
      lines = [];
      aliases = new Map();
      guesses = new Map();
      limitShown = false;
      sinceGuess = 0;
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
