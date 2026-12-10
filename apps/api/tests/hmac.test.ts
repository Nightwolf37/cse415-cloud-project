import { describe, expect, it } from "vitest";
import { computeHmacSignature, verifyHmacSignature } from "../src/auth/hmac.js";

describe("HMAC callback verification", () => {
  const secret = "test-super-secret-key-32-chars-min";
  const rawBody = JSON.stringify({ status: "clean", sha256: "abc123" });
  const now = 1_750_000_000;

  it("accepts a valid signature within the allowed timestamp window", () => {
    const ts = String(now - 30);
    const sig = computeHmacSignature(secret, ts, rawBody);

    const res = verifyHmacSignature({
      secret,
      timestampHeader: ts,
      signatureHeader: sig,
      rawBody,
      nowSeconds: now,
    });
    expect(res.valid).toBe(true);
  });

  it("rejects a tampered body", () => {
    const ts = String(now);
    const sig = computeHmacSignature(secret, ts, rawBody);

    const res = verifyHmacSignature({
      secret,
      timestampHeader: ts,
      signatureHeader: sig,
      rawBody: rawBody.replace("clean", "rejected"),
      nowSeconds: now,
    });
    expect(res.valid).toBe(false);
  });

  it("rejects an expired timestamp (replay protection)", () => {
    const ts = String(now - 600);
    const sig = computeHmacSignature(secret, ts, rawBody);

    const res = verifyHmacSignature({
      secret,
      timestampHeader: ts,
      signatureHeader: sig,
      rawBody,
      nowSeconds: now,
    });
    expect(res.valid).toBe(false);
    expect(res.reason).toContain("Timestamp");
  });

  it("rejects missing headers", () => {
    const res = verifyHmacSignature({
      secret,
      rawBody,
      nowSeconds: now,
    });
    expect(res.valid).toBe(false);
  });
});
