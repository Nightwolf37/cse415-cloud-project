import { describe, expect, it } from "vitest";
import {
  detectMagicFileType,
  parseUploadKey,
  signCallbackPayload,
} from "../src/verify.js";

describe("Lambda verifier helpers", () => {
  it("parses canonical S3 upload keys including URL-encoded characters", () => {
    const parsed = parseUploadKey(
      "uploads/user-123/mat-456/Week+1+Notes%20%28Final%29.pdf",
    );
    expect(parsed).toEqual({
      uid: "user-123",
      materialId: "mat-456",
      filename: "Week 1 Notes (Final).pdf",
    });

    expect(parseUploadKey("quarantine/user-123/mat-456/file.pdf")).toBeNull();
  });

  it("detects valid PDF, PNG, and JPEG magic bytes", () => {
    expect(detectMagicFileType(Buffer.from("%PDF-1.7\n"))).toBe(
      "application/pdf",
    );
    expect(
      detectMagicFileType(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
      ),
    ).toBe("image/png");
    expect(
      detectMagicFileType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])),
    ).toBe("image/jpeg");
  });

  it("flags spoofed files with non-matching magic bytes as unknown", () => {
    expect(detectMagicFileType(Buffer.from("MZ\x90\x00this-is-not-a-pdf"))).toBe(
      "unknown",
    );
    expect(detectMagicFileType(Buffer.from("plain text file"))).toBe("unknown");
  });

  it("produces deterministic sha256= HMAC signatures", () => {
    const sig1 = signCallbackPayload("secret-key", "1750000000", '{"a":1}');
    const sig2 = signCallbackPayload("secret-key", "1750000000", '{"a":1}');
    expect(sig1).toBe(sig2);
    expect(sig1).toMatch(/^sha256=[0-9a-f]{64}$/);
  });
});
