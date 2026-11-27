// Тексты — из _locales: язык интерфейса Chrome.
const msg = (k, ...a) => chrome.i18n.getMessage(k, a);
document.documentElement.lang = chrome.i18n.getUILanguage();
document.title = msg("micTitle");
for (const e of document.querySelectorAll("[data-msg]")) e.textContent = msg(e.dataset.msg);

document.getElementById("go").addEventListener("click", async () => {
  const out = document.getElementById("out");
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    out.textContent = msg("micDone");
  } catch (e) {
    out.textContent = msg("micFailed", e.message);
  }
});
