import { describe, expect, it } from "vitest";
import { parseSapExportIntent, validateSapExportParams } from "../src/lib/server/sap-intent";

describe("parseSapExportIntent", () => {
  it("parses a full date range", () => {
    expect(parseSapExportIntent("Xuất MB51 kho 1042 từ 01/01/2025 đến 31/01/2025")).toEqual({
      kind: "sap-export",
      params: { storage_location: "1042", date_from: "2025-01-01", date_to: "2025-01-31" },
    });
  });

  it("parses ISO dates and extra filters", () => {
    expect(parseSapExportIntent("Xuất MB51 kho 1042 plant 1000 từ 2025-01-01 đến 2025-01-05 movement type z93 material 1251120506289")).toEqual({
      kind: "sap-export",
      params: {
        storage_location: "1042", date_from: "2025-01-01", date_to: "2025-01-05",
        plant: "1000", movement_type: "Z93", material: "1251120506289",
      },
    });
  });

  it("expands a month", () => {
    expect(parseSapExportIntent("Xuất MB51 kho 1042 tháng 2/2024 ra Excel")).toMatchObject({
      kind: "sap-export", params: { date_from: "2024-02-01", date_to: "2024-02-29" },
    });
  });

  it("asks when information is missing or invalid", () => {
    expect(parseSapExportIntent("Xuất MB51 từ 01/01/2025 đến 31/01/2025")).toMatchObject({ kind: "clarify" });
    expect(parseSapExportIntent("Xuất MB51 kho 1042")).toMatchObject({ kind: "clarify" });
    expect(parseSapExportIntent("Xuất MB51 kho 1042 ngày 01/01/2025")).toMatchObject({ kind: "clarify" });
    expect(parseSapExportIntent("Xuất MB51 kho 1042 từ 30/02/2025 đến 31/03/2025")).toMatchObject({ kind: "clarify" });
    expect(parseSapExportIntent("Xuất MB51 kho 1042 từ 31/01/2025 đến 01/01/2025")).toMatchObject({ kind: "clarify" });
    expect(parseSapExportIntent("Xuất MB51 kho 1042 từ 01/01/2020 đến 31/12/2025")).toMatchObject({ kind: "clarify" });
  });

  it("ignores questions, negations and unrelated text", () => {
    for (const query of ["MB51 là gì?", "Hướng dẫn cách xuất MB51 ra Excel", "Đừng xuất MB51 kho 1042", "Tìm file Excel", "Hôm nay thứ mấy?"]) {
      expect(parseSapExportIntent(query)).toBeNull();
    }
  });
});

describe("validateSapExportParams", () => {
  const base = { storage_location: "1042", date_from: "2025-01-01", date_to: "2025-01-31" };
  it("accepts valid params", () => {
    expect(validateSapExportParams(base)).toEqual({ ok: true, params: base });
  });
  it("rejects unknown keys, injection and bad dates", () => {
    expect(validateSapExportParams({ ...base, dir: "C:\\" }).ok).toBe(false);
    expect(validateSapExportParams({ ...base, material: "1; calc" }).ok).toBe(false);
    expect(validateSapExportParams({ ...base, storage_location: "10 42" }).ok).toBe(false);
    expect(validateSapExportParams({ ...base, date_to: "2025-02-30" }).ok).toBe(false);
    expect(validateSapExportParams({ ...base, date_from: "2026-01-01" }).ok).toBe(false);
    expect(validateSapExportParams(null).ok).toBe(false);
  });
});
