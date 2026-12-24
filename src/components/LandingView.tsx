import React from 'react';
import { ArrowRight, FileCheck2, Lock, ShieldCheck } from 'lucide-react';

interface LandingViewProps {
  onStartWorkspace: () => void;
  onTrySample: () => void;
  hasActiveDraft: boolean;
  onResumeDraft?: () => void;
  isLoadingSample?: boolean;
}

const WORKFLOW_STEPS = [
  {
    number: '01.',
    title: 'Lock Format & Names',
    description:
      'Upload a reference DOCX or PDF template. Automatically lock university headers, emblems, ethics approvals, author names, and banned old-topic terms.',
  },
  {
    number: '02.',
    title: 'Ground With Real Sources',
    description:
      'Upload source papers or gather verifiable literature into Evidence Cards. Confirm DOIs and PMIDs live against Crossref and PubMed before drafting.',
  },
  {
    number: '03.',
    title: 'Adapt Section by Section',
    description:
      'Rewrite topic-specific chapters while preserving margins, fonts, tables, styles, and multilingual scripts. Sensitive primary data stays frozen verbatim.',
  },
  {
    number: '04.',
    title: 'Audit, Cite & Export',
    description:
      'Audit rewritten sections for surviving old-topic terms, renumber citations across chapters, review inline similarity highlights, and export lossless DOCX plus supervisor diff HTML.',
  },
];

const SAFEGUARDS = [
  {
    title: 'Byte-identical media and XML styles',
    description:
      'Only targeted text runs change inside word/document.xml. Embedded crests, signatures, themes, page sizes, and styles.xml remain intact.',
  },
  {
    title: 'Leakage & word-boundary audit (rewritten scope)',
    description:
      'Banned old-topic terms are checked with escaped regex word boundaries across parsed body text, headers, and footers (footnotes, endnotes, and graphics are not scanned).',
  },
  {
    title: 'Automatic DOCX metadata scrubbing',
    description:
      'Hidden author properties, company tags, review comments, tracked changes, and RSID identifiers are stripped on import and export.',
  },
  {
    title: 'Live PubMed & Crossref verification',
    description:
      'Cross-check in-text citations against your reference cards, sync Vancouver/IEEE/APA numbering, and export clean BibTeX or RIS for Zotero.',
  },
  {
    title: 'Supervisor diff report & AI disclosure',
    description:
      'Export a zero-script HTML review packet showing side-by-side changes, optional Turnitin or Copyleaks summaries, and a sign-off block.',
  },
  {
    title: 'Local-first storage & server-side keys',
    description:
      'Projects stay in your browser IndexedDB with JSON backup. API keys stay strictly on the server with per-IP rate limiting and payload guards.',
  },
];

const AUDIENCES = [
  {
    label: 'University & PhD Students',
    summary:
      'Adapt departmental thesis structures for new research topics without losing strict formatting rules, bilingual appendices, or citation accuracy.',
  },
  {
    label: 'Research Supervisors & Guides',
    summary:
      'Inspect adapted chapters via a self-contained HTML diff report showing exact edits, locked institutional blocks, and citation verification notes.',
  },
  {
    label: 'Thesis & Formatting Desks',
    summary:
      'Reuse anonymized university manifest blueprints across cohorts and queue up to 10 thesis sessions sequentially without manual restyling.',
  },
];

