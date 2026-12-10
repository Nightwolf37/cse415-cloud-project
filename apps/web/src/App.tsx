import { InteractionRequiredAuthError } from "@azure/msal-browser";
import { useIsAuthenticated, useMsal } from "@azure/msal-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { getMeasurementId, trackEvent } from "./analytics/ga4";
import {
  api,
  uploadFileToS3,
  type Course,
  type HealthInfo,
  type StudyMaterial,
  type StudyTask,
} from "./api";
import { API_SCOPES, loginRequest } from "./auth/msalConfig";

const COURSE_COLORS = ["#4f46e5", "#0ea5e9", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6"];
const ALLOWED_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const MAX_BYTES = 10 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function App() {
  const { instance, accounts } = useMsal();
  const isAuthenticated = useIsAuthenticated();
  const activeAccount = accounts[0] ?? null;

  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [tasks, setTasks] = useState<StudyTask[]>([]);
  const [materials, setMaterials] = useState<StudyMaterial[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>("all");

  const [courseCode, setCourseCode] = useState("");
  const [courseName, setCourseName] = useState("");
  const [courseColor, setCourseColor] = useState(COURSE_COLORS[0]);

  const [taskTitle, setTaskTitle] = useState("");
  const [taskNotes, setTaskNotes] = useState("");
  const [taskDueDate, setTaskDueDate] = useState(
    () => new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
  );
  const [taskCourseId, setTaskCourseId] = useState("");

  const [uploadingTaskId, setUploadingTaskId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const getAccessToken = useCallback(async (): Promise<string> => {
    if (!activeAccount) {
      throw new Error("Please sign in first.");
    }
    try {
      const result = await instance.acquireTokenSilent({
        scopes: API_SCOPES,
        account: activeAccount,
      });
      return result.accessToken;
    } catch (err) {
      if (err instanceof InteractionRequiredAuthError) {
        const result = await instance.acquireTokenPopup({
          scopes: API_SCOPES,
          account: activeAccount,
        });
        return result.accessToken;
      }
      throw err;
    }
  }, [activeAccount, instance]);

  const loadAll = useCallback(async () => {
    if (!isAuthenticated || !activeAccount) return;
    try {
      const token = await getAccessToken();
      const [cRes, tRes, mRes] = await Promise.all([
        api.listCourses(token),
        api.listTasks(token),
        api.listMaterials(token),
      ]);
      setCourses(cRes.courses);
      setTasks(tRes.tasks);
      setMaterials(mRes.materials);
      if (cRes.courses.length > 0 && !taskCourseId) {
        setTaskCourseId(cRes.courses[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load data");
    }
  }, [activeAccount, getAccessToken, isAuthenticated, taskCourseId]);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      void loadAll();
    }
  }, [isAuthenticated, loadAll]);

  // Auto-poll Firestore while any uploaded material is awaiting AWS Lambda verification
  const hasPendingMaterials = useMemo(
    () => materials.some((m) => m.status === "pending"),
    [materials],
  );

  useEffect(() => {
    if (!isAuthenticated || !hasPendingMaterials) return;
    const timer = window.setInterval(async () => {
      try {
        const token = await getAccessToken();
        const res = await api.listMaterials(token);
        setMaterials(res.materials);
      } catch {
        // Ignore transient poll errors
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [getAccessToken, hasPendingMaterials, isAuthenticated]);

  const handleSignIn = async () => {
    setError(null);
    try {
      await instance.loginPopup(loginRequest);
      trackEvent("login", { method: "microsoft_entra_id" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in cancelled");
    }
  };

  const handleSignOut = async () => {
    setCourses([]);
    setTasks([]);
    setMaterials([]);
    await instance.logoutPopup();
  };

  const handleCreateCourse = async (e: FormEvent) => {
    e.preventDefault();
    if (!courseCode.trim() || !courseName.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getAccessToken();
      const { course } = await api.createCourse(token, {
        code: courseCode.trim(),
        name: courseName.trim(),
        color: courseColor,
      });
      setCourses((prev) => [...prev, course]);
      setTaskCourseId(course.id);
      setCourseCode("");
      setCourseName("");
      trackEvent("create_course", { course_code: course.code });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create course");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCourse = async (id: string) => {
    setError(null);
    try {
      const token = await getAccessToken();
      await api.deleteCourse(token, id);
      setCourses((prev) => prev.filter((c) => c.id !== id));
      if (selectedCourseId === id) setSelectedCourseId("all");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete course");
    }
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    const targetCourse =
      selectedCourseId !== "all" ? selectedCourseId : taskCourseId || courses[0]?.id;
    if (!targetCourse) {
      setError("Create a course first before adding tasks.");
      return;
    }
    if (!taskTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const token = await getAccessToken();
      const { task } = await api.createTask(token, {
        courseId: targetCourse,
        title: taskTitle.trim(),
        notes: taskNotes.trim(),
        dueDate: taskDueDate,
      });
      setTasks((prev) =>
        [...prev, task].sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
      );
      setTaskTitle("");
      setTaskNotes("");
      trackEvent("create_task", { course_id: targetCourse });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create task");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTask = async (task: StudyTask) => {
    setError(null);
    try {
      const token = await getAccessToken();
      const nextCompleted = !task.completed;
      const { task: updated } = await api.updateTask(token, task.id, {
        completed: nextCompleted,
      });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      if (nextCompleted) {
        trackEvent("complete_task", { task_id: task.id });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update task");
    }
  };

  const handleDeleteTask = async (id: string) => {
    setError(null);
    try {
      const token = await getAccessToken();
      await api.deleteTask(token, id);
      setTasks((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete task");
    }
  };

  const handleUploadMaterial = async (taskId: string, file: File | undefined) => {
    if (!file) return;
    setError(null);
    setNotice(null);

    if (!ALLOWED_TYPES.has(file.type)) {
      setError("Only PDF, PNG, and JPEG files are supported.");
      return;
    }
    if (file.size === 0 || file.size > MAX_BYTES) {
      setError("File must be between 1 byte and 10 MB.");
      return;
    }

    setUploadingTaskId(taskId);
    setUploadProgress(5);
    try {
      const token = await getAccessToken();
      const { material, uploadUrl } = await api.requestUpload(token, {
        taskId,
        filename: file.name,
        contentType: file.type,
        size: file.size,
      });

      setMaterials((prev) => [material, ...prev]);

      await uploadFileToS3(uploadUrl, file, setUploadProgress);

      trackEvent("upload_material", {
        file_type: file.type,
        file_size_bytes: file.size,
      });
      setNotice(
        `Uploaded "${file.name}" directly to private AWS S3. Waiting for AWS Lambda verification...`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploadingTaskId(null);
      setUploadProgress(0);
    }
  };

  const handleDownloadMaterial = async (material: StudyMaterial) => {
    setError(null);
    try {
      const token = await getAccessToken();
      const { downloadUrl } = await api.getDownloadUrl(token, material.id);
      window.open(downloadUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate download link");
    }
  };

  const handleDeleteMaterial = async (id: string) => {
    setError(null);
    try {
      const token = await getAccessToken();
      await api.deleteMaterial(token, id);
      setMaterials((prev) => prev.filter((m) => m.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove material");
    }
  };

  const visibleTasks = useMemo(
    () =>
      selectedCourseId === "all"
        ? tasks
        : tasks.filter((t) => t.courseId === selectedCourseId),
    [selectedCourseId, tasks],
  );

  const courseMap = useMemo(
    () => new Map(courses.map((c) => [c.id, c])),
    [courses],
  );

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <div className="logo">SN</div>
          <div>
            <h1>StudyNest</h1>
            <p className="subtitle">Multi-Cloud Study Planner (GCP + AWS + Entra ID)</p>
          </div>
        </div>

        <div className="topbar-right">
          {health && (
            <span className="pill pill-ok" title="Live API Health">
              GCP {health.gcpRegion} ↔ AWS {health.awsRegion}
            </span>
          )}
          {getMeasurementId() && (
            <span className="pill pill-muted">GA4 {getMeasurementId()}</span>
          )}
          {isAuthenticated && activeAccount ? (
            <div className="user-box">
              <span className="user-name">
                {activeAccount.name || activeAccount.username}
              </span>
              <button className="btn btn-secondary" onClick={handleSignOut}>
                Sign out
              </button>
            </div>
          ) : (
            <button className="btn btn-primary" onClick={handleSignIn}>
              Sign in with Microsoft Entra ID
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="banner banner-error" role="alert">
          <span>{error}</span>
          <button className="banner-close" onClick={() => setError(null)}>
            ✕
          </button>
        </div>
      )}

      {notice && (
        <div className="banner banner-info">
          <span>{notice}</span>
          <button className="banner-close" onClick={() => setNotice(null)}>
            ✕
          </button>
        </div>
      )}

      {!isAuthenticated ? (
        <main className="hero">
          <div className="hero-card">
            <h2>Organize courses, tasks, and verified study materials</h2>
            <p>
              Sign in with your Microsoft Entra ID account to access your personal
              planner backed by Google Cloud Run, Firestore, private AWS S3 storage,
              and an event-driven AWS Lambda file verifier.
            </p>
            <div className="arch-grid">
              <div className="arch-tile">
                <strong>Google Cloud</strong>
                <span>Firebase Hosting · Cloud Run API · Firestore · Secret Manager</span>
              </div>
              <div className="arch-tile">
                <strong>Amazon Web Services</strong>
                <span>Private S3 Bucket · Event-Driven Lambda · Secrets Manager</span>
              </div>
              <div className="arch-tile">
                <strong>Identity & Analytics</strong>
                <span>Microsoft Entra ID (PKCE + JWKS) · Google Analytics 4</span>
              </div>
            </div>
            <button className="btn btn-primary btn-lg" onClick={handleSignIn}>
              Sign in with Microsoft Entra ID
            </button>
          </div>
        </main>
      ) : (
        <main className="workspace">
          <aside className="sidebar">
            <section className="card">
              <h2>Courses</h2>
              <ul className="course-list">
                <li>
                  <button
                    className={`course-item ${selectedCourseId === "all" ? "active" : ""}`}
                    onClick={() => setSelectedCourseId("all")}
                  >
                    <span className="dot" style={{ background: "#64748b" }} />
                    <span className="course-label">All courses</span>
                    <span className="count">{tasks.length}</span>
                  </button>
                </li>
                {courses.map((course) => {
                  const taskCount = tasks.filter((t) => t.courseId === course.id).length;
                  return (
                    <li key={course.id} className="course-row">
                      <button
                        className={`course-item ${selectedCourseId === course.id ? "active" : ""}`}
                        onClick={() => setSelectedCourseId(course.id)}
                      >
                        <span className="dot" style={{ background: course.color }} />
                        <span className="course-label">
                          <strong>{course.code}</strong> {course.name}
                        </span>
                        <span className="count">{taskCount}</span>
                      </button>
                      <button
                        className="icon-btn"
                        title="Delete course"
                        onClick={() => handleDeleteCourse(course.id)}
                      >
                        ×
                      </button>
                    </li>
                  );
                })}
              </ul>

              <form className="stack-form" onSubmit={handleCreateCourse}>
                <h3>Add course</h3>
                <input
                  type="text"
                  placeholder="Code (e.g. CSE415)"
                  value={courseCode}
                  onChange={(e) => setCourseCode(e.target.value)}
                  required
                />
                <input
                  type="text"
                  placeholder="Course name"
                  value={courseName}
                  onChange={(e) => setCourseName(e.target.value)}
                  required
                />
                <div className="color-picker">
                  {COURSE_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`color-swatch ${courseColor === c ? "selected" : ""}`}
                      style={{ background: c }}
                      onClick={() => setCourseColor(c)}
                      aria-label={`Select color ${c}`}
                    />
                  ))}
                </div>
                <button className="btn btn-primary" type="submit" disabled={busy}>
                  Add course
                </button>
              </form>
            </section>
          </aside>

          <section className="content">
            <div className="card">
              <h2>New Study Task</h2>
              <form className="task-form" onSubmit={handleCreateTask}>
                {selectedCourseId === "all" && (
                  <select
                    value={taskCourseId}
                    onChange={(e) => setTaskCourseId(e.target.value)}
                    required
                  >
                    <option value="">Select course...</option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  placeholder="Task title (e.g. Review Terraform state locking)"
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  required
                />
                <input
                  type="date"
                  value={taskDueDate}
                  onChange={(e) => setTaskDueDate(e.target.value)}
                  required
                />
                <input
                  type="text"
                  placeholder="Optional notes"
                  value={taskNotes}
                  onChange={(e) => setTaskNotes(e.target.value)}
                />
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={busy || courses.length === 0}
                >
                  Create task
                </button>
              </form>
            </div>

            <div className="card">
              <div className="section-header">
                <h2>Study Tasks ({visibleTasks.length})</h2>
                {hasPendingMaterials && (
                  <span className="pill pill-pending">
                    Polling AWS Lambda verification...
                  </span>
                )}
              </div>

              {visibleTasks.length === 0 ? (
                <p className="empty">
                  No tasks yet. Create a course and add your first study task above.
                </p>
              ) : (
                <div className="task-list">
                  {visibleTasks.map((task) => {
                    const course = courseMap.get(task.courseId);
                    const taskMaterials = materials.filter(
                      (m) => m.taskId === task.id,
                    );
                    const isUploading = uploadingTaskId === task.id;

                    return (
                      <article
                        key={task.id}
                        className={`task-card ${task.completed ? "completed" : ""}`}
                      >
                        <div className="task-head">
                          <label className="checkbox-row">
                            <input
                              type="checkbox"
                              checked={task.completed}
                              onChange={() => handleToggleTask(task)}
                            />
                            <span className="task-title">{task.title}</span>
                          </label>
                          <div className="task-meta">
                            {course && (
                              <span
                                className="course-tag"
                                style={{ background: course.color }}
                              >
                                {course.code}
                              </span>
                            )}
                            <span className="due-date">Due {task.dueDate}</span>
                            <button
                              className="icon-btn"
                              title="Delete task"
                              onClick={() => handleDeleteTask(task.id)}
                            >
                              ×
                            </button>
                          </div>
                        </div>

                        {task.notes && <p className="task-notes">{task.notes}</p>}

                        <div className="materials-box">
                          <div className="materials-header">
                            <span className="materials-title">
                              Study Materials (Private AWS S3 + Lambda Check)
                            </span>
                            <label className="btn btn-secondary btn-sm upload-btn">
                              {isUploading
                                ? `Uploading ${uploadProgress}%...`
                                : "Attach PDF / Image"}
                              <input
                                type="file"
                                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                                disabled={isUploading}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  e.target.value = "";
                                  void handleUploadMaterial(task.id, f);
                                }}
                              />
                            </label>
                          </div>

                          {taskMaterials.length > 0 && (
                            <ul className="materials-list">
                              {taskMaterials.map((mat) => (
                                <li key={mat.id} className="material-row">
                                  <div className="material-info">
                                    <span className="material-name">{mat.filename}</span>
                                    <span className="material-meta">
                                      {formatBytes(mat.verifiedSize ?? mat.declaredSize)}
                                      {mat.detectedType ? ` · ${mat.detectedType}` : ""}
                                      {mat.sha256
                                        ? ` · SHA-256 ${mat.sha256.slice(0, 12)}…`
                                        : ""}
                                    </span>
                                    {mat.rejectionReason && (
                                      <span className="rejection-text">
                                        {mat.rejectionReason}
                                      </span>
                                    )}
                                  </div>

                                  <div className="material-actions">
                                    {mat.status === "pending" && (
                                      <span className="badge badge-pending">
                                        Verifying in Lambda…
                                      </span>
                                    )}
                                    {mat.status === "clean" && (
                                      <>
                                        <span className="badge badge-clean">
                                          Verified ✓
                                        </span>
                                        <button
                                          className="btn btn-secondary btn-sm"
                                          onClick={() => handleDownloadMaterial(mat)}
                                        >
                                          Download
                                        </button>
                                      </>
                                    )}
                                    {mat.status === "rejected" && (
                                      <span className="badge badge-rejected">
                                        Quarantined ✕
                                      </span>
                                    )}
                                    <button
                                      className="icon-btn"
                                      title="Remove material"
                                      onClick={() => handleDeleteMaterial(mat.id)}
                                    >
                                      ×
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </main>
      )}
    </div>
  );
}
