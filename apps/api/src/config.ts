export interface AppConfig {
  port: number;
  gcpProjectId: string;
  gcpRegion: string;
  awsRegion: string;
  awsS3Bucket: string;
  awsPresignerRoleArn: string;
  entraTenantId: string;
  entraApiClientId: string;
  entraRequiredScope: string;
  callbackHmacSecret: string;
  corsOrigin: string;
}

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT || 8080);

  return {
    port: Number.isFinite(port) ? port : 8080,
    gcpProjectId: process.env.GCP_PROJECT_ID || "studynest-cse415",
    gcpRegion: process.env.GCP_REGION || "europe-west3",
    awsRegion: process.env.AWS_REGION || "eu-north-1",
    awsS3Bucket:
      process.env.AWS_S3_BUCKET || "studynest-materials-711419313796-eu-north-1",
    awsPresignerRoleArn:
      process.env.AWS_PRESIGNER_ROLE_ARN ||
      "arn:aws:iam::711419313796:role/studynest-gcp-s3-presigner",
    entraTenantId:
      process.env.ENTRA_TENANT_ID || "708fd725-93c6-4bc6-ad90-362a82d926fa",
    entraApiClientId:
      process.env.ENTRA_API_CLIENT_ID || "198dd5c5-a54d-47f9-8ce0-00b55d35f977",
    entraRequiredScope: process.env.ENTRA_REQUIRED_SCOPE || "access_as_user",
    callbackHmacSecret: process.env.CALLBACK_HMAC_SECRET || "",
    corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  };
}
