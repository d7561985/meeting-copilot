// Профиль владельца: кто ты, где твой агент, слова-подсказки Deepgram, банк карточек, тестовая запись.
// Всё личное — в profile/ (в .gitignore). В репозитории — profile.example/ с выдуманной компанией:
// на нём идут тесты и работает свежая копия, пока своего профиля нет. Другая папка — COPILOT_PROFILE=<путь>.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OWN = join(ROOT, "profile");
export const PROFILE_DIR = process.env.COPILOT_PROFILE
  ? resolve(ROOT, process.env.COPILOT_PROFILE)
  : existsSync(join(OWN, "profile.json")) ? OWN : join(ROOT, "profile.example");
// Свой профиль (не образец из репозитория) — туда можно сохранять то, что владелец меняет в панели.
export const OWN_PROFILE = PROFILE_DIR === OWN;

const raw = JSON.parse(readFileSync(join(PROFILE_DIR, "profile.json"), "utf-8"));
const need = (v, field) => {
  if (v === undefined || v === null || v === "") throw new Error(`${PROFILE_DIR}/profile.json: нет поля ${field}`);
  return v;
};
// Пути в профиле: ~/… — от домашней папки, относительные — от папки профиля.
const path = (p) => (p ? resolve(PROFILE_DIR, String(p).replace(/^~(?=$|\/)/, homedir())) : null);

// Язык системы: на Mac — первый из AppleLanguages (launchd не даёт LANG), иначе LANG / Intl.
function systemLang() {
  try {
    if (process.platform === "darwin") return execFileSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf-8" }).match(/"?([a-z]{2})/i)?.[1];
  } catch {
    /* дальше — LANG */
  }
  return process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
}

const o = need(raw.owner, "owner");
const she = o.gender === "f";
// Язык содержания: промпты судьи и агента, ответы агента, стенограмма. ru — если так в профиле или язык системы
// русский, иначе en. Язык панели — отдельно: язык браузера или ui_language.
const lang = String(raw.language || systemLang() || "en").toLowerCase().startsWith("ru") ? "ru" : "en";
const ru = lang === "ru";
export const profile = {
  lang,
  // Имя в падежах — для русских промптов: «вопрос к Анне», «спрашивают Анну». Для en — только name.
  name: need(o.name, "owner.name"), // кто? — Анна
  nameGen: ru ? need(o.name_gen, "owner.name_gen") : o.name, // чья реплика? — Анны
  nameDat: ru ? need(o.name_dat, "owner.name_dat") : o.name, // кому? — Анне
  nameAcc: ru ? need(o.name_acc, "owner.name_acc") : o.name, // кого спрашивают? — Анну
  g: she
    ? { he: "она", his: "её", him: "ей", toHim: "к ней", self: "сама", must: "она должна" }
    : { he: "он", his: "его", him: "ему", toHim: "к нему", self: "сам", must: "он должен" },
  ge: she ? { he: "she", his: "her", him: "her" } : { he: "he", his: "his", him: "him" },
  meetNames: (o.meet_names ?? []).map(String), // как владелец подписан в Meet — это не собеседник
  // Роль и компания владельца — из профиля; на встрече их заменяет главная папка проекта (setActiveProject):
  // в одной папке ты CTO Vini Studio, в другой — консультант. Без папки — снова из профиля.
  ownerRole: need(o.role, "owner.role"),
  ownerCompany: need(o.company, "owner.company"),
  defaultAgentName: raw.agent?.name || o.company,
  // Папка по умолчанию — с неё начинается каждая встреча. Необязательна: без неё встреча начинается «без проекта».
  agentDir: path(raw.agent?.dir),
  // Куда пишутся итоги встреч с этой папкой: путь внутри проекта ("docs/meetings"), своя папка ("~/notes")
  // или null — не писать. Старые профили без поля, но с after_meeting писали в docs/meetings — так и оставляем.
  agentNotes: raw.agent && "notes" in raw.agent ? raw.agent.notes : raw.after_meeting ? "docs/meetings" : null,
  maxAuto: Number(raw.agent?.max_auto_per_meeting ?? 12),
  agentAllow: raw.agent?.allow ?? [], // доп. права агенту, например "Bash(python3 scripts/kb.py:*)" — поиск по базе
  keyterms: raw.keyterms ?? [],
  cards: path(raw.cards),
  testAudio: path(raw.test_audio),
  // После встречи — передать стенограмму агенту в его базу. Куда — решает папка проекта (agent.notes, в панели —
  // «Итоги встречи»), что писать — встроенный промпт (after.js). В профиле всё необязательно: prompt — свой текст
  // вместо встроенного, allow — доп. права (Bash для скриптов базы), min_lines, model; after_meeting: false — выключить.
  afterMeeting: raw.after_meeting === false || raw.after_meeting?.auto === false
    ? null
    : {
        prompt: raw.after_meeting?.prompt || null,
        allow: raw.after_meeting?.allow ?? [],
        minLines: Number(raw.after_meeting?.min_lines ?? 20),
        auto: true,
        model: raw.after_meeting?.model ?? "sonnet",
      },
  uiLanguage: raw.ui_language || null, // язык панели вместо языка браузера: "ru" или "en"
  extensionId: raw.extension_id || null, // ID плагина, если загружен не из extension/ этого проекта
  replay: raw.replay?.file ? { file: path(raw.replay.file), from: raw.replay.from ?? "0:00", to: raw.replay.to ?? "999:00" } : null,
};

// Главный проект текущей встречи: {name, role} или null — встреча без проекта; undefined — ещё не выбран (тесты, запуск).
let active;
export function setActiveProject(p) {
  active = p ? { name: String(p.name), role: String(p.role) } : p;
}
const ownParticipants = (role, company) =>
  ru
    ? `${o.name} — ${role} ${company}. ${she ? "Её" : "Его"} реплики помечены «Я». Остальные — участники встречи.`
    : `${o.name} is ${role} at ${company}. ${she ? "Her" : "His"} lines are marked "Me". Everyone else is a meeting participant.`;
Object.defineProperties(profile, {
  role: { enumerable: true, get: () => active?.role || profile.ownerRole },
  company: { enumerable: true, get: () => active?.name || profile.ownerCompany },
  // Как агент подписан в панели и стенограмме: название главной папки; без папки — просто «Агент».
  agentName: { enumerable: true, get: () => (active === null ? (ru ? "Агент" : "Agent") : active?.name || profile.defaultAgentName) },
  // participants в профиле — твой текст для судьи, он сильнее; иначе — по роли в главной папке.
  participants: { enumerable: true, get: () => raw.participants || ownParticipants(profile.role, profile.company) },
});
