import React, { useState, useEffect } from 'react';
import {
  LogIn,
  UserPlus,
  Eye,
  EyeOff,
  Lock,
  Phone,
  User,
  BookOpen,
  Users,
  ChevronRight,
  ChevronLeft,
  Check,
  X,
  ShieldAlert,
  CheckCircle2,
  Send,
  KeyRound,
  ArrowLeft,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { loginWithPhone, registerStudent } from '../services/authService';
import { formatUzbekPhone, normalizePhone, validatePasswordStrength } from '../lib/crypto';
import { offlineStore } from '../lib/offlineStore';
import { DirectionSelect } from './DirectionSelect';
import { SupervisorSelect } from './SupervisorSelect';
import { isValidDirection, canonicalizeDirection } from '../constants/directions';
import type { SupervisorProfile, UserAccount } from '../types';

interface Props {
  supervisors: SupervisorProfile[];
  onAuthSuccess: (user: UserAccount) => void;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  initialTab?: 'login' | 'register';
  onClose?: () => void;
}

export const AuthView: React.FC<Props> = ({
  supervisors = [],
  onAuthSuccess,
  onNotify,
  initialTab = 'login',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<'login' | 'register'>(initialTab);

  React.useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  // Login form state
  const [loginPhone, setLoginPhone] = useState('+998 ');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [isLoginLoading, setIsLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  // Register multi-step wizard state (1 to 4)
  const [regStep, setRegStep] = useState<1 | 2 | 3 | 4>(1);

  // Register form state
  const [regFullName, setRegFullName] = useState('');
  const [regPhone, setRegPhone] = useState('+998 ');
  const [regCourse, setRegCourse] = useState<number>(1);
  const [regGroup, setRegGroup] = useState('');
  const [regField, setRegField] = useState('');
  const [regSupervisorId, setRegSupervisorId] = useState('');
  const [regCustomSupervisor, setRegCustomSupervisor] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [isRegLoading, setIsRegLoading] = useState(false);

  // Step validation error message
  const [stepError, setStepError] = useState('');

  // Telegram Bot Password Reset state (strictly Student & Supervisor only)
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [resetStep, setResetStep] = useState<'phone' | 'bot_wait' | 'confirm'>('phone');
  const [resetPhone, setResetPhone] = useState('+998 ');
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [isResetLoading, setIsResetLoading] = useState(false);
  const [resetError, setResetError] = useState('');
  const [resetInfo, setResetInfo] = useState('');
  const [resetRoleLabel, setResetRoleLabel] = useState('');
  const [resetChallengeToken, setResetChallengeToken] = useState('');
  const [cooldownSec, setCooldownSec] = useState(0);
  const [botStatus, setBotStatus] = useState<{
    checked: boolean;
    checking: boolean;
    configured: boolean;
    statusError: boolean;
    botUsername: string | null;
    botUrl: string | null;
  }>({ checked: false, checking: false, configured: false, statusError: false, botUsername: null, botUrl: null });

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setInterval(() => {
      setCooldownSec(prev => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownSec]);

  const checkTelegramBotStatus = async () => {
    setBotStatus(prev => ({ ...prev, checking: true, statusError: false }));
    try {
      const resp = await fetch('/api/telegram/reset?action=status', { cache: 'no-store' });
      const contentType = resp.headers.get('content-type') || '';
      if (!resp.ok || !contentType.includes('application/json')) {
        setBotStatus(prev => ({
          ...prev,
          checked: true,
          checking: false,
          configured: true,
          statusError: true,
        }));
        return;
      }
      const data = await resp.json();
      setBotStatus({
        checked: true,
        checking: false,
        configured: Boolean(data?.configured),
        statusError: false,
        botUsername: data?.botUsername || null,
        botUrl: data?.botUrl || null,
      });
    } catch {
      setBotStatus(prev => ({
        ...prev,
        checked: true,
        checking: false,
        configured: true,
        statusError: true,
      }));
    }
  };

  const openForgotPassword = async () => {
    const prefill = loginPhone.replace(/\D/g, '').length > 3 ? loginPhone : '+998 ';
    setResetPhone(prefill);
    setResetCode('');
    setResetPassword('');
    setResetConfirmPassword('');
    setResetError('');
    setResetInfo('');
    setResetRoleLabel('');
    setResetChallengeToken('');
    setResetStep('phone');
    setShowForgotPassword(true);

    await checkTelegramBotStatus();
  };

  const handleRequestResetCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setResetError('');
    setResetInfo('');

    const digits = resetPhone.replace(/\D/g, '');
    if (digits.length !== 12 || !digits.startsWith('998')) {
      setResetError('To‘g‘ri O‘zbekiston telefon raqamini kiriting (+998 ...).');
      return;
    }

    setIsResetLoading(true);
    try {
      const resp = await fetch('/api/telegram/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'request_code',
          phone: normalizePhone(resetPhone),
        }),
      });
      const data = await resp.json();

      if (!resp.ok || !data?.ok) {
        if (data?.cooldownSeconds) {
          setCooldownSec(Number(data.cooldownSeconds));
        }
        setResetError(data?.error || 'Kod so‘rashda xatolik yuz berdi.');
        return;
      }

      setResetRoleLabel(data.roleLabel || '');
      setResetChallengeToken(typeof data.challengeToken === 'string' ? data.challengeToken : '');
      if (data.botUsername || data.botUrl) {
        setBotStatus({
          checked: true,
          checking: false,
          configured: true,
          statusError: false,
          botUsername: data.botUsername || null,
          botUrl: data.botUrl || null,
        });
      }

      if (data.sent) {
        setCooldownSec(45);
        setResetInfo(data.message || '6 xonali tasdiqlash kodi Telegramingizga yuborildi.');
        setResetStep('confirm');
      } else {
        setResetInfo(
          data.message ||
            'Telegram botga kirib «📱 Telefon raqamimni yuborish» tugmasini bosing — kod darhol botga keladi.'
        );
        setResetStep('bot_wait');
      }
    } catch {
      setResetError('Server bilan bog‘lanishda xatolik yuz berdi. Internetni tekshiring.');
    } finally {
      setIsResetLoading(false);
    }
  };

  const handleConfirmPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError('');

    const cleanCode = resetCode.replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setResetError('Telegram bot yuborgan 6 xonali raqamli kodni kiriting.');
      return;
    }

    const pwdCheck = validatePasswordStrength(resetPassword);
    if (!pwdCheck.isValid) {
      setResetError(pwdCheck.errors.join(' '));
      return;
    }

    if (resetPassword !== resetConfirmPassword) {
      setResetError('Yangi parol va tasdiqlash paroli bir-biriga mos kelmadi.');
      return;
    }

    setIsResetLoading(true);
    try {
      const resp = await fetch('/api/telegram/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'confirm_reset',
          phone: normalizePhone(resetPhone),
          code: cleanCode,
          newPassword: resetPassword,
          challengeToken: resetChallengeToken,
        }),
      });
      const data = await resp.json();

      if (!resp.ok || !data?.ok) {
        setResetError(data?.error || 'Parolni tiklashda xatolik yuz berdi.');
        return;
      }

      if (data.updatedCredentials?.id) {
        const existingUser = offlineStore.getById('users', data.updatedCredentials.id) || {};
        offlineStore.saveItem('users', {
          ...existingUser,
          ...data.updatedCredentials,
        });
      }

      onNotify('success', data.message || 'Parolingiz muvaffaqiyatli yangilandi!');
      setLoginPhone(resetPhone);
      setLoginPassword('');
      setLoginError('');
      setResetChallengeToken('');
      setShowForgotPassword(false);
      setActiveTab('login');
    } catch {
      setResetError('Server bilan bog‘lanishda xatolik yuz berdi.');
    } finally {
      setIsResetLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    if (loginPhone.trim().length < 9) {
      onNotify('error', 'Iltimos, to‘g‘ri telefon raqamingizni kiriting.');
      return;
    }
    setIsLoginLoading(true);
    try {
      const user = await loginWithPhone(loginPhone, loginPassword, rememberMe);
      onNotify('success', `Xush kelibsiz, ${user.fullName}!`);
      onAuthSuccess(user);
    } catch (err: any) {
      const msg = err.message || "Kirishda xatolik yuz berdi.";
      setLoginError(msg);
      onNotify('error', msg);
    } finally {
      setIsLoginLoading(false);
    }
  };

  const validateCurrentStep = (step: number): boolean => {
    setStepError('');
    if (step === 1) {
      if (!regFullName.trim() || regFullName.trim().length < 3) {
        setStepError('F.I.Sh. kamida 3 ta harfdan iborat bo‘lishi shart.');
        return false;
      }
      if (regPhone.replace(/[^0-9]/g, '').length < 9) {
        setStepError('To‘g‘ri O‘zbekiston telefon raqamini kiriting (+998 ...).');
        return false;
      }
      return true;
    }
    if (step === 2) {
      if (!regField.trim()) {
        setStepError("Ta'lim yo'nalishini tanlang.");
        return false;
      }
      if (!isValidDirection(regField)) {
        setStepError("Iltimos, 18 ta rasmiy ta'lim yo'nalishidan birini tanlang.");
        return false;
      }
      if (!regGroup.trim()) {
        setStepError('Guruh raqamini kiriting (masalan: 314-22).');
        return false;
      }
      return true;
    }
    if (step === 3) {
      if (!regSupervisorId) {
        setStepError('Iltimos, ilmiy rahbaringizni tanlang yoki «Boshqa» bandini belgilang.');
        return false;
      }
      if (regSupervisorId === 'other' && !regCustomSupervisor.trim()) {
        setStepError('Iltimos, ilmiy rahbaringiz F.I.Sh. ni yozing.');
        return false;
      }
      return true;
    }
    if (step === 4) {
      const pwdCheck = validatePasswordStrength(regPassword);
      if (!pwdCheck.isValid) {
        setStepError(pwdCheck.errors.join(' '));
        return false;
      }
      if (regPassword !== regConfirmPassword) {
        setStepError('Parollar bir-biriga mos kelmadi.');
        return false;
      }
      return true;
    }
    return true;
  };

  const nextStep = () => {
    if (validateCurrentStep(regStep)) {
      setStepError('');
      setRegStep(prev => (prev < 4 ? ((prev + 1) as 1 | 2 | 3 | 4) : prev));
    }
  };

  const prevStep = () => {
    setStepError('');
    setRegStep(prev => (prev > 1 ? ((prev - 1) as 1 | 2 | 3 | 4) : prev));
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateCurrentStep(4)) return;

    const canonicalField = canonicalizeDirection(regField);
    if (!isValidDirection(canonicalField)) {
      setStepError("Iltimos, 18 ta rasmiy ta'lim yo'nalishidan birini tanlang.");
      setRegStep(2);
      return;
    }

    setIsRegLoading(true);
    try {
      const { user } = await registerStudent({
        fullName: regFullName.trim(),
        phone: regPhone.trim(),
        course: Number(regCourse),
        group: regGroup.trim(),
        facultyOrField: canonicalField,
        supervisorId: regSupervisorId === 'other' ? '' : regSupervisorId,
        customSupervisorName: regSupervisorId === 'other' ? regCustomSupervisor.trim() : '',
        password: regPassword,
      });

      onNotify('success', "Ro'yxatdan muvaffaqiyatli o'tdingiz! Profilingiz faollashdi.");
      onAuthSuccess(user);
    } catch (err: any) {
      onNotify('error', err.message || "Ro'yxatdan o'tishda xatolik yuz berdi.");
    } finally {
      setIsRegLoading(false);
    }
  };

  return (
    <div className="w-full max-w-lg mx-auto bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden transition-all relative">
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 right-3 z-10 w-8 h-8 rounded-full bg-slate-200/80 hover:bg-slate-300 text-slate-600 flex items-center justify-center transition-colors"
          title="Yopish"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      {/* Header Tabs */}
      <div className="grid grid-cols-2 p-1.5 bg-slate-100/80 border-b border-slate-200">
        <button
          type="button"
          onClick={() => {
            setActiveTab('login');
            setShowForgotPassword(false);
            setStepError('');
          }}
          className={`min-h-[44px] py-2.5 px-3 text-xs sm:text-sm font-semibold rounded-2xl flex items-center justify-center gap-2 transition-all ${
            activeTab === 'login' && !showForgotPassword
              ? 'bg-white text-blue-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <LogIn className="w-4 h-4" />
          <span>Tizimga kirish</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab('register');
            setShowForgotPassword(false);
            setStepError('');
          }}
          className={`min-h-[44px] py-2.5 px-3 text-xs sm:text-sm font-semibold rounded-2xl flex items-center justify-center gap-2 transition-all ${
            activeTab === 'register' && !showForgotPassword
              ? 'bg-white text-blue-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <UserPlus className="w-4 h-4" />
          <span>Ro‘yxatdan o‘tish</span>
        </button>
      </div>

      <div className="p-4 sm:p-7">
        {showForgotPassword ? (
          /* TELEGRAM BOT PASSWORD RECOVERY (STRICTLY STUDENT & SUPERVISOR) */
          <div className="space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setShowForgotPassword(false);
                  setResetError('');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-blue-900 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kirishga qaytish</span>
              </button>
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-1 rounded-full">
                <Send className="w-3 h-3" />
                Telegram orqali tiklash
              </span>
            </div>

            <div className="text-center">
              <h2 className="text-lg font-bold text-slate-900">Parolni tiklash</h2>
              <p className="text-xs text-slate-500 mt-1">
                Faqat <span className="font-semibold text-slate-700">Talaba</span> va{' '}
                <span className="font-semibold text-slate-700">Ilmiy rahbar</span> hisoblari uchun ishlaydi
              </p>
            </div>

            {botStatus.checked && !botStatus.configured && !botStatus.statusError && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">Telegram bot hali ulanmagan</p>
                  <button
                    type="button"
                    onClick={checkTelegramBotStatus}
                    disabled={botStatus.checking}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold transition-colors shrink-0 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 ${botStatus.checking ? 'animate-spin' : ''}`} />
                    <span>Qayta tekshirish</span>
                  </button>
                </div>
                <p>
                  Ushbu domen serverida Telegram bot tokeni (<span className="font-mono font-semibold">TELEGRAM_BOT_TOKEN</span>) kiritilmagan. Agar saytni Vercel yoki boshqa hostingga joylagan bo‘lsangiz, hostingning Environment Variables bo‘limiga bot tokenini qo‘shib qayta ishga tushiring.
                </p>
              </div>
            )}

            {resetError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-800">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="flex-1">{resetError}</div>
              </div>
            )}

            {resetInfo && (
              <div className="p-3 bg-sky-50 border border-sky-200 rounded-xl flex items-start gap-2.5 text-xs text-sky-900">
                <CheckCircle2 className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                <div className="flex-1">{resetInfo}</div>
              </div>
            )}

            {resetStep === 'phone' && (
              <form onSubmit={handleRequestResetCode} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Ro‘yxatdan o‘tgan telefon raqamingiz *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type="tel"
                      inputMode="tel"
                      required
                      placeholder="+998 (90) 123-45-67"
                      value={resetPhone}
                      onChange={e => setResetPhone(formatUzbekPhone(e.target.value))}
                      className="w-full pl-10 pr-4 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 font-mono transition-all"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    Xavfsizlik maqsadida tasdiqlash kodi faqat Telegram botga o‘zingizning tasdiqlangan telefon raqamingiz orqali yuboriladi. Administrator hisoblari uchun tiklash yopiq.
                  </span>
                </div>

                <button
                  type="submit"
                  disabled={isResetLoading || (botStatus.checked && !botStatus.configured && !botStatus.statusError)}
                  className="w-full min-h-[44px] py-2.5 px-4 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-semibold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2"
                >
                  <Send className="w-4 h-4" />
                  <span>{isResetLoading ? 'Tekshirilmoqda...' : 'Telegram orqali kod olish'}</span>
                </button>
              </form>
            )}

            {resetStep === 'bot_wait' && (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs text-slate-700">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900">1-qadam: Telegram botga o‘ting</span>
                    {resetRoleLabel && (
                      <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 font-semibold text-[11px]">
                        {resetRoleLabel}
                      </span>
                    )}
                  </div>
                  <ol className="list-decimal pl-4 space-y-1.5 text-slate-600">
                    <li>Pastdagi tugma orqali rasmiy botni oching va <b>Start</b> bosing.</li>
                    <li>
                      Bot chiqargan <b>«📱 Telefon raqamimni yuborish»</b> tugmasini bosing (raqamingiz {resetPhone} bo‘lishi kerak).
                    </li>
                    <li>Bot sizga yuborgan <b>6 xonali kodni</b> nusxalab, keyingi bosqichga o‘ting.</li>
                  </ol>
                </div>

                {botStatus.botUrl && (
                  <a
                    href={botStatus.botUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[44px] py-2.5 px-4 bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2"
                  >
                    <Send className="w-4 h-4" />
                    <span>
                      Telegram botni ochish {botStatus.botUsername ? `(@${botStatus.botUsername})` : ''}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setResetError('');
                      setResetStep('confirm');
                    }}
                    className="flex-1 min-h-[44px] py-2.5 px-4 bg-blue-900 hover:bg-blue-800 text-white text-xs sm:text-sm font-semibold rounded-xl transition-all flex items-center justify-center gap-1.5"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Botda kod oldim, kiritish</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetStep('phone')}
                    className="min-h-[44px] py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition-all"
                  >
                    Raqamni o‘zgartirish
                  </button>
                </div>
              </div>
            )}

            {resetStep === 'confirm' && (
              <form onSubmit={handleConfirmPasswordReset} className="space-y-3.5">
                <div className="flex items-center justify-between text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
                  <span>
                    Hisob: <strong className="font-mono text-slate-900">{resetPhone}</strong>
                    {resetRoleLabel ? ` (${resetRoleLabel})` : ''}
                  </span>
                  <button
                    type="button"
                    disabled={cooldownSec > 0 || isResetLoading}
                    onClick={() => handleRequestResetCode()}
                    className="inline-flex items-center gap-1 text-sky-700 hover:underline font-semibold disabled:opacity-50"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{cooldownSec > 0 ? `${cooldownSec}s` : 'Qayta yuborish'}</span>
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Telegram bot yuborgan 6 xonali kod *
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      placeholder="123456"
                      value={resetCode}
                      onChange={e => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full pl-10 pr-4 min-h-[44px] py-2.5 text-base sm:text-sm tracking-[0.25em] font-mono font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Yangi parol (kamida 8 belgi, harf + raqam) *
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type={showResetPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      placeholder="Yangi parol kiriting"
                      value={resetPassword}
                      onChange={e => setResetPassword(e.target.value)}
                      className="w-full pl-10 pr-11 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                    <button
                      type="button"
                      onClick={() => setShowResetPassword(!showResetPassword)}
                      className="w-10 h-10 flex items-center justify-center absolute right-1 top-1 text-slate-400 hover:text-slate-600 rounded-lg"
                    >
                      {showResetPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {resetPassword.length > 0 && (() => {
                    const check = validatePasswordStrength(resetPassword);
                    const colors = ['bg-rose-500', 'bg-amber-500', 'bg-yellow-500', 'bg-emerald-500'];
                    const labels = ['Juda kuchsiz', 'Kuchsiz', 'O‘rtacha', 'Kuchli'];
                    const idx = Math.max(0, Math.min(3, check.score - 1));
                    return (
                      <div className="mt-1.5 space-y-1">
                        <div className="flex gap-1">
                          {[0, 1, 2, 3].map(i => (
                            <div
                              key={i}
                              className={`h-1 flex-1 rounded-full ${i < check.score ? colors[idx] : 'bg-slate-200'}`}
                            />
                          ))}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Daraja: <span className="font-semibold text-slate-700">{labels[idx]}</span>
                        </p>
                      </div>
                    );
                  })()}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1">
                    Yangi parolni tasdiqlang *
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type={showResetPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      placeholder="Parolni qayta kiriting"
                      value={resetConfirmPassword}
                      onChange={e => setResetConfirmPassword(e.target.value)}
                      className="w-full pl-10 pr-4 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                  </div>
                </div>

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setResetStep('bot_wait')}
                    className="min-h-[44px] py-2.5 px-3 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition-all"
                  >
                    Botga o‘tish
                  </button>
                  <button
                    type="submit"
                    disabled={isResetLoading}
                    className="flex-1 min-h-[44px] py-2.5 px-4 bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-semibold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isResetLoading ? 'Saqlanmoqda...' : 'Parolni yangilash'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : activeTab === 'login' ? (
          /* LOGIN FORM */
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div className="text-center mb-5">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900">Platformaga kirish</h2>
              <p className="text-xs text-slate-500 mt-1">
                Ro‘yxatdan o‘tgan telefon raqamingiz va parolingizni kiriting
              </p>
            </div>

            {loginError && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-start gap-2.5 text-xs text-rose-800 animate-in fade-in">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <span className="font-semibold block mb-0.5">Kirishda xatolik yuz berdi:</span>
                  <span>{loginError}</span>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Telefon raqamingiz *
              </label>
              <div className="relative">
                <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  required
                  placeholder="+998 (90) 123-45-67"
                  value={loginPhone}
                  onChange={e => setLoginPhone(formatUzbekPhone(e.target.value))}
                  className="w-full pl-10 pr-4 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 font-mono transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Parol *
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  value={loginPassword}
                  onChange={e => setLoginPassword(e.target.value)}
                  className="w-full pl-10 pr-11 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword(!showLoginPassword)}
                  className="w-10 h-10 flex items-center justify-center absolute right-1 top-1 text-slate-400 hover:text-slate-600 rounded-lg"
                  aria-label={showLoginPassword ? "Parolni yashirish" : "Parolni ko'rsatish"}
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Remember Me & Forgot Password */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-slate-600 hover:text-slate-800">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={e => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded text-blue-900 border-slate-300 focus:ring-blue-900 cursor-pointer"
                />
                <span>Meni eslab qolish (shaxsiy qurilmada)</span>
              </label>

              <button
                type="button"
                onClick={openForgotPassword}
                className="text-xs font-semibold text-blue-900 hover:text-blue-700 hover:underline whitespace-nowrap"
              >
                Parolni unutdim?
              </button>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isLoginLoading}
                className="w-full min-h-[44px] py-3 px-4 bg-blue-900 hover:bg-blue-800 active:scale-[0.99] disabled:opacity-50 text-white text-sm font-semibold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2"
              >
                {isLoginLoading ? (
                  <span>Tekshirilmoqda...</span>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>Kirish</span>
                  </>
                )}
              </button>
            </div>

            <div className="text-center pt-3 border-t border-slate-100">
              <p className="text-xs text-slate-500">
                Hisobingiz yo‘qmi?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('register');
                    setStepError('');
                  }}
                  className="text-blue-900 font-semibold hover:underline"
                >
                  Talaba sifatida ro‘yxatdan o‘ting
                </button>
              </p>
            </div>
          </form>
        ) : (
          /* MOBILE-FIRST REGISTRATION WIZARD */
          <form onSubmit={handleRegisterSubmit} className="space-y-4">
            {/* Step Progress Indicators */}
            <div className="mb-4">
              <div className="flex items-center justify-between gap-1 mb-2">
                {[
                  { step: 1, label: 'Shaxsiy' },
                  { step: 2, label: 'Ta’lim' },
                  { step: 3, label: 'Rahbar' },
                  { step: 4, label: 'Parol' },
                ].map(s => (
                  <div
                    key={s.step}
                    onClick={() => {
                      if (s.step < regStep) setRegStep(s.step as 1 | 2 | 3 | 4);
                    }}
                    className={`flex-1 flex flex-col items-center cursor-pointer transition-all ${
                      regStep === s.step
                        ? 'text-blue-900 font-bold'
                        : regStep > s.step
                        ? 'text-emerald-700 font-semibold'
                        : 'text-slate-400 font-normal'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold mb-1 transition-all ${
                        regStep === s.step
                          ? 'bg-blue-900 text-white shadow-xs'
                          : regStep > s.step
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-400'
                      }`}
                    >
                      {regStep > s.step ? <Check className="w-3.5 h-3.5" /> : s.step}
                    </div>
                    <span className="text-[10px] sm:text-xs truncate">{s.label}</span>
                  </div>
                ))}
              </div>

              {/* Progress Bar */}
              <div className="w-full bg-slate-100 h-1.5 rounded-full overflow-hidden">
                <div
                  className="bg-blue-900 h-full transition-all duration-300 rounded-full"
                  style={{ width: `${(regStep / 4) * 100}%` }}
                />
              </div>
            </div>

            {/* Step error banner */}
            {stepError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl flex items-center gap-2 animate-in fade-in">
                <span>⚠️ {stepError}</span>
              </div>
            )}

            {/* STEP 1: PERSONAL INFO */}
            {regStep === 1 && (
              <div className="space-y-3.5 animate-in fade-in">
                <div className="border-b border-slate-100 pb-2">
                  <h3 className="text-sm font-bold text-slate-900">1-qadam: Shaxsiy ma’lumotlar</h3>
                  <p className="text-xs text-slate-500">Ism-familiyangiz va telefoningizni kiriting</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    F.I.Sh. (Familiya, Ism, Sharif) *
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type="text"
                      required
                      autoComplete="name"
                      placeholder="Masalan: Sobirov Jasur Omonovich"
                      value={regFullName}
                      onChange={e => setRegFullName(e.target.value)}
                      className="w-full pl-10 pr-4 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 transition-all"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Telefon raqami (Login sifatida ishlatiladi) *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type="tel"
                      autoComplete="tel"
                      inputMode="tel"
                      required
                      placeholder="+998 (90) 123-45-67"
                      value={regPhone}
                      onChange={e => setRegPhone(formatUzbekPhone(e.target.value))}
                      className="w-full pl-10 pr-4 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 font-mono transition-all"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2: EDUCATION */}
            {regStep === 2 && (
              <div className="space-y-3.5 animate-in fade-in">
                <div className="border-b border-slate-100 pb-2">
                  <h3 className="text-sm font-bold text-slate-900">2-qadam: Ta’lim ma’lumotlari</h3>
                  <p className="text-xs text-slate-500">Kurs, yo‘nalish va guruhingizni belgilang</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                      Kurs *
                    </label>
                    <div className="relative">
                      <BookOpen className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 pointer-events-none" />
                      <select
                        value={regCourse}
                        onChange={e => setRegCourse(Number(e.target.value))}
                        className="w-full pl-10 pr-8 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 transition-all"
                      >
                        <option value={1}>1-kurs (Bakalavr)</option>
                        <option value={2}>2-kurs (Bakalavr)</option>
                        <option value={3}>3-kurs (Bakalavr)</option>
                        <option value={4}>4-kurs (Bakalavr)</option>
                        <option value={5}>Magistratura</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                      Guruh *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="Masalan: 314-22 DI"
                      value={regGroup}
                      onChange={e => setRegGroup(e.target.value)}
                      className="w-full px-3.5 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 uppercase transition-all"
                    />
                  </div>
                </div>

                <div>
                  <DirectionSelect
                    id="register-direction-select"
                    label="Ta'lim yo'nalishi"
                    required
                    value={regField}
                    onChange={val => {
                      setRegField(val);
                      if (stepError) setStepError('');
                    }}
                    placeholder="18 ta rasmiy yo‘nalishdan birini tanlang..."
                    error={stepError && !isValidDirection(regField) ? stepError : undefined}
                  />
                </div>
              </div>
            )}

            {/* STEP 3: SUPERVISOR */}
            {regStep === 3 && (
              <div className="space-y-3.5 animate-in fade-in">
                <div className="border-b border-slate-100 pb-2">
                  <h3 className="text-sm font-bold text-slate-900">3-qadam: Ilmiy rahbar</h3>
                  <p className="text-xs text-slate-500">Sizga biriktirilgan ilmiy rahbarni tanlang</p>
                </div>

                <div>
                  <SupervisorSelect
                    id="register-supervisor-select"
                    label="Ilmiy rahbar"
                    required
                    supervisors={supervisors}
                    value={regSupervisorId}
                    onChange={val => {
                      setRegSupervisorId(val);
                      if (stepError) setStepError('');
                    }}
                    customSupervisorName={regCustomSupervisor}
                    placeholder="-- Ilmiy rahbarni tanlang --"
                    error={stepError && !regSupervisorId ? stepError : undefined}
                  />

                  {regSupervisorId === 'other' && (
                    <div className="mt-3 p-3.5 bg-amber-50/70 border border-amber-200 rounded-2xl animate-in fade-in space-y-1.5">
                      <label className="block text-xs font-semibold text-amber-900">
                        Ilmiy rahbar F.I.Sh. (Admin keyin tasdiqlaydi) *
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="Ilmiy rahbar to‘liq ismini yozing"
                        value={regCustomSupervisor}
                        onChange={e => setRegCustomSupervisor(e.target.value)}
                        className="w-full px-3.5 min-h-[44px] py-2.5 text-base sm:text-sm bg-white border border-amber-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 transition-all font-medium text-slate-900"
                      />
                      <p className="text-[11px] text-amber-700">
                        Agar ilmiy rahbaringiz ro‘yxatda bo‘lmasa, uning ism-sharifini aniq kiriting.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* STEP 4: PASSWORD */}
            {regStep === 4 && (
              <div className="space-y-3.5 animate-in fade-in">
                <div className="border-b border-slate-100 pb-2">
                  <h3 className="text-sm font-bold text-slate-900">4-qadam: Xavfsizlik & Parol</h3>
                  <p className="text-xs text-slate-500">Hisobingiz uchun xavfsiz va kuchli parol belgilang</p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                      Parol *
                    </label>
                    {regPassword && (
                      <span className={`text-[11px] font-semibold ${
                        validatePasswordStrength(regPassword).isValid ? 'text-emerald-700' : 'text-amber-700'
                      }`}>
                        {validatePasswordStrength(regPassword).score <= 1
                          ? 'Juda oddiy'
                          : validatePasswordStrength(regPassword).score === 2
                          ? 'O‘rtacha'
                          : validatePasswordStrength(regPassword).score === 3
                          ? 'Yaxshi'
                          : 'Kuchli'}
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      placeholder="Kamida 8 ta belgi (harf va raqam)"
                      value={regPassword}
                      onChange={e => setRegPassword(e.target.value)}
                      className="w-full pl-10 pr-11 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPassword(!showRegPassword)}
                      className="w-10 h-10 flex items-center justify-center absolute right-1 top-1 text-slate-400 hover:text-slate-600 rounded-lg"
                    >
                      {showRegPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>

                  {/* Password Strength Visual Bar */}
                  {regPassword && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex gap-1 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full flex-1 transition-all ${
                            validatePasswordStrength(regPassword).score >= 1
                              ? validatePasswordStrength(regPassword).score >= 3
                                ? 'bg-emerald-500'
                                : 'bg-amber-500'
                              : 'bg-rose-500'
                          }`}
                        />
                        <div
                          className={`h-full flex-1 transition-all ${
                            validatePasswordStrength(regPassword).score >= 2
                              ? validatePasswordStrength(regPassword).score >= 3
                                ? 'bg-emerald-500'
                                : 'bg-amber-500'
                              : 'bg-slate-200'
                          }`}
                        />
                        <div
                          className={`h-full flex-1 transition-all ${
                            validatePasswordStrength(regPassword).score >= 3 ? 'bg-emerald-500' : 'bg-slate-200'
                          }`}
                        />
                        <div
                          className={`h-full flex-1 transition-all ${
                            validatePasswordStrength(regPassword).score >= 4 ? 'bg-emerald-500' : 'bg-slate-200'
                          }`}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 pt-0.5">
                        <div className="flex items-center gap-1.5">
                          {regPassword.length >= 8 ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <span className="w-3.5 h-3.5 rounded-full border border-slate-300 inline-block shrink-0" />
                          )}
                          <span className={regPassword.length >= 8 ? 'text-emerald-800 font-medium' : ''}>
                            Kamida 8 belgi
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {/[A-Za-z]/.test(regPassword) ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <span className="w-3.5 h-3.5 rounded-full border border-slate-300 inline-block shrink-0" />
                          )}
                          <span className={/[A-Za-z]/.test(regPassword) ? 'text-emerald-800 font-medium' : ''}>
                            Harf (A-z)
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {/[0-9]/.test(regPassword) ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <span className="w-3.5 h-3.5 rounded-full border border-slate-300 inline-block shrink-0" />
                          )}
                          <span className={/[0-9]/.test(regPassword) ? 'text-emerald-800 font-medium' : ''}>
                            Raqam (0-9)
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(regPassword) ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <span className="w-3.5 h-3.5 rounded-full border border-slate-300 inline-block shrink-0" />
                          )}
                          <span className={/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(regPassword) ? 'text-emerald-800 font-medium' : ''}>
                            Maxsus belgi (ixtiyoriy)
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                    Parolni tasdiqlash *
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      minLength={8}
                      placeholder="Parolni qayta kiriting"
                      value={regConfirmPassword}
                      onChange={e => setRegConfirmPassword(e.target.value)}
                      className="w-full pl-10 pr-4 min-h-[44px] py-2.5 text-base sm:text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 transition-all"
                    />
                  </div>
                  {regConfirmPassword && regPassword !== regConfirmPassword && (
                    <p className="text-[11px] text-rose-600 mt-1">Parollar bir-biriga mos kelmadi</p>
                  )}
                </div>
              </div>
            )}

            {/* Wizard Navigation Buttons */}
            <div className="pt-3 flex items-center gap-3 border-t border-slate-100">
              {regStep > 1 && (
                <button
                  type="button"
                  onClick={prevStep}
                  className="min-h-[44px] px-4 py-2.5 border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold rounded-xl flex items-center gap-1.5 transition-all"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Orqaga</span>
                </button>
              )}

              {regStep < 4 ? (
                <button
                  type="button"
                  onClick={nextStep}
                  className="flex-1 min-h-[44px] py-2.5 px-4 bg-blue-900 hover:bg-blue-800 active:scale-[0.99] text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 ml-auto"
                >
                  <span>Keyingisi</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={isRegLoading}
                  className="flex-1 min-h-[44px] py-2.5 px-4 bg-blue-900 hover:bg-blue-800 active:scale-[0.99] disabled:opacity-50 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition-all flex items-center justify-center gap-2 ml-auto"
                >
                  {isRegLoading ? (
                    <span>Ro‘yxatdan o‘tkazilmoqda...</span>
                  ) : (
                    <>
                      <UserPlus className="w-4 h-4" />
                      <span>Ro‘yxatdan o‘tish</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="text-center pt-2">
              <p className="text-xs text-slate-500">
                Akkauntingiz bormi?{' '}
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('login');
                    setStepError('');
                  }}
                  className="text-blue-900 font-semibold hover:underline"
                >
                  Tizimga kiring
                </button>
              </p>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
