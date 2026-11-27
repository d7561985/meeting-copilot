// Контекст встречи — что угодно: файлы (презентация, PDF, документ, картинка), пути на Mac, ссылки на страницы
// и просто текст — что знаешь о встрече, людях, цифрах. Поле «Добавить» различает их по виду строки.
// «Подготовить» — агент заранее читает материалы и проект и возвращает тему и вероятные вопросы
// с ответами. Вопросы становятся карточками встречи (M1…) для судьи, а сессия агента — «горячей»:
// следующие вопросы продолжают её копию (--resume --fork-session) и не читают всё заново.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_DIR, agentTools } from "./agent.js";
import { profile as P } from "./profile.js";
import { run } from "./router.js";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
// Ошибка для панели: код переводит панель (i18n.js), текст — для журнала.
const fail = (code, text, ...params) => Object.assign(new Error(text), { code, params });
const WARM_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    topic: { type: "string" },
    questions: {
      type: "array",
      maxItems: 8,
      items: {
        type: "object",
        properties: { question: { type: "string" }, answer: { type: "string" }, source: { type: "string" } },
        required: ["question", "answer", "source"],
      },
    },
    unreadable: { type: "array", items: { type: "string" } }, // ссылки и файлы, которые агент не смог открыть
  },
  required: ["topic", "questions"],
});

export class MeetingContext {
  constructor(dir) {
    this.dir = dir;
    this.files = []; // {name, path, text?}
    this.paths = []; // абсолютные пути к папкам и файлам на Mac
    this.links = []; // http(s)-ссылки — агент открывает их сам (WebFetch)
    this.notes = []; // просто текст: что знаешь о встрече
    this.people = []; // кто будет на встрече — модель достаёт из заметок; один человек — им подписываем чужие реплики
    this.meetPeople = []; // участники по плиткам Meet (без субтитров тоже)
    this.unreadable = [];
    this.state = "empty"; // empty | added | warming | ready | error
    this.topic = "";
    this.questions = [];
    this.sessionId = null;
    this.error = "";
    this.warmMs = 0;
    this.updatedAt = 0;
  }

