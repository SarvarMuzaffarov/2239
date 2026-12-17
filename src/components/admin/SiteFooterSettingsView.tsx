import React, { useState, useEffect, useRef } from 'react';
import {
  Save,
  Upload,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  User,
  Phone,
  Send,
  Mail,
  MapPin,
  Clock,
  Globe,
  Building2,
  Eye,
  RotateCcw,
  RefreshCw,
} from 'lucide-react';
import type { SiteFooterSettings, UserAccount } from '../../types';
import {
  DEFAULT_SITE_FOOTER_SETTINGS,
  normalizeSiteFooterSettings,
  saveSiteFooterSettingsDetailed,
  fetchSiteFooterFromCloud,
} from '../../services/firestoreService';
import {
  uploadProfilePhotoToFirebaseStorage,
  validateProfilePhotoFile,
  type UploadProgressInfo,
} from '../../lib/storage';
import { SiteFooter } from '../SiteFooter';

interface Props {
  currentUser: UserAccount;
  settings: SiteFooterSettings;
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  onSaved?: (updated: SiteFooterSettings) => void;
}

export const SiteFooterSettingsView: React.FC<Props> = ({
  currentUser,
  settings,
  onNotify,
  onSaved,
}) => {
  const [form, setForm] = useState<SiteFooterSettings>(() =>
    normalizeSiteFooterSettings(settings)
  );
  const [isSaving, setIsSaving] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [hasPendingSave, setHasPendingSave] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setForm(normalizeSiteFooterSettings(settings));
  }, [settings]);

  const handleSyncFromCloud = async (silent = false, forceRefresh = !silent) => {
    setIsSyncingCloud(true);
    try {
      const res = await fetchSiteFooterFromCloud(forceRefresh);
      if (res.synced && res.settings) {
        if (!res.isEmpty) {
          setForm(res.settings);
          onSaved?.(res.settings);
          setHasPendingSave(false);
          if (!silent) {
            setStatusMsg({
              type: 'success',
              text: 'Bulutdagi (Firestore) saqlangan muallif va sayt ma’lumotlari yuklandi.',
            });
          }
        } else if (!silent) {
          setStatusMsg({
            type: 'info',
            text: 'Bulutda hali saqlangan ma’lumot topilmadi. Quyidagi maydonlarni to‘ldirib saqlang.',
          });
        }
      } else if (res.quotaLimited) {
        setStatusMsg({
          type: 'info',
          text: 'Firestore kunlik bepul o‘qish limiti vaqtincha tugagan (429). Limit yangilangach boshqa brauzerlarda ham bulutdan avtomatik yuklanadi.',
        });
      } else if (!silent) {
        setStatusMsg({
          type: 'error',
          text: 'Bulutdan ma’lumotlarni yuklab bo‘lmadi. Internet ulanishini tekshiring.',
        });
      }
    } finally {
      setIsSyncingCloud(false);
    }
  };

  useEffect(() => {
    if (!settings?.updatedAt) {
      handleSyncFromCloud(true, false).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateField = <K extends keyof SiteFooterSettings>(
    key: K,
    value: SiteFooterSettings[K]
  ) => {
    setForm(prev => ({ ...prev, [key]: value }));
    setHasPendingSave(true);
    setStatusMsg(null);
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (!file) return;

    const validation = validateProfilePhotoFile(file);
    if (!validation.valid) {
      const msg = validation.error || 'Faqat JPG, JPEG yoki PNG (2 MB gacha) rasm tanlang.';
      setStatusMsg({ type: 'error', text: msg });
      onNotify('error', msg);
      return;
    }

    setIsUploadingPhoto(true);
    setStatusMsg(null);
    try {
      const photoUrl = await uploadProfilePhotoToFirebaseStorage(
        'site_author',
        file,
        info => setUploadProgress(info),
        640
      );
      setForm(prev => ({ ...prev, authorPhotoUrl: photoUrl }));
      setHasPendingSave(true);
      setStatusMsg({
        type: 'info',
        text: 'Rasm yuklandi! Barcha foydalanuvchilarga ko‘rinishi uchun «O‘zgarishlarni saqlash» tugmasini bosing.',
      });
      onNotify('success', 'Muallif rasmi yuklandi! Tasdiqlash uchun «O‘zgarishlarni saqlash» tugmasini bosing.');
    } catch (err: any) {
      const msg = err?.message || 'Rasmni yuklashda xatolik yuz berdi.';
      setStatusMsg({ type: 'error', text: msg });
      onNotify('error', msg);
    } finally {
      setIsUploadingPhoto(false);
      setTimeout(() => setUploadProgress(null), 1500);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentUser.role !== 'superAdmin') {
      onNotify('error', 'Faqat Super Admin sayt sozlamalarini o‘zgartira oladi.');
      return;
    }

    setIsSaving(true);
    setStatusMsg(null);
    try {
      const result = await saveSiteFooterSettingsDetailed(form, {
        id: currentUser.id,
        fullName: currentUser.fullName,
        role: currentUser.role,
      });
      setForm(result.settings);
      onSaved?.(result.settings);
      setHasPendingSave(false);

      if (result.syncedToCloud) {
        setStatusMsg({
          type: 'success',
          text: 'Sayt pastki qismi va muallif ma’lumotlari bulutga saqlandi! Endi barcha brauzerlarda ko‘rinadi.',
        });
        onNotify('success', 'Sayt va muallif ma’lumotlari bulutga saqlandi!');
      } else {
        setStatusMsg({
          type: 'info',
          text: 'Ma’lumotlar joriy brauzerga saqlandi va Firestore kvotasi/ulanishi tiklanishi bilan avtomatik bulutga yuboriladi.',
        });
        onNotify('info', 'Ma’lumotlar lokal saqlandi va bulutga yuborish navbatiga qo‘yildi.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Sozlamalarni saqlashda xatolik yuz berdi.';
      setStatusMsg({ type: 'error', text: msg });
      onNotify('error', msg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetDefaults = () => {
    setForm(prev => ({
      ...DEFAULT_SITE_FOOTER_SETTINGS,
      authorPhotoUrl: prev.authorPhotoUrl,
    }));
    setHasPendingSave(true);
    setStatusMsg(null);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Sayt pastki qismi (Footer) va Muallif sozlamalari
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Bosh sahifaning eng tagida ko‘rinadigan muallif rasmi, yaratuvchi haqida ma’lumot va aloqa kanallarini boshqaring.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => handleSyncFromCloud(false)}
            disabled={isSyncingCloud}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-blue-50 text-blue-900 border border-blue-200 disabled:opacity-60 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCloud ? 'animate-spin' : ''}`} />
            <span>{isSyncingCloud ? 'Yuklanmoqda...' : 'Bulutdan yuklash'}</span>
          </button>

          <button
            type="button"
            onClick={handleResetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Standart matnlar</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2.5 ${
            statusMsg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : statusMsg.type === 'info'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {statusMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* LEFT: AUTHOR PHOTO & CREATOR INFO */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-900 flex items-center justify-center">
                  <User className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Muallif va Rasm</h3>
                  <p className="text-[11px] text-slate-500">Sayt kim tomonidan yaratilgani haqida</p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.showAuthorCard !== false}
                  onChange={e => updateField('showAuthorCard', e.target.checked)}
                  className="w-4 h-4 accent-blue-900 rounded cursor-pointer"
                />
                <span>Saytda ko‘rsatish</span>
              </label>
            </div>

            {/* Photo Upload Box */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
              {form.authorPhotoUrl ? (
                <img
                  src={form.authorPhotoUrl}
                  alt={form.authorName || 'Muallif rasmi'}
                  className="w-32 h-32 rounded-2xl object-cover border-2 border-white shadow-sm shrink-0 bg-white"
                />
              ) : (
                <div className="w-32 h-32 rounded-2xl bg-blue-900 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <User className="w-12 h-12" />
                </div>
              )}

              <div className="flex-1 space-y-2 min-w-0">
                <div className="text-xs font-bold text-slate-800">
                  Muallif yoki jamoa rasmi
                </div>
                <p className="text-[11px] text-slate-500">
                  JPG yoki PNG format, 2 MB gacha. Avtomatik kvadrat shaklga optimallashtiriladi.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/jpg"
                    onChange={handlePhotoSelect}
                    className="hidden"
                    id="site-author-photo-input"
                  />
                  <label
                    htmlFor="site-author-photo-input"
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer ${
                      isUploadingPhoto ? 'opacity-60 pointer-events-none' : ''
                    }`}
                  >
                    {isUploadingPhoto ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{form.authorPhotoUrl ? 'Rasmni almashtirish' : 'Rasm yuklash'}</span>
                  </label>

                  {form.authorPhotoUrl && (
                    <button
                      type="button"
                      onClick={() => updateField('authorPhotoUrl', '')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl border border-rose-200 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Olib tashlash</span>
                    </button>
                  )}
                </div>

                {uploadProgress && (
                  <div className="text-[11px] font-medium text-blue-900">
                    {uploadProgress.message} ({uploadProgress.percent}%)
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Ism-familiya (yoki jamoa nomi)
              </label>
              <input
                type="text"
                value={form.authorName}
                onChange={e => updateField('authorName', e.target.value)}
                placeholder="Masalan: Sarvar Muzaffarov"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Lavozimi / Rol
              </label>
              <input
                type="text"
                value={form.authorTitle}
                onChange={e => updateField('authorTitle', e.target.value)}
                placeholder="Masalan: Platforma muallifi va ishlab chiquvchisi"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Qisqacha izoh / Ma’lumot
              </label>
              <textarea
                rows={3}
                value={form.authorBio || ''}
                onChange={e => updateField('authorBio', e.target.value)}
                placeholder="Masalan: TKTI Yangiyer filiali iqtidorli talabalari uchun raqamli ekotizim loyihasi muallifi."
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white resize-none"
              />
            </div>
          </div>

          {/* RIGHT: ORGANIZATION & CONTACT INFO */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-800 flex items-center justify-center">
                <Building2 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Tashkilot va Aloqa ma’lumotlari</h3>
                <p className="text-[11px] text-slate-500">Foydalanuvchilar siz bilan bog‘lanishi uchun</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-400" />
                  <span>Telefon raqami</span>
                </label>
                <input
                  type="text"
                  value={form.phone || ''}
                  onChange={e => updateField('phone', e.target.value)}
                  placeholder="+998 90 123 45 67"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Send className="w-3.5 h-3.5 text-sky-600" />
                  <span>Telegram (@username yoki havola)</span>
                </label>
                <input
                  type="text"
                  value={form.telegramUrl || ''}
                  onChange={e => updateField('telegramUrl', e.target.value)}
                  placeholder="@username yoki https://t.me/..."
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Mail className="w-3.5 h-3.5 text-slate-400" />
                  <span>Elektron pochta (Email)</span>
                </label>
                <input
                  type="email"
                  value={form.email || ''}
                  onChange={e => updateField('email', e.target.value)}
                  placeholder="info@tktiyf.uz"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Globe className="w-3.5 h-3.5 text-slate-400" />
                  <span>Rasmiy veb-sayt</span>
                </label>
                <input
                  type="text"
                  value={form.websiteUrl || ''}
                  onChange={e => updateField('websiteUrl', e.target.value)}
                  placeholder="https://tktiyf.uz"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  <span>Manzil</span>
                </label>
                <input
                  type="text"
                  value={form.address || ''}
                  onChange={e => updateField('address', e.target.value)}
                  placeholder="Sirdaryo viloyati, Yangiyer shahri"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Ish vaqti</span>
                </label>
                <input
                  type="text"
                  value={form.workHours || ''}
                  onChange={e => updateField('workHours', e.target.value)}
                  placeholder="Dushanba – Shanba, 09:00 – 18:00"
                  className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Tashkilot / OTM nomi *
              </label>
              <input
                type="text"
                required
                value={form.organizationName}
                onChange={e => updateField('organizationName', e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Bo‘lim / Markaz nomi
              </label>
              <input
                type="text"
                value={form.departmentName || ''}
                onChange={e => updateField('departmentName', e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Platforma haqida qisqa tavsif
              </label>
              <textarea
                rows={2}
                value={form.platformDescription || ''}
                onChange={e => updateField('platformDescription', e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white resize-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Eng pastki mualliflik yozuvi (Copyright)
              </label>
              <input
                type="text"
                value={form.copyrightText || ''}
                onChange={e => updateField('copyrightText', e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3">
          {settings.updatedAt && (
            <span className="text-[11px] text-slate-400 mr-auto">
              Oxirgi yangilanish: {new Date(settings.updatedAt).toLocaleString('uz-UZ')}
              {settings.updatedBy ? ` · ${settings.updatedBy}` : ''}
            </span>
          )}

          <button
            type="submit"
            disabled={isSaving || isUploadingPhoto}
            className="inline-flex items-center gap-2 px-6 py-2.5 bg-blue-900 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-bold rounded-xl shadow-xs transition-colors cursor-pointer"
          >
            {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>
              {isSaving
                ? 'Saqlanmoqda...'
                : hasPendingSave
                  ? 'O‘zgarishlarni saqlash *'
                  : 'O‘zgarishlarni saqlash'}
            </span>
          </button>
        </div>
      </form>

      {/* LIVE PREVIEW */}
      <div className="space-y-3 pt-2">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 uppercase tracking-wider">
          <Eye className="w-4 h-4 text-blue-900" />
          <span>Bosh sahifadagi ko‘rinishi (Jonli oldindan ko‘rish)</span>
        </div>
        <SiteFooter settings={form} isPreview />
      </div>
    </div>
  );
};
