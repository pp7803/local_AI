import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildContext } from "../src/lib/server/context";
import { answerDateTime, localDateParts, resolveTimeZone, todayContextLine } from "../src/lib/server/daily/datetime";
import { allDailyExamples, findDailyExamples } from "../src/lib/server/daily/examples";
import { answerLiveData } from "../src/lib/server/daily/live-data";
import { classifyIntent } from "../src/lib/server/intent";
import { dailyExamplesBlock, SYSTEM_POLICY } from "../src/lib/server/prompt";

// 2026-11-17 10:05 in Asia/Ho_Chi_Minh (UTC+7) is a Tuesday.
const NOW = new Date("2026-11-17T03:05:00Z");
const TZ = "Asia/Ho_Chi_Minh";

describe("daily Q&A dataset", () => {
  it("has unique ids, known topics and non-empty pairs", async () => {
    const raw = JSON.parse(await readFile(new URL("../src/lib/server/daily/daily-qa.json", import.meta.url), "utf8"));
    const examples = allDailyExamples();
    expect(examples.length).toBeGreaterThanOrEqual(60);
    expect(new Set(examples.map((example) => example.id)).size).toBe(examples.length);
    for (const example of examples) {
      expect(Object.keys(raw.topics)).toContain(example.topic);
      expect(example.question.trim()).not.toBe("");
      expect(example.answer.trim()).not.toBe("");
    }
  });

  it("does not leak eval prompts into the training set", async () => {
    const evalSet = JSON.parse(await readFile(new URL("../../eval/daily-cases.json", import.meta.url), "utf8"));
    const normalize = (value: string) => value.normalize("NFC").toLowerCase().trim();
    const questions = new Set(allDailyExamples().map((example) => normalize(example.question)));
    for (const testCase of evalSet.cases) expect(questions.has(normalize(testCase.messages.at(-1).content))).toBe(false);
  });

  it("routes every daily question to a plain answer, not a tool", () => {
    for (const example of allDailyExamples()) {
      expect({ id: example.id, decision: classifyIntent(example.question).kind }).toEqual({ id: example.id, decision: "answer" });
    }
  });

  it("does not mistake money or common words for close/open commands", () => {
    expect(classifyIntent("Mua 3 kg táo giá 45.000 đồng hết bao nhiêu tiền?")).toMatchObject({ kind: "answer" });
    expect(classifyIntent("Gửi 10 trieu dong lai 6% thi duoc bao nhieu")).toMatchObject({ kind: "answer" });
    expect(classifyIntent("Tất cả các tháng có bao nhiêu ngày?")).toMatchObject({ kind: "answer" });
    expect(classifyIntent("Đóng Notepad giúp tôi")).toMatchObject({ kind: "blocked" });
    expect(classifyIntent("tat notepad")).toMatchObject({ kind: "blocked" });
  });
});

describe("daily example retrieval", () => {
  it("finds topical examples for paraphrased questions", () => {
    expect(findDailyExamples("luộc trứng mất bao lâu")[0]?.id).toBe("K02");
    expect(findDailyExamples("nấu cơm nồi điện bao nhiêu nước vậy")[0]?.id).toBe("K01");
    expect(findDailyExamples("phím tắt sao chép trên windows")[0]?.id).toBe("O01");
    expect(findDailyExamples("Đổi 2,5 kg sang gam")).not.toContainEqual(expect.objectContaining({ topic: "cooking_home" }));
    expect(findDailyExamples("Làm sao để nhận biết tin nhắn lừa đảo?")[0]?.id).toBe("T07");
  });

  it("returns nothing for unrelated or empty input", () => {
    expect(findDailyExamples("")).toEqual([]);
    expect(findDailyExamples("Giải thích thuyết tương đối hẹp của Einstein")).toEqual([]);
    expect(findDailyExamples("x".repeat(5000))).toEqual([]);
  });

  it("formats examples as a reference block", () => {
    expect(dailyExamplesBlock([])).toBe("");
    expect(dailyExamplesBlock([{ question: "Q", answer: "A" }])).toContain("Hỏi: Q\nĐáp: A");
  });
});

