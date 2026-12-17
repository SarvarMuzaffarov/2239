import {
  collection,
  doc,
  setDoc,
  getDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  getNeonAuthToken,
  setNeonAuthToken,
  clearNeonAuthToken,
  db,
} from '../lib/neonClient';
import {
  hashPassword,
  generateSalt,
  normalizePhone,
  isValidUzbekPhone,
  formatUzbekPhone,
  validatePasswordStrength,
} from '../lib/crypto';
import { logAuditAction, notifyCollectionMutated } from './firestoreService';
import { isValidDirection, canonicalizeDirection } from '../constants/directions';
import { offlineStore } from '../lib/offlineStore';
import { normalizeAdminPermissions, getFullAdminPermissions } from '../lib/permissions';
import type { UserAccount, StudentProfile, SupervisorProfile, UserRole, AdminPermissions } from '../types';

const SESSION_KEY = 'iqtidorli_talabalar_current_user_v1';

// Session Security: Max idle time 2 hours (120 minutes), absolute max 12 hours
export const MAX_IDLE_SESSION_MS = 2 * 60 * 60 * 1000; // 2 hours
export const MAX_ABSOLUTE_SESSION_MS = 12 * 60 * 60 * 1000; // 12 hours

// Brute-force protection constants
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export interface LoginRateLimitInfo {
  isLocked: boolean;
  remainingSeconds: number;
  failedCount: number;
}

export function isSessionExpired(user: UserAccount): boolean {
  const now = Date.now();
  if (user.sessionLastActiveAt && now - user.sessionLastActiveAt > MAX_IDLE_SESSION_MS) {
    return true;
  }
  if (user.sessionStartedAt && now - user.sessionStartedAt > MAX_ABSOLUTE_SESSION_MS) {
    return true;
  }
  return false;
}

export function refreshUserSessionActivity() {
  const isSession = !!sessionStorage.getItem(SESSION_KEY);
  const storage = isSession ? sessionStorage : localStorage;
  const raw = storage.getItem(SESSION_KEY);
  if (!raw) return;
  try {
    const cached = JSON.parse(raw) as UserAccount;
    if (isSessionExpired(cached)) {
      clearUserSession();
      return;
    }
    cached.sessionLastActiveAt = Date.now();
    storage.setItem(SESSION_KEY, JSON.stringify(cached));
  } catch {
    // ignore
  }
}

async function callAuthEndpoint<T = any>(
  payload: Record<string, any>,
  bearerToken?: string
): Promise<{ status: number; data: T & { ok?: boolean; error?: string } }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  const resp = await fetch('/api/auth', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  let data: any = null;
  try {
    data = await resp.json();
  } catch {
    data = {};
  }
  return { status: resp.status, data: data || {} };
}

/**
 * Rate limit state is checked authoritatively on the server during /api/auth login.
 */
export async function checkLoginRateLimit(_phone: string): Promise<LoginRateLimitInfo> {
  return { isLocked: false, remainingSeconds: 0, failedCount: 0 };
}

export async function verifyStoredSessionWithServer(): Promise<
  | { status: 'ok'; user: UserAccount }
  | { status: 'invalid' }
  | { status: 'offline' }
> {
  const cached = getCurrentUserSession();
  const token = getNeonAuthToken();
  if (!cached || !token) {
    return { status: 'invalid' };
  }
  try {
    const { status, data } = await callAuthEndpoint<{ user?: UserAccount; token?: string }>(
      { action: 'me' },
      token
    );
    if (status === 401 || status === 403) {
      clearUserSession();
      return { status: 'invalid' };
    }
    if (status >= 200 && status < 300 && data?.ok && data.user) {
      const fresh: UserAccount = {
        ...cached,
        ...data.user,
        sessionStartedAt: cached.sessionStartedAt || Date.now(),
        sessionLastActiveAt: Date.now(),
      };
      saveUserSession(fresh, undefined, data.token || token);
      return { status: 'ok', user: fresh };
    }
    return { status: 'offline' };
  } catch {
    return { status: 'offline' };
  }
}

export async function getCurrentStoredUser(): Promise<UserAccount | null> {
  const cached = getCurrentUserSession();
  if (!cached) return null;

  const verified = await verifyStoredSessionWithServer();
  if (verified.status === 'ok') return verified.user;
  if (verified.status === 'invalid') return null;
  return cached;
}

