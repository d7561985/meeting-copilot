// Маршрутизатор: вопрос владельцу профиля? → карточка из банка / агент / ничего.
// Основной судья — Jev (TypeSafe), запасной — Claude Haiku по подписке (если нет ключа TypeSafe).
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { profile as P } from "./profile.js";

export const THRESHOLD = 0.5; // порог проверен на записи встречи; на живых встречах не подбираем
export const CONTEXT_LINES = 6;
// Порог «агенту нужен факт» (вероятность вида «факт»). 27.11: встреча с Alessia — 14 реплик «тебе» без карточки,
// у отсеянных факт ≤ 0,26, настоящий вопрос — 0,88; встреча 23.11 — нужные вопросы на границе 0,49, отсюда 0,4.
export const FACT_THRESHOLD = 0.4;

// Формулировки судьи — с именем из профиля, на языке профиля. Точность Jev мерили на русских — меняешь смысл,
// перемерь; английские не мерили.
const EN = P.lang === "en";
const TO_ME_YES = EN
  ? `Someone asks ${P.name} about ${P.ge.his} plan, numbers, deadlines, resources, responsibilities, ` +
    `or asks ${P.ge.him} to show, explain or clarify something`
  : `Спрашивают ${P.nameAcc} о ${P.g.his} плане, числах, сроках, ресурсах, ответственности, ` +
    `или просят ${P.g.his} что-то показать, объяснить, уточнить`;
const TO_ME_NO = EN
  ? `${P.name} is speaking; the line is addressed to another participant; agreement, a passing remark, ` +
    "thinking aloud, logistics"
  : `Говорит ${P.g.self} ${P.name}; реплика обращена к другому участнику; согласие, реплика по ходу, ` +
    "мысль вслух, организационное";
const COMPLEXITY = EN
  ? [
      "Simple: the answer is one sentence or one number",
      "Medium: a fact has to be found in the project documents",
      "Hard: several sources have to be combined or something calculated",
    ]
  : [
      "Простой: ответ — одна фраза или одно число",
      "Средний: нужно найти факт в документах проекта",
      "Сложный: нужно сопоставить несколько источников или посчитать",
    ];

// Кто на встрече — для судьи; роль владельца зависит от главной папки встречи, поэтому — на каждый вызов.
export const participants = () => P.participants;
// Режим «все, включая меня»: про реплику самого владельца судья решает, нужен ли ему факт из проекта.
const MINE_YES = EN
  ? `${P.name} asks or talks about something for which ${P.ge.he} needs a fact, number, deadline or document from the project`
  : `${P.name} спрашивает или говорит о том, для чего ${P.g.him} нужен факт, число, срок или документ из проекта`;
const MINE_NO = EN
  ? `${P.name}'s line needs no reference: a story, agreement, logistics, a question unrelated to the project`
  : `Реплика ${P.nameGen} не требует справки: рассказ, согласие, организационное, вопрос не по проекту`;
