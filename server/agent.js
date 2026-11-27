// Мост к агенту: Claude Code в папке проекта из профиля (agent.dir) — с её CLAUDE.md, скилами и документами.
// Для копилота это чёрный ящик: вопрос → короткий ответ с источником.
// Кошелёк — подписка: `claude -p` без --bare. Читает проект и ищет в интернете; правка и Bash запрещены,
// кроме команд, разрешённых в профиле (agent.allow).
// Сессия агента сохраняется — уточнения владельца продолжают её через --resume.
import { readFileSync } from "node:fs";
import { profile as P } from "./profile.js";
import { run } from "./router.js";

export const AGENT_DIR = P.agentDir;
const EN = P.lang === "en";
const PROMPT = readFileSync(new URL(EN ? "./agent-prompt.en.md" : "./agent-prompt.md", import.meta.url), "utf-8")
  .replaceAll("{{name_dat}}", P.nameDat)
  .replaceAll("{{role}}", P.role);
// Права агента. У него закрытые файлы и чужой текст на входе (реплики собеседников, страницы), поэтому:
// - dontAsk: работает только явно разрешённое, даже если в настройках Claude Code стоит auto; без MCP-коннекторов;
// - поиск (WebSearch) — всегда: запрос уходит поисковику, а не на чужой адрес;
// - страница целиком (WebFetch) — только с сайтов ссылок, которые владелец сам добавил во встречу. Иначе фраза
//   собеседника или текст страницы могли бы заставить агента открыть чужой адрес с данными в нём.
// - Bash запрещён целиком, если профиль не разрешил узкую команду (запрет сильнее разрешения — тогда его не ставим).
const READ = ["Read", "Grep", "Glob", "Skill", "WebSearch"];
export const agentTools = (fetchDomains = []) => {
  const bashAllowed = P.agentAllow.some((t) => t.startsWith("Bash("));
  return ["--permission-mode", "dontAsk", "--strict-mcp-config",
    "--allowedTools", ...READ, ...fetchDomains.map((d) => `WebFetch(domain:${d})`), ...P.agentAllow,
    "--disallowedTools", "Edit", "Write", "NotebookEdit", ...(bashAllowed ? [] : ["Bash"])];
};

// Подписка — ресурс владельца: автоматических вопросов агенту — один за раз и не больше MAX_PER_SESSION
// за встречу. Уточнения владелец задаёт сам — они в лимит не входят и не ждут очереди.
export const MAX_PER_SESSION = P.maxAuto;
let busy = false;
let used = 0;
let waiting = null; // пока агент занят, ждёт только самый свежий вопрос; прежний ожидающий отменяется

// Сколько автоматических вопросов агенту осталось на эту встречу.
export const remaining = () => MAX_PER_SESSION - used;

export function resetSession() {
  used = 0;
  waiting?.resolve({ skipped: "новая встреча", code: "skip.newMeeting" });
  waiting = null;
}

export async function askAgent(args) {
  if (used >= MAX_PER_SESSION) return { skipped: `лимит ${MAX_PER_SESSION} вопросов агенту за встречу`, code: "skip.limit", params: [MAX_PER_SESSION] };
  if (busy) {
    waiting?.resolve({ skipped: "пришёл вопрос новее", code: "skip.newer" });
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
async function ask({ question, speaker, context, model = "sonnet", extra = [], brief = "", domains = [] }) {
  const prompt = PROMPT.replace("{{question}}", question).replace("{{speaker}}", speaker).replace("{{context}}", context.join("\n"))
    .replace("{{meeting}}", brief ? `\n${brief}` : "");
  return claude(["--model", model, ...extra], prompt, model, domains);
}

// Уточнение владельца по ветке «вопрос → ответ». Есть сессия агента — продолжаем её, нет (была только
// карточка из банка) — начинаем новую с вопросом и карточкой в начале.
export async function followUp({ sessionId, question, speaker, cardText, answer, text, model = "sonnet", extra = [], dirs = [], brief = "", domains = [] }) {
  if (sessionId) {
    const prompt = EN
      ? `${P.name} follows up on the same question: «${text}»\nAnswer just as briefly (up to 80 words), with a source: a file path or a link.`
      : `${P.name} уточняет по этому же вопросу: «${text}»\nОтветь так же коротко (до 80 слов), с источником: путь к файлу или ссылка.`;
    return claude(["--model", model, "--resume", sessionId, ...dirs], prompt, model, domains);
  }
  const prompt = EN
    ? `Live call hint mode. ${P.name} (${P.role}) was asked a question and is following up.\n\n` +
      `Question (${speaker}): «${question}»\n` +
      (cardText ? `Hint from the card bank:\n${cardText}\n` : "") +
      (answer ? `Your previous answer:\n${answer}\n` : "") +
      (brief ? `\n${brief}` : "") +
      `\n${P.name}'s follow-up: «${text}»\n\n` +
      `Search precisely (Grep/Glob, then Read the relevant part); nothing in the project and materials — WebSearch, ` +
      `with no internal names or numbers in the query. Answer in English, up to 80 words, with a source: a file path or a link. ` +
      `Found nothing anywhere — «Not found: <what>».`
    :
    `Режим подсказки на живом звонке. ${P.nameDat} (${P.role}) задали вопрос, и ${P.g.he} уточняет.\n\n` +
    `Вопрос (${speaker}): «${question}»\n` +
    (cardText ? `Подсказка из банка карточек:\n${cardText}\n` : "") +
    (answer ? `Твой прошлый ответ:\n${answer}\n` : "") +
    (brief ? `\n${brief}` : "") +
    `\nУточнение ${P.nameGen}: «${text}»\n\n` +
    `Ищи точечно (Grep/Glob, затем Read нужного куска); нет в проекте и материалах — WebSearch, ` +
    `без внутренних имён и чисел в запросе. Ответ — до 80 слов, по-русски, с источником: путь к файлу или ссылка. ` +
    `Не нашёл нигде — «Не нашёл: <что>».`;
  return claude(["--model", model, ...extra], prompt, model, domains);
}

async function claude(args, prompt, model, domains = []) {
  const t0 = performance.now();
  const out = await run("claude", ["-p", ...args, "--output-format", "json", ...agentTools(domains)], prompt, { cwd: AGENT_DIR, timeoutMs: 180_000 });
  const d = JSON.parse(out);
  return { text: d.result?.trim() ?? "", ms: Math.round(performance.now() - t0), turns: d.num_turns, model, sessionId: d.session_id };
}
