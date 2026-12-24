import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Layers,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {
  DocumentPrecisionSummary,
  EditPolicy,
  LogEntry,
  SensitiveAction,
  TemplateDocument,
  TemplateSection,
} from '../types/workspace';
import {
  ALL_UNIT_KINDS,
  UNIT_KIND_LABELS,
  computeEditabilityStats,
  isUnitEditable,
  type BulkSectionLockPreset,
} from '../lib/editControls';
import { EditScopeControls } from './EditScopeControls';

interface StepRewriteProps {
  template: TemplateDocument | null;
  hasManifest: boolean;
  approvedEvidenceCount: number;
  activeModel: string;
  hasModelUnavailableError: boolean;
  onSwitchToNextWorkingModel: () => void;
  concurrency: 1 | 2 | 3 | 4;
  onChangeConcurrency: (value: 1 | 2 | 3 | 4) => void;
  pacingDelayMs: 0 | 1500 | 3000 | 5000;
  onChangePacingDelay: (value: 0 | 1500 | 3000 | 5000) => void;
  isRunningAll: boolean;
  progressText: string;
  logs: LogEntry[];
  onRunAllSections: () => Promise<void>;
  onPauseRunning: () => void;
  onRewriteSingleSection: (sectionId: string) => Promise<void>;
  onUpdateSectionAction: (sectionId: string, action: SensitiveAction) => void;
  onToggleSectionKeepOriginal: (sectionId: string, keep: boolean) => void;
  onUpdateSectionDataNote: (sectionId: string, note: string) => void;
  onOpenBatchQueue?: () => void;
  batchQueueCount?: number;
  precisionSummary?: DocumentPrecisionSummary | null;
  editPolicy?: EditPolicy;
  onChangeEditPolicy?: (next: EditPolicy) => void;
  onBulkSectionLock?: (preset: BulkSectionLockPreset) => void;
  onNext: () => void;
}

