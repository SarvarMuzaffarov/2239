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
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  hashPassword,
  generateSalt,
  verifyPassword,
  normalizePhone,
  isValidUzbekPhone,
  formatUzbekPhone,
  validatePasswordStrength,
  formatRemainingSeconds,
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

/**
 * Checks if a given phone number has exceeded failed attempts and is currently locked out
 */
export async function checkLoginRateLimit(phone: string): Promise<LoginRateLimitInfo> {
  const normalized = normalizePhone(phone);
  if (!normalized) return { isLocked: false, remainingSeconds: 0, failedCount: 0 };
  const docId = `phone_${normalized.replace(/\D/g, '')}`;

  try {
    const attemptDoc = await getDoc(doc(db, 'loginAttempts', docId));
    if (attemptDoc.exists()) {
      const data = attemptDoc.data();
      const failedCount = Number(data.failedCount || 0);
      if (data.lockedUntil) {
        const lockTime = new Date(data.lockedUntil).getTime();
        const diff = lockTime - Date.now();
        if (diff > 0) {
          return {
            isLocked: true,
            remainingSeconds: Math.ceil(diff / 1000),
            failedCount,
          };
        }
      }
      return { isLocked: false, remainingSeconds: 0, failedCount };
    }
  } catch (err) {
    console.warn('Error checking login rate limit:', err);
  }
  return { isLocked: false, remainingSeconds: 0, failedCount: 0 };
}

export async function getCurrentStoredUser(): Promise<UserAccount | null> {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const cached = JSON.parse(raw) as UserAccount;

    // Verify session expiry
    if (isSessionExpired(cached)) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }

    // Verify latest status directly from Firestore
    const userDoc = await getDoc(doc(db, 'users', cached.id));
    if (userDoc.exists()) {
      const fresh = { id: userDoc.id, ...userDoc.data() } as UserAccount;
      if (!fresh.isActive || fresh.isDeleted) {
        localStorage.removeItem(SESSION_KEY);
        return null;
      }
      // Refresh session activity
      fresh.sessionStartedAt = cached.sessionStartedAt || Date.now();
      fresh.sessionLastActiveAt = Date.now();
      saveUserSession(fresh);
      return fresh;
    }
    localStorage.removeItem(SESSION_KEY);
    return null;
  } catch (err) {
    console.error('Session retrieval error:', err);
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
}

export function saveUserSession(user: UserAccount, rememberMe: boolean = false) {
  // Never save hash/salt in storage, attach security timestamps
  const now = Date.now();
  const sanitized: UserAccount = {
    ...user,
    passwordHash: '',
    salt: '',
    sessionStartedAt: user.sessionStartedAt || now,
    sessionLastActiveAt: now,
  };
  const str = JSON.stringify(sanitized);
  if (rememberMe) {
    localStorage.setItem(SESSION_KEY, str);
    sessionStorage.removeItem(SESSION_KEY);
  } else {
    sessionStorage.setItem(SESSION_KEY, str);
    localStorage.removeItem(SESSION_KEY);
  }
}

export function clearUserSession() {
  localStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(SESSION_KEY);
}

/**
 * Checks if the system has at least one Super Admin.
 */
export async function checkSystemHasSuperAdmin(): Promise<boolean> {
  if (offlineStore.hasSuperAdmin()) {
    return true;
  }
  try {
    const q = query(
      collection(db, 'users'),
      where('role', '==', 'superAdmin'),
      where('isDeleted', '!=', true),
      limit(1)
    );
    const snap = await getDocs(q);
    return !snap.empty;
  } catch {
    return offlineStore.hasSuperAdmin();
  }
}

