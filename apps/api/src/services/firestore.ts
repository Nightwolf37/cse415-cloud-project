import { Firestore } from "@google-cloud/firestore";
import crypto from "node:crypto";
import type { Course, StudyMaterial, StudyTask } from "../types.js";

export interface StudyRepository {
  listCourses(uid: string): Promise<Course[]>;
  getCourse(uid: string, courseId: string): Promise<Course | null>;
  createCourse(
    uid: string,
    input: { name: string; code: string; color: string },
  ): Promise<Course>;
  deleteCourse(uid: string, courseId: string): Promise<boolean>;

  listTasks(uid: string, courseId?: string): Promise<StudyTask[]>;
  getTask(uid: string, taskId: string): Promise<StudyTask | null>;
  createTask(
    uid: string,
    input: { courseId: string; title: string; notes: string; dueDate: string },
  ): Promise<StudyTask>;
  updateTask(
    uid: string,
    taskId: string,
    patch: Partial<Pick<StudyTask, "title" | "notes" | "dueDate" | "completed">>,
  ): Promise<StudyTask | null>;
  deleteTask(uid: string, taskId: string): Promise<boolean>;

  listMaterials(uid: string, taskId?: string): Promise<StudyMaterial[]>;
  getMaterialByOwner(uid: string, materialId: string): Promise<StudyMaterial | null>;
  createMaterial(
    input: Omit<StudyMaterial, "createdAt">,
  ): Promise<StudyMaterial>;
  updateMaterialVerification(
    materialId: string,
    patch: {
      status: "clean" | "rejected";
      sha256?: string;
      detectedType?: string;
      verifiedSize?: number;
      rejectionReason?: string;
    },
  ): Promise<StudyMaterial | null>;
  deleteMaterial(uid: string, materialId: string): Promise<boolean>;
}

export class FirestoreStudyRepository implements StudyRepository {
  private readonly db: Firestore;

  constructor(projectId?: string) {
    this.db = new Firestore({
      projectId,
      ignoreUndefinedProperties: true,
    });
  }

  private get courses() {
    return this.db.collection("courses");
  }

  private get tasks() {
    return this.db.collection("tasks");
  }

  private get materials() {
    return this.db.collection("materials");
  }

  async listCourses(uid: string): Promise<Course[]> {
    const snap = await this.courses.where("uid", "==", uid).get();
    return snap.docs
      .map((doc) => doc.data() as Course)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getCourse(uid: string, courseId: string): Promise<Course | null> {
    const doc = await this.courses.doc(courseId).get();
    if (!doc.exists) return null;
    const data = doc.data() as Course;
    return data.uid === uid ? data : null;
  }

  async createCourse(
    uid: string,
    input: { name: string; code: string; color: string },
  ): Promise<Course> {
    const course: Course = {
      id: crypto.randomUUID(),
      uid,
      name: input.name,
      code: input.code,
      color: input.color,
      createdAt: new Date().toISOString(),
    };
    await this.courses.doc(course.id).set(course);
    return course;
  }

  async deleteCourse(uid: string, courseId: string): Promise<boolean> {
    const existing = await this.getCourse(uid, courseId);
    if (!existing) return false;
    await this.courses.doc(courseId).delete();
    return true;
  }

  async listTasks(uid: string, courseId?: string): Promise<StudyTask[]> {
    const snap = await this.tasks.where("uid", "==", uid).get();
    return snap.docs
      .map((doc) => doc.data() as StudyTask)
      .filter((t) => (!courseId ? true : t.courseId === courseId))
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }

  async getTask(uid: string, taskId: string): Promise<StudyTask | null> {
    const doc = await this.tasks.doc(taskId).get();
    if (!doc.exists) return null;
    const data = doc.data() as StudyTask;
    return data.uid === uid ? data : null;
  }

  async createTask(
    uid: string,
    input: { courseId: string; title: string; notes: string; dueDate: string },
  ): Promise<StudyTask> {
    const now = new Date().toISOString();
    const task: StudyTask = {
      id: crypto.randomUUID(),
      uid,
      courseId: input.courseId,
      title: input.title,
      notes: input.notes,
      dueDate: input.dueDate,
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    await this.tasks.doc(task.id).set(task);
    return task;
  }

  async updateTask(
    uid: string,
    taskId: string,
    patch: Partial<Pick<StudyTask, "title" | "notes" | "dueDate" | "completed">>,
  ): Promise<StudyTask | null> {
    const existing = await this.getTask(uid, taskId);
    if (!existing) return null;

    const updated: StudyTask = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    await this.tasks.doc(taskId).set(updated);
    return updated;
  }

  async deleteTask(uid: string, taskId: string): Promise<boolean> {
    const existing = await this.getTask(uid, taskId);
    if (!existing) return false;
    await this.tasks.doc(taskId).delete();
    return true;
  }

  async listMaterials(uid: string, taskId?: string): Promise<StudyMaterial[]> {
    const snap = await this.materials.where("uid", "==", uid).get();
    return snap.docs
      .map((doc) => doc.data() as StudyMaterial)
      .filter((m) => (!taskId ? true : m.taskId === taskId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getMaterialByOwner(
    uid: string,
    materialId: string,
  ): Promise<StudyMaterial | null> {
    const doc = await this.materials.doc(materialId).get();
    if (!doc.exists) return null;
    const data = doc.data() as StudyMaterial;
    return data.uid === uid ? data : null;
  }

  async createMaterial(
    input: Omit<StudyMaterial, "createdAt">,
  ): Promise<StudyMaterial> {
    const material: StudyMaterial = {
      ...input,
      createdAt: new Date().toISOString(),
    };
    await this.materials.doc(material.id).set(material);
    return material;
  }

  async updateMaterialVerification(
    materialId: string,
    patch: {
      status: "clean" | "rejected";
      sha256?: string;
      detectedType?: string;
      verifiedSize?: number;
      rejectionReason?: string;
    },
  ): Promise<StudyMaterial | null> {
    const docRef = this.materials.doc(materialId);
    const snap = await docRef.get();
    if (!snap.exists) return null;

    const existing = snap.data() as StudyMaterial;
    const updated: StudyMaterial = {
      ...existing,
      status: patch.status,
      sha256: patch.sha256,
      detectedType: patch.detectedType,
      verifiedSize: patch.verifiedSize,
      rejectionReason: patch.rejectionReason,
      verifiedAt: new Date().toISOString(),
    };
    await docRef.set(updated);
    return updated;
  }

  async deleteMaterial(uid: string, materialId: string): Promise<boolean> {
    const existing = await this.getMaterialByOwner(uid, materialId);
    if (!existing) return false;
    await this.materials.doc(materialId).delete();
    return true;
  }
}
