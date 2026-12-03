// Боковая панель, вариант A «Тихий фокус»: текущий вопрос тебе — крупно, с ответом за секунду;
// раньше на встрече, стенограмма и контекст — ниже и спокойнее. Ключей и логики судьи здесь нет:
// всё приходит с локального сервера по WebSocket, сюда — только показ и твои команды.
// В плагине — сервер на 8787; панель со страницы сервера (/panel) — тот сервер, что её отдал (PORT=… для проверки).
const HOST = location.protocol.startsWith("http") ? location.host : "127.0.0.1:8787";
const SERVER = `ws://${HOST}/ui`;
const HTTP = `http://${HOST}`;
const $ = (id) => document.getElementById(id);
let ws = null;
let AGENT = LANG === "ru" ? "Агент" : "Agent"; // имя агента из профиля — сервер присылает его первым при подключении

const state = {
  threads: new Map(), // id → {id, who, question, manual, cardId, card, decision, at, agent, chat[]}
  order: [], // id веток по времени
  current: null, // какую ветку показываем крупно
  pinned: false, // ты сам выбрал ветку из «раньше» — новые не перебивают
  lines: 0,
  lastThem: { who: "", at: 0 },
  live: { listening: false },
  muted: false,
  ended: false, // встреча закрыта кнопкой «Завершить» — кнопку прячем до новой встречи
};

// ---------- Связь с сервером ----------
function connect() {
  ws = new WebSocket(SERVER);
  ws.onopen = () => {
    setConn(true);
    resetView(); // сервер сразу пришлёт события текущей встречи
    if (globalThis.chrome?.runtime?.getManifest) {
      fetch(`${HTTP}/ext-log`, { method: "POST", body: `[панель] открыта, версия ${chrome.runtime.getManifest().version}` }).catch(() => {});
    }
  };
  ws.onclose = () => {
    setConn(false);
    setTimeout(connect, 2000);
  };
  ws.onmessage = (m) => render(JSON.parse(m.data));
}
const send = (msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg));

function setConn(on) {
  $("conn").textContent = on ? "" : tr("conn.off");
  $("conn").classList.toggle("off", !on);
}

function render(ev) {
  switch (ev.kind) {
    case "profile": return applyProfile(ev);
    case "live": return renderLive(ev);
    case "mode": return renderMode(ev.mode);
    case "quality": return renderQuality(ev);
    case "context": return renderContext(ev);
    case "status": return;
    case "error": addLine("!", errText(ev), "err"); return flashHint(errText(ev));
    case "reset": resetView(); return addLine("—", ev.reason ? tr(`reset.${ev.reason}`) : ev.text, "sys");
    case "end": return onEnd(ev);
    case "ended": return onEnded(ev);
    case "line": return onLine(ev);
    case "partial": return onPartial(ev);
    case "card": return onCard(ev);
    case "agent": return onAgent(ev);
    case "followup": return onFollowup(ev);
    case "addressee": return onAddressee(ev);
    case "rename": return onRename(ev);
    case "filed": return onFiled(ev);
    case "folder-ask": return onFolderAsk(ev);
    case "progress": return onProgress(ev);
    case "shot": return onShot(ev);
    case "heard": return flashHint(tr("heard", whoLabel(ev.who), ev.question.length > 90 ? `${ev.question.slice(0, 90)}…` : ev.question, tr(`kind.${ev.type}`)));
  }
}

// Ошибка от сервера: код — переводим, иначе текст как есть. Ошибки контекста — с приставкой «Контекст:».
function errText(ev) {
  if (!ev.code) return ev.text;
  const msg = tr(ev.code, ...(ev.params ?? []));
  if (ev.code.startsWith("err.proj")) return tr("err.proj", msg);
  return ev.code.startsWith("err.ctx") && ev.code !== "err.ctx" ? tr("err.ctx", msg) : msg;
}

// ---------- Элементы ----------
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// Карточка банка, встречи или ответ агента → «ответ крупно», основания, факт.
// Форматы: «- Ответ: …», «1. …», «- Факт: …», «Источник: …», «Почему: - …», жирный **…** от агента.
function parseAnswer(text = "") {
  const out = { answer: "", bullets: [], fact: "", source: "", warn: "" };
  const rest = [];
  const lines = text.split("\n").map((l) => l.replace(/\*\*/g, "").trim()).filter(Boolean);
  const noBankAnswer = lines.some((l) => /^(Ответа нет — твоя позиция|No answer — your position)/.test(l));
  for (const l of lines) {
    let m;
    if ((m = l.match(/^-?\s*(?:Ответ|Сказать|Answer|Say)[^:]{0,20}:\s*(.+)$/i)) && !out.answer) out.answer = m[1];
    else if ((m = l.match(/^-?\s*(?:Факт|Fact):\s*(.+)$/i))) out.fact = m[1];
    else if ((m = l.match(/^-?\s*(?:Источник|Source):\s*(.+)$/i))) out.source = m[1];
    else if ((m = l.match(/^-?\s*⚠\s*(.+)$/))) out.warn = m[1];
    else if (/^-?\s*(Основания|Почему|Reasons|Why)[^:]*:?\s*$/i.test(l) || /^\((карточка встречи|meeting card)/.test(l) || /^(Ответа нет|No answer)/.test(l)) continue;
    else if ((m = l.match(/^(?:\d+[.)]|[-•])\s+(.+)$/))) out.bullets.push(m[1]);
    else rest.push(l);
  }
  if (noBankAnswer) {
    out.answer = tr("noBank");
    out.bullets.unshift(...rest);
  } else {
    if (!out.answer) out.answer = rest.shift() ?? "";
    out.bullets.push(...rest);
  }
  return out;
}

function tagOf(t) {
  if (t.cardId?.startsWith("M")) return { cls: "meet", text: tr("tag.meeting", t.cardId) };
  // Разделы банка А/Б/В — латиницей в id; в русской панели — кириллицей.
  if (t.cardId) return { cls: "", text: tr("tag.bank", LANG === "ru" ? t.cardId.replace(/^A/, "А").replace(/^B/, "Б").replace(/^V/, "В") : t.cardId) };
  return { cls: "agent", text: AGENT };
}

const ago = (at) => {
  const s = Math.round((Date.now() - at) / 1000);
  return s < 60 ? tr("now") : tr("min", Math.round(s / 60));
};

