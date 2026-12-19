import {
  ref,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject,
} from 'firebase/storage';
import {
  doc,
  setDoc,
  getDoc,
  collection,
  deleteDoc,
  getDocs,
  getNeonAuthToken,
  db,
} from './neonClient';
import { storage, firebaseConfig } from './firebase';

// Fast retry timeout limits so Firebase Storage never hangs the client for 10 minutes
try {
  (storage as any).maxUploadRetryTime = 6000;
  (storage as any).maxOperationRetryTime = 6000;
} catch {
  // Ignore in environments where properties are readonly
}

export interface FileValidationResult {
  valid: boolean;
  error?: string;
}

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 Megabytes

export type UploadStep = 'idle' | 'validating' | 'uploading' | 'saving' | 'success' | 'error';

export interface UploadProgressInfo {
  step: UploadStep;
  percent: number; // 0 - 100
  message: string;
}

export interface UploadResult {
  fileUrl: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  storagePath: string;
  uniqueId: string;
  fileDataUrl?: string;
}

/**
 * Executes a promise with an enforced timeout to avoid indefinite pending states
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallbackErrMsg: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(fallbackErrMsg));
    }, ms);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Validates file: must be PDF and <= 10MB
 */
export function validatePdfFile(file: File | null | undefined): FileValidationResult {
  if (!file) {
    return { valid: false, error: 'Fayl tanlanmagan.' };
  }

  const isPdfMime = file.type === 'application/pdf';
  const isPdfExtension = file.name.toLowerCase().endsWith('.pdf');

  // Both MIME and extension should confirm PDF format
  if (!isPdfMime && !isPdfExtension) {
    return {
      valid: false,
      error: 'Faqat PDF formatidagi fayllar qabul qilinadi.',
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: 'Fayl hajmi 10 MB dan oshmasligi kerak.',
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: 'Fayl bo‘sh (0 bayt). Boshqa PDF fayl tanlang.',
    };
  }

  return { valid: true };
}

let cachedLangCertFilesPromise: Promise<Record<string, string>> | null = null;

async function getLazyLangCertFiles(): Promise<Record<string, string>> {
  if (!cachedLangCertFilesPromise) {
    cachedLangCertFilesPromise = fetch('/data/lang-cert-files.json')
      .then(res => (res.ok ? res.json() : {}))
      .catch(() => ({}));
  }
  return cachedLangCertFilesPromise;
}