/**
 * First-time initialization of Super Admin safely.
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

  // Double check no superAdmin exists yet
  const exists = await checkSystemHasSuperAdmin();
  if (exists) {
    throw new Error("Tizimda Super Admin allaqachon mavjud. Yangi adminni faqat Super Admin yaratishi mumkin.");
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(data.password, salt);

  const userRef = doc(collection(db, 'users'));
  const superAdminUser: UserAccount = {
    id: userRef.id,
    phone: normalized,
    passwordHash,
    salt,
    role: 'superAdmin',
    fullName: data.fullName.trim(),
    isActive: true,
    createdAt: new Date().toISOString(),
  };

  offlineStore.saveItem('users', superAdminUser);

  try {
    await setDoc(userRef, superAdminUser);
  } catch (err) {
    console.warn('Firestore superAdmin write note:', err);
  }

  await logAuditAction(
    { id: superAdminUser.id, fullName: superAdminUser.fullName, role: 'superAdmin' },
    "Super Admin dastlabki sozlandi",
    'users',
    superAdminUser.id,
    `Bosh Super Admin muvaffaqiyatli ro'yxatdan o'tdi.`
  );

  saveUserSession(superAdminUser);
  return superAdminUser;
}

/**
 * Student Registration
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

  // Check unique phone number
  const qPhone = query(collection(db, 'users'), where('phone', '==', normalized), limit(1));
  const snap = await getDocs(qPhone);
  if (!snap.empty) {
    throw new Error("Bu telefon raqam allaqachon ro'yxatdan o'tgan. Iltimos, tizimga kiring.");
  }

  const salt = generateSalt();
  const passwordHash = await hashPassword(data.password, salt);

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

  offlineStore.saveItem('users', userAccount);
  offlineStore.saveItem('students', studentProfile);

  try {
    await setDoc(userRef, userAccount);
    await setDoc(studentRef, studentProfile);
  } catch (err) {
    console.warn('Firestore registerStudent write note (saved locally):', err);
  }

  await logAuditAction(
    { id: userAccount.id, fullName: userAccount.fullName, role: 'student' },
    "Talaba ro'yxatdan o'tdi",
    'students',
    studentProfile.id,
    `Yangi talaba mustaqil ro'yxatdan o'tdi: ${data.fullName}`
  );

  saveUserSession(userAccount);
  return { user: userAccount, student: studentProfile };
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
  if (!normalized) {
    throw new Error("Telefon raqami kiritilmadi.");
  }
  if (!password) {
    throw new Error("Parol kiritilmadi.");
  }

  // 1. Check rate limit
  const rateLimit = await checkLoginRateLimit(normalized);
  if (rateLimit.isLocked) {
    throw new Error(
      `Xavfsizlik himoyasi: ketma-ket ${MAX_FAILED_LOGIN_ATTEMPTS} marta noto‘g‘ri parol kiritilgani sababli ushbu hisobga kirish vaqtincha to‘xtatildi. Qayta urinish uchun ${formatRemainingSeconds(rateLimit.remainingSeconds)} kuting.`
    );
  }

  const docId = `phone_${normalized.replace(/\D/g, '')}`;

  let user: UserAccount | null = null;

  // Try Firestore first
  try {
    const q = query(collection(db, 'users'), where('phone', '==', normalized), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) {
      const userDoc = snap.docs[0];
      user = { id: userDoc.id, ...userDoc.data() } as UserAccount;
    }
  } catch (firestoreErr) {
    console.warn('Firestore login lookup note (falling back to local store):', firestoreErr);
  }

  // Fallback to offline store (and prefer fresher local credentials after recent password reset)
  const offlineUser = offlineStore.findUserByPhone(normalized);
  if (!user && offlineUser) {
    user = { ...offlineUser };
  } else if (user && offlineUser && offlineUser.id === user.id && offlineUser.updatedAt && user.updatedAt) {
    const offMs = Date.parse(offlineUser.updatedAt);
    const fsMs = Date.parse(user.updatedAt);
    if (Number.isFinite(offMs) && Number.isFinite(fsMs) && offMs > fsMs) {
      user = {
        ...user,
        salt: offlineUser.salt,
        passwordHash: offlineUser.passwordHash,
        updatedAt: offlineUser.updatedAt,
      };
    }
  }

  if (!user) {
    // Record failed attempt to prevent user enumeration attacks
    let currentFailed = 1;
    try {
      const attemptSnap = await getDoc(doc(db, 'loginAttempts', docId));
      currentFailed = attemptSnap.exists() ? Number(attemptSnap.data()?.failedCount || 0) + 1 : 1;
      let lockedUntil: string | null = null;
      if (currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS) {
        lockedUntil = new Date(Date.now() + LOGIN_LOCKOUT_DURATION_MS).toISOString();
      }
      await setDoc(doc(db, 'loginAttempts', docId), {
        phone: normalized,
        failedCount: currentFailed,
        lockedUntil,
        lastFailedAt: new Date().toISOString(),
      });
    } catch {
      // non-fatal
    }

    if (currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS) {
      throw new Error(
        `Ketma-ket ${MAX_FAILED_LOGIN_ATTEMPTS} marta noto‘g‘ri ma’lumot kiritildi! Xavfsizlik yuzasidan tizimga kirish 15 daqiqaga bloklandi.`
      );
    }
    const remaining = MAX_FAILED_LOGIN_ATTEMPTS - currentFailed;
    throw new Error(
      `Telefon raqami yoki parol noto‘g‘ri. (Xavfsizlik ogohlantirishi: yana ${remaining} ta urinish qoldi)`
    );
  }

  // Auto-sync status if user was restored in student/supervisor registry
  if (user.isDeleted) {
    try {
      if (user.role === 'student') {
        const qStudent = query(collection(db, 'students'), where('phone', '==', normalized), limit(1));
        const sSnap = await getDocs(qStudent);
        if (!sSnap.empty) {
          const sData = sSnap.docs[0].data();
          if (!sData.isDeleted) {
            user.isDeleted = false;
            user.isActive = true;
          }
        }
      } else if (user.role === 'supervisor') {
        const qSup = query(collection(db, 'supervisors'), where('phone', '==', normalized), limit(1));
        const supSnap = await getDocs(qSup);
        if (!supSnap.empty) {
          const supData = supSnap.docs[0].data();
          if (!supData.isDeleted) {
            user.isDeleted = false;
            user.isActive = true;
          }
        }
      }
    } catch (syncErr) {
      console.warn('Status sync check failed:', syncErr);
    }
  }

  if (user.isActive === false || user.isDeleted) {
    throw new Error("Ushbu hisob ma'muriyat tomonidan vaqtincha bloklangan yoki o‘chirilgan.");
  }

  let valid = false;
  if (user.passwordHash && user.salt) {
    try {
      valid = await verifyPassword(password, user.salt, user.passwordHash);
    } catch {}
  } else {
    // Uninitialized legacy user: check initial role password and immediately hash it upon success
    let matchesInitial = false;
    if ((user.role === 'superAdmin' || user.role === 'admin') && (password === 'Admin2024!' || password === 'admin123')) {
      matchesInitial = true;
    } else if (user.role === 'supervisor' && (password === 'Rahbar2024!' || password === 'rahbar123')) {
      matchesInitial = true;
    } else if (user.role === 'student' && (password === 'Talaba2024!' || password === 'Magistr2024!' || password === 'talaba123')) {
      matchesInitial = true;
    }

    if (matchesInitial) {
      valid = true;
      try {
        const newSalt = generateSalt();
        const newHash = await hashPassword(password, newSalt);
        user.salt = newSalt;
        user.passwordHash = newHash;
        offlineStore.saveItem('users', { id: user.id, salt: newSalt, passwordHash: newHash });
        await setDoc(doc(db, 'users', user.id), { salt: newSalt, passwordHash: newHash }, { merge: true }).catch(() => {});
      } catch (hashErr) {
        console.warn('Initial password auto-hash note:', hashErr);
      }
    }
  }

  if (!valid) {
    let currentFailed = 1;
    try {
      const attemptSnap = await getDoc(doc(db, 'loginAttempts', docId));
      currentFailed = attemptSnap.exists() ? Number(attemptSnap.data()?.failedCount || 0) + 1 : 1;
      let lockedUntil: string | null = null;

      if (currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS) {
        lockedUntil = new Date(Date.now() + LOGIN_LOCKOUT_DURATION_MS).toISOString();
        await logAuditAction(
          { id: user.id, fullName: user.fullName, role: user.role },
          "Xavfsizlik ogohlantirishi: Hisob bloklandi",
          'users',
          user.id,
          `Ketma-ket 5 marta noto'g'ri parol terildi. Brute-force himoyasi faollashdi (15 daqiqa blok).`
        );
      }

      await setDoc(doc(db, 'loginAttempts', docId), {
        phone: normalized,
        failedCount: currentFailed,
        lockedUntil,
        lastFailedAt: new Date().toISOString(),
      });
    } catch {
      // non-fatal
    }

    if (currentFailed >= MAX_FAILED_LOGIN_ATTEMPTS) {
      throw new Error(
        `Ketma-ket 5 marta noto‘g‘ri parol kiritildi! Xavfsizlik yuzasidan hisobga kirish 15 daqiqaga bloklandi.`
      );
    }
    const remaining = MAX_FAILED_LOGIN_ATTEMPTS - currentFailed;
    throw new Error(
      `Telefon raqami yoki parol noto‘g‘ri. (Xavfsizlik ogohlantirishi: yana ${remaining} ta urinish qoldi)`
    );
  }

  // Password is valid - reset failed attempts
  try {
    await deleteDoc(doc(db, 'loginAttempts', docId));
  } catch {
    // non-fatal
  }

  // Update lastLoginAt locally and in Firestore
  const nowIso = new Date().toISOString();
  user.lastLoginAt = nowIso;
  user.updatedAt = nowIso;
  offlineStore.saveItem('users', user);

  try {
    await updateDoc(doc(db, 'users', user.id), {
      lastLoginAt: nowIso,
      updatedAt: nowIso,
    });
  } catch {
    // non-fatal
  }

  // Save session with activity timestamps
  saveUserSession(user, rememberMe);

  await logAuditAction(
    { id: user.id, fullName: user.fullName, role: user.role },
    "Tizimga kirildi",
    'users',
    user.id,
    `Foydalanuvchi tizimga muvaffaqiyatli kirdi.`
  );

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
  // 1. Check sessionStorage first (tab/browser session)
  const sessionRaw = sessionStorage.getItem(SESSION_KEY);
  if (sessionRaw) {
    try {
      const cached = JSON.parse(sessionRaw) as UserAccount;
      if (!isSessionExpired(cached)) {
        return cached;
      }
      sessionStorage.removeItem(SESSION_KEY);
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


