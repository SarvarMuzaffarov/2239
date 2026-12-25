import React, { useState } from 'react';
import { User } from 'lucide-react';
import { AnimatedReveal } from './HomeMotion';

interface LeadershipQuote {
  id: string;
  name: string;
  initials: string;
  role: string;
  credentials: string;
  quote: string;
  imageSrc: string;
  imageAlt: string;
}

const LEADERSHIP_QUOTES: LeadershipQuote[] = [
  {
    id: 'branch-director',
    name: 'Xakimov Zafar Tulyaganovich',
    initials: 'XZ',
    role: 'Toshkent kimyo-texnologiya instituti Yangiyer filiali direktori',
    credentials: 'Texnika fanlari doktori, professor',
    quote:
      'Bizning asosiy maqsadimiz – bilimli, tashabbuskor va mustaqil fikrlaydigan yoshlarni qo‘llab-quvvatlash, ularning salohiyatini ro‘yobga chiqarishdir.',
    imageSrc: '/assets/aistudio/IMG_2067_a87e5bf6.jpeg',
    imageAlt: 'Xakimov Zafar Tulyaganovich — TKTI Yangiyer filiali direktori',
  },
];

export const DirectorMessageSection: React.FC = () => {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const isSingle = LEADERSHIP_QUOTES.length === 1;

  return (
    <AnimatedReveal delayMs={70}>
      <section
        id="rahbariyat-murojaati"
        aria-label="Filial rahbariyati murojaati"
        className="scroll-mt-20"
      >
        <div
          className={
            isSingle
              ? 'space-y-4'
              : 'grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch'
          }
        >
          {LEADERSHIP_QUOTES.map(person => {
            const imgFailed = Boolean(failedImages[person.id]);

            return (
              <article
                key={person.id}
                className={`group relative overflow-hidden rounded-3xl border border-blue-200/80 bg-gradient-to-br from-white via-sky-50/55 to-blue-50/75 shadow-sm home-card-lift ${
                  isSingle
                    ? 'flex flex-col md:flex-row items-stretch'
                    : 'flex flex-col h-full'
                }`}
              >
                {/* Cohesive light architectural background pattern & drifting soft glows */}
                <div
                  className="director-dot-pattern absolute inset-0 opacity-70 pointer-events-none"
                  aria-hidden="true"
                />
                <div
                  className="director-ambient-drift absolute -top-20 right-[12%] w-72 h-72 rounded-full bg-sky-200/35 blur-3xl pointer-events-none"
                  aria-hidden="true"
                />
                <div
                  className="director-ambient-drift-reverse absolute -bottom-24 left-[8%] w-64 h-64 rounded-full bg-amber-200/25 blur-3xl pointer-events-none"
                  aria-hidden="true"
                />

                {/* Top delicate navy-to-gold hairline matching portal branding */}
                <div
                  className="absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r from-blue-900 via-sky-500 to-amber-400 opacity-85 pointer-events-none"
                  aria-hidden="true"
                />

                {/* Framed portrait stage */}
                <div
                  className={`relative z-10 flex items-center justify-center p-6 sm:p-7 lg:p-9 ${
                    isSingle
                      ? 'w-full md:w-[23rem] lg:w-[27rem] xl:w-[28rem] shrink-0'
                      : 'w-full'
                  }`}
                >
                  <div className="relative w-full max-w-[380px] md:max-w-none">
                    {/* Architectural offset corner brackets */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-2.5 -left-2.5 w-9 h-9 rounded-tl-xl border-t-2 border-l-2 border-blue-900/35 transition-transform duration-300 group-hover:-translate-x-1 group-hover:-translate-y-1"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-2.5 -right-2.5 w-9 h-9 rounded-br-xl border-b-2 border-r-2 border-amber-500/60 transition-transform duration-300 group-hover:translate-x-1 group-hover:translate-y-1"
                    />

                    {/* Gallery mat frame with hover sheen sweep matching Top-3 cards */}
                    <div className="home-podium-card relative rounded-2xl bg-white p-2 border border-slate-200/90 shadow-lg ring-1 ring-blue-900/5">
                      <div className="relative rounded-xl overflow-hidden bg-slate-100 aspect-[4/3]">
                        {!imgFailed ? (
                          <img
                            src={person.imageSrc}
                            alt={person.imageAlt}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImages(prev => ({
                                ...prev,
                                [person.id]: true,
                              }))
                            }
                            className="w-full h-full object-cover object-[50%_12%] block director-portrait-breathe"
                          />
                        ) : (
                          <div className="w-full h-full min-h-[220px] flex flex-col items-center justify-center bg-slate-100 text-slate-500 p-6 text-center">
                            <div className="w-16 h-16 rounded-full bg-white border border-slate-200 flex items-center justify-center mb-3 text-blue-900 font-bold text-lg">
                              {person.initials || <User className="w-7 h-7" />}
                            </div>
                            <p className="text-sm font-semibold text-slate-700">
                              {person.name}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {person.role}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Editorial quote & attribution */}
                <div
                  className={`relative z-10 flex flex-col justify-between min-w-0 flex-1 ${
                    isSingle
                      ? 'px-6 pb-7 pt-1 sm:px-8 sm:pb-9 md:py-9 md:pr-10 md:pl-2 lg:py-11 lg:pr-12'
                      : 'px-6 pb-7 pt-1 sm:px-7'
                  }`}
                >
                  {/* Decorative oversized opening quotation mark */}
                  <span
                    aria-hidden="true"
                    className="pointer-events-none select-none font-serif text-[7rem] sm:text-[8.5rem] leading-none text-blue-900/[0.08] absolute -top-2 left-3 md:-left-2"
                  >
                    “
                  </span>

                  <div className="relative my-auto space-y-5 py-2">
                    <div
                      aria-hidden="true"
                      className="director-rule-reveal h-1 w-14 rounded-full bg-gradient-to-r from-blue-900 via-sky-500 to-amber-400"
                    />

                    <blockquote
                      className={`font-semibold text-slate-900 leading-[1.6] tracking-[-0.01em] max-w-3xl ${
                        isSingle
                          ? 'text-lg sm:text-xl lg:text-[1.42rem]'
                          : 'text-base sm:text-lg'
                      }`}
                    >
                      «{person.quote}»
                    </blockquote>
                  </div>

                  <footer className="relative border-t border-blue-200/75 pt-4 mt-6 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                    <div>
                      <p className="text-base sm:text-lg font-extrabold text-blue-950 tracking-tight">
                        {person.name}
                      </p>
                      <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-snug">
                        {person.role}
                        <span className="mx-2 text-blue-400 font-bold" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-medium text-slate-700">
                          {person.credentials}
                        </span>
                      </p>
                    </div>
                  </footer>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </AnimatedReveal>
  );
};
