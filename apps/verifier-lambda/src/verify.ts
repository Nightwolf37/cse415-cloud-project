import crypto from "node:crypto";

export const MAX_ALLOWED_BYTES = 10 * 1024 * 1024; // 10 MB

export type DetectedFileType =
  | "application/pdf"
  | "image/png"
  | "image/jpeg"
  | "unknown";

export interface ParsedUploadKey {
  uid: string;
  materialId: string;
  filename: string;
}

/**
 * Decodes an S3 event key (where spaces are '+' encoded) and extracts
 * uploads/{uid}/{materialId}/{filename}.
 */
export function parseUploadKey(rawKey: string): ParsedUploadKey | null {
  const decoded = decodeURIComponent(rawKey.replace(/\+/g, " "));
  const parts = decoded.split("/");
  if (parts.length < 4 || parts[0] !== "uploads") {
    return null;
  }
  const [, uid, materialId, ...rest] = parts;
  const filename = rest.join("/");
  if (!uid || !materialId || !filename) {
    return null;
  }
  return { uid, materialId, filename };
}

/**
 * Inspects file magic bytes to identify PDF, PNG, or JPEG regardless of file extension.
 */
export function detectMagicFileType(header: Uint8Array): DetectedFileType {
  // PDF: "%PDF-" (25 50 44 46 2D)
  if (
    header.length >= 5 &&
    header[0] === 0x25 &&
    header[1] === 0x50 &&
    header[2] === 0x44 &&
    header[3] === 0x46 &&
    header[4] === 0x2d
  ) {
    return "application/pdf";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    header.length >= 8 &&
    header[0] === 0x89 &&
    header[1] === 0x50 &&
    header[2] === 0x4e &&
    header[3] === 0x47 &&
    header[4] === 0x0d &&
    header[5] === 0x0a &&
    header[6] === 0x1a &&
    header[7] === 0x0a
  ) {
    return "image/png";
  }

  // JPEG: FF D8 FF
  if (
    header.length >= 3 &&
    header[0] === 0xff &&
    header[1] === 0xd8 &&
    header[2] === 0xff
  ) {
    return "image/jpeg";
  }

  return "unknown";
}

export function signCallbackPayload(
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
