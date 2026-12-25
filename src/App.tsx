import React, { useState, useEffect } from 'react';
import { Navbar } from './components/Navbar';
import { AuthView } from './components/AuthView';
import { AuthModal } from './components/AuthModal';
import { PublicLandingPage } from './components/PublicLandingPage';
import { DirectionDetailView } from './components/DirectionDetailView';
import { PublicEventModal } from './components/PublicEventModal';
import { PublicProjectModal } from './components/PublicProjectModal';
import { PublicAnnouncementModal } from './components/PublicAnnouncementModal';
import { PublicEventPage, PublicAnnouncementPage, PublicScholarshipPage } from './components/PublicDetailPages';
import { PublicStudentPage } from './components/PublicStudentPage';
import { PublicAuthorPage } from './components/PublicAuthorPage';
import { PublicOlympiadModal } from './components/PublicOlympiadModal';
import { buildEntitySlug, extractIdFromSlug } from './lib/shareUtils';
import { NotificationToast } from './components/NotificationToast';
import { ConfirmModal } from './components/ConfirmModal';
import { PdfViewerModal } from './components/PdfViewerModal';
import { SiteFooter } from './components/SiteFooter';

// Code-splitting via React.lazy for heavy dashboards and modals
const StudentDashboard = React.lazy(() =>
  import('./components/StudentDashboard').then(m => ({ default: m.StudentDashboard }))
);
const SupervisorDashboard = React.lazy(() =>
  import('./components/SupervisorDashboard').then(m => ({ default: m.SupervisorDashboard }))
);
const AdminDashboard = React.lazy(() =>
  import('./components/AdminDashboard').then(m => ({ default: m.AdminDashboard }))
);
const VerifyCertificateModal = React.lazy(() =>
  import('./components/VerifyCertificateModal').then(m => ({ default: m.VerifyCertificateModal }))
);
const EventParticipantsModal = React.lazy(() =>
  import('./components/EventParticipantsModal').then(m => ({ default: m.EventParticipantsModal }))
);
const StudentProfileModal = React.lazy(() =>
  import('./components/StudentProfileModal').then(m => ({ default: m.StudentProfileModal }))
);
const TopStudentsManageModal = React.lazy(() =>
  import('./components/TopStudentsManageModal').then(m => ({ default: m.TopStudentsManageModal }))
);
const EventQrCheckInModal = React.lazy(() =>
  import('./components/EventQrCheckInModal').then(m => ({ default: m.EventQrCheckInModal }))
);
import { AIChatModal } from './components/AIChatModal';
import { AIChatFloatingButton } from './components/AIChatFloatingButton';

const DashboardLoadingFallback = () => (
  <div className="min-h-[50vh] flex flex-col items-center justify-center py-20 text-slate-500">
    <div className="w-10 h-10 border-4 border-blue-900 border-t-transparent rounded-full animate-spin mb-4" />
    <p className="text-sm font-semibold text-slate-700">Boshqaruv paneli yuklanmoqda...</p>
    <p className="text-xs text-slate-400 mt-1">Iqtidorli talabalar axborot tizimi</p>
  </div>
);
import {
  getCurrentUserSession,
  saveUserSession,
  logoutUserSession,
  refreshUserSessionActivity,
  verifyStoredSessionWithServer,
} from './services/authService';
import {
  subscribeStudents,
  subscribeSupervisors,
  subscribeProjectsAndStartups,
  subscribeAchievements,
  subscribeCertificates,
  subscribeLanguageCertificates,
  subscribeEvents,
  subscribeAnnouncements,
  subscribeUsers,
  subscribeAuditLogs,
  subscribeClubs,
  subscribeClubEnrollments,
  subscribeFeaturedStudents,
  subscribeOlympiadTests,
  subscribeOlympiadAttempts,
  subscribeScholarships,
  subscribeScholarshipApplications,
  subscribePolls,
  syncPublicFeedFromServer,
  subscribeSiteFooterSettings,
  subscribeLocalSiteFooter,
  getCachedSiteFooterSettings,
  enrollInClub,
  unenrollFromClub,
  type SubscriptionScope,
} from './services/firestoreService';
import { doc, getDocs, collection, query, where, limit, onSnapshot, db } from './lib/neonClient';
import { normalizePhone } from './lib/crypto';
import { offlineStore } from './lib/offlineStore';
import { initSyncOutboxAutoFlush } from './lib/syncOutbox';
import { Lock } from 'lucide-react';
import type {
  UserAccount,
  StudentProfile,
  SupervisorProfile,
  ProjectOrStartup,
  Achievement,
  CertificateItem,
  LanguageCertificate,
  EventItem,
  Announcement,
  AuditLog,
  ClubItem,
  ClubEnrollment,
  OlympiadTest,
  OlympiadAttempt,
  ScholarshipProgram,
  ScholarshipApplication,
  PollItem,
  SiteFooterSettings,
} from './types';

const DEFAULT_DOCUMENT_TITLE = 'Iqtidorli Talabalar – TKTI Yangiyer filiali portali';

