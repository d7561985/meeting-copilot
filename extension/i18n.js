// Язык панели: ui_language из профиля, иначе язык браузера (в плагине — язык интерфейса Chrome).
// Русский — если язык русский, иначе английский. Тексты от агента и карточки банка не переводим:
// они на языке профиля.
const DICT = {
  ru: {
    "live.off": "Не слушаю", "live.paused": "Пауза", "live.connecting": "Подключаюсь…", "live.active": "Слушаю", "live.idle": "Слушаю",
    "live.speaking": " · {0} говорит", "live.silence": " · тишина",
    "mute": "Пауза", "mute.title": "Пауза: звук не уходит в Deepgram и не оплачивается",
    "unmute": "Снять паузу", "unmute.title": "Снять паузу — снова слушать",
    "new": "Новая встреча", "new.title": "Новая встреча: новая стенограмма и чистый контекст",
    "new.again": "Нажми ещё раз — новая встреча",
    "new.hint": "Нажми «+» ещё раз — начнётся новая встреча: новая стенограмма, чистый контекст разговора",
    "seg": "Кого судить автоматически",
    "mode.manual": "Вручную", "mode.manual.title": "Судья молчит: только «↗» и «Спросить»",
    "mode.others": "Собеседники", "mode.others.title": "Судья разбирает реплики собеседников",
    "mode.all": "Все", "mode.all.title": "Судья разбирает и твои реплики",
    "empty.a": "Жду вопрос тебе",
    "empty.q": "Как только собеседник спросит тебя, здесь крупно появится ответ. Свой вопрос — в поле «{0}» внизу.",
    "toLatest": "Новый вопрос — показать ↓", "earlier": "Раньше на встрече", "transcript": "Стенограмма",
    "expand": "развернуть", "collapse": "свернуть",
    "ctx": "Контекст встречи", "close": "Закрыть",
    "drop": "Перетащи любые файлы — презентацию, PDF, документ, картинку — или <u>выбери</u>", "drop.aria": "Добавить файлы контекста",
    "add.ph": "Ссылка, путь к папке или файлу — или просто текст: о чём встреча, кто будет, цифры",
    "add.aria": "Добавить в контекст: ссылку, путь или текст", "add": "Добавить",
    "warm": "Подготовить", "warm.again": "Подготовить заново", "warm.busy": "Готовлю…", "clear": "очистить",
    "ask.ph": "Спросить {0}…", "ask.aria": "Вопрос агенту {0}", "ask": "Спросить", "agent": "агента",
    "conn.off": "сервер: нет связи", "download": "скачать .md",
    "ctx.label.empty": "Контекст: добавить материалы", "ctx.label.added": "Контекст: добавлено — подготовь",
    "ctx.label.warming": "Контекст: агент читает материалы…", "ctx.label.ready": "Контекст: {0} · {1} карточек",
    "ctx.label.readyNoTopic": "готов", "ctx.label.error": "Контекст: ошибка — открой",
    "ctx.state.empty": "пусто", "ctx.state.added": "добавлено — нажми «Подготовить»", "ctx.state.warming": "агент читает материалы…",
    "ctx.state.ready": "готов за {0} с", "ctx.state.error": "ошибка: {0}",
    "ctx.remove": "Убрать: {0}", "ctx.unreadable": "Не открылось: {0} — залей файлом",
    "file.fail": "Файл {0} не добавлен: {1}",
    "hist.title": "Встречи: история с названиями и стенограммами", "settings": "Настройки",
    "q.label": "Качество распознавания", "q.eco": "Эконом", "q.best": "Лучшее", "q.price": "≈ ${0} за час",
    "q.eco.desc": "Только русский. Без подсказок имён и терминов и без различения голосов: имена — только из субтитров и плиток Meet.",
    "q.best.desc": "Русский с английским вперемешку, подсказки имён и терминов, различение голосов собеседников.",
    "q.note": "Меняется сразу, даже посреди звонка. Цены Deepgram — промо, ноябрь 2026, оба канала: ты и собеседники.",
    "asks": " спрашивает тебя", "manualQ": " — вопрос вручную",
    "tag.meeting": "Встреча · {0}", "tag.bank": "Банк · {0}",
    "ms": "{0} мс", "sec": "{0} с", "now": "сейчас", "min": "{0} мин",
    "fact": "Факт: ", "source": "Источник: ",
    "noBank": "В банке ответа нет — нужна твоя позиция",
    "agent.failed": "{0} не ответил: {1}", "agent.searching": "{0} ищет ответ…", "agent.busy": "ищет…", "thinking": "думает…",
    "error": "Ошибка: ", "followup.ph": "Уточнить у {0}…", "followup.aria": "Уточнить по этому вопросу",
    "line.toAgent": "Спросить агента {0} об этой реплике", "line.toAgent.aria": "Спросить агента об этой реплике",
    "me": "Я", "meManual": "Я (вручную)", "speaker": "Собеседник", "speakerN": "Собеседник {0}", "everyone": "всем",
    "rename.title": "Кто это? Нажми и впиши имя — подпишутся и прошлые реплики этого голоса", "rename.ph": "Кто это?",
    "guess.title": "Имя угадано по смыслу разговора — нажми, чтобы поправить",
    "hist": "Встречи", "hist.lines": "реплик: {0}", "hist.filed": "в базе", "hist.current": "идёт сейчас", "hist.empty": "Пока нет встреч", "hist.untitled": "Встреча без названия",
    "end": "Завершить", "end.title": "Встреча закончилась: закрыть стенограмму и сразу записать итоги туда, что выбрано у встречи",
    "end.empty": "Сохранять нечего — в стенограмме ещё нет реплик",
    "end.ask": "Куда записать итоги?", "end.ask.sub": "Выбери в контексте встречи — запись начнётся сама", "end.ask.btn": "Выбрать",
    "ended.line": "Встреча закончена · {0}",
    "ended.off.profile": "Встреча закончена. Итоги выключены в профиле (after_meeting: false) — стенограмма сохранена",
    "ended.off.folder": "Встреча закончена. Итоги не пишутся — так выбрано в контексте встречи; стенограмма сохранена",
    "fl.title": "Закрываю встречу", "fl.title.sub": "придумываю название", "fl.agent": "Записываю итоги",
    "fl.done": "Итоги записаны", "fl.skipped": "Агент ничего не записал", "fl.error": "Итоги не записаны",
    "fl.start": "агент открывает стенограмму", "fl.eta": "{0} · обычно ~{1}", "fl.took": "за {0}",
    "fl.open": "Показать в Finder", "fl.retry": "Повторить", "fl.close": "Убрать", "fl.m": "{0} мин", "fl.s": "{0} с",
    "people": "Участники по заметкам: {0}", "people.one": "Участник по заметкам: {0} — его именем подписываю чужие реплики",
    "captions": "Имена: включи субтитры в Meet (клавиша c) — их видишь только ты",
    "reset.button": "Новая встреча · кнопка", "reset.panel": "Новая встреча · кнопка в панели",
    "reset.silence": "Новая встреча · звук после паузы больше 15 минут", "reset.replay": "Новая встреча · прогон записи",
    "reset.ended": "Новая встреча · звук после «Завершить»",
    "skip.limit": "лимит {0} вопросов агенту за встречу", "skip.limitReached": "Автоматические вопросы агенту на эту встречу кончились ({0}) — дальше спрашивай вручную: «↗» у реплики или поле внизу", "skip.newer": "пришёл вопрос новее", "skip.newMeeting": "новая встреча",
    "partial.title": "Распознаётся прямо сейчас — готовая реплика заменит эту строку",
    "log.waiting": "Слушаю. Как только кто-то заговорит, текст появится здесь по ходу речи.",
    "proj.label": "Где агент ищет ответы", "proj.main": "главная", "proj.more": "{0} +{1}",
    "proj.on": "Добавить во встречу: {0}", "proj.off": "Убрать из встречи: {0}", "proj.makeMain": "Сделать главной: {0}",
    "proj.none": "Без проекта", "proj.noneDesc": "Агент отвечает по материалам встречи и поиску в сети",
    "proj.add": "Папка…", "proj.add.title": "Выбрать папку проекта в окне Finder",
    "proj.picking": "Открыл окно выбора папки — если его не видно, оно за окном Chrome", "proj.missing": "нет такой папки",
    "proj.you": "Ты на встрече", "proj.notes": "Итоги встречи", "proj.notes.repo": "в репозитории проекта",
    "proj.notes.off": "не записываются", "proj.notes.disabled": "выключены в профиле (after_meeting)",
    "proj.edit": "изменить", "proj.save": "Сохранить", "proj.cancel": "отмена",
    "proj.role.ph": "Роль: CTO", "proj.name.ph": "Компания или проект",
    "proj.notes.inProject": "В папке проекта:", "proj.notes.folder": "В другой папке…", "proj.notes.none": "Не записывать",
    "proj.notes.unset": "ещё не выбрано, пока не пишутся", "proj.notes.choose": "выбрать",
    "proj.ask": "Куда писать итоги встреч, где главная папка «{0}»?",
    "proj.alsoReads": "Ещё читает: {0}", "proj.forget": "убрать из списка",
    "err.proj": "Папки: {0}", "err.proj.notDir": "нет такой папки: {0}", "err.proj.unknown": "такой папки нет в списке",
    "err.proj.badNotes": "так нельзя: {0} — нужен путь внутри проекта без «..» или папка целиком",
    "err.proj.isDefault": "папка по умолчанию задана в профиле (agent.dir), её не убрать",
    "err.proj.pick": "окно выбора папки не открылось: {0}", "err.proj.pickMac": "окно выбора папки есть только на Mac",
    "err.ctx": "Контекст: {0}", "err.ctx.empty": "пусто", "err.ctx.badLink": "ссылка должна начинаться с http:// или https://",
    "err.ctx.noItem": "такого пункта нет", "err.ctx.outsideHome": "путь должен быть внутри домашней папки",
    "err.ctx.noPath": "нет такого пути: {0}", "err.ctx.nothing": "нечего готовить: добавь файл, ссылку, путь или заметку",
    "err.noThread": "Уточнение: ветка не найдена — возможно, началась новая встреча",
    "err.noDeepgram": "Нет DEEPGRAM_API_KEY в .env — звук не распознаётся, показываю только громкость",
    "step.understood.fact": "Понял: нужен факт из проекта", "step.understood.card": "Понял: ответ есть в банке",
    "step.understood.manual": "Вопрос вручную", "step.noBank": "Готового ответа в банке нет",
    "step.skill": "Открыл скил {0}", "step.search": "Ищет в проекте: «{0}»", "step.read": "Читает {0}",
    "step.web": "Ищет в сети: «{0}»", "step.fetch": "Открывает {0}", "step.write": "Пишет ответ", "step.save": "Пишет {0}", "step.other": "{0}",
    "step.followup": "Уточняет", "eta": "обычно ~{0} с",
    "shot": "Скриншот", "shot.title": "Скриншот вкладки звонка — ляжет в стенограмму на эту секунду (⌘⇧S)",
    "shot.saved": "Скриншот в стенограмме · {0}", "shot.notListening": "Скриншот: сначала начни слушать вкладку звонка (иконка плагина)",
    "shot.notVisible": "Скриншот: вернись на вкладку звонка — снимается то, что на ней видно", "shot.failed": "Скриншот не вышел: {0}",
    "dl.html": "HTML", "dl.zip": "ZIP", "dl.html.title": "Стенограмма со скриншотами одним файлом — откроется в любом браузере",
    "dl.zip.title": "Архив: стенограмма .md и папка скриншотов", "hist.shots": "скриншотов: {0}",
    "ov.listening": "слушаю", "ov.paused": "пауза", "ov.q": "Вопрос тебе", "ov.answer": "Ответ", "ov.last": "последний: {0}",
    "ov.close": "Скрыть", "ov.drag": "Перетащи, чтобы подвинуть",
    "heard": "Услышал вопрос тебе · {0}: «{1}» — {2}. Отвечай сам.",
    "kind.opinion": "это мнение, искать нечего", "kind.action": "это просьба, факт не нужен", "kind.talk": "это реплика по ходу",
    "kind.fact": "агенту не отправлял",
    "ov.setting": "Оверлей поверх Meet", "ov.setting.desc": "Вопрос, шаги агента и ответ — прямо на странице звонка.",
  },
  en: {
    "live.off": "Not listening", "live.paused": "Paused", "live.connecting": "Connecting…", "live.active": "Listening", "live.idle": "Listening",
    "live.speaking": " · {0} is speaking", "live.silence": " · silence",
    "mute": "Pause", "mute.title": "Pause: audio is not sent to Deepgram and not billed",
    "unmute": "Resume", "unmute.title": "Resume listening",
    "new": "New meeting", "new.title": "New meeting: new transcript and clean context",
    "new.again": "Press again for a new meeting",
    "new.hint": "Press «+» again to start a new meeting: new transcript, clean conversation context",
    "seg": "Who the judge checks",
    "mode.manual": "Manual", "mode.manual.title": "The judge is silent: only «↗» and Ask",
    "mode.others": "Others", "mode.others.title": "The judge checks the others' lines",
    "mode.all": "All", "mode.all.title": "The judge checks your lines too",
    "empty.a": "Waiting for a question to you",
    "empty.q": "As soon as someone asks you, the answer shows up here in large type. Your own question goes into «{0}» below.",
    "toLatest": "New question — show ↓", "earlier": "Earlier in the meeting", "transcript": "Transcript",
    "expand": "expand", "collapse": "collapse",
    "ctx": "Meeting context", "close": "Close",
    "drop": "Drop any files — a deck, PDF, document, image — or <u>choose</u>", "drop.aria": "Add context files",
    "add.ph": "A link, a path to a folder or file — or just text: what the meeting is about, who's coming, numbers",
    "add.aria": "Add to context: a link, a path or text", "add": "Add",
    "warm": "Prepare", "warm.again": "Prepare again", "warm.busy": "Preparing…", "clear": "clear",
    "ask.ph": "Ask {0}…", "ask.aria": "Question to the agent {0}", "ask": "Ask", "agent": "the agent",
    "conn.off": "server: offline", "download": "download .md",
    "ctx.label.empty": "Context: add materials", "ctx.label.added": "Context: added — prepare",
    "ctx.label.warming": "Context: the agent is reading…", "ctx.label.ready": "Context: {0} · {1} cards",
    "ctx.label.readyNoTopic": "ready", "ctx.label.error": "Context: error — open",
    "ctx.state.empty": "empty", "ctx.state.added": "added — press Prepare", "ctx.state.warming": "the agent is reading the materials…",
    "ctx.state.ready": "ready in {0} s", "ctx.state.error": "error: {0}",
    "ctx.remove": "Remove: {0}", "ctx.unreadable": "Could not open: {0} — upload as a file",
    "file.fail": "File {0} not added: {1}",
    "hist.title": "Meetings: history with titles and transcripts", "settings": "Settings",
    "q.label": "Recognition quality", "q.eco": "Economy", "q.best": "Best", "q.price": "≈ ${0} per hour",
    "q.eco.desc": "One language only. No name and term hints, no telling voices apart: names come only from Meet captions and tiles.",
    "q.best.desc": "Your language mixed with English, name and term hints, telling the other speakers' voices apart.",
    "q.note": "Applies right away, even mid-call. Deepgram promo prices, November 2026, both channels: you and the others.",
    "asks": " asks you", "manualQ": " — asked manually",
    "tag.meeting": "Meeting · {0}", "tag.bank": "Bank · {0}",
    "ms": "{0} ms", "sec": "{0} s", "now": "now", "min": "{0} min",
    "fact": "Fact: ", "source": "Source: ",
    "noBank": "No answer in the bank — your position is needed",
    "agent.failed": "{0} did not answer: {1}", "agent.searching": "{0} is looking for an answer…", "agent.busy": "searching…", "thinking": "thinking…",
    "error": "Error: ", "followup.ph": "Ask {0} more…", "followup.aria": "Follow up on this question",
    "line.toAgent": "Ask the agent {0} about this line", "line.toAgent.aria": "Ask the agent about this line",
    "me": "Me", "meManual": "Me (manual)", "speaker": "Speaker", "speakerN": "Speaker {0}", "everyone": "everyone",
    "rename.title": "Who is this? Click and type a name — earlier lines of this voice get it too", "rename.ph": "Who is this?",
    "guess.title": "Name guessed from the conversation — click to correct",
    "hist": "Meetings", "hist.lines": "{0} lines", "hist.filed": "in the base", "hist.current": "in progress", "hist.empty": "No meetings yet", "hist.untitled": "Untitled meeting",
    "end": "End", "end.title": "The meeting is over: close the transcript and write the notes where the meeting's folder says, right now",
    "end.empty": "Nothing to save — the transcript has no lines yet",
    "end.ask": "Where should the notes go?", "end.ask.sub": "Choose in the meeting context — writing starts by itself", "end.ask.btn": "Choose",
    "ended.line": "Meeting ended · {0}",
    "ended.off.profile": "Meeting ended. Notes are off in the profile (after_meeting: false) — the transcript is saved",
    "ended.off.folder": "Meeting ended. Notes are off — set in the meeting context; the transcript is saved",
    "fl.title": "Closing the meeting", "fl.title.sub": "picking a title", "fl.agent": "Writing the notes",
    "fl.done": "Notes written", "fl.skipped": "The agent wrote nothing", "fl.error": "Notes not written",
    "fl.start": "the agent is opening the transcript", "fl.eta": "{0} · usually ~{1}", "fl.took": "in {0}",
    "fl.open": "Show in Finder", "fl.retry": "Retry", "fl.close": "Dismiss", "fl.m": "{0} min", "fl.s": "{0} s",
    "people": "Participants from notes: {0}", "people.one": "Participant from notes: {0} — other people's lines get this name",
    "captions": "Names: turn on captions in Meet (key c) — only you see them",
    "reset.button": "New meeting · button", "reset.panel": "New meeting · panel button",
    "reset.silence": "New meeting · audio after more than 15 minutes of silence", "reset.replay": "New meeting · transcript replay",
    "reset.ended": "New meeting · audio after «End»",
    "skip.limit": "limit of {0} agent questions per meeting", "skip.limitReached": "Automatic agent questions for this meeting are used up ({0}) — ask manually from now on: «↗» on a line or the field below", "skip.newer": "a newer question came in", "skip.newMeeting": "new meeting",
    "partial.title": "Being recognized right now — the finished line will replace it",
    "log.waiting": "Listening. As soon as someone speaks, the text shows up here as they talk.",
    "proj.label": "Where the agent looks for answers", "proj.main": "main", "proj.more": "{0} +{1}",
    "proj.on": "Add to the meeting: {0}", "proj.off": "Remove from the meeting: {0}", "proj.makeMain": "Make main: {0}",
    "proj.none": "No project", "proj.noneDesc": "The agent answers from the meeting materials and a web search",
    "proj.add": "Folder…", "proj.add.title": "Pick a project folder in Finder",
    "proj.picking": "Opened the folder picker — if you can't see it, it's behind the Chrome window", "proj.missing": "folder not found",
    "proj.you": "You at the meeting", "proj.notes": "Meeting notes", "proj.notes.repo": "in the project repository",
    "proj.notes.off": "not written", "proj.notes.disabled": "turned off in the profile (after_meeting)",
    "proj.edit": "edit", "proj.save": "Save", "proj.cancel": "cancel",
    "proj.role.ph": "Role: CTO", "proj.name.ph": "Company or project",
    "proj.notes.inProject": "In the project folder:", "proj.notes.folder": "In another folder…", "proj.notes.none": "Don't write",
    "proj.notes.unset": "not chosen yet, not written for now", "proj.notes.choose": "choose",
    "proj.ask": "Where should notes go for meetings with «{0}» as the main folder?",
    "proj.alsoReads": "Also reads: {0}", "proj.forget": "remove from the list",
    "err.proj": "Folders: {0}", "err.proj.notDir": "no such folder: {0}", "err.proj.unknown": "this folder is not in the list",
    "err.proj.badNotes": "not allowed: {0} — use a path inside the project without «..» or a whole folder",
    "err.proj.isDefault": "the default folder is set in the profile (agent.dir) and can't be removed",
    "err.proj.pick": "the folder picker didn't open: {0}", "err.proj.pickMac": "the folder picker is Mac-only",
    "err.ctx": "Context: {0}", "err.ctx.empty": "nothing to add", "err.ctx.badLink": "a link must start with http:// or https://",
    "err.ctx.noItem": "no such item", "err.ctx.outsideHome": "the path must be inside your home folder",
    "err.ctx.noPath": "no such path: {0}", "err.ctx.nothing": "nothing to prepare: add a file, link, path or note",
    "err.noThread": "Follow-up: thread not found — a new meeting may have started",
    "err.noDeepgram": "No DEEPGRAM_API_KEY in .env — audio is not transcribed, showing levels only",
    "step.understood.fact": "Understood: needs a fact from the project", "step.understood.card": "Understood: the bank has the answer",
    "step.understood.manual": "Asked manually", "step.noBank": "No ready answer in the bank",
    "step.skill": "Opened the {0} skill", "step.search": "Searching the project: «{0}»", "step.read": "Reading {0}",
    "step.web": "Searching the web: «{0}»", "step.fetch": "Opening {0}", "step.write": "Writing the answer", "step.save": "Writing {0}", "step.other": "{0}",
    "step.followup": "Following up", "eta": "usually ~{0} s",
    "shot": "Screenshot", "shot.title": "Screenshot of the call tab — goes into the transcript at this second (⌘⇧S)",
    "shot.saved": "Screenshot in the transcript · {0}", "shot.notListening": "Screenshot: start listening to the call tab first (the extension icon)",
    "shot.notVisible": "Screenshot: switch back to the call tab — what's visible on it gets captured", "shot.failed": "Screenshot failed: {0}",
    "dl.html": "HTML", "dl.zip": "ZIP", "dl.html.title": "Transcript with screenshots in one file — opens in any browser",
    "dl.zip.title": "Archive: the .md transcript and the screenshots folder", "hist.shots": "{0} screenshots",
    "ov.listening": "listening", "ov.paused": "paused", "ov.q": "Question to you", "ov.answer": "Answer", "ov.last": "last: {0}",
    "ov.close": "Hide", "ov.drag": "Drag to move",
    "heard": "Heard a question to you · {0}: «{1}» — {2}. Answer yourself.",
    "kind.opinion": "it's an opinion, nothing to look up", "kind.action": "it's a request, no fact needed", "kind.talk": "it's small talk",
    "kind.fact": "not sent to the agent",
    "ov.setting": "Overlay over Meet", "ov.setting.desc": "The question, the agent's steps and the answer — right on the call page.",
  },
};