// ---------- Ветки ----------
function onCard(ev) {
  state.threads.set(ev.threadId, {
    id: ev.threadId, who: ev.who, question: ev.question, manual: Boolean(ev.manual), cardId: ev.cardId,
    card: ev.card, decision: ev.decision, at: ev.at ?? Date.now(), agent: null, chat: [],
  });
  state.order.push(ev.threadId);
  const typing = document.activeElement?.closest?.("#now") && document.activeElement.tagName === "INPUT";
  if (!state.pinned && !typing) state.current = ev.threadId;
  else $("toLatest").hidden = false;
  renderNow();
  renderEarlier();
}

function onAgent(ev) {
  const t = state.threads.get(ev.threadId);
  if (!t) return;
  const steps = ev.state === "start" ? [] : t.agent?.steps ?? [];
  t.agent = { state: ev.state, text: ev.code ? tr(ev.code, ...(ev.params ?? [])) : ev.text ?? "", ms: ev.ms, model: ev.model, steps,
    at: ev.state === "start" ? ev.at ?? Date.now() : t.agent?.at, typicalMs: ev.typicalMs ?? t.agent?.typicalMs };
  if (ev.threadId === state.current) renderNow({ keepInput: true });
  renderEarlier();
}

// Шаг агента по ходу работы — в карточку вопроса (то же, что в оверлее на странице Meet).
function onProgress(ev) {
  const t = state.threads.get(ev.threadId);
  if (!t?.agent || ev.role !== "answer") return;
  t.agent.steps.push({ code: ev.code, arg: ev.arg });
  if (ev.threadId === state.current) renderNow({ keepInput: true });
}
// Время ответа агента: идёт / обычно — раз в секунду, пока ищет.
setInterval(() => {
  const t = state.threads.get(state.current);
  const el = document.querySelector("#now .eta");
  if (t?.agent?.state === "start" && el) el.textContent = `${tr("sec", Math.round((Date.now() - t.agent.at) / 1000))} · ${tr("eta", Math.round((t.agent.typicalMs ?? 30000) / 1000))}`;
}, 1000);

function onFollowup(ev) {
  const t = state.threads.get(ev.threadId);
  if (!t) return;
  if (ev.role === "me") t.chat.push({ role: "me", text: ev.text });
  else if (ev.state === "start") t.chat.push({ role: "agent", pending: true });
  else {
    const p = [...t.chat].reverse().find((c) => c.pending);
    const text = ev.state === "done" ? `${ev.text}\n(${tr("sec", Math.round(ev.ms / 1000))})` : `${tr("error")}${ev.text}`;
    if (p) Object.assign(p, { pending: false, text });
    else t.chat.push({ role: "agent", text });
  }
  if (ev.threadId === state.current) renderNow({ keepInput: true });
}

function renderNow({ keepInput = false } = {}) {
  const box = $("now");
  const t = state.threads.get(state.current);
  if (!t) return;
  const draft = keepInput ? box.querySelector("input")?.value ?? "" : "";
  box.className = "now";
  box.replaceChildren();

  const from = el("div", "from");
  from.append(el("b", null, whoLabel(t.who)), document.createTextNode(t.manual ? tr("manualQ") : tr("asks")));
  const tag = tagOf(t);
  from.append(el("span", `tag ${tag.cls}`, tag.text));
  if (t.decision?.ms) from.append(el("span", "ms", tr("ms", t.decision.ms)));
  box.append(from, el("p", "q", `«${t.question}»`));

  const agentDone = t.agent?.state === "done";
  const main = t.card ? parseAnswer(t.card.full) : agentDone ? parseAnswer(t.agent.text) : null;
  if (main) {
    box.append(el("p", "a", main.answer));
    if (main.bullets.length) {
      const ul = el("ul");
      for (const b of main.bullets.slice(0, 4)) ul.append(el("li", null, b));
      box.append(ul);
    }
    if (main.fact || main.source) {
      const f = el("div", "fact");
      f.append(el("b", null, main.fact ? tr("fact") : tr("source")), document.createTextNode(main.fact || main.source));
      box.append(f);
    }
    if (main.warn) box.append(el("div", "warn", `⚠ ${main.warn}`));
  } else {
    const p = el("p", "a pending");
    if (t.agent?.state === "skipped" || t.agent?.state === "error") p.textContent = tr("agent.failed", AGENT, t.agent.text);
    else p.append(typing(), document.createTextNode(tr("agent.searching", AGENT)));
    box.append(p);
    // Шаги агента и время — пока ищет.
    if (t.agent?.steps?.length || t.agent?.state === "start") {
      const ul = el("ul", "steps");
      for (const [i, s] of (t.agent.steps ?? []).entries()) {
        const last = i === t.agent.steps.length - 1;
        const li = el("li", last ? "now" : "done");
        li.append(el("span", "i", last ? "◌" : "✓"), el("span", "t", tr(s.code, s.arg ?? "")));
        ul.append(li);
      }
      if (t.agent.state === "start") box.append(ul, el("div", "eta", ""));
    }
  }

  // Карточка есть, а агент тоже работал (явный вопрос) — его ответ отдельным блоком.
  if (t.card && t.agent) {
    const a = el("div", "agent-box");
    const lbl = el("span", "lbl", t.agent.state === "done" ? `${AGENT} · ${tr("sec", Math.round(t.agent.ms / 1000))}` : AGENT);
    const txt = el("div", "txt");
    if (t.agent.state === "start") txt.append(typing(), document.createTextNode(tr("agent.busy")));
    else txt.textContent = t.agent.text;
    a.append(lbl, txt);
    box.append(a);
  } else if (agentDone && !t.card) {
    box.querySelector(".from .ms")?.remove();
    box.querySelector(".from").append(el("span", "ms", tr("sec", Math.round(t.agent.ms / 1000))));
  }

  if (t.chat.length) {
    const chat = el("div", "chat");
    for (const c of t.chat) {
      const m = el("div", `msg ${c.role}`);
      if (c.pending) m.append(typing(), document.createTextNode(tr("thinking")));
      else m.textContent = c.text;
      chat.append(m);
    }
    box.append(chat);
  }

  const form = el("form", "ask");
  const input = el("input");
  input.placeholder = tr("followup.ph", AGENT);
  input.setAttribute("aria-label", tr("followup.aria"));
  input.value = draft;
  const btn = el("button", "btn primary", tr("ask"));
  form.append(input, btn);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    send({ type: "followup", threadId: t.id, text: input.value.trim() });
    input.value = "";
  });
  box.append(form);
}

