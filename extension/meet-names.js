// На странице Google Meet: кто сейчас говорит — по субтитрам Meet (их видишь только ты).
// Текст субтитров не берём (его даёт Deepgram), только имя и момент, когда его фраза менялась.
// Разметка Meet (проверена 26.11 на живом звонке): область субтитров, записи, имя, текст.
// Ещё раз в 5 с: название встречи (из календаря; код встречи — не название) и участники по плиткам видео —
// это работает и без субтитров. Разметку плиток на живом звонке ещё не проверяли: сервер пишет в журнал, что пришло.
(() => {
  const SEL = {
    region: '[role="region"].vNKgIf.UDinHf',
    regionFallback: '[role="region"][aria-label*="aption"], [role="region"][aria-label*="убтитр"]',
    entry: ".nMcdL",
    speaker: ".NWpY1d",
    text: ".ygicle",
  };
  const lastText = new WeakMap();
  let speaking = new Set();
  let captionsOn = null;

  function scan() {
    const region = document.querySelector(SEL.region) || document.querySelector(SEL.regionFallback);
    const on = Boolean(region);
    if (on !== captionsOn) {
      captionsOn = on;
      send({ captions: on });
    }
    if (!region) return;
    let entries = [...region.querySelectorAll(SEL.entry)];
    if (!entries.length) entries = [...region.children];
    for (const el of entries) {
      const name = (el.querySelector(SEL.speaker)?.textContent || el.innerText.split("\n")[0] || "").trim();
      const text = (el.querySelector(SEL.text)?.textContent || el.innerText).trim();
      if (name && text !== lastText.get(el)) {
        lastText.set(el, text);
        speaking.add(name);
      }
    }
  }

  function send(payload) {
    try {
      chrome.runtime.sendMessage({ target: "background", type: "speaker", payload }).catch(() => {});
    } catch {
      /* плагин перезагрузили — страница Meet ещё со старым скриптом */
    }
  }

  let pending = null;
  new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      scan();
    }, 120);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });

  // Раз в 400 мс — кто говорил; раз в 5 с — живы ли субтитры, даже если тихо.
  setInterval(() => {
    if (!speaking.size) return;
    send({ names: [...speaking] });
    speaking = new Set();
  }, 400);
  const CODE = /^[a-z]{3,4}-[a-z]{3,4}-[a-z]{3,4}$/i;
  function title() {
    const t = (document.querySelector("[data-meeting-title]")?.getAttribute("data-meeting-title") ||
      document.title.replace(/^(Google )?Meet\s*[-–—:]\s*/i, "")).trim();
    return t && !CODE.test(t) && !/^(Google )?Meet$/i.test(t) ? t.slice(0, 120) : null;
  }
  // Плитка участника: data-participant-id; имя — первая короткая строка её текста.
  function participants() {
    const names = new Set();
    for (const el of document.querySelectorAll("[data-participant-id]")) {
      // Строчные латинские слова — подписи иконок («frame person»), а не имена.
      const n = (el.innerText || "").split("\n").map((s) => s.trim()).find((s) => s.length >= 2 && s.length <= 40 && !/^[a-z_]+( [a-z_]+)*$/.test(s));
      if (n) names.add(n);
    }
    return [...names].slice(0, 30);
  }
  setInterval(
    () => send({ captions: Boolean(document.querySelector(SEL.region) || document.querySelector(SEL.regionFallback)), title: title(), participants: participants() }),
    5000,
  );
})();