const pick = (lang) => (String(lang || "").toLowerCase().startsWith("ru") ? "ru" : "en");
const UI_KEY = "copilot.uiLang"; // ui_language из профиля, запомненный в браузере
const saved = () => {
  try {
    return localStorage.getItem(UI_KEY);
  } catch {
    return null;
  }
};
let LANG = pick(saved() || globalThis.chrome?.i18n?.getUILanguage?.() || navigator.language);

function tr(key, ...args) {
  const s = DICT[LANG][key] ?? DICT.ru[key] ?? key;
  return s.replace(/\{(\d)\}/g, (_, i) => args[i] ?? "");
}

// Статичный текст страницы: data-i18n — текст, data-i18n-html — разметка из словаря,
// data-i18n-ph / -title / -aria — подсказки.
function applyI18n(root = document) {
  document.documentElement.lang = LANG;
  for (const e of root.querySelectorAll("[data-i18n]")) e.textContent = tr(e.dataset.i18n);
  for (const e of root.querySelectorAll("[data-i18n-html]")) e.innerHTML = tr(e.dataset.i18nHtml); // только строки словаря
  for (const e of root.querySelectorAll("[data-i18n-ph]")) e.placeholder = tr(e.dataset.i18nPh);
  for (const e of root.querySelectorAll("[data-i18n-title]")) e.title = tr(e.dataset.i18nTitle);
  for (const e of root.querySelectorAll("[data-i18n-aria]")) e.setAttribute("aria-label", tr(e.dataset.i18nAria));
  document.documentElement.style.setProperty("--t-expand", JSON.stringify(tr("expand")));
  document.documentElement.style.setProperty("--t-collapse", JSON.stringify(tr("collapse")));
}

// ui_language из профиля (null — по браузеру). Запоминаем в браузере; true — язык сменился, панель перезагрузить.
// Не вышло запомнить — false: иначе перезагрузка повторялась бы по кругу.
function setUiOverride(lang) {
  const want = lang ? pick(lang) : null;
  if (want === saved()) return false;
  try {
    if (want) localStorage.setItem(UI_KEY, want);
    else localStorage.removeItem(UI_KEY);
  } catch {
    return false;
  }
  return pick(want || globalThis.chrome?.i18n?.getUILanguage?.() || navigator.language) !== LANG;
}

// Подпись говорящего от сервера — на языке профиля («Я», «Собеседник 2», «Me», «Speaker 2») — на язык панели.
function whoLabel(who) {
  let m;
  if (/^(Я|Me)$/.test(who)) return tr("me");
  if (/^(Я \(вручную\)|Me \(manual\))$/.test(who)) return tr("meManual");
  if ((m = who.match(/^(?:Собеседник|Speaker) (\d+)$/))) return tr("speakerN", m[1]);
  if (/^(Собеседник|Speaker)$/.test(who)) return tr("speaker");
  if (/^(всем|everyone)$/.test(who)) return tr("everyone");
  return who;
}
