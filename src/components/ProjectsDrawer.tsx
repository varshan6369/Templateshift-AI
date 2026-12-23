import React, { useEffect, useState } from 'react';
import { Copy, FolderOpen, Plus, Save, Trash2, X } from 'lucide-react';
import type { SavedProjectSummary } from '../lib/projectLibrary';

interface ProjectsDrawerProps {
  open: boolean;
  onClose: () => void;
  projects: SavedProjectSummary[];
  activeProjectId: string | null;
  defaultSaveName: string;
  hasActiveWork: boolean;
  isBusy: boolean;
  onSaveCurrent: (name: string, overwriteId?: string) => Promise<void>;
  onOpenProject: (id: string) => Promise<void>;
  onDuplicateProject: (id: string) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onStartNewProject: () => void;
}

export const ProjectsDrawer: React.FC<ProjectsDrawerProps> = ({
  open,
  onClose,
  projects,
  activeProjectId,
  defaultSaveName,
  hasActiveWork,
  isBusy,
  onSaveCurrent,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onStartNewProject,
}) => {
  const [saveName, setSaveName] = useState(defaultSaveName);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSaveName(defaultSaveName);
      setConfirmDeleteId(null);
    }
  }, [open, defaultSaveName]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Local Project Library"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-md h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Local Projects</h2>
            <p className="text-xs text-slate-500">
              Saved privately in your browser (IndexedDB · zero cloud cost)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close projects panel"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 flex-1 overflow-y-auto">
          {/* Save Current */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="text-xs font-semibold text-slate-800">
              Save Current Workspace
            </div>
            <input
              type="text"
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="e.g., Chapter 2 — Literature Review"
              aria-label="Project name"
              className="w-full px-3 py-2 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-600/25 focus:border-indigo-600"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isBusy || !hasActiveWork}
                onClick={() => onSaveCurrent(saveName)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 rounded-md hover:bg-indigo-800 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save as New</span>
              </button>
              {activeProjectId && (
                <button
                  type="button"
                  disabled={isBusy || !hasActiveWork}
                  onClick={() => onSaveCurrent(saveName, activeProjectId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50 disabled:opacity-50"
                >
                  <span>Update Active</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onStartNewProject();
                  onClose();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-md ml-auto"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Blank</span>
              </button>
            </div>
          </div>

          {/* Saved List */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-600">
              Saved in This Browser ({projects.length})
            </div>

            {projects.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 text-xs text-slate-500">
                No saved projects yet. Save your active thesis chapter or paper above to switch between multiple drafts anytime.
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                {projects.map((p) => {
                  const isActive = p.id === activeProjectId;
                  const confirming = confirmDeleteId === p.id;
                  return (
                    <li key={p.id} className={`p-3.5 space-y-2 ${isActive ? 'bg-indigo-50/50' : ''}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {p.name}
                            {isActive && (
                              <span className="ml-1.5 text-[10px] font-medium text-indigo-700">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {p.templateFileName} · {p.doneCount}/{p.sectionCount} sections
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                            Updated {new Date(p.updatedAt).toLocaleString()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onOpenProject(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-indigo-800 bg-white border border-indigo-200 rounded-md hover:bg-indigo-50 disabled:opacity-50"
                        >
                          <FolderOpen className="w-3 h-3" />
                          <span>Open</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onDuplicateProject(p.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md disabled:opacity-50"
                          title="Duplicate project"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (!confirming) {
                              setConfirmDeleteId(p.id);
                              return;
                            }
                            setConfirmDeleteId(null);
                            onDeleteProject(p.id);
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md ml-auto disabled:opacity-50 ${
                            confirming
                              ? 'bg-red-600 text-white hover:bg-red-700'
                              : 'text-slate-500 hover:text-red-700 hover:bg-red-50'
                          }`}
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{confirming ? 'Confirm' : 'Delete'}</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
