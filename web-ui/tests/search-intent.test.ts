import { describe, expect, it } from "vitest";
import { classifyIntent } from "../src/lib/server/intent";

it("only sends the original search term for an explicit Google command", () => {
  expect(classifyIntent('Hãy tra cứu Google: Cách sửa mảng trong TypeScript "không lỗi"')).toEqual({
    kind: "tool", name: "search_web", args: { query: 'Cách sửa mảng trong TypeScript "không lỗi"' },
  });
  expect(classifyIntent("Search on Google for Tết")).toMatchObject({ name: "search_web", args: { query: "Tết" } });
  expect(classifyIntent("Tìm trên Google")).toMatchObject({ kind: "clarify" });
  expect(classifyIntent(`Tìm Google: ${"x".repeat(301)}`)).toMatchObject({ kind: "clarify" });
  for (const query of ['Đừng tìm trên Google: lịch nghỉ', 'Giải thích cú pháp "Tìm trên Google: lịch nghỉ"', 'Google là gì?']) {
    expect(classifyIntent(query)).toEqual({ kind: "answer" });
  }
});

describe("file and folder search intent", () => {
  it("opens installed apps directly, including the egde typo", () => {
    for (const query of ["mở edge", "mở egde", "mở Microsoft Edge giúp tôi"]) {
      expect(classifyIntent(query)).toMatchObject({ kind: "launch-app" });
    }
    expect(classifyIntent("Đừng mở Edge")).toMatchObject({ kind: "answer" });
    expect(classifyIntent("Cách mở Edge là gì?")).toMatchObject({ kind: "answer" });
  });
  it.each([
    ["tìm thư mục có tên HPDQ-WORK", "Downloads", "HPDQ-WORK"],
    ['Tìm folder "HPDQ-WORK" trong Desktop', "Desktop", "HPDQ-WORK"],
    ["Tìm tệp tên là Báo cáo.xlsx trong Documents.", "Documents", "Báo cáo.xlsx"],
    ["Tìm tài liệu hóa đơn", "Downloads", "hóa đơn"],
  ])("%s", (query, folder, term) => {
    expect(classifyIntent(query)).toEqual({ kind: "tool", name: "search_files", args: { folder, query: term, limit: 8 } });
  });

  it("asks instead of silently searching outside supported roots", () => {
    expect(classifyIntent("Tìm thư mục HPDQ-WORK trong D:\\Projects")).toMatchObject({ kind: "clarify" });
    expect(classifyIntent("Tìm thư mục")).toMatchObject({ kind: "clarify" });
  });

  it("does not execute quoted, educational or negated requests", () => {
    for (const query of ['"Tìm thư mục HPDQ-WORK"', "Đừng tìm thư mục HPDQ-WORK", "Hướng dẫn cách tìm thư mục"])
      expect(classifyIntent(query)).toMatchObject({ kind: "answer" });
  });
});