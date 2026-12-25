import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  ChevronRight,
  Clock,
  ExternalLink,
  MapPin,
  Rocket,
  Users,
} from 'lucide-react';
import startupHubImg from '../../assets/images/startup_innovation_hub_1797682824931.jpg';
import labTechImg from '../../assets/images/olympiad_lab_tech_1797682823655.jpg';
import type {
  Achievement,
  CertificateItem,
  ClubItem,
  ProjectOrStartup,
  ScholarshipProgram,
  StudentProfile,
  SupervisorProfile,
  UserAccount,
} from '../../types';
import { DIRECTIONS, canonicalizeDirection } from '../../constants/directions';
import { buildEntitySlug } from '../../lib/shareUtils';
import { AnimatedReveal, useInViewOnce } from './HomeMotion';

/* -------------------------------------------------------------------------- */
/* 1. Projects, Startups & Clubs Preview (shown directly on Home tab)         */
/* -------------------------------------------------------------------------- */
interface ProjectsClubsPreviewProps {
  projects: ProjectOrStartup[];
  clubs: ClubItem[];
  onOpenProjectDetail: (project: ProjectOrStartup) => void;
  onViewAllProjects: () => void;
  onViewAllClubs: () => void;
}

export const ProjectsClubsPreviewSection: React.FC<ProjectsClubsPreviewProps> = ({
  projects,
  clubs,
  onOpenProjectDetail,
  onViewAllProjects,
  onViewAllClubs,
}) => {
  const [startupImgFailed, setStartupImgFailed] = useState(false);
  const [labImgFailed, setLabImgFailed] = useState(false);

  const approvedProjects = useMemo(
    () =>
      projects
        .filter(p => !p.isDeleted && p.status === 'Tasdiqlangan')
        .slice(0, 6),
    [projects]
  );

  const activeClubs = useMemo(
    () =>
      clubs
        .filter(c => !c.isDeleted && c.status !== 'Tugatilgan')
        .sort((a, b) => (b.enrolledStudentsCount || 0) - (a.enrolledStudentsCount || 0))
        .slice(0, 4),
    [clubs]
  );

  return (
    <div className="space-y-14">
      {/* Startaplar va Loyihalar Preview */}
      <AnimatedReveal>
        <section id="loyihalar-preview" className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                Talabalar loyihalari va startaplari
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 mt-1">
                Tasdiqlangan amaliy ishlanmalar, ilmiy tadqiqotlar va startap tashabbuslari
              </p>
            </div>
            <button
              type="button"
              onClick={onViewAllProjects}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-blue-900 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
            >
              <span>Barchasini ko‘rish</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {approvedProjects.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {approvedProjects.map(proj => {
                const isStartup = proj.type === 'startap';
                const coverImg = isStartup ? startupHubImg : labTechImg;
                const coverFailed = isStartup ? startupImgFailed : labImgFailed;
                return (
                  <article
                    key={proj.id}
                    onClick={() => onOpenProjectDetail(proj)}
                    className="home-card-lift bg-white rounded-2xl border border-slate-200/90 overflow-hidden hover:border-blue-300 flex flex-col justify-between cursor-pointer group"
                  >
                    <div>
                      <div className="relative h-40 bg-slate-100 overflow-hidden">
                        {!coverFailed ? (
                          <img
                            src={coverImg}
                            alt={proj.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              isStartup ? setStartupImgFailed(true) : setLabImgFailed(true)
                            }
                            className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-blue-50 to-slate-100 flex items-center justify-center">
                            <Rocket className="w-8 h-8 text-blue-900/35" />
                          </div>
                        )}
                      </div>

                      <div className="p-5 space-y-2.5">
                        <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
                          <span className="font-semibold text-blue-900 shrink-0">
                            {isStartup ? 'Startap ishlanma' : 'Ilmiy loyiha'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{proj.field || 'TKTI Yangiyer filiali'}</span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 group-hover:text-blue-900 transition-colors leading-snug line-clamp-2">
                          {proj.title}
                        </h3>
                        <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                          {proj.description}
                        </p>
                      </div>
                    </div>

                    <div className="px-5 py-3.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="truncate font-medium text-slate-700">
                        {proj.authorNames || proj.studentName}
                      </span>
                      <span className="inline-flex items-center gap-1 text-blue-900 font-semibold whitespace-nowrap shrink-0">
                        <span>Batafsil</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500">
              <Rocket className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700">
                Tasdiqlangan loyihalar tez orada bu yerda namoyish etiladi
              </p>
            </div>
          )}
        </section>
      </AnimatedReveal>

      {/* Ommabop To'garaklar Preview */}
      {activeClubs.length > 0 && (
        <AnimatedReveal delayMs={60}>
          <section id="togaraklar-preview" className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                  Ommabop fan to‘garaklari
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">
                  Kafedralar kesimidagi faol to‘garaklar va ularning haftalik jadvali
                </p>
              </div>
              <button
                type="button"
                onClick={onViewAllClubs}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-blue-900 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                <span>To‘liq jadval ({clubs.filter(c => !c.isDeleted).length})</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {activeClubs.map(club => (
                <button
                  key={club.id}
                  type="button"
                  onClick={onViewAllClubs}
                  className="home-card-lift text-left bg-white rounded-2xl border border-slate-200/90 hover:border-blue-300 p-5 flex flex-col justify-between gap-4 cursor-pointer"
                >
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-blue-900 truncate">
                      {club.category}
                    </p>
                    <h3 className="text-base font-bold text-slate-900 leading-snug line-clamp-2">
                      {club.name}
                    </h3>
                    <p className="text-xs text-slate-500 truncate">
                      Rahbar: <span className="font-medium text-slate-700">{club.supervisorName}</span>
                    </p>
                  </div>

                  <div className="space-y-1.5 pt-3 border-t border-slate-100 text-xs text-slate-600">
                    <div className="flex items-center gap-1.5 truncate">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{club.scheduleDescription}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 truncate">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{club.location}</span>
                      </span>
                      <span className="font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                        {club.enrolledStudentsCount || 0} a’zo
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </AnimatedReveal>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Scholarships & Grants Spotlight Section (Light palette)                 */
/* -------------------------------------------------------------------------- */
interface ScholarshipsPreviewProps {
  scholarships: ScholarshipProgram[];
  currentUser: UserAccount | null;
  onOpenScholarships: () => void;
  onOpenScholarshipDetail?: (scholarship: ScholarshipProgram) => void;
}

const DEFAULT_SCHOLARSHIP_TRACKS = [
  {
    title: 'O‘zbekiston Respublikasi Prezidenti davlat stipendiyasi',
    category: 'Davlat stipendiyasi',
    note: 'A’lo o‘qish, ilmiy maqola va xorijiy til sertifikatiga ega yetakchi talabalar uchun.',
  },
  {
    title: 'Beruniy va Navoiy nomli davlat stipendiyalari',
    category: 'Nomdor stipendiya',
    note: 'Texnika va muhandislik yo‘nalishlarida yuqori akademik natija ko‘rsatgan talabalar uchun.',
  },
  {
    title: 'Rektor stipendiyasi va ichki ilmiy grantlar',
    category: 'Filial tashabbusi',
    note: 'Faol startap, innovatsion loyiha va olimpiada g‘oliblarini qo‘llab-quvvatlash dasturi.',
  },
];

export const ScholarshipsPreviewSection: React.FC<ScholarshipsPreviewProps> = ({
  scholarships,
  currentUser,
  onOpenScholarships,
  onOpenScholarshipDetail,
}) => {
  const activePrograms = useMemo(
    () =>
      scholarships
        .filter(s => !s.isDeleted && s.status === 'Faol')
        .sort((a, b) => (a.deadline || '').localeCompare(b.deadline || ''))
        .slice(0, 4),
    [scholarships]
  );

  return (
    <AnimatedReveal>
      <section
        id="stipendiyalar"
        className="bg-gradient-to-br from-blue-50/75 via-white to-amber-50/45 text-slate-900 border border-slate-200/90 rounded-3xl p-6 sm:p-8 lg:p-10 space-y-6 scroll-mt-20"
      >
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200/80 pb-5">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-blue-900">
              Qo‘llab-quvvatlash dasturlari
            </p>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Stipendiyalar va ilmiy grantlar
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
              Nomdor stipendiyalar va tanlovlarda qatnashing, portfoliongiz orqali elektron ariza topshiring
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenScholarships}
            className="min-h-[42px] px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white font-bold text-xs sm:text-sm transition-colors inline-flex items-center gap-2 cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
          >
            <span>{currentUser ? 'Arizalar bo‘limiga o‘tish' : 'Kirish va ariza topshirish'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {activePrograms.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activePrograms.map(prog => {
              const progHref = `/stipendiya/${buildEntitySlug(prog.title, prog.id)}`;
              return (
              <div
                key={prog.id}
                className="home-card-lift rounded-2xl bg-white border border-slate-200/90 hover:border-blue-300 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-amber-800">{prog.category}</span>
                    {prog.deadline && (
                      <span className="font-mono tabular-nums inline-flex items-center gap-1 whitespace-nowrap">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        <span>Muddat: {prog.deadline}</span>
                      </span>
                    )}
                  </div>

                  <h3 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
                    <a
                      href={progHref}
                      onClick={e => {
                        e.preventDefault();
                        if (onOpenScholarshipDetail) onOpenScholarshipDetail(prog);
                        else onOpenScholarships();
                      }}
                      className="hover:text-blue-900 transition-colors"
                    >
                      {prog.title}
                    </a>
                  </h3>

                  {prog.amountOrBenefit && (
                    <p className="text-xs font-semibold text-emerald-700">
                      Imtiyoz / rag‘bat: {prog.amountOrBenefit}
                    </p>
                  )}

                  <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                    {prog.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-500 truncate">
                    {prog.organization || 'TKTI Yangiyer filiali'}
                  </span>
                  <a
                    href={progHref}
                    onClick={e => {
                      e.preventDefault();
                      if (onOpenScholarshipDetail) onOpenScholarshipDetail(prog);
                      else onOpenScholarships();
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-bold transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Batafsil</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {DEFAULT_SCHOLARSHIP_TRACKS.map(track => (
              <div
                key={track.title}
                className="home-card-lift rounded-2xl bg-white border border-slate-200/90 p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-amber-800">{track.category}</p>
                  <h3 className="text-base font-bold text-slate-900 leading-snug">
                    {track.title}
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{track.note}</p>
                </div>
                <p className="text-xs font-medium text-slate-500 pt-3 border-t border-slate-100">
                  Yangi qabul e’lon qilinishi kutilmoqda
                </p>
              </div>
            ))}
          </div>
        )}
      </section>
    </AnimatedReveal>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. 4-Step Editorial Roadmap ("Qanday boshlash kerak?")                     */
/* -------------------------------------------------------------------------- */
interface RoadmapSectionProps {
  currentUser: UserAccount | null;
  onOpenRegister: () => void;
  onOpenLogin: () => void;
  onViewClubs: () => void;
}

export const RoadmapSection: React.FC<RoadmapSectionProps> = ({
  currentUser,
  onOpenRegister,
  onOpenLogin,
  onViewClubs,
}) => {
  const steps = [
    {
      num: '01',
      title: 'Ro‘yxatdan o‘ting',
      desc: 'Talaba sifatida shaxsiy kabinetingizni oching va yo‘nalishingizni kiriting.',
    },
    {
      num: '02',
      title: 'Ilmiy rahbar tanlang',
      desc: 'Kafedra professor-o‘qituvchisi va mos fan to‘garagiga qo‘shiling.',
    },
    {
      num: '03',
      title: 'Loyiha va yutuqlarni yuklang',
      desc: 'Maqola, startap, diplom va til sertifikatlaringizni bitta portfolioga jamlang.',
    },
    {
      num: '04',
      title: 'Reyting va stipendiya oling',
      desc: 'Tasdiqlangan natijalaringiz bilan Top-3 ro‘yxati va stipendiyalarga da’vo qiling.',
    },
  ];

  return (
    <AnimatedReveal>
      <section id="yol-xaritasi" className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Qanday boshlash kerak?
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              G‘oyadan rasmiy sertifikat va nomdor stipendiyagacha bo‘lgan 4 oddiy qadam
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={currentUser ? onViewClubs : onOpenRegister}
              className="px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {currentUser ? 'To‘garaklarni ko‘rish' : 'Hoziroq boshlash'}
            </button>
            {!currentUser && (
              <button
                type="button"
                onClick={onOpenLogin}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                Kirish
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 rounded-2xl overflow-hidden border border-slate-200">
          {steps.map(step => (
            <div
              key={step.num}
              className="bg-white hover:bg-slate-50/70 transition-colors p-6 space-y-3 flex flex-col justify-between"
            >
              <div className="space-y-2.5">
                <span className="font-mono text-sm font-bold text-blue-900 tabular-nums">
                  {step.num}.
                </span>
                <h3 className="text-base font-bold text-slate-900 leading-snug">
                  {step.title}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  {step.desc}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </AnimatedReveal>
  );
};

/* -------------------------------------------------------------------------- */
/* 4. Mentors (Supervisors) Spotlight & Direction Leaderboard                 */
/* -------------------------------------------------------------------------- */
interface MentorsAndDirectionsProps {
  supervisors: SupervisorProfile[];
  students: StudentProfile[];
  projects: ProjectOrStartup[];
  achievements: Achievement[];
  certificates: CertificateItem[];
  onSelectDirection?: (direction: string) => void;
  onViewAllDirections: () => void;
}

export const MentorsAndDirectionsSection: React.FC<MentorsAndDirectionsProps> = ({
  supervisors,
  students,
  projects,
  achievements,
  certificates,
  onSelectDirection,
  onViewAllDirections,
}) => {
  const { ref: rankRef, inView: rankInView } = useInViewOnce<HTMLDivElement>(0.12);

  const topMentors = useMemo(() => {
    return supervisors
      .filter(s => !s.isDeleted)
      .map(sup => {
        const studentCount = students.filter(
          st => !st.isDeleted && st.supervisorId === sup.id
        ).length;
        const projectCount = projects.filter(
          p => !p.isDeleted && p.status === 'Tasdiqlangan' && p.supervisorId === sup.id
        ).length;
        return {
          ...sup,
          studentCount,
          projectCount,
          score: studentCount * 2 + projectCount * 3,
        };
      })
      .sort((a, b) => b.score - a.score || b.studentCount - a.studentCount)
      .slice(0, 5);
  }, [supervisors, students, projects]);

  const directionRanking = useMemo(() => {
    const map = new Map<
      string,
      { name: string; students: number; projects: number; achievements: number; total: number }
    >();

    for (const dir of DIRECTIONS) {
      map.set(dir, { name: dir, students: 0, projects: 0, achievements: 0, total: 0 });
    }

    const studentDirMap = new Map<string, string>();
    for (const st of students) {
      if (st.isDeleted) continue;
      const canon = canonicalizeDirection(st.facultyOrField);
      studentDirMap.set(st.id, canon);
      const entry = map.get(canon);
      if (entry) entry.students += 1;
    }

    for (const p of projects) {
      if (p.isDeleted || p.status !== 'Tasdiqlangan') continue;
      const canon = canonicalizeDirection(p.field);
      const entry = map.get(canon);
      if (entry) entry.projects += 1;
    }

    for (const a of achievements) {
      if (a.isDeleted || a.status !== 'Tasdiqlangan') continue;
      const canon = studentDirMap.get(a.studentId);
      if (canon) {
        const entry = map.get(canon);
        if (entry) entry.achievements += 1;
      }
    }

    for (const c of certificates) {
      if (c.isDeleted) continue;
      const canon = c.studentDirection
        ? canonicalizeDirection(c.studentDirection)
        : studentDirMap.get(c.studentId);
      if (canon) {
        const entry = map.get(canon);
        if (entry) entry.total += 1;
      }
    }

    const list = Array.from(map.values()).map(item => ({
      ...item,
      total: item.total + item.students + item.projects * 3 + item.achievements * 2,
    }));

    return list
      .sort((a, b) => b.total - a.total || b.students - a.students)
      .slice(0, 7);
  }, [students, projects, achievements, certificates]);

  const maxTotal = Math.max(1, ...directionRanking.map(d => d.total));

  return (
    <AnimatedReveal>
      <section
        id="rahbarlar-reyting"
        className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
      >
        {/* Left: Top Supervisors / Mentors */}
        <div className="lg:col-span-5 bg-white rounded-3xl border border-slate-200/90 p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                Ilmiy rahbarlar
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Eng ko‘p iqtidorli talaba va loyihalarga rahbarlik qilayotgan ustozlar
              </p>
            </div>

            {topMentors.length > 0 ? (
              <ul className="divide-y divide-slate-100">
                {topMentors.map(sup => {
                  const avatar = sup.avatarUrl || sup.photoURL;
                  const initials = (sup.fullName || 'R')
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map(w => w.charAt(0).toUpperCase())
                    .join('');

                  return (
                    <li key={sup.id} className="py-3.5 first:pt-1 last:pb-1 flex items-center gap-3.5">
                      <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-900 border border-blue-200/70 font-bold text-sm flex items-center justify-center shrink-0 overflow-hidden">
                        {avatar ? (
                          <img
                            src={avatar}
                            alt={sup.fullName}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          initials
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {sup.fullName}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {sup.academicDegree || sup.position || 'Ilmiy rahbar'}
                          {sup.department ? ` · ${sup.department}` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0 text-xs tabular-nums">
                        <p className="font-mono font-bold text-slate-900">
                          {sup.studentCount} talaba
                        </p>
                        <p className="text-slate-500">
                          {sup.projectCount} loyiha
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="py-8 text-center text-slate-500 text-xs">
                <Users className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                <p>Ilmiy rahbarlar ro‘yxati shakllantirilmoqda</p>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between">
            <span>Jami ilmiy rahbarlar</span>
            <span className="font-mono font-bold text-slate-900 tabular-nums">
              {supervisors.filter(s => !s.isDeleted).length} nafar
            </span>
          </div>
        </div>

        {/* Right: Direction Activity Leaderboard with animated bars */}
        <div
          ref={rankRef}
          className="lg:col-span-7 bg-white rounded-3xl border border-slate-200/90 p-6 flex flex-col justify-between space-y-5"
        >
          <div className="space-y-4">
            <div className="border-b border-slate-100 pb-3 flex items-end justify-between gap-3">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                  Faol ta’lim yo‘nalishlari reytingi
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Talabalar, tasdiqlangan loyihalar, yutuqlar va sertifikatlar bo‘yicha jonli jadval
                </p>
              </div>
              <button
                type="button"
                onClick={onViewAllDirections}
                className="text-xs font-semibold text-blue-900 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                18 ta yo‘nalish
              </button>
            </div>

            <div className="space-y-3">
              {directionRanking.map((dir, index) => {
                const ratio = dir.total > 0 ? Math.max(0.05, dir.total / maxTotal) : 0;
                return (
                  <button
                    key={dir.name}
                    type="button"
                    onClick={() => onSelectDirection?.(dir.name)}
                    className="w-full text-left group cursor-pointer space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-3 text-xs sm:text-sm">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-xs font-bold text-slate-400 w-5 tabular-nums shrink-0">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span className="font-semibold text-slate-900 group-hover:text-blue-900 transition-colors truncate">
                          {dir.name}
                        </span>
                      </div>
                      <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
                        {dir.students} t · {dir.projects} l · {dir.achievements} y
                      </span>
                    </div>
                    <div className="pl-7">
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`home-bar-fill h-full rounded-full ${
                            index === 0
                              ? 'bg-blue-900'
                              : index === 1
                              ? 'bg-blue-700'
                              : 'bg-sky-500/75 group-hover:bg-blue-600'
                          }`}
                          style={{
                            transform: `scaleX(${rankInView ? ratio : 0})`,
                            transitionDelay: `${index * 65}ms`,
                          }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Belgi: t — talaba, l — loyiha, y — yutuq</span>
            <button
              type="button"
              onClick={onViewAllDirections}
              className="inline-flex items-center gap-1 font-semibold text-blue-900 hover:underline cursor-pointer"
            >
              <span>Barcha yo‘nalishlarni ko‘rish</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>
    </AnimatedReveal>
  );
};

/* -------------------------------------------------------------------------- */
/* 5. Real Branch Photos Showcase (Strictly light palette)                    */
/* -------------------------------------------------------------------------- */
export const CampusShowcaseSection: React.FC = () => {
  const [facadeFailed, setFacadeFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  return (
    <AnimatedReveal>
      <section id="filial-hayoti" className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Filialimiz hayotidan
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">
              Toshkent kimyo-texnologiya instituti Yangiyer filiali — asosiy bino va tantanali tadbirlar
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
            Yangiyer sh., Tinchlik ko‘chasi, 1-uy
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {/* Main Entrance Facade Photo */}
          <figure className="home-card-lift lg:col-span-7 bg-white rounded-3xl border border-slate-200/90 overflow-hidden flex flex-col justify-between group">
            <div className="relative h-64 sm:h-80 lg:h-[340px] bg-slate-100 overflow-hidden">
              {!facadeFailed ? (
                <img
                  src="/assets/aistudio/image_22fe2b54.png"
                  alt="Toshkent kimyo-texnologiya instituti Yangiyer filiali asosiy binosi va kirish qismi"
                  referrerPolicy="no-referrer"
                  onError={() => setFacadeFailed(true)}
                  className="w-full h-full object-cover object-[center_35%] group-hover:scale-[1.03] transition-transform duration-500"
                />
              ) : (
                <div className="w-full h-full bg-slate-100 flex items-center justify-center text-slate-500 text-xs">
                  TKTI Yangiyer filiali asosiy binosi
                </div>
              )}
            </div>
            <figcaption className="p-4 sm:p-5 bg-white border-t border-slate-100">
              <p className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                Asosiy o‘quv binosi va talabalar hayoti
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Toshkent kimyo-texnologiya instituti Yangiyer filiali
              </p>
            </figcaption>
          </figure>

          {/* Opening Ceremony Aerial Poster (Light crisp container, uncropped) */}
          <figure className="home-card-lift lg:col-span-5 bg-slate-50 rounded-3xl border border-slate-200/90 overflow-hidden flex flex-col justify-between">
            <div className="relative w-full h-64 sm:h-80 lg:h-[340px] flex items-center justify-center overflow-hidden p-3 bg-slate-50">
              {!posterFailed ? (
                <img
                  src="/assets/aistudio/image_984d314f.png"
                  alt="TKTI Yangiyer filiali yuqoridan ko‘rinishi va yangi o‘quv yili ochilish marosimi"
                  referrerPolicy="no-referrer"
                  onError={() => setPosterFailed(true)}
                  className="w-full h-full object-contain rounded-2xl"
                />
              ) : (
                <div className="text-slate-500 text-xs">
                  Yangi o‘quv yili ochilish marosimi
                </div>
              )}
            </div>
            <figcaption className="p-4 sm:p-5 bg-white border-t border-slate-100">
              <p className="text-sm font-bold text-slate-900 leading-snug">
                Yangi o‘quv yili ochilish marosimi
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Filial hududining umumiy ko‘rinishi · 7-sentabr, 08:00
              </p>
            </figcaption>
          </figure>
        </div>
      </section>
    </AnimatedReveal>
  );
};

/* -------------------------------------------------------------------------- */
/* 6. Useful External Links & Ecosystem Partners Strip                        */
/* -------------------------------------------------------------------------- */
const PARTNER_LINKS = [
  { name: 'HEMIS', desc: 'Oliy ta’lim boshqaruv tizimi', href: 'https://hemis.uz' },
  { name: 'my.edu.uz', desc: 'Davlat ta’lim xizmatlari', href: 'https://my.edu.uz' },
  { name: 'Yoshlar akademiyasi', desc: 'Ilm-fan va startap tanlovlari', href: 'https://ya.edu.uz' },
  { name: 'Yoshlar portali', desc: 'Grant va imkoniyatlar bazasi', href: 'https://yoshlarportali.uz' },
  { name: 'El-yurt umidi', desc: 'Xorijiy ta’lim stipendiyalari', href: 'https://eyuf.uz' },
  { name: 'TKTI Yangiyer', desc: 'Filial rasmiy veb-sayti', href: 'https://ticty.uz' },
  { name: 'Yosh olimlar', desc: 'Rasmiy Telegram kanal', href: 'https://t.me/yosh_olimlar_tktiyf' },
];

export const PartnersLinksStrip: React.FC = () => {
  return (
    <AnimatedReveal>
      <section id="foydali-havolalar" className="space-y-4">
        <div className="flex items-end justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900">
              Foydali havolalar va hamkor platformalar
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Talabalar va tadqiqotchilar uchun rasmiy ta’lim hamda grant resurslari
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
          {PARTNER_LINKS.map(link => (
            <a
              key={link.name}
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className="home-card-lift bg-white rounded-2xl border border-slate-200/90 hover:border-blue-300 p-3.5 flex flex-col justify-between gap-2 group"
            >
              <div className="flex items-start justify-between gap-1.5">
                <span className="text-xs font-bold text-slate-900 group-hover:text-blue-900 transition-colors leading-snug">
                  {link.name}
                </span>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-900 shrink-0" />
              </div>
              <span className="text-[11px] text-slate-500 leading-snug line-clamp-2">
                {link.desc}
              </span>
            </a>
          ))}
        </div>
      </section>
    </AnimatedReveal>
  );
};