function typing() {
  const s = el("span", "typing");
  s.setAttribute("aria-hidden", "true");
  s.append(el("i"), el("i"), el("i"));
  return s;
}

function renderEarlier() {
  const others = [...state.order].reverse().filter((id) => id !== state.current);
  $("earlierBox").hidden = others.length === 0;
  $("earlierCount").textContent = others.length || "";
  $("earlier").replaceChildren(
    ...others.map((id) => {
      const t = state.threads.get(id);
      const b = el("button", "earlier-item");
      const tag = tagOf(t);
      b.append(el("span", "t", `«${t.question}»`), el("span", "r", `${tag.text} · ${ago(t.at)}`));
      b.addEventListener("click", () => {
        state.current = id;
        state.pinned = id !== state.order.at(-1);
        $("toLatest").hidden = !state.pinned;
        renderNow();
        renderEarlier();
        $("scroll").scrollTo({ top: 0, behavior: "smooth" });
      });
      return b;
    }),
  );
}

$("toLatest").addEventListener("click", () => {
  state.current = state.order.at(-1);
  state.pinned = false;
  $("toLatest").hidden = true;
  renderNow();
  renderEarlier();
});

function resetView() {
  state.threads.clear();
  state.order = [];
  state.current = null;
  state.pinned = false;
  state.lines = 0;
  $("toLatest").hidden = true;
  showEmpty();
  $("earlierBox").hidden = true;
  $("log").replaceChildren();
  partials.clear();
  $("lineCount").textContent = "0";
  state.ended = false;
  endAsk = false;
  renderEndBtn();
  renderFilings();
}

// ---------- Стенограмма ----------
function onLine(ev) {
  if (ev.channel !== 0) state.lastThem = { who: whoLabel(ev.who), at: Date.now() };
  dropPartial(ev.channel); // фраза договорена — живую строку заменяет готовая реплика
  addLine(whoLabel(ev.who), ev.text, ev.channel === 0 ? "me" : "", ev.id, ev);
}

// Живая строка: фраза, пока её говорят, — дописывается по мере распознавания. Одна на канал, всегда внизу.
// Кто говорит в канале «они», станет известно с готовой репликой — пока просто «Собеседник».
const partials = new Map(); // канал → li
function onPartial(ev) {
  if (!ev.text) return dropPartial(ev.channel);
  let li = partials.get(ev.channel);
  const log = $("log");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  if (!li) {
    li = el("li", `partial${ev.channel === 0 ? " me" : ""}`);
    li.append(el("span", "who", `${ev.channel === 0 ? tr("me") : tr("speaker")}:`), el("span", "txt"), typing());
    li.title = tr("partial.title");
    partials.set(ev.channel, li);
  }
  li.querySelector(".txt").textContent = ev.text;
  log.append(li); // в самый низ, после готовых реплик
  if (atBottom) log.scrollTop = log.scrollHeight;
  updateLogHint();
}
function dropPartial(ch) {
  partials.get(ch)?.remove();
  partials.delete(ch);
  updateLogHint();
}
// Пустая стенограмма во время прослушивания — подсказка, что всё работает и текст вот-вот появится.
function updateLogHint() {
  const listening = state.live?.listening && !state.muted;
  const empty = !state.lines && !partials.size;
  $("logHint").hidden = !(listening && empty);
  $("logHint").textContent = tr("log.waiting");
}

// Скриншот в стенограмме — миниатюра на его секунду; клик — крупно в новой вкладке.
function onShot(ev) {
  const li = el("li", "shot");
  const time = new Date(ev.at).toTimeString().slice(0, 8);
  const a = el("a");
  a.href = `${HTTP}${ev.url}`;
  a.target = "_blank";
  a.rel = "noopener";
  const img = el("img");
  img.src = `${HTTP}${ev.url}`;
  img.alt = `${tr("shot")} ${time}`;
  img.loading = "lazy";
  a.append(img);
  li.append(el("span", "who", `📷 ${time}`), a);
  const log = $("log");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.append(li);
  if (atBottom) log.scrollTop = log.scrollHeight;
  if (Date.now() - ev.at < 5000) flashHint(tr("shot.saved", time));
}

// ---------- «Завершить» и запись итогов ----------
// Одно нажатие: сервер закрывает стенограмму и сразу пишет итоги туда, что выбрано у встречи. Куда — не выбрано:
// сервер просит спросить (end: ask) — открываем вопрос в контексте встречи, запись начнётся сама после ответа.
// Пока идёт встреча, «Завершить» стоит на месте «+»: две кнопки «закончить» рядом путают, а узкой панели не хватает
// места на статус. Закончили — «+» снова на месте (новая встреча вручную).
let endAsk = false;
const renderEndBtn = () => {
  const show = !state.ended && state.lines > 0;
  $("endMeeting").hidden = !show;
  $("endMeeting").disabled = false;
  $("newMeeting").hidden = show;
};
$("endMeeting").addEventListener("click", (e) => {
  e.currentTarget.disabled = true;
  send({ type: "end-meeting" });
});
function onEnd(ev) {
  renderEndBtn();
  if (ev.state === "empty") return flashHint(tr("end.empty"));
  if (ev.state === "ask") {
    endAsk = true;
    renderFilings();
    // Тот же вопрос, что при новой папке; встреча без проекта — форма «куда итоги» сразу открыта.
    projEdit = ev.dir ? { what: "notes", dir: ev.dir, ask: true } : { what: "notes", dir: null };
    endAskSheet = true;
    openSheet(true);
    if (folders) renderFolderInfo();
  }
}
function onEnded(ev) {
  state.ended = true;
  endAsk = false;
  renderEndBtn();
  renderFilings();
  const time = new Date(ev.at).toTimeString().slice(0, 5);
  addLine("—", ev.off ? tr(`ended.off.${ev.off}`) : tr("ended.line", time), "sys");
  if (ev.off) flashHint(tr(`ended.off.${ev.off}`));
  if (endAskSheet) (openSheet(false), (endAskSheet = false));
}
let endAskSheet = false; // лист контекста открыли ради вопроса «куда итоги» — после ответа закрываем