// Ключи и вопросы запроса к судье.
const K = EN
  ? { who: "participants", topic: "meeting topic", talk: "conversation", last: "last line", cards: "cards",
      mine: `${P.name} needs a reference for the last line (${P.ge.his} own) right now`,
      toMe: `The last line is a question or request to ${P.name} that ${P.ge.he} must answer now`,
      card: "Which card in «cards» directly answers the last line",
      fits: "At least one card in «cards» directly answers the last line",
      kind: "What kind of line is the last line",
      kinds: {
        fact: `Asks for a fact, number, deadline, name, decision or status that has to be looked up in the project, or asks to show a specific document, plan or figures — ${P.name} may not remember it offhand`,
        opinion: `Asks for ${P.name}'s opinion, assessment, idea or advice — the answer is in ${P.ge.his} head, nothing to look up`,
        action: `Asks ${P.name} to do something without a specific document: share the screen, send later, have a look, comment later`,
        talk: "Not a question to answer: a story, agreement, joke, thinking aloud, a clarification in passing or asking to repeat",
      },
      hard: "How hard is it to answer the last line" }
  : { who: "участники", topic: "тема встречи", talk: "разговор", last: "последняя реплика", cards: "карточки",
      mine: `${P.nameDat} сейчас нужна справка по последней реплике (своей)`,
      toMe: `Последняя реплика — вопрос или просьба к ${P.nameDat}, на которую ${P.g.must} ответить сейчас`,
      card: "Какая карточка из «карточки» прямо отвечает на последнюю реплику",
      fits: "Хотя бы одна карточка из «карточки» прямо отвечает на последнюю реплику",
      kind: "Что это за реплика",
      kinds: {
        fact: `Спрашивает факт, число, срок, имя, решение или статус, который надо найти в проекте, или просит показать конкретный документ, план, цифры — ${P.name} может не помнить их наизусть`,
        opinion: `Спрашивает мнение, оценку, идею или совет ${P.nameGen} — ответ у ${P.g.his === "её" ? "неё" : "него"} в голове, искать нечего`,
        action: `Просит ${P.nameAcc} что-то сделать без конкретного документа: расшарить экран, прислать позже, посмотреть, прокомментировать потом`,
        talk: "Не вопрос, на который надо отвечать: рассказ, согласие, шутка, мысль вслух, уточнение по ходу или переспрос",
      },
      hard: "Насколько сложно ответить на последнюю реплику" };

// Банк карточек необязателен: без него судья решает только «мне ли» и сложность, всё — агенту.
export function loadCards(path) {
  return path && existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : {};
}

export function buildJevRequest({ context, last, cards, topic = "", mine = false }) {
  const judgeCards = Object.fromEntries(Object.entries(cards).map(([k, v]) => [k, v.judge]));
  const hasCards = Object.keys(judgeCards).length > 0;
  const state = {
    [K.who]: participants(),
    ...(topic ? { [K.topic]: topic } : {}),
    [K.talk]: context.slice(-CONTEXT_LINES),
    [K.last]: last,
    ...(hasCards ? { [K.cards]: judgeCards } : {}),
  };
  return {
    model: "jev-latest",
    state,
    questions: {
      to_me: mine
        ? { type: "noul", instructions: K.mine, criteria: { true: MINE_YES, false: MINE_NO } }
        : { type: "noul", instructions: K.toMe, criteria: { true: TO_ME_YES, false: TO_ME_NO } },
      ...(hasCards
        ? {
            card: { type: "choice", instructions: K.card, criteria: judgeCards },
            card_fits: { type: "noul", instructions: K.fits },
          }
        : {}),
      // Нужен ли агент: «покажи экран», «я?», «окей» — к тебе, но фактов из проекта не требуют. Агенту — только fact.
      kind: { type: "choice", instructions: K.kind, criteria: K.kinds },
      complexity: { type: "score", instructions: K.hard, criteria: COMPLEXITY },
    },
  };
}

// Кому адресована реплика: выбор из участников встречи и «всем». Лёгкий запрос без карточек — ~0,2 с у Jev.
export const EVERYONE = EN ? "everyone" : "всем";
export function buildAddresseeRequest({ context, last, candidates }) {
  const criteria = Object.fromEntries([
    ...candidates.map((c) => [c, EN ? `the line is addressed to ${c}` : `реплика обращена к участнику ${c}`]),
    [EVERYONE, EN ? "the line is addressed to everyone or to no one in particular" : "реплика обращена ко всем или ни к кому конкретно"],
  ]);
  return {
    model: "jev-latest",
    state: { [K.who]: participants(), [K.talk]: context.slice(-CONTEXT_LINES), [K.last]: last },
    questions: { to: { type: "choice", instructions: EN ? "Who is the last line addressed to" : "К кому обращена последняя реплика", criteria } },
  };
}

