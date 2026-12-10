import { describe, expect, it } from "vitest";
import { prepareSapExport, takeSapExport } from "../src/lib/server/sap-export";

const params = { storage_location: "1042", date_from: "2025-01-01", date_to: "2025-01-31" };

describe("SAP export confirmation tokens", () => {
  it("is single-use", () => {
    const { confirmation } = prepareSapExport(params);
    expect(takeSapExport(confirmation)).toEqual(params);
    expect(() => takeSapExport(confirmation)).toThrow(/hiệu lực/);
  });

  it("expires after 5 minutes", () => {
    const now = Date.now();
    const { confirmation } = prepareSapExport(params, now);
    expect(() => takeSapExport(confirmation, now + 5 * 60_000 + 1)).toThrow(/hiệu lực/);
  });

  it("rejects unknown tokens", () => {
    expect(() => takeSapExport("00000000-0000-0000-0000-000000000000")).toThrow(/hiệu lực/);
  });
});
