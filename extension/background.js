// Клик по иконке на вкладке звонка: открыть панель и начать слушать эту вкладку + микрофон.
// Второй клик на той же вкладке — остановить. Звук обрабатывает offscreen-документ.
// Chrome усыпляет фон через ~30 с простоя — «что слушаю» храним в storage.session, а не в переменной.
// Шаги и ошибки пишем в лог локального сервера — их видно без консоли расширения.
const report = (text) =>
  fetch("http://127.0.0.1:8787/ext-log", { method: "POST", body: `[фон] ${text}` }).catch(() => {});

const getListening = async () => (await chrome.storage.session.get("listeningTab")).listeningTab ?? null;
const setListening = (id) => chrome.storage.session.set({ listeningTab: id });

// Версия 0.1 включила «клик по иконке только открывает панель», и Chrome это помнит:
// тогда onClicked не срабатывает. Выключаем при каждом запуске — панель открываем сами.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
report(`фон запущен, версия ${chrome.runtime.getManifest().version}`);

chrome.action.onClicked.addListener(async (tab) => {
  chrome.sidePanel.open({ tabId: tab.id }).catch((e) => report(`панель: ${e.message}`)); // до любых await
  try {
    const listening = await getListening();
    if (listening === tab.id && (await capturing())) return await stop("второй клик");
    if (listening !== null) await stop("клик на другой вкладке");
    report(`клик по вкладке «${tab.title}» ${tab.url?.slice(0, 60)}`);
    await start(tab);
  } catch (e) {
    report(`ошибка: ${e.message}`);
  }
});

async function start(tab, retry = true) {
  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
  } catch (e) {
    // Захват остался от прошлого раза (фон уснул и забыл о нём) — сбрасываем и пробуем снова.
    if (retry && /active stream/i.test(e.message)) {
      report("захват остался от прошлого раза — сбрасываю");
      await stop("сброс зависшего захвата");
      return start(tab, false);
    }
    throw e;
  }
  await ensureOffscreen();
  const r = await toOffscreen({ type: "start", streamId });
  report(`офскрин ответил: ${JSON.stringify(r)}`);
  if (r?.error === "mic") {
    // Офскрин не умеет спрашивать доступ к микрофону — спрашиваем один раз на своей странице.
    chrome.tabs.create({ url: chrome.runtime.getURL("mic.html") });
    return;
  }
  if (r?.error) return;
  await setListening(tab.id);
  chrome.action.setBadgeText({ tabId: tab.id, text: "ON" });
}

async function capturing() {
  if (!(await chrome.offscreen.hasDocument())) return false;
  return (await toOffscreen({ type: "state" }).catch(() => null))?.capturing ?? false;
}

// Офскрин может ещё не успеть подписаться на сообщения — пробуем несколько раз.
async function toOffscreen(msg) {
  for (let i = 0; i < 10; i++) {
    try {
      return await chrome.runtime.sendMessage({ target: "offscreen", ...msg });
    } catch (e) {
      if (i === 9) throw e;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

async function stop(reason) {
  if (await chrome.offscreen.hasDocument()) await toOffscreen({ type: "stop" }).catch(() => {});
  await clearListening();
  report(`стоп: ${reason}`);
}

async function clearListening() {
  const id = await getListening();
  if (id !== null) chrome.action.setBadgeText({ tabId: id, text: "" }).catch(() => {});
  // Оверлей на вкладке звонка — убрать: больше не слушаем.
  if (id !== null) chrome.tabs.sendMessage(id, { type: "overlay", ev: { kind: "stopped" } }).catch(() => {});
  await setListening(null);
}

// Офскрин остановился сам (вкладку закрыли) — убираем отметку.
// Страница Meet прислала, кто говорит по субтитрам, — передаём серверу (он сверит с голосами Deepgram).
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.target !== "background") return;
  if (msg.type === "stopped") clearListening();
  if (msg.type === "speaker") {
    fetch("http://127.0.0.1:8787/speaker", { method: "POST", body: JSON.stringify(msg.payload) }).catch(() => {});
  }
  // Событие для оверлея — на вкладку, которую слушаем (там его рисует overlay.js).
  if (msg.type === "overlay") getListening().then((id) => id !== null && chrome.tabs.sendMessage(id, { type: "overlay", ev: msg.ev }).catch(() => {}));
});

// Скриншот вкладки звонка — кнопкой в панели, в оверлее или клавишей. Снимаем видимую часть той вкладки, которую
// слушаем (право activeTab — от клика по иконке на ней), и отдаём серверу: он кладёт картинку в стенограмму.
async function shot() {
  const id = await getListening();
  if (id === null) return { error: "shot.notListening" };
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab?.active) return { error: "shot.notVisible" };
  try {
    const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 85 });
    const blob = await (await fetch(url)).blob();
    const r = await fetch("http://127.0.0.1:8787/shot", { method: "POST", body: blob });
    if (!r.ok) return { error: "shot.failed", detail: `${r.status} ${await r.text()}` };
    return { ok: true, ...(await r.json()) };
  } catch (e) {
    report(`скриншот: ${e.message}`);
    return { error: "shot.failed", detail: e.message };
  }
}
// Ошибку скриншота показываем там, откуда его не видно иначе, — в оверлее на вкладке звонка.
const shotError = async (r) => {
  const id = await getListening();
  if (r.error && id !== null) chrome.tabs.sendMessage(id, { type: "overlay", ev: { kind: "shot-error", code: r.error, detail: r.detail } }).catch(() => {});
  return r;
};
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.target !== "background" || msg.type !== "shot") return;
  shot().then(shotError).then(reply);
  return true;
});
chrome.commands.onCommand.addListener((cmd) => cmd === "take-shot" && shot().then(shotError));

chrome.tabs.onRemoved.addListener(async (id) => {
  if (id === (await getListening())) stop("вкладка закрыта");
});

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: "offscreen.html",
    reasons: ["USER_MEDIA"],
    justification: "Звук вкладки звонка и микрофона для распознавания на локальном сервере",
  });
}
