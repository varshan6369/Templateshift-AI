import React from 'react';
import { Clock, FileText, PenLine } from 'lucide-react';
import type { DocumentSummaryStats } from '../lib/documentStats';

interface ReviewSummaryCardProps {
  stats: DocumentSummaryStats;
}

export const ReviewSummaryCard: React.FC<ReviewSummaryCardProps> = ({ stats }) => {
  const deltaText =
    stats.wordDelta === 0
      ? `Same as original (${stats.originalWords.toLocaleString()} words)`
      : `${stats.wordDelta > 0 ? '+' : ''}${stats.wordDelta.toLocaleString()} vs. ${stats.originalWords.toLocaleString()} original`;

  return (
    <section
      aria-label="Document summary"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">Total word count</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {stats.totalWords.toLocaleString()}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums truncate">
              {deltaText}
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
            <FileText className="w-4 h-4" aria-hidden="true" />
          </div>
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">Modified units</div>
            <div className="mt-1 text-2xl font-bold text-indigo-700 tabular-nums">
              {stats.modifiedUnits.toLocaleString()}
              <span className="ml-1.5 text-sm font-medium text-slate-400">
                / {stats.totalUnits.toLocaleString()}
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {stats.modifiedPercent}% of document units updated
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
            <PenLine className="w-4 h-4" aria-hidden="true" />
          </div>
        </div>

        <div className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">Estimated reading time</div>
            <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
              {stats.readingTimeLabel}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              Based on {stats.wordsPerMinute} words per minute
            </div>
          </div>
          <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <Clock className="w-4 h-4" aria-hidden="true" />
          </div>
        </div>
      </div>
    </section>
  );
};
