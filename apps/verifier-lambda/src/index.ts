import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from "@aws-sdk/client-secrets-manager";
import type { S3Event } from "aws-lambda";
import crypto from "node:crypto";
import type { Readable } from "node:stream";
import {
  detectMagicFileType,
  MAX_ALLOWED_BYTES,
  parseUploadKey,
  signCallbackPayload,
} from "./verify.js";

const awsRegion = process.env.AWS_REGION || "eu-north-1";
const s3 = new S3Client({ region: awsRegion });
const secretsManager = new SecretsManagerClient({ region: awsRegion });

let cachedCallbackSecret: string | null = null;

async function getCallbackSecret(): Promise<string> {
  if (cachedCallbackSecret) {
    return cachedCallbackSecret;
  }
  const secretArn = process.env.CALLBACK_SECRET_ARN;
  if (!secretArn) {
    throw new Error("CALLBACK_SECRET_ARN environment variable is not set");
  }
  const resp = await secretsManager.send(
    new GetSecretValueCommand({ SecretId: secretArn }),
  );
  if (!resp.SecretString) {
    throw new Error("Callback secret in AWS Secrets Manager is empty");
  }
  cachedCallbackSecret = resp.SecretString;
  return cachedCallbackSecret;
}

async function inspectStream(stream: Readable): Promise<{
  sha256: string;
  byteLength: number;
  header: Uint8Array;
}> {
  const hash = crypto.createHash("sha256");
  const headerBytes: number[] = [];
  let byteLength = 0;

  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    byteLength += buf.length;
    hash.update(buf);

    if (headerBytes.length < 16) {
      const needed = 16 - headerBytes.length;
      for (let i = 0; i < Math.min(needed, buf.length); i++) {
        headerBytes.push(buf[i]);
      }
    }
  }

  return {
    sha256: hash.digest("hex"),
    byteLength,
    header: new Uint8Array(headerBytes),
  };
}

async function quarantineObject(params: {
  bucket: string;
  sourceKey: string;
  uid: string;
  materialId: string;
  filename: string;
}): Promise<void> {
  const quarantineKey = `quarantine/${params.uid}/${params.materialId}/${params.filename}`;
  const encodedCopySource = `${params.bucket}/${params.sourceKey
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;

  await s3.send(
    new CopyObjectCommand({
      Bucket: params.bucket,
      CopySource: encodedCopySource,
      Key: quarantineKey,
    }),
  );

  await s3.send(
    new DeleteObjectCommand({
      Bucket: params.bucket,
      Key: params.sourceKey,
    }),
  );

  console.log(
    JSON.stringify({
      event: "material_quarantined",
      sourceKey: params.sourceKey,
      quarantineKey,
    }),
  );
}

async function notifyCloudRunApi(params: {
  materialId: string;
  payload: {
    status: "clean" | "rejected";
    sha256?: string;
    detectedType?: string;
    verifiedSize?: number;
    rejectionReason?: string;
  };
}): Promise<void> {
  const apiBaseUrl = (process.env.API_BASE_URL || "").replace(/\/+$/, "");
  if (!apiBaseUrl) {
    throw new Error("API_BASE_URL environment variable is not set");
  }

  const secret = await getCallbackSecret();
  const timestamp = String(Math.floor(Date.now() / 1000));
  const rawBody = JSON.stringify(params.payload);
  const signature = signCallbackPayload(secret, timestamp, rawBody);

  const url = `${apiBaseUrl}/internal/materials/${encodeURIComponent(params.materialId)}/processed`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-studynest-timestamp": timestamp,
      "x-studynest-signature": signature,
    },
    body: rawBody,
  });

  if (!response.ok) {
    const bodyText = await response.text();
    throw new Error(
      `Cloud Run callback failed with HTTP ${response.status}: ${bodyText}`,
    );
  }

  console.log(
    JSON.stringify({
      event: "cloud_run_notified",
      materialId: params.materialId,
      status: params.payload.status,
      detectedType: params.payload.detectedType,
    }),
  );
}

export async function handler(event: S3Event): Promise<void> {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const rawKey = record.s3.object.key;
    const decodedKey = decodeURIComponent(rawKey.replace(/\+/g, " "));
    const parsed = parseUploadKey(rawKey);

    if (!parsed) {
      console.log(
        JSON.stringify({
          event: "skip_unrecognized_key",
          bucket,
          key: decodedKey,
        }),
      );
      continue;
    }

    console.log(
      JSON.stringify({
        event: "verification_started",
        bucket,
        key: decodedKey,
        materialId: parsed.materialId,
      }),
    );

    const head = await s3.send(
      new HeadObjectCommand({ Bucket: bucket, Key: decodedKey }),
    );
    const contentLength = head.ContentLength ?? 0;

    if (contentLength <= 0 || contentLength > MAX_ALLOWED_BYTES) {
      const reason =
        contentLength <= 0
          ? "Uploaded file is empty"
          : `File size (${contentLength} bytes) exceeds 10 MB limit`;

      await quarantineObject({
        bucket,
        sourceKey: decodedKey,
        ...parsed,
      });

      await notifyCloudRunApi({
        materialId: parsed.materialId,
        payload: {
          status: "rejected",
          verifiedSize: contentLength,
          rejectionReason: reason,
        },
      });
      continue;
    }

    const obj = await s3.send(
      new GetObjectCommand({ Bucket: bucket, Key: decodedKey }),
    );
    if (!obj.Body) {
      throw new Error(`Empty S3 body for key ${decodedKey}`);
    }

    const { sha256, byteLength, header } = await inspectStream(
      obj.Body as Readable,
    );
    const detectedType = detectMagicFileType(header);

    if (detectedType === "unknown") {
      await quarantineObject({
        bucket,
        sourceKey: decodedKey,
        ...parsed,
      });

      await notifyCloudRunApi({
        materialId: parsed.materialId,
        payload: {
          status: "rejected",
          sha256,
          detectedType,
          verifiedSize: byteLength,
          rejectionReason:
            "Magic bytes do not match an allowed file type (PDF, PNG, or JPEG)",
        },
      });
      continue;
    }

    await notifyCloudRunApi({
      materialId: parsed.materialId,
      payload: {
        status: "clean",
        sha256,
        detectedType,
        verifiedSize: byteLength,
      },
    });
  }
}