// Ход записи итогов от сервера: полное состояние каждой записи (путь стенограммы → событие).
// Полоска живёт поверх встреч: новая встреча её не стирает, убирает только ✕.
const filings = new Map();
function onFiled(ev) {
  filings.set(ev.path, ev);
  renderFilings();
}
// Мин:сек для «идёт», «~N мин» для «обычно».
const clockOf = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const roughOf = (ms) => (ms >= 90_000 ? tr("fl.m", Math.round(ms / 60_000)) : tr("fl.s", Math.round(ms / 1000)));
// Сколько залить: честной доли выполнения у агента нет, поэтому заливка идёт от времени против обычного
// и не доходит до конца, пока агент не закончил: к обычному сроку ~2/3, дальше — всё медленнее.
const fillOf = (f) => {
  if (!["title", "agent"].includes(f.state)) return 100;
  const x = (Date.now() - (f.startedAt ?? Date.now())) / (f.typicalMs || 150_000);
  return Math.max(4, Math.round(95 * (1 - Math.exp(-1.2 * x))));
};
const ACTIVE = new Set(["title", "agent"]);
function renderFilings() {
  const box = $("filing");
  const rows = [];
  if (endAsk) {
    const r = el("div", "fl");
    r.dataset.state = "ask";
    const head = el("div", "fl-head");
    const choose = el("button", "link", tr("end.ask.btn"));
    choose.addEventListener("click", () => ((endAskSheet = true), openSheet(true)));
    const acts = el("span", "fl-acts");
    acts.append(choose);
    head.append(el("span", "fl-ico", "?"), el("span", "fl-title", tr("end.ask")), acts);
    r.append(head, el("div", "fl-sub", tr("end.ask.sub")));
    rows.push(r);
  }
  const list = [...filings.values()].filter((f) => f.state && !f.dismissed).sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0)).slice(0, 2);
  for (const f of list) {
    const r = el("div", "fl");
    r.dataset.state = f.state;
    r.dataset.path = f.path;
    const head = el("div", "fl-head");
    const ico = el("span", "fl-ico", f.state === "done" ? "✓" : f.state === "error" ? "!" : f.state === "skipped" ? "–" : "");
    const title = el("span", "fl-title", tr(`fl.${f.state}`));
    const time = el("span", "fl-time");
    time.textContent = ACTIVE.has(f.state) ? tr("fl.eta", clockOf(Date.now() - f.startedAt), roughOf(f.typicalMs)) : f.ms ? tr("fl.took", roughOf(f.ms)) : "";
    head.append(ico, title, time);
    const acts = el("span", "fl-acts");
    if (f.state === "done" && f.files?.length) {
      const open = el("button", "link", tr("fl.open"));
      open.addEventListener("click", () => send({ type: "filed-open", path: f.path }));
      acts.append(open);
    }
    if (f.state === "error") {
      const retry = el("button", "link", tr("fl.retry"));
      retry.addEventListener("click", () => send({ type: "filed-retry", path: f.path }));
      acts.append(retry);
    }
    if (!ACTIVE.has(f.state)) {
      const x = el("button", "fl-x", "✕");
      x.title = tr("fl.close");
      x.setAttribute("aria-label", tr("fl.close"));
      x.addEventListener("click", () => send({ type: "filed-dismiss", path: f.path }));
      acts.append(x);
    }
    if (acts.childNodes.length) head.append(acts);
    const bar = el("div", "fl-bar");
    const fill = el("i");
    fill.style.width = `${fillOf(f)}%`;
    bar.append(fill);
    r.append(head, bar);
    // Куда и что: «Тема» → папка итогов; по ходу — текущий шаг агента; в конце — записанный файл и отчёт агента.
    const where = `${f.title ? `«${f.title}» → ` : "→ "}${f.notes ?? ""}`;
    if (f.state === "done") {
      for (const file of f.files ?? []) {
        const line = el("div", "fl-file");
        line.title = `${file.dir}/${file.name}`;
        line.append("📄 ", el("b", null, file.name), ` → ${file.dir}`);
        r.append(line);
      }
    } else r.append(el("div", "fl-sub", where));
    if (ACTIVE.has(f.state)) {
      const step = f.state === "title" ? tr("fl.title.sub") : f.step ? tr(f.step.code, f.step.arg ?? "") : tr("fl.start");
      r.append(el("div", "fl-sub step", step));
    }
    if (!ACTIVE.has(f.state) && f.text) r.append(el("p", "fl-text", f.text));
    rows.push(r);
  }
  box.replaceChildren(...rows);
  box.hidden = !rows.length;
}
// Идёт запись — время и заливка раз в секунду, без перерисовки всей полоски.
setInterval(() => {
  for (const r of document.querySelectorAll("#filing .fl")) {
    const f = filings.get(r.dataset.path);
    if (!f || !ACTIVE.has(f.state)) continue;
    r.querySelector(".fl-time").textContent = tr("fl.eta", clockOf(Date.now() - f.startedAt), roughOf(f.typicalMs));
    r.querySelector(".fl-bar i").style.width = `${fillOf(f)}%`;
  }
}, 1000);

// Кому адресована реплика — «→ имя» после говорящего.
function onAddressee(ev) {
  const li = document.querySelector(`#log li[data-line="${ev.lineId}"]`);
  if (!li || !ev.to) return;
  li.querySelector(".to")?.remove();
  li.querySelector(".who").after(el("span", "to", `→ ${whoLabel(ev.to)}`));
}

// Владелец назвал голос — переподписываем реплики и ветки.
function onRename(ev) {
  for (const id of ev.lineIds ?? []) {
    const li = document.querySelector(`#log li[data-line="${id}"]`);
    if (!li) continue;
    const w = li.querySelector(".who");
    w.textContent = `${ev.to}:`;
    // Догадка модели остаётся кликабельной — поправить; имя от владельца — окончательное.
    w.classList.toggle("guess", ev.how === "guess");
    if (ev.how === "guess") w.title = tr("guess.title");
    else (w.classList.remove("nameable"), w.removeAttribute("title"));
  }
  for (const li of document.querySelectorAll("#log li .to")) if (ev.from.some((f) => li.textContent === `→ ${whoLabel(f)}`)) li.textContent = `→ ${ev.to}`;
  for (const t of state.threads.values()) if (ev.from.includes(t.who)) t.who = ev.to;
  if (ev.from.some((f) => whoLabel(f) === state.lastThem.who)) state.lastThem.who = ev.to;
  renderNow({ keepInput: true });
  renderEarlier();
}

