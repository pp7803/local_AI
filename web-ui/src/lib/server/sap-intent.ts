// Nhận diện yêu cầu "xuất MB51" trong chat. Không import server-only để test được độc lập.

export interface SapExportParams {
  storage_location: string;
  date_from: string; // YYYY-MM-DD
  date_to: string; // YYYY-MM-DD
  plant?: string;
  material?: string;
  batch?: string;
  movement_type?: string;
}

export type SapIntent =
  | { kind: "sap-export"; params: SapExportParams }
  | { kind: "clarify"; message: string };

const MAX_RANGE_DAYS = 366;

const strip = (value: string) =>
  value.replace(/[đĐ]/g, "d").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const pad = (n: number) => String(n).padStart(2, "0");

function isoDate(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function displayDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

function extractDates(raw: string): string[] | "invalid" {
  const found: Array<{ index: number; iso: string | null }> = [];
  const pattern = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b/g;
  for (const match of raw.matchAll(pattern)) {
    const iso = match[1] !== undefined
      ? isoDate(Number(match[3]), Number(match[2]), Number(match[1]))
      : isoDate(Number(match[4]), Number(match[5]), Number(match[6]));
    found.push({ index: match.index ?? 0, iso });
  }
  if (found.some((item) => item.iso === null)) return "invalid";
  return found.sort((a, b) => a.index - b.index).map((item) => item.iso as string);
}

function monthRange(text: string): [string, string] | "invalid" | null {
  const match = text.match(/\bthang\s*(\d{1,2})\s*(?:\/|-|nam)?\s*(\d{4})\b/);
  if (!match) return null;
  const month = Number(match[1]);
  const year = Number(match[2]);
  if (month < 1 || month > 12 || year < 2000 || year > 2100) return "invalid";
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return [`${year}-${pad(month)}-01`, `${year}-${pad(month)}-${pad(last)}`];
}

function pick(text: string, pattern: RegExp): string | undefined {
  const value = text.match(pattern)?.[1];
  return value ? value.toUpperCase() : undefined;
}

function rangeError(from: string, to: string): string | null {
  if (from > to) return "Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc.";
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  if (days > MAX_RANGE_DAYS) return `Khoảng ngày tối đa ${MAX_RANGE_DAYS} ngày mỗi lần xuất. Hãy chia nhỏ khoảng thời gian.`;
  return null;
}

const EXAMPLE = "Ví dụ: Xuất MB51 kho 1042 từ 01/01/2025 đến 31/01/2025.";

export function parseSapExportIntent(raw: string): SapIntent | null {
  const text = strip(raw);
  if (!/\bmb51\b/.test(text)) return null;
  if (!/\b(xuat|export|tai|lay|keo|chay)\b/.test(text)) return null;
  if (/\b(la gi|cach|huong dan|how to|giai thich|tai sao|vi sao|lam sao|lam the nao)\b/.test(text)) return null;
  if (/\b(dung|khong|ko)\s+(xuat|export|chay|lay|tai)\b/.test(text)) return null;

  const storage = text.match(/\b(?:kho|sloc|lgort|storage location)\s*[:=]?\s*((?=[a-z0-9]*\d)[a-z0-9]{4})\b/)?.[1]?.toUpperCase();
  if (!storage) return { kind: "clarify", message: `Bạn muốn xuất MB51 cho kho (Storage Location) nào? ${EXAMPLE}` };

  const dates = extractDates(raw);
  if (dates === "invalid") return { kind: "clarify", message: `Có ngày không hợp lệ. ${EXAMPLE}` };
  let from: string;
  let to: string;
  if (dates.length >= 2) {
    [from, to] = dates;
  } else if (dates.length === 0) {
    const month = monthRange(text);
    if (month === "invalid") return { kind: "clarify", message: `Tháng/năm không hợp lệ. ${EXAMPLE}` };
    if (!month) return { kind: "clarify", message: `Bạn muốn lấy dữ liệu trong khoảng ngày ghi sổ (Posting Date) nào? ${EXAMPLE}` };
    [from, to] = month;
  } else {
    return { kind: "clarify", message: `Cần cả ngày bắt đầu và ngày kết thúc. ${EXAMPLE}` };
  }
  const problem = rangeError(from, to);
  if (problem) return { kind: "clarify", message: problem };

  const params: SapExportParams = {
    storage_location: storage,
    date_from: from,
    date_to: to,
  };
  const plant = text.match(/\bplant\s*[:=]?\s*([a-z0-9]{4})\b/)?.[1]?.toUpperCase();
  const movement = pick(text, /\b(?:mvt|movement type|loai di chuyen|loai giao dich)\s*[:=]?\s*([a-z0-9]{1,3})\b/);
  const material = pick(text, /\b(?:material|vat tu|ma vat tu)\s*[:=]?\s*((?=[a-z0-9._-]*\d)[a-z0-9._-]{6,40})\b/);
  const batch = pick(text, /\bbatch\s*[:=]?\s*([a-z0-9]{3,20})\b/);
  if (plant) params.plant = plant;
  if (movement) params.movement_type = movement;
  if (material) params.material = material;
  if (batch) params.batch = batch;
  return { kind: "sap-export", params };
}

const KEYS = new Set(["storage_location", "date_from", "date_to", "plant", "material", "batch", "movement_type"]);
const PATTERNS: Record<string, RegExp> = {
  storage_location: /^[A-Za-z0-9]{4}$/,
  plant: /^[A-Za-z0-9]{4}$/,
  movement_type: /^[A-Za-z0-9]{1,3}$/,
  material: /^[A-Za-z0-9._-]{1,40}$/,
  batch: /^[A-Za-z0-9]{1,20}$/,
};

export function validateSapExportParams(value: unknown): { ok: true; params: SapExportParams } | { ok: false; message: string } {
  const bad = (message: string) => ({ ok: false as const, message });
  if (!value || typeof value !== "object" || Array.isArray(value)) return bad("params phải là object.");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !KEYS.has(key))) return bad("params có trường không được phép.");
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(input)) {
    if (item === undefined || item === "") continue;
    if (typeof item !== "string") return bad(`${key} phải là chuỗi.`);
    if (key !== "date_from" && key !== "date_to" && !PATTERNS[key].test(item)) return bad(`${key} không hợp lệ.`);
    out[key] = item;
  }
  if (!out.storage_location) return bad("Thiếu storage_location.");
  for (const key of ["date_from", "date_to"]) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(out[key] ?? "");
    if (!match || !isoDate(Number(match[1]), Number(match[2]), Number(match[3]))) return bad(`${key} không hợp lệ.`);
  }
  const problem = rangeError(out.date_from, out.date_to);
  if (problem) return bad(problem);
  return { ok: true, params: out as unknown as SapExportParams };
}

export function describeSapExport(params: SapExportParams): string {
  const lines = [
    `- Kho (Storage Location): **${params.storage_location}**`,
    `- Ngày ghi sổ (Posting Date): **${displayDate(params.date_from)} – ${displayDate(params.date_to)}**`,
  ];
  if (params.plant) lines.push(`- Plant: **${params.plant}**`);
  if (params.movement_type) lines.push(`- Movement Type: **${params.movement_type}**`);
  if (params.material) lines.push(`- Material: **${params.material}**`);
  if (params.batch) lines.push(`- Batch: **${params.batch}**`);
  return [
    "Mình sẵn sàng xuất báo cáo **MB51** từ SAP GUI đang đăng nhập trên máy này:",
    "",
    ...lines,
    "",
    "Bấm **Xác nhận xuất** bên dưới để bắt đầu. Quá trình mất khoảng 30–60 giây và điều khiển SAP trên máy; trong lúc chạy bạn đừng chạm chuột/bàn phím.",
  ].join("\n");
}
