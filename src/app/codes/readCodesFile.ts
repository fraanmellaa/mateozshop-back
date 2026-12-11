/**
 * Lee los códigos de un archivo en el navegador: .xlsx (como los que manda
 * Casino Barcelona), .csv o .txt. Sin dependencias: el .xlsx es un zip y se
 * descomprime con DecompressionStream.
 *
 * Columna elegida: la que se llame «Código»/«Code»; si no hay, la primera
 * columna. En .txt, una línea por código.
 */

const CODE_HEADER = /^(c[oó]digo|codigo|code|cup[oó]n|coupon)s?$/i;

export async function readCodesFile(file: File): Promise<string[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx")) {
    return pickColumn(await readXlsx(await file.arrayBuffer()));
  }
  const text = await file.text();
  if (name.endsWith(".csv")) {
    const sep = (text.match(/;/g)?.length ?? 0) > (text.match(/,/g)?.length ?? 0) ? ";" : ",";
    const rows = text
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, "").trim()));
    return pickColumn(rows);
  }
  return splitCodes(text);
}

export function splitCodes(text: string): string[] {
  return text
    .split(/[\r\n,;\t]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

function pickColumn(rows: string[][]): string[] {
  if (rows.length === 0) return [];
  // Casino Barcelona exporta «Código» con la ó estropeada: se compara sin
  // acentos ni caracteres raros.
  const header = rows[0].map((h) =>
    h.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/gi, "")
  );
  let col = header.findIndex((h) => CODE_HEADER.test(h) || /^cdigos?$/i.test(h));
  if (col !== -1) return rows.slice(1).map((r) => (r[col] ?? "").trim()).filter(Boolean);

  // Sin cabecera reconocible: la columna con más valores con pinta de código
  // (no solo números, 6 caracteres o más).
  const looksLikeCode = (v: string | undefined) => !!v && v.trim().length >= 6 && !/^[\d.,\s]+$/.test(v.trim());
  const width = Math.max(...rows.map((r) => r.length));
  let best = 0;
  let bestScore = -1;
  for (let c = 0; c < width; c++) {
    const score = rows.filter((r) => looksLikeCode(r[c])).length;
    if (score > bestScore) {
      best = c;
      bestScore = score;
    }
  }
  col = best;
  const body = looksLikeCode(rows[0][col]) && rows.length > 1 && looksLikeCode(rows[1][col]) ? rows : rows.slice(1);
  return body.map((r) => (r[col] ?? "").trim()).filter(Boolean);
}

// ───────────────────────── xlsx mínimo ─────────────────────────

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buffer: ArrayBuffer): Promise<Map<string, string>> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // Fin del directorio central: firma 0x06054b50 cerca del final.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("El archivo no es un .xlsx válido");

  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const files = new Map<string, string>();
  const decoder = new TextDecoder("utf-8");

  for (let n = 0; n < count; n++) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const fileName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (!/^xl\/(sharedStrings\.xml|worksheets\/sheet1\.xml)$/.test(fileName)) continue;

    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const raw = bytes.subarray(start, start + compSize);
    const data = method === 0 ? raw : await inflateRaw(raw);
    files.set(fileName, decoder.decode(data));
  }
  return files;
}

function columnIndex(ref: string): number {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

async function readXlsx(buffer: ArrayBuffer): Promise<string[][]> {
  const files = await unzip(buffer);
  const sheetXml = files.get("xl/worksheets/sheet1.xml");
  if (!sheetXml) throw new Error("No encuentro la primera hoja del .xlsx");

  const parser = new DOMParser();
  const shared: string[] = [];
  const sharedXml = files.get("xl/sharedStrings.xml");
  if (sharedXml) {
    const doc = parser.parseFromString(sharedXml, "application/xml");
    for (const si of Array.from(doc.getElementsByTagName("si"))) {
      shared.push(Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join(""));
    }
  }

  const doc = parser.parseFromString(sheetXml, "application/xml");
  const rows: string[][] = [];
  for (const row of Array.from(doc.getElementsByTagName("row"))) {
    const out: string[] = [];
    for (const c of Array.from(row.getElementsByTagName("c"))) {
      const idx = columnIndex(c.getAttribute("r") ?? "A");
      const type = c.getAttribute("t");
      let value = "";
      if (type === "s") value = shared[Number(c.getElementsByTagName("v")[0]?.textContent ?? -1)] ?? "";
      else if (type === "inlineStr") value = Array.from(c.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("");
      else value = c.getElementsByTagName("v")[0]?.textContent ?? "";
      out[idx] = value.trim();
    }
    rows.push(Array.from(out, (v) => v ?? ""));
  }
  return rows;
}