// Голос без имени («Собеседник 2» или имя по контексту) — по клику поле «Кто это?» с подсказками.
function makeNameable(span, speaker) {
  span.classList.add("nameable");
  span.title = tr("rename.title");
  span.tabIndex = 0;
  let editing = false; // поле стоит после подписи, а не внутри — помним, что оно уже открыто
  const edit = () => {
    if (editing) return;
    editing = true;
    const input = el("input", "rename");
    input.placeholder = tr("rename.ph");
    input.setAttribute("list", "peopleList");
    input.setAttribute("aria-label", tr("rename.ph"));
    // Один раз: Enter убирает поле, а уход фокуса при удалении снова зовёт done — второй вызов пропускаем.
    let finished = false;
    const done = (ok) => {
      if (finished) return;
      finished = true;
      const name = input.value.trim();
      input.remove();
      editing = false;
      if (ok && name) send({ type: "name-speaker", speaker, name });
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (e.preventDefault(), done(true));
      if (e.key === "Escape") done(false);
    });
    input.addEventListener("blur", () => done(true));
    span.after(input);
    input.focus();
  };
  span.addEventListener("click", edit);
  span.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), edit()));
}

function addLine(who, text, cls, lineId, ev = null) {
  const li = el("li", cls);
  if (lineId) li.dataset.line = lineId;
  if (cls === "sys" || cls === "err") li.textContent = `${who === "!" ? tr("error") : ""}${text}`;
  else {
    const whoSpan = el("span", "who", `${who}:`);
    li.append(whoSpan, el("span", "txt", text));
    if (ev && ev.channel !== 0 && ev.speaker != null && ["voice", "single", "guess"].includes(ev.how)) makeNameable(whoSpan, ev.speaker);
    if (ev?.how === "guess") (whoSpan.classList.add("guess"), (whoSpan.title = tr("guess.title")));
    if (lineId) {
      // Любую реплику — и свою тоже — можно отправить агенту.
      const b = el("button", "to-agent", "↗");
      b.title = tr("line.toAgent", AGENT);
      b.setAttribute("aria-label", tr("line.toAgent.aria"));
      b.addEventListener("click", () => {
        send({ type: "ask", lineId });
        b.disabled = true;
        b.textContent = "✓";
      });
      li.append(b);
    }
  }
  const log = $("log");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.append(li);
  for (const p of partials.values()) log.append(p); // живые строки остаются внизу
  if (atBottom) log.scrollTop = log.scrollHeight;
  state.lines += cls === "sys" || cls === "err" ? 0 : 1;
  $("lineCount").textContent = String(state.lines);
  if (state.lines === 1) renderEndBtn();
  updateLogHint();
}

// ---------- Живой статус, пауза, имена ----------
function renderLive(ev) {
  state.live = ev;
  state.muted = ev.muted;
  const listening = ev.listening;
  const st = !listening ? "off" : ev.muted ? "paused" : ev.dg !== "open" ? "connecting" : ev.dgActive ? "active" : "idle";
  if (st === "off" || st === "paused") for (const ch of [...partials.keys()]) dropPartial(ch); // не слушаем — черновику неоткуда дописываться
  updateLogHint();
  $("live").className = `live ${st}`;
  $("liveText").textContent = tr(`live.${st}`);
  const fresh = Date.now() - state.lastThem.at < 4000;
  $("liveWho").textContent = st === "active" && fresh ? tr("live.speaking", state.lastThem.who) : st === "idle" ? tr("live.silence") : "";
  const m = $("mute");
  m.setAttribute("aria-pressed", String(ev.muted));
  m.setAttribute("aria-label", ev.muted ? tr("unmute") : tr("mute"));
  m.title = ev.muted ? tr("unmute.title") : tr("mute.title");
  m.disabled = !listening && !ev.muted;
  if (listening && ev.captions === false) showHint(tr("captions"));
  else if (!hintTimer) hideHint();
}
$("mute").addEventListener("click", () => send({ type: "mute", on: !state.muted }));

let hintTimer = null;
function showHint(text) {
  $("hint").textContent = text;
  $("hint").hidden = false;
}
function hideHint() {
  $("hint").hidden = true;
}
function flashHint(text) {
  showHint(text);
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => {
    hintTimer = null;
    hideHint();
  }, 6000);
}

// ---------- Режим судьи ----------
function renderMode(mode) {
  for (const b of document.querySelectorAll(".seg button")) b.setAttribute("aria-checked", String(b.dataset.mode === mode));
}
for (const b of document.querySelectorAll(".seg button")) b.addEventListener("click", () => send({ type: "judge-mode", mode: b.dataset.mode }));

// ---------- Новая встреча: подтверждение вторым нажатием ----------
let armed = null;
$("newMeeting").addEventListener("click", (e) => {
  const b = e.currentTarget;
  if (!armed) {
    b.classList.add("armed");
    b.setAttribute("aria-label", tr("new.again"));
    flashHint(tr("new.hint"));
    armed = setTimeout(() => {
      armed = null;
      b.classList.remove("armed");
      b.setAttribute("aria-label", tr("new"));
    }, 3000);
    return;
  }
  clearTimeout(armed);
  armed = null;
  b.classList.remove("armed");
  b.setAttribute("aria-label", tr("new"));
  hideHint();
  send({ type: "new-meeting" });
});

// ---------- Спросить агента своим текстом ----------
function applyProfile(ev) {
  // ui_language из профиля сменил язык панели — перезагрузка: сервер пришлёт встречу заново.
  if (setUiOverride(ev.uiLanguage)) return location.reload();
  AGENT = ev.agent || (LANG === "ru" ? "Агент" : "Agent"); // без проекта сервер имени не шлёт
  setAskPlaceholder(AGENT);
  if ($("now").classList.contains("empty")) showEmpty();
}
function setAskPlaceholder(name) {
  $("askInput").placeholder = tr("ask.ph", name);
  $("askInput").setAttribute("aria-label", tr("ask.aria", name));
}
function showEmpty() {
  $("now").className = "now empty";
  $("now").replaceChildren(
    el("p", "a", tr("empty.a")),
    el("p", "q", tr("empty.q", $("askInput").placeholder.replace("…", ""))),
  );
}

$("askForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const text = $("askInput").value.trim();
  if (!text) return;
  send({ type: "ask", text });
  $("askInput").value = "";
});

