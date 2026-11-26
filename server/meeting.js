// Контекст встречи: файлы (презентация, PDF, документ), пути к папкам на Mac и заметки «о чём встреча».
// «Подготовить» — агент заранее читает материалы и проект и возвращает тему и вероятные вопросы
// с ответами. Вопросы становятся карточками встречи (M1…) для судьи, а сессия агента — «горячей»:
// следующие вопросы продолжают её копию (--resume --fork-session) и не читают всё заново.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_DIR } from "./agent.js";
import { profile as P } from "./profile.js";
import { run } from "./router.js";

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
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
  },
  required: ["topic", "questions"],
});

export class MeetingContext {
  constructor(dir) {
    this.dir = dir;
    this.files = []; // {name, path, text?}
    this.paths = []; // абсолютные пути к папкам и файлам на Mac
    this.notes = "";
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
    if (p !== home && !p.startsWith(home + sep)) throw new Error("путь должен быть внутри домашней папки");
    if (!existsSync(p)) throw new Error(`нет такого пути: ${p}`);
    if (!this.paths.includes(p)) this.paths.push(p);
    this.markChanged();
    return p;
  }

  setNotes(text) {
    this.notes = String(text ?? "").slice(0, 4000);
    this.markChanged();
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
      notes: this.notes,
      topic: this.topic,
      questions: this.questions,
      warmMs: this.warmMs,
      error: this.error,
    };
  }

  // Карточки встречи для судьи: M1…Mn, в том же виде, что карточки банка.
  cards() {
    return Object.fromEntries(
      this.questions.map((q, i) => [`M${i + 1}`, { judge: `${q.question} — ${q.answer}`, full: `Ответ: ${q.answer}\nИсточник: ${q.source}\n(карточка встречи, ${q.question})` }]),
    );
  }

  async warmUp({ model = "sonnet" } = {}) {
    if (!this.files.length && !this.paths.length && !this.notes.trim()) throw new Error("нечего готовить: добавь файл, путь или заметку");
    this.state = "warming";
    this.error = "";
    const list = [
      ...this.files.map((f) => `- ${f.path}${f.text ? ` (текст: ${f.text})` : ""}`),
      ...this.paths.map((p) => `- ${p}`),
    ].join("\n");
    const prompt =
      `${P.name} (${P.role} ${P.company}) сейчас начнёт встречу. Подготовься, чтобы потом мгновенно отвечать на вопросы ${P.g.toHim}.\n\n` +
      (list ? `Материалы встречи:\n${list}\n\n` : "") +
      (this.notes.trim() ? `О чём встреча, со слов ${P.nameGen}: ${this.notes.trim()}\n\n` : "") +
      `1. Прочитай материалы встречи (Read; у презентаций и документов есть текстовая версия .txt).\n` +
      `2. Найди в проекте ${P.company} связанные документы (Grep/Glob) — прочитай нужные куски.\n` +
      `3. Верни topic — о чём встреча, две фразы; questions — до 8 вопросов, которые вероятнее всего зададут ${P.nameDat}, ` +
      `у каждого answer — прямой ответ одной-двумя фразами с числом, если есть, и source — путь к файлу.\n` +
      `Только то, что есть в материалах и файлах проекта. Ничего не выдумывай.`;
    const t0 = performance.now();
    try {
      const out = await run(
        "claude",
        ["-p", "--model", model, "--output-format", "json", "--json-schema", WARM_SCHEMA,
          "--allowedTools", "Read,Grep,Glob,Skill", "--disallowedTools", "Edit,Write,Bash,NotebookEdit,WebFetch,WebSearch",
          ...this.agentArgs({ fresh: true })],
        prompt,
        { cwd: AGENT_DIR, timeoutMs: 360_000 },
      );
      const d = JSON.parse(out);
      const so = d.structured_output ?? {};
      this.topic = so.topic ?? "";
      this.questions = (so.questions ?? []).slice(0, 8);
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
