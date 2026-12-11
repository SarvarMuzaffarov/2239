import React, { useState, useMemo } from 'react';
import {
  Vote,
  Plus,
  Trash2,
  CheckCircle2,
  Lock,
  Unlock,
  Loader2,
  X,
  Clock,
  Users,
} from 'lucide-react';
import { EmptyState } from '../EmptyState';
import { hasPermission } from '../../lib/permissions';
import {
  createPoll,
  updatePoll,
  deletePoll,
  castPollVote,
} from '../../services/firestoreService';
import type { PollItem, PollOption, UserAccount } from '../../types';

interface PollsSectionProps {
  currentUser: UserAccount | null;
  polls: PollItem[];
  isPublicContext?: boolean;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
  onConfirmModal?: (options: {
    title: string;
    message: string;
    confirmText?: string;
    isDestructive?: boolean;
    onConfirm: () => Promise<void>;
  }) => void;
}

function getPublicVoterKey(): string {
  try {
    const key = 'iqtidor_public_voter_id_v1';
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const generated = `guest_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `guest_session`;
  }
}

export const PollsSection: React.FC<PollsSectionProps> = ({
  currentUser,
  polls = [],
  isPublicContext = false,
  onNotify,
  onConfirmModal,
}) => {
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'superAdmin';
  const canCreate = Boolean(currentUser && isAdmin && hasPermission(currentUser, 'polls', 'create'));
  const canEdit = Boolean(currentUser && isAdmin && hasPermission(currentUser, 'polls', 'edit'));
  const canDelete = Boolean(currentUser && isAdmin && hasPermission(currentUser, 'polls', 'delete'));

  const voterKey = currentUser?.id || getPublicVoterKey();

  const [selectedChoices, setSelectedChoices] = useState<Record<string, string[]>>({});
  const [votingPollId, setVotingPollId] = useState<string | null>(null);

  // Create Poll Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetAudience, setTargetAudience] = useState<PollItem['targetAudience']>('Barchaga');
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [closesAt, setClosesAt] = useState('');
  const [optionTexts, setOptionTexts] = useState<string[]>(['', '']);
  const [isCreating, setIsCreating] = useState(false);

  const visiblePolls = useMemo(() => {
    const role = currentUser?.role;
    return polls
      .filter(p => !p.isDeleted)
      .filter(p => {
        if (isPublicContext) return p.targetAudience === 'Ommaviy' && p.status === 'Faol';
        if (isAdmin) return true;
        if (role === 'student') {
          return p.targetAudience === 'Barchaga' || p.targetAudience === 'Talabalar' || p.targetAudience === 'Ommaviy';
        }
        if (role === 'supervisor') {
          return p.targetAudience === 'Barchaga' || p.targetAudience === 'Ilmiy rahbarlar' || p.targetAudience === 'Ommaviy';
        }
        return p.targetAudience === 'Ommaviy';
      });
  }, [polls, isPublicContext, isAdmin, currentUser?.role]);

  const handleToggleChoice = (poll: PollItem, optId: string) => {
    setSelectedChoices(prev => {
      const current = prev[poll.id] || [];
      if (poll.allowMultiple) {
        return {
          ...prev,
          [poll.id]: current.includes(optId) ? current.filter(x => x !== optId) : [...current, optId],
        };
      }
      return { ...prev, [poll.id]: [optId] };
    });
  };

  const handleVote = async (poll: PollItem) => {
    const chosen = selectedChoices[poll.id] || [];
    if (chosen.length === 0) {
      onNotify?.('error', 'Iltimos, kamida bitta javob variantini tanlang.');
      return;
    }

    setVotingPollId(poll.id);
    try {
      await castPollVote(poll.id, voterKey, chosen);
      try {
        localStorage.setItem(`poll_voted_${poll.id}`, JSON.stringify(chosen));
      } catch {}
      onNotify?.('success', 'Ovozingiz muvaffaqiyatli qabul qilindi!');
    } catch (err: any) {
      onNotify?.('error', err?.message || 'Ovoz berishda xatolik yuz berdi.');
    } finally {
      setVotingPollId(null);
    }
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser || !canCreate) return;
    const cleanOptions: PollOption[] = optionTexts
      .map(t => t.trim())
      .filter(Boolean)
      .map((label, idx) => ({
        id: `opt_${Date.now()}_${idx}`,
        label,
        votes: 0,
      }));

    if (!title.trim() || cleanOptions.length < 2) {
      onNotify?.('error', 'So‘rovnoma sarlavhasi va kamida 2 ta javob variantini kiriting.');
      return;
    }

    setIsCreating(true);
    try {
      await createPoll(
        {
          title: title.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          options: cleanOptions,
          allowMultiple,
          targetAudience,
          status: 'Faol',
          ...(closesAt ? { closesAt: new Date(closesAt).toISOString() } : {}),
          createdBy: currentUser.id,
          createdByName: currentUser.fullName,
        },
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role }
      );
      onNotify?.('success', 'So‘rovnoma muvaffaqiyatli e’lon qilindi!');
      setCreateOpen(false);
      setTitle('');
      setDescription('');
      setOptionTexts(['', '']);
      setAllowMultiple(false);
      setClosesAt('');
    } catch (err: any) {
      onNotify?.('error', err?.message || 'So‘rovnoma yaratishda xatolik.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleTogglePollStatus = async (poll: PollItem) => {
    if (!currentUser || !canEdit) return;
    const nextStatus = poll.status === 'Faol' ? 'Yakunlangan' : 'Faol';
    try {
      await updatePoll(
        poll.id,
        { status: nextStatus },
        { id: currentUser.id, fullName: currentUser.fullName, role: currentUser.role }
      );
      onNotify('info', `So‘rovnoma «${nextStatus}» holatiga o‘tkazildi.`);
    } catch (err: any) {
      onNotify?.('error', err?.message || 'Holatni o‘zgartirishda xatolik.');
    }
  };

  const handleDeletePoll = (poll: PollItem) => {
    if (!currentUser || !canDelete) return;
    const perform = async () => {
      try {
        await deletePoll(poll.id, {
          id: currentUser.id,
          fullName: currentUser.fullName,
          role: currentUser.role,
        });
        onNotify?.('success', 'So‘rovnoma o‘chirildi.');
      } catch (err: any) {
        onNotify?.('error', err?.message || 'O‘chirishda xatolik.');
      }
    };

    if (onConfirmModal) {
      onConfirmModal({
        title: 'So‘rovnomani o‘chirish',
        message: `«${poll.title}» so‘rovnomasini o‘chirishni tasdiqlaysizmi?`,
        confirmText: 'O‘chirish',
        isDestructive: true,
        onConfirm: perform,
      });
    } else {
      perform();
    }
  };

  if (isPublicContext && visiblePolls.length === 0) {
    return null;
  }

  return (
    <div className="space-y-5">
      {!isPublicContext && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">So‘rovnomalar va Ovoz berish</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Institut tadbirlari, loyihalar va ijtimoiy qarorlar yuzasidan tezkor ovoz berish tizimi.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Yangi so‘rovnoma</span>
            </button>
          )}
        </div>
      )}

      {visiblePolls.length === 0 ? (
        <EmptyState
          title="Hozircha so‘rovnomalar yo‘q"
          description={
            canCreate
              ? 'Birinchi so‘rovnomani yaratish uchun yuqoridagi «Yangi so‘rovnoma» tugmasini bosing.'
              : 'Hozirda faol ovoz berish jarayonlari mavjud emas.'
          }
          action={canCreate ? { label: 'Yangi so‘rovnoma yaratish', onClick: () => setCreateOpen(true) } : undefined}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {visiblePolls.map(poll => {
            const myServerVote = poll.voterVotes?.[voterKey];
            let myLocalVote: string[] | null = null;
            try {
              const raw = localStorage.getItem(`poll_voted_${poll.id}`);
              if (raw) myLocalVote = JSON.parse(raw);
            } catch {}

            const hasVoted = Boolean((myServerVote && myServerVote.length > 0) || (myLocalVote && myLocalVote.length > 0));
            const votedOptionSet = new Set(myServerVote || myLocalVote || []);
            const isExpired = Boolean(poll.closesAt && Date.parse(poll.closesAt) < Date.now());
            const isClosed = poll.status !== 'Faol' || isExpired;
            const showResults = hasVoted || isClosed || isAdmin;
            const totalVotes = Math.max(
              poll.totalVotes || 0,
              (poll.options || []).reduce((acc, o) => acc + (Number(o.votes) || 0), 0)
            );
            const draftSelection = selectedChoices[poll.id] || [];

            return (
              <div
                key={poll.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={isClosed ? 'font-semibold text-slate-500' : 'font-bold text-emerald-700'}>
                        {isClosed ? 'Yakunlangan' : 'Ovoz berish ochiq'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{poll.targetAudience}</span>
                      {poll.allowMultiple && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Ko‘p tanlovli</span>
                        </>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      <span>{totalVotes} ovoz</span>
                    </span>
                  </div>

                  <div>
                    <h3 className="text-base font-bold text-slate-900 leading-snug">{poll.title}</h3>
                    {poll.description && (
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">{poll.description}</p>
                    )}
                  </div>

                  {/* Options List */}
                  <div className="space-y-2 pt-1">
                    {poll.options.map(opt => {
                      const optVotes = Number(opt.votes) || 0;
                      const percent = totalVotes > 0 ? Math.round((optVotes / totalVotes) * 100) : 0;
                      const isPicked = draftSelection.includes(opt.id);
                      const wasMyVote = votedOptionSet.has(opt.id);

                      if (showResults && (hasVoted || isClosed)) {
                        return (
                          <div
                            key={opt.id}
                            className={`relative overflow-hidden rounded-xl border p-3 text-xs ${
                              wasMyVote ? 'border-blue-900 bg-blue-50/30' : 'border-slate-200 bg-slate-50/40'
                            }`}
                          >
                            <div
                              className="absolute inset-y-0 left-0 bg-blue-100/70 transition-all duration-300"
                              style={{ width: `${percent}%` }}
                            />
                            <div className="relative flex items-center justify-between gap-3">
                              <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                                {wasMyVote && <CheckCircle2 className="w-3.5 h-3.5 text-blue-900 shrink-0" />}
                                <span>{opt.label}</span>
                              </span>
                              <span className="font-bold text-slate-800 tabular-nums shrink-0">
                                {percent}% ({optVotes})
                              </span>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isClosed || votingPollId === poll.id}
                          onClick={() => handleToggleChoice(poll, opt.id)}
                          className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isPicked
                              ? 'bg-blue-50 border-blue-900 text-blue-950'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-4 h-4 flex items-center justify-center border shrink-0 ${
                                poll.allowMultiple ? 'rounded-sm' : 'rounded-full'
                              } ${isPicked ? 'bg-blue-900 border-blue-900 text-white' : 'border-slate-300 bg-white'}`}
                            >
                              {isPicked && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                            </span>
                            <span className="truncate">{opt.label}</span>
                          </div>
                          {isAdmin && (
                            <span className="text-[11px] font-normal text-slate-400 tabular-nums shrink-0">
                              {percent}% ({optVotes})
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Footer Controls */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div className="text-[11px] text-slate-400 tabular-nums flex items-center gap-1.5">
                    {poll.closesAt && (
                      <>
                        <Clock className="w-3 h-3" />
                        <span>Muddat: {new Date(poll.closesAt).toLocaleDateString('uz-UZ')}</span>
                      </>
                    )}
                    {hasVoted && (
                      <span className="text-emerald-700 font-semibold">Siz ovoz bergansiz</span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {!hasVoted && !isClosed && (
                      <button
                        type="button"
                        disabled={votingPollId === poll.id || draftSelection.length === 0}
                        onClick={() => handleVote(poll)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-xl whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {votingPollId === poll.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Vote className="w-3.5 h-3.5" />
                        )}
                        <span>Ovoz berish</span>
                      </button>
                    )}

                    {isAdmin && !isPublicContext && (
                      <>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => handleTogglePollStatus(poll)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                            title={poll.status === 'Faol' ? 'Yakunlash' : 'Qayta ochish'}
                          >
                            {poll.status === 'Faol' ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                            <span>{poll.status === 'Faol' ? 'Yopish' : 'Ochish'}</span>
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeletePoll(poll)}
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
      )}

      {/* CREATE POLL MODAL */}
      {createOpen && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="fixed inset-0" onClick={() => !isCreating && setCreateOpen(false)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Yangi so‘rovnoma yaratish</h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreatePoll} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Savol / Sarlavha *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Masalan: Keyingi fan olimpiadasi qaysi yo‘nalishda o‘tkazilsin?"
                  className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Izoh (ixtiyoriy)</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="So‘rovnoma haqida qisqa izoh..."
                  className="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Auditoriya</label>
                  <select
                    value={targetAudience}
                    onChange={e => setTargetAudience(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  >
                    <option value="Barchaga">Barcha (Talaba va Rahbarlar)</option>
                    <option value="Talabalar">Faqat talabalar</option>
                    <option value="Ilmiy rahbarlar">Faqat ilmiy rahbarlar</option>
                    <option value="Ommaviy">Ommaviy (Bosh sahifada ham)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tugash sanasi (ixtiyoriy)</label>
                  <input
                    type="date"
                    value={closesAt}
                    onChange={e => setClosesAt(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowMultiple}
                  onChange={e => setAllowMultiple(e.target.checked)}
                  className="w-4 h-4 accent-blue-900"
                />
                <span>Bir nechta variantni tanlashga ruxsat berish</span>
              </label>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">Javob variantlari (kamida 2 ta)</label>
                {optionTexts.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={opt}
                      onChange={e =>
                        setOptionTexts(prev => prev.map((v, i) => (i === idx ? e.target.value : v)))
                      }
                      placeholder={`${idx + 1}-variant`}
                      className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-900"
                    />
                    {optionTexts.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setOptionTexts(prev => prev.filter((_, i) => i !== idx))}
                        className="p-2 text-slate-400 hover:text-rose-700 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
                {optionTexts.length < 10 && (
                  <button
                    type="button"
                    onClick={() => setOptionTexts(prev => [...prev, ''])}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-900 hover:underline cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Variant qo‘shish</span>
                  </button>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl cursor-pointer"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold bg-blue-900 hover:bg-blue-800 disabled:opacity-50 text-white rounded-xl cursor-pointer"
                >
                  {isCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>E’lon qilish</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
