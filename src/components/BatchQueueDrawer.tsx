import React, { useRef } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  Play,
  Plus,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { SessionProject } from '../types/workspace';

export type BatchJobStatus = 'queued' | 'running' | 'done' | 'paused' | 'error';

export interface BatchThesisJob {
  id: string;
  jobTitle: string;
  project: SessionProject;
  status: BatchJobStatus;
  completedSections: number;
  totalSections: number;
  progressText: string;
  errorMessage?: string;
  finishedAt?: string;
}

export const MAX_BATCH_QUEUE_SIZE = 10;

interface BatchQueueDrawerProps {
  open: boolean;
  onClose: () => void;
  jobs: BatchThesisJob[];
  isRunningBatch: boolean;
  hasActiveTemplate: boolean;
  onEnqueueCurrent: () => void;
  onImportSessionFiles: (files: FileList | File[]) => Promise<void>;
  onStartBatch: () => Promise<void>;
  onStopBatch: () => void;
  onRemoveJob: (id: string) => void;
  onClearCompleted: () => void;
  onDownloadJobDocx: (job: BatchThesisJob) => Promise<void>;
  onLoadJobIntoEditor: (job: BatchThesisJob) => void;
  errorMessage?: string | null;
}

export const BatchQueueDrawer: React.FC<BatchQueueDrawerProps> = ({
  open,
  onClose,
  jobs,
  isRunningBatch,
  hasActiveTemplate,
  onEnqueueCurrent,
  onImportSessionFiles,
  onStartBatch,
  onStopBatch,
  onRemoveJob,
  onClearCompleted,
  onDownloadJobDocx,
  onLoadJobIntoEditor,
  errorMessage,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const doneCount = jobs.filter((j) => j.status === 'done').length;
  const pendingCount = jobs.filter((j) => j.status === 'queued' || j.status === 'paused' || j.status === 'error').length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Batch Thesis Queue"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white w-full max-w-xl h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Layers className="w-4 h-4 text-indigo-700 shrink-0" />
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Batch Queue ({jobs.length}/{MAX_BATCH_QUEUE_SIZE})
              </h2>
              <p className="text-xs text-slate-500">
                Queue up to 10 theses for sequential overnight adaptation
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch queue"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 flex-1 overflow-y-auto">
          {errorMessage && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {errorMessage}
            </div>
          )}

          {/* Add & Control bar */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!hasActiveTemplate || jobs.length >= MAX_BATCH_QUEUE_SIZE || isRunningBatch}
                onClick={onEnqueueCurrent}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-800 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-50 disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Current Thesis</span>
              </button>

              <input
                ref={fileRef}
                type="file"
                multiple
                accept=".json,application/json"
                className="hidden"
                onChange={async (e) => {
                  if (e.target.files?.length) {
                    await onImportSessionFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                disabled={jobs.length >= MAX_BATCH_QUEUE_SIZE || isRunningBatch}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import .json Files</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
              <span className="text-[11px] text-slate-600 tabular-nums">
                {doneCount} completed · {pendingCount} pending · Keep this tab open while running
              </span>
              <div className="flex items-center gap-2">
                {doneCount > 0 && !isRunningBatch && (
                  <button
                    type="button"
                    onClick={onClearCompleted}
                    className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md"
                  >
                    Clear Done
                  </button>
                )}
                {isRunningBatch ? (
                  <button
                    type="button"
                    onClick={onStopBatch}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-red-700 rounded-lg hover:bg-red-800"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    <span>Pause Queue</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={pendingCount === 0}
                    onClick={onStartBatch}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 disabled:opacity-50"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Run Queue</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Queue list */}
          {jobs.length === 0 ? (
            <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 text-xs text-slate-500">
              Queue is empty. Add your active workspace or import saved thesis <code>.json</code> session files (up to 10 jobs) to process them sequentially using your selected Gemini model &amp; pacing delay.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
              {jobs.map((job, idx) => (
                <li key={job.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                        <span className="font-mono text-slate-400">#{idx + 1}</span>
                        <span className="truncate">{job.jobTitle}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate tabular-nums">
                        {job.project.template?.fileName || 'No template'} · {job.completedSections}/
                        {job.totalSections} sections
                        {job.progressText ? ` · ${job.progressText}` : ''}
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-1">
                      {job.status === 'running' && (
                        <Loader2 className="w-4 h-4 text-indigo-600 animate-spin" />
                      )}
                      {job.status === 'done' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      )}
                      {job.status === 'error' && (
                        <AlertCircle className="w-4 h-4 text-red-600" />
                      )}
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wide ${
                          job.status === 'done'
                            ? 'text-emerald-700'
                            : job.status === 'running'
                            ? 'text-indigo-700'
                            : job.status === 'error'
                            ? 'text-red-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {job.status}
                      </span>
                    </div>
                  </div>

                  {job.totalSections > 0 && (
                    <progress
                      max={job.totalSections}
                      value={job.completedSections}
                      aria-label={`Progress for ${job.jobTitle}`}
                      className={`block h-1.5 w-full overflow-hidden rounded-full bg-slate-200 [&::-webkit-progress-bar]:bg-slate-200 [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-value]:rounded-full ${
                        job.status === 'done'
                          ? '[&::-webkit-progress-value]:bg-emerald-500 [&::-moz-progress-bar]:bg-emerald-500'
                          : job.status === 'error'
                          ? '[&::-webkit-progress-value]:bg-red-500 [&::-moz-progress-bar]:bg-red-500'
                          : '[&::-webkit-progress-value]:bg-indigo-600 [&::-moz-progress-bar]:bg-indigo-600'
                      }`}
                    />
                  )}

                  {job.errorMessage && (
                    <p className="text-[11px] text-red-700">{job.errorMessage}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isRunningBatch}
                      onClick={() => onLoadJobIntoEditor(job)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-indigo-800 bg-white border border-indigo-200 rounded hover:bg-indigo-50 disabled:opacity-50"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Open</span>
                    </button>
                    <button
                      type="button"
                      disabled={job.status === 'running'}
                      onClick={() => onDownloadJobDocx(job)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Download className="w-3 h-3" />
                      <span>Export .docx</span>
                    </button>
                    <button
                      type="button"
                      disabled={job.status === 'running'}
                      onClick={() => onRemoveJob(job.id)}
                      aria-label={`Remove ${job.jobTitle} from queue`}
                      className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded ml-auto disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
