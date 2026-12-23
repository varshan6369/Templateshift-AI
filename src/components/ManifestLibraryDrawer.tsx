import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Library,
  Search,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { UniversityManifestBlueprint } from '../lib/manifestLibrary';

interface ManifestLibraryDrawerProps {
  open: boolean;
  onClose: () => void;
  manifests: UniversityManifestBlueprint[];
  hasTemplate: boolean;
  onApplyManifest: (blueprint: UniversityManifestBlueprint) => void;
  onPublishCurrentManifest: (meta: {
    name: string;
    university: string;
    department: string;
    degree: string;
    contributorNote?: string;
  }) => Promise<void>;
  onDeleteManifest: (id: string) => Promise<void>;
  onExportPack: () => void;
  onImportPackFile: (file: File) => Promise<void>;
}

export const ManifestLibraryDrawer: React.FC<ManifestLibraryDrawerProps> = ({
  open,
  onClose,
  manifests,
  hasTemplate,
  onApplyManifest,
  onPublishCurrentManifest,
  onDeleteManifest,
  onExportPack,
  onImportPackFile,
}) => {
  const [query, setQuery] = useState('');
  const [showPublish, setShowPublish] = useState(false);
  const [name, setName] = useState('');
  const [university, setUniversity] = useState('');
  const [department, setDepartment] = useState('');
  const [degree, setDegree] = useState('');
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [appliedId, setAppliedId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return manifests;
    return manifests.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        m.university.toLowerCase().includes(q) ||
        m.department.toLowerCase().includes(q) ||
        m.citationStyle.toLowerCase().includes(q) ||
        m.degree.toLowerCase().includes(q)
    );
  }, [manifests, query]);

  if (!open) return null;

  const handlePublish = async () => {
    if (!university.trim() && !name.trim()) {
      setError('Enter a university or blueprint name first.');
      return;
    }
    setError(null);
    setIsSaving(true);
    try {
      await onPublishCurrentManifest({
        name: name.trim() || `${university.trim()} Thesis Blueprint`,
        university: university.trim() || 'Shared University',
        department: department.trim() || 'General',
        degree: degree.trim() || 'Graduate Thesis',
        contributorNote: note.trim() || undefined,
      });
      setName('');
      setUniversity('');
      setDepartment('');
      setDegree('');
      setNote('');
      setShowPublish(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save blueprint.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="University Template Manifest Library"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-lg h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Library className="w-4 h-4 text-indigo-700 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-slate-900 truncate">
                University Manifest Library
              </h2>
              <p className="text-xs text-slate-500">
                Anonymized lock blueprints — zero author PII or manuscript text
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close manifest library"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 flex-1 overflow-y-auto">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search university, dept, style…"
                aria-label="Search manifest library"
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/25 focus:border-indigo-600"
              />
            </div>

            <input
              ref={importRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setError(null);
                  try {
                    await onImportPackFile(file);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Invalid manifest pack.');
                  }
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => importRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              title="Import shared manifest pack (.json)"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import</span>
            </button>
            <button
              type="button"
              onClick={onExportPack}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              title="Export custom manifests as shareable .json pack"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export</span>
            </button>
          </div>

          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {error}
            </div>
          )}

          {/* Contribute current locked manifest */}
          {hasTemplate && (
            <div className="border border-indigo-200 bg-indigo-50/40 rounded-xl p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-indigo-950">
                  Save &amp; Share Active Locked Manifest
                </span>
                <button
                  type="button"
                  onClick={() => setShowPublish((p) => !p)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 hover:underline"
                >
                  <Share2 className="w-3 h-3" />
                  <span>{showPublish ? 'Hide' : 'Create Blueprint'}</span>
                </button>
              </div>
              {showPublish && (
                <div className="space-y-2.5 pt-2 border-t border-indigo-200/70">
                  <p className="text-[11px] text-slate-600">
                    Author, guide, official, and family names are automatically stripped—only section-lock rules, citation style, and formatting standards are stored.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={university}
                      onChange={(e) => setUniversity(e.target.value)}
                      placeholder="University name"
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      type="text"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      placeholder="Department / Faculty"
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      type="text"
                      value={degree}
                      onChange={(e) => setDegree(e.target.value)}
                      placeholder="Degree (e.g., MSc, PhD)"
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Blueprint title (optional)"
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Optional guideline note (e.g., 2026 thesis handbook)"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handlePublish}
                    className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 rounded-md hover:bg-indigo-800 disabled:opacity-60"
                  >
                    {isSaving ? 'Saving…' : 'Save Anonymized Blueprint'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Blueprint cards */}
          <div className="space-y-2.5">
            {filtered.map((bp) => (
              <div
                key={bp.id}
                className="p-4 rounded-xl bg-white border border-slate-200 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900">{bp.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {bp.university} · {bp.department} · {bp.degree}
                    </div>
                  </div>
                  <span className="text-[10px] font-semibold font-mono text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded shrink-0">
                    {bp.citationStyle}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{bp.description}</p>
                <div className="text-[11px] text-slate-500">
                  Locks: {bp.lockedSectionKinds.map((k) => k.replace(/_/g, ' ')).join(', ')}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                  <span className="text-[10px] text-slate-400">
                    {bp.isBuiltIn ? 'Built-in standard' : bp.contributorNote || 'Community / saved blueprint'}
                  </span>
                  <div className="flex items-center gap-2">
                    {!bp.isBuiltIn && (
                      <button
                        type="button"
                        onClick={() => onDeleteManifest(bp.id)}
                        aria-label={`Delete ${bp.name}`}
                        className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!hasTemplate}
                      onClick={() => {
                        onApplyManifest(bp);
                        setAppliedId(bp.id);
                        setTimeout(() => setAppliedId(null), 2000);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold text-white bg-indigo-700 rounded-md hover:bg-indigo-800 disabled:opacity-50"
                    >
                      {appliedId === bp.id ? (
                        <>
                          <Check className="w-3 h-3" />
                          <span>Applied</span>
                        </>
                      ) : (
                        <span>Apply Rules</span>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            ))}
            {filtered.length === 0 && (
              <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-xl">
                No matching manifests found.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
