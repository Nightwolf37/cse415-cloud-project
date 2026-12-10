import { z } from "zod";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_CONTENT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
] as const;

export interface Course {
  id: string;
  uid: string;
  name: string;
  code: string;
  color: string;
  createdAt: string;
}

export interface StudyTask {
  id: string;
  uid: string;
  courseId: string;
  title: string;
  notes: string;
  dueDate: string;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export type MaterialStatus = "pending" | "clean" | "rejected";

export interface StudyMaterial {
  id: string;
  uid: string;
  taskId: string;
  filename: string;
  contentType: string;
  declaredSize: number;
  s3Key: string;
  status: MaterialStatus;
  sha256?: string;
  detectedType?: string;
  verifiedSize?: number;
  rejectionReason?: string;
  createdAt: string;
  verifiedAt?: string;
}

export const createCourseSchema = z.object({
  name: z.string().trim().min(1, "Course name is required").max(100),
  code: z.string().trim().min(1, "Course code is required").max(24),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex code")
    .default("#4f46e5"),
});

export const createTaskSchema = z.object({
  courseId: z.string().trim().min(1, "Course is required").max(64),
  title: z.string().trim().min(1, "Task title is required").max(200),
  notes: z.string().trim().max(1000).default(""),
  dueDate: z.string().trim().min(1, "Due date is required").max(32),
});

export const updateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  notes: z.string().trim().max(1000).optional(),
  dueDate: z.string().trim().min(1).max(32).optional(),
  completed: z.boolean().optional(),
});

export const createMaterialSchema = z.object({
  taskId: z.string().trim().min(1, "Task ID is required").max(64),
  filename: z
    .string()
    .trim()
    .min(1, "Filename is required")
    .max(180)
    .refine((name) => !name.includes("/") && !name.includes("\\") && !name.includes(".."), {
      message: "Invalid filename",
    }),
  contentType: z.enum(ALLOWED_CONTENT_TYPES),
  size: z
    .number()
    .int()
    .positive("File cannot be empty")
    .max(MAX_UPLOAD_BYTES, "File exceeds 10 MB limit"),
});

export const processedCallbackSchema = z.object({
  status: z.enum(["clean", "rejected"]),
  sha256: z.string().min(1).max(128).optional(),
  detectedType: z.string().min(1).max(100).optional(),
  verifiedSize: z.number().int().nonnegative().optional(),
  rejectionReason: z.string().max(300).optional(),
});

export function sanitizeFilename(filename: string): string {
  const cleaned = filename.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_{2,}/g, "_");
  return cleaned.slice(0, 120) || "file";
}