export function saveUserSession(user: UserAccount, rememberMe?: boolean, token?: string) {
  const now = Date.now();
  const sanitized: UserAccount = {
    ...user,
    passwordHash: '',
    salt: '',
    sessionStartedAt: user.sessionStartedAt || now,
    sessionLastActiveAt: now,
  };
  const str = JSON.stringify(sanitized);
  const existingLocal = Boolean(localStorage.getItem(SESSION_KEY) && !sessionStorage.getItem(SESSION_KEY));
  const useLocal = typeof rememberMe === 'boolean' ? rememberMe : existingLocal;

  if (useLocal) {
    localStorage.setItem(SESSION_KEY, str);
    sessionStorage.removeItem(SESSION_KEY);
  } else {
    sessionStorage.setItem(SESSION_KEY, str);
    localStorage.removeItem(SESSION_KEY);
  }

  if (token) {
    setNeonAuthToken(token, useLocal);
  } else {
    const curToken = getNeonAuthToken();
    if (curToken) {
      setNeonAuthToken(curToken, useLocal);
    }
  }
}

export function clearUserSession() {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
  clearNeonAuthToken();
}

/**
 * Checks if the system has at least one Super Admin.
 */
export async function checkSystemHasSuperAdmin(): Promise<boolean> {
  if (offlineStore.hasSuperAdmin()) {
    return true;
  }
  try {
    const { status, data } = await callAuthEndpoint<{ exists?: boolean }>({ action: 'checkSuperAdmin' });
    if (status >= 200 && status < 300 && data?.ok) {
      return Boolean(data.exists);
    }
  } catch {
    // ignore network error
  }
  return offlineStore.hasSuperAdmin();
}

/**
 * First-time initialization of Super Admin safely via server endpoint.
 */
export async function initializeFirstSuperAdmin(data: {
  fullName: string;
  phone: string;
  password: string;
}): Promise<UserAccount> {
  const normalized = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalized)) {
    throw new Error("Telefon raqami formati noto'g'ri. Masalan: +998 (90) 123-45-67");
  }

  const pwdCheck = validatePasswordStrength(data.password);
  if (!pwdCheck.isValid) {
    throw new Error("Parol xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
  }

  const { data: res } = await callAuthEndpoint<{ user?: UserAccount; token?: string }>({
    action: 'initSuperAdmin',
    fullName: data.fullName.trim(),
    phone: normalized,
    password: data.password,
  });

  if (!res?.ok || !res.user || !res.token) {
    throw new Error(res?.error || 'Super Admin yaratishda server xatoligi yuz berdi.');
  }

  offlineStore.saveItem('users', res.user);
  saveUserSession(res.user, false, res.token);
  return res.user;
}

/**
 * Student Registration (server-side verified with signed session token)
 */
export async function registerStudent(data: {
  fullName: string;
  phone: string;
  course: number;
  group: string;
  facultyOrField: string;
  supervisorId: string;
  customSupervisorName?: string;
  password: string;
}): Promise<{ user: UserAccount; student: StudentProfile }> {
  const normalized = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalized)) {
    throw new Error("Telefon raqami formati noto'g'ri. Masalan: +998 (90) 123-45-67");
  }

  if (!data.fullName.trim()) {
    throw new Error("F.I.Sh. (Familiya, Ism, Sharif) kiritilishi shart.");
  }

  if (!data.course || data.course < 1 || data.course > 5) {
    throw new Error("Iltimos, o'quv kursingizni to'g'ri tanlang.");
  }

  if (!data.group.trim()) {
    throw new Error("Guruh raqami yoki nomini kiriting.");
  }

  if (!data.facultyOrField || !data.facultyOrField.trim()) {
    throw new Error("Ta'lim yo'nalishi kiritilishi shart.");
  }

  if (!isValidDirection(data.facultyOrField)) {
    throw new Error("Noto'g'ri ta'lim yo'nalishi. Faqat rasmiy 18 ta yo'nalishdan birini tanlang.");
  }

  const canonicalFaculty = canonicalizeDirection(data.facultyOrField);

  const pwdCheck = validatePasswordStrength(data.password);
  if (!pwdCheck.isValid) {
    throw new Error("Parol xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
  }

  const { data: res } = await callAuthEndpoint<{
    user?: UserAccount;
    student?: StudentProfile;
    token?: string;
  }>({
    action: 'registerStudent',
    fullName: data.fullName.trim(),
    phone: normalized,
    course: Number(data.course),
    group: data.group.trim().toUpperCase(),
    facultyOrField: canonicalFaculty,
    supervisorId: data.supervisorId || '',
    customSupervisorName: data.customSupervisorName?.trim() || '',
    password: data.password,
  });

  if (!res?.ok || !res.user || !res.student || !res.token) {
    throw new Error(res?.error || "Ro'yxatdan o'tishda server xatoligi yuz berdi.");
  }

  offlineStore.saveItem('users', res.user);
  offlineStore.saveItem('students', res.student);
  notifyCollectionMutated('students');
  saveUserSession(res.user, false, res.token);
  return { user: res.user, student: res.student };
}

/**
 * Admin Student Registration
 * Creates a student profile and login credentials without altering admin's active session.
 * Fully integrates with both offlineStore memory/IndexedDB and Firestore.
 */