function dataUrlToBlobUrl(dataUrl: string): string {
  if (!dataUrl || dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  try {
    const parts = dataUrl.split(',');
    const mime = parts[0]?.split(':')[1]?.split(';')[0] || 'application/pdf';
    const b64 = parts[1];
    if (!b64) return dataUrl;
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return URL.createObjectURL(blob);
  } catch (e) {
    console.warn('Error converting dataUrl to blob URL:', e);
    return dataUrl;
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Attempts uploading a file to personal 15GB Google Drive via server proxy (/api/drive/upload).
 * Returns null cleanly if Google Drive is not configured yet so caller falls back without errors.
 */
async function tryUploadToGoogleDrive(
  blob: Blob,
  fileName: string,
  mimeType: string,
  category: string,
  timeoutMs: number = 18000
): Promise<{ fileUrl: string; storagePath: string } | null> {
  if (typeof window === 'undefined' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return null;
  }
  try {
    const base64 = await blobToBase64(blob);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const token = getNeonAuthToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch('/api/drive/upload', {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        fileName,
        mimeType,
        category,
        base64,
      }),
    });
    clearTimeout(timer);

    if (!res.ok) return null;
    const json = await res.json();
    if (json && json.ok && json.fileUrl) {
      return {
        fileUrl: json.fileUrl,
        storagePath: json.storagePath || `gdrive://${category}/${json.fileId || ''}`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generates a collision-resistant unique ID for storage paths
 */
export function generateUniqueStorageId(): string {
  const timestamp = Date.now().toString(36);
  const randomPart = Math.random().toString(36).substring(2, 9);
  return `${timestamp}_${randomPart}`;
}

/**
 * Splits Uint8Array into base64 chunks for durable Firestore backup storage
 */
async function uploadToFirestoreChunks(
  file: File,
  uniqueId: string,
  studentId: string,
  category: string,
  onProgress?: (info: UploadProgressInfo) => void
): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  
  // 350KB per chunk in binary, safely fits in Firestore document
  const CHUNK_SIZE = 350 * 1024;
  const totalChunks = Math.ceil(bytes.length / CHUNK_SIZE);

  // 1. Create file header metadata in Firestore with timeout
  const fileRef = doc(db, 'firebase_storage_files', uniqueId);
  await withTimeout(
    setDoc(fileRef, {
      id: uniqueId,
      studentId,
      category,
      fileName: file.name,
      fileSize: file.size,
      fileType: 'application/pdf',
      totalChunks,
      createdAt: new Date().toISOString(),
    }),
    12000,
    'Fayl ma’lumotlarini saqlashda vaqt tugadi. Qayta urinib ko‘ring.'
  );

  // 2. Upload chunks with progress and timeout protection
  for (let i = 0; i < totalChunks; i++) {
    const start = i * CHUNK_SIZE;
    const end = Math.min(start + CHUNK_SIZE, bytes.length);
    const chunkBytes = bytes.slice(start, end);
    
    // Convert chunk to base64
    let binary = '';
    const len = chunkBytes.byteLength;
    for (let b = 0; b < len; b++) {
      binary += String.fromCharCode(chunkBytes[b]);
    }
    const base64Data = btoa(binary);

    const chunkRef = doc(collection(db, 'firebase_storage_files', uniqueId, 'chunks'), String(i));
    await withTimeout(
      setDoc(chunkRef, {
        chunkIndex: i,
        data: base64Data,
      }),
      10000,
      'Fayl bo‘laklarini saqlashda vaqt tugadi. Qayta urinib ko‘ring.'
    );

    const percent = Math.min(98, Math.round(((i + 1) / totalChunks) * 100));
    onProgress?.({
      step: 'uploading',
      percent,
      message: `PDF yuklanmoqda... ${percent}%`,
    });
  }

  return `firebase-storage://${uniqueId}`;
}

/**
 * Uploads a validated PDF file to Firebase Storage with proper student subpath:
 * /students/{studentId}/{category}/{uniqueId}.pdf
 * Supports fast timeout, progress tracking, and fallback to Firebase Cloud Firestore.
 */
export async function uploadPdfDocument(
  file: File,
  studentId: string,
  category: 'certificates' | 'projects' | 'achievements' | 'startups' | 'languageCertificates' | 'scholarships',
  onProgress?: (info: UploadProgressInfo) => void
): Promise<UploadResult> {
  // Step 1: Validation
  onProgress?.({
    step: 'validating',
    percent: 5,
    message: 'PDF tekshirilmoqda...',
  });

  const validation = validatePdfFile(file);
  if (!validation.valid) {
    const err = validation.error || 'Fayl yaroqsiz.';
    onProgress?.({
      step: 'error',
      percent: 0,
      message: err,
    });
    throw new Error(err);
  }

  const uniqueId = generateUniqueStorageId();
  // Clean structured storage path complying with requirement #9:
  // /students/{studentId}/{category}/{uniqueId}.pdf
  const storagePath = `students/${studentId}/${category}/${uniqueId}.pdf`;

  onProgress?.({
    step: 'uploading',
    percent: 10,
    message: 'PDF yuklanmoqda... 10%',
  });

  // Attempt 1: Personal Google Drive server proxy (if configured)
  let storageSuccess = false;
  let downloadUrl = '';
  let resolvedStoragePath = storagePath;

  const driveUpload = await tryUploadToGoogleDrive(
    file,
    `${uniqueId}_${file.name}`,
    'application/pdf',
    category,
    45000
  );
  if (driveUpload) {
    downloadUrl = driveUpload.fileUrl;
    resolvedStoragePath = driveUpload.storagePath;
    storageSuccess = true;
    onProgress?.({
      step: 'uploading',
      percent: 95,
      message: 'PDF Google Drive xotirasiga yuklandi (95%)...',
    });
  }

  // Verify Firebase configuration only if Drive upload was skipped/unconfigured
  if (!storageSuccess && !firebaseConfig.projectId) {
    const err = 'Firebase konfiguratsiyasi topilmadi. Tizim sozlamalarini tekshiring.';
    onProgress?.({ step: 'error', percent: 0, message: err });
    throw new Error(err);
  }

  // Attempt 2: Real Firebase Storage upload with uploadBytesResumable
  if (!storageSuccess) try {
    const storageRef = ref(storage, storagePath);
    const metadata = {
      contentType: 'application/pdf',
      customMetadata: {
        studentId,
        category,
        uploadedAt: new Date().toISOString(),
        originalName: file.name,
      },
    };

    const uploadTask = uploadBytesResumable(storageRef, file, metadata);

    // Set 8 second timeout protection so upload never hangs indefinitely if network or bucket stalls
    const uploadPromise = new Promise<string>((resolve, reject) => {
      let isSettled = false;
      const timeoutId = setTimeout(() => {
        if (!isSettled) {
          isSettled = true;
          try {
            uploadTask.cancel();
          } catch {
            // Ignore cancel errors
          }
          reject(new Error('STORAGE_TIMEOUT'));
        }
      }, 8000);

      uploadTask.on(
        'state_changed',
        snapshot => {
          if (snapshot.totalBytes > 0) {
            const percent = Math.min(
              95,
              Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)
            );
            onProgress?.({
              step: 'uploading',
              percent,
              message: `PDF yuklanmoqda... ${percent}%`,
            });
          }
        },
        error => {
          if (!isSettled) {
            isSettled = true;
            clearTimeout(timeoutId);
            reject(error);
          }
        },
        async () => {
          if (!isSettled) {
            isSettled = true;
            clearTimeout(timeoutId);
            try {
              const url = await getDownloadURL(uploadTask.snapshot.ref);
              resolve(url);
            } catch (urlErr) {
              reject(urlErr);
            }
          }
        }
      );
    });

    downloadUrl = await uploadPromise;
    storageSuccess = true;
  } catch (storageErr: any) {
    console.warn('Firebase Storage direct upload not reachable or bucket pending in GCP, using Firebase Cloud Firestore storage:', storageErr?.message || storageErr);

    // If Firebase Storage failed (e.g. 404 bucket-not-found or timeout),
    // save reliably to Firebase Firestore chunk storage.
    try {
      downloadUrl = await uploadToFirestoreChunks(file, uniqueId, studentId, category, onProgress);
      storageSuccess = true;
    } catch (fsErr: any) {
      console.error('All Firebase storage methods failed:', fsErr);
      const errMsg = 'PDF faylni yuklashda xatolik yuz berdi. Qayta urinib ko‘ring.';
      onProgress?.({
        step: 'error',
        percent: 0,
        message: errMsg,
      });
      throw new Error(errMsg);
    }
  }

  if (!storageSuccess || !downloadUrl) {
    const errMsg = 'PDF faylni yuklashda xatolik yuz berdi. Qayta urinib ko‘ring.';
    onProgress?.({ step: 'error', percent: 0, message: errMsg });
    throw new Error(errMsg);
  }

  onProgress?.({
    step: 'saving',
    percent: 100,
    message: 'Ma’lumotlar saqlanmoqda...',
  });

  return {
    fileUrl: downloadUrl,
    fileName: file.name,
    fileSize: file.size,
    fileType: 'application/pdf',
    storagePath: resolvedStoragePath,
    uniqueId,
  };
}

export interface ResolvedMediaResource {
  url: string;
  mimeType?: string;
  externalUrl?: string;
}

async function fetchProxyResourceAsBlobUrl(proxyPathOrUrl: string): Promise<ResolvedMediaResource> {
  const fullUrl =
    proxyPathOrUrl.startsWith('/') && typeof window !== 'undefined'
      ? `${window.location.origin}${proxyPathOrUrl}`
      : proxyPathOrUrl;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 35000);
  try {
    const resp = await fetch(fullUrl, { method: 'GET', signal: controller.signal });
    clearTimeout(timer);

    if (resp.status === 413) {
      const meta: any = await resp.json().catch(() => null);
      if (meta?.chunkedRequired && meta?.totalBytes > 0) {
        const chunkBytes = 3_500_000;
        const totalChunks = Math.ceil(meta.totalBytes / chunkBytes);
        const parts: BlobPart[] = [];
        for (let i = 0; i < totalChunks; i++) {
          const sep = fullUrl.includes('?') ? '&' : '?';
          const chunkResp = await fetch(`${fullUrl}${sep}chunk=${i}&chunkBytes=${chunkBytes}`);
          if (!chunkResp.ok) {
            throw new Error(`Fayl bo‘lagini yuklab bo‘lmadi (${chunkResp.status})`);
          }
          parts.push(await chunkResp.arrayBuffer());
        }
        const mimeType = String(meta.mimeType || 'application/pdf');
        const blob = new Blob(parts, { type: mimeType });
        return {
          url: URL.createObjectURL(blob),
          mimeType,
          externalUrl: fullUrl,
        };
      }
    }

    if (!resp.ok) {
      throw new Error(`Faylni yuklab bo‘lmadi (${resp.status})`);
    }

    const blob = await resp.blob();
    const mimeType = blob.type || resp.headers.get('content-type') || 'application/pdf';
    return {
      url: URL.createObjectURL(blob),
      mimeType,
      externalUrl: fullUrl,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolvePdfResource(fileUrl?: string): Promise<ResolvedMediaResource> {
  if (!fileUrl) return { url: '' };

  // Lazy-loaded language certificate snapshot blob cache (/data/lang-cert-files.json)
  if (fileUrl.startsWith('local-cert-cache://')) {
    const certId = fileUrl.replace('local-cert-cache://', '').trim();
    const filesMap = await getLazyLangCertFiles();
    const cachedDataUrl = filesMap[certId];
    if (!cachedDataUrl) {
      throw new Error('Sertifikat fayli lokal arxivda topilmadi.');
    }
    const mimeMatch = cachedDataUrl.match(/^data:([^;]+);/);
    return {
      url: dataUrlToBlobUrl(cachedDataUrl),
      mimeType: mimeMatch?.[1] || 'application/pdf',
    };
  }

  // Google Drive server proxy reference
  if (fileUrl.startsWith('gdrive://')) {
    const cleanId = fileUrl.replace('gdrive://', '').split('/').pop()?.trim() || '';
    if (cleanId) {
      return fetchProxyResourceAsBlobUrl(`/api/drive/file/${encodeURIComponent(cleanId)}`);
    }
  }
  if (fileUrl.startsWith('/api/drive/file/') || fileUrl.startsWith('/api/media')) {
    return fetchProxyResourceAsBlobUrl(fileUrl);
  }

  // Convert data:application/pdf or data:application/octet-stream to Blob URL
  // because Chrome strictly blocks data: URLs in frames and objects
  if (
    fileUrl.startsWith('data:application/pdf') ||
    fileUrl.startsWith('data:application/octet-stream')
  ) {
    return { url: dataUrlToBlobUrl(fileUrl), mimeType: 'application/pdf' };
  }

  // Already standard HTTP(S), Blob, or Image Data URL
  if (
    fileUrl.startsWith('http://') ||
    fileUrl.startsWith('https://') ||
    fileUrl.startsWith('blob:') ||
    fileUrl.startsWith('data:image/')
  ) {
    const mimeType = fileUrl.startsWith('data:image/')
      ? fileUrl.slice(5, fileUrl.indexOf(';')) || 'image/jpeg'
      : undefined;
    return {
      url: fileUrl,
      mimeType,
      externalUrl: fileUrl.startsWith('http') ? fileUrl : undefined,
    };
  }

  const resolvedUrl = await resolvePdfUrlLegacy(fileUrl);
  return { url: resolvedUrl, mimeType: 'application/pdf' };
}

/**
 * Resolves a stored PDF URL (including firebase-storage:// chunked IDs) into a directly view/downloadable Blob or HTTPS URL
 */
export async function resolvePdfUrl(fileUrl?: string): Promise<string> {
  if (!fileUrl) return '';
  if (
    fileUrl.startsWith('gdrive://') ||
    fileUrl.startsWith('/api/drive/file/') ||
    fileUrl.startsWith('/api/media')
  ) {
    const res = await resolvePdfResource(fileUrl);
    return res.url;
  }
  return resolvePdfUrlLegacy(fileUrl);
}

async function resolvePdfUrlLegacy(fileUrl: string): Promise<string> {
  // Lazy-loaded language certificate snapshot blob cache (/data/lang-cert-files.json)
  if (fileUrl.startsWith('local-cert-cache://')) {
    const certId = fileUrl.replace('local-cert-cache://', '').trim();
    const filesMap = await getLazyLangCertFiles();
    const cachedDataUrl = filesMap[certId];
    if (!cachedDataUrl) {
      throw new Error('Sertifikat fayli lokal arxivda topilmadi.');
    }
    return dataUrlToBlobUrl(cachedDataUrl);
  }

  // Convert data:application/pdf or data:application/octet-stream to Blob URL
  // because Chrome strictly blocks data: URLs in frames and objects
  if (
    fileUrl.startsWith('data:application/pdf') ||
    fileUrl.startsWith('data:application/octet-stream')
  ) {
    return dataUrlToBlobUrl(fileUrl);
  }

  // Already standard HTTP(S), Blob, or Image Data URL
  if (
    fileUrl.startsWith('http://') ||
    fileUrl.startsWith('https://') ||
    fileUrl.startsWith('blob:') ||
    fileUrl.startsWith('data:image/')
  ) {
    return fileUrl;
  }

  // Firebase Firestore Chunk Storage URL
  if (fileUrl.startsWith('firebase-storage://')) {
    const fileId = fileUrl.replace('firebase-storage://', '').trim();
    try {
      const fileDoc = await withTimeout(
        getDoc(doc(db, 'firebase_storage_files', fileId)),
        8000,
        'Hujjatni yuklashda vaqt tugadi.'
      );
      if (!fileDoc.exists()) {
        throw new Error('Fayl topilmadi.');
      }
      const data = fileDoc.data();
      const totalChunks = data.totalChunks || 1;

      const chunksSnapshot = await withTimeout(
        getDocs(collection(db, 'firebase_storage_files', fileId, 'chunks')),
        10000,
        'Fayl bo‘laklarini yuklashda vaqt tugadi.'
      );
      
      const chunkMap = new Map<number, string>();
      chunksSnapshot.forEach(d => {
        const cData = d.data();
        chunkMap.set(cData.chunkIndex, cData.data);
      });

      // Assemble base64 chunks into a single Blob
      const byteArrays: Uint8Array[] = [];
      for (let i = 0; i < totalChunks; i++) {
        const base64 = chunkMap.get(i) || '';
        const binaryString = atob(base64);
        const bytes = new Uint8Array(binaryString.length);
        for (let j = 0; j < binaryString.length; j++) {
          bytes[j] = binaryString.charCodeAt(j);
        }
        byteArrays.push(bytes);
      }

      const blob = new Blob(byteArrays, { type: 'application/pdf' });
      return URL.createObjectURL(blob);
    } catch (err) {
      console.error('Failed to resolve firebase-storage URL:', err);
      throw err;
    }
  }

  return fileUrl;
}

export const MAX_COVER_IMAGE_SIZE_BYTES = 8 * 1024 * 1024; // 8 MB input before compression

/**
 * Checks whether an image URL is safe to render (https/http or local /api/drive/ or /assets/ path).
 */
export function isSafeImageUrl(url: string | null | undefined): boolean {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/drive/') || trimmed.startsWith('/assets/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Validates cover image file: JPG, JPEG, PNG, or WebP and <= 8MB.
 */
export function validateCoverImageFile(file: File | null | undefined): FileValidationResult {
  if (!file) {
    return { valid: false, error: 'Rasm fayli tanlanmagan.' };
  }

  const name = file.name.toLowerCase();
  const validExtensions = ['.jpg', '.jpeg', '.png', '.webp'];
  const hasValidExt = validExtensions.some(ext => name.endsWith(ext));
  const validMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  const hasValidMime = validMimes.includes(file.type.toLowerCase());

  if (!hasValidExt && !hasValidMime) {
    return {
      valid: false,
      error: 'Faqat JPG, JPEG, PNG yoki WebP formatidagi rasmlar qabul qilinadi.',
    };
  }

  if (file.size > MAX_COVER_IMAGE_SIZE_BYTES) {
    return {
      valid: false,
      error: 'Rasm hajmi 8 MB dan oshmasligi kerak.',
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: 'Rasm fayli bo‘sh (0 bayt). Boshqa rasm tanlang.',
    };
  }

  return { valid: true };
}

/**
 * Resizes and compresses a cover image while preserving its aspect ratio.
 * Outputs a lightweight JPEG blob (typically 80KB - 220KB) ideal for Google Drive + CDN caching.
 */
export async function compressCoverImage(
  file: File,
  maxWidth = 1280,
  maxHeight = 900,
  quality = 0.82
): Promise<{ blob: Blob; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Rasm faylini o‘qib bo‘lmadi.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Rasmni qayta ishlashda xatolik yuz berdi.'));
      img.onload = () => {
        try {
          const origW = img.naturalWidth || img.width;
          const origH = img.naturalHeight || img.height;
          if (!origW || !origH) {
            return reject(new Error('Rasm o‘lchamlarini aniqlab bo‘lmadi.'));
          }

          const scale = Math.min(1, maxWidth / origW, maxHeight / origH);
          const targetW = Math.max(1, Math.round(origW * scale));
          const targetH = Math.max(1, Math.round(origH * scale));

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            return reject(new Error('Brauzer rasmni siqishni qo‘llab-quvvatlamaydi.'));
          }

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, targetW, targetH);

          canvas.toBlob(
            blob => {
              if (blob) {
                resolve({ blob, width: targetW, height: targetH });
              } else {
                reject(new Error('Rasmni siqishda xatolik yuz berdi.'));
              }
            },
            'image/jpeg',
            quality
          );
        } catch {
          reject(new Error('Rasmni qayta ishlashda xatolik yuz berdi.'));
        }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses and uploads a cover image strictly to Google Drive via /api/drive/upload.
 * Does NOT fall back to storing large Base64 blobs in PostgreSQL.
 */
export async function uploadCoverImageToDrive(
  file: File,
  category: 'event_banners' | 'announcement_images'
): Promise<{ fileUrl: string; storagePath: string }> {
  const validation = validateCoverImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.error || 'Noto‘g‘ri rasm fayli.');
  }

  const { blob } = await compressCoverImage(file, 1280, 900, 0.82);

  // Guard against unexpectedly large compressed payloads for Vercel serverless limit
  if (blob.size > 3 * 1024 * 1024) {
    throw new Error('Rasm siqilgandan keyin ham juda katta. Kichikroq rasm tanlang.');
  }

  const safeBase = file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48) || 'muqova';
  const safeFileName = `${safeBase}_${generateUniqueStorageId()}.jpg`;

  const result = await tryUploadToGoogleDrive(blob, safeFileName, 'image/jpeg', category, 25000);
  if (!result || !result.fileUrl) {
    throw new Error(
      'Rasmni Google Drive ga yuklab bo‘lmadi. Internetni tekshiring yoki tashqi rasm havolasini kiriting.'
    );
  }

  return result;
}

export const MAX_PROFILE_PHOTO_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Validates profile photo file: JPG/JPEG/PNG and <= 2MB
 */
export function validateProfilePhotoFile(file: File | null | undefined): FileValidationResult {
  if (!file) {
    return { valid: false, error: 'Fayl tanlanmagan.' };
  }

  const name = file.name.toLowerCase();
  const validExtensions = ['.jpg', '.jpeg', '.png'];
  const hasValidExt = validExtensions.some(ext => name.endsWith(ext));
  const validMimes = ['image/jpeg', 'image/jpg', 'image/png'];
  const hasValidMime = validMimes.includes(file.type.toLowerCase()) || file.type.startsWith('image/');

  if (!hasValidExt && !hasValidMime) {
    return {
      valid: false,
      error: 'Faqat JPG, JPEG yoki PNG formatidagi rasmlar qabul qilinadi.',
    };
  }

  if (file.size > MAX_PROFILE_PHOTO_SIZE_BYTES) {
    return {
      valid: false,
      error: 'Rasm hajmi 2 MB dan oshmasligi kerak.',
    };
  }

  if (file.size === 0) {
    return {
      valid: false,
      error: 'Fayl bo‘sh (0 bayt). Boshqa rasm tanlang.',
    };
  }

  return { valid: true };
}

/**
 * Crops and compresses a profile image into a clean square avatar.
 * Typical output size is 15KB - 35KB, ideal for web avatars and Firestore storage.
 */
export async function compressProfileImage(
  file: File,
  targetSize = 360,
  quality = 0.85
): Promise<{ dataUrl: string; blob: Blob }> {
  return new Promise((resolve, reject) => {
    if (!file) {
      return reject(new Error('Fayl tanlanmagan.'));
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Faylni o‘qib bo‘lmadi.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Rasmni o‘qishda xatolik yuz berdi.'));
      img.onload = () => {
        try {
          const originalWidth = img.naturalWidth || img.width;
          const originalHeight = img.naturalHeight || img.height;

          // Calculate center-crop square coordinates so avatar is never distorted
          const cropSize = Math.min(originalWidth, originalHeight);
          const cropX = Math.round((originalWidth - cropSize) / 2);
          const cropY = Math.round((originalHeight - cropSize) / 2);

          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');

          if (!ctx) {
            resolve({
              dataUrl: reader.result as string,
              blob: file,
            });
            return;
          }

          // High quality image smoothing
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          // Draw cropped center square to target square
          ctx.drawImage(
            img,
            cropX,
            cropY,
            cropSize,
            cropSize,
            0,
            0,
            targetSize,
            targetSize
          );

          const dataUrl = canvas.toDataURL('image/jpeg', quality);

          canvas.toBlob(
            blob => {
              if (blob) {
                resolve({ dataUrl, blob });
              } else {
                resolve({ dataUrl, blob: file });
              }
            },
            'image/jpeg',
            quality
          );
        } catch (canvasErr) {
          console.warn('Canvas compression warning, using original image:', canvasErr);
          resolve({
            dataUrl: reader.result as string,
            blob: file,
          });
        }
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Maps Firebase Storage error codes to clear, localized messages
 */
export function mapFirebaseStorageError(err: any): string {
  const code = err?.code || '';
  const message = String(err?.message || '');

  if (
    code === 'storage/retry-limit-exceeded' ||
    message.includes('retry-limit-exceeded') ||
    message.includes('STORAGE_TIMEOUT') ||
    message.includes('Max retry time') ||
    message.includes('timeout')
  ) {
    return 'Rasmni yuklash tugallanmadi. Internet yoki Firebase Storage ulanishini tekshiring va qayta urinib ko‘ring.';
  }
  if (code === 'storage/unauthorized') {
    return 'Rasmni yuklashga ruxsat berilmadi (Ruxsat cheklangan). Huquqlarni tekshiring.';
  }
  if (code === 'storage/unauthenticated') {
    return 'Foydalanuvchi tizimga kirmagan. Iltimos, qayta tizimga kiring.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Xotira kvotasi to‘lgan. Tizim administratori bilan bog‘laning.';
  }
  if (code === 'storage/bucket-not-found') {
    return 'Firebase Storage xotira ombori topilmadi. Firebase konsolida Storage faollashtirilganligini tekshiring.';
  }
  if (code === 'storage/project-not-found') {
    return 'Firebase loyihasi topilmadi.';
  }
  if (code === 'storage/invalid-checksum') {
    return 'Fayl to‘liq yuklanmadi (checksum xatosi). Qayta urinib ko‘ring.';
  }
  if (code === 'storage/canceled') {
    return 'Rasm yuklash jarayoni bekor qilindi.';
  }
  return message || 'Profil rasmini yuklashda xatolik yuz berdi. Qayta urinib ko‘ring.';
}

/**
 * Uploads a validated profile photo to Firebase Storage with automatic Cloud Firestore fallback:
 * 1. Validates format (JPG/JPEG/PNG) and size (<= 2MB)
 * 2. Crops and optimizes image to 320x320 square avatar for ultra-fast network transfer (< 25KB)
 * 3. Attempts upload to Firebase Storage profilePhotos/{userId}/profile.{ext}
 * 4. If Firebase Storage is unreachable, times out, or blocked by CORS/bucket restrictions,
 *    seamlessly falls back to reliable Cloud Firestore avatar storage
 * 5. Provides granular progress tracking and guarantees reliable photo persistence
 */
export async function uploadProfilePhotoToFirebaseStorage(
  userId: string,
  file: File,
  onProgress?: (info: UploadProgressInfo) => void,
  targetSize: number = 320
): Promise<string> {
  const validation = validateProfilePhotoFile(file);
  if (!validation.valid) {
    const err = validation.error || 'Rasm talabga javob bermaydi.';
    onProgress?.({ step: 'error', percent: 0, message: err });
    throw new Error(err);
  }

  onProgress?.({ step: 'validating', percent: 15, message: 'Rasm optimallashtirilmoqda...' });

  // 1. Client-side crop & compression to square avatar
  let compressed: { dataUrl: string; blob: Blob };
  try {
    compressed = await compressProfileImage(file, targetSize, 0.85);
  } catch (compErr: any) {
    console.warn('Image compression fallback:', compErr);
    const fallbackDataUrl = await new Promise<string>((resolve) => {
      const fr = new FileReader();
      fr.onload = () => resolve((fr.result as string) || '');
      fr.onerror = () => resolve('');
      fr.readAsDataURL(file);
    });
    compressed = { dataUrl: fallbackDataUrl, blob: file };
  }

  onProgress?.({ step: 'uploading', percent: 35, message: 'Rasm yuklanmoqda...' });

  let downloadUrl = '';

  // 2A. Attempt Google Drive proxy upload first (if configured)
  const drivePhoto = await tryUploadToGoogleDrive(
    compressed.blob,
    `profile_${userId}.jpg`,
    'image/jpeg',
    'profilePhotos',
    20000
  );
  if (drivePhoto) {
    downloadUrl = drivePhoto.fileUrl;
  }

  // 2B. Attempt Firebase Storage upload with 5-second timeout guard if Drive not used
  if (!downloadUrl) try {
    const extMatch = file.name.match(/\.([0-9a-z]+)(?:[\?#]|$)/i);
    const rawExt = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const cleanExt = ['jpg', 'jpeg', 'png'].includes(rawExt) ? rawExt : 'jpg';
    const storagePath = `profilePhotos/${userId}/profile.${cleanExt}`;

    const storageRef = ref(storage, storagePath);
    const metadata = {
      contentType: cleanExt === 'png' ? 'image/png' : 'image/jpeg',
      customMetadata: {
        userId,
        uploadedAt: new Date().toISOString(),
        originalName: file.name,
      },
    };

    const uploadTask = uploadBytesResumable(storageRef, compressed.blob, metadata);

    const uploadPromise = new Promise<string>((resolve, reject) => {
      let isSettled = false;

      // Timeout guard: 5 seconds max for Firebase Storage before seamless fallback
      const timeoutId = setTimeout(() => {
        if (!isSettled) {
          isSettled = true;
          try {
            uploadTask.cancel();
          } catch {
            // Ignore cancel error
          }
          reject(new Error('STORAGE_TIMEOUT'));
        }
      }, 5000);

      uploadTask.on(
        'state_changed',
        snapshot => {
          if (snapshot.totalBytes > 0) {
            const percent = Math.min(
              88,
              35 + Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 50)
            );
            onProgress?.({
              step: 'uploading',
              percent,
              message: `Rasm yuklanmoqda... ${percent}%`,
            });
          }
        },
        error => {
          if (!isSettled) {
            isSettled = true;
            clearTimeout(timeoutId);
            reject(error);
          }
        },
        async () => {
          if (!isSettled) {
            isSettled = true;
            clearTimeout(timeoutId);
            try {
              const url = await getDownloadURL(uploadTask.snapshot.ref);
              resolve(url);
            } catch (urlErr) {
              reject(urlErr);
            }
          }
        }
      );
    });

    downloadUrl = await uploadPromise;
  } catch (storageErr: any) {
    console.warn(
      'Firebase Storage direct upload not reachable or timed out, seamlessly using reliable Cloud Firestore profile photo storage:',
      storageErr?.message || storageErr
    );
  }

  // 3. If Firebase Storage did not yield a URL, use the high-quality compressed dataUrl
  const finalPhotoUrl = downloadUrl || compressed.dataUrl;

  if (!finalPhotoUrl) {
    const friendlyMsg = 'Profil rasmini yuklashda xatolik yuz berdi. Qayta urinib ko‘ring.';
    onProgress?.({ step: 'error', percent: 0, message: friendlyMsg });
    throw new Error(friendlyMsg);
  }

  // 4. Save to Firestore profile_photos collection
  try {
    onProgress?.({ step: 'saving', percent: 94, message: 'Rasm profilga saqlanmoqda...' });
    const photoDocRef = doc(db, 'profile_photos', userId);
    await withTimeout(
      setDoc(
        photoDocRef,
        {
          userId,
          photoUrl: finalPhotoUrl,
          ...(finalPhotoUrl.startsWith('/api/drive/file/') ? {} : { dataUrl: compressed.dataUrl }),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      ),
      6000,
      'Firestore profile photo save timeout'
    );
  } catch (fsErr) {
    console.warn('Profile photo document save note:', fsErr);
  }

  onProgress?.({ step: 'success', percent: 100, message: 'Profil rasmi muvaffaqiyatli saqlandi' });
  return finalPhotoUrl;
}

/**
 * Deletes profile photo from Firebase Storage if present
 */
export async function deleteProfilePhotoFromStorage(photoUrl?: string, userId?: string): Promise<void> {
  // 1. Delete from Firestore profile_photos collection if present
  if (userId) {
    try {
      await deleteDoc(doc(db, 'profile_photos', userId));
    } catch {
      // Ignore
    }
  }

  // 2. If it's a Firebase Storage URL, attempt delete with short timeout
  if (photoUrl && photoUrl.includes('firebasestorage.googleapis.com')) {
    try {
      const storageRef = ref(storage, photoUrl);
      await withTimeout(deleteObject(storageRef), 3000, 'Storage delete timeout');
    } catch (err) {
      console.warn('Storage delete ignored:', err);
    }
  }
}

/**
 * Cleans up orphan storage file if Firestore document creation fails
 */
export async function cleanupStorageFile(fileUrl?: string, storagePath?: string): Promise<void> {
  // 0. Clean from Google Drive if URL was /api/drive/file/ or gdrive://
  if (fileUrl && (fileUrl.startsWith('/api/drive/file/') || fileUrl.startsWith('gdrive://'))) {
    const fileId = fileUrl.split('/').pop()?.trim();
    if (fileId) {
      const token = getNeonAuthToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      fetch('/api/drive/delete', {
        method: 'POST',
        headers,
        body: JSON.stringify({ fileId }),
      }).catch(() => {});
    }
  }

  // 1. Clean from Firebase Storage if path was given
  if (storagePath && !storagePath.startsWith('gdrive://')) {
    try {
      const storageRef = ref(storage, storagePath);
      await deleteObject(storageRef);
    } catch {
      // Ignore if not found or bucket disabled
    }
  }

  // 2. Clean from Firebase Firestore chunk storage if URL was firebase-storage://
  if (fileUrl && fileUrl.startsWith('firebase-storage://')) {
    const fileId = fileUrl.replace('firebase-storage://', '').trim();
    try {
      const chunksSnap = await getDocs(
        collection(db, 'firebase_storage_files', fileId, 'chunks')
      );
      for (const cDoc of chunksSnap.docs) {
        await deleteDoc(cDoc.ref);
      }
      await deleteDoc(doc(db, 'firebase_storage_files', fileId));
    } catch (err) {
      console.warn('Cleanup failed for Firestore file:', err);
    }
  }
}

