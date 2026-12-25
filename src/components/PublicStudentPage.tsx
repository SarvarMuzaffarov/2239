import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  GraduationCap,
  Languages,
  Rocket,
  ShieldCheck,
  Sparkles,
  Trophy,
  User,
} from 'lucide-react';
import type {
  Achievement,
  CertificateItem,
  EventItem,
  LanguageCertificate,
  ProjectOrStartup,
  StudentProfile,
  SupervisorProfile,
} from '../types';
import { buildEntitySlug, copyShareLink, getShareUrl } from '../lib/shareUtils';
import { isSafeImageUrl } from '../lib/storage';

interface PublicStudentPageProps {
  studentId: string;
  students: StudentProfile[];
  supervisors: SupervisorProfile[];
  projects: ProjectOrStartup[];
  achievements: Achievement[];
  certificates: CertificateItem[];
  languageCertificates?: LanguageCertificate[];
  events: EventItem[];
  onBack: () => void;
  onOpenStudent: (studentId: string) => void;
  onOpenEvent?: (event: EventItem) => void;
  onOpenPdf?: (url: string, name?: string, size?: number, title?: string) => void;
  onVerifyCertificate?: (certNumber: string) => void;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

export const PublicStudentPage: React.FC<PublicStudentPageProps> = ({
  studentId,
  students,
  supervisors,
  projects,
  achievements,
  certificates,
  languageCertificates = [],
  events,
  onBack,
  onOpenStudent,
  onOpenEvent,
  onOpenPdf,
  onVerifyCertificate,
  onNotify,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const student = useMemo(
    () => students.find(s => s.id === studentId && !s.isDeleted) || null,
    [students, studentId]
  );

  const supervisor = useMemo(() => {
    if (!student?.supervisorId) return null;
    return supervisors.find(sup => sup.id === student.supervisorId && !sup.isDeleted) || null;
  }, [student, supervisors]);

  const studentAchievements = useMemo(() => {
    if (!student) return [];
    return achievements.filter(
      a => a.studentId === student.id && !a.isDeleted && a.status === 'Tasdiqlangan'
    );
  }, [achievements, student]);

  const studentProjects = useMemo(() => {
    if (!student) return [];
    return projects.filter(
      p => p.studentId === student.id && !p.isDeleted && p.status === 'Tasdiqlangan'
    );
  }, [projects, student]);

  const studentCertificates = useMemo(() => {
    if (!student) return [];
    const lowerName = (student.fullName || '').trim().toLowerCase();
    return certificates.filter(c => {
      if (c.isDeleted || c.isRevoked || c.status === 'Rad etilgan' || c.status === 'Bekor qilingan') {
        return false;
      }
      return (
        c.studentId === student.id ||
        (lowerName && (c.studentName || '').trim().toLowerCase() === lowerName)
      );
    });
  }, [certificates, student]);

  const studentLangCerts = useMemo(() => {
    if (!student) return [];
    return languageCertificates.filter(
      lc => lc.studentId === student.id && !lc.isDeleted && lc.status === 'Tasdiqlangan'
    );
  }, [languageCertificates, student]);

  const studentEvents = useMemo(() => {
    if (!student) return [];
    return events.filter(
      e => !e.isDeleted && Array.isArray(e.participantIds) && e.participantIds.includes(student.id)
    );
  }, [events, student]);

  const otherTopStudents = useMemo(() => {
    return students
      .filter(s => !s.isDeleted && s.isTopStudent && s.id !== studentId)
      .sort((a, b) => (a.topStudentRank || 99) - (b.topStudentRank || 99))
      .slice(0, 3);
  }, [students, studentId]);

  if (!student) {
    return (
      <div className="space-y-6 pb-10">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-bold transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-blue-900" />
          <span>Bosh sahifaga qaytish</span>
        </button>

        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
          <User className="w-10 h-10 text-slate-300 mx-auto" />
          <h1 className="text-lg font-bold text-slate-900">Talaba profili topilmadi</h1>
          <p className="text-sm text-slate-500">
            So‘ralgan talaba profili mavjud emas yoki olib tashlangan.
          </p>
        </div>
      </div>
    );
  }

  const rawAvatar = student.avatarUrl || student.photoURL || '';
  const validAvatar =
    rawAvatar && isSafeImageUrl(rawAvatar) && failedAvatarUrl !== rawAvatar ? rawAvatar : '';

  const shareUrl = getShareUrl('student', student.id, student.fullName);
  const supervisorLabel = supervisor?.fullName || student.customSupervisorName || '';

  const rank = student.isTopStudent ? student.topStudentRank || 1 : null;
  const rankLabel =
    rank === 1
      ? '1-o‘rin · Yil talabasi'
      : rank === 2
      ? '2-o‘rin · Yetakchi talaba'
      : rank === 3
      ? '3-o‘rin · Faol talaba'
      : null;

  const totalCerts = studentCertificates.length + studentLangCerts.length;
  const hasPortfolioRecords =
    studentAchievements.length > 0 ||
    studentProjects.length > 0 ||
    totalCerts > 0 ||
    studentEvents.length > 0;

  const handleCopyLink = async () => {
    const ok = await copyShareLink(shareUrl);
    if (ok) {
      setCopiedLink(true);
      onNotify?.('success', 'Talaba sahifasi havolasi nusxalandi!');
      setTimeout(() => setCopiedLink(false), 2500);
    } else {
      onNotify?.('error', 'Havolani nusxalashda xatolik yuz berdi.');
    }
  };

  return (
    <div className="space-y-6 pb-10">
      {/* Top navigation & breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 text-xs font-bold transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-blue-900" />
          <span>Bosh sahifaga qaytish</span>
        </button>

        <nav aria-label="Yo‘l ko‘rsatkich" className="text-xs text-slate-500 flex items-center gap-1.5">
          <a
            href="/"
            onClick={e => {
              e.preventDefault();
              onBack();
            }}
            className="text-blue-900 hover:underline font-semibold"
          >
            Bosh sahifa
          </a>
          <span aria-hidden="true">/</span>
          <span>Faol talabalar</span>
        </nav>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main content column */}
        <div className="lg:col-span-8 space-y-6 min-w-0">
          {/* Profile header card */}
          <article className="relative bg-gradient-to-br from-white via-sky-50/45 to-blue-50/55 rounded-3xl border border-blue-200/80 overflow-hidden shadow-xs">
            {rank && (
              <div
                aria-hidden="true"
                className="h-[3px] w-full bg-gradient-to-r from-blue-900 via-sky-500 to-amber-400"
              />
            )}

            <div className="p-6 sm:p-8 flex flex-col sm:flex-row gap-6 sm:gap-8 items-start">
              {/* Large framed portrait */}
              <div className="w-full sm:w-[15rem] shrink-0">
                <div className="rounded-2xl bg-white p-1.5 border border-slate-200/90 shadow-md">
                  <div className="aspect-[4/3] sm:aspect-square rounded-xl overflow-hidden bg-slate-100 flex items-center justify-center">
                    {validAvatar ? (
                      <img
                        src={validAvatar}
                        alt={student.fullName}
                        referrerPolicy="no-referrer"
                        onError={() => setFailedAvatarUrl(rawAvatar)}
                        className="w-full h-full object-cover object-[50%_18%] block"
                      />
                    ) : (
                      <span className="text-4xl font-black text-blue-900">
                        {(student.fullName || 'T').charAt(0).toUpperCase()}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Identity & citation */}
              <div className="flex-1 min-w-0 space-y-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold">
                    {rankLabel && (
                      <>
                        <span className="inline-flex items-center gap-1 text-amber-800 font-extrabold">
                          <Trophy className="w-3.5 h-3.5 text-amber-600" />
                          <span>{rankLabel}</span>
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                      </>
                    )}
                    <span className="font-mono tabular-nums text-slate-600">
                      {student.course}-kurs · {student.group}
                    </span>
                  </div>

                  <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 leading-tight tracking-tight">
                    {student.fullName}
                  </h1>

                  <p className="text-sm font-semibold text-blue-900">
                    {student.facultyOrField || 'TKTI Yangiyer filiali'}
                  </p>

                  {supervisorLabel && (
                    <p className="text-xs sm:text-sm text-slate-600">
                      Ilmiy rahbar:{' '}
                      <strong className="text-slate-900 font-semibold">{supervisorLabel}</strong>
                    </p>
                  )}
                </div>

                {student.topStudentReason && (
                  <div className="p-4 rounded-2xl bg-white/95 border border-blue-100 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 uppercase tracking-wider">
                      <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                      <span>Ma’muriyat e’tirofi</span>
                    </div>
                    <p className="text-sm italic font-medium text-slate-800 leading-relaxed">
                      «{student.topStudentReason}»
                    </p>
                  </div>
                )}

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      copiedLink
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold'
                        : 'bg-white hover:bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    {copiedLink ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-600" />
                    )}
                    <span>{copiedLink ? 'Nusxalandi' : 'Havolani nusxalash'}</span>
                  </button>
                </div>
              </div>
            </div>
          </article>

          {/* Achievements */}
          {studentAchievements.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-amber-600" />
                  <h2 className="text-base font-bold text-slate-900">Yutuqlar</h2>
                </div>
                <span className="text-xs font-bold text-slate-500 tabular-nums">
                  {studentAchievements.length} ta
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {studentAchievements.map(ach => (
                  <div key={ach.id} className="p-5 sm:px-6 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{ach.title}</h3>
                      <span className="text-xs text-slate-500 font-mono tabular-nums">
                        {ach.date}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-blue-900">{ach.category}</p>
                    {ach.description && (
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {ach.description}
                      </p>
                    )}
                    {ach.fileUrl && onOpenPdf && (
                      <div className="pt-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenPdf(ach.fileUrl!, ach.fileName, ach.fileSize, ach.title)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 hover:underline cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Hujjatni ko‘rish</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Projects & Startups */}
          {studentProjects.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Rocket className="w-4 h-4 text-emerald-700" />
                  <h2 className="text-base font-bold text-slate-900">Loyihalar va startaplar</h2>
                </div>
                <span className="text-xs font-bold text-slate-500 tabular-nums">
                  {studentProjects.length} ta
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {studentProjects.map(proj => (
                  <div key={proj.id} className="p-5 sm:px-6 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{proj.title}</h3>
                      <span className="text-xs font-semibold text-emerald-700">
                        {proj.type === 'startap' ? 'Startap' : 'Ilmiy loyiha'}
                      </span>
                    </div>
                    {proj.field && (
                      <p className="text-xs text-slate-500">
                        Yo‘nalish: <span className="font-semibold text-slate-700">{proj.field}</span>
                      </p>
                    )}
                    {proj.description && (
                      <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                        {proj.description}
                      </p>
                    )}
                    {proj.fileUrl && onOpenPdf && (
                      <div className="pt-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenPdf(proj.fileUrl!, proj.fileName, proj.fileSize, proj.title)}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 hover:underline cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Hujjatni ko‘rish</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Certificates */}
          {studentCertificates.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Award className="w-4 h-4 text-blue-900" />
                  <h2 className="text-base font-bold text-slate-900">Sertifikatlar va diplomlar</h2>
                </div>
                <span className="text-xs font-bold text-slate-500 tabular-nums">
                  {studentCertificates.length} ta
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {studentCertificates.map(cert => (
                  <div
                    key={cert.id}
                    className="p-5 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-sm font-bold text-slate-900">{cert.title}</h3>
                      <p className="text-xs text-slate-600">
                        {cert.eventTitle || cert.organizationName}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {cert.certificateNumber} · {cert.issueDate}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {cert.certificateNumber && onVerifyCertificate && (
                        <button
                          type="button"
                          onClick={() => onVerifyCertificate(cert.certificateNumber)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Tekshirish</span>
                        </button>
                      )}
                      {cert.fileUrl && onOpenPdf && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPdf(cert.fileUrl!, cert.fileName, cert.fileSize, cert.title)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>PDF</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Language Certificates */}
          {studentLangCerts.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Languages className="w-4 h-4 text-sky-700" />
                  <h2 className="text-base font-bold text-slate-900">Til sertifikatlari</h2>
                </div>
                <span className="text-xs font-bold text-slate-500 tabular-nums">
                  {studentLangCerts.length} ta
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {studentLangCerts.map(lc => (
                  <div
                    key={lc.id}
                    className="p-5 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <h3 className="text-sm font-bold text-slate-900">
                        {lc.language} — {lc.certificateType} ({lc.level}
                        {lc.score ? `, ${lc.score}` : ''})
                      </h3>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {lc.certificateNumber} · {lc.issueDate}
                      </p>
                    </div>
                    {lc.fileUrl && onOpenPdf && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenPdf(
                            lc.fileUrl!,
                            lc.fileName,
                            lc.fileSize,
                            `${lc.language} — ${lc.certificateType}`
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors cursor-pointer shrink-0"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Ko‘rish</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Participated Events */}
          {studentEvents.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-blue-900" />
                  <h2 className="text-base font-bold text-slate-900">Ishtirok etgan tadbirlar</h2>
                </div>
                <span className="text-xs font-bold text-slate-500 tabular-nums">
                  {studentEvents.length} ta
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {studentEvents.map(ev => (
                  <a
                    key={ev.id}
                    href={`/tadbir/${buildEntitySlug(ev.title, ev.id)}`}
                    onClick={e => {
                      if (!onOpenEvent) return;
                      e.preventDefault();
                      onOpenEvent(ev);
                    }}
                    className="block p-5 sm:px-6 hover:bg-slate-50 transition-colors"
                  >
                    <p className="text-sm font-bold text-slate-900 hover:text-blue-900">
                      {ev.title}
                    </p>
                    <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                      {ev.date}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </p>
                  </a>
                ))}
              </div>
            </section>
          )}

          {!hasPortfolioRecords && (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                Hozircha tasdiqlangan ommaviy natijalar kiritilmagan
              </p>
              <p className="text-xs text-slate-500">
                Yangi yutuq, loyiha va sertifikatlar tasdiqlanganda shu sahifada ko‘rinadi.
              </p>
            </div>
          )}
        </div>

        {/* Right sticky sidebar */}
        <aside className="lg:col-span-4 lg:sticky lg:top-20 space-y-5 min-w-0">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-5">
            <h2 className="text-sm font-bold text-slate-900">Akademik ma’lumotlar</h2>

            <dl className="space-y-3.5 text-xs">
              <div className="flex items-start gap-3">
                <GraduationCap className="w-4 h-4 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <dt className="text-slate-500 font-medium">Ta’lim yo‘nalishi</dt>
                  <dd className="text-slate-900 font-bold mt-0.5">
                    {student.facultyOrField || 'TKTI Yangiyer filiali'}
                  </dd>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <BookOpen className="w-4 h-4 text-blue-900 shrink-0 mt-0.5" />
                <div>
                  <dt className="text-slate-500 font-medium">Bosqich va guruh</dt>
                  <dd className="text-slate-900 font-bold font-mono tabular-nums mt-0.5">
                    {student.course}-kurs · {student.group}
                  </dd>
                </div>
              </div>

              {supervisorLabel && (
                <div className="flex items-start gap-3">
                  <User className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <div>
                    <dt className="text-slate-500 font-medium">Ilmiy rahbar</dt>
                    <dd className="text-slate-900 font-bold mt-0.5">{supervisorLabel}</dd>
                  </div>
                </div>
              )}
            </dl>

            <div className="grid grid-cols-2 gap-2.5 pt-4 border-t border-slate-100 text-center">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums">
                  {studentAchievements.length}
                </p>
                <p className="text-[11px] font-medium text-slate-500">Yutuqlar</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums">
                  {studentProjects.length}
                </p>
                <p className="text-[11px] font-medium text-slate-500">Loyihalar</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums">{totalCerts}</p>
                <p className="text-[11px] font-medium text-slate-500">Sertifikatlar</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3">
                <p className="text-lg font-extrabold text-slate-900 tabular-nums">
                  {studentEvents.length}
                </p>
                <p className="text-[11px] font-medium text-slate-500">Tadbirlar</p>
              </div>
            </div>
          </div>

          {otherTopStudents.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-900">Boshqa faol talabalar</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {otherTopStudents.map(st => {
                  const stImg = st.avatarUrl || st.photoURL || '';
                  const safeImg = stImg && isSafeImageUrl(stImg) ? stImg : '';
                  const href = `/talaba/${buildEntitySlug(st.fullName, st.id)}`;

                  return (
                    <a
                      key={st.id}
                      href={href}
                      onClick={e => {
                        e.preventDefault();
                        onOpenStudent(st.id);
                      }}
                      className="flex items-center gap-3 px-4 py-3.5 hover:bg-slate-50 transition-colors"
                    >
                      <div className="w-12 h-12 rounded-xl bg-blue-900 text-white font-bold text-sm flex items-center justify-center overflow-hidden border border-slate-200/70 shrink-0">
                        {safeImg ? (
                          <img
                            src={safeImg}
                            alt={st.fullName}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover object-[50%_18%] block"
                          />
                        ) : (
                          (st.fullName || 'T').charAt(0).toUpperCase()
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 hover:text-blue-900 leading-snug line-clamp-1">
                          {st.fullName}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                          {st.topStudentRank ? `${st.topStudentRank}-o‘rin · ` : ''}
                          {st.facultyOrField}
                        </p>
                      </div>
                    </a>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
};