export const LandingView: React.FC<LandingViewProps> = ({
  onStartWorkspace,
  onTrySample,
  hasActiveDraft,
  onResumeDraft,
  isLoadingSample = false,
}) => {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Three-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            TemplateShift AI
          </a>

          <nav
            aria-label="Page sections"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a href="#workflow" className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 ts-transition">
              Workflow
            </a>
            <a href="#safeguards" className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 ts-transition">
              Safeguards
            </a>
            <a href="#audience" className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0 ts-transition">
              Who It Serves
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={hasActiveDraft && onResumeDraft ? onResumeDraft : onStartWorkspace}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-md hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 whitespace-nowrap shrink-0 ts-transition"
            >
              {hasActiveDraft && onResumeDraft ? 'Resume Workspace' : 'Start Workspace'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Split */}
        <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-16 pb-20 lg:pt-20 lg:pb-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-10 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center">
              <p className="text-xs font-medium text-slate-500 mb-4">
                Lossless DOCX adaptation · Academic integrity checks · Local-first workspace
              </p>
              <h1
                className="font-display font-bold tracking-tight text-slate-900 leading-[1.08] mb-6"
                style={{ fontSize: 'clamp(2.25rem, 4.1vw, 3.5rem)', textWrap: 'balance' }}
              >
                Adapt academic templates without breaking formatting or losing locked names.
              </h1>
              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-[58ch] mb-8">
                Keep your university margins, emblems, headers, footers, and signed approvals
                untouched while rewriting topic-specific chapters against verified PubMed and
                Crossref sources.
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={onStartWorkspace}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-indigo-700 rounded-md hover:bg-indigo-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-700 whitespace-nowrap ts-transition"
                >
                  <span>Start Workspace</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={isLoadingSample}
                  onClick={onTrySample}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-400 whitespace-nowrap ts-transition"
                >
                  <span>{isLoadingSample ? 'Loading sample…' : 'Try Sample Thesis'}</span>
                </button>
              </div>
              {hasActiveDraft && onResumeDraft && (
                <button
                  type="button"
                  onClick={onResumeDraft}
                  className="mt-4 self-start text-xs font-medium text-indigo-700 hover:text-indigo-900 hover:underline underline-offset-4"
                >
                  Continue your current saved tab draft
                </button>
              )}
            </div>

            {/* Clean Typographic Schematic Preview (No fake scores/telemetry) */}
            <div className="lg:col-span-5 flex">
              <div className="w-full bg-white border border-slate-200 rounded-lg p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between text-xs text-slate-500 pb-4 border-b border-slate-200">
                    <span className="font-mono">word/document.xml</span>
                    <span>Lossless XML patch</span>
                  </div>

                  <div className="mt-5 space-y-4">
                    <div className="p-3.5 rounded-md bg-slate-50 border border-slate-200">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-600 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                          <Lock className="w-3.5 h-3.5 text-slate-500" />
                          Institutional Header
                        </span>
                        <span>Kept verbatim</span>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        Department of Community Health · Ethics Approval Certificate · Embedded
                        crest (<span className="font-mono">word/media/seal.png</span>)
                      </p>
                    </div>

                    <div className="p-3.5 rounded-md bg-indigo-50/70 border border-indigo-200/80">
                      <div className="flex items-center justify-between gap-2 text-xs text-indigo-800 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <FileCheck2 className="w-3.5 h-3.5 text-indigo-700" />
                          Chapter 1 Body Text
                        </span>
                        <span>Adapted safely</span>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        Rewritten for your new topic using grounded evidence cards with matching
                        citation style and approximate paragraph length.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-md bg-emerald-50/70 border border-emerald-200/80">
                      <div className="flex items-center justify-between gap-2 text-xs text-emerald-900 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                          Pre-Export Audit
                        </span>
                        <span>Ready to review</span>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">
                        Word-boundary leakage check, metadata scrub, formatted bibliography, and
                        supervisor diff report exported together.
                      </p>
                    </div>
                  </div>
                </div>

                <p className="mt-5 pt-4 border-t border-slate-100 text-xs text-slate-500">
                  Illustrative overview of how locked template parts and rewritten text are handled.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Workflow */}
        <section id="workflow" className="border-t border-slate-200 bg-white">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-16 lg:py-20">
            <div className="max-w-2xl mb-12">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-3">
                Four structured steps from template to submission-ready DOCX
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Every stage keeps human approval in front of destructive edits so institutional
                records, primary data, and verified citations stay accountable.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
              {WORKFLOW_STEPS.map((step) => (
                <div key={step.number} className="pt-5 border-t border-slate-200">
                  <p className="font-mono text-xs font-medium text-indigo-700 tabular-nums mb-2">
                    {step.number}
                  </p>
                  <h3 className="font-display text-base font-semibold text-slate-900 mb-2">
                    {step.title}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{step.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Safeguards */}
        <section id="safeguards" className="border-t border-slate-200 bg-slate-50">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-16 lg:py-20">
            <div className="max-w-2xl mb-12">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-3">
                Built around formatting fidelity and academic integrity
              </h2>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                Designed to catch leftover terminology, unverified citations, and hidden file
                metadata before a supervisor or examiner sees your draft.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-10 gap-y-8">
              {SAFEGUARDS.map((item) => (
                <div key={item.title} className="pb-6 border-b border-slate-200">
                  <h3 className="font-display text-base font-semibold text-slate-900 mb-2">
                    {item.title}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">{item.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Audiences */}
        <section id="audience" className="border-t border-slate-200 bg-white">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-16 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
              <div className="lg:col-span-4">
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mb-3">
                  Made for serious academic workflows
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  One local-first tool that handles single thesis chapters or queued batches for
                  university formatting teams.
                </p>
              </div>
              <div className="lg:col-span-8 space-y-6">
                {AUDIENCES.map((aud, idx) => (
                  <div
                    key={aud.label}
                    className={`flex flex-col sm:flex-row sm:items-baseline gap-2 sm:gap-8 ${
                      idx > 0 ? 'pt-6 border-t border-slate-200' : ''
                    }`}
                  >
                    <h3 className="sm:w-56 shrink-0 font-display text-base font-semibold text-slate-900">
                      {aud.label}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{aud.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="border-t border-slate-200 bg-slate-50">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-14 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 mb-1">
                Ready to adapt a template cleanly?
              </h2>
              <p className="text-sm text-slate-600">
                Open the workspace with your own DOCX/PDF or explore with the built-in sample
                thesis.
              </p>
            </div>
            <button
              type="button"
              onClick={onStartWorkspace}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-indigo-700 rounded-md hover:bg-indigo-800 whitespace-nowrap shrink-0 ts-transition"
            >
              <span>Open Workspace</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>TemplateShift AI · Lossless academic document adaptation</span>
          <span>Local-first projects · Server-side API credentials</span>
        </div>
      </footer>
    </div>
  );
};