// ---------- Контекст встречи ----------
function renderContext(c) {
  const short = c.topic.length > 46 ? `${c.topic.slice(0, 46)}…` : c.topic;
  const label = c.state === "ready" ? tr("ctx.label.ready", short || tr("ctx.label.readyNoTopic"), c.questions.length) : tr(`ctx.label.${c.state}`);
  // В подвале видно, по каким папкам отвечает агент: «Vini Studio +1 · Контекст: …».
  $("ctxLabel").textContent = c.folders ? `${foldersShort(c.folders)} · ${label}` : label;
  if (c.folders) renderFolders(c.folders);
  $("ctxDot").className = `dot ${c.state}`;
  $("ctxState").textContent =
    c.state === "ready" ? tr("ctx.state.ready", Math.round(c.warmMs / 1000)) : c.state === "error" ? tr("ctx.state.error", c.error) : tr(`ctx.state.${c.state}`);
  // Плашка на каждый пункт контекста: файл, путь, ссылка, заметка — с крестиком «убрать».
  const chip = (list, i, icon, text, full) => {
    const li = el("li", null);
    li.title = full ?? text;
    const x = el("button", "chip-x", "✕");
    x.setAttribute("aria-label", tr("ctx.remove", text));
    x.addEventListener("click", () => send({ type: "context-remove", list, index: i }));
    li.append(el("span", "chip-t", `${icon} ${text}`), x);
    return li;
  };
  const cut = (s, n = 60) => (s.length > n ? `${s.slice(0, n)}…` : s);
  $("ctxItems").replaceChildren(
    ...c.files.map((f, i) => chip("files", i, "📄", f)),
    ...c.paths.map((p, i) => chip("paths", i, "📁", p.replace(/^\/Users\/[^/]+/, "~"))),
    ...(c.links ?? []).map((l, i) => chip("links", i, "🔗", cut(l.replace(/^https?:\/\/(www\.)?/, "")), l)),
    ...(c.notes ?? []).map((n, i) => chip("notes", i, "📝", cut(n.replace(/\s+/g, " ")), n)),
  );
  $("ctxUnreadable").hidden = !c.unreadable?.length;
  $("ctxUnreadable").textContent = c.unreadable?.length ? tr("ctx.unreadable", c.unreadable.join(", ")) : "";
  $("warm").disabled = c.state === "warming" || c.state === "empty";
  $("warm").textContent = c.state === "warming" ? tr("warm.busy") : c.state === "ready" ? tr("warm.again") : tr("warm");
  $("ctxReady").hidden = c.state !== "ready";
  // Кто будет на встрече — по заметкам; подсказки для поля «Кто это?» в стенограмме.
  const people = c.people ?? [];
  $("ctxPeople").hidden = !people.length;
  $("ctxPeople").textContent = people.length === 1 ? tr("people.one", people[0]) : tr("people", people.join(", "));
  $("peopleList").replaceChildren(...people.map((p) => Object.assign(document.createElement("option"), { value: p })));
  $("ctxTopic").textContent = c.topic;
  $("ctxQuestions").replaceChildren(
    ...c.questions.map((q, i) => {
      const li = el("li");
      li.append(el("b", null, `M${i + 1}. ${q.question}`), el("div", null, q.answer), el("div", "src", q.source));
      return li;
    }),
  );
}

// ---------- Папки проектов встречи ----------
// Сервер добавил папку из Finder, а куда писать итоги по ней, ещё не выбрано: спрашиваем сразу, в листе контекста.
function onFolderAsk(ev) {
  projEdit = { what: "notes", dir: ev.dir, ask: true };
  openSheet(true);
  if (folders) renderFolderInfo();
}

// Выбор — на эту встречу (первая — главная), список и настройки папок (роль, куда итоги) — запоминаются сервером.
let folders = null; // последнее состояние с сервера
// Что правим: {what: "role" | "notes", dir} — у главной папки; ask — новая папка, спрашиваем, куда итоги.
// Пока правим, сервер форму не перерисовывает.
let projEdit = null;
const mainOf = (f) => f.list.find((x) => x.dir === f.selected[0]) ?? null;
const foldersShort = (f) => {
  const m = mainOf(f);
  return m ? (f.selected.length > 1 ? tr("proj.more", m.name, f.selected.length - 1) : m.name) : tr("proj.none");
};
const setFolders = (dirs) => send({ type: "projects-set", dirs });

function renderFolders(f) {
  const before = folders && mainOf(folders)?.dir;
  folders = f;
  const main = mainOf(f);
  // Сменилась главная — правка не про неё; вопрос о новой папке живёт, пока папка в списке.
  if (projEdit && (projEdit.ask ? !f.list.some((x) => x.dir === projEdit.dir) : (main?.dir ?? null) !== (before ?? null))) projEdit = null;
  const chips = f.list.map((x) => {
    const at = f.selected.indexOf(x.dir);
    if (at < 0) {
      const b = el("button", `pchip${x.missing ? " missing" : ""}`);
      b.append(el("span", "nm", x.name));
      b.title = `${tr("proj.on", x.name)} · ${x.short}${x.missing ? ` · ${tr("proj.missing")}` : ""}`;
      b.disabled = x.missing;
      b.addEventListener("click", () => setFolders([...f.selected, x.dir]));
      return b;
    }
    const box = el("span", "pchip on");
    const b = el("button", null);
    b.append(el("span", "nm", x.name));
    if (at === 0) b.append(el("b", "tag", tr("proj.main")));
    b.title = at === 0 ? x.short : `${tr("proj.makeMain", x.name)} · ${x.short}`;
    if (at > 0) b.addEventListener("click", () => setFolders([x.dir, ...f.selected.filter((d) => d !== x.dir)]));
    const off = el("button", "chip-x", "✕");
    off.setAttribute("aria-label", tr("proj.off", x.name));
    off.title = tr("proj.off", x.name);
    off.addEventListener("click", () => setFolders(f.selected.filter((d) => d !== x.dir)));
    box.append(b, off);
    return box;
  });
  const none = el("button", `pchip none${f.selected.length ? "" : " on"}`, tr("proj.none"));
  none.title = tr("proj.noneDesc");
  none.addEventListener("click", () => setFolders([]));
  const add = el("button", "pchip add", `+ ${tr("proj.add")}`);
  add.title = tr("proj.add.title");
  add.addEventListener("click", () => (send({ type: "project-pick" }), flashHint(tr("proj.picking"))));
  $("projChips").replaceChildren(...chips, add, none);
  if (!projEdit) renderFolderInfo();
}

