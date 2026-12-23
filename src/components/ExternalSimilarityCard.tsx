import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  FileCheck2,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ExternalSimilarityReport,
  SimilarityReportProvider,
} from '../types/workspace';
import {
  classifySimilarityThreshold,
  parseExternalSimilarityReportText,
} from '../lib/externalSimilarity';
import { parseReferenceFile } from '../lib/referenceParser';

interface ExternalSimilarityCardProps {
  report: ExternalSimilarityReport | null;
  localEstimatePercent?: number | null;
  onChangeReport: (next: ExternalSimilarityReport | null) => void;
}

function toDraftNumber(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function parseOptionalNumber(raw: string, max = 100): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return undefined;
  return Math.round(Math.min(max, Math.max(0, num)) * 10) / 10;
}

export const ExternalSimilarityCard: React.FC<ExternalSimilarityCardProps> = ({
  report,
  localEstimatePercent = null,
  onChangeReport,
}) => {
  const [editing, setEditing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [provider, setProvider] = useState<SimilarityReportProvider>(report?.provider ?? 'turnitin');
  const [overallStr, setOverallStr] = useState(toDraftNumber(report?.overallSimilarityPercent));
  const [internetStr, setInternetStr] = useState(toDraftNumber(report?.internetPercent));
  const [pubsStr, setPubsStr] = useState(toDraftNumber(report?.publicationsPercent));
  const [studentStr, setStudentStr] = useState(toDraftNumber(report?.studentPapersPercent));
  const [reportId, setReportId] = useState(report?.reportId ?? '');
  const [reportDate, setReportDate] = useState(report?.reportDate ?? '');
  const [wordCountStr, setWordCountStr] = useState(toDraftNumber(report?.wordCount));
  const [excludedQuotes, setExcludedQuotes] = useState(Boolean(report?.excludedQuotes));
  const [excludedBibliography, setExcludedBibliography] = useState(Boolean(report?.excludedBibliography));
  const [excludedSmallMatches, setExcludedSmallMatches] = useState(Boolean(report?.excludedSmallMatches));
  const [topSourceNote, setTopSourceNote] = useState(report?.topSourceNote ?? '');
  const [notes, setNotes] = useState(report?.notes ?? '');

  const openEditorWith = (seed: ExternalSimilarityReport | null) => {
    setProvider(seed?.provider ?? 'turnitin');
    setOverallStr(toDraftNumber(seed?.overallSimilarityPercent));
    setInternetStr(toDraftNumber(seed?.internetPercent));
    setPubsStr(toDraftNumber(seed?.publicationsPercent));
    setStudentStr(toDraftNumber(seed?.studentPapersPercent));
    setReportId(seed?.reportId ?? '');
    setReportDate(seed?.reportDate ?? new Date().toISOString().slice(0, 10));
    setWordCountStr(toDraftNumber(seed?.wordCount));
    setExcludedQuotes(Boolean(seed?.excludedQuotes));
    setExcludedBibliography(Boolean(seed?.excludedBibliography));
    setExcludedSmallMatches(Boolean(seed?.excludedSmallMatches));
    setTopSourceNote(seed?.topSourceNote ?? '');
    setNotes(seed?.notes ?? '');
    setError(null);
    setNotice(null);
    setEditing(true);
  };

  const handleImportFile = async (file: File) => {
    setIsImporting(true);
    setError(null);
    setNotice(null);
    try {
      const parsedFile = await parseReferenceFile(file);
      const extracted = parseExternalSimilarityReportText(parsedFile.text, file.name);
      if (!extracted) {
        openEditorWith(report);
        setError(
          `Could not auto-detect a similarity percentage in "${file.name}". Enter the summary values manually below.`
        );
        return;
      }
      onChangeReport(extracted);
      setEditing(false);
      setNotice(
        `Imported ${extracted.provider === 'copyleaks' ? 'Copyleaks' : 'Turnitin'} summary (${extracted.overallSimilarityPercent.toFixed(1)}%) from "${file.name}".`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read similarity report file.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    const overall = parseOptionalNumber(overallStr, 100);
    if (overall === undefined) {
      setError('Enter an overall similarity percentage between 0 and 100.');
      return;
    }
    const wordCount = parseOptionalNumber(wordCountStr, 5_000_000);
    onChangeReport({
      provider,
      overallSimilarityPercent: overall,
      internetPercent: parseOptionalNumber(internetStr, 100),
      publicationsPercent: parseOptionalNumber(pubsStr, 100),
      studentPapersPercent: parseOptionalNumber(studentStr, 100),
      reportId: reportId.trim().slice(0, 60) || undefined,
      reportDate: reportDate.trim() || undefined,
      wordCount: wordCount !== undefined ? Math.round(wordCount) : undefined,
      sourceFileName: report?.sourceFileName,
      excludedQuotes: excludedQuotes || undefined,
      excludedBibliography: excludedBibliography || undefined,
      excludedSmallMatches: excludedSmallMatches || undefined,
      topSourceNote: topSourceNote.trim().slice(0, 200) || undefined,
      notes: notes.trim().slice(0, 400) || undefined,
      updatedAt: new Date().toISOString(),
    });
    setEditing(false);
    setError(null);
    setNotice(null);
  };

  const level = report ? classifySimilarityThreshold(report.overallSimilarityPercent) : null;
  const providerLabel = report?.provider === 'copyleaks' ? 'Copyleaks' : 'Turnitin';
  const exclusions = [
    report?.excludedQuotes ? 'Quotes' : null,
    report?.excludedBibliography ? 'Bibliography' : null,
    report?.excludedSmallMatches ? 'Small matches' : null,
  ].filter(Boolean) as string[];

  const hasSubBreakdown =
    report &&
    (report.internetPercent !== undefined ||
      report.publicationsPercent !== undefined ||
      report.studentPapersPercent !== undefined);

  const delta =
    report && typeof localEstimatePercent === 'number'
      ? Math.round((report.overallSimilarityPercent - localEstimatePercent) * 10) / 10
      : null;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.docx,.txt,.md"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) {
            await handleImportFile(file);
            e.target.value = '';
          }
        }}
      />

      {/* Header row */}
      <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <FileCheck2
            className={`w-4 h-4 shrink-0 ${
              !report
                ? 'text-slate-400'
                : level === 'high'
                ? 'text-red-600'
                : level === 'moderate'
                ? 'text-amber-600'
                : 'text-emerald-600'
            }`}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-900">
              <span>{report ? `${providerLabel} Similarity Report Summary` : 'Turnitin / Copyleaks Report Summary'}</span>
              {report ? (
                <>
                  <span
                    className={`tabular-nums font-bold ${
                      level === 'high'
                        ? 'text-red-700'
                        : level === 'moderate'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {report.overallSimilarityPercent.toFixed(1)}%
                  </span>
                  <span
                    className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border ${
                      level === 'high'
                        ? 'bg-red-50 text-red-800 border-red-200'
                        : level === 'moderate'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    {level === 'high' ? 'High' : level === 'moderate' ? 'Moderate' : 'Low'}
                  </span>
                </>
              ) : (
                <span className="font-normal text-slate-500">
                  Import or log an external Turnitin or Copyleaks summary
                </span>
              )}
            </div>
            {report && (
              <div className="text-[11px] text-slate-500 tabular-nums mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                {report.reportDate && <span>Date: {report.reportDate}</span>}
                {report.reportId && <span>ID: {report.reportId}</span>}
                {report.wordCount !== undefined && <span>{report.wordCount.toLocaleString()} words</span>}
                {delta !== null && (
                  <span>
                    vs. local {localEstimatePercent!.toFixed(1)}% ({delta >= 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)} pts)
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isImporting}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            title="Read headline similarity stats from a Turnitin or Copyleaks PDF/TXT report locally"
          >
            {isImporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            <span>Import Report</span>
          </button>
          <button
            type="button"
            onClick={() => (editing ? setEditing(false) : openEditorWith(report))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap"
          >
            {editing ? <X className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
            <span>{editing ? 'Cancel' : report ? 'Edit Summary' : 'Enter Summary'}</span>
          </button>
          {report && !editing && (
            <button
              type="button"
              onClick={() => {
                onChangeReport(null);
                setNotice(null);
                setError(null);
              }}
              aria-label="Clear external similarity report"
              title="Clear saved report summary"
              className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="mx-4 mb-3 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div role="alert" className="mx-4 mb-3 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
          {error}
        </div>
      )}

      {/* Recorded Summary Body */}
      {report && !editing && (
        <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-3.5 space-y-3">
          {hasSubBreakdown && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { label: 'Internet Sources', value: report.internetPercent },
                { label: 'Publications', value: report.publicationsPercent },
                { label: 'Student Papers', value: report.studentPapersPercent },
              ]
                .filter((row): row is { label: string; value: number } => row.value !== undefined)
                .map((row) => (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 font-medium">{row.label}</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {row.value.toFixed(1)}%
                      </span>
                    </div>
                    <progress
                      max={100}
                      value={Math.min(100, row.value)}
                      aria-label={`${row.label} similarity percentage`}
                      className={`block h-1.5 w-full overflow-hidden rounded-full bg-slate-200 [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:rounded-full ${
                        row.value >= 20
                          ? '[&::-webkit-progress-value]:bg-red-500 [&::-moz-progress-bar]:bg-red-500'
                          : row.value >= 10
                          ? '[&::-webkit-progress-value]:bg-amber-500 [&::-moz-progress-bar]:bg-amber-500'
                          : '[&::-webkit-progress-value]:bg-indigo-600 [&::-moz-progress-bar]:bg-indigo-600'
                      }`}
                    />
                  </div>
                ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {exclusions.length > 0 && (
                <span>
                  <strong className="text-slate-700">Excluded:</strong> {exclusions.join(', ')}
                </span>
              )}
              {report.sourceFileName && (
                <span className="truncate max-w-[260px]">
                  <strong className="text-slate-700">File:</strong> {report.sourceFileName}
                </span>
              )}
              {report.topSourceNote && (
                <span>
                  <strong className="text-slate-700">Top source:</strong> {report.topSourceNote}
                </span>
              )}
            </div>
            <span className="text-slate-400">
              External record only — no live Turnitin/Copyleaks API connection
            </span>
          </div>

          {report.notes && (
            <p className="text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2">
              {report.notes}
            </p>
          )}
        </div>
      )}

      {/* Manual Entry / Edit Form */}
      {editing && (
        <form
          onSubmit={handleSaveForm}
          className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-3"
        >
          <p className="text-[11px] text-slate-600">
            Paste headline figures from your institutional Turnitin or Copyleaks report. Saved locally with this project and included in the Pre-Export Checklist and Supervisor Diff HTML report. No live external API connection is made.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Provider</span>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as SimilarityReportProvider)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="turnitin">Turnitin</option>
                <option value="copyleaks">Copyleaks</option>
              </select>
            </label>

            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Overall Similarity (%) *</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                required
                value={overallStr}
                onChange={(e) => setOverallStr(e.target.value)}
                placeholder="e.g., 11.5"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </label>

            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Report Date</span>
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </label>

            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Submission / Report ID</span>
              <input
                type="text"
                value={reportId}
                onChange={(e) => setReportId(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Internet Sources (%)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={internetStr}
                onChange={(e) => setInternetStr(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </label>
            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Publications (%)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={pubsStr}
                onChange={(e) => setPubsStr(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </label>
            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Student Papers (%)</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={studentStr}
                onChange={(e) => setStudentStr(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </label>
            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Report Word Count</span>
              <input
                type="number"
                min="0"
                value={wordCountStr}
                onChange={(e) => setWordCountStr(e.target.value)}
                placeholder="Optional"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg tabular-nums"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-700">
            <span className="font-semibold text-slate-600">Exclusions applied:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={excludedQuotes}
                onChange={(e) => setExcludedQuotes(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
              />
              <span>Quotes</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={excludedBibliography}
                onChange={(e) => setExcludedBibliography(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
              />
              <span>Bibliography</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={excludedSmallMatches}
                onChange={(e) => setExcludedSmallMatches(e.target.checked)}
                className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-700 focus:ring-indigo-600"
              />
              <span>Small matches</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Top Matched Source (optional)</span>
              <input
                type="text"
                value={topSourceNote}
                onChange={(e) => setTopSourceNote(e.target.value)}
                placeholder="e.g., 3% — Journal of Clinical Nursing (2024)"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </label>
            <label className="space-y-1 text-[11px] font-medium text-slate-700">
              <span>Reviewer Note (optional)</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g., Remaining overlap is standard methods phrasing"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800"
            >
              Save Report Summary
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
