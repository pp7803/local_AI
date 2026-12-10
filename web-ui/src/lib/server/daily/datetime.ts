import "server-only";
import { normalizeVietnamese } from "../intent";

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Chủ nhật
}

const WEEKDAYS = ["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Time zone used for "today/now" answers. Invalid values fall back to the host zone. */
export function resolveTimeZone(value: string | undefined = process.env.LOCAL_AI_TIMEZONE): string {
  const candidate = value?.trim();
  if (candidate) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: candidate });
      return candidate;
    } catch {
      // Fall through to host zone.
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function localDateParts(now: Date, timeZone: string): LocalDateParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
    weekday: WEEKDAY_INDEX[get("weekday")] ?? 0,
  };
}

function shiftDays(base: LocalDateParts, offset: number): LocalDateParts {
  const shifted = new Date(Date.UTC(base.year, base.month - 1, base.day + offset));
  return {
    ...base,
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  };
}

const pad = (value: number) => String(value).padStart(2, "0");

export function formatVietnameseDate(parts: LocalDateParts): string {
  return `${WEEKDAYS[parts.weekday]}, ngày ${pad(parts.day)}/${pad(parts.month)}/${parts.year}`;
}

/** One-line fact appended to the system policy so the model never guesses today's date. */
export function todayContextLine(now: Date, timeZone: string): string {
  return `Ngày hiện tại theo đồng hồ máy: ${formatVietnameseDate(localDateParts(now, timeZone))} (múi giờ ${timeZone}).`;
}

const DAY_OFFSETS: Array<[RegExp, number, string]> = [
  [/\bhom kia\b/, -2, "Hôm kia"],
  [/\bhom qua\b/, -1, "Hôm qua"],
  [/\bngay kia\b/, 2, "Ngày kia"],
  [/\bngay mai\b/, 1, "Ngày mai"],
  [/\bhom nay\b/, 0, "Hôm nay"],
];

// Other places or zones need data the local clock does not provide.
const OTHER_PLACE = /\b(mui gio|gmt|utc|nuoc ngoai|ben do|ben kia|o my|o nhat|o han|o anh|o phap|o uc|o duc|tokyo|london|new york|paris|seoul|sydney)\b/;
const ASKS_TIME = /\b(bay gio|hien tai|hien gio|luc nay|gio nay)\b.*\bmay gio\b|\bmay gio (roi|the|vay)\b|\bgio hien tai\b|\bxem gio\b/;
const ASKS_DATE = /\b(ngay (bao nhieu|may|gi)|thu may|thu gi|ngay thang)\b/;
const ASKS_YEAR = /\bnam nay\b.*\bnam (bao nhieu|may|gi)\b|\bnam nay la nam\b/;

/**
 * Deterministic answers for "what time/day is it" questions. The small model cannot
 * know the clock, so these are answered from the server clock instead of generated.
 * Returns null when the question is not a simple local date/time question.
 */
export function answerDateTime(query: string, now: Date, timeZone: string): string | null {
  const text = normalizeVietnamese(query).replace(/[?!.,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (!text || text.length > 160 || OTHER_PLACE.test(text)) return null;
  const today = localDateParts(now, timeZone);
  const zoneNote = `(theo đồng hồ máy, múi giờ ${timeZone})`;

  if (ASKS_TIME.test(text)) {
    return `Bây giờ là ${pad(today.hour)}:${pad(today.minute)}, ${formatVietnameseDate(today)} ${zoneNote}.`;
  }
  if (ASKS_YEAR.test(text)) {
    return `Năm nay là năm ${today.year} ${zoneNote}.`;
  }
  if (ASKS_DATE.test(text)) {
    const match = DAY_OFFSETS.find(([pattern]) => pattern.test(text));
    if (!match) return null;
    const [, offset, label] = match;
    const target = shiftDays(today, offset);
    const verb = offset < 0 ? "là" : offset === 0 ? "là" : "sẽ là";
    return `${label} ${verb} ${formatVietnameseDate(target)} ${zoneNote}.`;
  }
  return null;
}