export async function registerStudentByAdmin(
  actor: { id: string; fullName: string; role: UserRole },
  data: {
    fullName: string;
    phone: string;
    course: number;
    group: string;
    facultyOrField: string;
    supervisorId?: string;
    customSupervisorName?: string;
    password?: string;
  }
): Promise<{ user: UserAccount; student: StudentProfile; initialPassword: string }> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Faqat administrator yangi talaba qo'sha oladi!");
  }

  const normalized = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalized)) {
    throw new Error("Telefon raqami formati noto'g'ri. Masalan: +998 (90) 123-45-67");
  }

  if (!data.fullName.trim()) {
    throw new Error("F.I.Sh. (Familiya, Ism, Sharif) kiritilishi shart.");
  }

  if (!data.course || data.course < 1 || data.course > 5) {
    throw new Error("Iltimos, o'quv kursini to'g'ri tanlang (1-5 kurs).");
  }

  if (!data.group.trim()) {
    throw new Error("Akademik guruh raqami yoki nomini kiriting.");
  }

  if (!data.facultyOrField || !data.facultyOrField.trim()) {
    throw new Error("Ta'lim yo'nalishi tanlanishi shart.");
  }

  if (!isValidDirection(data.facultyOrField)) {
    throw new Error("Noto'g'ri ta'lim yo'nalishi. Faqat rasmiy 18 ta yo'nalishdan birini tanlang.");
  }

  const canonicalFaculty = canonicalizeDirection(data.facultyOrField);

  // Check phone in local offlineStore first (guarantees instantaneous duplicate detection)
  const existingLocalUser = offlineStore.get('users').find(u => !u.isDeleted && u.phone === normalized);
  if (existingLocalUser) {
    throw new Error(`Ushbu telefon raqam (${formatUzbekPhone(normalized)}) bilan ro'yxatdan o'tgan foydalanuvchi allaqachon mavjud.`);
  }

  // Also check Firestore
  try {
    const qPhone = query(collection(db, 'users'), where('phone', '==', normalized), limit(1));
    const snap = await getDocs(qPhone);
    if (!snap.empty) {
      throw new Error(`Ushbu telefon raqam (${formatUzbekPhone(normalized)}) allaqachon bazada mavjud.`);
    }
  } catch (err: any) {
    if (err?.message?.includes('mavjud')) throw err;
  }

  // Generate password if not supplied
  let finalPassword = data.password?.trim() || '';
  if (!finalPassword) {
    // Generate secure default password: e.g. Talaba2026@742
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    finalPassword = `Talaba2026@${randomSuffix}`;
  } else {
    const pwdCheck = validatePasswordStrength(finalPassword);
    if (!pwdCheck.isValid) {
      throw new Error("Parol xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
    }
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(finalPassword, salt);

  const userRef = doc(collection(db, 'users'));
  const studentRef = doc(collection(db, 'students'));

  const nowIso = new Date().toISOString();
  const userAccount: UserAccount = {
    id: userRef.id,
    phone: normalized,
    passwordHash,
    salt,
    role: 'student',
    fullName: data.fullName.trim(),
    isActive: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const studentProfile: StudentProfile = {
    id: studentRef.id,
    userId: userRef.id,
    fullName: data.fullName.trim(),
    phone: normalized,
    course: Number(data.course),
    group: data.group.trim().toUpperCase(),
    facultyOrField: canonicalFaculty,
    supervisorId: data.supervisorId || '',
    customSupervisorName: data.customSupervisorName?.trim() || '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  // 1. Immediately update offlineStore memory and IndexedDB (triggers real-time subscriptions)
  offlineStore.saveItem('users', userAccount);
  offlineStore.saveItem('students', studentProfile);

  // 2. Persist to Firestore
  try {
    await setDoc(userRef, userAccount);
    await setDoc(studentRef, studentProfile);
  } catch (err) {
    console.warn('Firestore registerStudentByAdmin note (saved locally):', err);
  }

  // 3. Log audit action
  await logAuditAction(
    actor,
    "Talaba qo'shildi",
    'students',
    studentProfile.id,
    `Administrator tomonidan yangi talaba ro'yxatga olindi: ${studentProfile.fullName} (${studentProfile.group}, ${studentProfile.course}-kurs)`
  );

  return { user: userAccount, student: studentProfile, initialPassword: finalPassword };
}

/**
 * Login with Phone and Password with Anti-Brute-Force rate limiting
 */
export async function loginWithPhone(
  phone: string,
  password: string,
  rememberMe: boolean = false
): Promise<UserAccount> {
  const normalized = normalizePhone(phone);
  if (!normalized || normalized === '+') {
    throw new Error('Telefon raqami kiritilmadi.');
  }
  if (!password) {
    throw new Error('Parol kiritilmadi.');
  }

  let res: { status: number; data: { ok?: boolean; user?: UserAccount; token?: string; error?: string } };
  try {
    res = await callAuthEndpoint<{ user?: UserAccount; token?: string }>({
      action: 'login',
      phone: normalized,
      password,
    });
  } catch {
    throw new Error("Server bilan bog'lanishda xatolik. Internet ulanishingizni tekshiring.");
  }

  if (!res.data?.ok || !res.data.user || !res.data.token) {
    throw new Error(res.data?.error || "Telefon raqami yoki parol noto'g'ri.");
  }

  const user = res.data.user;
  offlineStore.saveItem('users', user);
  saveUserSession(user, rememberMe, res.data.token);
  return user;
}

/**
 * Super Admin creates an Admin
 */
export async function createAdminAccount(
  actor: { id: string; fullName: string; role: UserRole },
  data: {
    fullName: string;
    phone: string;
    email?: string;
    password: string;
  }
): Promise<UserAccount> {
  if (actor.role !== 'superAdmin') {
    throw new Error("Faqat Super Admin yangi Admin yarata oladi!");
  }

  const normalized = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalized)) {
    throw new Error("Telefon raqami formati noto'g'ri.");
  }

  const pwdCheck = validatePasswordStrength(data.password);
  if (!pwdCheck.isValid) {
    throw new Error("Admin paroli xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
  }

  const qPhone = query(collection(db, 'users'), where('phone', '==', normalized), limit(1));
  const snap = await getDocs(qPhone);
  if (!snap.empty) {
    throw new Error("Bu telefon raqam bilan allaqachon boshqa foydalanuvchi mavjud.");
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(data.password, salt);

  const userRef = doc(collection(db, 'users'));
  const nowIso = new Date().toISOString();
  const newAdmin: UserAccount = {
    id: userRef.id,
    phone: normalized,
    passwordHash,
    salt,
    role: 'admin',
    fullName: data.fullName.trim(),
    permissions: getFullAdminPermissions(),
    isActive: true,
    isDeleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('users', newAdmin);
  notifyCollectionMutated('users');
  await setDoc(userRef, newAdmin);

  await logAuditAction(
    actor,
    "Yangi Admin yaratildi",
    'users',
    newAdmin.id,
    `Super Admin tomonidan yangi Admin qo'shildi: ${data.fullName}`
  );

  return newAdmin;
}

/**
 * Supervisor user account creation (if supervisor wants to log in)
 */
export async function createSupervisorAccount(
  actor: { id: string; fullName: string; role: UserRole },
  data: {
    fullName: string;
    phone: string;
    email: string;
    position: string;
    academicDegree: string;
    department: string;
    password?: string;
  }
): Promise<SupervisorProfile> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Faqat Admin yoki Super Admin ilmiy rahbar yarata oladi!");
  }

  const normalized = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalized)) {
    throw new Error(
      "Telefon raqami formati noto‘g‘ri. To‘liq O‘zbekiston raqamini kiriting (masalan: +998 (90) 123-45-67)."
    );
  }

  let userId: string | undefined;

  const nowIso = new Date().toISOString();
  // If password provided, create login account
  if (data.password) {
    const cleanPassword = data.password.trim();
    const pwdCheck = validatePasswordStrength(cleanPassword);
    if (!pwdCheck.isValid) {
      throw new Error("Ilmiy rahbar paroli xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
    }

    const existingLocalUser = offlineStore.findUserByPhone(normalized);
    if (existingLocalUser && !existingLocalUser.isDeleted) {
      throw new Error(`Ushbu telefon raqam (${formatUzbekPhone(normalized)}) allaqachon ro'yxatdan o'tgan.`);
    }

    const qPhone = query(collection(db, 'users'), where('phone', '==', normalized), limit(1));
    const snap = await getDocs(qPhone);
    if (!snap.empty && !(snap.docs[0].data() as UserAccount).isDeleted) {
      throw new Error("Bu telefon raqam allaqachon ro'yxatdan o'tgan.");
    }
    const salt = generateSalt();
    const passwordHash = await hashPassword(cleanPassword, salt);
    const userRef = doc(collection(db, 'users'));
    userId = userRef.id;
    const userAccount: UserAccount = {
      id: userId,
      phone: normalized,
      passwordHash,
      salt,
      role: 'supervisor',
      fullName: data.fullName.trim(),
      email: data.email.trim(),
      position: data.position.trim(),
      isActive: true,
      isDeleted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    offlineStore.saveItem('users', userAccount);
    notifyCollectionMutated('users');
    await setDoc(userRef, userAccount);
  }

  const supRef = doc(collection(db, 'supervisors'));
  const supervisor: SupervisorProfile = {
    id: supRef.id,
    userId,
    fullName: data.fullName.trim(),
    phone: normalized,
    email: data.email.trim(),
    position: data.position.trim(),
    academicDegree: data.academicDegree.trim(),
    department: data.department.trim(),
    isActive: true,
    isDeleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('supervisors', supervisor);
  notifyCollectionMutated('supervisors');
  await setDoc(supRef, supervisor);

  await logAuditAction(
    actor,
    "Ilmiy rahbar qo'shildi",
    'supervisors',
    supervisor.id,
    `Yangi ilmiy rahbar biriktirildi: ${data.fullName}`
  );

  return supervisor;
}

export const checkSuperAdminExists = checkSystemHasSuperAdmin;

export function getCurrentUserSession(): UserAccount | null {
  if (!getNeonAuthToken()) {
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }

  // 1. Check sessionStorage first (tab/browser session)
  const sessionRaw = sessionStorage.getItem(SESSION_KEY);
  if (sessionRaw) {
    try {
      const cached = JSON.parse(sessionRaw) as UserAccount;
      if (!isSessionExpired(cached)) {
        return cached;
      }
      sessionStorage.removeItem(SESSION_KEY);
      clearNeonAuthToken();
    } catch {
      sessionStorage.removeItem(SESSION_KEY);
    }
  }

  // 2. Check localStorage (if Remember Me was selected)
  const localRaw = localStorage.getItem(SESSION_KEY);
  if (localRaw) {
    try {
      const cached = JSON.parse(localRaw) as UserAccount;
      if (!isSessionExpired(cached)) {
        return cached;
      }
      localStorage.removeItem(SESSION_KEY);
      clearNeonAuthToken();
    } catch {
      localStorage.removeItem(SESSION_KEY);
    }
  }

  return null;
}

export async function logoutUserSession(userId?: string, fullName?: string) {
  if (userId) {
    await logAuditAction(
      { id: userId, fullName: fullName || 'Foydalanuvchi', role: 'student' },
      "Tizimdan chiqish",
      'users',
      userId,
      "Foydalanuvchi tizimdan chiqdi."
    );
  }
  clearUserSession();
}

export async function registerAdminUser(
  data: {
    fullName: string;
    phone: string;
    password: string;
    role?: 'admin' | 'superAdmin';
  },
  actorId: string,
  actorName: string
) {
  const normalized = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalized)) {
    throw new Error("Telefon raqami noto'g'ri.");
  }

  const pwdCheck = validatePasswordStrength(data.password);
  if (!pwdCheck.isValid) {
    throw new Error("Admin paroli xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(data.password, salt);
  const userRef = doc(collection(db, 'users'));
  const nowIso = new Date().toISOString();
  const user: UserAccount = {
    id: userRef.id,
    fullName: data.fullName,
    phone: normalized,
    passwordHash,
    salt,
    role: data.role || 'admin',
    permissions: (data.role || 'admin') === 'admin' ? getFullAdminPermissions() : undefined,
    isActive: true,
    isDeleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  offlineStore.saveItem('users', user);
  notifyCollectionMutated('users');
  await setDoc(userRef, user);

  await logAuditAction(
    { id: actorId, fullName: actorName, role: 'superAdmin' },
    "Admin ro'yxatga olindi",
    'users',
    user.id,
    `Yangi ${user.role} qo'shildi: ${data.fullName}`
  );
  return user;
}

export async function toggleUserBlockStatus(
  userId: string,
  isActive: boolean,
  actorId: string,
  actorName: string
) {
  const existingUser = offlineStore.getById('users', userId);
  const nowIso = new Date().toISOString();
  if (existingUser) {
    offlineStore.saveItem('users', {
      ...existingUser,
      isActive,
      updatedAt: nowIso,
    });
  }
  notifyCollectionMutated('users');

  try {
    const userRef = doc(db, 'users', userId);
    await updateDoc(userRef, { isActive, updatedAt: nowIso });
  } catch (err) {
    try {
      await setDoc(doc(db, 'users', userId), { isActive, updatedAt: nowIso }, { merge: true });
    } catch (innerErr) {
      console.warn('Firestore toggleUserBlockStatus note:', innerErr || err);
    }
  }

  try {
    await logAuditAction(
      { id: actorId, fullName: actorName, role: 'superAdmin' },
      isActive ? "Admin faollashtirildi" : "Admin bloklandi",
      'users',
      userId,
      `Admin holati: ${isActive ? 'Faol' : 'Bloklangan'}`
    );
  } catch (auditErr) {
    console.warn('Audit log note:', auditErr);
  }
}

export async function createAdminUserWithPermissions(
  data: {
    fullName: string;
    phone: string;
    password: string;
    email?: string;
    login?: string;
    position?: string;
    photoURL?: string;
    role?: 'admin' | 'superAdmin';
    permissions?: AdminPermissions;
  },
  actor: { id: string; fullName: string; role: UserRole }
): Promise<UserAccount> {
  if (actor.role !== 'superAdmin') {
    throw new Error("Faqat Super Admin yangi Admin yarata oladi!");
  }

  const normalized = normalizePhone(data.phone);
  if (!isValidUzbekPhone(normalized)) {
    throw new Error("Telefon raqami formati noto'g'ri. Masalan: +998 (90) 123-45-67");
  }

  if (!data.fullName.trim()) {
    throw new Error("Admin F.I.Sh. kiritilishi shart!");
  }

  const pwdCheck = validatePasswordStrength(data.password);
  if (!pwdCheck.isValid) {
    throw new Error("Admin paroli xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
  }

  // Check unique phone number (local store first, then Firestore)
  const existingLocal = offlineStore.findUserByPhone(normalized);
  if (existingLocal && !existingLocal.isDeleted) {
    throw new Error("Bu telefon raqam allaqachon boshqa foydalanuvchi tomonidan ro'yxatdan o'tgan.");
  }

  const qPhone = query(collection(db, 'users'), where('phone', '==', normalized), limit(1));
  const snap = await getDocs(qPhone);
  if (!snap.empty && !(snap.docs[0].data() as UserAccount).isDeleted) {
    throw new Error("Bu telefon raqam allaqachon boshqa foydalanuvchi tomonidan ro'yxatdan o'tgan.");
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(data.password, salt);
  const userRef = doc(collection(db, 'users'));

  const targetRole: 'admin' | 'superAdmin' = data.role === 'superAdmin' ? 'superAdmin' : 'admin';
  const normalizedPermissions =
    targetRole === 'admin'
      ? normalizeAdminPermissions(data.permissions || getFullAdminPermissions())
      : undefined;

  const nowIso = new Date().toISOString();
  const user: UserAccount = {
    id: userRef.id,
    fullName: data.fullName.trim(),
    phone: normalized,
    email: data.email?.trim() || '',
    login: data.login?.trim() || '',
    position: data.position?.trim() || 'Admin',
    photoURL: data.photoURL || '',
    passwordHash,
    salt,
    role: targetRole,
    ...(normalizedPermissions ? { permissions: normalizedPermissions } : {}),
    isActive: true,
    isDeleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  offlineStore.saveItem('users', user);
  notifyCollectionMutated('users');
  await setDoc(userRef, user);

  await logAuditAction(
    actor,
    "Yangi Admin yaratildi",
    'users',
    user.id,
    `Super Admin tomonidan yangi ${user.role === 'superAdmin' ? 'Super Admin' : 'Admin'} yaratildi: ${user.fullName} (${user.phone})`
  );

  return user;
}

export async function resetUserPassword(
  userId: string,
  newPassword: string,
  actor: { id: string; fullName: string; role: UserRole },
  targetPhone?: string,
  targetFullName?: string,
  targetRole?: UserRole
): Promise<void> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Parolni yangilash huquqiga ega emassiz!");
  }

  const pwdCheck = validatePasswordStrength(newPassword);
  if (!pwdCheck.isValid) {
    throw new Error("Yangi parol xavfsizlik talablariga javob bermaydi: " + pwdCheck.errors.join(' '));
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(newPassword, salt);

  // 1. Try direct user doc lookup
  let foundUserDocId: string | null = null;
  let normalizedPhone = targetPhone ? normalizePhone(targetPhone) : '';

  try {
    const userSnap = await getDoc(doc(db, 'users', userId));
    if (userSnap.exists()) {
      foundUserDocId = userId;
      if (!normalizedPhone && userSnap.data()?.phone) {
        normalizedPhone = userSnap.data()?.phone;
      }
    }
  } catch (err) {
    console.warn("Direct user lookup error:", err);
  }

  // 2. Check student doc
  if (!foundUserDocId) {
    try {
      const studentSnap = await getDoc(doc(db, 'students', userId));
      if (studentSnap.exists()) {
        const sData = studentSnap.data();
        if (sData?.userId) {
          const linkedUserSnap = await getDoc(doc(db, 'users', sData.userId));
          if (linkedUserSnap.exists()) {
            foundUserDocId = sData.userId;
          }
        }
        if (!normalizedPhone && sData?.phone) {
          normalizedPhone = normalizePhone(sData.phone);
        }
      }
    } catch (err) {
      console.warn("Student lookup error:", err);
    }
  }

  // 3. Check supervisor doc
  if (!foundUserDocId) {
    try {
      const supSnap = await getDoc(doc(db, 'supervisors', userId));
      if (supSnap.exists()) {
        const supData = supSnap.data();
        if (supData?.userId) {
          const linkedUserSnap = await getDoc(doc(db, 'users', supData.userId));
          if (linkedUserSnap.exists()) {
            foundUserDocId = supData.userId;
          }
        }
        if (!normalizedPhone && supData?.phone) {
          normalizedPhone = normalizePhone(supData.phone);
        }
      }
    } catch (err) {
      console.warn("Supervisor lookup error:", err);
    }
  }

  // 4. Search by phone in users collection
  if (!foundUserDocId && normalizedPhone) {
    try {
      const qPhone = query(collection(db, 'users'), where('phone', '==', normalizedPhone), limit(1));
      const snapPhone = await getDocs(qPhone);
      if (!snapPhone.empty) {
        foundUserDocId = snapPhone.docs[0].id;
      }
    } catch (err) {
      console.warn("Phone query lookup error:", err);
    }
  }

  // 5. Update or create user
  if (foundUserDocId) {
    await updateDoc(doc(db, 'users', foundUserDocId), {
      passwordHash,
      salt,
      isActive: true,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      updatedAt: new Date().toISOString(),
    });
  } else {
    // If user doc doesn't exist yet, create it so the student/supervisor can log in
    if (!normalizedPhone) {
      throw new Error("Foydalanuvchining telefon raqami topilmadi. Parolni tiklash uchun telefon raqami kiritilgan bo'lishi kerak.");
    }
    const newUserRef = doc(collection(db, 'users'));
    foundUserDocId = newUserRef.id;
    const newAccount: UserAccount = {
      id: newUserRef.id,
      phone: normalizedPhone,
      passwordHash,
      salt,
      role: targetRole || 'student',
      fullName: targetFullName || 'Foydalanuvchi',
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(newUserRef, newAccount);

    // Link back to student or supervisor document
    try {
      const studentSnap = await getDoc(doc(db, 'students', userId));
      if (studentSnap.exists()) {
        await updateDoc(doc(db, 'students', userId), { userId: newUserRef.id });
      }
      const supSnap = await getDoc(doc(db, 'supervisors', userId));
      if (supSnap.exists()) {
        await updateDoc(doc(db, 'supervisors', userId), { userId: newUserRef.id });
      }
    } catch {
      // non-fatal
    }
  }

  // 6. Reset any failed login attempts lockout
  if (normalizedPhone) {
    try {
      const docId = `phone_${normalizedPhone.replace(/\D/g, '')}`;
      await deleteDoc(doc(db, 'loginAttempts', docId));
    } catch {
      // non-fatal
    }
  }

  // 7. Log audit action
  await logAuditAction(
    actor,
    "Parol yangilandi",
    'users',
    foundUserDocId,
    `Foydalanuvchi (${targetFullName || normalizedPhone || foundUserDocId}) paroli muvaffaqiyatli yangilandi.`
  );
}

export async function updateAdminProfile(
  adminId: string,
  data: {
    fullName?: string;
    phone?: string;
    email?: string;
    login?: string;
    position?: string;
    photoURL?: string;
    avatarUrl?: string;
    permissions?: AdminPermissions;
    role?: UserRole;
    isActive?: boolean;
  },
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  if (actor.role !== 'superAdmin') {
    throw new Error("Faqat Super Admin admin ma'lumotlarini tahrirlay oladi!");
  }

  const updates: any = {
    updatedAt: new Date().toISOString(),
  };

  if (data.fullName !== undefined) updates.fullName = data.fullName.trim();
  if (data.phone !== undefined) {
    const normalized = normalizePhone(data.phone);
    if (!isValidUzbekPhone(normalized)) {
      throw new Error("Telefon raqami formati noto'g'ri.");
    }
    updates.phone = normalized;
  }
  if (data.email !== undefined) updates.email = data.email.trim();
  if (data.login !== undefined) updates.login = data.login.trim();
  if (data.position !== undefined) updates.position = data.position.trim();
  if (data.photoURL !== undefined) updates.photoURL = data.photoURL;
  if (data.avatarUrl !== undefined) updates.avatarUrl = data.avatarUrl;
  if (data.permissions !== undefined) {
    updates.permissions = normalizeAdminPermissions(data.permissions);
  }
  if (data.role !== undefined) updates.role = data.role;
  if (data.isActive !== undefined) updates.isActive = data.isActive;

  const existing = offlineStore.getById('users', adminId);
  offlineStore.saveItem('users', { ...(existing || {}), ...updates, id: adminId });
  notifyCollectionMutated('users');

  // Use updateDoc so nested maps like `permissions` are replaced completely instead of merged with stale keys
  const userRef = doc(db, 'users', adminId);
  try {
    await updateDoc(userRef, updates);
  } catch (err: any) {
    if (err?.code === 'not-found') {
      await setDoc(userRef, updates, { merge: true });
    } else {
      throw err;
    }
  }

  try {
    await logAuditAction(
      actor,
      "Admin profili tahrirlandi",
      'users',
      adminId,
      `Admin profili yangilandi: ${updates.fullName || existing?.fullName || adminId}`
    );
  } catch (auditErr) {
    console.warn("Audit log note:", auditErr);
  }
}

export async function changeUserRole(
  userId: string,
  newRole: UserRole,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  return updateAdminProfile(userId, { role: newRole }, actor);
}

export async function softDeleteUser(
  userId: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Faqat Super Admin yoki Admin foydalanuvchini o'chira oladi!");
  }
  if (userId === actor.id) {
    throw new Error("O'z hisobingizni o'chira olmaysiz!");
  }

  const targetUser = offlineStore.getById('users', userId);
  if (targetUser && (targetUser.role === 'superAdmin' || targetUser.role === 'admin')) {
    if (targetUser.role === 'superAdmin') {
      if (actor.role !== 'superAdmin') {
        throw new Error("Super Admin hisobini faqat boshqa Super Admin o'chira oladi!");
      }
      const remainingSuperAdmins = offlineStore
        .get('users')
        .filter(u => u && u.role === 'superAdmin' && !u.isDeleted && u.id !== userId);
      if (remainingSuperAdmins.length === 0) {
        throw new Error("Tizimda kamida bitta faol Super Admin qolishi shart!");
      }
    }
  }

  const actorName = actor.fullName || (actor as any).name || actor.id || 'Admin';

  // 1. Immediately update offlineStore memory and IndexedDB (synchronous reactive UI)
  offlineStore.deleteItem('users', userId, true);
  offlineStore.deleteItem('students', userId, true);
  offlineStore.deleteItem('supervisors', userId, true);

  // 2. Safe Firestore persist
  try {
    const userRef = doc(db, 'users', userId);
    await setDoc(
      userRef,
      {
        isDeleted: true,
        deletedAt: new Date().toISOString(),
        deletedBy: actorName,
        isActive: false,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Firestore softDeleteUser note (offline/local fallback):", err);
  }

  // 3. Audit log
  try {
    await logAuditAction(
      actor,
      "Admin/Foydalanuvchi o'chirildi (Soft delete)",
      'users',
      userId,
      `Foydalanuvchi (${targetUser?.fullName || userId}) chiqindilar qutisiga o'tkazildi.`
    );
  } catch (auditErr) {
    console.warn("Audit log note:", auditErr);
  }
}

export async function restoreUser(
  userId: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Faqat Super Admin yoki Admin hisobni qayta tiklay oladi!");
  }

  const existingUser = offlineStore.getById('users', userId);
  if (existingUser) {
    offlineStore.saveItem('users', {
      ...existingUser,
      isDeleted: false,
      deletedAt: null,
      deletedBy: null,
      isActive: true,
      updatedAt: new Date().toISOString(),
    });
  }

  try {
    const userRef = doc(db, 'users', userId);
    await setDoc(
      userRef,
      {
        isDeleted: false,
        deletedAt: null,
        deletedBy: null,
        isActive: true,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("Firestore restoreUser note:", err);
  }

  try {
    await logAuditAction(
      actor,
      "Foydalanuvchi qayta tiklandi",
      'users',
      userId,
      `Foydalanuvchi (${existingUser?.fullName || userId}) chiqindilar qutisidan tiklandi.`
    );
  } catch (auditErr) {
    console.warn("Audit log note:", auditErr);
  }
}

export async function permanentDeleteUser(
  userId: string,
  actor: { id: string; fullName: string; role: UserRole }
): Promise<void> {
  if (actor.role !== 'superAdmin' && actor.role !== 'admin') {
    throw new Error("Faqat Super Admin yoki Admin butunlay o'chira oladi!");
  }
  if (userId === actor.id) {
    throw new Error("O'z hisobingizni o'chira olmaysiz!");
  }

  const targetUser = offlineStore.getById('users', userId);
  if (targetUser && (targetUser.role === 'superAdmin' || targetUser.role === 'admin')) {
    if (targetUser.role === 'superAdmin') {
      if (actor.role !== 'superAdmin') {
        throw new Error("Super Admin hisobini faqat boshqa Super Admin butunlay o'chira oladi!");
      }
      const remainingSuperAdmins = offlineStore
        .get('users')
        .filter(u => u && u.role === 'superAdmin' && !u.isDeleted && u.id !== userId);
      if (remainingSuperAdmins.length === 0) {
        throw new Error("Tizimda kamida bitta faol Super Admin qolishi shart!");
      }
    }
  }

  // 1. Immediately remove from offlineStore
  offlineStore.deleteItem('users', userId, false);
  offlineStore.deleteItem('students', userId, false);
  offlineStore.deleteItem('supervisors', userId, false);

  // 2. Safe Firestore deletion
  try {
    await deleteDoc(doc(db, 'users', userId));
  } catch (err) {
    console.warn("Firestore permanentDeleteUser note:", err);
  }

  // 3. Audit log
  try {
    await logAuditAction(
      actor,
      "Foydalanuvchi butunlay o'chirildi (Permanent delete)",
      'users',
      userId,
      `Foydalanuvchi (${targetUser?.fullName || userId}) hisobi ma'lumotlar bazasidan butunlay tozalandi.`
    );
  } catch (auditErr) {
    console.warn("Audit log note:", auditErr);
  }
}


