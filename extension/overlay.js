// Оверлей на странице Google Meet: вопрос тебе, шаги агента по ходу работы, ответ — поверх звонка.
// События приходят от сервера через звуковую часть плагина (offscreen) и фон; рисуем в Shadow DOM, чтобы стили
// Meet и наши не мешали друг другу. Пока плагин не слушает эту вкладку — оверлея нет.
(() => {
  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  .ov { position: fixed; top: 16px; right: 16px; width: 380px; z-index: 2147483000; font: 13px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; color: #f5f5f7; }
  .pill { display: inline-flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 999px; background: rgba(28,28,30,.84);
    backdrop-filter: blur(18px) saturate(1.4); -webkit-backdrop-filter: blur(18px) saturate(1.4); border: 1px solid rgba(255,255,255,.12);
    box-shadow: 0 8px 24px rgba(0,0,0,.35); float: right; cursor: grab; user-select: none; }
  .pill:active { cursor: grabbing; }
  .cam { width: 30px; height: 30px; margin: -4px 0 -4px -6px; border-radius: 50%; border: 0; background: #0a84ff; color: #fff; display: grid; place-items: center; cursor: pointer; flex: none; }
  .cam:hover { filter: brightness(1.12); } .cam:active { transform: scale(.92); }
  .cam:focus-visible { outline: 2px solid #64d2ff; outline-offset: 2px; }
  .pill .last { color: #a1a1a6; max-width: 210px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wave { display: inline-flex; gap: 2px; align-items: center; height: 12px; }
  .wave b { width: 3px; height: 100%; border-radius: 2px; background: #30d158; animation: wv 1s ease-in-out infinite; }
  .wave b:nth-child(2) { animation-delay: -.25s; } .wave b:nth-child(3) { animation-delay: -.5s; } .wave b:nth-child(4) { animation-delay: -.75s; }
  .paused .wave b { background: #ffd60a; animation: none; transform: scaleY(.5); }
  @keyframes wv { 0%,100% { transform: scaleY(.35); } 50% { transform: scaleY(1); } }
  .card { clear: both; margin-top: 10px; border-radius: 16px; background: rgba(28,28,30,.86); border: 1px solid rgba(255,255,255,.12);
    backdrop-filter: blur(22px) saturate(1.5); -webkit-backdrop-filter: blur(22px) saturate(1.5); box-shadow: 0 18px 50px rgba(0,0,0,.45);
    padding: 14px 16px; transform-origin: top right; animation: in .32s cubic-bezier(.2,.9,.25,1.15); max-height: 70vh; overflow: auto; }
  @keyframes in { from { opacity: 0; transform: translateY(-8px) scale(.96); } to { opacity: 1; transform: none; } }
  .head { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #a1a1a6; }
  .head b { color: #f5f5f7; font-weight: 600; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #0a84ff; position: relative; flex: none; }
  .dot.busy::after { content: ""; position: absolute; inset: -5px; border-radius: 50%; border: 2px solid #0a84ff; animation: ring 1.3s ease-out infinite; }
  @keyframes ring { from { opacity: .9; transform: scale(.6); } to { opacity: 0; transform: scale(1.6); } }
  .dot.ok { background: #30d158; } .dot.bad { background: #ff453a; }
  .x { margin-left: auto; color: #a1a1a6; cursor: pointer; padding: 2px 6px; border: 0; background: none; font: inherit; border-radius: 6px; }
  .x:hover, .x:focus-visible { color: #f5f5f7; background: rgba(255,255,255,.1); outline: none; }
  .tag { font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 999px; background: rgba(191,90,242,.2); color: #da8fff; white-space: nowrap; }
  .tag.bank { background: rgba(48,209,88,.18); color: #7ee2a0; } .tag.meet { background: rgba(10,132,255,.2); color: #64d2ff; }
  .q { margin: 8px 0 10px; font-size: 15px; font-weight: 600; line-height: 1.35; }
  .q.small { font-size: 13px; font-weight: 500; color: #a1a1a6; margin: 6px 0 2px; }
  .steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .steps li { display: flex; gap: 8px; align-items: baseline; color: #a1a1a6; animation: in .25s ease-out; }
  .steps li .i { width: 14px; flex: none; text-align: center; font-size: 12px; }
  .steps li.done .i { color: #30d158; }
  .steps li.now { color: #f5f5f7; }
  .steps li.now .t { background: linear-gradient(90deg, #f5f5f7 0%, #fff 40%, #a1a1a6 60%, #f5f5f7 100%); background-size: 200% 100%;
    -webkit-background-clip: text; background-clip: text; color: transparent; animation: shine 1.6s linear infinite; }
  @keyframes shine { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  .steps .t { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .steps .d { color: #a1a1a6; font: 11px ui-monospace, Menlo, monospace; margin-left: auto; white-space: nowrap; }
  .prog { margin-top: 12px; }
  .track { height: 4px; border-radius: 4px; background: rgba(255,255,255,.12); overflow: hidden; }
  .fill { height: 100%; width: 0; background: linear-gradient(90deg, #0a84ff, #bf5af2); border-radius: 4px; transition: width .4s linear; }
  .lbl { display: flex; justify-content: space-between; margin-top: 5px; font-size: 11px; color: #a1a1a6; }
  .a { font-size: 19px; font-weight: 700; line-height: 1.3; margin: 6px 0 8px; }
  .a.small { font-size: 16px; }
  .why { margin: 0 0 8px; padding-left: 18px; color: #d1d1d6; }
  .src { font-size: 11.5px; color: #a1a1a6; overflow-wrap: anywhere; }
  .chip { clear: both; float: right; margin-top: 10px; padding: 8px 12px; border-radius: 12px; background: rgba(28,28,30,.86); border: 1px solid rgba(255,255,255,.12);
    backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); font-size: 12.5px; color: #d1d1d6; box-shadow: 0 8px 24px rgba(0,0,0,.35); animation: in .25s ease-out; max-width: 380px; }
  .chip b { color: #f5f5f7; }
  @media (prefers-reduced-motion: reduce) { *, *::after { animation: none !important; transition: none !important; } }
  `;

  let host = null;
  let root = null;
  let enabled = true;
  let agentName = "Agent";
  let listening = false;
  let paused = false;
  let lastAnswer = "";
  const threads = new Map(); // threadId → {who, question, manual, cardId, card, decision, steps[], state, startAt, typicalMs, text, ms}
  let current = null;
  let chip = null;
  let chipTimer = null;
  let tick = null;

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  function mount() {
    if (host || !enabled) return;
    host = document.createElement("div");
    host.id = "meeting-copilot-overlay";
    root = host.attachShadow({ mode: "closed" });
    // Стили — таблицей (adoptedStyleSheets): её не режут правила страницы о встроенных стилях; иначе — <style>.
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
      root.innerHTML = `<div class="ov" part="ov"></div>`;
    } catch {
      root.innerHTML = `<style>${CSS}</style><div class="ov" part="ov"></div>`;
    }
    document.documentElement.append(host);
    chrome.storage.local.get("ovPos").then(({ ovPos }) => ovPos && place(ovPos)).catch(() => {});
    render();
  }
  function unmount() {
    host?.remove();
    host = null;
    root = null;
    clearInterval(tick);
    tick = null;
  }
  const box = () => root?.querySelector(".ov");
  function place({ top, right }) {
    const b = box();
    if (!b) return;
    b.style.top = `${Math.max(0, Math.min(top, innerHeight - 60))}px`;
    b.style.right = `${Math.max(0, Math.min(right, innerWidth - 120))}px`;
  }

  // Ответ из текста агента или карточки: «Ответ:», «Почему:» с пунктами, «Факт:» / «Источник:».
  function parse(text = "") {
    const out = { answer: "", why: [], fact: "" };
    const rest = [];
    for (const raw of text.split("\n")) {
      const l = raw.replace(/\*\*/g, "").trim();
      if (!l) continue;
      let m;
      if ((m = l.match(/^-?\s*(?:Ответ|Сказать|Answer|Say)[^:]{0,20}:\s*(.+)$/i)) && !out.answer) out.answer = m[1];
      else if ((m = l.match(/^-?\s*(?:Факт|Fact|Источник|Source):\s*(.+)$/i))) out.fact = m[1];
      else if (/^-?\s*(Основания|Почему|Reasons|Why)[^:]*:?\s*$/i.test(l) || /^\((карточка встречи|meeting card)/.test(l)) continue;
      else if ((m = l.match(/^(?:\d+[.)]|[-•])\s+(.+)$/))) out.why.push(m[1]);
      else rest.push(l);
    }
    if (!out.answer) out.answer = rest.shift() ?? "";
    return out;
  }
  const notFound = (t) => /^\s*\**\s*(Не нашёл|Not found|В проекте нет)/i.test(t ?? "");
  const stepText = (s) => tr(s.code, s.arg ?? "");
  const tagHtml = (t) =>
    t.cardId?.startsWith("M") ? `<span class="tag meet">${esc(tr("tag.meeting", t.cardId))}</span>`
    : t.cardId ? `<span class="tag bank">${esc(tr("tag.bank", t.cardId))}</span>`
    : `<span class="tag">${esc(agentName)}${t.state === "done" && t.ms ? ` · ${esc(tr("sec", Math.round(t.ms / 1000)))}` : ""}</span>`;

  function render() {
    const b = box();
    if (!b) return;
    const pill = `<div class="pill ${paused ? "paused" : ""}" title="${esc(tr("ov.drag"))}"><button class="cam" title="${esc(tr("shot.title"))}" aria-label="${esc(tr("shot"))}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.4-2h5.8l1.4 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="13" r="3.6"/></svg></button><span class="wave"><b></b><b></b><b></b><b></b></span><b>Copilot</b><span>${esc(tr(paused ? "ov.paused" : "ov.listening"))}</span>${lastAnswer && !current ? `<span class="last">· ${esc(tr("ov.last", lastAnswer))}</span>` : ""}</div>`;
    const t = current != null ? threads.get(current) : null;
    let card = "";
    if (t) {
      const busy = t.state === "busy";
      const fail = t.state === "failed" || (t.state === "done" && notFound(t.text));
      const dot = busy ? "dot busy" : fail ? "dot bad" : "dot ok";
      const head = `<div class="head"><span class="${dot}"></span><span>${esc(tr(busy ? "ov.q" : "ov.answer"))} · <b>${esc(whoLabel(t.who))}</b></span>${tagHtml(t)}<button class="x" title="${esc(tr("ov.close"))}" aria-label="${esc(tr("ov.close"))}">✕</button></div>`;
      if (busy) {
        const steps = t.steps.map((s, i) => {
          const last = i === t.steps.length - 1;
          return `<li class="${last ? "now" : "done"}"><span class="i">${last ? "◌" : "✓"}</span><span class="t">${esc(stepText(s))}</span>${s.d ? `<span class="d">${esc(s.d)}</span>` : ""}</li>`;
        }).join("");
        card = `<div class="card">${head}<div class="q">«${esc(t.question)}»</div><ul class="steps">${steps}</ul>
          <div class="prog"><div class="track"><div class="fill"></div></div><div class="lbl"><span class="el"></span><span>${esc(tr("eta", Math.round((t.typicalMs ?? 30000) / 1000)))}</span></div></div></div>`;
      } else {
        const p = t.cardId && !t.text ? parse(t.card?.full) : parse(t.text);
        const small = fail ? " small" : "";
        card = `<div class="card">${head}<div class="q small">«${esc(t.question)}»</div><div class="a${small}">${esc(p.answer || t.text || "")}</div>` +
          (p.why.length ? `<ul class="why">${p.why.slice(0, 3).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : "") +
          (p.fact ? `<div class="src">${esc(tr("fact"))}${esc(p.fact)}</div>` : "") + `</div>`;
      }
    }
    b.innerHTML = pill + card + (chip ? `<div class="chip">${chip}</div>` : "");
    b.querySelector(".x")?.addEventListener("click", () => {
      current = null;
      render();
    });
    drag(b.querySelector(".pill"));
    // Камера в плашке — скриншот вкладки звонка; нажатие не двигает плашку.
    const cam = b.querySelector(".cam");
    cam?.addEventListener("pointerdown", (e) => e.stopPropagation());
    cam?.addEventListener("click", () => chrome.runtime.sendMessage({ target: "background", type: "shot" }).catch(() => {}));
    progress();
  }

  // Полоска: прошедшее время против обычного; до готовности — не дальше 92 %.
  function progress() {
    const t = current != null ? threads.get(current) : null;
    const el = root?.querySelector(".el");
    const fill = root?.querySelector(".fill");
    if (!t || t.state !== "busy" || !el) return;
    const s = (Date.now() - t.startAt) / 1000;
    el.textContent = tr("sec", Math.round(s));
    fill.style.width = `${Math.min(92, (s * 1000 / (t.typicalMs || 30000)) * 100)}%`;
  }

  function drag(pill) {
    if (!pill) return;
    pill.addEventListener("pointerdown", (e) => {
      const b = box();
      const r = b.getBoundingClientRect();
      const dx = e.clientX - r.left;
      const dy = e.clientY - r.top;
      pill.setPointerCapture(e.pointerId);
      const move = (ev) => place({ top: ev.clientY - dy, right: innerWidth - (ev.clientX - dx) - r.width });
      const up = () => {
        pill.removeEventListener("pointermove", move);
        pill.removeEventListener("pointerup", up);
        const nr = b.getBoundingClientRect();
        chrome.storage.local.set({ ovPos: { top: nr.top, right: innerWidth - nr.right } }).catch(() => {});
      };
      pill.addEventListener("pointermove", move);
      pill.addEventListener("pointerup", up);
    });
  }

  function showChip(html, ms = 4500) {
    chip = html;
    clearTimeout(chipTimer);
    chipTimer = setTimeout(() => {
      chip = null;
      render();
    }, ms);
    render();
  }

  function onEvent(ev) {
    switch (ev.kind) {
      case "stopped":
        listening = false;
        threads.clear();
        current = null;
        return unmount();
      case "profile":
        if (ev.uiLanguage) LANG = pick(ev.uiLanguage);
        agentName = ev.agent || (LANG === "ru" ? "Агент" : "Agent"); // без проекта — просто «Агент» на языке панели
        return render();
      case "live":
        listening = ev.listening;
        paused = ev.muted;
        if (!listening) return unmount();
        mount();
        return render();
      case "reset":
        threads.clear();
        current = null;
        lastAnswer = "";
        return render();
      case "card": {
        mount();
        const route = ev.decision?.route;
        const first = ev.manual ? "step.understood.manual" : ev.cardId ? "step.understood.card" : "step.understood.fact";
        const t = { who: ev.who, question: ev.question, manual: ev.manual, cardId: ev.cardId, card: ev.card, state: ev.cardId ? "done" : "busy",
          steps: [{ code: first, d: ev.decision?.ms && !ev.manual ? `Jev ${ev.decision.ms} ms` : "" }], startAt: Date.now(), typicalMs: 30000, text: "" };
        if (!ev.cardId && route !== "card") t.steps.push({ code: "step.noBank" });
        threads.set(ev.threadId, t);
        current = ev.threadId;
        if (ev.cardId) lastAnswer = parse(ev.card?.full).answer;
        return render();
      }
      case "agent": {
        const t = threads.get(ev.threadId);
        if (!t) return;
        if (ev.state === "start") {
          if (t.cardId) return; // карточка уже показана; ответ агента — в панели
          Object.assign(t, { state: "busy", startAt: Date.now(), typicalMs: ev.typicalMs ?? 30000 }); // время — от прихода события
        } else if (ev.state === "done") {
          if (t.cardId) return;
          Object.assign(t, { state: "done", text: ev.text, ms: ev.ms });
          lastAnswer = parse(ev.text).answer;
        } else {
          if (t.cardId) return;
          Object.assign(t, { state: "failed", text: tr("agent.failed", agentName, ev.code ? tr(ev.code, ...(ev.params ?? [])) : ev.text) });
        }
        current = ev.threadId;
        return render();
      }
      case "followup": {
        const t = threads.get(ev.threadId);
        if (!t || ev.role !== "agent") return;
        if (ev.state === "start") Object.assign(t, { state: "busy", startAt: Date.now(), typicalMs: ev.typicalMs ?? 30000, steps: [{ code: "step.followup" }], cardId: null });
        else if (ev.state === "done") Object.assign(t, { state: "done", text: ev.text, ms: ev.ms });
        else Object.assign(t, { state: "failed", text: ev.text });
        current = ev.threadId;
        return render();
      }
      case "progress": {
        const t = threads.get(ev.threadId);
        if (!t || t.state !== "busy") return;
        t.steps.push({ code: ev.code, arg: ev.arg });
        if (ev.threadId === current) render();
        return;
      }
      case "heard":
        mount();
        return showChip(esc(tr("heard", whoLabel(ev.who), ev.question.length > 90 ? `${ev.question.slice(0, 90)}…` : ev.question, tr(`kind.${ev.type}`))).replace(/^([^·]+)·/, "<b>$1</b>·"));
      case "shot":
        mount();
        return showChip(esc(tr("shot.saved", new Date(ev.at).toTimeString().slice(0, 8))), 1800);
      case "shot-error":
        mount();
        return showChip(esc(tr(ev.code, ev.detail ?? "")), 5000);
      case "error":
        if (ev.code === "skip.limitReached") showChip(esc(tr(ev.code, ...(ev.params ?? []))), 8000);
        return;
    }
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== "overlay" || !msg.ev) return;
    onEvent(msg.ev);
    if (!tick && host) tick = setInterval(progress, 500);
  });

  // Выключатель в настройках панели.
  chrome.storage.local.get("overlayOn").then(({ overlayOn }) => (enabled = overlayOn !== false)).catch(() => {});
  chrome.storage.onChanged.addListener((ch) => {
    if (!ch.overlayOn) return;
    enabled = ch.overlayOn.newValue !== false;
    if (!enabled) unmount();
    else if (listening) mount();
  });
})();