export async function judgeAddressee({ key, context, last, candidates }) {
  const r = await fetch("https://api.typesafe.ai/v1/systemone", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(buildAddresseeRequest({ context, last, candidates })),
  });
  if (!r.ok) throw new Error(`Jev HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const a = (await r.json()).answers.to;
  return { to: a.choice, p: a.probabilities?.[a.choice] ?? 0 };
}

// Кто будет на встрече — из заметки владельца (свободный текст: понимает модель, код проверяет ответ).
// Haiku по подписке, без инструментов. Владельца в списке нет.
export async function extractPeople(notes) {
  const schema = JSON.stringify({ type: "object", properties: { people: { type: "array", items: { type: "string" }, maxItems: 20 } }, required: ["people"] });
  const system = EN
    ? `From the notes, list the people other than ${P.name} who will be at the meeting — names as written. Nobody named — an empty list.`
    : `Из заметок выпиши людей, кроме ${P.name}, которые будут на встрече, — имена, как написаны, в именительном падеже. Никого не названо — пустой список.`;
  const out = await run("claude", ["-p", "--model", "haiku", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--disable-slash-commands", "--no-session-persistence", "--system-prompt", system, "--output-format", "json", "--json-schema", schema], notes);
  const people = JSON.parse(out).structured_output?.people;
  if (!Array.isArray(people)) throw new Error("модель не вернула список людей");
  return [...new Set(people.map(cleanName).filter(Boolean))];
}

// Имя человека из чужого текста (модель, Meet, заметки): без разметки и переносов, до 60 знаков. Пусто — если это
// «я», «всем», номер голоса или имя самого владельца: такими подписями нельзя назвать собеседника.
export function cleanName(raw) {
  const n = String(raw ?? "").replace(/[\u0000-\u001f\u007f*|`[\]<>#_~]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  const low = n.toLowerCase();
  if (!n || [P.name, ...P.meetNames, "я", "me", "you", "вы", "всем", "everyone"].some((x) => x.toLowerCase() === low)) return "";
  if (/^(собеседник|speaker)( \d+)?$/i.test(n)) return "";
  // Подписи иконок из разметки Meet («frame person», «more_vert») — строчные латинские слова, не имена.
  if (/^[a-z_]+( [a-z_]+)*$/.test(n)) return "";
  return n;
}

