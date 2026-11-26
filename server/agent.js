// Мост к агенту: Claude Code в папке проекта из профиля (agent.dir) — с её CLAUDE.md, скилами и документами.
// Для копилота это чёрный ящик: вопрос → короткий ответ с источником.
// Кошелёк — подписка: `claude -p` без --bare. Только чтение: правка и Bash запрещены.
// Сессия агента сохраняется — уточнения владельца продолжают её через --resume.
import { readFileSync } from "node:fs";
import { profile as P } from "./profile.js";
import { run } from "./router.js";

export const AGENT_DIR = P.agentDir;
const PROMPT = readFileSync(new URL("./agent-prompt.md", import.meta.url), "utf-8")
  .replaceAll("{{name_dat}}", P.nameDat)
  .replaceAll("{{role}}", P.role);
const TOOLS = ["--allowedTools", "Read,Grep,Glob,Skill", "--disallowedTools", "Edit,Write,Bash,NotebookEdit,WebFetch,WebSearch"];

// Подписка — ресурс владельца: автоматических вопросов агенту — один за раз и не больше MAX_PER_SESSION
// за встречу. Уточнения владелец задаёт сам — они в лимит не входят и не ждут очереди.
export const MAX_PER_SESSION = P.maxAuto;
let busy = false;
let used = 0;
let waiting = null; // пока агент занят, ждёт только самый свежий вопрос; прежний ожидающий отменяется

export function resetSession() {
  used = 0;
  waiting?.resolve({ skipped: "новая встреча" });
  waiting = null;
}

export async function askAgent(args) {
  if (used >= MAX_PER_SESSION) return { skipped: `лимит ${MAX_PER_SESSION} вопросов агенту за встречу` };
  if (busy) {
    waiting?.resolve({ skipped: "пришёл вопрос новее" });
    return new Promise((resolve) => (waiting = { args, resolve }));
  }
  busy = true;
  used += 1;
  try {
    return await ask(args);
  } finally {
    busy = false;
    const next = waiting;
    waiting = null;
    if (next) askAgent(next.args).then(next.resolve, (e) => next.resolve({ skipped: e.message }));
  }
}

// Явный вопрос владельца («спросить агента») — сразу, мимо очереди и лимита автоматических.
export const askNow = (args) => ask(args);

// extra — аргументы встречи: доступ к её материалам (--add-dir) и «горячая» сессия (--resume … --fork-session).
async function ask({ question, speaker, context, model = "sonnet", extra = [] }) {
  const prompt = PROMPT.replace("{{question}}", question).replace("{{speaker}}", speaker).replace("{{context}}", context.join("\n"));
  return claude(["--model", model, ...extra], prompt, model);
}

// Уточнение владельца по ветке «вопрос → ответ». Есть сессия агента — продолжаем её, нет (была только
// карточка из банка) — начинаем новую с вопросом и карточкой в начале.
export async function followUp({ sessionId, question, speaker, cardText, answer, text, model = "sonnet", extra = [], dirs = [] }) {
  if (sessionId) {
    const prompt = `${P.name} уточняет по этому же вопросу: «${text}»\nОтветь так же коротко (до 80 слов), только по файлам проекта, с источником.`;
    return claude(["--model", model, "--resume", sessionId, ...dirs], prompt, model);
  }
  const prompt =
    `Режим подсказки на живом звонке. ${P.nameDat} (${P.role}) задали вопрос, и ${P.g.he} уточняет.\n\n` +
    `Вопрос (${speaker}): «${question}»\n` +
    (cardText ? `Подсказка из банка карточек:\n${cardText}\n` : "") +
    (answer ? `Твой прошлый ответ:\n${answer}\n` : "") +
    `\nУточнение ${P.nameGen}: «${text}»\n\n` +
    `Ищи точечно (Grep/Glob, затем Read нужного куска). Ответ — до 80 слов, по-русски, только из файлов проекта, с путём к файлу. ` +
    `Нет в проекте — «В проекте нет: <что>».`;
  return claude(["--model", model, ...extra], prompt, model);
}

async function claude(args, prompt, model) {
  const t0 = performance.now();
  const out = await run("claude", ["-p", ...args, "--output-format", "json", ...TOOLS], prompt, { cwd: AGENT_DIR, timeoutMs: 180_000 });
  const d = JSON.parse(out);
  return { text: d.result?.trim() ?? "", ms: Math.round(performance.now() - t0), turns: d.num_turns, model, sessionId: d.session_id };
}
