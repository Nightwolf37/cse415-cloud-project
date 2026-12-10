import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { JWTVerifyGetKey } from "jose";
import crypto from "node:crypto";
import {
  AuthError,
  createEntraJwks,
  extractBearerToken,
  verifyEntraToken,
  type AuthenticatedUser,
} from "./auth/entra.js";
import { verifyHmacSignature } from "./auth/hmac.js";
import type { AppConfig } from "./config.js";
import type { S3Presigner } from "./services/aws-s3.js";
import type { StudyRepository } from "./services/firestore.js";
import {
  createCourseSchema,
  createMaterialSchema,
  createTaskSchema,
  processedCallbackSchema,
  sanitizeFilename,
  updateTaskSchema,
} from "./types.js";

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthenticatedUser;
    rawBody?: string;
  }
}

export interface BuildAppDeps {
  config: AppConfig;
  repo: StudyRepository;
  s3Presigner: S3Presigner;
  jwks?: JWTVerifyGetKey;
}

export function buildApp(deps: BuildAppDeps): FastifyInstance {
  const { config, repo, s3Presigner } = deps;
  const jwks = deps.jwks ?? createEntraJwks(config.entraTenantId);

  const app = Fastify({
    logger: true,
    bodyLimit: 1024 * 1024, // 1 MiB JSON body limit
  });

  // Preserve exact raw JSON body for HMAC verification on /internal/* callbacks
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string" },
    (req, body, done) => {
      const raw = typeof body === "string" ? body : body.toString("utf8");
      req.rawBody = raw;
      if (!raw.trim()) {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(raw));
      } catch (err) {
        done(err as Error);
      }
    },
  );

  // Simple CORS support for local dev (in prod Firebase Hosting proxies /api/**)
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (origin && (origin === config.corsOrigin || origin.endsWith(".web.app") || origin.endsWith(".firebaseapp.com"))) {
      reply.header("Access-Control-Allow-Origin", origin);
      reply.header("Vary", "Origin");
      reply.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
      reply.header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      return reply.code(204).send();
    }
  });

  async function requireEntraAuth(req: FastifyRequest, reply: FastifyReply) {
    try {
      const token = extractBearerToken(req.headers.authorization);
      req.user = await verifyEntraToken(
        token,
        {
          tenantId: config.entraTenantId,
          apiClientId: config.entraApiClientId,
          requiredScope: config.entraRequiredScope,
        },
        jwks,
      );
    } catch (err) {
      if (err instanceof AuthError) {
        return reply.code(err.statusCode).send({ error: err.message });
      }
      return reply.code(401).send({ error: "Unauthorized" });
    }
  }

  // Health check (public)
  app.get("/api/health", async () => ({
    status: "ok",
    service: "studynest-api",
    gcpRegion: config.gcpRegion,
    awsRegion: config.awsRegion,
    timestamp: new Date().toISOString(),
  }));

  // Current authenticated Entra user
  app.get("/api/me", { preHandler: requireEntraAuth }, async (req) => ({
    user: req.user,
  }));

  // --- Courses ---
  app.get("/api/courses", { preHandler: requireEntraAuth }, async (req) => {
    const courses = await repo.listCourses(req.user!.uid);
    return { courses };
  });

  app.post("/api/courses", { preHandler: requireEntraAuth }, async (req, reply) => {
    const parsed = createCourseSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "Invalid course payload",
        details: parsed.error.flatten(),
      });
    }
    const course = await repo.createCourse(req.user!.uid, parsed.data);
    return reply.code(201).send({ course });
  });

  app.delete<{ Params: { id: string } }>(
    "/api/courses/:id",
    { preHandler: requireEntraAuth },
    async (req, reply) => {
      const deleted = await repo.deleteCourse(req.user!.uid, req.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: "Course not found" });
      }
      return reply.code(204).send();
    },
  );

  // --- Tasks ---
  app.get<{ Querystring: { courseId?: string } }>(
    "/api/tasks",
    { preHandler: requireEntraAuth },
    async (req) => {
      const tasks = await repo.listTasks(req.user!.uid, req.query.courseId);
      return { tasks };
    },
  );

  app.post("/api/tasks", { preHandler: requireEntraAuth }, async (req, reply) => {
    const parsed = createTaskSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "Invalid task payload",
        details: parsed.error.flatten(),
      });
    }

    const course = await repo.getCourse(req.user!.uid, parsed.data.courseId);
    if (!course) {
      return reply.code(404).send({ error: "Course not found" });
    }

    const task = await repo.createTask(req.user!.uid, parsed.data);
    return reply.code(201).send({ task });
  });

  app.patch<{ Params: { id: string } }>(
    "/api/tasks/:id",
    { preHandler: requireEntraAuth },
    async (req, reply) => {
      const parsed = updateTaskSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid task update payload",
          details: parsed.error.flatten(),
        });
      }
      const task = await repo.updateTask(req.user!.uid, req.params.id, parsed.data);
      if (!task) {
        return reply.code(404).send({ error: "Task not found" });
      }
      return { task };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/tasks/:id",
    { preHandler: requireEntraAuth },
    async (req, reply) => {
      const deleted = await repo.deleteTask(req.user!.uid, req.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: "Task not found" });
      }
      return reply.code(204).send();
    },
  );

  // --- Materials (AWS S3 cross-cloud presigned uploads & downloads) ---
  app.get<{ Querystring: { taskId?: string } }>(
    "/api/materials",
    { preHandler: requireEntraAuth },
    async (req) => {
      const materials = await repo.listMaterials(req.user!.uid, req.query.taskId);
      return { materials };
    },
  );

  app.post("/api/materials", { preHandler: requireEntraAuth }, async (req, reply) => {
    const parsed = createMaterialSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: "Invalid material payload",
        details: parsed.error.flatten(),
      });
    }

    const task = await repo.getTask(req.user!.uid, parsed.data.taskId);
    if (!task) {
      return reply.code(404).send({ error: "Task not found" });
    }

    const materialId = crypto.randomUUID();
    const safeFilename = sanitizeFilename(parsed.data.filename);
    const canonicalKey = `uploads/${req.user!.uid}/${materialId}/${safeFilename}`;

    const material = await repo.createMaterial({
      id: materialId,
      uid: req.user!.uid,
      taskId: parsed.data.taskId,
      filename: parsed.data.filename,
      contentType: parsed.data.contentType,
      declaredSize: parsed.data.size,
      s3Key: canonicalKey,
      status: "pending",
    });

    const uploadUrl = await s3Presigner.createUploadUrl({
      key: canonicalKey,
      contentType: parsed.data.contentType,
    });

    return reply.code(201).send({ material, uploadUrl });
  });

  app.get<{ Params: { id: string } }>(
    "/api/materials/:id/download",
    { preHandler: requireEntraAuth },
    async (req, reply) => {
      const material = await repo.getMaterialByOwner(req.user!.uid, req.params.id);
      if (!material) {
        return reply.code(404).send({ error: "Material not found" });
      }
      if (material.status !== "clean") {
        return reply.code(409).send({
          error:
            material.status === "pending"
              ? "File is still being verified by AWS Lambda"
              : "File was quarantined after failing verification",
        });
      }

      const downloadUrl = await s3Presigner.createDownloadUrl({
        key: material.s3Key,
        filename: material.filename,
      });
      return { downloadUrl };
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/materials/:id",
    { preHandler: requireEntraAuth },
    async (req, reply) => {
      const deleted = await repo.deleteMaterial(req.user!.uid, req.params.id);
      if (!deleted) {
        return reply.code(404).send({ error: "Material not found" });
      }
      return reply.code(204).send();
    },
  );

  // --- Internal AWS Lambda -> GCP Cloud Run HMAC-signed callback ---
  app.post<{ Params: { id: string } }>(
    "/internal/materials/:id/processed",
    async (req, reply) => {
      const timestampHeader = req.headers["x-studynest-timestamp"];
      const signatureHeader = req.headers["x-studynest-signature"];

      const check = verifyHmacSignature({
        secret: config.callbackHmacSecret,
        timestampHeader:
          typeof timestampHeader === "string" ? timestampHeader : undefined,
        signatureHeader:
          typeof signatureHeader === "string" ? signatureHeader : undefined,
        rawBody: req.rawBody ?? "",
      });

      if (!check.valid) {
        req.log.warn({ reason: check.reason }, "Rejected internal callback");
        return reply.code(401).send({ error: check.reason || "Unauthorized" });
      }

      const parsed = processedCallbackSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: "Invalid verification callback payload",
          details: parsed.error.flatten(),
        });
      }

      const updated = await repo.updateMaterialVerification(
        req.params.id,
        parsed.data,
      );
      if (!updated) {
        return reply.code(404).send({ error: "Material not found" });
      }

      req.log.info(
        {
          materialId: updated.id,
          status: updated.status,
          detectedType: updated.detectedType,
        },
        "Material verification result recorded from AWS Lambda",
      );

      return { material: updated };
    },
  );

  return app;
}
