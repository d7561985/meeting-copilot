// Проверка без плагина: шлёт WAV (16 кГц, моно) на /audio как канал «они», микрофон — тишина. В реальном темпе.
// node stream-file.js <запись.wav>   (например, ../profile/test/…wav); PORT=8788 — на другой сервер
import { readFileSync } from "node:fs";
import WebSocket from "ws";

const wav = readFileSync(process.argv[2]);
const pcm = new Int16Array(wav.buffer.slice(wav.byteOffset + 44)); // заголовок WAV 44 байта
const ws = new WebSocket(`ws://127.0.0.1:${process.env.PORT || 8787}/audio`); // PORT=… — сервер на другом порту
ws.on("open", async () => {
  const frames = 1600; // 100 мс
  for (let i = 0; i < pcm.length; i += frames) {
    const chunk = pcm.subarray(i, i + frames);
    const out = new Int16Array(chunk.length * 2);
    chunk.forEach((v, j) => (out[j * 2 + 1] = v)); // канал 0 (я) — тишина, канал 1 (они) — запись
    ws.send(out.buffer);
    await new Promise((r) => setTimeout(r, 100));
  }
  setTimeout(() => ws.close(), 3000);
});
ws.on("close", () => console.log("отправлено"));
