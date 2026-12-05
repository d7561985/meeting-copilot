// Контекст встречи — что угодно: файлы (презентация, PDF, документ, картинка), пути на Mac, ссылки на страницы
// и просто текст — что знаешь о встрече, людях, цифрах. Поле «Добавить» различает их по виду строки.
// «Подготовить» — агент заранее читает материалы и проект и возвращает тему и вероятные вопросы
// с ответами. Вопросы становятся карточками встречи (M1…) для судьи, а сессия агента — «горячей»:
// следующие вопросы продолжают её копию (--resume --fork-session) и не читают всё заново.
// Папки проектов встречи (projects.js): первая — главная, агент работает в ней; остальные читает. Без папок —
// агент работает в папке встречи и отвечает по материалам и поиску в сети. Сменил папки — подготовку заново.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { agentEnv, agentTools } from "./agent.js";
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

// Граница встречи для MeetingContext.carriesOver: реплика или закрытие встречи кнопкой «Завершить» (ended).
// Выбор места для итогов после «Завершить» меняет контекст уже после последней реплики — он для закрытой
// встречи, следующей не достаётся.
export const meetingEdge = (ev) => ev.kind === "line" || ev.kind === "ended";

export class MeetingContext {
  // store — список папок проектов (Projects); без него — папка по умолчанию из профиля, если она есть.
  constructor(dir, store = null) {
    this.dir = dir;
    this.store = store;
    this.projects = store ? store.initial() : P.agentDir && existsSync(P.agentDir) ? [P.agentDir] : [];
    this.gen = 0; // меняется со сменой папок: подготовка, начатая со старыми папками, не применяется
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

  // Папки проектов на эту встречу: первая — главная. Только известные списку и существующие.
  // Сменились — «горячая» сессия и карточки встречи больше не про то: готовить заново.
  setProjects(dirs) {
    const known = (d) => (this.store ? this.store.find(d) : true) && existsSync(d) && statSync(d).isDirectory();
    const next = [...new Set((Array.isArray(dirs) ? dirs : []).map(String))].filter(known).slice(0, 8);
    if (next.join("\n") === this.projects.join("\n")) return false;
    this.projects = next;
    this.gen += 1;
    this.sessionId = null;
    this.topic = "";
    this.questions = [];
    this.unreadable = [];
    this.error = "";
    this.state = this.isEmpty() ? "empty" : "added";
    this.updatedAt = Date.now();
    return true;
  }

  // Главная папка: {dir, name, role, notes} или null — встреча без проекта.
  main() {
    const d = this.projects[0];
    if (!d) return null;
    return this.store?.find(d) ?? { dir: d, name: P.defaultAgentName, role: P.ownerRole, notes: null };
  }

  // Где запускать агента: главная папка; без проекта — папка встречи (там же её файлы).
  cwd() {
    if (this.projects[0]) return this.projects[0];
    mkdirSync(this.dir, { recursive: true });
    return this.dir;
  }

  // Куда после встречи пишутся итоги и где запускать агента для этого. notes null — не писать.
  notesTarget() {
    const main = this.main();
    const notes = this.store ? this.store.notesAbs(main) : null;
    return { notes, cwd: main ? main.dir : notes, project: main?.name ?? null };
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

  // Достаётся ли этот контекст новой встрече: да, если его трогали после конца прошлой (meetingEdge) —
  // любым путём, которым меняется updatedAt (материалы, выбор папок). Иначе новая встреча — с папки по умолчанию.
  // Раньше смотрели только на материалы — и выбор папок перед встречей без материалов терялся на её старте.
  carriesOver(lastEdgeAt) {
    return this.updatedAt > lastEdgeAt;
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
      (this.notes.length ? `${en ? `What ${P.name} knows about the meeting` : `Что ${P.name} знает о встрече`}:\n${this.notes.map((n) => `- ${n}`).join("\n")}\n` : "") +
      this.projectsNote()
    );
  }

  // Про папки — только когда это не обычный случай «одна главная папка»: без проекта или несколько папок.
  projectsNote() {
    const en = P.lang === "en";
    if (!this.projects.length) {
      return en
        ? "There is no project folder for this meeting: answer from the meeting materials and a web search.\n"
        : "Папки проекта на этой встрече нет: отвечай по материалам встречи и поиску в сети.\n";
    }
    if (this.projects.length === 1) return "";
    const name = (d) => this.store?.find(d)?.name ?? basename(d);
    const others = this.projects.slice(1).map((d) => `- ${name(d)}: ${d}`).join("\n");
    return en
      ? `Project folders: the main one is ${name(this.projects[0])} (the current folder); also search these:\n${others}\n`
      : `Папки проектов: главная — ${name(this.projects[0])} (текущая папка); ищи и в этих:\n${others}\n`;
  }

  markChanged() {
    this.updatedAt = Date.now();
    if (this.state !== "warming") this.state = "added";
  }

  // Каталоги, к которым агенту нужен доступ: остальные папки проектов, папка встречи и добавленные пути
  // (файл — его папка). Главная папка — рабочая, её не добавляем.
  dirs() {
    const out = [...this.projects.slice(1)];
    if (this.files.length) out.push(this.dir);
    for (const p of this.paths) out.push(statSync(p).isDirectory() ? p : resolve(p, ".."));
    const cwd = this.projects[0] ?? this.dir;
    return [...new Set(out)].filter((d) => d !== cwd);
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
      projects: this.projects,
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
        (this.projects.length ? `2. Find related documents in the ${P.company} project (Grep/Glob) and read the relevant parts.\n` : `2. There is no project folder for this meeting — skip.\n`) +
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
      (this.projects.length ? `2. Найди в проекте ${P.company} связанные документы (Grep/Glob) — прочитай нужные куски.\n` : `2. Папки проекта на этой встрече нет — пропусти.\n`) +
      `3. Если для вероятных вопросов нужен внешний факт (рынок, компании, технологии, цены) — WebSearch; ответ — по выдаче поиска, ` +
      `открывать страницы можно только по ссылкам встречи. ` +
      `В поисковый запрос не вставляй внутренние имена, числа и названия — только общедоступное.\n` +
      `4. Верни topic — о чём встреча, две фразы; questions — до 8 вопросов, которые вероятнее всего зададут ${P.nameDat}, ` +
      `у каждого answer — прямой ответ одной-двумя фразами с числом, если есть, и source — путь к файлу или ссылка; ` +
      `unreadable — ссылки и файлы, которые не удалось открыть.\n` +
      `Только то, что есть в материалах, файлах проекта и найденных страницах. Ничего не выдумывай.`;
    const t0 = performance.now();
    const gen = this.gen;
    try {
      const out = await run(
        "claude",
        ["-p", "--model", model, "--output-format", "json", "--json-schema", WARM_SCHEMA,
          ...agentTools(this.webDomains()), ...this.agentArgs({ fresh: true })],
        prompt,
        { cwd: this.cwd(), timeoutMs: 360_000, env: agentEnv() },
      );
      if (gen !== this.gen) return this.summary(); // пока готовили, сменили папки — результат не про них
      const d = JSON.parse(out);
      const so = d.structured_output ?? {};
      this.topic = so.topic ?? "";
      this.questions = (so.questions ?? []).slice(0, 8);
      this.unreadable = (so.unreadable ?? []).slice(0, 10);
      this.sessionId = d.session_id;
      this.warmMs = Math.round(performance.now() - t0);
      this.state = "ready";
    } catch (e) {
      if (gen !== this.gen) return this.summary();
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
