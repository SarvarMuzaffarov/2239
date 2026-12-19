import React, { useRef, useState } from 'react';
import { Image as ImageIcon, Upload, X, Loader2, Link as LinkIcon } from 'lucide-react';
import { isSafeImageUrl, uploadCoverImageToDrive } from '../../lib/storage';

interface CoverImageFieldProps {
  value: string;
  onChange: (url: string) => void;
  category: 'event_banners' | 'announcement_images';
  label?: string;
  disabled?: boolean;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const CoverImageField: React.FC<CoverImageFieldProps> = ({
  value,
  onChange,
  category,
  label = 'Muqova rasmi (ixtiyoriy)',
  disabled = false,
  onNotify,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const trimmed = value.trim();
  const hasValidPreview = Boolean(trimmed && isSafeImageUrl(trimmed) && !previewFailed);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg('');
    setPreviewFailed(false);
    setIsUploading(true);
    try {
      const uploaded = await uploadCoverImageToDrive(file, category);
      onChange(uploaded.fileUrl);
      onNotify?.('success', 'Muqova rasmi Google Drive ga muvaffaqiyatli yuklandi!');
    } catch (err: any) {
      const msg = err?.message || 'Rasmni yuklashda xatolik yuz berdi.';
      setErrorMsg(msg);
      onNotify?.('error', msg);
    } finally {
      setIsUploading(false);
    }
  };

  const handleUrlInput = (next: string) => {
    setErrorMsg('');
    setPreviewFailed(false);
    onChange(next);
  };

  const handleRemove = () => {
    setErrorMsg('');
    setPreviewFailed(false);
    onChange('');
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
          {label}
        </label>
        <span className="text-[11px] text-slate-500">JPG / PNG / WebP · 8 MB gacha</span>
      </div>

      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
        {hasValidPreview ? (
          <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white">
            <img
              src={trimmed}
              alt="Muqova rasmi"
              referrerPolicy="no-referrer"
              onError={() => setPreviewFailed(true)}
              className="w-full h-36 object-cover block"
            />
            <button
              type="button"
              onClick={handleRemove}
              disabled={disabled || isUploading}
              title="Rasmni olib tashlash"
              className="absolute top-2 right-2 w-7 h-7 rounded-full bg-white/95 hover:bg-rose-50 text-slate-700 hover:text-rose-600 border border-slate-200 shadow-xs flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg border border-dashed border-slate-300 bg-white text-xs text-slate-500">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-900 flex items-center justify-center shrink-0">
              <ImageIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="font-medium text-slate-700">
                {previewFailed && trimmed
                  ? 'Rasmni yuklab bo‘lmadi — havolani tekshiring'
                  : 'Rasm biriktirilmagan (bosh sahifada standart filial rasmi ko‘rinadi)'}
              </p>
              <p className="text-[11px] text-slate-400">
                Avtomatik siqiladi va Google Drive ga saqlanadi
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={handleFileChange}
            disabled={disabled || isUploading}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={disabled || isUploading}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white hover:bg-blue-50 text-blue-900 border border-blue-200 rounded-lg transition-colors shrink-0 disabled:opacity-60 cursor-pointer"
          >
            {isUploading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Yuklanmoqda...</span>
              </>
            ) : (
              <>
                <Upload className="w-3.5 h-3.5" />
                <span>Rasm yuklash</span>
              </>
            )}
          </button>

          <div className="relative flex-1 min-w-0">
            <LinkIcon className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="yoki rasm havolasi (https://...)"
              value={value}
              onChange={e => handleUrlInput(e.target.value)}
              disabled={disabled || isUploading}
              className="w-full pl-8 pr-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900 text-slate-700"
            />
          </div>
        </div>

        {errorMsg && (
          <p className="text-[11px] font-medium text-rose-600">{errorMsg}</p>
        )}
      </div>
    </div>
  );
};