// Кто есть кто: голоса Deepgram без имени («Собеседник 2») → имена по смыслу разговора — кто к кому обращается
// по имени, кто о чём говорит, участники из Meet и заметок. Haiku по подписке; код проверяет, что голос и имя настоящие.
export async function guessSpeakers({ people, voices, lines }) {
  const schema = JSON.stringify({
    type: "object",
    properties: { voices: { type: "array", items: { type: "object", properties: { voice: { type: "string" }, name: { type: "string" } }, required: ["voice", "name"] } } },
    required: ["voices"],
  });
  const system = EN
    ? `You identify speakers in a live call transcript. "Me" is ${P.name}. Unnamed voices: ${voices.join(", ")}. ` +
      `Known participants: ${people.length ? people.join(", ") : "not given"}. For each unnamed voice give the participant's name when the conversation ` +
      `makes it clear enough (people address each other by name, introduce themselves, refer to their role); prefer names from the known participants. ` +
      (people.length
        ? `The participants are known, so give your best guess for every voice even if you are not fully sure — mistakes are fine, the owner corrects them with a click. Leave a voice out only if there are no clues at all. `
        : `Unsure — leave the voice out. `) +
      `Never give ${P.name}'s name to a voice.`
    : `Ты определяешь говорящих в стенограмме живого созвона. «Я» — это ${P.name}. Голоса без имени: ${voices.join(", ")}. ` +
      `Известные участники: ${people.length ? people.join(", ") : "не даны"}. Для каждого голоса без имени назови участника, если по разговору это ` +
      `достаточно ясно (обращаются по имени, представляются, говорят о своей роли); имена бери из известных участников. ` +
      (people.length
        ? `Участники известны — дай лучшую догадку для каждого голоса, даже если не до конца уверен: ошибки допустимы, владелец поправит кликом. Голос не включай, только если подсказок нет совсем. `
        : `Не уверен — голос не включай. `) +
      `Имя ${P.name} голосу не давай.`;
  const out = await run("claude", ["-p", "--model", "haiku", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--disable-slash-commands", "--no-session-persistence", "--system-prompt", system, "--output-format", "json", "--json-schema", schema],
  lines.join("\n").slice(-15000));
  const got = JSON.parse(out).structured_output?.voices ?? [];
  // Участники известны — принимаем только их имена; иначе — любое чистое имя из разговора.
  const known = new Map(people.map((p) => [cleanName(p).toLowerCase(), cleanName(p)]));
  return got
    .map((v) => ({ voice: String(v.voice ?? "").trim(), name: cleanName(v.name) }))
    .map((v) => (people.length ? { ...v, name: known.get(v.name.toLowerCase()) ?? "" } : v))
    .filter((v) => voices.includes(v.voice) && v.name);
}

// Название встречи по стенограмме — когда в Meet его нет (только код). Haiku по подписке, 3–7 слов.
export async function makeTitle(text) {
  const schema = JSON.stringify({ type: "object", properties: { title: { type: "string", maxLength: 80 } }, required: ["title"] });
  const system = EN
    ? "Give this meeting a calendar-style title from its transcript: 3–7 words, what it was about and, if clear, with whom. No date, no quotes."
    : "Придумай встрече название, как в календаре, по её стенограмме: 3–7 слов, о чём и, если ясно, с кем. Без даты и без кавычек.";
  const out = await run("claude", ["-p", "--model", "haiku", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--disable-slash-commands", "--no-session-persistence", "--system-prompt", system, "--output-format", "json", "--json-schema", schema], text.slice(0, 12000));
  const t = String(JSON.parse(out).structured_output?.title ?? "").replace(/["«»]/g, "").trim();
  if (!t) throw new Error("модель не дала названия");
  return t.slice(0, 80);
}

// Решение из ответов судьи. route: none | card | agent. Агенту — только если для ответа нужен факт из проекта
// (needsFact; у Haiku его нет — считаем, что нужен): «покажи экран» и «я?» не тратят вопросы агента.
export function decide({ toMe, cardId, cardP, fits, complexity, needsFact = 1, kind = null }) {
  const flagged = toMe >= THRESHOLD;
  const card = flagged && fits >= THRESHOLD && cardP >= THRESHOLD ? cardId : null;
  const level = Math.round(complexity ?? 1);
  return {
    flagged,
    cardId: card,
    route: !flagged ? "none" : card ? "card" : needsFact >= FACT_THRESHOLD ? "agent" : "none",
    complexity: level,
    agentModel: level <= 0 ? "haiku" : "sonnet",
    kind, // вид реплики по судье: fact | opinion | action | talk — для плашки «услышал, но факт не нужен»
    scores: { toMe, fits, cardP, complexity, needsFact, cardChoice: cardId }, // выбор карточки до порога «мне ли» — для явных вопросов
  };
}

export async function judgeJev({ key, context, last, cards, topic, mine }) {
  const t0 = performance.now();
  const r = await fetch("https://api.typesafe.ai/v1/systemone", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(buildJevRequest({ context, last, cards, topic, mine })),
  });
  if (!r.ok) throw new Error(`Jev HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const a = (await r.json()).answers;
  const cardId = a.card?.choice ?? null;
  return {
    ...decide({
      toMe: a.to_me.noul,
      cardId,
      cardP: a.card?.probabilities?.[cardId] ?? 0,
      fits: a.card_fits?.noul ?? 0,
      complexity: a.complexity.score,
      needsFact: a.kind ? (a.kind.probabilities?.fact ?? (a.kind.choice === "fact" ? 1 : 0)) : 1,
      kind: a.kind?.choice ?? null,
    }),
    judge: "jev",
    ms: Math.round(performance.now() - t0),
  };
}

// Запасной судья: Haiku по подписке. `claude -p` без --bare: только вход по подписке, ключ API не читается.
export async function judgeHaiku({ context, last, cards, topic = "", mine = false }) {
  const ids = Object.keys(cards);
  const rule = EN
    ? mine
      ? `to_me = true if ${P.name} needs a reference for ${P.ge.his} line right now: ${MINE_YES}. false if: ${MINE_NO}.`
      : `to_me = true if the last line is a question or request to ${P.name}: ${TO_ME_YES}. false if: ${TO_ME_NO}.`
    : mine
      ? `to_me = true, если ${P.nameDat} сейчас нужна справка по ${P.g.his} реплике: ${MINE_YES}. false, если: ${MINE_NO}.`
      : `to_me = true, если последняя реплика — вопрос или просьба к ${P.nameDat}: ${TO_ME_YES}. false, если: ${TO_ME_NO}.`;
  const system = EN
    ? `You judge a live call. ${participants()}${topic ? ` Meeting topic: ${topic}` : ""}\n` +
      `${rule}\n` +
      `card — id of the card that directly answers the last line, otherwise "none".\n` +
      `complexity — 0, 1 or 2: ${COMPLEXITY.join("; ")}.\n=== CARDS ===\n` +
      ids.map((k) => `${k}: ${cards[k].judge}`).join("\n")
    : `Ты — судья живого созвона. ${participants()}${topic ? ` Тема встречи: ${topic}` : ""}\n` +
      `${rule}\n` +
      `card — id карточки, которая прямо отвечает на последнюю реплику, иначе "none".\n` +
      `complexity — 0, 1 или 2: ${COMPLEXITY.join("; ")}.\n=== КАРТОЧКИ ===\n` +
      ids.map((k) => `${k}: ${cards[k].judge}`).join("\n");
  const schema = JSON.stringify({
    type: "object",
    properties: { to_me: { type: "boolean" }, card: { type: "string", enum: [...ids, "none"] }, complexity: { type: "integer", enum: [0, 1, 2] } },
    required: ["to_me", "card", "complexity"],
  });
  const t0 = performance.now();
  const out = await run("claude", ["-p", "--model", "haiku", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--disable-slash-commands", "--no-session-persistence", "--system-prompt", system, "--output-format", "json", "--json-schema", schema],
  EN
    ? `Conversation:\n${context.slice(-CONTEXT_LINES).join("\n")}\n\nLast line:\n${last}`
    : `Разговор:\n${context.slice(-CONTEXT_LINES).join("\n")}\n\nПоследняя реплика:\n${last}`);
  const so = JSON.parse(out).structured_output ?? {};
  const has = so.card && so.card !== "none";
  return {
    ...decide({ toMe: so.to_me ? 1 : 0, cardId: has ? so.card : null, cardP: has ? 1 : 0, fits: has ? 1 : 0, complexity: so.complexity }),
    judge: "haiku",
    ms: Math.round(performance.now() - t0),
  };
}

// onData — куски вывода по мере появления (потоковый режим агента: шаги видно до конца работы).
export function run(cmd, args, input, { cwd, env, timeoutMs = 120_000, onData } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    p.stdout.on("data", (d) => {
      out += d;
      onData?.(d.toString());
    });
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve(out) : reject(new Error(`${cmd} код ${code}: ${err.slice(0, 300)}`));
    });
    // Не запустился (нет в PATH, нет прав): ошибка этого вызова. Без обработчика «error» Node ронял весь сервер.
    p.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`${cmd}: ${e.code === "ENOENT" ? "не найден в PATH" : e.message}`));
    });
    p.stdin.on("error", () => {}); // процесс не стартовал или закрылся раньше — об этом скажут «error» и «close»
    p.stdin.end(input);
  });
}