describe("date and time answers", () => {
  it("reads local date parts in the configured zone", () => {
    expect(localDateParts(NOW, TZ)).toMatchObject({ year: 2026, month: 11, day: 17, hour: 10, minute: 5, weekday: 2 });
    expect(todayContextLine(NOW, TZ)).toContain("Thứ Ba, ngày 17/11/2026");
  });

  it("answers today, tomorrow, yesterday and current time deterministically", () => {
    expect(answerDateTime("Hôm nay là thứ mấy?", NOW, TZ)).toContain("Thứ Ba, ngày 17/11/2026");
    expect(answerDateTime("hom nay ngay bao nhieu", NOW, TZ)).toContain("17/11/2026");
    expect(answerDateTime("Ngày mai là ngày bao nhiêu?", NOW, TZ)).toContain("Thứ Tư, ngày 18/11/2026");
    expect(answerDateTime("Hôm qua là thứ mấy?", NOW, TZ)).toContain("Thứ Hai, ngày 16/11/2026");
    expect(answerDateTime("Bây giờ là mấy giờ?", NOW, TZ)).toContain("10:05");
    expect(answerDateTime("Năm nay là năm bao nhiêu?", NOW, TZ)).toContain("2026");
  });

  it("crosses month and year boundaries", () => {
    const newYearsEve = new Date("2026-12-31T05:00:00Z");
    expect(answerDateTime("Ngày mai là ngày mấy?", newYearsEve, TZ)).toContain("01/01/2027");
  });

  it("leaves other questions to the model", () => {
    expect(answerDateTime("Bây giờ ở New York là mấy giờ?", NOW, TZ)).toBeNull();
    expect(answerDateTime("1 tiếng có bao nhiêu giây?", NOW, TZ)).toBeNull();
    expect(answerDateTime("Những tháng nào có 31 ngày?", NOW, TZ)).toBeNull();
    expect(answerDateTime("Ngày Quốc khánh là ngày bao nhiêu?", NOW, TZ)).toBeNull();
  });

  it("falls back to a valid zone for invalid configuration", () => {
    expect(resolveTimeZone("Not/AZone")).not.toBe("Not/AZone");
    expect(resolveTimeZone("Asia/Tokyo")).toBe("Asia/Tokyo");
  });
});

describe("router: text tasks and programming questions stay local", () => {
  it.each([
    "Phân biệt tiến trình (process) và luồng (thread) ở mức cơ bản.",
    "Dịch sang tiếng Anh, chỉ trả về bản dịch: Tôi sẽ gửi báo cáo vào sáng mai.",
    "Viết lại ngắn gọn nhưng giữ đủ nguyên nhân và kết quả: Đồng bộ bị tạm dừng vì mạng mất kết nối.",
    "Tóm tắt nội dung và giữ rõ đây mới là đề xuất: Đề xuất chuyển lịch họp sang chiều thứ Năm.",
    "Tóm tắt quy trình: Yêu cầu được tiếp nhận, kiểm tra tính đầy đủ, rồi chuyển cho bộ phận phụ trách.",
    "Nêu một câu về kết quả thử nghiệm: Trong 30 lần chạy, 27 lần hoàn tất dưới 2 giây.",
    "Cho biết độ phức tạp thời gian của tìm kiếm nhị phân trên mảng đã sắp xếp.",
    "Trong JavaScript, biểu thức nào lấy phần tử đầu tiên của mảng arr? Chỉ trả biểu thức.",
  ])("%s", (question) => {
    expect(classifyIntent(question)).toEqual({ kind: "answer" });
  });

  it("still routes real machine requests", () => {
    expect(classifyIntent("Kiểm tra mạng hiện tại trên máy tôi.")).toMatchObject({ kind: "tool", name: "get_network_info" });
    expect(classifyIntent("Xem top process đang chiếm CPU trên máy tôi.")).toMatchObject({ kind: "tool", name: "get_top_processes" });
    expect(classifyIntent("Tìm file báo cáo trong Downloads.")).toMatchObject({ kind: "tool", name: "search_files" });
  });
});

describe("live data guard", () => {
  it("refuses to invent real-time prices, rates and weather", () => {
    expect(answerLiveData("Giá vàng hôm nay bao nhiêu một chỉ?")).toContain("không biết giá vàng");
    expect(answerLiveData("Tỷ giá USD hôm nay là bao nhiêu?")).toContain("tỷ giá");
    expect(answerLiveData("Thời tiết Hà Nội ngày mai thế nào?")).toContain("thời tiết");
    expect(answerLiveData("Giá xăng hiện tại bao nhiêu?")).toContain("xăng");
  });

  it("leaves knowledge questions and calculations to the model", () => {
    expect(answerLiveData("Giá vàng là gì và vì sao tăng?")).toBeNull();
    expect(answerLiveData("Vì sao thời tiết nồm ẩm?")).toBeNull();
    expect(answerLiveData("Áo giá 480.000 đồng giảm 25% thì còn bao nhiêu?")).toBeNull();
  });
});

describe("context with daily additions", () => {
  it("always includes required facts and examples when they fit", async () => {
    const result = await buildContext([{ role: "user", content: "Luộc trứng bao lâu?" }], 4096, 512, 768, async () => null, {
      required: "Ngày hiện tại: X",
      optional: "Ví dụ tham khảo",
    });
    expect(result.messages[0].content.startsWith(SYSTEM_POLICY)).toBe(true);
    expect(result.messages[0].content).toContain("Ngày hiện tại: X");
    expect(result.messages[0].content).toContain("Ví dụ tham khảo");
    expect(result.usedOptionalPolicy).toBe(true);
  });

  it("drops examples before dropping conversation history", async () => {
    const incoming = [
      { role: "user" as const, content: "a ".repeat(400) },
      { role: "assistant" as const, content: "b ".repeat(400) },
      { role: "user" as const, content: "Câu hỏi mới" },
    ];
    const result = await buildContext(incoming, 2048, 256, 256, async () => null, { optional: "ví dụ ".repeat(300) });
    expect(result.usedOptionalPolicy).toBe(false);
    expect(result.contextDropped).toBe(0);
    expect(result.messages[0].content).not.toContain("ví dụ");
  });
});
