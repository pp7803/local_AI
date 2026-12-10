import "server-only";
import { normalizeVietnamese } from "../intent";

interface LiveTopic {
  pattern: RegExp;
  subject: string;
  source: string;
}

// Topics whose answer changes daily; the offline model can only invent them.
const TOPICS: LiveTopic[] = [
  { pattern: /\bgia (?:vang|bac)\b|\bvang (?:sjc|9999|nhan)\b/, subject: "giá vàng", source: "website hoặc ứng dụng của SJC, PNJ, DOJI hay ngân hàng bạn dùng" },
  { pattern: /\bty gia\b|\b(?:usd|eur|euro|yen|jpy|won|krw|nhan dan te|cny|do la|do)\s*(?:\/|sang|ra|doi)\s*(?:vnd|viet nam dong|tien viet)\b/, subject: "tỷ giá", source: "website của Ngân hàng Nhà nước hoặc ngân hàng bạn giao dịch" },
  { pattern: /\bgia (?:xang|dau|dien|gas)\b/, subject: "giá xăng dầu/điện/gas", source: "thông báo của Bộ Công Thương, Petrolimex hoặc EVN" },
  { pattern: /\b(?:gia|ma) (?:co phieu|chung khoan)\b|\bvn-?index\b|\bgia (?:bitcoin|btc|eth|coin|tien ao)\b/, subject: "giá chứng khoán/tiền số", source: "sàn giao dịch hoặc ứng dụng chứng khoán chính thức" },
  { pattern: /\bthoi tiet\b|\b(?:co|dang|se) mua\b.*\b(?:khong|chua)\b|\bnhiet do (?:hom nay|bay gio|hien tai|ngay mai)\b|\bbao so\b/, subject: "thời tiết", source: "Trung tâm Dự báo Khí tượng Thủy văn quốc gia (nchmf.gov.vn) hoặc ứng dụng thời tiết" },
  { pattern: /\btin tuc\b|\btin moi nhat\b|\bket qua (?:xo so|bong da|tran)\b|\bxo so\b/, subject: "tin tức/kết quả mới nhất", source: "báo điện tử hoặc trang chính thức" },
  { pattern: /\b(?:tong thong|thu tuong|chu tich nuoc|pho tong thong)\b/, subject: "người đang giữ chức vụ", source: "trang chính thức của chính phủ liên quan" },
];

const TIME_HINT = /\b(hom nay|bay gio|hien tai|hien nay|luc nay|moi nhat|ngay mai|tuan nay|thang nay|dang|bao nhieu|duong nhiem)\b/;
const OFFICE_HOLDER_QUESTION = /\b(?:tong thong|thu tuong|chu tich nuoc|pho tong thong)\b.*\bla ai\b/;
const LIVE_LOOKUP = /^(?:(?:hay|vui long|giup toi) )?(?:tra cuu|cap nhat|tim(?: kiem)?) (?:thong tin|tin tuc|tin) (?:moi nhat|moi|hien tai)(?=$|[ :：.!?])/;
const LOOKUP_HELP = "Bạn muốn tra cứu thông tin mới nhất về chủ đề nào? Ví dụ: ‘Tra cứu thông tin mới nhất về tổng thống Mỹ’.";
const NOT_A_LOOKUP = /^(?:(?:hay|vui long|giup toi) )?(?:dich|viet|tom tat|nhac lai|sua|giai thich|khong|dung tim|dung tra cuu)\b/;
const NO_WEB = /\b(?:dung(?: co)?|khong(?: can)?) (?:tra cuu|tim(?: kiem)?|goi mcp|dung (?:mcp|google|internet))\b/;
const LOCAL_QUESTION = /\b(?:may toi|may nay|may cua toi|may tinh cua toi|tep cua toi|tai lieu cua toi|du an cua toi|noi bo|mat khau|api key|clipboard)\b/;

export type LiveDataIntent = { kind: "search"; query: string; unavailable: string } | { kind: "clarify"; message: string };

/** Only send a standalone public-information question, never conversation history. */
export function classifyLiveData(query: string): LiveDataIntent | null {
  const original = query.trim();
  if (!original || /[\r\n]/.test(original) || /^["'“‘`]/u.test(original) || /\?\s*\S/u.test(original)) return null;
  const text = normalizeVietnamese(original);
  if (NOT_A_LOOKUP.test(text) || LOCAL_QUESTION.test(text)) return null;
  if (NO_WEB.test(text)) return { kind: "clarify", message: "Bạn đã yêu cầu không tra cứu. Mình sẽ không gửi truy vấn ra ngoài; nếu bạn cần thông tin đã cập nhật, hãy cho phép tra cứu." };
  const lookup = text.match(LIVE_LOOKUP);
  if (lookup) {
    const subject = text.slice(lookup[0].length).replace(/^[ :：.!?]+|[ :：.!?]+$/gu, "");
    if (!subject || /^(?:ve|cho)$/u.test(subject)) return { kind: "clarify", message: LOOKUP_HELP };
    if (original.length > 300) return { kind: "clarify", message: "Hãy rút gọn câu tra cứu còn tối đa 300 ký tự." };
    return { kind: "search", query: original, unavailable: "Không tra cứu được thông tin mới nhất, nên mình không thể xác nhận câu trả lời." };
  }
  const topic = TOPICS.find((candidate) => candidate.pattern.test(text));
  if (!topic) return null;
  // "Giá vàng là gì / vì sao giá vàng tăng" are knowledge questions, not live lookups.
  if ((!TIME_HINT.test(text) && !OFFICE_HOLDER_QUESTION.test(text)) || /\b(la gi|vi sao|tai sao|giai thich|anh huong|cach tinh|khai niem)\b/.test(text)) return null;
  if (original.length > 300) return { kind: "clarify", message: "Hãy rút gọn câu tra cứu còn tối đa 300 ký tự." };
  return { kind: "search", query: original, unavailable: `Chưa tra cứu được nên mình không biết ${topic.subject} hiện tại và sẽ không đoán. Bạn có thể kiểm tra tại ${topic.source}.` };
}

export function answerLiveData(query: string): string | null {
  const decision = classifyLiveData(query);
  return decision?.kind === "search" ? decision.unavailable : decision?.message ?? null;
}
