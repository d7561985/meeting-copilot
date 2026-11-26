// Маршрутизатор: вопрос владельцу профиля? → карточка из банка / агент / ничего.
// Основной судья — Jev (TypeSafe), запасной — Claude Haiku по подписке (если нет ключа TypeSafe).
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { profile as P } from "./profile.js";

export const THRESHOLD = 0.5; // порог проверен на записи встречи; на живых встречах не подбираем
export const CONTEXT_LINES = 6;

// Формулировки судьи — с именем из профиля. Точность Jev мерили на них: меняешь смысл — перемерь.
const TO_ME_YES =
  `Спрашивают ${P.nameAcc} о ${P.g.his} плане, числах, сроках, ресурсах, ответственности, ` +
  `или просят ${P.g.his} что-то показать, объяснить, уточнить`;
const TO_ME_NO =
  `Говорит ${P.g.self} ${P.name}; реплика обращена к другому участнику; согласие, реплика по ходу, ` +
  "мысль вслух, организационное";
const COMPLEXITY = [
  "Простой: ответ — одна фраза или одно число",
  "Средний: нужно найти факт в документах проекта",
  "Сложный: нужно сопоставить несколько источников или посчитать",
];

export const PARTICIPANTS = P.participants;
// Режим «все, включая меня»: про реплику самого владельца судья решает, нужен ли ему факт из проекта.
const MINE_YES = `${P.name} спрашивает или говорит о том, для чего ${P.g.him} нужен факт, число, срок или документ из проекта`;
const MINE_NO = `Реплика ${P.nameGen} не требует справки: рассказ, согласие, организационное, вопрос не по проекту`;

// Банк карточек необязателен: без него судья решает только «мне ли» и сложность, всё — агенту.
export function loadCards(path) {
  return path && existsSync(path) ? JSON.parse(readFileSync(path, "utf-8")) : {};
}

export function buildJevRequest({ context, last, cards, topic = "", mine = false }) {
  const judgeCards = Object.fromEntries(Object.entries(cards).map(([k, v]) => [k, v.judge]));
  const hasCards = Object.keys(judgeCards).length > 0;
  const state = {
    "участники": PARTICIPANTS,
    ...(topic ? { "тема встречи": topic } : {}),
    "разговор": context.slice(-CONTEXT_LINES),
    "последняя реплика": last,
    ...(hasCards ? { "карточки": judgeCards } : {}),
  };
  return {
    model: "jev-latest",
    state,
    questions: {
      to_me: mine
        ? { type: "noul", instructions: `${P.nameDat} сейчас нужна справка по последней реплике (своей)`, criteria: { true: MINE_YES, false: MINE_NO } }
        : {
            type: "noul",
            instructions: `Последняя реплика — вопрос или просьба к ${P.nameDat}, на которую ${P.g.must} ответить сейчас`,
            criteria: { true: TO_ME_YES, false: TO_ME_NO },
          },
      ...(hasCards
        ? {
            card: { type: "choice", instructions: "Какая карточка из «карточки» прямо отвечает на последнюю реплику", criteria: judgeCards },
            card_fits: { type: "noul", instructions: "Хотя бы одна карточка из «карточки» прямо отвечает на последнюю реплику" },
          }
        : {}),
      complexity: { type: "score", instructions: "Насколько сложно ответить на последнюю реплику", criteria: COMPLEXITY },
    },
  };
}

// Решение из ответов судьи. route: none | card | agent.
export function decide({ toMe, cardId, cardP, fits, complexity }) {
  const flagged = toMe >= THRESHOLD;
  const card = flagged && fits >= THRESHOLD && cardP >= THRESHOLD ? cardId : null;
  const level = Math.round(complexity ?? 1);
  return {
    flagged,
    cardId: card,
    route: !flagged ? "none" : card ? "card" : "agent",
    complexity: level,
    agentModel: level <= 0 ? "haiku" : "sonnet",
    scores: { toMe, fits, cardP, complexity, cardChoice: cardId }, // выбор карточки до порога «мне ли» — для явных вопросов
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
    }),
    judge: "jev",
    ms: Math.round(performance.now() - t0),
  };
}

// Запасной судья: Haiku по подписке. `claude -p` без --bare: только вход по подписке, ключ API не читается.
export async function judgeHaiku({ context, last, cards, topic = "", mine = false }) {
  const ids = Object.keys(cards);
  const rule = mine
    ? `to_me = true, если ${P.nameDat} сейчас нужна справка по ${P.g.his} реплике: ${MINE_YES}. false, если: ${MINE_NO}.`
    : `to_me = true, если последняя реплика — вопрос или просьба к ${P.nameDat}: ${TO_ME_YES}. false, если: ${TO_ME_NO}.`;
  const system =
    `Ты — судья живого созвона. ${PARTICIPANTS}${topic ? ` Тема встречи: ${topic}` : ""}\n` +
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
  `Разговор:\n${context.slice(-CONTEXT_LINES).join("\n")}\n\nПоследняя реплика:\n${last}`);
  const so = JSON.parse(out).structured_output ?? {};
  const has = so.card && so.card !== "none";
  return {
    ...decide({ toMe: so.to_me ? 1 : 0, cardId: has ? so.card : null, cardP: has ? 1 : 0, fits: has ? 1 : 0, complexity: so.complexity }),
    judge: "haiku",
    ms: Math.round(performance.now() - t0),
  };
}

export function run(cmd, args, input, { cwd, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      clearTimeout(timer);
      code === 0 ? resolve(out) : reject(new Error(`${cmd} код ${code}: ${err.slice(0, 300)}`));
    });
    p.stdin.end(input);
  });
}
