import crypto from "node:crypto";

const MAX_CLOCK_SKEW_SECONDS = 300; // 5 minutes

export function computeHmacSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
): string {
  const mac = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  return `sha256=${mac}`;
}

export function verifyHmacSignature(params: {
  secret: string;
  timestampHeader?: string;
  signatureHeader?: string;
  rawBody: string;
  nowSeconds?: number;
}): { valid: boolean; reason?: string } {
  const { secret, timestampHeader, signatureHeader, rawBody } = params;

  if (!secret) {
    return { valid: false, reason: "Server HMAC secret is not configured" };
  }
  if (!timestampHeader || !signatureHeader) {
    return { valid: false, reason: "Missing signature or timestamp headers" };
  }

  const ts = Number(timestampHeader);
  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > MAX_CLOCK_SKEW_SECONDS) {
    return { valid: false, reason: "Timestamp outside allowed window" };
  }

  const expected = computeHmacSignature(secret, timestampHeader, rawBody);
  const actualBuf = Buffer.from(signatureHeader, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (actualBuf.length !== expectedBuf.length) {
    return { valid: false, reason: "Invalid signature" };
  }

  const match = crypto.timingSafeEqual(actualBuf, expectedBuf);
  return match ? { valid: true } : { valid: false, reason: "Invalid signature" };
}
