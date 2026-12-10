import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { AuthError, extractBearerToken, verifyEntraToken } from "../src/auth/entra.js";

describe("Entra ID JWT verification", () => {
  const config = {
    tenantId: "708fd725-93c6-4bc6-ad90-362a82d926fa",
    apiClientId: "198dd5c5-a54d-47f9-8ce0-00b55d35f977",
    requiredScope: "access_as_user",
  };

  let privateKey: CryptoKey;
  let jwks: ReturnType<typeof createLocalJWKSet>;

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const publicJwk = await exportJWK(pair.publicKey);
    publicJwk.kid = "test-kid";
    publicJwk.alg = "RS256";
    publicJwk.use = "sig";
    jwks = createLocalJWKSet({ keys: [publicJwk] });
  });

  it("extracts Bearer tokens and rejects missing headers", () => {
    expect(extractBearerToken("Bearer abc.def.ghi")).toBe("abc.def.ghi");
    expect(() => extractBearerToken(undefined)).toThrow(AuthError);
    expect(() => extractBearerToken("Basic xyz")).toThrow(AuthError);
  });

  it("accepts a valid Entra v2 access token with required scope", async () => {
    const token = await new SignJWT({
      oid: "user-object-id-123",
      name: "Furkan Senol",
      preferred_username: "furkan@example.com",
      scp: "access_as_user profile",
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-kid" })
      .setIssuer(`https://login.microsoftonline.com/${config.tenantId}/v2.0`)
      .setAudience(config.apiClientId)
      .setExpirationTime("5m")
      .sign(privateKey);

    const user = await verifyEntraToken(token, config, jwks);
    expect(user).toEqual({
      uid: "user-object-id-123",
      name: "Furkan Senol",
      email: "furkan@example.com",
      scopes: ["access_as_user", "profile"],
    });
  });

  it("rejects a token missing the required scope with 403", async () => {
    const token = await new SignJWT({
      oid: "user-123",
      scp: "other_scope",
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-kid" })
      .setIssuer(`https://login.microsoftonline.com/${config.tenantId}/v2.0`)
      .setAudience(`api://${config.apiClientId}`)
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifyEntraToken(token, config, jwks)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("rejects a token with wrong audience with 401", async () => {
    const token = await new SignJWT({
      oid: "user-123",
      scp: "access_as_user",
    })
      .setProtectedHeader({ alg: "RS256", kid: "test-kid" })
      .setIssuer(`https://login.microsoftonline.com/${config.tenantId}/v2.0`)
      .setAudience("wrong-client-id")
      .setExpirationTime("5m")
      .sign(privateKey);

    await expect(verifyEntraToken(token, config, jwks)).rejects.toMatchObject({
      statusCode: 401,
    });
  });
});
