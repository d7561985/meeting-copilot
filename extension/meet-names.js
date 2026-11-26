// На странице Google Meet: кто сейчас говорит — по субтитрам Meet (их видишь только ты).
// Текст субтитров не берём (его даёт Deepgram), только имя и момент, когда его фраза менялась.
// Разметка Meet (проверена 26.11 на живом звонке): область субтитров, записи, имя, текст.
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
  setInterval(() => send({ captions: Boolean(document.querySelector(SEL.region) || document.querySelector(SEL.regionFallback)) }), 5000);
})();
