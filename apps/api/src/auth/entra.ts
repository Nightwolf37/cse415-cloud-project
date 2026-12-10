import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export interface AuthenticatedUser {
  uid: string;
  name: string;
  email: string;
  scopes: string[];
}

export interface EntraAuthConfig {
  tenantId: string;
  apiClientId: string;
  requiredScope: string;
}

export class AuthError extends Error {
  public readonly statusCode: number;

  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
  }
}

export function createEntraJwks(tenantId: string): JWTVerifyGetKey {
  const jwksUrl = new URL(
    `https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`,
  );
  return createRemoteJWKSet(jwksUrl);
}

export function extractBearerToken(authHeader?: string): string {
  if (!authHeader) {
    throw new AuthError("Missing Authorization header", 401);
  }
  const [scheme, token] = authHeader.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== "bearer" || !token) {
    throw new AuthError("Invalid Authorization header format", 401);
  }
  return token;
}

export async function verifyEntraToken(
  token: string,
  config: EntraAuthConfig,
  jwks: JWTVerifyGetKey,
): Promise<AuthenticatedUser> {
  const expectedIssuers = [
    `https://login.microsoftonline.com/${config.tenantId}/v2.0`,
    `https://sts.windows.net/${config.tenantId}/`,
  ];

  const expectedAudiences = [
    config.apiClientId,
    `api://${config.apiClientId}`,
  ];

  let payload;
  try {
    const verified = await jwtVerify(token, jwks, {
      issuer: expectedIssuers,
      audience: expectedAudiences,
    });
    payload = verified.payload;
  } catch (err) {
    const reason = err instanceof Error ? err.message : "Token verification failed";
    throw new AuthError(`Unauthorized: ${reason}`, 401);
  }

  const rawScopes = typeof payload.scp === "string" ? payload.scp : "";
  const scopes = rawScopes.split(/\s+/).filter(Boolean);

  if (config.requiredScope && !scopes.includes(config.requiredScope)) {
    throw new AuthError(
      `Forbidden: missing required scope '${config.requiredScope}'`,
      403,
    );
  }

  const uid =
    (typeof payload.oid === "string" && payload.oid) ||
    (typeof payload.sub === "string" && payload.sub);

  if (!uid) {
    throw new AuthError("Unauthorized: token missing subject identifier", 401);
  }

  const name =
    (typeof payload.name === "string" && payload.name) || "StudyNest User";
  const email =
    (typeof payload.preferred_username === "string" &&
      payload.preferred_username) ||
    (typeof payload.email === "string" && payload.email) ||
    (typeof payload.upn === "string" && payload.upn) ||
    "";

  return { uid, name, email, scopes };
}