// Под плашками — про главную папку: кто ты на встрече и куда пойдут итоги; без проекта — откуда ответы и куда итоги.
function renderFolderInfo() {
  const f = folders;
  const main = mainOf(f);
  const row = (...kids) => {
    const r = el("div", "pi-row");
    r.append(...kids);
    return r;
  };
  const edit = (what, label = tr("proj.edit")) => {
    const b = el("button", "link", label);
    b.addEventListener("click", () => ((projEdit = { what, dir: main?.dir ?? null }), renderFolderInfo()));
    return b;
  };
  const editing = (what) => projEdit && !projEdit.ask && projEdit.what === what;
  const out = [];
  // Только что добавленная папка: сразу спросить, куда писать итоги встреч, где она главная.
  const asked = projEdit?.ask && f.afterMeeting ? f.list.find((x) => x.dir === projEdit.dir) : null;
  if (asked) {
    const box = el("div", "pi-ask");
    box.append(el("b", null, tr("proj.ask", asked.name)), notesForm(asked));
    out.push(box);
  }
  if (main) {
    out.push(row(el("span", "pi-k", `${tr("proj.you")}:`), el("span", "pi-v", `${main.role} · ${main.name}`), edit("role")));
    if (editing("role")) out.push(roleForm(main));
  } else {
    out.push(row(el("span", "pi-v off", tr("proj.noneDesc"))));
  }
  const abs = main ? main.notesAbs : f.none.notesAbs;
  const notesRow = row(el("span", "pi-k", `${tr("proj.notes")}:`));
  if (!f.afterMeeting) notesRow.append(el("span", "pi-v off", tr("proj.notes.disabled")));
  else {
    if (main && !main.chosen) notesRow.append(el("span", "pi-v off", tr("proj.notes.unset")), edit("notes", tr("proj.notes.choose")));
    else {
      notesRow.append(el("span", `pi-v${abs ? "" : " off"}`, abs ?? tr("proj.notes.off")));
      if (main?.inProject) notesRow.append(el("span", "pi-tag", tr("proj.notes.repo")));
      notesRow.append(edit("notes"));
    }
  }
  out.push(notesRow);
  if (editing("notes") && f.afterMeeting) out.push(notesForm(main));
  const extra = f.selected.slice(1).map((d) => f.list.find((x) => x.dir === d)?.name).filter(Boolean);
  if (extra.length) out.push(el("div", "pi-note", tr("proj.alsoReads", extra.join(", "))));
  if (main) {
    const r = el("div", "pi-note", `${main.short} `);
    if (!main.isDefault) {
      const forget = el("button", "link", tr("proj.forget"));
      forget.addEventListener("click", () => send({ type: "project-forget", dir: main.dir }));
      r.append("· ", forget);
    }
    out.push(r);
  }
  $("projInfo").replaceChildren(...out);
}

const formActs = () => {
  const acts = el("div", "acts");
  const save = el("button", "btn primary", tr("proj.save"));
  save.type = "submit";
  const cancel = el("button", "link", tr("proj.cancel"));
  cancel.type = "button";
  cancel.addEventListener("click", () => ((projEdit = null), renderFolderInfo()));
  acts.append(save, cancel);
  return acts;
};
const textInput = (value, ph) => Object.assign(el("input"), { type: "text", value, placeholder: ph, maxLength: 60 });

// Роль и название: «CTO · Vini Studio» — так судья и агент понимают, кто ты на этой встрече.
function roleForm(main) {
  const form = el("form", "pi-form");
  const role = textInput(main.role, tr("proj.role.ph"));
  const name = textInput(main.name, tr("proj.name.ph"));
  role.setAttribute("aria-label", tr("proj.role.ph"));
  name.setAttribute("aria-label", tr("proj.name.ph"));
  const fields = el("div", "field-row");
  fields.append(role, name);
  form.append(fields, formActs());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    projEdit = null;
    send({ type: "project-edit", dir: main.dir, role: role.value, name: name.value });
  });
  setTimeout(() => role.focus());
  return form;
}

// Куда итоги: в папку проекта (путь внутри, в репозиторий), в другую папку (Finder) или никуда.
// main — папка, о которой спрашиваем; null — встреча без проекта: только своя папка или никуда.
// Ещё не выбрано — предлагаем docs/meetings внутри проекта.
function notesForm(main) {
  const form = el("form", "pi-form");
  const cur = main ? main.notes : folders.none.notes;
  const now = main && !main.chosen ? "repo" : !cur ? "off" : main && main.inProject ? "repo" : "folder";
  const opt = (value, label) => {
    const l = el("label");
    const r = Object.assign(el("input"), { type: "radio", name: "notes", value, checked: value === now });
    l.append(r, ...(Array.isArray(label) ? label : [label]));
    return l;
  };
  const rel = textInput(main?.inProject ? main.notes : "docs/meetings", "docs/meetings");
  rel.maxLength = 200;
  rel.addEventListener("focus", () => (form.elements.notes.value = "repo"));
  if (main) form.append(opt("repo", [tr("proj.notes.inProject"), rel]));
  const other = !main ? folders.none.notesAbs : main && !main.inProject ? main.notesAbs : null;
  form.append(opt("folder", other ? `${tr("proj.notes.folder")} (${other})` : tr("proj.notes.folder")), opt("off", tr("proj.notes.none")), formActs());
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = form.elements.notes.value;
    projEdit = null;
    // «В другой папке»: та же, что была, — оставить; иначе — окно Finder.
    if (v === "folder" && !(now === "folder" && other)) {
      send({ type: "notes-pick", dir: main?.dir ?? null });
      flashHint(tr("proj.picking"));
      return renderFolderInfo();
    }
    if (v === "folder") return renderFolderInfo();
    const notes = v === "off" ? null : rel.value.trim() || "docs/meetings";
    send(main ? { type: "project-edit", dir: main.dir, notes } : { type: "none-notes", notes });
  });
  return form;
}

