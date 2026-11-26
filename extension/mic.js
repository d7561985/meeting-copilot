document.getElementById("go").addEventListener("click", async () => {
  const out = document.getElementById("out");
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
    out.textContent = "Готово. Закрой вкладку и снова нажми иконку плагина на вкладке звонка.";
  } catch (e) {
    out.textContent = `Не вышло: ${e.message}`;
  }
});
