// Выгрузка встречи со скриншотами: один HTML-файл (картинки внутри, открывается в любом браузере, печатается
// в PDF) или ZIP (стенограмма .md и папка скриншотов — после распаковки картинки видны в Obsidian, Typora, VS Code).
// Формат стенограммы свой и известный (transcript.js), поэтому разбираем его сами, без библиотек.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const bold = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
// Картинку — внутрь файла (data:), чтобы HTML был один и самодостаточный. Только из папки этой встречи.
const inline = (dir, rel) => {
  const file = join(dir, rel);
  if (!/^[\w-]+\/[\w-]+\.(jpe?g|png)$/i.test(rel) || !existsSync(file)) return null;
  return `data:image/${/png$/i.test(rel) ? "png" : "jpeg"};base64,${readFileSync(file).toString("base64")}`;
};

export function renderHtml(mdPath) {
  const dir = dirname(mdPath);
  const lines = readFileSync(mdPath, "utf-8").split("\n");
  const out = [];
  let quote = [];
  let table = [];
  const flushQuote = () => quote.length && (out.push(`<blockquote>${quote.map((q) => `<p>${bold(q)}</p>`).join("")}</blockquote>`), (quote = []));
  const flushTable = () => {
    if (!table.length) return;
    const rows = table.filter((r) => !/^\|[-| ]+\|$/.test(r)).map((r) => r.slice(1, -1).split("|").map((c) => c.trim()));
    out.push(`<table>${rows.map((r, i) => `<tr>${r.map((c) => (i ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`)).join("")}</tr>`).join("")}</table>`);
    table = [];
  };
  let title = "";
  for (const l of lines) {
    let m;
    if (!l.startsWith(">")) flushQuote();
    if (!l.startsWith("|")) flushTable();
    if ((m = l.match(/^# (.+)$/))) out.push(`<h1>${esc((title = m[1]))}</h1>`);
    else if ((m = l.match(/^## (.+)$/))) out.push(`<h2>${esc(m[1])}</h2>`);
    else if ((m = l.match(/^\[(\d\d:\d\d:\d\d)\] 📷 !\[[^\]]*\]\(([^)]+)\)/))) {
      const src = inline(dir, m[2]);
      out.push(src ? `<figure><img src="${src}" alt="${esc(m[1])}"><figcaption>📷 ${esc(m[1])}</figcaption></figure>` : `<p class="miss">📷 ${esc(m[1])} — нет файла</p>`);
    } else if ((m = l.match(/^\[(\d\d:\d\d:\d\d)\] \*\*(.+?)\*\* ?(.*)$/))) {
      const [who, to] = m[2].replace(/:$/, "").split(" → ");
      out.push(`<p class="line"><time>${esc(m[1])}</time> <b>${esc(who)}</b>${to ? ` <span class="to">→ ${esc(to)}</span>` : ""} ${esc(m[3])}</p>`);
    } else if (l.startsWith(">")) quote.push(l.replace(/^>\s?/, ""));
    else if (l.startsWith("|")) table.push(l.trim());
    else if (l.trim()) out.push(`<p>${bold(l)}</p>`);
  }
  flushQuote();
  flushTable();
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title || basename(mdPath))}</title><style>
:root { --bg: #fff; --fg: #1d1d1f; --mute: #6e6e73; --line: #e5e5ea; --soft: #f5f5f7; --acc: #0071e3; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1c1e; --fg: #f5f5f7; --mute: #98989d; --line: #3a3a3c; --soft: #2c2c2e; --acc: #0a84ff; } }
body { margin: 0 auto; max-width: 860px; padding: 32px 20px 64px; background: var(--bg); color: var(--fg); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; }
h1 { font-size: 24px; margin: 0 0 20px; } h2 { font-size: 18px; margin: 28px 0 10px; }
.line { margin: 6px 0; } .line time { color: var(--mute); font: 12px ui-monospace, Menlo, monospace; margin-right: 6px; }
.line .to { color: var(--mute); font-size: 13px; }
blockquote { margin: 8px 0 12px; padding: 10px 14px; border-left: 3px solid var(--acc); background: var(--soft); border-radius: 0 10px 10px 0; }
blockquote p { margin: 3px 0; }
figure { margin: 12px 0 16px; } figure img { max-width: 100%; border-radius: 10px; border: 1px solid var(--line); display: block; }
figcaption { color: var(--mute); font-size: 12px; margin-top: 4px; }
table { border-collapse: collapse; width: 100%; font-size: 14px; } th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
.miss { color: var(--mute); }
@media print { body { max-width: none; } figure { break-inside: avoid; } }
</style></head><body>
${out.join("\n")}
</body></html>`;
}

// ZIP без сжатия (stored): скриншоты уже сжаты (JPEG), текст маленький. Внутри — <встреча>.md и папка <встреча>/.
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};

export function zipFiles(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, "utf-8");
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); // UTF-8 имена
    head.writeUInt16LE(0, 8); head.writeUInt16LE(dosTime, 10); head.writeUInt16LE(dosDate, 12);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(nameBuf.length, 26); head.writeUInt16LE(0, 28);
    parts.push(head, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(0, 10); cen.writeUInt16LE(dosTime, 12); cen.writeUInt16LE(dosDate, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += head.length + nameBuf.length + data.length;
  }
  const cenSize = central.reduce((a, b) => a + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

export function zipMeeting(mdPath) {
  const stamp = basename(mdPath, ".md");
  const shots = join(dirname(mdPath), stamp);
  const files = [{ name: `${stamp}.md`, data: readFileSync(mdPath) }];
  if (existsSync(shots) && statSync(shots).isDirectory()) {
    for (const f of readdirSync(shots).sort()) if (/\.(jpe?g|png)$/i.test(f)) files.push({ name: `${stamp}/${f}`, data: readFileSync(join(shots, f)) });
  }
  return zipFiles(files);
}
