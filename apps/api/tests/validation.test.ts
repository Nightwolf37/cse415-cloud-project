import { describe, expect, it } from "vitest";
import { createMaterialSchema, MAX_UPLOAD_BYTES, sanitizeFilename } from "../src/types.js";

describe("Material input validation", () => {
  it("accepts valid PDF metadata", () => {
    const res = createMaterialSchema.safeParse({
      taskId: "task-1",
      filename: "lecture-01.pdf",
      contentType: "application/pdf",
      size: 1024,
    });
    expect(res.success).toBe(true);
  });

  it("rejects path traversal filenames and unsupported types", () => {
    expect(
      createMaterialSchema.safeParse({
        taskId: "task-1",
        filename: "../evil.pdf",
        contentType: "application/pdf",
        size: 100,
      }).success,
    ).toBe(false);

    expect(
      createMaterialSchema.safeParse({
        taskId: "task-1",
        filename: "script.exe",
        contentType: "application/octet-stream",
        size: 100,
      }).success,
    ).toBe(false);

    expect(
      createMaterialSchema.safeParse({
        taskId: "task-1",
        filename: "huge.pdf",
        contentType: "application/pdf",
        size: MAX_UPLOAD_BYTES + 1,
      }).success,
    ).toBe(false);
  });

  it("sanitizes filenames safely", () => {
    expect(sanitizeFilename("Week 1 Notes (Final)!.pdf")).toBe(
      "Week_1_Notes_Final_.pdf",
    );
  });
});
