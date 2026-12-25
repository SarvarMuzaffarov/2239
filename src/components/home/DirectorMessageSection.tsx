import React, { useState } from 'react';
import { User } from 'lucide-react';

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
      '«Bizning asosiy maqsadimiz – bilimli, tashabbuskor va mustaqil fikrlaydigan yoshlarni qo‘llab-quvvatlash, ularning salohiyatini ro‘yobga chiqarishdir».',
    imageSrc: '/assets/aistudio/IMG_2067_a87e5bf6.jpeg',
    imageAlt: 'Xakimov Zafar Tulyaganovich — TKTI Yangiyer filiali direktori',
  },
];

export const DirectorMessageSection: React.FC = () => {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const isSingle = LEADERSHIP_QUOTES.length === 1;

  return (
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
              className={`bg-white rounded-2xl border border-slate-200/90 overflow-hidden ${
                isSingle
                  ? 'grid grid-cols-1 md:grid-cols-12 items-stretch'
                  : 'flex flex-col h-full'
              }`}
            >
              {/* Official portrait */}
              <div
                className={`relative bg-slate-100 overflow-hidden ${
                  isSingle
                    ? 'md:col-span-5 aspect-[4/3] md:aspect-auto md:min-h-[300px]'
                    : 'aspect-[4/3] w-full'
                }`}
              >
                {!imgFailed ? (
                  <img
                    src={person.imageSrc}
                    alt={person.imageAlt}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages(prev => ({ ...prev, [person.id]: true }))
                    }
                    className="w-full h-full object-cover object-[50%_18%] block"
                  />
                ) : (
                  <div className="w-full h-full min-h-[220px] flex flex-col items-center justify-center bg-slate-100 text-slate-500 p-6 text-center">
                    <div className="w-16 h-16 rounded-full bg-white border border-slate-200 flex items-center justify-center mb-3 text-blue-900 font-bold text-lg">
                      {person.initials || <User className="w-7 h-7" />}
                    </div>
                    <p className="text-sm font-semibold text-slate-700">{person.name}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{person.role}</p>
                  </div>
                )}
              </div>

              {/* Editorial quote & attribution */}
              <div
                className={`flex flex-col justify-between bg-white ${
                  isSingle
                    ? 'md:col-span-7 p-6 sm:p-8 lg:p-10'
                    : 'p-6 sm:p-7 flex-1'
                }`}
              >
                <div className="my-auto py-2">
                  <blockquote
                    className={`font-medium text-slate-900 leading-relaxed max-w-2xl ${
                      isSingle
                        ? 'text-lg sm:text-xl lg:text-[22px]'
                        : 'text-base sm:text-lg'
                    }`}
                  >
                    {person.quote}
                  </blockquote>
                </div>

                <footer className="border-t border-slate-200/80 pt-4 mt-6">
                  <p className="text-base font-bold text-slate-900">
                    {person.name}
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-snug">
                    {person.role}
                    <span className="mx-1.5 text-slate-400" aria-hidden="true">
                      ·
                    </span>
                    {person.credentials}
                  </p>
                </footer>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
