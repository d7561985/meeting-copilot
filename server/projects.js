// Папки проектов, по которым агент отвечает на встрече. Список запоминается в projects.json (рядом со своим
// профилем), выбор — на каждую встречу: новая начинается с папки по умолчанию (agent.dir в профиле), если она есть.
// Первая выбранная — главная: агент запускается в ней (её CLAUDE.md, скилы, настройки), остальные он читает
// (--add-dir). У каждой папки — кто ты на встрече (роль и название) и куда агент пишет итоги встречи:
// относительный путь — внутри папки проекта (в репозиторий), абсолютный — любая папка в доме, null — не писать.
// Папка по умолчанию берёт это из профиля (agent.notes); новую папку панель сразу спрашивает, куда итоги,
// и пока не выбрано (chosen: false) — итоги не пишутся. У встречи без проекта — своя настройка: папка или не писать.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, sep } from "node:path";
import { profile as P } from "./profile.js";

const fail = (code, text, ...params) => Object.assign(new Error(text), { code, params });
const insideHome = (p) => p === homedir() || p.startsWith(homedir() + sep);
// Путь для показа: /Users/x/projects/a → ~/projects/a.
export const tilde = (p) => (p && insideHome(p) ? `~${p.slice(homedir().length)}` : p);
const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// Папка, которую владелец выбрал: только каталог внутри домашней папки.
export function checkFolder(raw) {
  const p = normalize(String(raw ?? "").trim()).replace(/\/+$/, "") || "/";
  if (!isAbsolute(p) || !insideHome(p)) throw fail("err.ctx.outsideHome", "путь должен быть внутри домашней папки");
  if (!isDir(p)) throw fail("err.proj.notDir", `нет такой папки: ${p}`, tilde(p));
  return p;
}

// Куда писать итоги: null — не писать; относительный путь — внутри папки проекта, без «..»; абсолютный — в доме.
export function checkNotes(raw, { relative = true } = {}) {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const s = String(raw).trim().replace(/^~(?=$|\/)/, homedir());
  if (isAbsolute(s)) {
    const p = normalize(s).replace(/\/+$/, "");
    if (!insideHome(p)) throw fail("err.ctx.outsideHome", "путь должен быть внутри домашней папки");
    return p;
  }
  const rel = normalize(s).replace(/^\.\/|\/+$/g, "");
  if (!relative || !rel || rel === "." || rel.split("/").includes("..")) throw fail("err.proj.badNotes", `так нельзя: ${s}`, s);
  return rel;
}

export class Projects {
  // file — где хранить список; null — только в памяти (тесты, образец профиля).
  constructor(file = null) {
    this.file = file;
    const saved = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf-8")) : {};
    this.list = (saved.folders ?? []).filter((f) => f?.dir).map((f) => ({
      dir: f.dir, name: clip(f.name, 60) || basename(f.dir), role: clip(f.role, 60) || P.ownerRole, notes: f.notes ?? null,
      chosen: f.chosen !== false,
    }));
    this.noneNotes = saved.none?.notes ?? null;
    // Папка по умолчанию из профиля всегда в списке и первой; куда итоги — agent.notes из профиля.
    if (P.agentDir && !this.find(P.agentDir)) {
      let notes = null;
      try {
        notes = checkNotes(P.agentNotes);
      } catch (e) {
        console.log(`[status] agent.notes в профиле: ${e.message} — итоги для папки по умолчанию не пишутся`);
      }
      this.list.unshift({ dir: P.agentDir, name: P.defaultAgentName, role: P.ownerRole, notes, chosen: true });
    }
  }

  find(dir) {
    return this.list.find((f) => f.dir === dir) ?? null;
  }

  // С чего начинается встреча: папка по умолчанию, если она есть на диске; иначе — без проекта.
  initial() {
    return P.agentDir && isDir(P.agentDir) ? [P.agentDir] : [];
  }

  // Новая папка из Finder: роль — из профиля; куда итоги — ещё не выбрано: панель спросит, а пока не пишем.
  add(raw) {
    const dir = checkFolder(raw);
    if (!this.find(dir)) {
      this.list.push({ dir, name: basename(dir), role: P.ownerRole, notes: null, chosen: false });
      this.save();
    }
    return dir;
  }

  // Правка из панели: name и role — кто ты на встрече с этой папкой; notes — куда итоги.
  edit(dir, { name, role, notes } = {}) {
    const f = this.find(dir);
    if (!f) throw fail("err.proj.unknown", "такой папки нет в списке");
    if (name !== undefined) f.name = clip(name, 60) || f.name;
    if (role !== undefined) f.role = clip(role, 60) || f.role;
    if (notes !== undefined) (f.notes = checkNotes(notes)), (f.chosen = true);
    this.save();
    return f;
  }

  setNoneNotes(notes) {
    this.noneNotes = checkNotes(notes, { relative: false });
    this.save();
  }

  // Убрать из списка. Папку по умолчанию — нельзя: она из профиля.
  forget(dir) {
    if (dir === P.agentDir) throw fail("err.proj.isDefault", "папка по умолчанию задана в профиле (agent.dir)");
    this.list = this.list.filter((f) => f.dir !== dir);
    this.save();
  }

  // Полный путь, куда пишутся итоги: у папки проекта — её настройка, у встречи без проекта — своя.
  notesAbs(entry) {
    const n = entry ? entry.notes : this.noneNotes;
    if (!n) return null;
    return isAbsolute(n) ? n : join(entry.dir, n);
  }

  // Для панели: весь список, что выбрано на встрече и куда пойдут итоги.
  view(selected = []) {
    return {
      list: this.list.map((f) => ({
        dir: f.dir, short: tilde(f.dir), name: f.name, role: f.role, notes: f.notes, notesAbs: tilde(this.notesAbs(f)),
        inProject: Boolean(f.notes) && !isAbsolute(f.notes), chosen: f.chosen, isDefault: f.dir === P.agentDir, missing: !isDir(f.dir),
      })),
      selected,
      none: { notes: this.noneNotes, notesAbs: tilde(this.noneNotes) },
      afterMeeting: Boolean(P.afterMeeting),
    };
  }

  save() {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const folders = this.list.map(({ dir, name, role, notes, chosen }) => ({ dir, name, role, notes, ...(chosen ? {} : { chosen: false }) }));
    writeFileSync(this.file, `${JSON.stringify({ folders, none: { notes: this.noneNotes } }, null, 2)}\n`);
  }
}
