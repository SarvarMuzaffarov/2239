import React, { useState, useEffect, useRef, useMemo } from 'react';
import jsQR from 'jsqr';
import {
  X,
  QrCode,
  Camera,
  CameraOff,
  CheckCircle2,
  UserCheck,
  Search,
  Loader2,
  RotateCcw,
  Users,
  AlertCircle,
  ImageUp,
} from 'lucide-react';
import type { EventItem, StudentProfile, UserAccount } from '../types';
import { checkInStudentForEvent } from '../services/firestoreService';

interface EventQrCheckInModalProps {
  isOpen: boolean;
  event: EventItem | null;
  students: StudentProfile[];
  currentUser: UserAccount | null;
  initialStudentId?: string | null;
  onClose: () => void;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

function parseStudentIdFromQrText(rawText: string): string | null {
  const raw = rawText.trim();
  if (!raw) return null;

  // Match query parameter ?student=... anywhere (e.g. https://site/#event/123?student=abc or ?student=abc)
  const queryMatch = raw.match(/[?&](?:student|talaba)=([^&#\s]+)/i);
  if (queryMatch && queryMatch[1]) {
    try {
      return decodeURIComponent(queryMatch[1]).trim();
    } catch {
      return queryMatch[1].trim();
    }
  }

  // Match #student/abc or /student/abc
  const pathMatch = raw.match(/(?:#|\/)student\/([^/?#\s]+)/i);
  if (pathMatch && pathMatch[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim();
    } catch {
      return pathMatch[1].trim();
    }
  }

  // Direct student ID token
  if (/^[a-zA-Z0-9_-]{4,100}$/.test(raw)) {
    return raw;
  }

  return null;
}

export const EventQrCheckInModal: React.FC<EventQrCheckInModalProps> = ({
  isOpen,
  event,
  students,
  currentUser,
  initialStudentId = null,
  onClose,
  onNotify,
}) => {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [recentScan, setRecentScan] = useState<{
    studentId: string;
    studentName: string;
    alreadyCheckedIn: boolean;
    timestamp: string;
  } | null>(null);
  const [checkedInIdsLocal, setCheckedInIdsLocal] = useState<string[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const qrImageInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScannedTokenRef = useRef<{ value: string; time: number }>({ value: '', time: 0 });
  const initialHandledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen || !event) return;
    setCheckedInIdsLocal(Array.isArray(event.checkedInIds) ? event.checkedInIds : []);
  }, [isOpen, event?.id, event?.checkedInIds]);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setRecentScan(null);
      setManualInput('');
      setSearchQuery('');
      setCameraError(null);
      initialHandledRef.current = null;
    }
    return () => {
      stopCamera();
    };
  }, [isOpen]);

  const performCheckIn = async (studentIdOrToken: string, undo: boolean = false) => {
    if (!event || !currentUser || isProcessing) return;
    const parsedId = parseStudentIdFromQrText(studentIdOrToken) || studentIdOrToken.trim();
    if (!parsedId) {
      onNotify?.('error', 'Talaba ID yoki QR havola noto‘g‘ri.');
      return;
    }

    setIsProcessing(true);
    try {
      const result = await checkInStudentForEvent(
        event.id,
        parsedId,
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role },
        undo
      );

      setCheckedInIdsLocal(prev => {
        if (undo) return prev.filter(id => id !== parsedId);
        return prev.includes(parsedId) ? prev : [...prev, parsedId];
      });

      setRecentScan({
        studentId: parsedId,
        studentName: result.studentName,
        alreadyCheckedIn: result.alreadyCheckedIn,
        timestamp: new Date().toLocaleTimeString('uz-UZ'),
      });

      if (undo) {
        onNotify?.('info', `${result.studentName} davomati bekor qilindi.`);
      } else if (result.alreadyCheckedIn) {
        onNotify?.('info', `${result.studentName} allaqachon ro‘yxatdan o‘tkazilgan.`);
      } else {
        onNotify?.('success', `${result.studentName} tadbirga muvaffaqiyatli qayd etildi!`);
      }
    } catch (err: any) {
      onNotify?.('error', err?.message || 'Check-in bajarishda xatolik yuz berdi.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Auto-process scanned QR link when Admin opens #event/{eventId}?student={studentId}
  useEffect(() => {
    if (!isOpen || !event || !initialStudentId || !currentUser) return;
    if (initialHandledRef.current === initialStudentId) return;
    initialHandledRef.current = initialStudentId;
    performCheckIn(initialStudentId, false);
  }, [isOpen, event?.id, initialStudentId, currentUser?.id]);

  const startCamera = async () => {
    setCameraError(null);
    if (!window.isSecureContext) {
      setCameraError('Kamera faqat himoyalangan (HTTPS) ulanishda ishlaydi.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Brauzeringiz yoki joriy oyna kamera skanerini qo‘llab-quvvatlamaydi. QR rasm yuklang yoki qo‘lda belgilang.');
      return;
    }

    let stream: MediaStream | null = null;
    let lastError: any = null;

    const constraintsList: MediaStreamConstraints[] = [
      { video: { facingMode: { ideal: 'environment' } }, audio: false },
      { video: true, audio: false },
    ];

    for (const constraints of constraintsList) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err: any) {
        lastError = err;
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError' || err?.name === 'SecurityError') {
          break;
        }
      }
    }

    if (!stream) {
      const errName = lastError?.name || '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setCameraError('Kameraga ruxsat berilmadi. Brauzer manzil satridan kameraga ruxsat bering (yoki saytni alohida oynada ochib ko‘ring).');
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setCameraError('Qurilmada kamera topilmadi yoki ulanmagan. Pastdan QR-kod rasmini yuklashingiz yoki qo‘lda belgilashingiz mumkin.');
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setCameraError('Kamera boshqa dastur yoki brauzer oynasi tomonidan band qilingan. Uni yopib qayta urining.');
      } else if (errName === 'SecurityError') {
        setCameraError('Ushbu ko‘rinishda kamera xavfsizlik sababli bloklangan. Saytni alohida oynada oching yoki QR rasm yuklang.');
      } else {
        setCameraError('Kamerani ishga tushirib bo‘lmadi. QR rasm yuklash, USB skaner yoki ism orqali belgilashingiz mumkin.');
      }
      setCameraActive(false);
      return;
    }

