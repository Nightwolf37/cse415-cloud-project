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

export interface HealthInfo {
  status: string;
  service: string;
  gcpRegion: string;
  awsRegion: string;
  timestamp: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

async function apiFetch<T>(
  path: string,
  accessToken: string | null,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
  health: () => apiFetch<HealthInfo>("/api/health", null),

  listCourses: (token: string) =>
    apiFetch<{ courses: Course[] }>("/api/courses", token),

  createCourse: (
    token: string,
    payload: { name: string; code: string; color: string },
  ) =>
    apiFetch<{ course: Course }>("/api/courses", token, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteCourse: (token: string, id: string) =>
    apiFetch<void>(`/api/courses/${encodeURIComponent(id)}`, token, {
      method: "DELETE",
    }),

  listTasks: (token: string, courseId?: string) => {
    const query = courseId ? `?courseId=${encodeURIComponent(courseId)}` : "";
    return apiFetch<{ tasks: StudyTask[] }>(`/api/tasks${query}`, token);
  },

  createTask: (
    token: string,
    payload: { courseId: string; title: string; notes: string; dueDate: string },
  ) =>
    apiFetch<{ task: StudyTask }>("/api/tasks", token, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateTask: (
    token: string,
    id: string,
    patch: Partial<Pick<StudyTask, "title" | "notes" | "dueDate" | "completed">>,
  ) =>
    apiFetch<{ task: StudyTask }>(`/api/tasks/${encodeURIComponent(id)}`, token, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  deleteTask: (token: string, id: string) =>
    apiFetch<void>(`/api/tasks/${encodeURIComponent(id)}`, token, {
      method: "DELETE",
    }),

  listMaterials: (token: string, taskId?: string) => {
    const query = taskId ? `?taskId=${encodeURIComponent(taskId)}` : "";
    return apiFetch<{ materials: StudyMaterial[] }>(`/api/materials${query}`, token);
  },

  requestUpload: (
    token: string,
    payload: {
      taskId: string;
      filename: string;
      contentType: string;
      size: number;
    },
  ) =>
    apiFetch<{ material: StudyMaterial; uploadUrl: string }>(
      "/api/materials",
      token,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  getDownloadUrl: (token: string, id: string) =>
    apiFetch<{ downloadUrl: string }>(
      `/api/materials/${encodeURIComponent(id)}/download`,
      token,
    ),

  deleteMaterial: (token: string, id: string) =>
    apiFetch<void>(`/api/materials/${encodeURIComponent(id)}`, token, {
      method: "DELETE",
    }),
};

export function uploadFileToS3(
  uploadUrl: string,
  file: File,
  onProgress: (pct: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl, true);
    xhr.setRequestHeader("Content-Type", file.type);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`S3 upload failed (HTTP ${xhr.status})`));
      }
    };

    xhr.onerror = () => reject(new Error("Network error during S3 upload"));
    xhr.send(file);
  });
}