const sheet = $("ctxSheet");
// Листы снизу — контекст, встречи, настройки: открыт один за раз.
const SHEETS = ["ctxSheet", "histSheet", "setSheet"];
const onlySheet = (id) => SHEETS.forEach((s) => s !== id && ($(s).hidden = true));
const openSheet = (on) => {
  if (on) onlySheet("ctxSheet");
  sheet.hidden = !on;
  if (on) $("drop").focus();
};
$("ctxOpen").addEventListener("click", () => openSheet(sheet.hidden));
$("ctxClose").addEventListener("click", () => openSheet(false));
document.addEventListener("keydown", (e) => e.key === "Escape" && !sheet.hidden && openSheet(false));

async function upload(files) {
  for (const f of files) {
    const r = await fetch(`${HTTP}/context/file?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }).catch((e) => ({ ok: false, statusText: e.message }));
    if (!r.ok) flashHint(tr("file.fail", f.name, `${r.status ?? ""} ${r.statusText ?? ""}`));
  }
}
const drop = $("drop");
drop.addEventListener("click", () => $("fileInput").click());
drop.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), $("fileInput").click()));
$("fileInput").addEventListener("change", (e) => upload([...e.target.files]).then(() => (e.target.value = "")));
for (const t of ["dragenter", "dragover"]) drop.addEventListener(t, (e) => (e.preventDefault(), drop.classList.add("over")));
for (const t of ["dragleave", "drop"]) drop.addEventListener(t, () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  upload([...e.dataTransfer.files]);
});
// «Добавить»: Enter — добавить, Shift+Enter — новая строка. Что это (ссылка, путь, текст), решает сервер.
const addContext = () => {
  const text = $("addInput").value.trim();
  if (text) send({ type: "context-add", text });
  $("addInput").value = "";
};
$("addForm").addEventListener("submit", (e) => (e.preventDefault(), addContext()));
$("addInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) (e.preventDefault(), addContext());
});
$("warm").addEventListener("click", () => {
  addContext(); // недописанное в поле тоже идёт в контекст
  send({ type: "context-warm" });
});
$("ctxClear").addEventListener("click", () => send({ type: "context-clear" }));

// ---------- История встреч ----------
async function openHistory(on) {
  $("histSheet").hidden = !on;
  if (!on) return;
  onlySheet("histSheet");
  const list = await fetch(`${HTTP}/meetings`).then((r) => r.json()).catch(() => []);
  $("histList").replaceChildren(
    ...(list.length ? list : [null]).map((m) => {
      const li = el("li");
      if (!m) return li.append(tr("hist.empty")), li;
      const a = el("a", null, m.generic || !m.title ? tr("hist.untitled") : m.title);
      a.href = `${HTTP}/meetings/${m.file}`;
      a.target = "_blank";
      a.rel = "noopener";
      const [d, t] = m.date.split(" ");
      const meta = [`${d.split("-").reverse().slice(0, 2).join(".")} ${t}`, tr("hist.lines", m.lines)];
      if (m.shots) meta.push(tr("hist.shots", m.shots));
      if (m.current) meta.push(tr("hist.current"));
      if (m.filed) meta.push(`${tr("hist.filed")} ✓`);
      // Выгрузка этой встречи: HTML (один файл со скриншотами) и ZIP (.md и папка скриншотов).
      const dls = el("span", "dls");
      for (const [kind, label, title] of [["html", "dl.html", "dl.html.title"], ["zip", "dl.zip", "dl.zip.title"]]) {
        const d = el("a", null, tr(label));
        d.href = `${HTTP}/meetings/${m.file.replace(/\.md$/, "")}.${kind}`;
        d.title = tr(title);
        d.setAttribute("download", "");
        dls.append(d);
      }
      const metaEl = el("div", "meta", meta.join(" · "));
      metaEl.append(dls);
      li.append(a, metaEl);
      return li;
    }),
  );
}
$("histOpen").addEventListener("click", () => openHistory($("histSheet").hidden));
$("histBtn").addEventListener("click", () => openHistory($("histSheet").hidden));
$("histClose").addEventListener("click", () => openHistory(false));
document.addEventListener("keydown", (e) => e.key === "Escape" && !$("histSheet").hidden && openHistory(false));

// ---------- Настройки: качество распознавания ----------
function openSettings(on) {
  if (on) onlySheet("setSheet");
  $("setSheet").hidden = !on;
}
function renderQuality(ev) {
  for (const b of document.querySelectorAll(".qual button")) b.setAttribute("aria-checked", String(b.dataset.quality === ev.quality));
  $("priceEco").textContent = tr("q.price", ev.usdPerHour?.eco ?? "");
  $("priceBest").textContent = tr("q.price", ev.usdPerHour?.best ?? "");
}
$("setBtn").addEventListener("click", () => openSettings($("setSheet").hidden));
$("setClose").addEventListener("click", () => openSettings(false));
document.addEventListener("keydown", (e) => e.key === "Escape" && !$("setSheet").hidden && openSettings(false));
for (const b of document.querySelectorAll(".qual button")) b.addEventListener("click", () => send({ type: "quality", quality: b.dataset.quality }));
// Скриншот — только в плагине: снимает фон (captureVisibleTab), ошибка — подсказкой.
if (globalThis.chrome?.runtime?.sendMessage) {
  $("shotBtn").hidden = false;
  $("shotBtn").addEventListener("click", async () => {
    const b = $("shotBtn");
    b.classList.remove("flash");
    void b.offsetWidth;
    b.classList.add("flash");
    const r = await chrome.runtime.sendMessage({ target: "background", type: "shot" }).catch((e) => ({ error: "shot.failed", detail: e.message }));
    if (r?.error) flashHint(tr(r.error, r.detail ?? ""));
  });
}
// Оверлей на странице Meet — только в плагине (на странице /panel chrome.storage нет).
if (globalThis.chrome?.storage?.local) {
  $("ovRow").hidden = false;
  chrome.storage.local.get("overlayOn").then(({ overlayOn }) => ($("ovToggle").checked = overlayOn !== false)).catch(() => {});
  $("ovToggle").addEventListener("change", (e) => chrome.storage.local.set({ overlayOn: e.target.checked }));
}

// «Раньше на встрече»: время «N мин» обновляем раз в полминуты.
setInterval(() => state.order.length > 1 && renderEarlier(), 30_000);

// Начальный вид на языке панели — до связи с сервером.
applyI18n();
setAskPlaceholder(tr("agent"));
showEmpty();
setConn(false);
$("ctxLabel").textContent = tr("ctx.label.empty");
connect();
