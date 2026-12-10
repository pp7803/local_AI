import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildMessages } from "../src/lib/server/context";
import { answerDateTime, localDateParts, resolveTimeZone, todayContextLine } from "../src/lib/server/daily/datetime";
import { allDailyExamples, findDailyExamples } from "../src/lib/server/daily/examples";
import { answerLiveData } from "../src/lib/server/daily/live-data";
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

describe("messages sent to the model", () => {
  it("puts the server policy, required facts and examples in one system message", () => {
    const messages = buildMessages([{ role: "user", content: "Luộc trứng bao lâu?" }], { required: "Ngày hiện tại: X", optional: "Ví dụ tham khảo" });
    expect(messages[0].role).toBe("system");
    expect(messages[0].content.startsWith(SYSTEM_POLICY)).toBe(true);
    expect(messages[0].content).toContain("Ngày hiện tại: X");
    expect(messages[0].content).toContain("Ví dụ tham khảo");
    expect(messages.at(-1)).toEqual({ role: "user", content: "Luộc trứng bao lâu?" });
  });

  it("never trims the conversation, however long it is", () => {
    const history = Array.from({ length: 200 }, (_, index) => ({ role: index % 2 === 0 ? "user" as const : "assistant" as const, content: "x".repeat(8000) + index }));
    history.push({ role: "user", content: "Câu hỏi mới" });
    const messages = buildMessages(history);
    expect(messages).toHaveLength(history.length + 1);
    expect(messages.slice(1)).toEqual(history);
  });
});
