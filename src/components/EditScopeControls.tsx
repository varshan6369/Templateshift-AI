import React, { useState } from 'react';
import { Lock, Plus, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import type { EditPolicy, UnitKind } from '../types/workspace';
import {
  ALL_UNIT_KINDS,
  UNIT_KIND_LABELS,
  type EditabilityStats,
} from '../lib/editControls';

interface EditScopeControlsProps {
  policy: EditPolicy;
  stats: EditabilityStats | null;
  onChangePolicy: (next: EditPolicy) => void;
  compact?: boolean;
}

export const EditScopeControls: React.FC<EditScopeControlsProps> = ({
  policy,
  stats,
  onChangePolicy,
  compact = false,
}) => {
  const [phraseDraft, setPhraseDraft] = useState('');

  const handleToggleKind = (kind: UnitKind) => {
    onChangePolicy({
      ...policy,
      allowedUnitKinds: {
        ...policy.allowedUnitKinds,
        [kind]: !policy.allowedUnitKinds[kind],
      },
    });
  };

  const handleAddPhrase = () => {
    const clean = phraseDraft.trim();
    if (!clean) return;
    if (policy.frozenPhrases.some((p) => p.toLowerCase() === clean.toLowerCase())) {
      setPhraseDraft('');
      return;
    }
    onChangePolicy({
      ...policy,
      frozenPhrases: [...policy.frozenPhrases, clean],
    });
    setPhraseDraft('');
  };

  const handleRemovePhrase = (phrase: string) => {
    onChangePolicy({
      ...policy,
      frozenPhrases: policy.frozenPhrases.filter((p) => p !== phrase),
    });
  };

  const disabledKindsCount = ALL_UNIT_KINDS.filter((k) => !policy.allowedUnitKinds[k]).length;

  return (
    <section
      aria-label="Edit scope controls"
      className={`bg-white border border-slate-200 rounded-xl ${compact ? 'p-4 space-y-4' : 'p-5 space-y-5'}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-indigo-700 shrink-0" aria-hidden="true" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">What AI Can Edit</h3>
            <p className="text-xs text-slate-500">
              Unchecked content types and frozen phrases stay untouched verbatim across rewriting and checks.
            </p>
          </div>
        </div>
        {stats && (
          <div className="text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
            <span className="text-emerald-700 font-semibold">{stats.editableUnits}</span> editable ·{' '}
            <span className="text-slate-600 font-semibold">{stats.lockedUnits}</span> locked
            {disabledKindsCount > 0 ? ` · ${disabledKindsCount} type${disabledKindsCount === 1 ? '' : 's'} off` : ''}
          </div>
        )}
      </div>

      {/* Content-type toggles */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        {ALL_UNIT_KINDS.map((kind) => {
          const checked = policy.allowedUnitKinds[kind];
          const kStats = stats?.byKind[kind];
          return (
            <label
              key={kind}
              className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer text-xs ts-transition ${
                checked
                  ? 'border-indigo-200 bg-indigo-50/40 text-slate-900'
                  : 'border-slate-200 bg-slate-50 text-slate-500'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => handleToggleKind(kind)}
                className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600 shrink-0"
              />
              <div className="min-w-0">
                <div className="font-medium leading-tight">{UNIT_KIND_LABELS[kind]}</div>
                {kStats && (
                  <div className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                    {kStats.editable} / {kStats.total} editable
                  </div>
                )}
              </div>
            </label>
          );
        })}
      </div>

      {/* Preservation safeguard checkboxes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 border-t border-slate-100">
        <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={policy.preserveNumbersVerbatim}
            onChange={(e) =>
              onChangePolicy({ ...policy, preserveNumbersVerbatim: e.target.checked })
            }
            className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600 shrink-0"
          />
          <div>
            <div className="font-medium text-slate-900 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
              <span>Keep numbers &amp; stats verbatim</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Instructs AI to preserve original percentages, sample sizes, and p-values untouched.
            </div>
          </div>
        </label>

        <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs">
          <input
            type="checkbox"
            checked={policy.preserveCitationsVerbatim}
            onChange={(e) =>
              onChangePolicy({ ...policy, preserveCitationsVerbatim: e.target.checked })
            }
            className="mt-0.5 w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600 shrink-0"
          />
          <div>
            <div className="font-medium text-slate-900 flex items-center gap-1">
              <Lock className="w-3.5 h-3.5 text-indigo-700" aria-hidden="true" />
              <span>Keep existing citations verbatim</span>
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Instructs AI not to alter existing in-text citation markers inside edited units.
            </div>
          </div>
        </label>
      </div>

      {/* Frozen Phrases list */}
      <div className="pt-1 border-t border-slate-100 space-y-2">
        <label htmlFor={compact ? 'frozen-phrase-input-compact' : 'frozen-phrase-input'} className="block text-xs font-semibold text-slate-800">
          Frozen phrases (skip any paragraph containing these exact words)
        </label>
        <div className="flex items-center gap-2">
          <input
            id={compact ? 'frozen-phrase-input-compact' : 'frozen-phrase-input'}
            type="text"
            value={phraseDraft}
            onChange={(e) => setPhraseDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddPhrase();
              }
            }}
            placeholder="e.g., Ethics Committee Ref. No., Approved on"
            className="flex-1 min-w-0 px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/20 focus:border-indigo-600"
          />
          <button
            type="button"
            onClick={handleAddPhrase}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Freeze Phrase</span>
          </button>
        </div>

        {policy.frozenPhrases.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 pt-1" aria-label="Frozen phrases">
            {policy.frozenPhrases.map((phrase) => (
              <li
                key={phrase}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-800"
              >
                <Lock className="w-3 h-3 text-slate-500 shrink-0" aria-hidden="true" />
                <span>{phrase}</span>
                <button
                  type="button"
                  onClick={() => handleRemovePhrase(phrase)}
                  aria-label={`Remove frozen phrase ${phrase}`}
                  className="text-slate-400 hover:text-red-700"
                >
                  <X className="w-3 h-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