    streamRef.current = stream;
    setCameraActive(true);

    setTimeout(() => {
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
        scheduleScanLoop();
      }
    }, 100);
  };

  const handleQrImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const canvas = canvasRef.current || document.createElement('canvas');
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
        if (code?.data) {
          setCameraError(null);
          await performCheckIn(code.data, false);
        } else {
          onNotify?.('error', 'Yuklangan rasmdan QR-kod aniqlanmadi. Aniqroq rasm yuklab ko‘ring.');
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const scheduleScanLoop = () => {
    const BarcodeDetectorCtor = (window as any).BarcodeDetector;
    const detector = BarcodeDetectorCtor
      ? new BarcodeDetectorCtor({ formats: ['qr_code'] })
      : null;

    const tick = async () => {
      if (!streamRef.current || !videoRef.current) return;
      const video = videoRef.current;

      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        let detectedText: string | null = null;

        if (detector) {
          try {
            const codes = await detector.detect(video);
            if (codes && codes.length > 0 && codes[0].rawValue) {
              detectedText = String(codes[0].rawValue);
            }
          } catch {
            // Fall through to jsQR canvas decoder
          }
        }

        if (!detectedText && canvasRef.current) {
          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            const targetW = Math.min(640, video.videoWidth);
            const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW);
            if (canvas.width !== targetW || canvas.height !== targetH) {
              canvas.width = targetW;
              canvas.height = targetH;
            }
            ctx.drawImage(video, 0, 0, targetW, targetH);
            const imageData = ctx.getImageData(0, 0, targetW, targetH);
            const code = jsQR(imageData.data, targetW, targetH, {
              inversionAttempts: 'dontInvert',
            });
            if (code?.data) {
              detectedText = code.data;
            }
          }
        }

        if (detectedText) {
          const now = Date.now();
          if (
            detectedText !== lastScannedTokenRef.current.value ||
            now - lastScannedTokenRef.current.time > 3000
          ) {
            lastScannedTokenRef.current = { value: detectedText, time: now };
            await performCheckIn(detectedText, false);
          }
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  const registeredSet = useMemo(
    () => new Set(event?.participantIds || []),
    [event?.participantIds]
  );
  const checkedInSet = useMemo(() => new Set(checkedInIdsLocal), [checkedInIdsLocal]);

  const searchableStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = students.filter(s => !s.isDeleted);
    const prioritized = [...list].sort((a, b) => {
      const aReg = registeredSet.has(a.id) ? 0 : 1;
      const bReg = registeredSet.has(b.id) ? 0 : 1;
      if (aReg !== bReg) return aReg - bReg;
      return a.fullName.localeCompare(b.fullName);
    });
    if (!q) {
      return prioritized.filter(s => registeredSet.has(s.id)).slice(0, 20);
    }
    return prioritized
      .filter(
        s =>
          s.fullName.toLowerCase().includes(q) ||
          (s.group || '').toLowerCase().includes(q) ||
          (s.phone || '').toLowerCase().includes(q) ||
          s.id.toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [students, searchQuery, registeredSet]);

  if (!isOpen || !event) return null;

  const totalRegistered = event.participantIds?.length || 0;
  const totalCheckedIn = checkedInIdsLocal.length;

  return (
    <div className="fixed inset-0 z-60 overflow-y-auto bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-3xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
              <QrCode className="w-4 h-4 shrink-0" />
              <span>QR-kod orqali tadbir davomati (Check-in)</span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 truncate mt-0.5">
              {event.title}
            </h3>
            <p className="text-xs text-slate-500 tabular-nums mt-0.5">
              Ro‘yxatdan o‘tgan: <strong className="text-slate-900">{totalRegistered}</strong> · Kelganlar:{' '}
              <strong className="text-emerald-700">{totalCheckedIn}</strong>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {/* Recent Check-in Feedback */}
          {recentScan && (
            <div
              className={`p-4 rounded-xl border flex items-center justify-between gap-3 text-xs ${
                recentScan.alreadyCheckedIn
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <div className="font-bold text-sm truncate">{recentScan.studentName}</div>
                  <div className="tabular-nums opacity-85">
                    {recentScan.alreadyCheckedIn
                      ? `Allaqachon qayd etilgan (${recentScan.timestamp})`
                      : `Davomat tasdiqlandi (${recentScan.timestamp})`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => performCheckIn(recentScan.studentId, true)}
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 rounded-lg font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Bekor qilish</span>
              </button>
            </div>
          )}

          {/* Camera Scanner Card */}
          <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">Kamera orqali skanerlash</h4>
                <p className="text-xs text-slate-500">
                  Talabaning PDF chiptasidagi QR-kodni kameraga qarating.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={qrImageInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleQrImageUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => qrImageInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ImageUp className="w-4 h-4 text-blue-900" />
                  <span>QR rasmdan o‘qish</span>
                </button>
                {cameraActive ? (
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <CameraOff className="w-4 h-4" />
                    <span>Kamerani to‘xtatish</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startCamera}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Kamerani yoqish</span>
                  </button>
                )}
              </div>
            </div>

            {cameraError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{cameraError}</span>
              </div>
            )}

            {cameraActive && (
              <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-video max-h-64 flex items-center justify-center">
                <video ref={videoRef} playsInline muted className="w-full h-full object-cover" />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-44 h-44 border-2 border-white/80 rounded-2xl shadow-lg" />
                </div>
              </div>
            )}
            <canvas ref={canvasRef} className="hidden" />

            {/* Manual QR link / USB scanner input */}
            <form
              onSubmit={e => {
                e.preventDefault();
                if (!manualInput.trim()) return;
                performCheckIn(manualInput.trim(), false);
                setManualInput('');
              }}
              className="flex flex-col sm:flex-row gap-2 pt-1"
            >
              <input
                type="text"
                value={manualInput}
                onChange={e => setManualInput(e.target.value)}
                placeholder="QR havola yoki talaba ID kodini kiriting (USB skaner ham ishlaydi)..."
                className="flex-1 px-3.5 py-2 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
              />
              <button
                type="submit"
                disabled={isProcessing || !manualInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isProcessing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserCheck className="w-3.5 h-3.5" />}
                <span>Belgilash</span>
              </button>
            </form>
          </div>

          {/* Search & Quick Attendance List */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Users className="w-4 h-4 text-blue-900" />
                <span>Ro‘yxat bo‘yicha tezkor davomat</span>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Talaba ismi, guruhi yoki tel..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                />
              </div>
            </div>

            {searchableStudents.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                Ro‘yxatdan o‘tgan talabalar topilmadi. Yuqoridagi qidiruv orqali istalgan talabani topishingiz mumkin.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {searchableStudents.map(st => {
                  const isChecked = checkedInSet.has(st.id);
                  const isReg = registeredSet.has(st.id);
                  return (
                    <div
                      key={st.id}
                      className="px-4 py-2.5 bg-white hover:bg-slate-50 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{st.fullName}</div>
                        <div className="text-[11px] text-slate-500 truncate tabular-nums">
                          {st.group || 'Guruhsiz'} · {st.course}-kurs
                          {!isReg && ' · Ro‘yxatdan o‘tmagan'}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isProcessing}
                        onClick={() => performCheckIn(st.id, isChecked)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isChecked
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200'
                            : 'bg-blue-900 text-white border-blue-900 hover:bg-blue-800'
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{isChecked ? 'Keldi (Bekor qilish)' : 'Keldi deb belgilash'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
          >
            Yopish
          </button>
        </div>
      </div>
    </div>
  );
};