export default function App() {
  // Authentication & Session
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);

  // Real-time Collections with instant offline/cache population (never zero)
  const [allUsers, setAllUsers] = useState<UserAccount[]>(() => offlineStore.get('users'));
  const [students, setStudents] = useState<StudentProfile[]>(() => offlineStore.get('students').filter(s => !s.isDeleted));
  const [supervisors, setSupervisors] = useState<SupervisorProfile[]>(() => offlineStore.get('supervisors').filter(s => !s.isDeleted));
  const [projects, setProjects] = useState<ProjectOrStartup[]>(() => offlineStore.get('projects').filter(p => !p.isDeleted));
  const [achievements, setAchievements] = useState<Achievement[]>(() => offlineStore.get('achievements').filter(a => !a.isDeleted));
  const [certificates, setCertificates] = useState<CertificateItem[]>(() => offlineStore.get('certificates').filter(c => !c.isDeleted));
  const [languageCertificates, setLanguageCertificates] = useState<LanguageCertificate[]>(() => offlineStore.get('languageCertificates').filter(l => !l.isDeleted));
  const [events, setEvents] = useState<EventItem[]>(() => offlineStore.get('events').filter(e => !e.isDeleted));
  const [announcements, setAnnouncements] = useState<Announcement[]>(() => offlineStore.get('announcements').filter(a => !a.isDeleted));
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => offlineStore.get('auditLogs'));
  const [clubs, setClubs] = useState<ClubItem[]>(() => offlineStore.get('clubs'));
  const [clubEnrollments, setClubEnrollments] = useState<ClubEnrollment[]>(() => offlineStore.get('clubEnrollments'));
  const [olympiadTests, setOlympiadTests] = useState<OlympiadTest[]>(() => offlineStore.get('olympiadTests').filter(o => !o.isDeleted));
  const [olympiadAttempts, setOlympiadAttempts] = useState<OlympiadAttempt[]>(() => offlineStore.get('olympiadAttempts'));
  const [scholarships, setScholarships] = useState<ScholarshipProgram[]>(() => offlineStore.get('scholarships').filter(s => !s.isDeleted));
  const [scholarshipApplications, setScholarshipApplications] = useState<ScholarshipApplication[]>([]);
  const [polls, setPolls] = useState<PollItem[]>(() => offlineStore.get('polls').filter(p => !p.isDeleted));
  const [siteFooter, setSiteFooter] = useState<SiteFooterSettings>(() => getCachedSiteFooterSettings());
  const [qrDeepLinkState, setQrDeepLinkState] = useState<{ event: EventItem; studentId?: string } | null>(null);

  // Notifications & Modals
  const [toast, setToast] = useState<{
    id: string;
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  // Public Landing Page & Navigation State
  const [currentView, setCurrentView] = useState<'public' | 'dashboard'>('public');
  const [dashboardInitialTab, setDashboardInitialTab] = useState<string | null>(null);
  const [selectedDirection, setSelectedDirection] = useState<string | null>(null);
  const [publicSectionMode, setPublicSectionMode] = useState<'home' | 'loyihalar' | 'yonalishlar' | 'togaraklar'>('home');
  const [publicFeedTab, setPublicFeedTab] = useState<'events' | 'olympiads' | 'announcements'>('events');
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authInitialTab, setAuthInitialTab] = useState<'login' | 'register'>('login');
  const [selectedPublicEvent, setSelectedPublicEvent] = useState<EventItem | null>(null);
  const [selectedPublicProject, setSelectedPublicProject] = useState<ProjectOrStartup | null>(null);
  const [selectedPublicAnnouncement, setSelectedPublicAnnouncement] = useState<Announcement | null>(null);
  const [selectedPublicScholarship, setSelectedPublicScholarship] = useState<ScholarshipProgram | null>(null);
  const [isAuthorPageOpen, setIsAuthorPageOpen] = useState<boolean>(false);
  const [selectedPublicOlympiad, setSelectedPublicOlympiad] = useState<OlympiadTest | null>(null);
  const [pendingOlympiadId, setPendingOlympiadId] = useState<string | null>(null);
  const [focusedOlympiadId, setFocusedOlympiadId] = useState<string | null>(null);
  const [isAiChatOpen, setIsAiChatOpen] = useState<boolean>(false);

  const [confirmModalOptions, setConfirmModalOptions] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    isDestructive?: boolean;
    onConfirm: () => Promise<void>;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: async () => {},
  });

  const [pdfModalOptions, setPdfModalOptions] = useState<{
    isOpen: boolean;
    fileUrl?: string;
    fileName?: string;
    fileSize?: number;
    title?: string;
  }>({
    isOpen: false,
  });

  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyInitialCertId, setVerifyInitialCertId] = useState('');

  // Event participants & Student profile modals
  const [selectedEventForParticipants, setSelectedEventForParticipants] = useState<EventItem | null>(null);
  const [selectedStudentIdForProfile, setSelectedStudentIdForProfile] = useState<string | null>(null);
  const [topStudentsModalOpen, setTopStudentsModalOpen] = useState(false);

  const notify = (type: 'success' | 'error' | 'info', message: string) => {
    setToast({
      id: Date.now().toString(),
      type,
      message,
    });
  };

  const handleOpenStudentProfile = (studentId: string) => {
    setSelectedPublicEvent(null);
    setSelectedPublicAnnouncement(null);
    setSelectedPublicScholarship(null);
    setIsAuthorPageOpen(false);
    setSelectedDirection(null);
    setSelectedStudentIdForProfile(studentId);
    if (currentView === 'public' || !currentUser) {
      const targetStudent = students.find(s => s.id === studentId);
      const nextPath = `/talaba/${buildEntitySlug(targetStudent?.fullName, studentId)}`;
      if (window.location.pathname !== nextPath || window.location.hash) {
        window.history.pushState({ view: 'student', id: studentId }, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else {
      window.location.hash = `#student/${encodeURIComponent(studentId)}`;
    }
  };

  const handleCloseStudentProfile = () => {
    setSelectedStudentIdForProfile(null);
    const p = window.location.pathname || '';
    const h = window.location.hash || '';
    if (p.startsWith('/talaba/') || p.startsWith('/student/')) {
      window.history.pushState(null, '', '/');
    } else if (
      h.startsWith('#student/') ||
      h.startsWith('#students/') ||
      h.startsWith('#talaba/')
    ) {
      history.replaceState(null, '', p + window.location.search);
    }
  };

  const clearDetailPathnameIfNeeded = () => {
    const p = window.location.pathname || '';
    if (
      p.startsWith('/tadbir/') ||
      p.startsWith('/event/') ||
      p.startsWith('/elon/') ||
      p.startsWith('/announcement/') ||
      p.startsWith('/talaba/') ||
      p.startsWith('/student/') ||
      p.startsWith('/stipendiya/') ||
      p.startsWith('/scholarship/') ||
      p === '/muallif' ||
      p.startsWith('/muallif/') ||
      p === '/author' ||
      p.startsWith('/author/')
    ) {
      window.history.pushState(null, '', '/');
    }
  };

  const handleOpenEvent = (event: EventItem) => {
    setSelectedPublicAnnouncement(null);
    setSelectedPublicScholarship(null);
    setIsAuthorPageOpen(false);
    setSelectedDirection(null);
    setSelectedPublicEvent(event);
    if (currentView === 'public' || !currentUser) {
      const nextPath = `/tadbir/${buildEntitySlug(event.title, event.id)}`;
      if (window.location.pathname !== nextPath || window.location.hash) {
        window.history.pushState({ view: 'event', id: event.id }, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else {
      window.location.hash = `#event/${encodeURIComponent(event.id)}`;
    }
  };

  const handleCloseEvent = () => {
    setSelectedPublicEvent(null);
    const p = window.location.pathname || '';
    const h = window.location.hash || '';
    if (p.startsWith('/tadbir/') || p.startsWith('/event/')) {
      window.history.pushState(null, '', '/');
    } else if (
      h.startsWith('#event/') ||
      h.startsWith('#events/') ||
      h.startsWith('#tadbir/')
    ) {
      history.replaceState(null, '', p + window.location.search);
    }
  };

  const handleOpenAnnouncement = (ann: Announcement) => {
    setSelectedPublicEvent(null);
    setSelectedPublicScholarship(null);
    setIsAuthorPageOpen(false);
    setSelectedDirection(null);
    setSelectedPublicAnnouncement(ann);
    if (currentView === 'public' || !currentUser) {
      const nextPath = `/elon/${buildEntitySlug(ann.title, ann.id)}`;
      if (window.location.pathname !== nextPath || window.location.hash) {
        window.history.pushState({ view: 'announcement', id: ann.id }, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else {
      window.location.hash = `#announcement/${encodeURIComponent(ann.id)}`;
    }
  };

  const handleCloseAnnouncement = () => {
    setSelectedPublicAnnouncement(null);
    const p = window.location.pathname || '';
    const h = window.location.hash || '';
    if (p.startsWith('/elon/') || p.startsWith('/announcement/')) {
      window.history.pushState(null, '', '/');
    } else if (
      h.startsWith('#announcement/') ||
      h.startsWith('#announcements/') ||
      h.startsWith('#elon/')
    ) {
      history.replaceState(null, '', p + window.location.search);
    }
  };

  const handleOpenScholarship = (scholarship: ScholarshipProgram) => {
    setSelectedPublicEvent(null);
    setSelectedPublicAnnouncement(null);
    setSelectedStudentIdForProfile(null);
    setIsAuthorPageOpen(false);
    setSelectedDirection(null);
    setSelectedPublicScholarship(scholarship);
    const nextPath = `/stipendiya/${buildEntitySlug(scholarship.title, scholarship.id)}`;
    if (window.location.pathname !== nextPath || window.location.hash) {
      window.history.pushState({ view: 'scholarship', id: scholarship.id }, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleCloseScholarship = () => {
    setSelectedPublicScholarship(null);
    const p = window.location.pathname || '';
    const h = window.location.hash || '';
    if (p.startsWith('/stipendiya/') || p.startsWith('/scholarship/')) {
      window.history.pushState(null, '', '/');
    } else if (
      h.startsWith('#scholarship/') ||
      h.startsWith('#scholarships/') ||
      h.startsWith('#stipendiya/')
    ) {
      history.replaceState(null, '', p + window.location.search);
    }
  };

  const handleOpenAuthorPage = () => {
    setCurrentView('public');
    setSelectedPublicEvent(null);
    setSelectedPublicAnnouncement(null);
    setSelectedPublicScholarship(null);
    setSelectedStudentIdForProfile(null);
    setSelectedDirection(null);
    setIsAuthorPageOpen(true);
    if (window.location.pathname !== '/muallif' || window.location.hash) {
      window.history.pushState({ view: 'author' }, '', '/muallif');
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleCloseAuthorPage = () => {
    setIsAuthorPageOpen(false);
    const p = window.location.pathname || '';
    const h = window.location.hash || '';
    if (p === '/muallif' || p.startsWith('/muallif/') || p === '/author' || p.startsWith('/author/')) {
      window.history.pushState(null, '', '/');
    } else if (h === '#muallif' || h === '#author') {
      history.replaceState(null, '', p + window.location.search);
    }
  };

  // Keep browser tab title synced with the currently open public event/announcement/student/scholarship/author page
  useEffect(() => {
    if (currentView === 'public' || !currentUser) {
      if (isAuthorPageOpen) {
        document.title = `${siteFooter?.authorName || 'Muzaffarov Sarvar'} — Platforma muallifi`;
        return;
      }
      if (selectedPublicEvent) {
        document.title = `${selectedPublicEvent.title} — TKTI Yangiyer filiali`;
        return;
      }
      if (selectedPublicAnnouncement) {
        document.title = `${selectedPublicAnnouncement.title} — TKTI Yangiyer filiali`;
        return;
      }
      if (selectedPublicScholarship) {
        document.title = `${selectedPublicScholarship.title} — TKTI Yangiyer filiali`;
        return;
      }
      if (selectedStudentIdForProfile) {
        const st = students.find(s => s.id === selectedStudentIdForProfile);
        if (st) {
          document.title = `${st.fullName} — Iqtidorli talaba portfoliosi`;
          return;
        }
      }
    }
    document.title = DEFAULT_DOCUMENT_TITLE;
  }, [
    currentView,
    currentUser,
    isAuthorPageOpen,
    siteFooter?.authorName,
    selectedPublicEvent,
    selectedPublicAnnouncement,
    selectedPublicScholarship,
    selectedStudentIdForProfile,
    students,
  ]);

  const handleOpenProject = (proj: ProjectOrStartup) => {
    setSelectedPublicProject(proj);
    window.location.hash = `#project/${encodeURIComponent(proj.id)}`;
  };

  const handleCloseProject = () => {
    setSelectedPublicProject(null);
    if (
      window.location.hash.startsWith('#project/') ||
      window.location.hash.startsWith('#projects/') ||
      window.location.hash.startsWith('#loyiha/')
    ) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  const clearOlympiadDeepLinkFromUrl = () => {
    const h = window.location.hash || '';
    const p = window.location.pathname || '';
    const s = window.location.search || '';
    let nextPath = p;
    let nextSearch = s;
    let changed = false;

    if (p.startsWith('/olympiad/') || p.startsWith('/olimpiada/') || p.startsWith('/test/')) {
      nextPath = '/';
      changed = true;
    }
    if (s.includes('olympiad=') || s.includes('olimpiada=') || s.includes('test=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('olympiad');
      url.searchParams.delete('olimpiada');
      url.searchParams.delete('test');
      nextSearch = url.search;
      changed = true;
    }
    const cleanHash =
      h.startsWith('#olympiad/') ||
      h.startsWith('#olympiads/') ||
      h.startsWith('#olimpiada/') ||
      h.startsWith('#test/')
        ? ''
        : h;
    if (cleanHash !== h) changed = true;

    if (changed) {
      history.replaceState(null, '', nextPath + nextSearch + cleanHash);
    }
  };

  const handleOpenPublicOlympiad = (ol: OlympiadTest) => {
    setSelectedPublicOlympiad(ol);
    window.location.hash = `#olympiad/${encodeURIComponent(ol.id)}`;
  };

  const handleClosePublicOlympiad = () => {
    setSelectedPublicOlympiad(null);
    setPendingOlympiadId(null);
    clearOlympiadDeepLinkFromUrl();
  };

  const handleSelectDirection = (dir: string) => {
    setSelectedDirection(dir);
    setCurrentView('public');
    window.location.hash = `#direction/${encodeURIComponent(dir)}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCloseDirection = () => {
    setSelectedDirection(null);
    if (window.location.hash.startsWith('#direction/') || window.location.hash.startsWith('#yonalish/')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  };

  // Comprehensive Deep-linking & URL Routing Engine (Variant 1)
  useEffect(() => {
    const handleRouteCheck = () => {
      const hash = window.location.hash || '';
      const pathname = window.location.pathname || '';
      const searchParams = new URLSearchParams(window.location.search);

      // 1. Verification links
      const verifyQueryParam = searchParams.get('verify') || searchParams.get('cert') || searchParams.get('id');
      if (verifyQueryParam) {
        const certCode = decodeURIComponent(verifyQueryParam.trim());
        if (certCode) {
          setVerifyInitialCertId(certCode);
          setVerifyModalOpen(true);
          return;
        }
      }
      if (hash.startsWith('#verify/')) {
        const certCode = decodeURIComponent(hash.replace('#verify/', '').trim());
        if (certCode) {
          setVerifyInitialCertId(certCode);
          setVerifyModalOpen(true);
          return;
        }
      } else if (pathname.startsWith('/verify/')) {
        const certCode = decodeURIComponent(pathname.replace('/verify/', '').trim());
        if (certCode) {
          setVerifyInitialCertId(certCode);
          setVerifyModalOpen(true);
          return;
        }
      }

      // 2. Event direct links (including QR ticket #event/{id}?student={studentId})
      const [hashPath, hashQuery] = hash.split('?');
      const hashQueryParams = new URLSearchParams(hashQuery || '');
      const eventQuery = searchParams.get('event') || searchParams.get('tadbir');
      const qrStudentIdRaw =
        hashQueryParams.get('student') ||
        hashQueryParams.get('talaba') ||
        searchParams.get('student') ||
        searchParams.get('talaba');
      const qrStudentId = qrStudentIdRaw ? decodeURIComponent(qrStudentIdRaw.trim()) : null;

      let rawEventParam: string | null = null;
      if (eventQuery) {
        rawEventParam = eventQuery.trim();
      } else if (hashPath.startsWith('#event/')) {
        rawEventParam = hashPath.replace('#event/', '').trim();
      } else if (hashPath.startsWith('#events/')) {
        rawEventParam = hashPath.replace('#events/', '').trim();
      } else if (hashPath.startsWith('#tadbir/')) {
        rawEventParam = hashPath.replace('#tadbir/', '').trim();
      } else if (pathname.startsWith('/tadbir/')) {
        rawEventParam = pathname.replace('/tadbir/', '').trim();
      } else if (pathname.startsWith('/event/')) {
        rawEventParam = pathname.replace('/event/', '').trim();
      }

      if (rawEventParam) {
        const targetEventId = extractIdFromSlug(rawEventParam);
        const found = events.find(e => e.id === rawEventParam || e.id === targetEventId);
        if (found) {
          const sessionUser = currentUser || getCurrentUserSession();
          const isAdminSession = sessionUser?.role === 'admin' || sessionUser?.role === 'superAdmin';
          if (qrStudentId && isAdminSession) {
            setQrDeepLinkState({ event: found, studentId: qrStudentId });
          } else {
            setSelectedPublicAnnouncement(null);
            setSelectedDirection(null);
            setSelectedPublicEvent(found);
          }
          return;
        }
      } else {
        setSelectedPublicEvent(null);
      }

      // 3. Announcement direct links: #announcement/id, /elon/slug--id, /announcement/id, ?announcement=id, #elon/id
      const annQuery = searchParams.get('announcement') || searchParams.get('elon');
      let rawAnnParam: string | null = null;
      if (annQuery) {
        rawAnnParam = annQuery.trim();
      } else if (hash.startsWith('#announcement/')) {
        rawAnnParam = hash.replace('#announcement/', '').trim();
      } else if (hash.startsWith('#announcements/')) {
        rawAnnParam = hash.replace('#announcements/', '').trim();
      } else if (hash.startsWith('#elon/')) {
        rawAnnParam = hash.replace('#elon/', '').trim();
      } else if (pathname.startsWith('/elon/')) {
        rawAnnParam = pathname.replace('/elon/', '').trim();
      } else if (pathname.startsWith('/announcement/')) {
        rawAnnParam = pathname.replace('/announcement/', '').trim();
      }

      if (rawAnnParam) {
        const targetAnnId = extractIdFromSlug(rawAnnParam);
        const found = announcements.find(a => a.id === rawAnnParam || a.id === targetAnnId);
        if (found) {
          setSelectedPublicEvent(null);
          setSelectedDirection(null);
          setSelectedPublicAnnouncement(found);
          return;
        }
      } else {
        setSelectedPublicAnnouncement(null);
      }

      // 4. Project direct links: #project/id, /project/id, ?project=id, #loyiha/id
      const projQuery = searchParams.get('project') || searchParams.get('loyiha');
      let targetProjId: string | null = null;
      if (projQuery) {
        targetProjId = decodeURIComponent(projQuery.trim());
      } else if (hash.startsWith('#project/')) {
        targetProjId = decodeURIComponent(hash.replace('#project/', '').trim());
      } else if (hash.startsWith('#projects/')) {
        targetProjId = decodeURIComponent(hash.replace('#projects/', '').trim());
      } else if (hash.startsWith('#loyiha/')) {
        targetProjId = decodeURIComponent(hash.replace('#loyiha/', '').trim());
      } else if (pathname.startsWith('/project/')) {
        targetProjId = decodeURIComponent(pathname.replace('/project/', '').trim());
      }

      if (targetProjId) {
        const found = projects.find(p => p.id === targetProjId);
        if (found) {
          setSelectedPublicProject(found);
          return;
        }
      }

      // 5. Student profile links: #student/id, /talaba/slug--id, /student/id, ?student=id, #talaba/id
      const studentQuery = searchParams.get('student') || searchParams.get('talaba');
      let rawStudentParam: string | null = null;
      if (studentQuery) {
        rawStudentParam = studentQuery.trim();
      } else if (hash.startsWith('#student/')) {
        rawStudentParam = hash.replace('#student/', '').trim();
      } else if (hash.startsWith('#students/')) {
        rawStudentParam = hash.replace('#students/', '').trim();
      } else if (hash.startsWith('#talaba/')) {
        rawStudentParam = hash.replace('#talaba/', '').trim();
      } else if (pathname.startsWith('/talaba/')) {
        rawStudentParam = pathname.replace('/talaba/', '').trim();
      } else if (pathname.startsWith('/student/')) {
        rawStudentParam = pathname.replace('/student/', '').trim();
      }

      if (rawStudentParam) {
        const targetStudentId = extractIdFromSlug(rawStudentParam);
        const matched = students.find(s => s.id === rawStudentParam || s.id === targetStudentId);
        setSelectedPublicEvent(null);
        setSelectedPublicAnnouncement(null);
        setSelectedPublicScholarship(null);
        setSelectedDirection(null);
        setSelectedStudentIdForProfile(matched ? matched.id : targetStudentId);
        return;
      } else {
        setSelectedStudentIdForProfile(null);
      }

      // 5.5. Scholarship direct links: #scholarship/id, /stipendiya/slug--id, /scholarship/id, ?stipendiya=id
      const scholarshipQuery = searchParams.get('scholarship') || searchParams.get('stipendiya');
      let rawScholarshipParam: string | null = null;
      if (scholarshipQuery) {
        rawScholarshipParam = scholarshipQuery.trim();
      } else if (hash.startsWith('#scholarship/')) {
        rawScholarshipParam = hash.replace('#scholarship/', '').trim();
      } else if (hash.startsWith('#scholarships/')) {
        rawScholarshipParam = hash.replace('#scholarships/', '').trim();
      } else if (hash.startsWith('#stipendiya/')) {
        rawScholarshipParam = hash.replace('#stipendiya/', '').trim();
      } else if (pathname.startsWith('/stipendiya/')) {
        rawScholarshipParam = pathname.replace('/stipendiya/', '').trim();
      } else if (pathname.startsWith('/scholarship/')) {
        rawScholarshipParam = pathname.replace('/scholarship/', '').trim();
      }

      if (rawScholarshipParam) {
        const targetScholarshipId = extractIdFromSlug(rawScholarshipParam);
        const foundScholarship = scholarships.find(
          s => s.id === rawScholarshipParam || s.id === targetScholarshipId
        );
        if (foundScholarship) {
          setSelectedPublicEvent(null);
          setSelectedPublicAnnouncement(null);
          setSelectedStudentIdForProfile(null);
          setSelectedDirection(null);
          setSelectedPublicScholarship(foundScholarship);
          return;
        }
      } else {
        setSelectedPublicScholarship(null);
      }

      // 5.6. Author / creator profile page: /muallif, /author, #muallif, #author
      if (
        pathname === '/muallif' ||
        pathname.startsWith('/muallif/') ||
        pathname === '/author' ||
        pathname.startsWith('/author/') ||
        hash === '#muallif' ||
        hash === '#author'
      ) {
        setSelectedPublicEvent(null);
        setSelectedPublicAnnouncement(null);
        setSelectedPublicScholarship(null);
        setSelectedStudentIdForProfile(null);
        setSelectedDirection(null);
        setCurrentView('public');
        setIsAuthorPageOpen(true);
        return;
      } else {
        setIsAuthorPageOpen(false);
      }

      // 6. Direction links: #direction/name, /direction/name, ?direction=name
      const dirQuery = searchParams.get('direction') || searchParams.get('yonalish');
      let targetDir: string | null = null;
      if (dirQuery) {
        targetDir = decodeURIComponent(dirQuery.trim());
      } else if (hash.startsWith('#direction/')) {
        targetDir = decodeURIComponent(hash.replace('#direction/', '').trim());
      } else if (hash.startsWith('#yonalish/')) {
        targetDir = decodeURIComponent(hash.replace('#yonalish/', '').trim());
      } else if (pathname.startsWith('/direction/')) {
        targetDir = decodeURIComponent(pathname.replace('/direction/', '').trim());
      }

      if (targetDir) {
        setSelectedDirection(targetDir);
        setCurrentView('public');
        return;
      }

      // 6.5. Olympiad direct links: #olympiad/id, #olimpiada/id, #test/id, /olympiad/id, ?olympiad=id
      const olyQuery = searchParams.get('olympiad') || searchParams.get('olimpiada') || searchParams.get('test');
      let targetOlyId: string | null = null;
      if (olyQuery) {
        targetOlyId = decodeURIComponent(olyQuery.trim());
      } else if (hash.startsWith('#olympiad/')) {
        targetOlyId = decodeURIComponent(hash.replace('#olympiad/', '').trim());
      } else if (hash.startsWith('#olympiads/')) {
        targetOlyId = decodeURIComponent(hash.replace('#olympiads/', '').trim());
      } else if (hash.startsWith('#olimpiada/')) {
        targetOlyId = decodeURIComponent(hash.replace('#olimpiada/', '').trim());
      } else if (hash.startsWith('#test/')) {
        targetOlyId = decodeURIComponent(hash.replace('#test/', '').trim());
      } else if (pathname.startsWith('/olympiad/')) {
        targetOlyId = decodeURIComponent(pathname.replace('/olympiad/', '').trim());
      } else if (pathname.startsWith('/olimpiada/')) {
        targetOlyId = decodeURIComponent(pathname.replace('/olimpiada/', '').trim());
      } else if (pathname.startsWith('/test/')) {
        targetOlyId = decodeURIComponent(pathname.replace('/test/', '').trim());
      }

      if (targetOlyId) {
        const cleanOlyId = extractIdFromSlug(targetOlyId);
        const sessionUser = currentUser || getCurrentUserSession();
        const isAdminSession = sessionUser?.role === 'admin' || sessionUser?.role === 'superAdmin';
        const foundOly = olympiadTests.find(
          o => (o.id === targetOlyId || o.id === cleanOlyId) && !o.isDeleted && (isAdminSession || o.status !== 'Qoralama')
        );
        if (foundOly) {
          if (sessionUser) {
            setSelectedPublicOlympiad(null);
            setPendingOlympiadId(null);
            setDashboardInitialTab('olympiads');
            setFocusedOlympiadId(foundOly.id);
            setCurrentView('dashboard');
            clearOlympiadDeepLinkFromUrl();
          } else {
            setSelectedPublicOlympiad(foundOly);
            setPendingOlympiadId(foundOly.id);
          }
          return;
        }
      }

      // 7. Auth and Dashboard anchors
      if (hash === '#login') {
        setAuthInitialTab('login');
        setAuthModalOpen(true);
        return;
      }
      if (hash === '#register') {
        setAuthInitialTab('register');
        setAuthModalOpen(true);
        return;
      }
      if (hash === '#dashboard') {
        setCurrentView('dashboard');
        return;
      }
      if (hash === '#olympiads' || hash === '#online-olimpiada') {
        setDashboardInitialTab('olympiads');
        if (currentUser || getCurrentUserSession()) {
          setCurrentView('dashboard');
        } else {
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        }
        return;
      }

      // 8. Public Section Anchors (#togaraklar, #clubs, etc.)
      const cleanHash = hash.replace('#', '').split('?')[0].split('/')[0].toLowerCase();
      const validSections: Record<string, string> = {
        'tadbirlar': 'tadbirlar',
        'events': 'tadbirlar',
        'olimpiadalar': 'olimpiadalar',
        'elonlar': 'elonlar',
        'announcements': 'elonlar',
        'loyihalar': 'loyihalar',
        'projects': 'loyihalar',
        'yonalishlar': 'yonalishlar',
        'directions': 'yonalishlar',
        'togaraklar': 'togaraklar',
        'togarak': 'togaraklar',
        'clubs': 'togaraklar',
        'club': 'togaraklar',
        'jadval': 'togaraklar',
        'fan-togaraklari': 'togaraklar',
        'faol-talabalar': 'faol-talabalar',
        'top-students': 'faol-talabalar',
        'statistika': 'statistika',
        'stats': 'statistika',
      };

      const sectionQuery = searchParams.get('section') || searchParams.get('tab') || searchParams.get('bolim');
      const targetSectionId = validSections[cleanHash] || (sectionQuery && validSections[sectionQuery.toLowerCase()]);

      if (targetSectionId) {
        if (currentView !== 'public') {
          setCurrentView('public');
        }
        setSelectedDirection(null);
        if (
          targetSectionId === 'loyihalar' ||
          targetSectionId === 'yonalishlar' ||
          targetSectionId === 'togaraklar'
        ) {
          setPublicSectionMode(targetSectionId);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          setPublicSectionMode('home');
          if (targetSectionId === 'tadbirlar') setPublicFeedTab('events');
          if (targetSectionId === 'olimpiadalar') setPublicFeedTab('olympiads');
          if (targetSectionId === 'elonlar') setPublicFeedTab('announcements');

          const scrollTarget =
            targetSectionId === 'olimpiadalar' || targetSectionId === 'elonlar'
              ? 'tadbirlar'
              : targetSectionId;
          setTimeout(() => {
            const el = document.getElementById(scrollTarget);
            if (el) {
              el.scrollIntoView({ behavior: 'smooth' });
            }
          }, 120);
        }
      }
    };

    handleRouteCheck();
    window.addEventListener('hashchange', handleRouteCheck);
    window.addEventListener('popstate', handleRouteCheck);

    return () => {
      window.removeEventListener('hashchange', handleRouteCheck);
      window.removeEventListener('popstate', handleRouteCheck);
    };
  }, [events, announcements, projects, olympiadTests, scholarships, students]);

  // Initial session check + server-side token verification on mount
  useEffect(() => {
    let cancelled = false;
    try {
      const session = getCurrentUserSession();
      if (session) {
        setCurrentUser(session);
        verifyStoredSessionWithServer().then(res => {
          if (cancelled) return;
          if (res.status === 'invalid') {
            setCurrentUser(null);
            setScholarshipApplications([]);
            setCurrentView('public');
          } else if (res.status === 'ok') {
            setCurrentUser(prev => (prev ? { ...prev, ...res.user } : res.user));
          }
        });
      }
    } catch (err) {
      console.warn('App initialization note (offline/connecting):', err);
    } finally {
      setIsAuthLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, []);

  // Real-time listener for current user's own document (ensures permissions, photo, role, and status update instantly)
  useEffect(() => {
    if (!currentUser?.id) return;
    const currentUserId = currentUser.id;
    const unsubUser = onSnapshot(
      doc(db, 'users', currentUserId),
      snap => {
        if (snap.exists()) {
          const fresh = { id: snap.id, ...snap.data() } as UserAccount;
          setCurrentUser(prev => {
            if (!prev) return fresh;
            const permsChanged = JSON.stringify(fresh.permissions || {}) !== JSON.stringify(prev.permissions || {});
            const roleChanged = fresh.role !== prev.role;
            const statusChanged = fresh.isActive !== prev.isActive || fresh.isDeleted !== prev.isDeleted;
            const infoChanged = (
              fresh.avatarUrl !== prev.avatarUrl ||
              fresh.photoURL !== prev.photoURL ||
              fresh.fullName !== prev.fullName ||
              fresh.position !== prev.position ||
              fresh.phone !== prev.phone
            );

            if (permsChanged || roleChanged || statusChanged || infoChanged) {
              saveUserSession(fresh);
              return { ...prev, ...fresh };
            }
            return prev;
          });

          if (fresh.isActive === false || fresh.isDeleted) {
            notify('error', 'Hisobingiz ma‘muriyat tomonidan to‘xtatildi yoki o‘chirildi.');
            handleLogout();
          }
        }
      },
      err => {
        console.warn('User live sync note:', err);
      }
    );
    return () => unsubUser();
  }, [currentUser?.id]);

  // Refresh session activity timestamp on user interaction (idle timeout protection)
  useEffect(() => {
    if (!currentUser) return;
    let throttleTimeout: any = null;
    const handleActivity = () => {
      if (throttleTimeout) return;
      throttleTimeout = setTimeout(() => {
        throttleTimeout = null;
        refreshUserSessionActivity();
      }, 30000); // Throttled to once per 30 seconds
    };

    window.addEventListener('click', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    return () => {
      if (throttleTimeout) clearTimeout(throttleTimeout);
      window.removeEventListener('click', handleActivity);
      window.removeEventListener('keydown', handleActivity);
    };
  }, [currentUser]);

  // Safe state updaters that filter out deleted records and properly update state
  const setSafeStudents = (items: StudentProfile[]) => {
    if (Array.isArray(items)) setStudents(items.filter(s => !s.isDeleted));
  };
  const setSafeSupervisors = (items: SupervisorProfile[]) => {
    if (Array.isArray(items)) setSupervisors(items.filter(s => !s.isDeleted));
  };
  const setSafeProjects = (items: ProjectOrStartup[]) => {
    if (Array.isArray(items)) setProjects(items.filter(p => !p.isDeleted));
  };
  const setSafeAchievements = (items: Achievement[]) => {
    if (Array.isArray(items)) setAchievements(items.filter(a => !a.isDeleted));
  };
  const setSafeCertificates = (items: CertificateItem[]) => {
    if (Array.isArray(items)) setCertificates(items.filter(c => !c.isDeleted));
  };
  const setSafeLanguageCertificates = (items: LanguageCertificate[]) => {
    if (Array.isArray(items)) setLanguageCertificates(items.filter(l => !l.isDeleted));
  };

  // Background Offline Sync Outbox auto-retry
  useEffect(() => {
    return initSyncOutboxAutoFlush();
  }, []);

  // Mount-only Public Feed: 0ms offlineStore render + cached /api/public-feed hydration (0 Firestore reads per visitor)
  useEffect(() => {
    const unsubEventsLocal = offlineStore.subscribe('events', list => {
      const active = list.filter(e => !e.isDeleted);
      active.sort((a, b) => new Date(b.date || b.createdAt || 0).getTime() - new Date(a.date || a.createdAt || 0).getTime());
      setEvents(active);
    });
    const unsubAnnLocal = offlineStore.subscribe('announcements', list => {
      const active = list.filter(a => !a.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      setAnnouncements(active);
    });
    const unsubClubsLocal = offlineStore.subscribe('clubs', list => {
      const active = list.filter(c => !c.isDeleted);
      active.sort((a, b) => (a.orderNumber || 999) - (b.orderNumber || 999));
      setClubs(active);
    });
    const unsubOlyLocal = offlineStore.subscribe('olympiadTests', list => {
      const active = list.filter(o => !o.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      setOlympiadTests(active);
    });
    const unsubPollsLocal = offlineStore.subscribe('polls', list => {
      const active = list.filter(p => !p.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      setPolls(active);
    });
    const unsubScholarshipsLocal = offlineStore.subscribe('scholarships', list => {
      const active = list.filter(s => !s.isDeleted);
      active.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
      setScholarships(active);
    });
    const unsubFooterLocal = subscribeLocalSiteFooter(setSiteFooter);

    let fallbackUnsubs: Array<() => void> = [];
    let cancelled = false;

    const applyFeaturedAssignments = (assignments: any[]) => {
      if (!Array.isArray(assignments) || assignments.length === 0) return;
      const assignedMap = new Map(assignments.map(a => [a.studentId, a]));
      setStudents(prev =>
        prev.map(st => {
          const assign = assignedMap.get(st.id);
          if (assign) {
            return {
              ...st,
              isTopStudent: true,
              topStudentRank: assign.rank,
              topStudentReason: assign.reason || st.topStudentReason,
            };
          } else if (st.isTopStudent) {
            return {
              ...st,
              isTopStudent: false,
              topStudentRank: 0,
              topStudentReason: '',
            };
          }
          return st;
        })
      );
    };

    syncPublicFeedFromServer().then(res => {
      if (cancelled) return;
      if (res.featuredStudents && res.featuredStudents.length > 0) {
        applyFeaturedAssignments(res.featuredStudents);
      }
      if (res.siteFooter) {
        setSiteFooter(res.siteFooter);
      } else if (!res.siteFooterInitialized && res.ok && !res.quotaLimited) {
        fallbackUnsubs.push(subscribeSiteFooterSettings(setSiteFooter));
      }
      // Fall back to cooldown-gated Firestore reads ONLY if the /api/public-feed endpoint itself failed (not on quota limit)
      if (!res.ok && !res.quotaLimited) {
        fallbackUnsubs = [
          subscribeEvents(setEvents),
          subscribeAnnouncements(setAnnouncements),
          subscribeClubs(setClubs),
          subscribeOlympiadTests(items => setOlympiadTests(items.filter(o => !o.isDeleted))),
          subscribePolls(items => setPolls(items.filter(p => !p.isDeleted))),
          subscribeScholarships(items => setScholarships(items.filter(s => !s.isDeleted))),
          subscribeFeaturedStudents(applyFeaturedAssignments),
          subscribeSiteFooterSettings(setSiteFooter),
        ];
      }
    });

    return () => {
      cancelled = true;
      unsubEventsLocal();
      unsubAnnLocal();
      unsubClubsLocal();
      unsubOlyLocal();
      unsubPollsLocal();
      unsubScholarshipsLocal();
      unsubFooterLocal();
      for (const u of fallbackUnsubs) u();
    };
  }, []);

  // Resolve scoped studentId / supervisorId BEFORE subscribing to prevent double-mount teardown
  const [scopedEntityState, setScopedEntityState] = useState<{
    forUserId?: string;
    studentId?: string;
    supervisorId?: string;
    ready: boolean;
  }>({ ready: true });

  useEffect(() => {
    if (!currentUser) {
      setScopedEntityState({ ready: true });
      return;
    }

    const userId = currentUser.id;
    const normPhone = normalizePhone(currentUser.phone);

    if (currentUser.role === 'student') {
      const localMatch = offlineStore.get('students').find(
        s => !s.isDeleted && (
          s.id === userId ||
          s.userId === userId ||
          (s.phone && normPhone && normalizePhone(s.phone) === normPhone)
        )
      );
      if (localMatch?.id) {
        setScopedEntityState({ forUserId: userId, studentId: localMatch.id, ready: true });
        return;
      }

      let cancelled = false;
      setScopedEntityState({ forUserId: userId, ready: false });
      getDocs(query(collection(db, 'students'), where('userId', '==', userId), limit(1)))
        .then(snap => {
          if (cancelled) return;
          if (!snap.empty) {
            const found = { id: snap.docs[0].id, ...snap.docs[0].data() } as StudentProfile;
            offlineStore.saveItem('students', found);
            setScopedEntityState({ forUserId: userId, studentId: found.id, ready: true });
          } else {
            setScopedEntityState({ forUserId: userId, ready: true });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setScopedEntityState({ forUserId: userId, ready: true });
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (currentUser.role === 'supervisor') {
      const localSup = offlineStore.get('supervisors').find(
        s => !s.isDeleted && (
          s.id === userId ||
          s.userId === userId ||
          (s.phone && normPhone && normalizePhone(s.phone) === normPhone)
        )
      );
      if (localSup?.id) {
        setScopedEntityState({ forUserId: userId, supervisorId: localSup.id, ready: true });
        return;
      }

      let cancelled = false;
      setScopedEntityState({ forUserId: userId, ready: false });
      getDocs(query(collection(db, 'supervisors'), where('userId', '==', userId), limit(1)))
        .then(snap => {
          if (cancelled) return;
          if (!snap.empty) {
            const found = { id: snap.docs[0].id, ...snap.docs[0].data() } as SupervisorProfile;
            offlineStore.saveItem('supervisors', found);
            setScopedEntityState({ forUserId: userId, supervisorId: found.id, ready: true });
          } else {
            setScopedEntityState({ forUserId: userId, ready: true });
          }
        })
        .catch(() => {
          if (!cancelled) {
            setScopedEntityState({ forUserId: userId, ready: true });
          }
        });
      return () => {
        cancelled = true;
      };
    }

    setScopedEntityState({ forUserId: userId, ready: true });
  }, [currentUser?.id, currentUser?.role, currentUser?.phone]);

  // Role-scoped delta-synced subscriptions (waits for scopedEntityState.ready to avoid double-mounts)
  useEffect(() => {
    if (currentUser && (!scopedEntityState.ready || scopedEntityState.forUserId !== currentUser.id)) {
      return;
    }

    const scope: SubscriptionScope | undefined = currentUser
      ? {
          role: currentUser.role,
          userId: currentUser.id,
          studentId: scopedEntityState.studentId,
          supervisorId: scopedEntityState.supervisorId,
        }
      : undefined;

    let unsubStudents = () => {};
    let unsubSupervisors = () => {};
    let unsubProjects = () => {};
    let unsubAchievements = () => {};
    let unsubCertificates = () => {};
    let unsubLanguageCertificates = () => {};
    let unsubUsers = () => {};
    let unsubLogs = () => {};
    let unsubClubEnrollments = () => {};
    let unsubOlympiadAttempts = () => {};
    let unsubScholarships = () => {};
    let unsubScholarshipApps = () => {};
    let unsubPolls = () => {};
    let unsubAdminClubs = () => {};
    let unsubSiteFooter = () => {};

    if (currentUser) {
      unsubStudents = subscribeStudents(setSafeStudents, scope);
      unsubSupervisors = subscribeSupervisors(setSafeSupervisors, scope);
      unsubProjects = subscribeProjectsAndStartups(setSafeProjects, scope);
      unsubAchievements = subscribeAchievements(setSafeAchievements, scope);
      unsubCertificates = subscribeCertificates(setSafeCertificates, scope);
      unsubLanguageCertificates = subscribeLanguageCertificates(setSafeLanguageCertificates, scope);
      unsubClubEnrollments = subscribeClubEnrollments(setClubEnrollments, scope);
      unsubOlympiadAttempts = subscribeOlympiadAttempts(setOlympiadAttempts, scope);
      unsubScholarships = subscribeScholarships(items => {
        setScholarships(items.filter(s => !s.isDeleted));
      });
      unsubPolls = subscribePolls(items => {
        setPolls(items.filter(p => !p.isDeleted));
      });
      unsubSiteFooter = subscribeSiteFooterSettings(setSiteFooter);
      if (currentUser.role === 'student' || currentUser.role === 'admin' || currentUser.role === 'superAdmin') {
        unsubScholarshipApps = subscribeScholarshipApplications(items => {
          setScholarshipApplications(items.filter(a => !a.isDeleted));
        }, scope);
      } else {
        setScholarshipApplications([]);
      }

      if (currentUser.role === 'admin' || currentUser.role === 'superAdmin') {
        unsubAdminClubs = subscribeClubs(setClubs, scope);
        unsubUsers = subscribeUsers(setAllUsers);
        unsubLogs = subscribeAuditLogs(setAuditLogs);
      }
    } else {
      setScholarshipApplications([]);
      // For public landing page: serve rich local snapshot + IDB cache (0 Firestore reads!)
      unsubStudents = offlineStore.subscribe('students', list => {
        const active = list.filter(s => !s.isDeleted);
        if (active.length > 0) setSafeStudents(active);
      });
      unsubSupervisors = offlineStore.subscribe('supervisors', list => {
        const active = list.filter(s => !s.isDeleted);
        if (active.length > 0) setSafeSupervisors(active);
      });
      unsubProjects = offlineStore.subscribe('projects', list => {
        const active = list.filter(p => !p.isDeleted);
        if (active.length > 0) setSafeProjects(active);
      });
      unsubAchievements = offlineStore.subscribe('achievements', list => {
        const active = list.filter(a => !a.isDeleted);
        if (active.length > 0) setSafeAchievements(active);
      });
      unsubCertificates = offlineStore.subscribe('certificates', list => {
        const active = list.filter(c => !c.isDeleted);
        if (active.length > 0) setSafeCertificates(active);
      });
      unsubLanguageCertificates = offlineStore.subscribe('languageCertificates', list => {
        const active = list.filter(l => !l.isDeleted);
        if (active.length > 0) setSafeLanguageCertificates(active);
      });
      unsubClubEnrollments = subscribeClubEnrollments(setClubEnrollments, undefined);
    }

    return () => {
      unsubStudents();
      unsubSupervisors();
      unsubProjects();
      unsubAchievements();
      unsubCertificates();
      unsubLanguageCertificates();
      unsubUsers();
      unsubLogs();
      unsubClubEnrollments();
      unsubOlympiadAttempts();
      unsubScholarships();
      unsubScholarshipApps();
      unsubPolls();
      unsubAdminClubs();
      unsubSiteFooter();
    };
  }, [
    currentUser?.id,
    currentUser?.role,
    scopedEntityState.forUserId,
    scopedEntityState.ready,
    scopedEntityState.studentId,
    scopedEntityState.supervisorId,
  ]);

  const handleUpdateCurrentUser = (updatedUser: UserAccount) => {
    setCurrentUser(updatedUser);
    saveUserSession(updatedUser);
  };

  const handleAuthSuccess = (user: UserAccount) => {
    setCurrentUser(user);
    setAuthModalOpen(false);
    if (pendingOlympiadId) {
      setDashboardInitialTab('olympiads');
      setFocusedOlympiadId(pendingOlympiadId);
      setPendingOlympiadId(null);
      setSelectedPublicOlympiad(null);
      clearOlympiadDeepLinkFromUrl();
    }
    setCurrentView('dashboard');
    notify('success', `Xush kelibsiz, ${user.fullName}!`);
  };

  const handleLogout = async () => {
    if (currentUser) {
      await logoutUserSession(currentUser.id, currentUser.fullName);
    }
    setCurrentUser(null);
    setScholarshipApplications([]);
    setCurrentView('public');
    notify('info', 'Tizimdan muvaffaqiyatli chiqildi.');
  };

  const currentStudentProfile = currentUser
    ? students.find(
        s =>
          s.id === currentUser.id ||
          s.userId === currentUser.id ||
          (s.phone && normalizePhone(s.phone) === normalizePhone(currentUser.phone))
      ) || null
    : null;

  const handleEnrollInClub = async (club: ClubItem) => {
    if (!currentUser) {
      setAuthInitialTab('login');
      setAuthModalOpen(true);
      notify('info', 'To‘garakka a\'zo bo‘lish uchun avval tizimga kiring.');
      return;
    }

    try {
      const student = currentStudentProfile || {
        id: currentUser.id,
        fullName: currentUser.fullName,
        phone: currentUser.phone,
      };
      await enrollInClub(club.id, {
        id: student.id,
        fullName: student.fullName,
        phone: (student as any).phone || currentUser.phone,
        group: (student as any).group || '',
        facultyOrField: (student as any).facultyOrField || '',
        course: (student as any).course || 1,
      });
      notify('success', `«${club.name}» to‘garagiga muvaffaqiyatli a'zo bo‘ldingiz!`);
    } catch (err: any) {
      notify('error', err?.message || 'To‘garakka yozilishda xatolik.');
    }
  };

  const handleUnenrollClub = async (clubId: string) => {
    if (!currentUser) return;
    try {
      await unenrollFromClub(clubId, currentUser.id);
      notify('info', 'To‘garak a\'zoligi bekor qilindi.');
    } catch (err: any) {
      notify('error', err?.message || 'A\'zolikni bekor qilishda xatolik.');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans text-slate-800 selection:bg-blue-900 selection:text-white">
      {/* Toast Notification */}
      {toast && (
        <NotificationToast
          id={toast.id}
          type={toast.type}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Confirmation Modal */}
      <ConfirmModal
        isOpen={confirmModalOptions.isOpen}
        title={confirmModalOptions.title}
        message={confirmModalOptions.message}
        confirmText={confirmModalOptions.confirmText}
        isDestructive={confirmModalOptions.isDestructive}
        onConfirm={confirmModalOptions.onConfirm}
        onClose={() => setConfirmModalOptions(prev => ({ ...prev, isOpen: false }))}
      />

      {/* PDF Preview Modal */}
      <PdfViewerModal
        isOpen={pdfModalOptions.isOpen}
        fileUrl={pdfModalOptions.fileUrl}
        fileName={pdfModalOptions.fileName}
        fileSize={pdfModalOptions.fileSize}
        title={pdfModalOptions.title}
        onClose={() => setPdfModalOptions({ isOpen: false })}
      />

      {/* Certificate Verification Modal */}
      {verifyModalOpen && (
        <React.Suspense fallback={null}>
          <VerifyCertificateModal
            isOpen={verifyModalOpen}
            initialCertId={verifyInitialCertId}
            onClose={() => {
              setVerifyModalOpen(false);
              setVerifyInitialCertId('');
              if (window.location.hash.startsWith('#verify/')) {
                window.location.hash = '';
              }
              if (window.location.pathname.startsWith('/verify/')) {
                window.history.replaceState(null, '', '/');
              }
              if (window.location.search.includes('verify=') || window.location.search.includes('cert=') || window.location.search.includes('id=')) {
                const url = new URL(window.location.href);
                url.searchParams.delete('verify');
                url.searchParams.delete('cert');
                url.searchParams.delete('id');
                window.history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
              }
            }}
          />
        </React.Suspense>
      )}

      {/* Event Participants Modal */}
      {selectedEventForParticipants && (
        <React.Suspense fallback={null}>
          <EventParticipantsModal
            isOpen={!!selectedEventForParticipants}
            event={selectedEventForParticipants}
            students={students}
            supervisors={supervisors}
            currentUser={currentUser}
            certificates={certificates}
            onClose={() => setSelectedEventForParticipants(null)}
            onOpenStudentProfile={handleOpenStudentProfile}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      {/* QR Check-in Modal opened directly from Student Ticket QR Deep Link */}
      {qrDeepLinkState && (
        <React.Suspense fallback={null}>
          <EventQrCheckInModal
            isOpen={!!qrDeepLinkState}
            event={events.find(e => e.id === qrDeepLinkState.event.id) || qrDeepLinkState.event}
            students={students}
            currentUser={currentUser}
            initialStudentId={qrDeepLinkState.studentId}
            onClose={() => {
              setQrDeepLinkState(null);
              if (
                window.location.hash.startsWith('#event/') ||
                window.location.hash.startsWith('#events/') ||
                window.location.hash.startsWith('#tadbir/')
              ) {
                history.replaceState(null, '', window.location.pathname + window.location.search);
              }
            }}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      {/* Student Full Profile Modal (exclusively inside authenticated dashboards) */}
      {selectedStudentIdForProfile && currentUser && currentView === 'dashboard' && (
        <React.Suspense fallback={null}>
          <StudentProfileModal
            isOpen={!!selectedStudentIdForProfile}
            studentId={selectedStudentIdForProfile}
            currentUser={currentUser}
            students={students}
            supervisors={supervisors}
            projects={projects}
            achievements={achievements}
            certificates={certificates}
            languageCertificates={languageCertificates}
            events={events}
            onClose={handleCloseStudentProfile}
            onOpenPdf={(url, name, size, title) =>
              setPdfModalOptions({
                isOpen: true,
                fileUrl: url,
                fileName: name,
                fileSize: size,
                title,
              })
            }
            onVerifyCertificate={certNumber => {
              handleCloseStudentProfile();
              setVerifyInitialCertId(certNumber);
              setVerifyModalOpen(true);
            }}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      {/* Top 3 Active Students Modal (Admin only) */}
      {topStudentsModalOpen && (
        <React.Suspense fallback={null}>
          <TopStudentsManageModal
            isOpen={topStudentsModalOpen}
            onClose={() => setTopStudentsModalOpen(false)}
            currentUser={currentUser}
            students={students}
            supervisors={supervisors}
            projects={projects}
            achievements={achievements}
            onNotify={notify}
          />
        </React.Suspense>
      )}

      {/* Public Visitor & Auth Modals */}
      <AuthModal
        isOpen={authModalOpen}
        initialTab={authInitialTab}
        supervisors={supervisors}
        onClose={() => {
          setAuthModalOpen(false);
          setPendingOlympiadId(null);
          if (window.location.hash === '#login' || window.location.hash === '#register') {
            window.location.hash = '';
          }
        }}
        onAuthSuccess={handleAuthSuccess}
        onNotify={notify}
      />

      {/* Keep popup modals exclusively for authenticated dashboards */}
      <PublicEventModal
        isOpen={Boolean(selectedPublicEvent && currentUser && currentView === 'dashboard')}
        event={selectedPublicEvent ? events.find(e => e.id === selectedPublicEvent.id) || selectedPublicEvent : null}
        currentUser={currentUser}
        studentProfile={currentStudentProfile}
        onClose={handleCloseEvent}
        onOpenLogin={() => {
          handleCloseEvent();
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        }}
        onNotify={notify}
      />

      <PublicProjectModal
        isOpen={!!selectedPublicProject}
        project={selectedPublicProject}
        onClose={handleCloseProject}
        onNotify={notify}
        onOpenPdf={(url, name, size, title) =>
          setPdfModalOptions({
            isOpen: true,
            fileUrl: url,
            fileName: name,
            fileSize: size,
            title,
          })
        }
      />

      <PublicAnnouncementModal
        isOpen={Boolean(selectedPublicAnnouncement && currentUser && currentView === 'dashboard')}
        announcement={
          selectedPublicAnnouncement
            ? announcements.find(a => a.id === selectedPublicAnnouncement.id) || selectedPublicAnnouncement
            : null
        }
        onClose={handleCloseAnnouncement}
        onNotify={notify}
      />

      <PublicOlympiadModal
        isOpen={!!selectedPublicOlympiad}
        olympiad={selectedPublicOlympiad}
        currentUser={currentUser}
        studentProfile={currentStudentProfile}
        onClose={handleClosePublicOlympiad}
        onOpenLogin={() => {
          if (selectedPublicOlympiad) {
            setPendingOlympiadId(selectedPublicOlympiad.id);
          }
          setSelectedPublicOlympiad(null);
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        }}
        onOpenRegister={() => {
          if (selectedPublicOlympiad) {
            setPendingOlympiadId(selectedPublicOlympiad.id);
          }
          setSelectedPublicOlympiad(null);
          setAuthInitialTab('register');
          setAuthModalOpen(true);
        }}
        onOpenInDashboard={ol => {
          setSelectedPublicOlympiad(null);
          clearOlympiadDeepLinkFromUrl();
          setDashboardInitialTab('olympiads');
          setFocusedOlympiadId(ol.id);
          setCurrentView('dashboard');
        }}
        onNotify={notify}
      />

      {/* Top Navbar */}
      <Navbar
        currentUser={currentUser}
        onLogout={handleLogout}
        onOpenVerifyModal={(certId?: string) => {
          if (certId) setVerifyInitialCertId(certId);
          setVerifyModalOpen(true);
        }}
        onOpenLogin={() => {
          setAuthInitialTab('login');
          setAuthModalOpen(true);
        }}
        onOpenAiChat={() => setIsAiChatOpen(true)}
        currentView={currentView}
        activePublicSection={publicSectionMode}
        onToggleView={view => {
          setCurrentView(view);
          setSelectedDirection(null);
          setSelectedPublicEvent(null);
          setSelectedPublicAnnouncement(null);
          setSelectedPublicScholarship(null);
          setSelectedStudentIdForProfile(null);
          setIsAuthorPageOpen(false);
          clearDetailPathnameIfNeeded();
          if (view === 'public') {
            setPublicSectionMode('home');
          }
        }}
        onNavigateSection={sectionId => {
          if (currentView !== 'public') {
            setCurrentView('public');
          }
          setSelectedDirection(null);
          setSelectedPublicEvent(null);
          setSelectedPublicAnnouncement(null);
          setSelectedPublicScholarship(null);
          setSelectedStudentIdForProfile(null);
          setIsAuthorPageOpen(false);
          clearDetailPathnameIfNeeded();
          if (sectionId === 'top') {
            setPublicSectionMode('home');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else if (
            sectionId === 'loyihalar' ||
            sectionId === 'yonalishlar' ||
            sectionId === 'togaraklar'
          ) {
            setPublicSectionMode(sectionId);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } else {
            setPublicSectionMode('home');
            if (sectionId === 'tadbirlar') setPublicFeedTab('events');
            if (sectionId === 'olimpiadalar') setPublicFeedTab('olympiads');
            if (sectionId === 'elonlar') setPublicFeedTab('announcements');

            const scrollTarget =
              sectionId === 'olimpiadalar' || sectionId === 'elonlar' ? 'tadbirlar' : sectionId;
            setTimeout(() => {
              const el = document.getElementById(scrollTarget);
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }, 60);
          }
        }}
        announcements={announcements}
        projects={projects}
        achievements={achievements}
        events={events}
        students={students}
        supervisors={supervisors}
      />

      {/* Main Container */}
      <main className="flex-1 w-full max-w-[100rem] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8 safe-area-pb">
        {/* Loading Spinner */}
        {isAuthLoading ? (
          <div className="flex flex-col items-center justify-center py-24">
            <div className="w-10 h-10 border-4 border-blue-900 border-t-transparent rounded-full animate-spin mb-4" />
            <p className="text-sm font-semibold text-slate-600">Platforma yuklanmoqda...</p>
          </div>
        ) : currentView === 'public' || !currentUser ? (
          /* PUBLIC PORTAL: HOMEPAGE OR DIRECTION DETAIL */
          <div className="py-2">
            {isAuthorPageOpen ? (
              <PublicAuthorPage
                settings={siteFooter}
                onBack={handleCloseAuthorPage}
                onNotify={notify}
              />
            ) : selectedPublicEvent ? (
              <PublicEventPage
                event={events.find(e => e.id === selectedPublicEvent.id) || selectedPublicEvent}
                relatedEvents={events}
                currentUser={currentUser}
                studentProfile={currentStudentProfile}
                onBack={handleCloseEvent}
                onOpenEvent={handleOpenEvent}
                onOpenLogin={() => {
                  setAuthInitialTab('login');
                  setAuthModalOpen(true);
                }}
                onNotify={notify}
              />
            ) : selectedPublicAnnouncement ? (
              <PublicAnnouncementPage
                announcement={
                  announcements.find(a => a.id === selectedPublicAnnouncement.id) ||
                  selectedPublicAnnouncement
                }
                relatedAnnouncements={announcements}
                onBack={handleCloseAnnouncement}
                onOpenAnnouncement={handleOpenAnnouncement}
                onNotify={notify}
              />
            ) : selectedPublicScholarship ? (
              <PublicScholarshipPage
                scholarship={
                  scholarships.find(s => s.id === selectedPublicScholarship.id) ||
                  selectedPublicScholarship
                }
                relatedScholarships={scholarships}
                currentUser={currentUser}
                onBack={handleCloseScholarship}
                onOpenScholarship={handleOpenScholarship}
                onApply={() => {
                  if (currentUser) {
                    setSelectedPublicScholarship(null);
                    clearDetailPathnameIfNeeded();
                    setDashboardInitialTab('scholarships');
                    setCurrentView('dashboard');
                  } else {
                    setAuthInitialTab('login');
                    setAuthModalOpen(true);
                  }
                }}
                onNotify={notify}
              />
            ) : selectedStudentIdForProfile ? (
              <PublicStudentPage
                studentId={selectedStudentIdForProfile}
                students={students}
                supervisors={supervisors}
                projects={projects}
                achievements={achievements}
                certificates={certificates}
                languageCertificates={languageCertificates}
                events={events}
                onBack={handleCloseStudentProfile}
                onOpenStudent={handleOpenStudentProfile}
                onOpenEvent={handleOpenEvent}
                onOpenPdf={(url, name, size, title) =>
                  setPdfModalOptions({
                    isOpen: true,
                    fileUrl: url,
                    fileName: name,
                    fileSize: size,
                    title,
                  })
                }
                onVerifyCertificate={certNumber => {
                  setVerifyInitialCertId(certNumber);
                  setVerifyModalOpen(true);
                }}
                onNotify={notify}
              />
            ) : selectedDirection ? (
              <DirectionDetailView
                directionName={selectedDirection}
                students={students}
                supervisors={supervisors}
                projects={projects}
                achievements={achievements}
                certificates={certificates}
                events={events}
                onBack={handleCloseDirection}
                onOpenProjectDetail={handleOpenProject}
                onOpenVerifyModal={certId => {
                  if (certId) setVerifyInitialCertId(certId);
                  setVerifyModalOpen(true);
                }}
              />
            ) : (
              <PublicLandingPage
                students={students}
                supervisors={supervisors}
                projects={projects}
                achievements={achievements}
                certificates={certificates}
                events={events}
                announcements={announcements}
                clubs={clubs}
                enrollments={clubEnrollments}
                olympiadTests={olympiadTests}
                polls={polls}
                scholarships={scholarships}
                onOpenScholarships={() => {
                  if (currentUser) {
                    setDashboardInitialTab('scholarships');
                    setCurrentView('dashboard');
                  } else {
                    setAuthInitialTab('login');
                    setAuthModalOpen(true);
                  }
                }}
                onOpenScholarshipDetail={handleOpenScholarship}
                activePublicTab={publicSectionMode}
                onChangePublicTab={tab => {
                  setPublicSectionMode(tab);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                activeFeedTab={publicFeedTab}
                onChangeFeedTab={setPublicFeedTab}
                onOpenOlympiadDetail={handleOpenPublicOlympiad}
                onOpenOnlineOlympiads={() => {
                  if (currentUser) {
                    setDashboardInitialTab('olympiads');
                    setCurrentView('dashboard');
                  } else {
                    setAuthInitialTab('login');
                    setAuthModalOpen(true);
                  }
                }}
                onEnrollInClub={handleEnrollInClub}
                onUnenrollClub={handleUnenrollClub}
                isLoading={isAuthLoading}
                currentUser={currentUser}
                onOpenLogin={() => {
                  setAuthInitialTab('login');
                  setAuthModalOpen(true);
                }}
                onOpenRegister={() => {
                  setAuthInitialTab('register');
                  setAuthModalOpen(true);
                }}
                onOpenVerifyModal={certId => {
                  if (certId) setVerifyInitialCertId(certId);
                  setVerifyModalOpen(true);
                }}
                onSelectDirection={handleSelectDirection}
                onOpenEventDetail={handleOpenEvent}
                onOpenProjectDetail={handleOpenProject}
                onOpenAnnouncementDetail={handleOpenAnnouncement}
                onOpenStudentProfile={handleOpenStudentProfile}
                onOpenManageTopStudents={() => setTopStudentsModalOpen(true)}
                onNotify={notify}
              />
            )}
          </div>
        ) : !currentUser.isActive ? (
          /* BLOCKED ACCOUNT BANNER */
          <div className="max-w-lg mx-auto bg-rose-50 border border-rose-200 rounded-3xl p-8 text-center shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-700 flex items-center justify-center mx-auto mb-4">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-rose-950 mb-2">Hisobingiz vaqtincha bloklangan</h2>
            <p className="text-xs text-rose-700 mb-6 leading-relaxed">
              Xavfsizlik qoidalari yoki ma'muriyat qarori bilan profilingiz faoliyati to'xtatilgan. Iltimos, universitet ma'muriyatiga murojaat qiling.
            </p>
            <button
              onClick={handleLogout}
              className="px-5 py-2.5 bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold rounded-xl transition-colors shadow-xs"
            >
              Tizimdan chiqish
            </button>
          </div>
        ) : (
          <React.Suspense fallback={<DashboardLoadingFallback />}>
            {currentUser.role === 'student' ? (
              /* STUDENT DASHBOARD */
              <StudentDashboard
                currentUser={currentUser}
                studentProfile={currentStudentProfile}
                supervisors={supervisors}
                projects={projects}
                achievements={achievements}
                certificates={certificates}
                languageCertificates={languageCertificates}
                events={events}
                announcements={announcements}
                clubs={clubs}
                enrollments={clubEnrollments}
                olympiads={olympiadTests}
                olympiadAttempts={olympiadAttempts}
                scholarships={scholarships}
                scholarshipApplications={scholarshipApplications}
                polls={polls}
                initialTab={dashboardInitialTab as any}
                focusedOlympiadId={focusedOlympiadId}
                onClearFocusedOlympiad={() => setFocusedOlympiadId(null)}
                onEnrollInClub={handleEnrollInClub}
                onUnenrollClub={handleUnenrollClub}
                onNotify={notify}
                onUpdateCurrentUser={handleUpdateCurrentUser}
                onOpenPdf={(url, name, size, title) =>
                  setPdfModalOptions({
                    isOpen: true,
                    fileUrl: url,
                    fileName: name,
                    fileSize: size,
                    title,
                  })
                }
                onConfirmModal={opts =>
                  setConfirmModalOptions({
                    isOpen: true,
                    title: opts.title,
                    message: opts.message,
                    confirmText: opts.confirmText,
                    isDestructive: opts.isDestructive,
                    onConfirm: async () => {
                      await opts.onConfirm();
                      setConfirmModalOptions(prev => ({ ...prev, isOpen: false }));
                    },
                  })
                }
              />
            ) : currentUser.role === 'supervisor' ? (
              /* SUPERVISOR DASHBOARD */
              <SupervisorDashboard
                currentUser={currentUser}
                supervisors={supervisors}
                students={students}
                projects={projects}
                achievements={achievements}
                certificates={certificates}
                languageCertificates={languageCertificates}
                events={events}
                clubs={clubs}
                enrollments={clubEnrollments}
                olympiads={olympiadTests}
                olympiadAttempts={olympiadAttempts}
                polls={polls}
                initialTab={dashboardInitialTab as any}
                focusedOlympiadId={focusedOlympiadId}
                onClearFocusedOlympiad={() => setFocusedOlympiadId(null)}
                onNotify={notify}
                onUpdateCurrentUser={handleUpdateCurrentUser}
                onOpenStudentProfile={handleOpenStudentProfile}
                onOpenPdf={(url, name, size, title) =>
                  setPdfModalOptions({
                    isOpen: true,
                    fileUrl: url,
                    fileName: name,
                    fileSize: size,
                    title,
                  })
                }
              />
            ) : (
              /* ADMIN & SUPER ADMIN DASHBOARD */
              <AdminDashboard
                currentUser={currentUser}
                allUsers={allUsers}
                students={students}
                supervisors={supervisors}
                projects={projects}
                achievements={achievements}
                certificates={certificates}
                languageCertificates={languageCertificates}
                events={events}
                announcements={announcements}
                clubs={clubs}
                enrollments={clubEnrollments}
                olympiads={olympiadTests}
                olympiadAttempts={olympiadAttempts}
                scholarships={scholarships}
                scholarshipApplications={scholarshipApplications}
                polls={polls}
                initialTab={dashboardInitialTab as any}
                focusedOlympiadId={focusedOlympiadId}
                onClearFocusedOlympiad={() => setFocusedOlympiadId(null)}
                auditLogs={auditLogs}
                siteFooter={siteFooter}
                onSiteFooterSaved={setSiteFooter}
                onNotify={notify}
                onRefreshUsers={() => setAllUsers(offlineStore.get('users'))}
                onOpenEventParticipants={ev => setSelectedEventForParticipants(ev)}
                onOpenStudentProfile={handleOpenStudentProfile}
                onOpenPdf={(url, name, size, title) =>
                  setPdfModalOptions({
                    isOpen: true,
                    fileUrl: url,
                    fileName: name,
                    fileSize: size,
                    title,
                  })
                }
                onConfirmModal={opts =>
                  setConfirmModalOptions({
                    isOpen: true,
                    title: opts.title,
                    message: opts.message,
                    confirmText: opts.confirmText,
                    isDestructive: opts.isDestructive,
                    onConfirm: async () => {
                      await opts.onConfirm();
                      setConfirmModalOptions(prev => ({ ...prev, isOpen: false }));
                    },
                  })
                }
              />
            )}
          </React.Suspense>
        )}
      </main>

      {!isAuthLoading && (currentView === 'public' || !currentUser) && (
        <SiteFooter
          settings={siteFooter}
          isSuperAdmin={currentUser?.role === 'superAdmin'}
          onOpenSettings={() => {
            setDashboardInitialTab('site_settings');
            setCurrentView('dashboard');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenVerifyModal={() => setVerifyModalOpen(true)}
          onOpenAuthorPage={handleOpenAuthorPage}
          onNavigateSection={sectionId => {
            setSelectedDirection(null);
            setSelectedPublicEvent(null);
            setSelectedPublicAnnouncement(null);
            setSelectedPublicScholarship(null);
            setSelectedStudentIdForProfile(null);
            setIsAuthorPageOpen(false);
            clearDetailPathnameIfNeeded();
            if (sectionId === 'yonalishlar' || sectionId === 'togaraklar') {
              setPublicSectionMode(sectionId);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            } else {
              setPublicSectionMode('home');
              if (sectionId === 'tadbirlar') setPublicFeedTab('events');
              if (sectionId === 'olimpiadalar') setPublicFeedTab('olympiads');
              if (sectionId === 'elonlar') setPublicFeedTab('announcements');

              const scrollTarget =
                sectionId === 'olimpiadalar' || sectionId === 'elonlar' ? 'tadbirlar' : sectionId;
              setTimeout(() => {
                const el = document.getElementById(scrollTarget);
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }, 80);
            }
          }}
        />
      )}

      {/* Floating Iqtidor AI Chat Button (Bottom Right) */}
      <AIChatFloatingButton onClick={() => setIsAiChatOpen(true)} />

      {/* Full-Featured Iqtidor AI Chat Modal */}
      <AIChatModal
        isOpen={isAiChatOpen}
        onClose={() => setIsAiChatOpen(false)}
      />
    </div>
  );
}
