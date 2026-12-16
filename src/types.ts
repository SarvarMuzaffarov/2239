export type UserRole = 'superAdmin' | 'admin' | 'student' | 'supervisor';

export type PermissionResource =
  | 'dashboard'
  | 'students'
  | 'supervisors'
  | 'events'
  | 'announcements'
  | 'projects'
  | 'startups'
  | 'achievements'
  | 'certificates'
  | 'language_certificates'
  | 'competitions'
  | 'statistics'
  | 'excel'
  | 'portfolio'
  | 'notifications'
  | 'admins'
  | 'audit_logs'
  | 'trash'
  | 'clubs'
  | 'olympiads'
  | 'scholarships'
  | 'polls'
  | 'settings';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export';

export type AdminPermissions = {
  [key in PermissionResource]?: {
    [action in PermissionAction]?: boolean;
  };
};

export interface UserAccount {
  id: string;
  phone: string;
  passwordHash: string;
  salt: string;
  role: UserRole;
  fullName: string;
  isActive: boolean;
  avatarUrl?: string;
  photoURL?: string;
  email?: string;
  login?: string;
  position?: string;
  permissions?: AdminPermissions;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  lastLoginAt?: string;
  telegramChatId?: string;
  telegramUsername?: string;
  sessionStartedAt?: number;
  sessionLastActiveAt?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface StudentProfile {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  course: number;
  group: string;
  facultyOrField: string;
  supervisorId: string;
  customSupervisorName?: string;
  avatarUrl?: string;
  photoURL?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
  updatedAt?: string;
  // Admin-designated Top 3 Active Student fields
  isTopStudent?: boolean;
  topStudentRank?: number; // 1, 2, or 3
  topStudentReason?: string; // Citation or achievements summary
  topStudentAssignedAt?: string;
  topStudentAssignedBy?: string;
}

export interface TopStudentAssignment {
  studentId: string;
  rank: number; // 1, 2, or 3
  reason?: string;
}

export interface SupervisorProfile {
  id: string;
  userId?: string;
  fullName: string;
  phone: string;
  email: string;
  position: string;
  academicDegree: string;
  department: string;
  avatarUrl?: string;
  photoURL?: string;
  isActive?: boolean;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AdminProfile {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  email?: string;
  position?: string;
  permissions?: AdminPermissions;
  createdAt: string;
  createdBy: string;
  isActive: boolean;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export interface ProjectOrStartup {
  id: string;
  type: 'loyiha' | 'startap';
  title: string;
  description: string;
  field: string;
  supervisorId?: string;
  studentId: string;
  studentName: string;
  studentPhone?: string;
  authorNames: string;
  status: 'Kutilmoqda' | 'Tasdiqlangan' | 'Rad etilgan';
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  fileType?: string;
  storagePath?: string;
  fileDataUrl?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
  updatedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewNotes?: string;
}

export interface Achievement {
  id: string;
  studentId: string;
  studentName: string;
  title: string;
  category: 'Olimpiada' | 'Tanlov' | 'Konferensiya' | 'Stipendiya' | 'Musobaqa' | 'Boshqa yutuqlar';
  date: string;
  description: string;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  fileType?: string;
  storagePath?: string;
  fileDataUrl?: string;
  status: 'Kutilmoqda' | 'Tasdiqlangan' | 'Rad etilgan';
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
  updatedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewNotes?: string;
}

export interface CertificateItem {
  id: string;
  certificateNumber: string;
  title: string;
  eventTitle: string;
  eventId?: string;
  studentId: string;
  studentName: string;
  organizationName: string;
  issueDate: string;
  status: 'Kutilmoqda' | 'Tasdiqlangan' | 'Rad etilgan' | 'Bekor qilingan';
  isOfficialGenerated?: boolean;
  isRevoked?: boolean;
  revokedAt?: string;
  revokedBy?: string;
  revokeReason?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  fileType?: string;
  storagePath?: string;
  fileDataUrl?: string;
  qrCodeData?: string;
  createdAt: string;
  updatedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  // New dynamic fields for rich diploma/certificate design:
  documentType?: 'diplom' | 'sertifikat';
  subtitle?: string;
  presentedToText?: string;
  description?: string;
  competitionName?: string;
  nomination?: string;
  additionalNote?: string;
  signatoryName?: string;
  signatoryRole?: string;
  studentDirection?: string;
  confirmationText?: string;
  decisionNumber?: string;
  awardLevel?: string;
  signatoryDegree?: string;
  verificationUrl?: string;
  designId?: string;
  backgroundPattern?: string;
  footerText?: string;
  additionalSignatureText?: string;
}

export interface EventItem {
  id: string;
  title: string;
  description: string;
  date: string;
  time: string;
  location: string;
  deadline: string;
  status: 'Rejalashtirilgan' | 'Davom etmoqda' | 'Yakunlangan';
  participantIds: string[];
  createdAt: string;
  createdBy: string;
  eventType?: string;
  participantsLimit?: number;
  bannerUrl?: string;
  documentUrl?: string;
  eligibleDirections?: string[];
  eligibleCourses?: number[];
  checkedInIds?: string[];
  checkedInMap?: Record<string, string>;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  updatedAt?: string;
}

export interface EventRegistration {
  id: string;
  eventId: string;
  studentId: string;
  registeredAt: string;
  status: 'Tasdiqlangan' | 'Kutilmoqda' | 'Bekor qilingan';
  studentName?: string;
  studentPhone?: string;
  studentCourse?: number;
  studentGroup?: string;
  studentFaculty?: string;
  supervisorId?: string;
  supervisorName?: string;
  projectId?: string;
  projectTitle?: string;
  projectDescription?: string;
  applicationStatus?: 'Kutilmoqda' | 'Tasdiqlangan' | 'Rad etilgan';
  rejectionReason?: string;
  reviewNotes?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  checkedIn?: boolean;
  checkedInAt?: string;
  checkedInBy?: string;
}

export interface Announcement {
  id: string;
  title: string;
  content: string;
  date: string;
  audience: 'Barcha talabalar' | 'Tanlangan talabalar' | 'Tadbir ishtirokchilari';
  targetStudentIds?: string[];
  targetEventId?: string;
  targetDirections?: string[];
  imageUrl?: string;
  isPublished?: boolean;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
  createdBy: string;
  createdByName: string;
  updatedAt?: string;
}

export interface AuditLog {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  previousValue?: string;
  newValue?: string;
  timestamp: string;
}

export interface DashboardStats {
  studentsCount: number;
  supervisorsCount: number;
  projectsCount: number;
  startupsCount: number;
  achievementsCount: number;
  certificatesCount: number;
  eventsCount: number;
  pendingApprovalsCount: number;
  courseDistribution: Record<number, number>;
}

export interface LanguageCertificate {
  id: string;
  studentId: string;
  studentName: string;
  studentPhone?: string;
  language: string; // Masalan: "Ingliz tili", "Nemis tili", "Fransuz tili", "Rus tili", "Koreys tili", "Xitoy tili", "Yapon tili", "Arab tili", "Turk tili", "Boshqa"
  certificateType: string; // Masalan: "IELTS", "TOEFL iBT", "CEFR / Milliy sertifikat", "Cambridge", "PTE", "Goethe-Zertifikat", "TestDaF", "DELF / DALF", "TCF", "TOPIK", "HSK", "JLPT", "TRKI / Milliy", "Boshqa"
  level: string; // Masalan: "A1", "A2", "B1", "B2", "C1", "C2"
  score?: string; // Masalan: "7.5", "95", "Level 4", "70 ball"
  certificateNumber: string; // Seriya va raqami
  issueDate: string; // Berilgan sana
  expiryDate?: string; // Amal qilish muddati (yoki "Muddatsiz")
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  fileType?: string;
  storagePath?: string;
  fileDataUrl?: string;
  status: 'Kutilmoqda' | 'Tasdiqlangan' | 'Rad etilgan';
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
  updatedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewNotes?: string;
}

export type DayOfWeek = 'Dushanba' | 'Seshanba' | 'Chorshanba' | 'Payshanba' | 'Juma' | 'Shanba';

export type ClubCategory =
  | 'Tabiiy fanlar'
  | 'Kimyo va Biotexnologiya'
  | 'Oziq-ovqat va Texnologiya'
  | 'Muhandislik va Mexanika'
  | 'Iqtisodiyot va Biznes'
  | 'IT va Dasturlash'
  | 'Tillar'
  | 'Sport'
  | 'Boshqa';

export type KafedraName =
  | 'Energetika va atrof-muhit muhandisligi'
  | 'Oziq-ovqat texnologiyalari'
  | 'Avtomatika va texnologik jarayonlar'
  | 'Iqtisodiyot va ijtimoiy fanlar'
  | 'Raqamli texnologiyalar'
  | 'Kimyo muhandisligi va neft-gaz kimyosi';

export interface ClubScheduleSlot {
  dayOfWeek: DayOfWeek;
  startTime: string; // Masalan: "14:00"
  endTime?: string; // Masalan: "15:30"
  room: string; // Masalan: "114-xona"
  frequency?: string; // Masalan: "haftalik"
  notes?: string;
}

export interface ClubItem {
  id: string;
  orderNumber?: number; // 1 dan 43 gacha
  name: string; // Masalan: "Yosh biologlar"
  category: ClubCategory;
  department?: string; // Kafedra nomi
  academicYear: string; // "2026/2027"
  description?: string;
  supervisorName: string; // Masalan: "U. G‘ofurova"
  supervisorPhone?: string;
  supervisorId?: string;
  location: string; // Masalan: "114-xona", "Texnopark", "Sport zali"
  building?: string;
  room?: string;
  scheduleDescription: string; // Masalan: "Seshanba, 14:00 (haftalik)"
  slots: ClubScheduleSlot[];
  capacity?: number;
  enrolledStudentsCount: number;
  enrolledStudentIds?: string[];
  status: 'Faol' | 'Rejalashtirilgan' | 'Tugatilgan';
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface ClubEnrollment {
  id: string;
  clubId: string;
  clubName: string;
  studentId: string;
  studentName: string;
  studentPhone?: string;
  studentGroup?: string;
  studentFaculty?: string;
  studentCourse?: number;
  enrolledAt: string;
  status: 'Faol' | 'Kutilmoqda' | 'Bekor qilingan';
}

export type OlympiadQuestionType = 'choice' | 'short_answer';
export type OlympiadAnswerValue = number | string;

export interface OlympiadQuestion {
  id: string;
  questionType?: OlympiadQuestionType;
  text: string;
  formula?: string;
  imageUrl?: string;
  options: string[];
  correctIndex: number; // Server & Admin only; stripped before sending to students
  acceptedAnswers?: string[]; // Server & Admin only for short_answer
  numericTolerance?: number; // Optional ± tolerance for numeric answers
  caseSensitive?: boolean;
  answerPlaceholder?: string;
  points: number;
  explanation?: string;
}

export interface OlympiadPublicQuestion {
  id: string;
  questionType?: OlympiadQuestionType;
  text: string;
  formula?: string;
  imageUrl?: string;
  options: Array<{ origIndex: number; text: string }>;
  answerPlaceholder?: string;
  points: number;
}

export interface OlympiadReviewItem {
  questionId: string;
  questionType?: OlympiadQuestionType;
  text: string;
  formula?: string;
  options: string[];
  selectedIndex: number | null;
  correctIndex: number;
  selectedText?: string | null;
  acceptedAnswers?: string[];
  isCorrect: boolean;
  pointsEarned: number;
  maxPoints: number;
  explanation?: string;
}

export interface OlympiadTest {
  id: string;
  title: string;
  subject: string;
  description: string;
  mode: 'official' | 'practice';
  status: 'Qoralama' | 'Faol' | 'Yakunlangan';
  stage?: 1 | 2;
  parentOlympiadId?: string;
  parentOlympiadTitle?: string;
  qualifiedStudentIds?: string[];
  eventId?: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  maxAttempts: number;
  passingScorePercent: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  showResultAfterSubmit: boolean;
  showCorrectAnswersAfterEnd: boolean;
  antiCheatEnabled: boolean;
  maxTabSwitches: number;
  requireFullscreen: boolean;
  eligibleDirections?: string[];
  eligibleCourses?: number[];
  questionCount: number;
  totalPoints: number;
  questionsDriveFileId?: string;
  questionsDriveUrl?: string;
  encryptedBank?: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export interface OlympiadAttempt {
  id: string;
  olympiadId: string;
  olympiadTitle: string;
  studentId: string;
  studentName: string;
  studentPhone?: string;
  studentGroup?: string;
  studentFaculty?: string;
  studentCourse?: number;
  supervisorId?: string;
  attemptNumber: number;
  startedAt: string;
  submittedAt: string;
  timeSpentSeconds: number;
  score: number;
  totalPoints: number;
  percentage: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  tabSwitchCount: number;
  fullscreenExitCount: number;
  flaggedForCheating: boolean;
  cheatingReasons?: string[];
  status: 'Yakunlangan' | 'Bekor qilingan';
  answers: Record<string, OlympiadAnswerValue>;
  awardedRank?: number;
  certificateId?: string;
  certificateNumber?: string;
  updatedAt?: string;
  isDeleted?: boolean;
}

export interface ScholarshipProgram {
  id: string;
  title: string;
  organization: string;
  category: 'Nomdor stipendiya' | 'Davlat stipendiyasi' | 'Rektor stipendiyasi' | 'Ilmiy grant' | 'Boshqa';
  amountOrBenefit: string;
  description: string;
  requirements?: string;
  deadline: string;
  eligibleCourses?: number[];
  eligibleDirections?: string[];
  maxQuota?: number;
  status: 'Faol' | 'Yakunlangan' | 'Qoralama';
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export interface ScholarshipApplication {
  id: string;
  scholarshipId: string;
  scholarshipTitle: string;
  studentId: string;
  studentUserId?: string;
  studentName: string;
  studentPhone?: string;
  studentCourse?: number;
  studentGroup?: string;
  studentFaculty?: string;
  gpa?: string;
  motivationText: string;
  achievementsSummary?: string;
  projectsCount?: number;
  achievementsCount?: number;
  certificatesCount?: number;
  languageCertificatesCount?: number;
  fileUrl?: string;
  fileName?: string;
  fileSize?: number;
  storagePath?: string;
  status: 'Kutilmoqda' | 'Ko‘rib chiqilmoqda' | 'Tasdiqlangan' | 'Rad etilgan';
  commissionScore?: number;
  reviewNotes?: string;
  reviewedBy?: string;
  reviewedByName?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt?: string;
  isDeleted?: boolean;
}

export interface PollOption {
  id: string;
  label: string;
  votes: number;
}

export interface PollItem {
  id: string;
  title: string;
  description?: string;
  targetAudience: 'Barchaga' | 'Talabalar' | 'Ilmiy rahbarlar' | 'Ommaviy';
  allowMultiple: boolean;
  status: 'Faol' | 'Yakunlangan' | 'Qoralama';
  closesAt?: string;
  options: PollOption[];
  totalVotes: number;
  voterVotes?: Record<string, string[]>;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt?: string;
  isDeleted?: boolean;
  deletedAt?: string;
  deletedBy?: string;
}

export interface SiteFooterSettings {
  id?: string;
  organizationName: string;
  departmentName?: string;
  platformDescription?: string;
  authorName: string;
  authorTitle: string;
  authorBio?: string;
  authorPhotoUrl?: string;
  showAuthorCard?: boolean;
  phone?: string;
  telegramUrl?: string;
  email?: string;
  websiteUrl?: string;
  address?: string;
  workHours?: string;
  copyrightText?: string;
  updatedAt?: string;
  updatedBy?: string;
  updatedById?: string;
}
