import React, { useState, useMemo } from 'react';
import {
  Award,
  Plus,
  Search,
  Calendar,
  FileText,
  Upload,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  Trash2,
  Edit2,
  Download,
  ExternalLink,
  X,
  Send,
  Eye,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { hasPermission } from '../../lib/permissions';
import { uploadPdfDocument, validatePdfFile } from '../../lib/storage';
import { exportScholarshipApplicationsToExcel } from '../../lib/excelExport';
import {
  createScholarship,
  updateScholarship,
  deleteScholarship,
  submitScholarshipApplication,
  reviewScholarshipApplication,
} from '../../services/firestoreService';
import type {
  Achievement,
  CertificateItem,
  LanguageCertificate,
  ProjectOrStartup,
  ScholarshipApplication,
  ScholarshipProgram,
  StudentProfile,
  UserAccount,
} from '../../types';

interface ScholarshipsSectionProps {
  currentUser: UserAccount;
  studentProfile?: StudentProfile | null;
  scholarships: ScholarshipProgram[];
  applications: ScholarshipApplication[];
  projects?: ProjectOrStartup[];
  achievements?: Achievement[];
  certificates?: CertificateItem[];
  languageCertificates?: LanguageCertificate[];
  onNotify: (type: 'success' | 'error' | 'info', msg: string) => void;
  onOpenPdf: (url: string, name?: string, size?: number, title?: string) => void;
  onOpenStudentProfile?: (studentId: string) => void;
  onConfirmModal?: (options: {
    title: string;
    message: string;
    confirmText?: string;
    isDestructive?: boolean;
    onConfirm: () => Promise<void>;
  }) => void;
}

export const ScholarshipsSection: React.FC<ScholarshipsSectionProps> = ({
  currentUser,
  studentProfile = null,
  scholarships = [],
  applications = [],
  projects = [],
  achievements = [],
  certificates = [],
  languageCertificates = [],
  onNotify,
  onOpenPdf,
  onOpenStudentProfile,
  onConfirmModal,
}) => {
  const isAdmin = currentUser.role === 'admin' || currentUser.role === 'superAdmin';
  const canCreate = isAdmin && hasPermission(currentUser, 'scholarships', 'create');
  const canEdit = isAdmin && hasPermission(currentUser, 'scholarships', 'edit');
  const canDelete = isAdmin && hasPermission(currentUser, 'scholarships', 'delete');
  const canApprove = isAdmin && hasPermission(currentUser, 'scholarships', 'approve');
  const canExport = isAdmin && (hasPermission(currentUser, 'scholarships', 'export') || hasPermission(currentUser, 'excel', 'export'));
  const isStudent = currentUser.role === 'student';

  const studentId = studentProfile?.id || currentUser.id;

  const [viewMode, setViewMode] = useState<'programs' | 'applications'>(
    isAdmin ? 'programs' : 'programs'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [appStatusFilter, setAppStatusFilter] = useState<string>('all');

  // Admin Program Modal
  const [programModalOpen, setProgramModalOpen] = useState(false);
  const [editingProgram, setEditingProgram] = useState<ScholarshipProgram | null>(null);
  const [progTitle, setProgTitle] = useState('');
  const [progOrganization, setProgOrganization] = useState('TKTI Yangiyer filiali');
  const [progCategory, setProgCategory] = useState<ScholarshipProgram['category']>('Nomdor stipendiya');
  const [progDescription, setProgDescription] = useState('');
  const [progReward, setProgReward] = useState('');
  const [progDeadline, setProgDeadline] = useState('');
  const [progMinCourse, setProgMinCourse] = useState<number>(1);
  const [progDocsRequired, setProgDocsRequired] = useState('Ariza, transkript (reyting daftarcha), ilmiy yutuqlar PDF');
  const [progStatus, setProgStatus] = useState<ScholarshipProgram['status']>('Faol');
  const [isSavingProgram, setIsSavingProgram] = useState(false);

  // Student Apply Modal
  const [applyingProgram, setApplyingProgram] = useState<ScholarshipProgram | null>(null);
  const [motivationLetter, setMotivationLetter] = useState('');
  const [gpaInput, setGpaInput] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [uploadStepText, setUploadStepText] = useState('');
  const [isSubmittingApp, setIsSubmittingApp] = useState(false);

  // Admin Review Modal
  const [reviewingApp, setReviewingApp] = useState<ScholarshipApplication | null>(null);
  const [reviewStatus, setReviewStatus] = useState<ScholarshipApplication['status']>('Tasdiqlangan');
  const [reviewScore, setReviewScore] = useState<string>('85');
  const [reviewNotes, setReviewNotes] = useState('');
  const [isReviewSaving, setIsReviewSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Role-scoped visible applications (extra client guard on top of Firestore rule/query)
  const scopedApplications = useMemo(() => {
    const active = applications.filter(a => !a.isDeleted);
    if (isAdmin) return active;
    if (isStudent) {
      return active.filter(a => a.studentId === studentId || a.studentUserId === currentUser.id);
    }
    return [];
  }, [applications, isAdmin, isStudent, studentId, currentUser.id]);

  // Student's auto-collected portfolio summary
  const myPortfolioSummary = useMemo(() => {
    if (!isStudent) {
      return { projectsCount: 0, achievementsCount: 0, certificatesCount: 0, languageCertSummary: '' };
    }
    const myProjectsCount = projects.filter(
      p => !p.isDeleted && p.status === 'Tasdiqlangan' && (p.studentId === studentId || p.studentId === currentUser.id)
    ).length;
    const myAchCount = achievements.filter(
      a => !a.isDeleted && a.status === 'Tasdiqlangan' && (a.studentId === studentId || a.studentId === currentUser.id)
    ).length;
    const myCertsCount = certificates.filter(
      c => !c.isDeleted && (c.studentId === studentId || c.studentId === currentUser.id)
    ).length;
    const myLangCerts = languageCertificates
      .filter(l => !l.isDeleted && l.status === 'Tasdiqlangan' && (l.studentId === studentId || l.studentId === currentUser.id))
      .map(l => `${l.language} (${l.level})`)
      .join(', ');

    return {
      projectsCount: myProjectsCount,
      achievementsCount: myAchCount,
      certificatesCount: myCertsCount,
      languageCertSummary: myLangCerts || 'Mavjud emas',
    };
  }, [isStudent, projects, achievements, certificates, languageCertificates, studentId, currentUser.id]);

  const filteredPrograms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scholarships
      .filter(s => !s.isDeleted)
      .filter(s => (isAdmin ? true : s.status !== 'Yakunlangan' || scopedApplications.some(a => a.scholarshipId === s.id)))
      .filter(s => {
        if (!q) return true;
        return (
          s.title.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q)
        );
      });
  }, [scholarships, isAdmin, searchQuery, scopedApplications]);

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedApplications.filter(a => {
      if (appStatusFilter !== 'all' && a.status !== appStatusFilter) return false;
      if (!q) return true;
      return (
        a.studentName.toLowerCase().includes(q) ||
        a.scholarshipTitle.toLowerCase().includes(q) ||
        (a.studentGroup || '').toLowerCase().includes(q) ||
        (a.studentFaculty || '').toLowerCase().includes(q)
      );
    });
  }, [scopedApplications, appStatusFilter, searchQuery]);

  const openCreateProgram = () => {
    setEditingProgram(null);
    setProgTitle('');
    setProgOrganization('TKTI Yangiyer filiali');
    setProgCategory('Nomdor stipendiya');
    setProgDescription('');
    setProgReward('');
    setProgDeadline(new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0]);
    setProgMinCourse(1);
    setProgDocsRequired('Ariza, reyting daftarchasi (transkript), ilmiy maqola va sertifikatlar bitta PDF faylda');
    setProgStatus('Faol');
    setProgramModalOpen(true);
  };

  const openEditProgram = (prog: ScholarshipProgram) => {
    setEditingProgram(prog);
    setProgTitle(prog.title);
    setProgOrganization(prog.organization || 'TKTI Yangiyer filiali');
    setProgCategory(prog.category);
    setProgDescription(prog.description);
    setProgReward(prog.amountOrBenefit || '');
    setProgDeadline(prog.deadline || '');
    setProgMinCourse(prog.eligibleCourses?.length ? Math.min(...prog.eligibleCourses) : 1);
    setProgDocsRequired(prog.requirements || '');
    setProgStatus(prog.status);
    setProgramModalOpen(true);
  };

  const handleSaveProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!progTitle.trim() || !progDescription.trim()) {
      onNotify('error', 'Iltimos, dastur nomi va tavsifini kiriting.');
      return;
    }

    setIsSavingProgram(true);
    try {
      const minC = Math.max(1, Math.min(4, Number(progMinCourse) || 1));
      const eligibleCourses = [1, 2, 3, 4].filter(c => c >= minC);
      const actor = { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role };
      const payload = {
        title: progTitle.trim(),
        organization: progOrganization.trim() || 'TKTI Yangiyer filiali',
        category: progCategory,
        amountOrBenefit: progReward.trim() || 'Belgilangan tartibda',
        description: progDescription.trim(),
        deadline: progDeadline || new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
        eligibleCourses,
        ...(progDocsRequired.trim() ? { requirements: progDocsRequired.trim() } : {}),
        status: progStatus,
        createdBy: editingProgram?.createdBy || currentUser.id,
        createdByName: editingProgram?.createdByName || currentUser.fullName,
      };

      if (editingProgram) {
        await updateScholarship(editingProgram.id, payload, actor);
        onNotify('success', `«${payload.title}» yangilandi.`);
      } else {
        await createScholarship(payload, actor);
        onNotify('success', `«${payload.title}» stipendiyasi e’lon qilindi!`);
      }
      setProgramModalOpen(false);
    } catch (err: any) {
      onNotify('error', err?.message || 'Saqlashda xatolik yuz berdi.');
    } finally {
      setIsSavingProgram(false);
    }
  };

  const handleDeleteProgram = (prog: ScholarshipProgram) => {
    const runDelete = async () => {
      try {
        await deleteScholarship(prog.id, {
          id: currentUser.id,
          fullName: currentUser.fullName,
          role: currentUser.role,
        });
        onNotify('success', `«${prog.title}» o‘chirildi.`);
      } catch (err: any) {
        onNotify('error', err?.message || 'O‘chirishda xatolik.');
      }
    };

    if (onConfirmModal) {
      onConfirmModal({
        title: 'Stipendiya dasturini o‘chirish',
        message: `«${prog.title}» dasturini o‘chirishni tasdiqlaysizmi?`,
        confirmText: 'O‘chirish',
        isDestructive: true,
        onConfirm: runDelete,
      });
    } else {
      runDelete();
    }
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyingProgram || !isStudent) return;
    if (!motivationLetter.trim()) {
      onNotify('error', 'Iltimos, motivatsiya xati yoki qisqacha asosnoma yozing.');
      return;
    }
    if (!pdfFile) {
      onNotify('error', 'Iltimos, tasdiqlovchi hujjatlar to‘plamini PDF formatda yuklang.');
      return;
    }

    const validation = validatePdfFile(pdfFile);
    if (!validation.valid) {
      onNotify('error', validation.error || 'Faqat PDF fayllar qabul qilinadi.');
      return;
    }

    setIsSubmittingApp(true);
    setUploadStepText('Google Drive’ga yuklanmoqda...');
    try {
      const uploadRes = await uploadPdfDocument(pdfFile, studentId, 'scholarships', info => {
        if (info.step === 'uploading') setUploadStepText(info.message || 'Google Drive’ga yuklanmoqda...');
        else if (info.step === 'saving') setUploadStepText('Ariza saqlanmoqda...');
      });

      const summaryText = `Loyihalar: ${myPortfolioSummary.projectsCount} · Yutuqlar: ${myPortfolioSummary.achievementsCount} · Sertifikatlar: ${myPortfolioSummary.certificatesCount} · Til: ${myPortfolioSummary.languageCertSummary}`;

      await submitScholarshipApplication(
        {
          scholarshipId: applyingProgram.id,
          scholarshipTitle: applyingProgram.title,
          studentId,
          studentUserId: currentUser.id,
          studentName: studentProfile?.fullName || currentUser.fullName,
          studentPhone: studentProfile?.phone || currentUser.phone,
          studentGroup: studentProfile?.group || '',
          studentFaculty: studentProfile?.facultyOrField || '',
          studentCourse: studentProfile?.course || 1,
          ...(gpaInput.trim() ? { gpa: gpaInput.trim() } : {}),
          motivationText: motivationLetter.trim(),
          achievementsSummary: summaryText,
          projectsCount: myPortfolioSummary.projectsCount,
          achievementsCount: myPortfolioSummary.achievementsCount,
          certificatesCount: myPortfolioSummary.certificatesCount,
          languageCertificatesCount: languageCertificates.filter(
            l => !l.isDeleted && l.status === 'Tasdiqlangan' && (l.studentId === studentId || l.studentId === currentUser.id)
          ).length,
          fileUrl: uploadRes.fileUrl,
          fileName: uploadRes.fileName,
          fileSize: uploadRes.fileSize,
          storagePath: uploadRes.storagePath,
        },
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role }
      );

      onNotify('success', 'Arizangiz va PDF hujjatingiz muvaffaqiyatli yuborildi!');
      setApplyingProgram(null);
      setMotivationLetter('');
      setGpaInput('');
      setPdfFile(null);
      setViewMode('applications');
    } catch (err: any) {
      onNotify('error', err?.message || 'Ariza topshirishda xatolik yuz berdi.');
    } finally {
      setIsSubmittingApp(false);
      setUploadStepText('');
    }
  };

  const handleSaveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingApp || !canApprove) return;
    setIsReviewSaving(true);
    try {
      const scoreVal = reviewScore.trim() ? Number(reviewScore) : undefined;
      await reviewScholarshipApplication(
        reviewingApp.id,
        reviewStatus,
        scoreVal !== undefined && Number.isFinite(scoreVal) ? scoreVal : undefined,
        reviewNotes,
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role }
      );
      onNotify('success', `${reviewingApp.studentName} arizasi «${reviewStatus}» holatiga o‘tkazildi.`);
      setReviewingApp(null);
    } catch (err: any) {
      onNotify('error', err?.message || 'Baholashni saqlashda xatolik.');
    } finally {
      setIsReviewSaving(false);
    }
  };

  const handleExportApplications = async () => {
    if (filteredApplications.length === 0) {
      onNotify('info', 'Eksport qilish uchun arizalar mavjud emas.');
      return;
    }
    setIsExporting(true);
    try {
      exportScholarshipApplicationsToExcel('Stipendiya_arizalari', filteredApplications);
      onNotify('success', 'Stipendiya arizalari Excel faylga yuklandi!');
    } catch (err: any) {
      onNotify('error', err?.message || 'Excel eksportida xatolik.');
    } finally {
      setIsExporting(false);
    }
  };

  const renderStatusText = (status: ScholarshipApplication['status']) => {
    if (status === 'Tasdiqlangan') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Tasdiqlangan</span>
        </span>
      );
    }
    if (status === 'Rad etilgan') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700">
          <XCircle className="w-3.5 h-3.5" />
          <span>Rad etilgan</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-800">
        <Clock className="w-3.5 h-3.5" />
        <span>{status}</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Nomdor stipendiyalar va grantlar</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isAdmin
              ? 'Stipendiya va grant tanlovlarini e’lon qilish, talabalar hujjatlarini ko‘rib chiqish va komissiya ballarini belgilash.'
              : 'Universitet va respublika stipendiyalariga onlayn ariza topshiring. Arizalaringiz faqat siz va komissiyaga ko‘rinadi.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && viewMode === 'applications' && (
            <button
              type="button"
              disabled={isExporting || filteredApplications.length === 0}
              onClick={handleExportApplications}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Excel eksport</span>
            </button>
          )}
          {canCreate && (
            <button
              type="button"
              onClick={openCreateProgram}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Yangi stipendiya / grant</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode Tabs + Search Bar */}
      <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl w-fit">
          <button
            type="button"
            onClick={() => setViewMode('programs')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              viewMode === 'programs' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Dasturlar ({filteredPrograms.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('applications')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              viewMode === 'applications' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {isAdmin ? `Barcha arizalar (${scopedApplications.length})` : `Mening arizalarim (${scopedApplications.length})`}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 lg:max-w-lg">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder={viewMode === 'programs' ? 'Stipendiya nomi bo‘yicha qidirish...' : 'Talaba yoki stipendiya nomi...'}
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
            />
          </div>
          {viewMode === 'applications' && (
            <select
              value={appStatusFilter}
              onChange={e => setAppStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none"
            >
              <option value="all">Barcha holatlar</option>
              <option value="Kutilmoqda">Kutilmoqda</option>
              <option value="Ko‘rib chiqilmoqda">Ko‘rib chiqilmoqda</option>
              <option value="Tasdiqlangan">Tasdiqlangan</option>
              <option value="Rad etilgan">Rad etilgan</option>
            </select>
          )}
        </div>
      </div>

      {/* PROGRAMS VIEW */}
      {viewMode === 'programs' && (
        filteredPrograms.length === 0 ? (
          <EmptyState
            title="Stipendiya va grantlar topilmadi"
            description={
              isAdmin
                ? 'Yangi stipendiya yoki grant tanlovini yaratish uchun yuqoridagi tugmani bosing.'
                : 'Hozircha faol stipendiya yoki grant tanlovlari e’lon qilinmagan.'
            }
            action={canCreate ? { label: 'Yangi stipendiya yaratish', onClick: openCreateProgram } : undefined}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredPrograms.map(prog => {
              const myApp = scopedApplications.find(a => a.scholarshipId === prog.id);
              const progAppsCount = scopedApplications.filter(a => a.scholarshipId === prog.id).length;
              const isOpenForApply = prog.status === 'Faol';
              const minEligibleCourse = prog.eligibleCourses?.length ? Math.min(...prog.eligibleCourses) : 1;
              const minCourseNotMet =
                isStudent && prog.eligibleCourses?.length
                  ? !prog.eligibleCourses.includes(studentProfile?.course || 1)
                  : false;

              return (
                <div
                  key={prog.id}
                  className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between gap-4 hover:border-slate-300 transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`font-bold ${
                            prog.status === 'Faol'
                              ? 'text-emerald-700'
                              : prog.status === 'Qoralama'
                              ? 'text-blue-800'
                              : 'text-slate-500'
                          }`}
                        >
                          {prog.status === 'Faol' ? 'Qabul ochiq' : prog.status}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700">{prog.category}</span>
                      </div>
                      {prog.deadline && (
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span>Muddat: {prog.deadline}</span>
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-base font-bold text-slate-900 leading-snug">{prog.title}</h3>
                      {prog.organization && (
                        <p className="text-[11px] font-medium text-slate-500 mt-0.5">{prog.organization}</p>
                      )}
                      <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{prog.description}</p>
                    </div>

                    <div className="text-xs text-slate-600 space-y-1 pt-2 border-t border-slate-100 tabular-nums">
                      {prog.amountOrBenefit && (
                        <div>
                          Mukofot / miqdor: <strong className="text-slate-900">{prog.amountOrBenefit}</strong>
                        </div>
                      )}
                      <div>
                        Minimal talab:{' '}
                        <strong className="text-slate-900">
                          {minEligibleCourse > 1 ? `${minEligibleCourse}-kursdan` : 'Barcha kurslar'}
                        </strong>
                      </div>
                      {prog.requirements && (
                        <div className="text-[11px] text-slate-500">
                          Hujjatlar: {prog.requirements}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs text-slate-500 tabular-nums">
                      {isAdmin ? (
                        <span>Kelib tushgan arizalar: <strong className="text-slate-900">{progAppsCount} ta</strong></span>
                      ) : myApp ? (
                        renderStatusText(myApp.status)
                      ) : (
                        <span>Google Drive orqali PDF ariza</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isStudent && (
                        myApp ? (
                          <button
                            type="button"
                            onClick={() => setViewMode('applications')}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Arizamni ko‘rish</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!isOpenForApply || Boolean(minCourseNotMet)}
                            onClick={() => {
                              setApplyingProgram(prog);
                              setMotivationLetter('');
                              setGpaInput('');
                              setPdfFile(null);
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                            title={minCourseNotMet ? `${minEligibleCourse}-kurs va undan yuqori talabalar uchun` : undefined}
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>{isOpenForApply ? (minCourseNotMet ? `${minEligibleCourse}-kursdan` : 'Ariza topshirish') : 'Yakunlangan'}</span>
                          </button>
                        )
                      )}

                      {isAdmin && (
                        <>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditProgram(prog)}
                              className="p-2 text-slate-600 hover:text-blue-900 hover:bg-blue-50 rounded-xl border border-slate-200 cursor-pointer"
                              title="Tahrirlash"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => handleDeleteProgram(prog)}
                              className="p-2 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded-xl border border-slate-200 cursor-pointer"
                              title="O‘chirish"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      )}

      {/* APPLICATIONS VIEW */}
      {viewMode === 'applications' && (
        filteredApplications.length === 0 ? (
          <EmptyState
            title="Arizalar topilmadi"
            description={
              isAdmin
                ? 'Hozircha bu mezonlar bo‘yicha talabalar arizalari kelib tushmagan.'
                : 'Siz hali birorta stipendiya yoki grantga ariza topshirmagansiz.'
            }
          />
        ) : (
          <div className="space-y-3">
            {filteredApplications.map(app => (
              <div
                key={app.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500 flex-wrap">
                      {renderStatusText(app.status)}
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">{app.scholarshipTitle}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {new Date(app.createdAt).toLocaleDateString('uz-UZ')}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {isAdmin && onOpenStudentProfile ? (
                        <button
                          type="button"
                          onClick={() => onOpenStudentProfile(app.studentId)}
                          className="text-base font-bold text-blue-900 hover:underline text-left cursor-pointer"
                        >
                          {app.studentName}
                        </button>
                      ) : (
                        <h4 className="text-base font-bold text-slate-900">{app.studentName}</h4>
                      )}
                      <span className="text-xs text-slate-500 tabular-nums">
                        {app.studentCourse ? `${app.studentCourse}-kurs` : ''}
                        {app.studentGroup ? ` · ${app.studentGroup}` : ''}
                        {app.gpa ? ` · GPA: ${app.gpa}` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {app.commissionScore !== undefined && (
                      <span className="px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900 tabular-nums">
                        Komissiya bali: {app.commissionScore}
                      </span>
                    )}

                    {app.fileUrl && (
                      <button
                        type="button"
                        onClick={() => onOpenPdf(app.fileUrl!, app.fileName, app.fileSize, `${app.studentName} — Hujjatlar to‘plami`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>PDF hujjatni ochish</span>
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    )}

                    {canApprove && (
                      <button
                        type="button"
                        onClick={() => {
                          setReviewingApp(app);
                          setReviewStatus(app.status === 'Kutilmoqda' ? 'Tasdiqlangan' : app.status);
                          setReviewScore(app.commissionScore !== undefined ? String(app.commissionScore) : '85');
                          setReviewNotes(app.reviewNotes || '');
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Award className="w-3.5 h-3.5" />
                        <span>Baholash</span>
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-100">
                  {app.motivationText}
                </p>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                  <span>Loyihalar: <strong className="text-slate-800">{app.projectsCount ?? 0}</strong></span>
                  <span>Yutuqlar: <strong className="text-slate-800">{app.achievementsCount ?? 0}</strong></span>
                  <span>Sertifikatlar: <strong className="text-slate-800">{app.certificatesCount ?? 0}</strong></span>
                  <span>Til sertifikatlari: <strong className="text-slate-800">{app.languageCertificatesCount ?? 0}</strong></span>
                </div>

                {app.reviewNotes && (
                  <div className="text-xs text-slate-600 pt-2 border-t border-slate-100">
                    <strong className="text-slate-800">Komissiya xulosasi:</strong> {app.reviewNotes}
                  </div>
                )}
              </div>
            ))}
          </div>
        )
      )}

      {/* MODAL: CREATE / EDIT SCHOLARSHIP PROGRAM */}
      {programModalOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="fixed inset-0" onClick={() => !isSavingProgram && setProgramModalOpen(false)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                {editingProgram ? 'Stipendiya dasturini tahrirlash' : 'Yangi stipendiya / grant dasturi'}
              </h3>
              <button
                type="button"
                onClick={() => setProgramModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProgram} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Dastur nomi *</label>
                <input
                  type="text"
                  required
                  value={progTitle}
                  onChange={e => setProgTitle(e.target.value)}
                  placeholder="Masalan: Beruniy nomli davlat stipendiyasi (2026)"
                  className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tashkilotchi</label>
                  <input
                    type="text"
                    value={progOrganization}
                    onChange={e => setProgOrganization(e.target.value)}
                    placeholder="Masalan: TKTI Yangiyer filiali"
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Toifa</label>
                  <select
                    value={progCategory}
                    onChange={e => setProgCategory(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <option value="Nomdor stipendiya">Nomdor stipendiya</option>
                    <option value="Davlat stipendiyasi">Davlat stipendiyasi</option>
                    <option value="Rektor stipendiyasi">Rektor stipendiyasi</option>
                    <option value="Ilmiy grant">Ilmiy grant</option>
                    <option value="Boshqa">Boshqa</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Holati</label>
                  <select
                    value={progStatus}
                    onChange={e => setProgStatus(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <option value="Faol">Faol (Qabul ochiq)</option>
                    <option value="Qoralama">Qoralama</option>
                    <option value="Yakunlangan">Yakunlangan</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Min. kurs</label>
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={progMinCourse}
                    onChange={e => setProgMinCourse(Number(e.target.value) || 1)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tavsif va shartlar *</label>
                <textarea
                  required
                  rows={3}
                  value={progDescription}
                  onChange={e => setProgDescription(e.target.value)}
                  placeholder="Tanlov maqsadi, asosiy talablar va baholash mezonlari..."
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Stipendiya / grant miqdori</label>
                  <input
                    type="text"
                    value={progReward}
                    onChange={e => setProgReward(e.target.value)}
                    placeholder="Masalan: BHMning 10 baravari"
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Oxirgi muddat</label>
                  <input
                    type="date"
                    value={progDeadline}
                    onChange={e => setProgDeadline(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Talab etiladigan PDF hujjatlar</label>
                <input
                  type="text"
                  value={progDocsRequired}
                  onChange={e => setProgDocsRequired(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setProgramModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  disabled={isSavingProgram}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white rounded-xl cursor-pointer"
                >
                  {isSavingProgram && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Saqlash</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: STUDENT SUBMIT SCHOLARSHIP APPLICATION */}
      {applyingProgram && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="fixed inset-0" onClick={() => !isSubmittingApp && setApplyingProgram(null)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Ariza topshirish</h3>
                <p className="text-xs text-slate-500 mt-0.5">{applyingProgram.title}</p>
              </div>
              <button
                type="button"
                disabled={isSubmittingApp}
                onClick={() => setApplyingProgram(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 space-y-1 tabular-nums">
              <div className="font-bold text-slate-800">Avtomatik ilova qilinadigan portfolio ko‘rsatkichlaringiz:</div>
              <div>
                Loyihalar: <strong>{myPortfolioSummary.projectsCount}</strong> · Yutuqlar:{' '}
                <strong>{myPortfolioSummary.achievementsCount}</strong> · Sertifikatlar:{' '}
                <strong>{myPortfolioSummary.certificatesCount}</strong>
              </div>
              <div>Til sertifikatlari: <strong>{myPortfolioSummary.languageCertSummary}</strong></div>
            </div>

            <form onSubmit={handleSubmitApplication} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Joriy GPA ko‘rsatkichi (ixtiyoriy)</label>
                <input
                  type="text"
                  value={gpaInput}
                  onChange={e => setGpaInput(e.target.value)}
                  placeholder="Masalan: 4.5"
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Motivatsion xat / Asosnoma *</label>
                <textarea
                  required
                  rows={4}
                  value={motivationLetter}
                  onChange={e => setMotivationLetter(e.target.value)}
                  placeholder="Ilmiy izlanishlaringiz, erishgan yutuqlaringiz va stipendiya maqsadingiz haqida yozing..."
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Hujjatlar to‘plami (faqat PDF, Google Drive’ga yuklanadi) *
                </label>
                <label className="flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-slate-300 hover:border-blue-900 rounded-xl bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                  <Upload className="w-4 h-4 text-blue-900" />
                  <span className="truncate">{pdfFile ? pdfFile.name : 'PDF faylni tanlash...'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={e => setPdfFile(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSubmittingApp}
                  onClick={() => setApplyingProgram(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingApp}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white rounded-xl cursor-pointer"
                >
                  {isSubmittingApp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isSubmittingApp ? uploadStepText || 'Yuborilmoqda...' : 'Arizani yuborish'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADMIN REVIEW APPLICATION */}
      {reviewingApp && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="fixed inset-0" onClick={() => !isReviewSaving && setReviewingApp(null)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">Arizani baholash</h3>
                <p className="text-xs text-slate-500">{reviewingApp.studentName} · {reviewingApp.scholarshipTitle}</p>
              </div>
              <button
                type="button"
                onClick={() => setReviewingApp(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveReview} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Qaror / Holat</label>
                  <select
                    value={reviewStatus}
                    onChange={e => setReviewStatus(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <option value="Ko‘rib chiqilmoqda">Ko‘rib chiqilmoqda</option>
                    <option value="Tasdiqlangan">Tasdiqlangan (Tavsiya etildi)</option>
                    <option value="Rad etilgan">Rad etilgan</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Komissiya bali (0–100)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={reviewScore}
                    onChange={e => setReviewScore(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Komissiya izohi</label>
                <textarea
                  rows={3}
                  value={reviewNotes}
                  onChange={e => setReviewNotes(e.target.value)}
                  placeholder="Talaba hujjatlari va yutuqlari bo‘yicha xulosa..."
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setReviewingApp(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  disabled={isReviewSaving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded-xl cursor-pointer"
                >
                  {isReviewSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Qarorni saqlash</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