export const StepRewrite: React.FC<StepRewriteProps> = ({
  template,
  hasManifest,
  approvedEvidenceCount,
  activeModel,
  hasModelUnavailableError,
  onSwitchToNextWorkingModel,
  concurrency,
  onChangeConcurrency,
  pacingDelayMs,
  onChangePacingDelay,
  isRunningAll,
  progressText,
  logs,
  onRunAllSections,
  onPauseRunning,
  onRewriteSingleSection,
  onUpdateSectionAction,
  onToggleSectionKeepOriginal,
  onUpdateSectionDataNote,
  onOpenBatchQueue,
  batchQueueCount = 0,
  precisionSummary = null,
  editPolicy,
  onChangeEditPolicy,
  onBulkSectionLock,
  onNext,
}) => {
  const [expandedDataId, setExpandedDataId] = useState<string | null>(null);
  const [showEditControls, setShowEditControls] = useState(false);

  if (!template) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
        Load a template file first to build your adapted document.
      </div>
    );
  }

  const totalSections = template.sections.length;
  const doneCount = template.sections.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const errorCount = template.sections.filter((s) => s.status === 'error').length;
  const pct = totalSections > 0 ? Math.round((doneCount / totalSections) * 100) : 0;

  const statusLabel = (s: TemplateSection) => {
    switch (s.status) {
      case 'done':
        return { text: 'Completed', cls: 'text-emerald-700', icon: <CheckCircle2 className="w-4 h-4 text-emerald-700" /> };
      case 'processing':
        return { text: 'Writing…', cls: 'text-indigo-700', icon: <Loader2 className="w-4 h-4 animate-spin text-indigo-700" /> };
      case 'skipped':
        return { text: 'Kept original', cls: 'text-slate-600', icon: <ShieldAlert className="w-4 h-4 text-slate-500" /> };
      case 'error':
        return { text: 'Needs retry', cls: 'text-red-700', icon: <AlertCircle className="w-4 h-4 text-red-700" /> };
      default:
        return { text: 'Waiting', cls: 'text-slate-500', icon: null };
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            3. AI Writing
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Rewrites topic-specific text, tables, questionnaires, and references while keeping locked names, word length, original languages, and fixed sections intact.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <label htmlFor="pacing-select">Pacing</label>
            <select
              id="pacing-select"
              value={pacingDelayMs}
              onChange={(e) => onChangePacingDelay(Number(e.target.value) as 0 | 1500 | 3000 | 5000)}
              disabled={isRunningAll}
              className="px-2 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-800"
            >
              <option value={0}>0s (Fast Default)</option>
              <option value={1500}>1.5s (Balanced)</option>
              <option value={3000}>3s (Free Tier Safe)</option>
              <option value={5000}>5s (Extra Safe)</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <label htmlFor="concurrency-select">Speed</label>
            <select
              id="concurrency-select"
              value={concurrency}
              onChange={(e) => onChangeConcurrency(Number(e.target.value) as 1 | 2 | 3 | 4)}
              disabled={isRunningAll}
              className="px-2 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-800"
            >
              <option value={1}>1× (Safest)</option>
              <option value={2}>2× (Balanced)</option>
              <option value={3}>3× (Fast)</option>
              <option value={4}>4× (Turbo Default)</option>
            </select>
          </div>

          {onOpenBatchQueue && (
            <button
              type="button"
              onClick={onOpenBatchQueue}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap ts-transition"
            >
              <Layers className="w-3.5 h-3.5 text-slate-500" />
              <span>Batch Queue{batchQueueCount > 0 ? ` (${batchQueueCount})` : ''}</span>
            </button>
          )}

          {!isRunningAll ? (
            <button
              type="button"
              onClick={onRunAllSections}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 whitespace-nowrap ts-transition"
            >
              <Play className="w-4 h-4" />
              <span>{doneCount > 0 && doneCount < totalSections ? 'Resume Writing' : 'Start AI Writing'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onPauseRunning}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-amber-600 rounded-lg hover:bg-amber-700 whitespace-nowrap ts-transition"
            >
              <Pause className="w-4 h-4" />
              <span>Pause</span>
            </button>
          )}

          <button
            type="button"
            onClick={onNext}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap ts-transition"
          >
            <span>Continue: 4. Review &amp; Export</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Model unavailable quick switch banner */}
      {hasModelUnavailableError && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-amber-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              The currently selected writing model (<strong className="font-mono text-xs">{activeModel}</strong>) is unavailable on this key. Switch to the next working model and retry.
            </span>
          </div>
          <button
            type="button"
            onClick={onSwitchToNextWorkingModel}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Switch to next available model</span>
          </button>
        </div>
      )}

      {!hasManifest && (
        <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
          Tip: Complete Step 1 (Lock Format) first so locked names and old-topic words are enforced automatically.
        </div>
      )}

      {/* Progress Bar & Active Context Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-700 tabular-nums">
          <span>
            {progressText || `${doneCount} of ${totalSections} sections ready`}
            {errorCount > 0 ? ` · ${errorCount} needs retry` : ''}
          </span>
          <div className="flex flex-wrap items-center gap-3 text-slate-500">
            {precisionSummary && (precisionSummary.verifiedCount > 0 || precisionSummary.flaggedCount > 0) && (
              <span className="text-slate-700 font-medium tabular-nums">
                <span className="text-emerald-700">{precisionSummary.verifiedCount} verified</span>
                {precisionSummary.flaggedCount > 0 ? (
                  <>
                    {' · '}
                    <span className="text-amber-800">{precisionSummary.flaggedCount} flagged</span>
                  </>
                ) : null}
              </span>
            )}
            <span>Evidence Sheet: {approvedEvidenceCount} cards</span>
            <span className="font-mono text-slate-700">{activeModel}</span>
            <span className="font-mono text-indigo-700 font-semibold">{pct}%</span>
          </div>
        </div>
        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-indigo-700 ts-transition"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Compact Edit Scope Summary Bar */}
      {editPolicy && (() => {
        const editStats = computeEditabilityStats(template, editPolicy);
        const disabledKinds = ALL_UNIT_KINDS.filter((k) => !editPolicy.allowedUnitKinds[k]);
        return (
          <div className="space-y-3">
            <div className="p-4 rounded-xl bg-white border border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-900">
                  Edit Scope: <span className="text-emerald-700 tabular-nums">{editStats.editableUnits} editable</span> ·{' '}
                  <span className="text-slate-600 tabular-nums">{editStats.lockedUnits} locked</span> units
                  <span className="text-slate-400 font-normal">
                    {' '}({editStats.editableSectionsCount} editable / {editStats.lockedSectionsCount} locked sections)
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">
                  {disabledKinds.length > 0
                    ? `Protected types: ${disabledKinds.map((k) => UNIT_KIND_LABELS[k]).join(', ')}`
                    : 'All content types enabled for rewriting'}
                  {editPolicy.frozenPhrases.length > 0
                    ? ` · ${editPolicy.frozenPhrases.length} frozen phrase${editPolicy.frozenPhrases.length === 1 ? '' : 's'}`
                    : ''}
                  {editPolicy.preserveNumbersVerbatim ? ' · Numbers kept verbatim' : ''}
                  {editPolicy.preserveCitationsVerbatim ? ' · Citations kept verbatim' : ''}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {onBulkSectionLock && (
                  <>
                    <button
                      type="button"
                      onClick={() => onBulkSectionLock('lock_sensitive')}
                      className="px-2.5 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 whitespace-nowrap"
                    >
                      Lock Sensitive
                    </button>
                    <button
                      type="button"
                      onClick={() => onBulkSectionLock('lock_all')}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                    >
                      Lock All
                    </button>
                    <button
                      type="button"
                      onClick={() => onBulkSectionLock('unlock_all')}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                    >
                      Unlock All
                    </button>
                  </>
                )}
                {onChangeEditPolicy && (
                  <button
                    type="button"
                    onClick={() => setShowEditControls((prev) => !prev)}
                    className="px-2.5 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 whitespace-nowrap"
                  >
                    {showEditControls ? 'Hide Rules' : 'Adjust Edit Rules'}
                  </button>
                )}
              </div>
            </div>

            {showEditControls && onChangeEditPolicy && (
              <EditScopeControls
                policy={editPolicy}
                stats={editStats}
                onChangePolicy={onChangeEditPolicy}
                compact
              />
            )}
          </div>
        );
      })()}

      {/* Section List */}
      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {template.sections.map((sec) => {
          const st = statusLabel(sec);
          const isDataOpen = expandedDataId === sec.id;
          const secUnits = template.units.filter((u) => u.sectionId === sec.id);
          const editableCount = secUnits.filter((u) => isUnitEditable(u, sec, editPolicy)).length;
          const lockedCount = secUnits.length - editableCount;

          return (
            <div key={sec.id} className="p-5 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">{sec.title}</h2>
                    {sec.kind === 'appendix_multilingual' && (
                      <span className="text-xs font-medium text-indigo-700">· Native script preserved</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>
                      {sec.kind.replace(/_/g, ' ')} · p.
                      {sec.pageStart === sec.pageEnd ? sec.pageStart : `${sec.pageStart}–${sec.pageEnd}`} ·{' '}
                      {editableCount} editable{lockedCount > 0 ? ` / ${lockedCount} locked` : ''} · {sec.wordCount.toLocaleString()} words
                    </span>
                    {precisionSummary?.bySection[sec.id] &&
                      (precisionSummary.bySection[sec.id].verified > 0 ||
                        precisionSummary.bySection[sec.id].flagged > 0) && (
                        <span className="font-medium">
                          ·{' '}
                          <span className="text-emerald-700">
                            {precisionSummary.bySection[sec.id].verified} Verified
                          </span>
                          {precisionSummary.bySection[sec.id].flagged > 0 && (
                            <>
                              {' / '}
                              <span className="text-amber-800">
                                {precisionSummary.bySection[sec.id].flagged} Flagged
                              </span>
                            </>
                          )}
                        </span>
                      )}
                  </div>
                  {sec.sensitiveReason && (
                    <div className="text-xs text-slate-600 pt-0.5">{sec.sensitiveReason}</div>
                  )}
                  {sec.lastError && (
                    <div className="text-xs text-red-700 pt-0.5">{sec.lastError}</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className={`inline-flex items-center gap-1.5 text-xs font-medium mr-1 ${st.cls}`}>
                    {st.icon}
                    <span>{st.text}</span>
                  </span>

                  {sec.sensitive && (
                    <select
                      value={sec.sensitiveAction || 'keep_original'}
                      onChange={(e) =>
                        onUpdateSectionAction(sec.id, e.target.value as SensitiveAction)
                      }
                      aria-label={`Sensitive handling for ${sec.title}`}
                      className="text-xs text-slate-800 bg-white border border-slate-300 rounded-md px-2 py-1.5"
                    >
                      <option value="keep_original">Keep original</option>
                      <option value="replace_placeholder">Mark as Placeholder</option>
                      <option value="upload_replacement">Use my real data</option>
                    </select>
                  )}

                  {sec.kind === 'results_primary_data' && (
                    <button
                      type="button"
                      onClick={() => setExpandedDataId(isDataOpen ? null : sec.id)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 whitespace-nowrap"
                    >
                      {isDataOpen ? 'Hide Data Box' : 'Paste Real Data'}
                    </button>
                  )}

                  <label className="inline-flex items-center gap-1.5 px-2 py-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={Boolean(sec.keepOriginalUnchanged || (sec.sensitive && sec.sensitiveAction === 'keep_original'))}
                      onChange={(e) => onToggleSectionKeepOriginal(sec.id, e.target.checked)}
                      disabled={sec.status === 'processing' || isRunningAll}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span>Keep unchanged</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => onRewriteSingleSection(sec.id)}
                    disabled={
                      sec.status === 'processing' ||
                      isRunningAll ||
                      Boolean(sec.keepOriginalUnchanged) ||
                      editableCount === 0
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {editableCount === 0
                        ? 'Kept Original'
                        : sec.status === 'done'
                        ? 'Rewrite Again'
                        : 'Write Section'}
                    </span>
                  </button>
                </div>
              </div>

              {isDataOpen && (
                <div className="pt-2 space-y-1.5">
                  <label htmlFor={`data-note-${sec.id}`} className="block text-xs font-medium text-slate-700">
                    Your Collected Data / Findings (optional — avoids [Insert your collected data] placeholders)
                  </label>
                  <textarea
                    id={`data-note-${sec.id}`}
                    rows={3}
                    value={sec.userDataNote ?? ''}
                    onChange={(e) => onUpdateSectionDataNote(sec.id, e.target.value)}
                    placeholder="Paste your real survey totals, percentages, or interview notes here..."
                    className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/25 focus:border-indigo-600"
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Compact Activity Log */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Build Activity</h2>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-500">Ready to start building your adapted document.</p>
        ) : (
          <ul className="max-h-44 overflow-y-auto divide-y divide-slate-100 text-xs">
            {logs.slice(0, 35).map((entry) => (
              <li key={entry.id} className="py-1.5 flex items-start gap-3">
                <span className="text-slate-400 font-mono shrink-0 tabular-nums">
                  {new Date(entry.timestamp).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
                <span
                  className={
                    entry.level === 'error'
                      ? 'text-red-700'
                      : entry.level === 'warning'
                      ? 'text-amber-800'
                      : entry.level === 'success'
                      ? 'text-emerald-700'
                      : 'text-slate-700'
                  }
                >
                  {entry.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};