  // Файл из панели. Презентацию и документ дополняем текстовой версией — её агент читает быстрее.
  addFile(name, buf) {
    const safe = basename(name).replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 120) || "file";
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, safe);
    writeFileSync(path, buf);
    const entry = { name: safe, path, text: extractText(path) };
    this.files.push(entry);
    this.markChanged();
    return entry;
  }

  // Путь к папке или файлу на этом Mac — агент получит к нему доступ на чтение.
  addPath(raw) {
    const p = normalizePath(raw);
    const home = homedir();
    if (p !== home && !p.startsWith(home + sep)) throw fail("err.ctx.outsideHome", "путь должен быть внутри домашней папки");
    if (!existsSync(p)) throw fail("err.ctx.noPath", `нет такого пути: ${p}`, p);
    if (!this.paths.includes(p)) this.paths.push(p);
    this.markChanged();
    return p;
  }

  // Что угодно из поля «Добавить». Вид строки — формат, не смысл: ссылка, путь, всё остальное — заметка.
  add(raw) {
    const s = String(raw ?? "").trim();
    if (!s) throw fail("err.ctx.empty", "пусто");
    const oneLine = !s.includes("\n");
    if (oneLine && /^https?:\/\/\S+$/i.test(s)) return { kind: "link", value: this.addLink(s) };
    if (oneLine && /^["'«]?(file:\/\/|~(\/|$)|\/)/i.test(s)) return { kind: "path", value: this.addPath(s) };
    return { kind: "note", value: this.addNote(s) };
  }

  addLink(raw) {
    const u = new URL(raw);
    if (!["http:", "https:"].includes(u.protocol)) throw fail("err.ctx.badLink", "ссылка должна начинаться с http:// или https://");
    if (!this.links.includes(u.href)) this.links.push(u.href);
    this.markChanged();
    return u.href;
  }

  addNote(text) {
    const t = String(text).trim().slice(0, 4000);
    this.notes.push(t);
    this.markChanged();
    return t;
  }

  // Убрать пункт: kind — files | paths | links | notes, index — номер в списке.
  remove(kind, index) {
    const list = { files: this.files, paths: this.paths, links: this.links, notes: this.notes }[kind];
    if (!list || !(index >= 0 && index < list.length)) throw fail("err.ctx.noItem", "такого пункта нет");
    list.splice(index, 1);
    this.markChanged();
    if (this.isEmpty()) this.state = "empty";
  }

  // Сайты ссылок, которые владелец сам добавил: только с них агенту можно открывать страницы целиком.
  webDomains() {
    return [...new Set(this.links.map((l) => new URL(l).hostname))];
  }

  // Все известные участники, кроме владельца: из Meet и из заметок.
  allPeople() {
    return [...new Set([...this.meetPeople, ...this.people])];
  }

  isEmpty() {
    return !this.files.length && !this.paths.length && !this.links.length && !this.notes.length;
  }

  // Материалы встречи текстом — для «Подготовить» и для вопросов агенту, пока сессия не прогрета
  // (в прогретой сессии они уже есть).
  brief({ always = false } = {}) {
    if (!always && this.state === "ready" && this.sessionId) return "";
    const en = P.lang === "en";
    const items = [
      ...this.files.map((f) => `- ${en ? "file" : "файл"} ${f.path}${f.text ? ` (${en ? "text" : "текст"}: ${f.text})` : ""}`),
      ...this.paths.map((p) => `- ${p}`),
      ...this.links.map((l) => `- ${en ? "link" : "ссылка"} ${l}`),
    ];
    return (
      (items.length ? `${en ? "Meeting materials" : "Материалы встречи"}:\n${items.join("\n")}\n` : "") +
      (this.notes.length ? `${en ? `What ${P.name} knows about the meeting` : `Что ${P.name} знает о встрече`}:\n${this.notes.map((n) => `- ${n}`).join("\n")}\n` : "")
    );
  }

  markChanged() {
    this.updatedAt = Date.now();
    if (this.state !== "warming") this.state = "added";
  }

  // Каталоги, к которым агенту нужен доступ: папка встречи и добавленные пути (файл — его папка).
  dirs() {
    const out = [];
    if (this.files.length) out.push(this.dir);
    for (const p of this.paths) out.push(statSync(p).isDirectory() ? p : resolve(p, ".."));
    return [...new Set(out)];
  }

  // Аргументы для любого вызова агента на этой встрече.
  agentArgs({ fresh = false } = {}) {
    const args = this.dirs().flatMap((d) => ["--add-dir", d]);
    if (!fresh && this.state === "ready" && this.sessionId) args.push("--resume", this.sessionId, "--fork-session");
    return args;
  }

  summary() {
    return {
      kind: "context",
      state: this.state,
      files: this.files.map((f) => f.name),
      paths: this.paths,
      links: this.links,
      notes: this.notes,
      people: this.allPeople(),
      unreadable: this.unreadable,
      topic: this.topic,
      questions: this.questions,
      warmMs: this.warmMs,
      error: this.error,
    };
  }

  // Карточки встречи для судьи: M1…Mn, в том же виде, что карточки банка.
  cards() {
    return Object.fromEntries(
      this.questions.map((q, i) => [`M${i + 1}`, { judge: `${q.question} — ${q.answer}`, full: P.lang === "en"
        ? `Answer: ${q.answer}\nSource: ${q.source}\n(meeting card, ${q.question})`
        : `Ответ: ${q.answer}\nИсточник: ${q.source}\n(карточка встречи, ${q.question})` }]),
    );
  }

  async warmUp({ model = "sonnet" } = {}) {
    if (this.isEmpty()) throw fail("err.ctx.nothing", "нечего готовить: добавь файл, ссылку, путь или заметку");
    this.state = "warming";
    this.error = "";
    const prompt = P.lang === "en"
      ? `${P.name} (${P.role} at ${P.company}) is about to start a meeting. Prepare so you can answer questions to ${P.ge.him} instantly later.\n\n` +
        `${this.brief({ always: true })}\n` +
        `1. Read the meeting materials: files and folders — Read (decks and documents have a .txt text version), meeting links — WebFetch.\n` +
        `2. Find related documents in the ${P.company} project (Grep/Glob) and read the relevant parts.\n` +
        `3. If likely questions need an external fact (market, companies, technologies, prices) — WebSearch; answer from the search results, ` +
        `pages can be opened only for the meeting's links. ` +
        `Never put internal names, numbers or titles into a search query — public terms only.\n` +
        `4. Return topic — what the meeting is about, two sentences; questions — up to 8 questions ${P.name} is most likely to be asked, ` +
        `each with answer — a direct one- or two-sentence answer with a number if there is one, and source — a file path or a link; ` +
        `unreadable — links and files that could not be opened.\n` +
        `Only what is in the materials, project files and found pages. Make nothing up. Write in English.`
      :
      `${P.name} (${P.role} ${P.company}) сейчас начнёт встречу. Подготовься, чтобы потом мгновенно отвечать на вопросы ${P.g.toHim}.\n\n` +
      `${this.brief({ always: true })}\n` +
      `1. Прочитай материалы встречи: файлы и папки — Read (у презентаций и документов есть текстовая версия .txt), ссылки встречи — WebFetch.\n` +
      `2. Найди в проекте ${P.company} связанные документы (Grep/Glob) — прочитай нужные куски.\n` +
      `3. Если для вероятных вопросов нужен внешний факт (рынок, компании, технологии, цены) — WebSearch; ответ — по выдаче поиска, ` +
      `открывать страницы можно только по ссылкам встречи. ` +
      `В поисковый запрос не вставляй внутренние имена, числа и названия — только общедоступное.\n` +
      `4. Верни topic — о чём встреча, две фразы; questions — до 8 вопросов, которые вероятнее всего зададут ${P.nameDat}, ` +
      `у каждого answer — прямой ответ одной-двумя фразами с числом, если есть, и source — путь к файлу или ссылка; ` +
      `unreadable — ссылки и файлы, которые не удалось открыть.\n` +
      `Только то, что есть в материалах, файлах проекта и найденных страницах. Ничего не выдумывай.`;
    const t0 = performance.now();
    try {
      const out = await run(
        "claude",
        ["-p", "--model", model, "--output-format", "json", "--json-schema", WARM_SCHEMA,
          ...agentTools(this.webDomains()), ...this.agentArgs({ fresh: true })],
        prompt,
        { cwd: AGENT_DIR, timeoutMs: 360_000 },
      );
      const d = JSON.parse(out);
      const so = d.structured_output ?? {};
      this.topic = so.topic ?? "";
      this.questions = (so.questions ?? []).slice(0, 8);
      this.unreadable = (so.unreadable ?? []).slice(0, 10);
      this.sessionId = d.session_id;
      this.warmMs = Math.round(performance.now() - t0);
      this.state = "ready";
    } catch (e) {
      this.state = "error";
      this.error = e.message.slice(0, 300);
    }
    return this.summary();
  }
}

// Путь в любом виде, как его вставят: ~/…, /Users/…, file:///Users/… (из адресной строки браузера,
// с %20 и русскими буквами), в кавычках — из «Скопировать как путь» в Finder.
export function normalizePath(raw) {
  let s = String(raw).trim().replace(/^["'«](.*)["'»]$/s, "$1").trim();
  if (/^file:\/\//i.test(s)) s = fileURLToPath(s.replace(/^file:\/\/localhost\//i, "file:///"));
  return resolve(s.replace(/^~(?=$|\/)/, homedir()));
}

// Текстовая версия рядом с файлом: .pptx — текст слайдов (unzip), .docx/.rtf/.doc — textutil.
// PDF, картинки, .md, .txt, .html агент читает сам.
function extractText(path) {
  const lower = path.toLowerCase();
  try {
    if (lower.endsWith(".pptx")) {
      const slides = execFileSync("unzip", ["-Z1", path]).toString("utf-8").split("\n")
        .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
      const text = slides.map((n, i) => {
        const xml = execFileSync("unzip", ["-p", path, n], { maxBuffer: 50 * 1024 * 1024 }).toString("utf-8");
        return `--- Слайд ${i + 1} ---\n` + xml.replace(/<\/a:p>/g, "\n").replace(/<[^>]+>/g, "").replace(/\n{3,}/g, "\n\n");
      }).join("\n");
      writeFileSync(`${path}.txt`, text);
      return `${path}.txt`;
    }
    if (/\.(docx|doc|rtf|odt)$/.test(lower)) {
      execFileSync("textutil", ["-convert", "txt", "-output", `${path}.txt`, path]);
      return `${path}.txt`;
    }
  } catch {
    /* текста нет — агент попробует прочитать сам файл */
  }
  return null;
}
