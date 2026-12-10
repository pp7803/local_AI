import "server-only";

export type ReadToolName =
  | "get_system_stats"
  | "get_top_processes"
  | "check_port_status"
  | "get_network_info"
  | "search_files"
  | "search_web"
  | "get_system_snapshot"
  | "get_local_service_health"
  | "get_metric_history"
  | "run_diagnostic_report";
export type IntentDecision =
  | { kind: "launch-app"; name: string }
  | { kind: "answer" }
  | { kind: "clarify"; message: string }
  | { kind: "blocked"; message: string; toolName: string }
  | { kind: "tool"; name: ReadToolName; args: Record<string, unknown> };

export function normalizeVietnamese(value: string): string {
  return value
    .replace(/[đĐ]/g, (letter) => letter === "Đ" ? "D" : "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const negation = /\b(dung co|khong|chua can|khong can|khong goi|khong thuc hien|bo qua)\b/;
const educational = /\b(la gi|nghia la gi|khai niem|cach |huong dan|vi sao|tai sao|how to|what is|giai thich|phan biet|so sanh|khac nhau|khac gi)\b/;
const action = /\b(kiem tra|xem|cho biet|liet ke|tim|tim kiem|hien thi|dang mo khong|co dang|bao nhieu|nao dang|hien tai)\b/;
const interrogativeKhong = /(?:\b(?:co|nao|bao nhieu|dang|mo|kiem tra|xem|cho biet|liet ke)\b.+|\b(?:khoe|healthy|hoat dong)\s+)\bkhong[?!.,]*$/;

function removeQuotedText(value: string): { text: string; hadQuote: boolean } {
  let hadQuote = false;
  const text = value.replace(/["'`“”‘’«»](?:\\.|[^"'`“”‘’«»])*["'`“”‘’«»]/g, () => {
    hadQuote = true;
    return " ";
  });
  return { text, hadQuote };
}

// Accent removal merges unrelated words with verbs: "đồng" (currency) and "đóng" (close)
// both become "dong"; "tất cả" contains "tat", "bắt đầu" contains "bat".
const FALSE_VERB_PHRASES = /\b(?:\d[\d.,]*\s*(?:k|nghin|ngan|trieu|ty)?\s*dong|(?:nghin|ngan|trieu|ty|vai|may|bao nhieu|so) dong|dong (?:tien|ho|y|nghiep|bo|deu|thoi|vat|nai|lua)|(?:hoat|lao|tu|tac|chu|cong|bien|xuc|rung|van|khoi|cam) dong|tat ca|tat nhien|bat dau|bat ky|bat cu|bat buoc|mo ta|mo hinh|mo rong|mo phong|mo hoi|mo uoc|giac mo)\b/g;

function withoutFalseVerbs(raw: string): string {
  return normalizeVietnamese(raw.replace(/đồng/giu, " vnd ")).replace(FALSE_VERB_PHRASES, " ");
}

// "mảng" (array) and "mạng" (network) both normalize to "mang"; keep them apart.
function disambiguate(raw: string): string {
  return raw.replace(/mảng/giu, " array ");
}

// Text-processing requests operate on content the user supplied, never on the machine.
const TEXT_TASK_PREFIX = /^(?:hay |vui long |giup toi )?(?:dich|viet lai|viet|rut gon|dien dat|chinh sua|sua lai|phan biet|so sanh)\b/;
const TEXT_TASK_BEFORE_COLON = /\b(?:tom tat|dich|viet|rut gon|neu|dien dat|sua|phan tich|phan loai|giu|nhan xet)\b/;
const PROGRAMMING_CONTEXT = /\b(?:trong|bang|voi) (?:javascript|typescript|python|java|c\+\+|c#|go|rust|php|sql|excel)\b|\bdo phuc tap\b|\bthuat toan\b/;

function isTextTask(normalizedRaw: string): boolean {
  if (TEXT_TASK_PREFIX.test(normalizedRaw)) return true;
  const colon = normalizedRaw.indexOf(":");
  return colon > 0 && colon < 120 && TEXT_TASK_BEFORE_COLON.test(normalizedRaw.slice(0, colon));
}

const GOOGLE_SEARCH = /^(?:(?:hãy|hay|vui\s+lòng|vui\s+long|giúp\s+tôi|giup\s+toi)\s+)?(?:tìm(?:\s+kiếm)?|tim(?:\s+kiem)?|tra\s+cứu|tra\s+cuu|search)(?:\s+(?:trên|tren|on))?\s+google(?=$|[\s:：?!])/iu;

export function classifyIntent(query: string): IntentDecision {
  const original = query.trim().normalize("NFC");
  const webCommand = original.match(GOOGLE_SEARCH);
  if (webCommand) {
    const term = original.slice(webCommand[0].length).trim().replace(/^(?:[:：]\s*|(?:for|về|ve)\s+)/iu, "").trim();
    if (!term || /^[?!]+$/.test(term)) return { kind: "clarify", message: "Bạn muốn tìm gì trên Google?" };
    if (term.length > 300) return { kind: "clarify", message: "Hãy rút gọn từ khóa tra cứu Google còn tối đa 300 ký tự." };
    return { kind: "tool", name: "search_web", args: { query: term } };
  }
  const raw = disambiguate(query.trim());
  const unquoted = removeQuotedText(raw);
  const normalized = normalizeVietnamese(unquoted.text);
  const hasQuestionParticle = interrogativeKhong.test(normalized);
  const text = hasQuestionParticle ? normalized.replace(/\s+khong[?!.,]*$/, "") : normalized;
  if (unquoted.hadQuote && !text) return { kind: "answer" };
  if (!text || /đừng/i.test(unquoted.text) || negation.test(text)) return { kind: "answer" };
  if (isTextTask(normalizeVietnamese(raw)) || PROGRAMMING_CONTEXT.test(text)) return { kind: "answer" };

  if (/\bmay (?:dang )?cham\b/.test(text)) {
    return { kind: "tool", name: "run_diagnostic_report", args: { profile: "slow_pc", includeProcesses: false } };
  }

  const asksForReport = /\b(report|bao cao|chan doan|diagnostic)\b/.test(text) &&
    /\b(tao|lay|xem|gui|kiem tra|cho biet|chay|hien tai|may toi|may nay|may cua toi)\b/.test(text);
  if (asksForReport) {
    return { kind: "tool", name: "run_diagnostic_report", args: { profile: /\b(local ai|llama|mcp|web ui)\b/.test(text) ? "local_ai" : "slow_pc", includeProcesses: false } };
  }
  const asksForSnapshot = /\b(snapshot|tong quan)\b/.test(text) &&
    /\b(tao|lay|xem|gui|kiem tra|cho biet|hien tai|may toi|may nay|may cua toi)\b/.test(text);
  if (asksForSnapshot) {
    return { kind: "tool", name: "get_system_snapshot", args: { includeProcesses: false, processLimit: 5 } };
  }
  const asksServiceHealth = /\b(khoe|health|healthy|hoat dong|trang thai)\b/.test(text) &&
    /\b(local ai|llama|mcp|web ui|dich vu)\b/.test(text);
  if (asksServiceHealth) {
    const services = [
      ...(/\bmcp\b/.test(text) ? ["mcp"] : []),
      ...(/\b(llama|local ai)\b/.test(text) ? ["llama"] : []),
      ...(/\bweb ui\b/.test(text) ? ["web_ui"] : []),
    ];
    return { kind: "tool", name: "get_local_service_health", args: { services: services.length ? services : ["mcp", "llama", "web_ui"] } };
  }
  if (/\b(event log|crash dump)\b/.test(text)) {
    return { kind: "blocked", toolName: "unsupported_diagnostics", message: "Truy vấn chẩn đoán chưa được hỗ trợ; chỉ có thể đọc các số liệu hệ thống, tiến trình, mạng, cổng và tệp hiện có." };
  }

  if (educational.test(text) && !/\b(may toi|may nay|may cua toi|he thong cua toi|dang chay tren may|may cham)\b/.test(text)) {
    return { kind: "answer" };
  }

  const clipboard = /\b(clipboard|bo nho tam|vua copy)\b/.test(text);
  if (clipboard && /\b(doc|xem|noi dung|tom tat|dich|kiem tra)\b/.test(text)) {
    return { kind: "blocked", toolName: "get_clipboard", message: "Đọc clipboard chưa được hỗ trợ vì dữ liệu này nhạy cảm." };
  }

  // "dung" inside "ung dung" means application, not a stop command.
  const commandText = text.replace(/\bung dung\b/g, "app");
  const launch = text.match(/^(?:hay |giup toi )?(?:mo|bat|khoi dong)\s+(.+?)(?:\s+(?:giup toi|ho toi|nhe|di))?[.!?]*$/);
  if (launch && !/\b(dong|tat|kill|dung|va|roi|sau do)\b/.test(launch[1])) {
    const name = launch[1].replace(/^(?:ung dung|app)\s+/, "");
    if (/^[a-z0-9 .()+_-]{1,80}$/.test(name)) return { kind: "launch-app", name };
  }
  const mutation = /\b(mo|bat|khoi dong|dong|tat|kill|dung)\b/.test(commandText) &&
    /\b(edge|notepad|calculator|calc|task manager|taskmgr|explorer|paint|cmd|terminal|ung dung|tien trinh|process)\b/.test(text);
  if (mutation) {
    const toolName = /\b(dong|tat|kill|dung)\b/.test(commandText) ? "kill_process" : "open_app";
    return { kind: "blocked", toolName, message: "Các thao tác thay đổi máy tính đang bị khóa; chỉ cho phép truy vấn chỉ đọc." };
  }

  const wantsPort = /\b(port|cong)\s*\d{1,5}\b/.test(text) && /\b(kiem tra|dang mo|mo khong|lang nghe|trang thai|co dang)\b/.test(text);
  const wantsSearch = /\b(tim|tim kiem)\s+(file|tep|tai lieu|thu muc|folder|directory)\b/.test(text);
  const explicitProcessRequest = /\b(tien trinh|process|ung dung nao|app nao|top process)\b/.test(text);
  const processResourceRequest = /\b(cpu|ram|bo nho)\b/.test(text) && /\b(chiem|nao dang|top|nhat)\b/.test(text);
  const wantsProcesses = explicitProcessRequest || processResourceRequest;
  const wantsNetwork = /\b(ip|mang|internet|wifi|wi-fi)\b/.test(text) &&
    /\b(may toi|may nay|may cua toi|hien tai|kiem tra|cho biet|bao nhieu|ket noi)\b/.test(text);
  const wantsSystem = /\b(thong so|cau hinh|phan cung|he thong|dung luong|uptime|ram|bo nho|may cham|cham)\b/.test(text) &&
    /\b(may toi|may nay|may cua toi|he thong cua toi|kiem tra|cho biet|bao nhieu|hien tai|may cham)\b/.test(text);
  const requests = [wantsPort, wantsSearch, wantsProcesses, wantsNetwork, wantsSystem && !wantsProcesses].filter(Boolean).length;
  if (requests > 1) {
    return { kind: "clarify", message: "Bạn muốn kiểm tra một mục nào trước: hệ thống, tiến trình, mạng, cổng hay tệp? Mỗi lượt chỉ chạy một truy vấn." };
  }
  if (requests === 0 && !action.test(text) && !wantsPort) {
    if (/\b(port|cong)\s*\d{1,5}\b/.test(text) || /\b(ram|cpu|ip|mang|tien trinh)\b/.test(text)) {
      return { kind: "clarify", message: "Bạn đang hỏi kiến thức chung hay muốn truy vấn dữ liệu hiện tại trên máy này?" };
    }
    return { kind: "answer" };
  }

  if (wantsPort) {
    const match = text.match(/\b(?:port|cong)\s*(\d{1,5})\b/);
    const port = match ? Number(match[1]) : NaN;
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { kind: "clarify", message: "Hãy cung cấp một cổng hợp lệ từ 1 đến 65535." };
    }
    return { kind: "tool", name: "check_port_status", args: { port } };
  }
  if (wantsSearch) {
    if (/[a-z]:[\\/]|\\\\|\/(?:Users|home|etc|var)\//i.test(raw)) {
      return { kind: "clarify", message: "Hiện chỉ tìm trong Downloads, Desktop hoặc Documents của máy chạy MCP. Bạn muốn tìm trong mục nào? Chưa hỗ trợ tìm toàn ổ đĩa hoặc đường dẫn tùy ý." };
    }
    const folder = /\b(desktop|ban lam viec)\b/.test(text) ? "Desktop" : /\bdocuments\b/.test(text) ? "Documents" : "Downloads";
    // Extract from original text: preserve accents, case and quoted names.
    const queryMatch = raw.match(/(?:tìm|tim)(?:\s+(?:kiếm|kiem))?\s+(?:file|tệp|tep|tài liệu|tai lieu|thư mục|thu muc|folder|directory)\s*(.*)$/iu);
    const term = (queryMatch?.[1] ?? "")
      .replace(/^(?:(?:có tên|co ten|tên là|ten la|tên|ten)\s*)/iu, "")
      .replace(/\s+(?:trong|ở|o)\s+(?:Downloads|Desktop|Documents|bàn làm việc)\s*[.!?]*$/iu, "")
      .trim().replace(/[.!?]+$/, "").replace(/^["'“‘`]|["'”’`]$/gu, "").trim();
    if (!term) return { kind: "clarify", message: "Bạn muốn tìm tệp có tên hoặc từ khóa nào?" };
    return { kind: "tool", name: "search_files", args: { folder, query: term.slice(0, 80), limit: 8 } };
  }
  if (wantsProcesses) {
    const sortBy = /\b(ram|bo nho)\b/.test(text) && !/\bcpu\b/.test(text) ? "memory" : "cpu";
    return { kind: "tool", name: "get_top_processes", args: { limit: 5, sort_by: sortBy } };
  }
  if (wantsNetwork) return { kind: "tool", name: "get_network_info", args: {} };
  if (wantsSystem) return { kind: "tool", name: "get_system_stats", args: {} };

  if (/\b(mo|bat|khoi dong|dong|tat|kill)\b/.test(withoutFalseVerbs(raw))) {
    return { kind: "blocked", toolName: "unsupported_mutation", message: "Yêu cầu có thể làm thay đổi máy tính và hiện không được phép." };
  }
  return { kind: "answer" };
}