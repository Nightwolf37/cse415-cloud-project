import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { AssumeRoleWithWebIdentityCommand, STSClient } from "@aws-sdk/client-sts";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const GCP_METADATA_IDENTITY_URL =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=sts.amazonaws.com&format=full";

export interface S3Presigner {
  createUploadUrl(params: {
    key: string;
    contentType: string;
  }): Promise<string>;
  createDownloadUrl(params: {
    key: string;
    filename: string;
  }): Promise<string>;
}

interface CachedCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  expiresAtMs: number;
}

export class FederatedAwsS3Presigner implements S3Presigner {
  private readonly awsRegion: string;
  private readonly bucket: string;
  private readonly roleArn: string;
  private readonly stsClient: STSClient;
  private cachedCreds: CachedCredentials | null = null;

  constructor(params: {
    awsRegion: string;
    bucket: string;
    roleArn: string;
  }) {
    this.awsRegion = params.awsRegion;
    this.bucket = params.bucket;
    this.roleArn = params.roleArn;
    // STS client does not need AWS credentials for AssumeRoleWithWebIdentity
    this.stsClient = new STSClient({ region: this.awsRegion });
  }

  private async fetchGcpIdentityToken(): Promise<string> {
    const res = await fetch(GCP_METADATA_IDENTITY_URL, {
      headers: { "Metadata-Flavor": "Google" },
    });
    if (!res.ok) {
      throw new Error(
        `Failed to mint GCP identity token from metadata server (HTTP ${res.status})`,
      );
    }
    return (await res.text()).trim();
  }

  private async getAwsCredentials(): Promise<CachedCredentials> {
    const now = Date.now();
    // Refresh 60s before expiry
    if (this.cachedCreds && this.cachedCreds.expiresAtMs - 60_000 > now) {
      return this.cachedCreds;
    }

    const webIdentityToken = await this.fetchGcpIdentityToken();
    const response = await this.stsClient.send(
      new AssumeRoleWithWebIdentityCommand({
        RoleArn: this.roleArn,
        RoleSessionName: "studynest-cloudrun-presigner",
        WebIdentityToken: webIdentityToken,
        DurationSeconds: 900,
      }),
    );

    const creds = response.Credentials;
    if (
      !creds?.AccessKeyId ||
      !creds.SecretAccessKey ||
      !creds.SessionToken ||
      !creds.Expiration
    ) {
      throw new Error("AWS STS did not return valid temporary credentials");
    }

    this.cachedCreds = {
      accessKeyId: creds.AccessKeyId,
      secretAccessKey: creds.SecretAccessKey,
      sessionToken: creds.SessionToken,
      expiresAtMs: creds.Expiration.getTime(),
    };
    return this.cachedCreds;
  }

  private async getS3Client(): Promise<S3Client> {
    if (!this.roleArn) {
      // Fallback to default AWS SDK credential chain for local development only
      return new S3Client({ region: this.awsRegion });
    }
    const creds = await this.getAwsCredentials();
    return new S3Client({
      region: this.awsRegion,
      credentials: {
        accessKeyId: creds.accessKeyId,
        secretAccessKey: creds.secretAccessKey,
        sessionToken: creds.sessionToken,
      },
    });
  }

  async createUploadUrl(params: {
    key: string;
    contentType: string;
  }): Promise<string> {
    const s3 = await this.getS3Client();
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ContentType: params.contentType,
    });
    return getSignedUrl(s3, command, { expiresIn: 300 });
  }

  async createDownloadUrl(params: {
    key: string;
    filename: string;
  }): Promise<string> {
    const s3 = await this.getS3Client();
    const safeName = params.filename.replace(/"/g, "");
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ResponseContentDisposition: `attachment; filename="${safeName}"`,
    });
    return getSignedUrl(s3, command, { expiresIn: 300 });
  }
}
