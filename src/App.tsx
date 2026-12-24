import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TopBar, type NavTab } from './components/TopBar';
import { LandingView } from './components/LandingView';
import { ConnectAIDrawer } from './components/ConnectAIDrawer';
import { ProjectsDrawer } from './components/ProjectsDrawer';
import { ManifestLibraryDrawer } from './components/ManifestLibraryDrawer';
import {
  BatchQueueDrawer,
  MAX_BATCH_QUEUE_SIZE,
  type BatchThesisJob,
} from './components/BatchQueueDrawer';
import { StepInputs } from './components/StepInputs';
import { StepManifest } from './components/StepManifest';
import { StepGrounding } from './components/StepGrounding';
import { StepRewrite } from './components/StepRewrite';
import { StepReviewExport } from './components/StepReviewExport';
import {
  exportLosslessDocxBlob,
  exportRebuiltDocxFromPdfBlob,
  parseDocxTemplateFile,
} from './lib/docxEngine';
import { buildAiDisclosureAppendix } from './lib/docSafety';
import {
  buildFormattedBibliography,
  renumberCitationsAcrossChapters,
} from './lib/citations';
import {
  applyUniversityManifestToTemplate,
  buildAnonymizedManifestBlueprint,
  deleteUniversityManifest,
  listUniversityManifests,
  parseManifestPackJson,
  saveUniversityManifest,
  serializeManifestPack,
  type UniversityManifestBlueprint,
} from './lib/manifestLibrary';
import {
  deleteProjectFromLibrary,
  duplicateProjectInLibrary,
  listSavedProjects,
  loadProjectFromLibrary,
  saveProjectToLibrary,
  type SavedProjectSummary,
} from './lib/projectLibrary';
import { parsePdfTemplateFile } from './lib/pdfEngine';
import { parseReferenceFile } from './lib/referenceParser';
import { createSampleDocxTemplate, createSampleReferenceFile } from './lib/sampleTemplate';
import {
  auditDocument,
  chunkReferenceFiles,
  sanitizeCsvOrFilename,
  selectRelevantChunks,
} from './lib/audit';
import { verifyDocumentPrecision } from './lib/precisionVerifier';
import {
  packSectionsIntoRewriteJobs,
  type PackedSectionRewriteJob,
} from './lib/rewriteOptimization';
import { buildRewriteBatches, isLexicalUnit } from './lib/sectionBuilder';
import {
  ApiClientError,
  buildGroundingSummaryApi,
  fetchAiProviders,
  fixLeakageUnitsApi,
  generateManifestApi,
  paraphraseUnitApi,
  resetAiProviderHealth,
  rewriteSectionUnitsApi,
  setActiveRoutingPreferences,
  testAiProviders,
  testAndLoadModelsApi,
} from './lib/apiClient';
import { normalizeRoutingPreferences } from './lib/aiRouter';
import {
  applyBulkSectionLock,
  applyBulkUnitLockInSection,
  isUnitEditable,
  normalizeEditPolicy,
  type BulkSectionLockPreset,
  type BulkUnitLockMode,
} from './lib/editControls';
import type {
  AccuracyMode,
  AiRoutingPreferences,
  AvailableModelInfo,
  EditPolicy,
  EvidenceCard,
  ExternalSimilarityReport,
  GroundingContext,
  LogEntry,
  PreservationManifest,
  ProviderHealthSnapshot,
  ReferenceFile,
  RewriteMode,
  SensitiveAction,
  SessionProject,
  SvgChartSpec,
  TemplateDocument,
  TopicConfig,
  VisualAsset,
  WorkflowStep,
} from './types/workspace';

const FALLBACK_WRITING_MODEL_ORDER = [
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
  'gemini-3.5-flash',
  'gemini-3-flash-preview',
  'gemini-4-hydrogen',
  'gemini-4-argon',
  'gemini-4-carbon',
];

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function createLog(
  level: LogEntry['level'],
  step: WorkflowStep,
  message: string,
  sectionId?: string
): LogEntry {
  return {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    level,
    step,
    message,
    sectionId,
  };
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const SESSION_DRAFT_KEY = 'templateshift_tab_draft_v1';
const AI_ROUTING_STORAGE_KEY = 'templateshift_ai_routing_v1';

function readInitialRoutingPreferences(): AiRoutingPreferences {
  try {
    const raw = window.localStorage.getItem(AI_ROUTING_STORAGE_KEY);
    if (!raw) return normalizeRoutingPreferences();
    return normalizeRoutingPreferences(JSON.parse(raw) as Partial<AiRoutingPreferences>);
  } catch {
    return normalizeRoutingPreferences();
  }
}

interface StoredTabDraft {
  savedAt: string;
  activeTab: NavTab;
  model: string;
  accuracyMode: AccuracyMode;
  enableSearchGrounding: boolean;
  concurrency: 1 | 2 | 3 | 4;
  pacingDelayMs: 0 | 1500 | 3000 | 5000;
  topic: TopicConfig;
  references: ReferenceFile[];
  template: TemplateDocument | null;
  manifest: PreservationManifest | null;
  grounding: GroundingContext | null;
  rewrittenTexts: Record<string, string>;
  editPolicy?: EditPolicy;
  includeBibliography?: boolean;
  includeAiDisclosure?: boolean;
  externalSimilarityReport?: ExternalSimilarityReport | null;
  logs: LogEntry[];
  slimTemplateOnly?: boolean;
}

function readInitialDraft(): StoredTabDraft | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTabDraft;
    if (!parsed || typeof parsed !== 'object' || (!parsed.template && !parsed.topic?.title)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export default function App() {
  const initialDraftRef = useRef<StoredTabDraft | null>(null);
  if (initialDraftRef.current === null && typeof window !== 'undefined') {
    initialDraftRef.current = readInitialDraft();
  }
  const restored = initialDraftRef.current;

  const [showLanding, setShowLanding] = useState<boolean>(
    () => !restored?.template && !restored?.topic?.title
  );
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    if (!restored?.template) return 'inputs';
    return restored.activeTab || 1;
  });
  const [connectAIOpen, setConnectAIOpen] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(() => {
    if (!restored) return null;
    return restored.slimTemplateOnly
      ? 'Restored your in-tab draft and rewritten text after refresh. Re-upload the original template file before final lossless .docx export.'
      : 'Restored your in-tab draft after refresh. Closing this tab clears everything automatically.';
  });

  const [model, setModel] = useState<string>(() => restored?.model || 'gemini-3.1-flash-lite');
  const [availableModels, setAvailableModels] = useState<AvailableModelInfo[]>([]);
  const [accuracyMode, setAccuracyMode] = useState<AccuracyMode>(() => restored?.accuracyMode || 'balanced');
  const [enableSearchGrounding, setEnableSearchGrounding] = useState<boolean>(
    () => restored?.enableSearchGrounding ?? true
  );
  const [concurrency, setConcurrency] = useState<1 | 2 | 3 | 4>(() => {
    const c = restored?.concurrency;
    return c === 1 || c === 2 || c === 3 || c === 4 ? c : 4;
  });
  const [pacingDelayMs, setPacingDelayMs] = useState<0 | 1500 | 3000 | 5000>(() => {
    const p = restored?.pacingDelayMs;
    return p === 0 || p === 1500 || p === 3000 || p === 5000 ? p : 0;
  });

  const [connectionStatus, setConnectionStatus] = useState<{
    state: 'idle' | 'testing' | 'ok' | 'error';
    message: string;
  }>({ state: 'idle', message: '' });
  const [serverKeyConfigured, setServerKeyConfigured] = useState<boolean | null>(null);
  const [routingPreferences, setRoutingPreferences] = useState<AiRoutingPreferences>(() =>
    typeof window !== 'undefined' ? readInitialRoutingPreferences() : normalizeRoutingPreferences()
  );
  const [providers, setProviders] = useState<ProviderHealthSnapshot[]>([]);
  const [isTestingProviders, setIsTestingProviders] = useState(false);

  useEffect(() => {
    setActiveRoutingPreferences(routingPreferences);
    try {
      window.localStorage.setItem(AI_ROUTING_STORAGE_KEY, JSON.stringify(routingPreferences));
    } catch {
      // ignore storage errors
    }
  }, [routingPreferences]);

  const refreshProviders = useCallback(async () => {
    try {
      const data = await fetchAiProviders();
      if (Array.isArray(data.providers)) {
        setProviders(data.providers);
        const anyConfigured = data.providers.some((p) => p.configured);
        setServerKeyConfigured(anyConfigured);
      }
    } catch {
      // Keep previous snapshot if server is temporarily unreachable
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkHealth = async () => {
      try {
        const res = await fetch('/api/health');
        if (!res.ok) return;
        const data = (await res.json()) as { configured?: boolean };
        if (!cancelled && typeof data.configured === 'boolean') {
          setServerKeyConfigured(data.configured);
        }
      } catch {
        // Leave unknown if server is unreachable
      }
      if (!cancelled) {
        await refreshProviders();
      }
    };
    if (connectAIOpen || serverKeyConfigured === null) {
      void checkHealth();
    }
    return () => {
      cancelled = true;
    };
  }, [connectAIOpen, serverKeyConfigured, refreshProviders]);

  const [topic, setTopic] = useState<TopicConfig>(
    () =>
      restored?.topic || {
        title: '',
        notes: '',
        citationStyle: 'Auto-match',
        population: '',
      }
  );
  const [references, setReferences] = useState<ReferenceFile[]>(
    () => (Array.isArray(restored?.references) ? restored!.references : [])
  );
  const [template, setTemplate] = useState<TemplateDocument | null>(() => restored?.template ?? null);
  const [manifest, setManifest] = useState<PreservationManifest | null>(() => restored?.manifest ?? null);
  const [grounding, setGrounding] = useState<GroundingContext | null>(() => restored?.grounding ?? null);
  const [rewrittenTexts, setRewrittenTexts] = useState<Record<string, string>>(
    () => restored?.rewrittenTexts ?? {}
  );
  const [editPolicy, setEditPolicy] = useState<EditPolicy>(() =>
    normalizeEditPolicy(restored?.editPolicy)
  );
  const [includeBibliography, setIncludeBibliography] = useState<boolean>(
    () => restored?.includeBibliography ?? true
  );
  const [includeAiDisclosure, setIncludeAiDisclosure] = useState<boolean>(
    () => restored?.includeAiDisclosure ?? true
  );
  const [externalSimilarityReport, setExternalSimilarityReport] =
    useState<ExternalSimilarityReport | null>(() => restored?.externalSimilarityReport ?? null);
  const [logs, setLogs] = useState<LogEntry[]>(() => (Array.isArray(restored?.logs) ? restored!.logs : []));

  const [projectsOpen, setProjectsOpen] = useState(false);
  const [savedProjects, setSavedProjects] = useState<SavedProjectSummary[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [isLibraryBusy, setIsLibraryBusy] = useState(false);

  const [manifestLibraryOpen, setManifestLibraryOpen] = useState(false);
  const [universityManifests, setUniversityManifests] = useState<UniversityManifestBlueprint[]>([]);

  const [batchOpen, setBatchOpen] = useState(false);
  const [batchJobs, setBatchJobs] = useState<BatchThesisJob[]>([]);
  const [isRunningBatch, setIsRunningBatch] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    void listSavedProjects().then(setSavedProjects);
    void listUniversityManifests().then(setUniversityManifests);
  }, []);

  const [isLoadingTemplate, setIsLoadingTemplate] = useState(false);
  const [isLoadingRefs, setIsLoadingRefs] = useState(false);
  const [isGeneratingManifest, setIsGeneratingManifest] = useState(false);
  const [isBuildingGrounding, setIsBuildingGrounding] = useState(false);
  const [isSearchingMore, setIsSearchingMore] = useState(false);
  const [isRunningAll, setIsRunningAll] = useState(false);
  const [isRunningPipeline, setIsRunningPipeline] = useState(false);
  const [pipelineStatusText, setPipelineStatusText] = useState('');
  const [isBulkRewritingFlagged, setIsBulkRewritingFlagged] = useState(false);
  const [isFixingLeakage, setIsFixingLeakage] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [hasModelUnavailableError, setHasModelUnavailableError] = useState(false);
  const [progressText, setProgressText] = useState('');

  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [focusedUnitId, setFocusedUnitId] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  // Auto-save active draft to sessionStorage only (survives accidental refresh, wipes when tab closes)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        if (!template && !topic.title.trim()) {
          window.sessionStorage.removeItem(SESSION_DRAFT_KEY);
          return;
        }
        const fullDraft: StoredTabDraft = {
          savedAt: new Date().toISOString(),
          activeTab,
          model,
          accuracyMode,
          enableSearchGrounding,
          concurrency,
          pacingDelayMs,
          topic,
          references,
          template,
          manifest,
          grounding,
          rewrittenTexts,
          editPolicy,
          includeBibliography,
          includeAiDisclosure,
          externalSimilarityReport,
          logs: logs.slice(0, 60),
        };
        try {
          window.sessionStorage.setItem(SESSION_DRAFT_KEY, JSON.stringify(fullDraft));
        } catch {
          // Graceful fallback if raw binary/page PNGs exceed tab sessionStorage quota
          const slimTemplate = template
            ? {
                ...template,
                originalDocxBase64: undefined,
                rawXmlEntries: undefined,
                pdfPages: undefined,
                assets: template.assets.map((a) => ({ ...a, dataUrl: '', replacementDataUrl: undefined })),
              }
            : null;
          window.sessionStorage.setItem(
            SESSION_DRAFT_KEY,
            JSON.stringify({ ...fullDraft, template: slimTemplate, slimTemplateOnly: true })
          );
        }
      } catch {
        // Never disrupt active work if browser blocks sessionStorage
      }
    }, isRunningAll || isRunningPipeline ? 2500 : 500);
    return () => window.clearTimeout(timer);
  }, [
    isRunningAll,
    isRunningPipeline,
    activeTab,
    model,
    accuracyMode,
    enableSearchGrounding,
    concurrency,
    pacingDelayMs,
    topic,
    references,
    template,
    manifest,
    grounding,
    rewrittenTexts,
    editPolicy,
    includeBibliography,
    includeAiDisclosure,
    externalSimilarityReport,
    logs,
  ]);

  const handleNewSession = () => {
    abortControllerRef.current?.abort();
    try {
      window.sessionStorage.removeItem(SESSION_DRAFT_KEY);
    } catch {
      // ignore storage errors
    }
    setTopic({ title: '', notes: '', citationStyle: 'Auto-match', population: '' });
    setReferences([]);
    setTemplate(null);
    setManifest(null);
    setGrounding(null);
    setRewrittenTexts({});
    setExternalSimilarityReport(null);
    setLogs([]);
    setSelectedSectionId(null);
    setFocusedUnitId(null);
    setErrorBanner(null);
    setSearchNotice(null);
    setSessionNotice(null);
    setProgressText('');
    setActiveTab('inputs');
  };

  const pushLog = useCallback(
    (level: LogEntry['level'], step: WorkflowStep, message: string, sectionId?: string) => {
      setLogs((prev) => [createLog(level, step, message, sectionId), ...prev].slice(0, 120));
    },
    []
  );

  const evidenceCards = grounding?.evidenceCards ?? [];

  // Compute live quality audit and precision verification once active writing waves settle
  // so batch commits do not stall the UI thread mid-rewrite
  const audit = useMemo(() => {
    if (!template || isRunningAll) return null;
    return auditDocument(template, manifest, rewrittenTexts, evidenceCards, editPolicy);
  }, [template, manifest, rewrittenTexts, evidenceCards, editPolicy, isRunningAll]);

  const precisionSummary = useMemo(() => {
    if (!template || isRunningAll) return null;
    return verifyDocumentPrecision(
      template,
      manifest,
      rewrittenTexts,
      evidenceCards,
      references,
      editPolicy
    );
  }, [template, manifest, rewrittenTexts, evidenceCards, references, editPolicy, isRunningAll]);

  const allReferenceChunks = useMemo(() => chunkReferenceFiles(references), [references]);

  useEffect(() => {
    if (template && template.sections.length > 0 && !selectedSectionId) {
      setSelectedSectionId(template.sections[0].id);
    }
  }, [template, selectedSectionId]);

  const handleTestAllProviders = async () => {
    setIsTestingProviders(true);
    try {
      const res = await testAiProviders(undefined, model);
      if (Array.isArray(res.providers)) {
        setProviders(res.providers);
        setServerKeyConfigured(res.providers.some((p) => p.configured));
      }
      const okCount = res.results.filter((r) => r.ok).length;
      const total = res.results.length;
      if (total > 0) {
        setConnectionStatus({
          state: okCount > 0 ? 'ok' : 'error',
          message:
            okCount > 0
              ? `${okCount} of ${total} configured provider(s) responded.`
              : `0 of ${total} configured provider(s) responded. Check server logs or env keys.`,
        });
      }
    } catch (err) {
      setConnectionStatus({
        state: 'error',
        message: err instanceof Error ? err.message : 'Provider test failed.',
      });
    } finally {
      setIsTestingProviders(false);
    }
  };

  const handleResetProviderHealth = async () => {
    try {
      const res = await resetAiProviderHealth();
      if (Array.isArray(res.providers)) {
        setProviders(res.providers);
      }
      setConnectionStatus({ state: 'idle', message: 'Health cooldowns reset.' });
    } catch (err) {
      setConnectionStatus({
        state: 'error',
        message: err instanceof Error ? err.message : 'Could not reset provider health.',
      });
    }
  };

  const handleTestAndLoadModels = async () => {
    setConnectionStatus({ state: 'testing', message: 'Testing…' });
    try {
      const res = await testAndLoadModelsApi(model);
      setAvailableModels(res.models || []);
      setHasModelUnavailableError(false);
      if (res.modelFallbackUsed && res.model) {
        setModel(res.model);
        if (res.fallbackNotice) pushLog('info', 3, res.fallbackNotice);
      }
      setConnectionStatus({ state: 'ok', message: res.message });
      void refreshProviders();
    } catch (err) {
      setConnectionStatus({
        state: 'error',
        message: err instanceof Error ? err.message : 'Connection failed.',
      });
    }
  };

  const handleSwitchToNextWorkingModel = () => {
    const candidates =
      availableModels.length > 0
        ? availableModels.filter((m) => !m.isImageModel).map((m) => m.id)
        : FALLBACK_WRITING_MODEL_ORDER;
    const idx = candidates.indexOf(model);
    const nextModel = candidates[(idx + 1) % candidates.length] || 'gemini-3-flash-preview';
    setModel(nextModel);
    setHasModelUnavailableError(false);
    setErrorBanner(null);
    pushLog('info', 3, `Switched writing model to ${nextModel}.`);
  };

  const handleAddReferenceFiles = async (files: FileList | File[]) => {
    setErrorBanner(null);
    setIsLoadingRefs(true);
    try {
      const parsed: ReferenceFile[] = [];
      for (const file of Array.from(files)) {
        const ref = await parseReferenceFile(file);
        parsed.push(ref);
      }
      setReferences((prev) => [...prev, ...parsed]);
      pushLog('success', 2, `Added ${parsed.length} research paper(s).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not read research paper.');
    } finally {
      setIsLoadingRefs(false);
    }
  };

  const handleUploadTemplateFile = async (file: File) => {
    setErrorBanner(null);
    setIsLoadingTemplate(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase();
      const doc =
        ext === 'pdf'
          ? await parsePdfTemplateFile(file)
          : await parseDocxTemplateFile(file, file.name);

      setTemplate(doc);
      setManifest(null);
      setGrounding(null);
      setRewrittenTexts({});
      setSelectedSectionId(doc.sections[0]?.id ?? null);
      const scrubMsg = doc.metadataScrub?.scrubbed
        ? ` Metadata scrubbed (${doc.metadataScrub.notes.join(', ')}).`
        : '';
      pushLog(
        'success',
        1,
        `Loaded ${doc.format.toUpperCase()} template "${doc.fileName}" (${doc.pageCount} pages, ${doc.sections.length} sections, ${doc.tables.length} tables, ${doc.assets.length} visuals).${scrubMsg}`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not inspect template file.');
    } finally {
      setIsLoadingTemplate(false);
    }
  };

  const handleLoadSampleWorkspace = async () => {
    setErrorBanner(null);
    setIsLoadingTemplate(true);
    try {
      const sampleTpl = await createSampleDocxTemplate();
      const sampleRef = createSampleReferenceFile();
      setTemplate(sampleTpl);
      setReferences([sampleRef]);
      setTopic({
        title:
          'A Descriptive Study to Assess Workplace Ergonomics and Musculoskeletal Discomfort Among IT Professionals in Chennai',
        notes:
          'Cross-sectional survey design, formal academic nursing style. Keep Appendix A translated naturally in Tamil and keep institutional/author names locked.',
        citationStyle: 'Vancouver',
        population: 'IT Professionals, Chennai',
      });
      setManifest(null);
      setGrounding(null);
      setRewrittenTexts({});
      setSelectedSectionId(sampleTpl.sections[0]?.id ?? null);
      setShowLanding(false);
      setActiveTab('inputs');
      pushLog('info', 1, 'Loaded sample thesis .docx template and reference evidence summary.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not build sample template.');
    } finally {
      setIsLoadingTemplate(false);
    }
  };

  const handleGenerateManifest = async (): Promise<PreservationManifest | null> => {
    if (!template) return null;
    setErrorBanner(null);
    setIsGeneratingManifest(true);
    try {
      const built = await generateManifestApi(template, topic, {
        model,
        accuracyMode,
        enableSearchGrounding,
      });
      setManifest(built);
      if (built.sourceModel && built.sourceModel !== model) {
        setModel(built.sourceModel);
        pushLog('info', 1, `Automatically switched to ${built.sourceModel} because ${model} was rate-limited or busy.`);
      }
      pushLog(
        'success',
        1,
        `Locked ${built.lockedEntities.length} names and flagged ${built.bannedTerms.length} old-topic words to remove.`
      );
      return built;
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'model_unavailable') {
        setHasModelUnavailableError(true);
      }
      const msg = err instanceof Error ? err.message : 'Template scan failed.';
      setErrorBanner(msg);
      pushLog('error', 1, msg);
      return null;
    } finally {
      setIsGeneratingManifest(false);
    }
  };

  const handleBuildGrounding = async (): Promise<EvidenceCard[] | null> => {
    setErrorBanner(null);
    setSearchNotice(null);
    setIsBuildingGrounding(true);
    try {
      const result = await buildGroundingSummaryApi(topic, references, {
        model,
        accuracyMode,
        enableSearchGrounding,
      });
      setGrounding(result.grounding);
      if (result.fallbackNotice && result.modelUsed) {
        setModel(result.modelUsed);
        pushLog('info', 2, result.fallbackNotice);
      }
      if (result.note) setSearchNotice(result.note);
      pushLog(
        result.searchFallbackUsed ? 'warning' : 'success',
        2,
        result.searchFallbackUsed
          ? `Built Evidence Sheet with ${result.grounding.evidenceCards.length} card(s) (live web search quota unavailable — verify citations).`
          : `Built Evidence Sheet with ${result.grounding.evidenceCards.length} verified card(s).`
      );
      return result.grounding.evidenceCards;
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'model_unavailable') {
        setHasModelUnavailableError(true);
      }
      const msg = err instanceof Error ? err.message : 'Could not build Evidence Sheet.';
      setErrorBanner(msg);
      pushLog('error', 2, msg);
      return null;
    } finally {
      setIsBuildingGrounding(false);
    }
  };

  const handleSearchMoreSources = async () => {
    setErrorBanner(null);
    setIsSearchingMore(true);
    try {
      const existingTitles = evidenceCards.map((c) => `${c.authorYear} ${c.journalOrSource}`);
      const result = await buildGroundingSummaryApi(
        topic,
        references,
        {
          model,
          accuracyMode,
          enableSearchGrounding: true,
        },
        { searchMore: true, excludeTitles: existingTitles }
      );
      const more = result.grounding;
      if (result.note) setSearchNotice(result.note);
      setGrounding((prev) => {
        const mergedCards = [
          ...(prev?.evidenceCards ?? []),
          ...more.evidenceCards.filter(
            (nc) => !(prev?.evidenceCards ?? []).some((ec) => ec.keyFact === nc.keyFact)
          ),
        ];
        const mergedCitations = [...(prev?.citations ?? []), ...more.citations];
        const mergedWeb = [...(prev?.webSources ?? []), ...more.webSources];
        return {
          keyFacts: [...(prev?.keyFacts ?? []), ...more.keyFacts],
          citations: mergedCitations,
          evidenceCards: mergedCards,
          searchQueriesUsed: [...(prev?.searchQueriesUsed ?? []), ...more.searchQueriesUsed],
          webSources: mergedWeb,
          builtAt: new Date().toISOString(),
        };
      });
      pushLog('success', 2, `Added ${more.evidenceCards.length} additional source card(s).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not find more sources.');
    } finally {
      setIsSearchingMore(false);
    }
  };

  const handleUpdateEvidenceCards = (nextCards: EvidenceCard[]) => {
    setGrounding((prev) => ({
      keyFacts: prev?.keyFacts ?? [],
      citations: prev?.citations ?? [],
      evidenceCards: nextCards,
      searchQueriesUsed: prev?.searchQueriesUsed ?? [],
      webSources: prev?.webSources ?? [],
      builtAt: prev?.builtAt ?? new Date().toISOString(),
    }));
  };

  const handleAddSnippedAsset = (asset: VisualAsset) => {
    setTemplate((prev) => (prev ? { ...prev, assets: [...prev.assets, asset] } : prev));
    pushLog('success', 1, `Snipped "${asset.name}" from original PDF page ${asset.pageNumber}.`);
  };

  const handleRemoveAsset = (assetId: string) => {
    setTemplate((prev) =>
      prev ? { ...prev, assets: prev.assets.filter((a) => a.id !== assetId) } : prev
    );
  };

  const handleTogglePdfPageKeepOriginal = (pageNumber: number) => {
    setTemplate((prev) =>
      prev
        ? {
            ...prev,
            pdfPages: (prev.pdfPages ?? []).map((p) =>
              p.pageNumber === pageNumber ? { ...p, keepOriginalPage: !p.keepOriginalPage } : p
            ),
          }
        : prev
    );
  };

  const handleUpdateSectionChartSpec = (sectionId: string, chartSpec: SvgChartSpec | undefined) => {
    updateSectionStatus(sectionId, { chartSpec });
  };

  const updateSectionStatus = (
    sectionId: string,
    patch: Partial<TemplateDocument['sections'][number]>
  ) => {
    setTemplate((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s)),
          }
        : prev
    );
  };

  const updateSectionsStatus = (
    sectionIds: string[],
    patch: Partial<TemplateDocument['sections'][number]>
  ) => {
    const idSet = new Set(sectionIds);
    setTemplate((prev) =>
      prev
        ? {
            ...prev,
            sections: prev.sections.map((s) => (idSet.has(s.id) ? { ...s, ...patch } : s)),
          }
        : prev
    );
  };

  const rewriteJobInternal = async (
    job: PackedSectionRewriteJob,
    signal?: AbortSignal,
    rewriteMode: RewriteMode = 'rewrite',
    overrides?: {
      manifestOverride?: PreservationManifest | null;
      evidenceCardsOverride?: EvidenceCard[];
    }
  ): Promise<void> => {
    if (!template) return;
    const primary = job.primarySection;
    const jobLabel = job.isMultiSection
      ? `${job.sections.length} compact sections (${primary.title} + ${job.sections.length - 1} more)`
      : `"${primary.title}"`;

    if (
      !job.isMultiSection &&
      (primary.keepOriginalUnchanged || (primary.sensitive && primary.sensitiveAction === 'keep_original'))
    ) {
      updateSectionsStatus(job.sectionIds, { status: 'skipped', lastError: undefined });
      pushLog('info', 3, `Kept section "${primary.title}" unchanged.`, primary.id);
      return;
    }

    const units = job.units;
    if (units.length === 0) {
      updateSectionsStatus(job.sectionIds, { status: 'skipped', lastError: undefined });
      return;
    }

    updateSectionsStatus(job.sectionIds, { status: 'processing', lastError: undefined });

    const effectiveManifest =
      overrides?.manifestOverride !== undefined ? overrides.manifestOverride : manifest;
    const effectiveCards =
      overrides?.evidenceCardsOverride !== undefined ? overrides.evidenceCardsOverride : evidenceCards;

    const lockedEntities = (effectiveManifest?.lockedEntities ?? [])
      .filter((e) => e.locked && (effectiveManifest?.keepExactNamesLocked ?? true))
      .map((e) => e.value);

    const bannedTerms = (effectiveManifest?.bannedTerms ?? [])
      .filter((b) => b.active)
      .map((b) => b.term);

    const sectionWordSum = units.reduce((sum, u) => sum + (u.wordCount || 0), 0);
    const hasSubstantiveBody = job.sections.some(
      (s) => s.kind !== 'front_matter' && s.kind !== 'header_footer'
    );
    const needsReferenceExcerpts = hasSubstantiveBody && sectionWordSum > 40;

    const selectedChunks = needsReferenceExcerpts
      ? selectRelevantChunks(
          allReferenceChunks,
          `${topic.title} ${job.sections.map((s) => s.title).join(' ')} ${units.slice(0, 4).map((u) => u.text).join(' ')}`,
          5,
          7000
        )
      : [];

    const approvedEvidence = effectiveCards.filter((c) => c.included);

    const policySafeguards: string[] = [];
    if (editPolicy.preserveNumbersVerbatim) {
      policySafeguards.push('Preserve every numeric value, statistic, percentage, and unit verbatim.');
    }
    if (editPolicy.preserveCitationsVerbatim) {
      policySafeguards.push('Preserve every existing in-text citation marker verbatim.');
    }
    const effectiveTopicForCall: TopicConfig =
      policySafeguards.length > 0
        ? {
            ...topic,
            notes: [topic.notes?.trim(), policySafeguards.join(' ')].filter(Boolean).join('\n'),
          }
        : topic;

    try {
      const unitBatches = buildRewriteBatches(units, 35, 18_000);
      const batchWaveSize = pacingDelayMs === 0 ? concurrency : 1;
      let totalUpdated = 0;

      for (let i = 0; i < unitBatches.length; i += batchWaveSize) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const wave = unitBatches.slice(i, i + batchWaveSize);
        const waveResults = await Promise.all(
          wave.map(async (rawBatch) => {
            const batch = rawBatch.map((u) => ({
              id: u.id,
              kind: u.kind,
              wordCount: u.wordCount,
              scriptHint: u.scriptHint,
              text:
                rewriteMode === 'rewrite'
                  ? u.text
                  : rewrittenTexts[u.id] ?? u.text,
            }));

            return rewriteSectionUnitsApi(
              {
                model,
                accuracyMode,
                enableSearchGrounding,
                rewriteMode,
                sectionTitle: job.isMultiSection
                  ? job.sections.map((s) => s.title).join(' | ').slice(0, 140)
                  : primary.title,
                sectionKind: primary.kind,
                topic: effectiveTopicForCall,
                lockedEntities,
                bannedTerms,
                evidenceCards: approvedEvidence,
                referenceExcerpts: selectedChunks.map((c) => ({
                  fileName: c.fileName,
                  isPrimary: c.isPrimary,
                  text: c.text,
                })),
                userDataNote: primary.userDataNote,
                units: batch,
              },
              signal
            );
          })
        );

        const mergedWaveReplacements: Record<string, string> = {};
        let noticedModel: string | undefined;
        let noticeMsg: string | undefined;
        let usedSearchFallback = false;

        for (const res of waveResults) {
          Object.assign(mergedWaveReplacements, res.replacements);
          if (res.fallbackNotice && res.modelUsed) {
            noticedModel = res.modelUsed;
            noticeMsg = res.fallbackNotice;
          }
          if (res.searchFallbackUsed) usedSearchFallback = true;
        }

        const batchCount = Object.keys(mergedWaveReplacements).length;
        if (batchCount > 0) {
          // Commit each wave immediately so progress is never lost if a later batch fails or pauses
          setRewrittenTexts((prev) => ({ ...prev, ...mergedWaveReplacements }));
          totalUpdated += batchCount;
        }
        if (noticeMsg && noticedModel) {
          setModel(noticedModel);
          pushLog('info', 3, noticeMsg, primary.id);
        }
        if (usedSearchFallback) {
          setSearchNotice(
            'Live Google Search quota is unavailable on this key right now; text was generated without web lookup. Please double-check citations and local statistics.'
          );
        }
        if (i + batchWaveSize < unitBatches.length && pacingDelayMs > 0) {
          await sleepMs(pacingDelayMs, signal);
        }
      }

      updateSectionsStatus(job.sectionIds, {
        status: 'done',
        lastUpdatedAt: new Date().toISOString(),
        lastError: undefined,
      });
      setHasModelUnavailableError(false);
      pushLog(
        'success',
        3,
        `Updated ${jobLabel} (${totalUpdated} text units).`,
        primary.id
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        updateSectionsStatus(job.sectionIds, { status: 'pending' });
        pushLog('warning', 3, `Paused at ${jobLabel}.`, primary.id);
        return;
      }
      if (err instanceof ApiClientError && err.code === 'model_unavailable') {
        setHasModelUnavailableError(true);
      }
      const msg = err instanceof Error ? err.message : 'Section update failed.';
      updateSectionsStatus(job.sectionIds, { status: 'error', lastError: msg });
      pushLog('error', 3, `Failed ${jobLabel}: ${msg}`, primary.id);
    }
  };

  const rewriteSingleSectionInternal = async (
    sectionId: string,
    signal?: AbortSignal,
    rewriteMode: RewriteMode = 'rewrite',
    overrides?: {
      manifestOverride?: PreservationManifest | null;
      evidenceCardsOverride?: EvidenceCard[];
    }
  ): Promise<void> => {
    if (!template) return;
    const section = template.sections.find((s) => s.id === sectionId);
    if (!section) return;
    const unitIdSet = new Set(section.unitIds);
    const units = template.units.filter(
      (u) => unitIdSet.has(u.id) && isUnitEditable(u, section, editPolicy) && isLexicalUnit(u.text)
    );
    await rewriteJobInternal(
      {
        jobId: `single-${section.id}`,
        sections: [section],
        sectionIds: [section.id],
        primarySection: section,
        units,
        isMultiSection: false,
      },
      signal,
      rewriteMode,
      overrides
    );
  };

  const handleRunAllSections = async (overrides?: {
    manifestOverride?: PreservationManifest | null;
    evidenceCardsOverride?: EvidenceCard[];
    externalController?: AbortController;
  }): Promise<boolean> => {
    if (!template || isRunningAll) return false;
    setErrorBanner(null);
    setIsRunningAll(true);
    const ac = overrides?.externalController ?? new AbortController();
    abortControllerRef.current = ac;

    const pending = template.sections.filter((s) => s.status !== 'done' && s.status !== 'skipped');
    const jobs = packSectionsIntoRewriteJobs(
      pending,
      template.units,
      isLexicalUnit,
      undefined,
      undefined,
      undefined,
      editPolicy
    );
    let completedSections = 0;
    let nextIdx = 0;

    try {
      const workerCount = Math.max(1, Math.min(concurrency, jobs.length || 1));
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (!ac.signal.aborted) {
            const idx = nextIdx++;
            if (idx >= jobs.length) break;
            const job = jobs[idx];
            const activeLabel = job.isMultiSection
              ? `${job.primarySection.title} (+${job.sections.length - 1})`
              : job.primarySection.title;
            setProgressText(
              `Writing "${activeLabel}" (${completedSections}/${pending.length})…`
            );
            await rewriteJobInternal(job, ac.signal, 'rewrite', overrides);
            completedSections += job.sectionIds.length;
            setProgressText(
              completedSections < pending.length
                ? `Completed ${completedSections}/${pending.length} sections…`
                : 'Finalizing sections…'
            );
            if (pacingDelayMs > 0 && nextIdx < jobs.length && !ac.signal.aborted) {
              try {
                await sleepMs(pacingDelayMs, ac.signal);
              } catch {
                break;
              }
            }
          }
        })
      );
      setProgressText('');
      if (!ac.signal.aborted) {
        pushLog('success', 3, 'Finished building all document sections.');
      }
      return !ac.signal.aborted;
    } finally {
      setIsRunningAll(false);
      if (abortControllerRef.current === ac && !overrides?.externalController) {
        abortControllerRef.current = null;
      }
    }
  };

  const handleRunFullPipeline = async () => {
    if (!template || topic.title.trim().length < 5 || isRunningPipeline || isRunningAll) return;
    setErrorBanner(null);
    setIsRunningPipeline(true);
    const ac = new AbortController();
    abortControllerRef.current = ac;

    try {
      let activeManifest = manifest;
      let activeCards = evidenceCards;

      if (!activeManifest && activeCards.length === 0) {
        setPipelineStatusText('Steps 1–2/3: Locking format & building Evidence Sheet in parallel…');
        const [builtManifest, builtCards] = await Promise.all([
          handleGenerateManifest(),
          handleBuildGrounding(),
        ]);
        activeManifest = builtManifest;
        if (builtCards) activeCards = builtCards;
      } else {
        if (!activeManifest) {
          setPipelineStatusText('Step 1/3: Scanning locked names & old-topic terms…');
          activeManifest = await handleGenerateManifest();
        }
        if (activeCards.length === 0 && !ac.signal.aborted) {
          setPipelineStatusText('Step 2/3: Building verified Evidence Sheet…');
          const builtCards = await handleBuildGrounding();
          if (builtCards) activeCards = builtCards;
        }
      }

      if (!activeManifest || ac.signal.aborted) return;

      setPipelineStatusText('Step 3/3: Rewriting document sections…');
      setActiveTab(3);
      const completedAll = await handleRunAllSections({
        manifestOverride: activeManifest,
        evidenceCardsOverride: activeCards,
        externalController: ac,
      });

      if (completedAll && !ac.signal.aborted) {
        pushLog('success', 4, 'Auto-Run pipeline finished. Opening Review & Export.');
        setActiveTab(4);
      }
    } finally {
      setIsRunningPipeline(false);
      setPipelineStatusText('');
      if (abortControllerRef.current === ac) {
        abortControllerRef.current = null;
      }
    }
  };

  const handlePauseRunning = () => {
    abortControllerRef.current?.abort();
  };

  const handleFixRemainingLeakages = async () => {
    if (!template || !audit || audit.leakages.length === 0) return;
    setErrorBanner(null);
    setIsFixingLeakage(true);
    try {
      const byUnit = new Map<string, string[]>();
      for (const l of audit.leakages) {
        const list = byUnit.get(l.unitId) ?? [];
        if (!list.includes(l.term)) list.push(l.term);
        byUnit.set(l.unitId, list);
      }

      const items = Array.from(byUnit.entries())
        .map(([unitId, leakedTerms]) => {
          const unit = template.units.find((u) => u.id === unitId);
          if (!unit) return null;
          const sec = template.sections.find((s) => s.id === unit.sectionId);
          if (!isUnitEditable(unit, sec, editPolicy)) return null;
          return {
            unitId,
            leakedTerms,
            currentText: rewrittenTexts[unitId] ?? unit.text,
            wordCount: unit.wordCount,
            scriptHint: unit.scriptHint,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      if (items.length === 0) return;

      const res = await fixLeakageUnitsApi({
        model,
        accuracyMode,
        enableSearchGrounding,
        topic,
        lockedEntities: (manifest?.lockedEntities ?? [])
          .filter((e) => e.locked)
          .map((e) => e.value),
        bannedTerms: (manifest?.bannedTerms ?? [])
          .filter((b) => b.active)
          .map((b) => b.term),
        items,
      });

      setRewrittenTexts((prev) => ({ ...prev, ...res.replacements }));
      pushLog('success', 4, `Cleaned ${Object.keys(res.replacements).length} old-topic passage(s).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not clean remaining terms.');
    } finally {
      setIsFixingLeakage(false);
    }
  };

  const handleDownloadDocx = async () => {
    if (!template) return;
    setIsExportingDocx(true);
    setErrorBanner(null);
    try {
      const canPatchLosslessly =
        template.format === 'docx' &&
        Boolean(template.originalDocxBase64) &&
        Boolean(template.rawXmlEntries);

      const bibliography = includeBibliography
        ? buildFormattedBibliography(evidenceCards, topic.citationStyle)
        : null;
      const aiDisclosure = includeAiDisclosure
        ? buildAiDisclosureAppendix(template, manifest, evidenceCards, topic, rewrittenTexts)
        : null;

      let blob: Blob;
      let modeLabel: string;
      if (canPatchLosslessly) {
        try {
          blob = await exportLosslessDocxBlob(template, rewrittenTexts, {
            replaceHeaderFooter: true,
            bibliography,
            aiDisclosure,
          });
          modeLabel = 'lossless XML';
        } catch {
          // Safe fallback so export always delivers a usable .docx file
          blob = await exportRebuiltDocxFromPdfBlob(
            template,
            rewrittenTexts,
            topic.title || template.fileName,
            { bibliography, aiDisclosure }
          );
          modeLabel = 'rebuilt A4 DOCX';
        }
      } else {
        blob = await exportRebuiltDocxFromPdfBlob(
          template,
          rewrittenTexts,
          topic.title || template.fileName,
          { bibliography, aiDisclosure }
        );
        modeLabel = 'rebuilt A4 DOCX';
      }

      const safeBase = sanitizeCsvOrFilename(
        topic.title.slice(0, 60) || template.fileName.replace(/\.[^.]+$/, '')
      );
      triggerBlobDownload(blob, `${safeBase}_TemplateShift.docx`);
      pushLog('success', 4, `Exported "${safeBase}_TemplateShift.docx" (${modeLabel}).`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const buildSessionPayload = (): SessionProject => ({
    version: 3,
    savedAt: new Date().toISOString(),
    model,
    accuracyMode,
    enableSearchGrounding,
    concurrency,
    pacingDelayMs,
    topic,
    references,
    template,
    manifest,
    grounding,
    rewrittenTexts,
    editPolicy,
    includeBibliography,
    includeAiDisclosure,
    externalSimilarityReport,
    activeStep: activeTab === 'inputs' ? 1 : activeTab,
    logs,
  });

  const applySessionPayload = (parsed: SessionProject) => {
    if (parsed.model) setModel(parsed.model);
    if (parsed.accuracyMode) setAccuracyMode(parsed.accuracyMode);
    setEnableSearchGrounding(Boolean(parsed.enableSearchGrounding ?? true));
    if (
      parsed.concurrency === 1 ||
      parsed.concurrency === 2 ||
      parsed.concurrency === 3 ||
      parsed.concurrency === 4
    ) {
      setConcurrency(parsed.concurrency);
    }
    if (
      parsed.pacingDelayMs === 0 ||
      parsed.pacingDelayMs === 1500 ||
      parsed.pacingDelayMs === 3000 ||
      parsed.pacingDelayMs === 5000
    ) {
      setPacingDelayMs(parsed.pacingDelayMs);
    }
    setTopic(parsed.topic || { title: '', notes: '', citationStyle: 'Auto-match' });
    setReferences(Array.isArray(parsed.references) ? parsed.references : []);
    setTemplate(parsed.template ?? null);
    setManifest(parsed.manifest ?? null);
    setGrounding(
      parsed.grounding
        ? {
            ...parsed.grounding,
            evidenceCards: Array.isArray(parsed.grounding.evidenceCards)
              ? parsed.grounding.evidenceCards
              : [],
          }
        : null
    );
    setRewrittenTexts(parsed.rewrittenTexts ?? {});
    setEditPolicy(normalizeEditPolicy(parsed.editPolicy));
    if (typeof parsed.includeBibliography === 'boolean') {
      setIncludeBibliography(parsed.includeBibliography);
    }
    if (typeof parsed.includeAiDisclosure === 'boolean') {
      setIncludeAiDisclosure(parsed.includeAiDisclosure);
    }
    setExternalSimilarityReport(parsed.externalSimilarityReport ?? null);
    setLogs(Array.isArray(parsed.logs) ? parsed.logs : []);
    const rawStep = Number(parsed.activeStep || 1);
    const mappedStep: WorkflowStep = rawStep >= 4 ? 4 : (Math.max(1, Math.min(4, rawStep)) as WorkflowStep);
    setActiveTab(parsed.template ? mappedStep : 'inputs');
  };

  const handleSaveProject = () => {
    const payload = buildSessionPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const name = sanitizeCsvOrFilename(topic.title.slice(0, 48) || 'templateshift_session');
    triggerBlobDownload(blob, `${name}.json`);
    pushLog('info', 4, `Saved progress to "${name}.json".`);
  };

  const handleLoadProjectFile = async (file: File) => {
    setErrorBanner(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as SessionProject;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        (parsed.version !== 1 && parsed.version !== 2 && parsed.version !== 3)
      ) {
        throw new Error('Unrecognized TemplateShift AI session file.');
      }
      applySessionPayload(parsed);
      setActiveProjectId(null);
      setShowLanding(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not load session file.');
    }
  };

  const handleSaveToLibrary = async (name: string, overwriteId?: string) => {
    setIsLibraryBusy(true);
    setErrorBanner(null);
    try {
      const saved = await saveProjectToLibrary(name, buildSessionPayload(), overwriteId);
      setActiveProjectId(saved.id);
      const list = await listSavedProjects();
      setSavedProjects(list);
      setSessionNotice(`Saved "${saved.name}" to your local project library.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not save to local library.');
    } finally {
      setIsLibraryBusy(false);
    }
  };

  const handleOpenFromLibrary = async (id: string) => {
    setIsLibraryBusy(true);
    setErrorBanner(null);
    try {
      const loaded = await loadProjectFromLibrary(id);
      if (!loaded) {
        setErrorBanner('That saved project could not be found.');
        return;
      }
      applySessionPayload(loaded);
      setActiveProjectId(id);
      setProjectsOpen(false);
      setShowLanding(false);
      setSessionNotice('Opened project from your local library.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not open saved project.');
    } finally {
      setIsLibraryBusy(false);
    }
  };

  const handleDuplicateInLibrary = async (id: string) => {
    setIsLibraryBusy(true);
    try {
      await duplicateProjectInLibrary(id);
      setSavedProjects(await listSavedProjects());
    } finally {
      setIsLibraryBusy(false);
    }
  };

  const handleDeleteFromLibrary = async (id: string) => {
    setIsLibraryBusy(true);
    try {
      await deleteProjectFromLibrary(id);
      if (activeProjectId === id) setActiveProjectId(null);
      setSavedProjects(await listSavedProjects());
    } finally {
      setIsLibraryBusy(false);
    }
  };

  const handleParaphraseUnit = async (unitId: string, matchedPhrases: string[]) => {
    if (!template) return;
    const unit = template.units.find((u) => u.id === unitId);
    if (!unit) return;
    const section = template.sections.find((s) => s.id === unit.sectionId);
    if (!isUnitEditable(unit, section, editPolicy)) return;
    const currentText =
      typeof rewrittenTexts[unit.id] === 'string' ? rewrittenTexts[unit.id] : unit.text;
    const lockedEntities = (manifest?.lockedEntities ?? [])
      .filter((e) => e.locked)
      .map((e) => e.value);

    const res = await paraphraseUnitApi({
      model,
      accuracyMode,
      topic,
      lockedEntities,
      currentText,
      matchedPhrases,
      wordCount: unit.wordCount,
      scriptHint: unit.scriptHint,
    });
    if (res.text && res.text.trim().length > 0) {
      setRewrittenTexts((prev) => ({ ...prev, [unit.id]: res.text }));
      pushLog('success', 4, `Paraphrased flagged unit ${unit.id} to reduce source overlap.`, unit.sectionId);
    }
  };

  const handleRewriteSingleUnit = async (unitId: string) => {
    if (!template) return;
    const unit = template.units.find((u) => u.id === unitId);
    if (!unit) return;
    const section = template.sections.find((s) => s.id === unit.sectionId);
    if (!section || !isUnitEditable(unit, section, editPolicy)) return;

    const lockedEntities = (manifest?.lockedEntities ?? [])
      .filter((e) => e.locked)
      .map((e) => e.value);
    const bannedTerms = (manifest?.bannedTerms ?? [])
      .filter((b) => b.active)
      .map((b) => b.term);
    const allChunks = chunkReferenceFiles(references);
    const selectedChunks = selectRelevantChunks(
      allChunks,
      `${topic.title} ${section.title} ${unit.text}`,
      4,
      5000
    );

    const res = await rewriteSectionUnitsApi({
      model,
      accuracyMode,
      enableSearchGrounding,
      rewriteMode: 'rewrite',
      sectionTitle: section.title,
      sectionKind: section.kind,
      topic,
      lockedEntities,
      bannedTerms,
      evidenceCards: evidenceCards.filter((c) => c.included),
      referenceExcerpts: selectedChunks.map((c) => ({
        fileName: c.fileName,
        isPrimary: c.isPrimary,
        text: c.text,
      })),
      userDataNote: section.userDataNote,
      units: [
        {
          id: unit.id,
          kind: unit.kind,
          wordCount: unit.wordCount,
          scriptHint: unit.scriptHint,
          text: unit.text,
        },
      ],
    });

    const next = res.replacements[unit.id];
    if (typeof next === 'string' && next.trim().length > 0) {
      setRewrittenTexts((prev) => ({ ...prev, [unit.id]: next }));
      pushLog('success', 4, `Rewrote unit ${unit.id} with strict ±10% precision rules.`, unit.sectionId);
    }
  };

  const handleReplaceAllUngroundedNumbers = () => {
    if (!template || !precisionSummary || precisionSummary.flaggedUnitIds.length === 0) return;
    const nextEntries: Record<string, string> = {};
    let updatedUnits = 0;
    for (const unitId of precisionSummary.flaggedUnitIds) {
      const unit = template.units.find((u) => u.id === unitId);
      const prec = precisionSummary.byUnit[unitId];
      if (!unit || unit.locked || !prec || prec.ungroundedNumbers.length === 0) continue;
      let text = typeof rewrittenTexts[unitId] === 'string' ? rewrittenTexts[unitId] : unit.text;
      const sortedTokens = [...prec.ungroundedNumbers].sort((a, b) => b.length - a.length);
      let changed = false;
      for (const tok of sortedTokens) {
        const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(?<![A-Za-z0-9.])${escaped}(?![A-Za-z0-9.])`, 'g');
        const replaced = text.replace(re, '[Verify local figure]');
        if (replaced !== text) {
          text = replaced;
          changed = true;
        }
      }
      if (changed) {
        nextEntries[unitId] = text;
        updatedUnits += 1;
      }
    }
    if (updatedUnits > 0) {
      setRewrittenTexts((prev) => ({ ...prev, ...nextEntries }));
      pushLog(
        'success',
        4,
        `Replaced unverified figures with [Verify local figure] across ${updatedUnits} flagged unit(s).`
      );
    }
  };

  const handleKeepAllFlaggedOriginal = () => {
    if (!precisionSummary || precisionSummary.flaggedUnitIds.length === 0) return;
    const flaggedSet = new Set(precisionSummary.flaggedUnitIds);
    let restored = 0;
    setRewrittenTexts((prev) => {
      const copy = { ...prev };
      for (const id of flaggedSet) {
        if (id in copy) {
          delete copy[id];
          restored += 1;
        }
      }
      return copy;
    });
    if (restored > 0) {
      pushLog('info', 4, `Restored original template text for ${restored} flagged unit(s).`);
    }
  };

  const handleBulkRewriteFlaggedUnits = async () => {
    if (!template || !precisionSummary || precisionSummary.flaggedUnitIds.length === 0 || isBulkRewritingFlagged) {
      return;
    }
    setErrorBanner(null);
    setIsBulkRewritingFlagged(true);
    try {
      const flaggedSet = new Set(precisionSummary.flaggedUnitIds);
      const lockedEntities = (manifest?.lockedEntities ?? [])
        .filter((e) => e.locked && (manifest?.keepExactNamesLocked ?? true))
        .map((e) => e.value);
      const bannedTerms = (manifest?.bannedTerms ?? [])
        .filter((b) => b.active)
        .map((b) => b.term);
      const approvedEvidence = evidenceCards.filter((c) => c.included);

      // Group editable flagged units by section so prompts preserve section metadata
      const bySection = new Map<string, TemplateDocument['units']>();
      const sectionById = new Map(template.sections.map((s) => [s.id, s]));
      for (const unit of template.units) {
        const sec = sectionById.get(unit.sectionId);
        if (!flaggedSet.has(unit.id) || !isUnitEditable(unit, sec, editPolicy) || !isLexicalUnit(unit.text)) {
          continue;
        }
        const list = bySection.get(unit.sectionId) ?? [];
        list.push(unit);
        bySection.set(unit.sectionId, list);
      }

      const sectionEntries = Array.from(bySection.entries());
      let updatedCount = 0;
      for (const [sectionId, units] of sectionEntries) {
        const section = template.sections.find((s) => s.id === sectionId);
        if (!section) continue;
        const selectedChunks = selectRelevantChunks(
          allReferenceChunks,
          `${topic.title} ${section.title} ${units.slice(0, 4).map((u) => u.text).join(' ')}`,
          5,
          6500
        );
        const batches = buildRewriteBatches(units, 35, 18_000);
        const waveSize = pacingDelayMs === 0 ? concurrency : 1;
        for (let i = 0; i < batches.length; i += waveSize) {
          const wave = batches.slice(i, i + waveSize);
          const waveResults = await Promise.all(
            wave.map((rawBatch) =>
              rewriteSectionUnitsApi({
                model,
                accuracyMode,
                enableSearchGrounding,
                rewriteMode: 'rewrite',
                sectionTitle: section.title,
                sectionKind: section.kind,
                topic,
                lockedEntities,
                bannedTerms,
                evidenceCards: approvedEvidence,
                referenceExcerpts: selectedChunks.map((c) => ({
                  fileName: c.fileName,
                  isPrimary: c.isPrimary,
                  text: c.text,
                })),
                userDataNote: section.userDataNote,
                units: rawBatch.map((u) => ({
                  id: u.id,
                  kind: u.kind,
                  wordCount: u.wordCount,
                  scriptHint: u.scriptHint,
                  text: u.text,
                })),
              })
            )
          );
          const merged: Record<string, string> = {};
          for (const res of waveResults) {
            Object.assign(merged, res.replacements);
          }
          const count = Object.keys(merged).length;
          if (count > 0) {
            setRewrittenTexts((prev) => ({ ...prev, ...merged }));
            updatedCount += count;
          }
        }
      }

      if (updatedCount > 0) {
        pushLog('success', 4, `Bulk-rewrote ${updatedCount} flagged unit(s) with strict precision rules.`);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Bulk rewrite of flagged units failed.');
    } finally {
      setIsBulkRewritingFlagged(false);
    }
  };

  // --- University Manifest Library handlers ---
  const handleApplyUniversityManifest = (blueprint: UniversityManifestBlueprint) => {
    if (!template) return;
    const { updatedTemplate, lockedSectionsCount } = applyUniversityManifestToTemplate(
      template,
      blueprint
    );
    setTemplate(updatedTemplate);
    setTopic((prev) => ({
      ...prev,
      citationStyle: blueprint.citationStyle,
      writingStyle: blueprint.writingStyle,
    }));
    setSessionNotice(
      `Applied "${blueprint.name}" (${lockedSectionsCount} section(s) locked, ${blueprint.citationStyle} style).`
    );
    pushLog(
      'success',
      1,
      `Applied university manifest "${blueprint.name}" (${lockedSectionsCount} locked section(s), ${blueprint.citationStyle} style).`
    );
  };

  const handlePublishCurrentManifest = async (meta: {
    name: string;
    university: string;
    department: string;
    degree: string;
    contributorNote?: string;
  }) => {
    if (!template) {
      throw new Error('Upload a template first before creating a manifest blueprint.');
    }
    const blueprint = buildAnonymizedManifestBlueprint(meta, template, manifest, topic);
    await saveUniversityManifest(blueprint);
    setUniversityManifests(await listUniversityManifests());
    pushLog('success', 1, `Saved anonymized manifest blueprint "${blueprint.name}".`);
  };

  const handleDeleteManifest = async (id: string) => {
    await deleteUniversityManifest(id);
    setUniversityManifests(await listUniversityManifests());
  };

  const handleExportManifestPack = () => {
    const customOnly = universityManifests.filter((m) => !m.isBuiltIn);
    const toExport = customOnly.length > 0 ? customOnly : universityManifests;
    const json = serializeManifestPack(toExport);
    const blob = new Blob([json], { type: 'application/json' });
    triggerBlobDownload(blob, 'templateshift_university_manifests.json');
    pushLog('info', 1, `Exported ${toExport.length} university manifest blueprint(s).`);
  };

  const handleImportManifestPack = async (file: File) => {
    const raw = await file.text();
    const parsed = parseManifestPackJson(raw);
    for (const bp of parsed) {
      await saveUniversityManifest(bp);
    }
    setUniversityManifests(await listUniversityManifests());
    pushLog('success', 1, `Imported ${parsed.length} university manifest blueprint(s).`);
  };

  // --- Cross-chapter Citation Renumbering ---
  const handleRenumberCitations = () => {
    if (!template || evidenceCards.length === 0) return null;
    const result = renumberCitationsAcrossChapters(
      template,
      rewrittenTexts,
      evidenceCards,
      topic.citationStyle
    );
    setRewrittenTexts(result.updatedRewrittenTexts);
    setGrounding((prev) =>
      prev
        ? {
            ...prev,
            evidenceCards: result.reorderedEvidenceCards,
          }
        : prev
    );
    if (result.unitsUpdated > 0 || result.citationsRenumbered > 0) {
      pushLog(
        'success',
        4,
        `Renumbered ${result.citationsRenumbered} citation(s) across ${result.unitsUpdated} unit(s) into ${result.style} order.`
      );
    } else {
      pushLog('info', 4, `Citations checked for ${result.style} order; bibliography synced.`);
    }
    return {
      style: result.style,
      unitsUpdated: result.unitsUpdated,
      citationsRenumbered: result.citationsRenumbered,
    };
  };

  // --- Batch Thesis Queue handlers (up to 10 theses) ---
  const handleEnqueueCurrent = () => {
    if (!template) return;
    setBatchError(null);
    setBatchJobs((prev) => {
      if (prev.length >= MAX_BATCH_QUEUE_SIZE) {
        setBatchError(`Queue is full (${MAX_BATCH_QUEUE_SIZE} thesis limit).`);
        return prev;
      }
      const snapshot = buildSessionPayload();
      const totalSections = snapshot.template?.sections.length ?? 0;
      const completedSections =
        snapshot.template?.sections.filter((s) => s.status === 'done' || s.status === 'skipped')
          .length ?? 0;
      const title =
        snapshot.topic.title.trim() ||
        snapshot.template?.fileName.replace(/\.[^.]+$/, '') ||
        `Thesis ${prev.length + 1}`;
      const job: BatchThesisJob = {
        id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        jobTitle: title,
        project: snapshot,
        status: 'queued',
        completedSections,
        totalSections,
        progressText: 'Ready in queue',
      };
      return [...prev, job];
    });
  };

  const handleImportBatchFiles = async (files: FileList | File[]) => {
    setBatchError(null);
    const list = Array.from(files);
    const newJobs: BatchThesisJob[] = [];
    for (const file of list) {
      if (batchJobs.length + newJobs.length >= MAX_BATCH_QUEUE_SIZE) {
        setBatchError(`Only ${MAX_BATCH_QUEUE_SIZE} theses can be queued at once.`);
        break;
      }
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as SessionProject;
        if (
          !parsed ||
          typeof parsed !== 'object' ||
          (parsed.version !== 1 && parsed.version !== 2 && parsed.version !== 3) ||
          !parsed.template
        ) {
          throw new Error(`"${file.name}" is not a valid TemplateShift session with a template.`);
        }
        const totalSections = parsed.template.sections.length;
        const completedSections = parsed.template.sections.filter(
          (s) => s.status === 'done' || s.status === 'skipped'
        ).length;
        newJobs.push({
          id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          jobTitle:
            parsed.topic?.title?.trim() ||
            file.name.replace(/\.json$/i, '') ||
            parsed.template.fileName,
          project: parsed,
          status: completedSections === totalSections && totalSections > 0 ? 'done' : 'queued',
          completedSections,
          totalSections,
          progressText: 'Imported from .json',
        });
      } catch (err) {
        setBatchError(err instanceof Error ? err.message : `Could not import "${file.name}".`);
      }
    }
    if (newJobs.length > 0) {
      setBatchJobs((prev) => [...prev, ...newJobs].slice(0, MAX_BATCH_QUEUE_SIZE));
    }
  };

  const handleStartBatch = async () => {
    if (isRunningBatch) return;
    setBatchError(null);
    const pendingJobs = batchJobs.filter(
      (j) => j.status === 'queued' || j.status === 'paused' || j.status === 'error'
    );
    if (pendingJobs.length === 0) return;

    const controller = new AbortController();
    batchAbortRef.current = controller;
    setIsRunningBatch(true);

    try {
      for (const jobSnapshot of pendingJobs) {
        if (controller.signal.aborted) break;

        let workingProject: SessionProject = JSON.parse(
          JSON.stringify(jobSnapshot.project)
        ) as SessionProject;
        const tpl = workingProject.template;
        if (!tpl) {
          setBatchJobs((prev) =>
            prev.map((j) =>
              j.id === jobSnapshot.id
                ? { ...j, status: 'error', errorMessage: 'Missing template document.' }
                : j
            )
          );
          continue;
        }

        const totalSections = tpl.sections.length;
        let completedSections = tpl.sections.filter(
          (s) => s.status === 'done' || s.status === 'skipped'
        ).length;

        setBatchJobs((prev) =>
          prev.map((j) =>
            j.id === jobSnapshot.id
              ? {
                  ...j,
                  status: 'running',
                  completedSections,
                  totalSections,
                  progressText: 'Starting…',
                  errorMessage: undefined,
                }
              : j
          )
        );

        const lockedEntities = (workingProject.manifest?.lockedEntities ?? [])
          .filter((e) => e.locked && (workingProject.manifest?.keepExactNamesLocked ?? true))
          .map((e) => e.value);
        const bannedTerms = (workingProject.manifest?.bannedTerms ?? [])
          .filter((b) => b.active)
          .map((b) => b.term);
        const approvedEvidence = (workingProject.grounding?.evidenceCards ?? []).filter(
          (c) => c.included
        );
        const allChunks = chunkReferenceFiles(workingProject.references ?? []);
        const jobModel = model;
        const jobAccuracy = accuracyMode;
        const jobSearch = enableSearchGrounding;
        const jobDelay = pacingDelayMs;

        try {
          for (let sIdx = 0; sIdx < tpl.sections.length; sIdx++) {
            if (controller.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            const section = tpl.sections[sIdx];
            if (section.status === 'done' || section.status === 'skipped') {
              continue;
            }
            const isFrozen = Boolean(
              section.keepOriginalUnchanged ||
                (section.sensitive && section.sensitiveAction === 'keep_original')
            );
            if (isFrozen) {
              tpl.sections[sIdx] = { ...section, status: 'skipped' };
              completedSections += 1;
              continue;
            }

            const unitIdSet = new Set(section.unitIds);
            const units = tpl.units.filter(
              (u) =>
                unitIdSet.has(u.id) &&
                isUnitEditable(u, section, workingProject.editPolicy ?? editPolicy) &&
                isLexicalUnit(u.text)
            );
            if (units.length === 0) {
              tpl.sections[sIdx] = { ...section, status: 'skipped' };
              completedSections += 1;
              continue;
            }

            setBatchJobs((prev) =>
              prev.map((j) =>
                j.id === jobSnapshot.id
                  ? {
                      ...j,
                      completedSections,
                      totalSections,
                      progressText: `Adapting: ${section.title}`,
                    }
                  : j
              )
            );

            const batchWordSum = units.reduce((sum, u) => sum + (u.wordCount || 0), 0);
            const needsRefs =
              section.kind !== 'front_matter' &&
              section.kind !== 'header_footer' &&
              batchWordSum > 40;
            const selectedChunks = needsRefs
              ? selectRelevantChunks(
                  allChunks,
                  `${workingProject.topic.title} ${section.title} ${units
                    .slice(0, 4)
                    .map((u) => u.text)
                    .join(' ')}`,
                  5,
                  7000
                )
              : [];

            const unitBatches = buildRewriteBatches(units, 35, 18_000);
            for (let bIdx = 0; bIdx < unitBatches.length; bIdx++) {
              if (controller.signal.aborted) {
                throw new DOMException('Aborted', 'AbortError');
              }
              const batch = unitBatches[bIdx].map((u) => ({
                id: u.id,
                kind: u.kind,
                wordCount: u.wordCount,
                scriptHint: u.scriptHint,
                text: u.text,
              }));

              const res = await rewriteSectionUnitsApi(
                {
                  model: jobModel,
                  accuracyMode: jobAccuracy,
                  enableSearchGrounding: jobSearch,
                  rewriteMode: 'rewrite',
                  sectionTitle: section.title,
                  sectionKind: section.kind,
                  topic: workingProject.topic,
                  lockedEntities,
                  bannedTerms,
                  evidenceCards: approvedEvidence,
                  referenceExcerpts: selectedChunks.map((c) => ({
                    fileName: c.fileName,
                    isPrimary: c.isPrimary,
                    text: c.text,
                  })),
                  userDataNote: section.userDataNote,
                  units: batch,
                },
                controller.signal
              );

              workingProject = {
                ...workingProject,
                rewrittenTexts: {
                  ...workingProject.rewrittenTexts,
                  ...res.replacements,
                },
              };

              if (bIdx + 1 < unitBatches.length && jobDelay > 0) {
                await sleepMs(jobDelay, controller.signal);
              }
            }

            tpl.sections[sIdx] = { ...section, status: 'done', lastError: undefined };
            completedSections += 1;

            setBatchJobs((prev) =>
              prev.map((j) =>
                j.id === jobSnapshot.id
                  ? {
                      ...j,
                      project: workingProject,
                      completedSections,
                      totalSections,
                      progressText: `Done: ${section.title}`,
                    }
                  : j
              )
            );
          }

          workingProject = {
            ...workingProject,
            savedAt: new Date().toISOString(),
          };
          const finishedAt = new Date().toISOString();
          setBatchJobs((prev) =>
            prev.map((j) =>
              j.id === jobSnapshot.id
                ? {
                    ...j,
                    project: workingProject,
                    status: 'done',
                    completedSections: totalSections,
                    totalSections,
                    progressText: 'Completed & saved locally',
                    finishedAt,
                  }
                : j
            )
          );

          try {
            await saveProjectToLibrary(`${jobSnapshot.jobTitle} (Batch)`, workingProject);
            setSavedProjects(await listSavedProjects());
          } catch {
            // Keep completed job in queue even if IndexedDB quota is tight
          }
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            setBatchJobs((prev) =>
              prev.map((j) =>
                j.id === jobSnapshot.id
                  ? {
                      ...j,
                      project: workingProject,
                      status: 'paused',
                      completedSections,
                      totalSections,
                      progressText: 'Paused',
                    }
                  : j
              )
            );
            break;
          }
          const msg = err instanceof Error ? err.message : 'Batch adaptation failed.';
          setBatchJobs((prev) =>
            prev.map((j) =>
              j.id === jobSnapshot.id
                ? {
                    ...j,
                    project: workingProject,
                    status: 'error',
                    completedSections,
                    totalSections,
                    progressText: 'Stopped on error',
                    errorMessage: msg,
                  }
                : j
            )
          );
        }
      }
    } finally {
      setIsRunningBatch(false);
      batchAbortRef.current = null;
    }
  };

  const handleStopBatch = () => {
    batchAbortRef.current?.abort();
  };

  const handleRemoveBatchJob = (id: string) => {
    setBatchJobs((prev) => prev.filter((j) => j.id !== id));
  };

  const handleClearCompletedBatch = () => {
    setBatchJobs((prev) => prev.filter((j) => j.status !== 'done'));
  };

  const handleDownloadJobDocx = async (job: BatchThesisJob) => {
    const p = job.project;
    if (!p.template) return;
    setBatchError(null);
    try {
      const cards = p.grounding?.evidenceCards ?? [];
      const bibliography =
        (p.includeBibliography ?? true)
          ? buildFormattedBibliography(cards, p.topic.citationStyle)
          : null;
      const aiDisclosure =
        (p.includeAiDisclosure ?? true)
          ? buildAiDisclosureAppendix(
              p.template,
              p.manifest,
              cards,
              p.topic,
              p.rewrittenTexts
            )
          : null;
      const canPatchLosslessly =
        p.template.format === 'docx' &&
        Boolean(p.template.originalDocxBase64) &&
        Boolean(p.template.rawXmlEntries);
      const blob = canPatchLosslessly
        ? await exportLosslessDocxBlob(p.template, p.rewrittenTexts, {
            replaceHeaderFooter: true,
            bibliography,
            aiDisclosure,
          })
        : await exportRebuiltDocxFromPdfBlob(
            p.template,
            p.rewrittenTexts,
            p.topic.title || p.template.fileName,
            { bibliography, aiDisclosure }
          );
      const safeBase = sanitizeCsvOrFilename(
        job.jobTitle.slice(0, 60) || p.template.fileName.replace(/\.[^.]+$/, '')
      );
      triggerBlobDownload(blob, `${safeBase}_BatchShift.docx`);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Batch DOCX export failed.');
    }
  };

  const handleLoadJobIntoEditor = (job: BatchThesisJob) => {
    applySessionPayload(job.project);
    setActiveProjectId(null);
    setBatchOpen(false);
    setActiveTab(4);
    setSessionNotice(`Opened batch job "${job.jobTitle}" in Review & Export.`);
  };

  const handleUpdateAssetAction = (
    assetId: string,
    action: SensitiveAction,
    locked?: boolean,
    replacementDataUrl?: string
  ) => {
    setTemplate((prev) =>
      prev
        ? {
            ...prev,
            assets: prev.assets.map((a) =>
              a.id === assetId
                ? {
                    ...a,
                    action,
                    locked: locked ?? a.locked,
                    replacementDataUrl: replacementDataUrl ?? a.replacementDataUrl,
                  }
                : a
            ),
          }
        : prev
    );
  };

  const handleUpdateSectionAction = (sectionId: string, action: SensitiveAction) => {
    updateSectionStatus(sectionId, {
      sensitiveAction: action,
      keepOriginalUnchanged: action === 'keep_original',
      status: action === 'keep_original' ? 'skipped' : 'pending',
    });
  };

  const handleToggleSectionKeepOriginal = (sectionId: string, keep: boolean) => {
    updateSectionStatus(sectionId, {
      keepOriginalUnchanged: keep,
      status: keep ? 'skipped' : 'pending',
      lastError: undefined,
    });
  };

  const handleLockAllSensitiveSections = () => {
    const sensitiveRe =
      /\b(ethics|irb|institutional review|consent|declaration|certificate|approval|signature|participant|interview transcript|primary data|raw data|survey results)\b/i;
    let lockedCount = 0;
    setTemplate((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sections: prev.sections.map((sec) => {
          const looksSensitive =
            Boolean(sec.sensitive) ||
            sec.kind === 'results_primary_data' ||
            sec.kind === 'certificate_or_approval' ||
            sensitiveRe.test(sec.title);
          if (!looksSensitive) return sec;
          if (sec.keepOriginalUnchanged && sec.sensitiveAction === 'keep_original') return sec;
          lockedCount += 1;
          return {
            ...sec,
            sensitiveAction: 'keep_original',
            keepOriginalUnchanged: true,
            status: 'skipped',
            lastError: undefined,
          };
        }),
      };
    });
    if (lockedCount > 0) {
      pushLog('info', 1, `Locked ${lockedCount} primary data / ethics section(s) unchanged.`);
    }
  };

  const handleBulkSectionLock = (preset: BulkSectionLockPreset) => {
    setTemplate((prev) => {
      if (!prev) return prev;
      const nextSections = applyBulkSectionLock(prev.sections, preset);
      return { ...prev, sections: nextSections };
    });
    const labels: Record<BulkSectionLockPreset, string> = {
      lock_all: 'Locked all sections unchanged.',
      unlock_all: 'Unlocked all sections for editing.',
      lock_sensitive: 'Locked sensitive & primary data sections.',
      lock_front_matter: 'Locked front matter sections.',
      lock_references: 'Locked references sections.',
      lock_headers_footers: 'Locked header and footer sections.',
    };
    pushLog('info', 1, labels[preset]);
  };

  const handleToggleUnitLock = (unitId: string, locked: boolean) => {
    setTemplate((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        units: prev.units.map((u) => (u.id === unitId ? { ...u, locked } : u)),
      };
    });
  };

  const handleBulkUnitLockInSection = (sectionId: string, mode: BulkUnitLockMode) => {
    setTemplate((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        units: applyBulkUnitLockInSection(prev.units, sectionId, mode),
      };
    });
  };

  const handleJumpToUnit = (sectionId: string, unitId: string) => {
    setSelectedSectionId(sectionId);
    setFocusedUnitId(unitId);
    setTimeout(() => {
      document
        .getElementById(`editor-unit-${unitId}`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  };

  const stepDone = (step: WorkflowStep): boolean => {
    switch (step) {
      case 1:
        return Boolean(manifest);
      case 2:
        return evidenceCards.some((c) => c.included);
      case 3:
        return Boolean(
          template &&
            template.sections.length > 0 &&
            template.sections.every((s) => s.status === 'done' || s.status === 'skipped')
        );
      case 4:
        return Boolean(audit && audit.leakages.length === 0 && audit.rewrittenUnits > 0);
    }
  };

  if (showLanding) {
    return (
      <LandingView
        onStartWorkspace={() => setShowLanding(false)}
        onTrySample={() => {
          void handleLoadSampleWorkspace();
        }}
        hasActiveDraft={Boolean(template || topic.title.trim())}
        onResumeDraft={
          template || topic.title.trim() ? () => setShowLanding(false) : undefined
        }
        isLoadingSample={isLoadingTemplate}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        completedSteps={{
          1: stepDone(1),
          2: stepDone(2),
          3: stepDone(3),
          4: stepDone(4),
        }}
        connectionState={connectionStatus.state}
        onOpenConnectAI={() => setConnectAIOpen(true)}
        onSaveProject={handleSaveProject}
        onLoadProjectFile={handleLoadProjectFile}
        onOpenProjects={() => setProjectsOpen(true)}
        savedProjectCount={savedProjects.length}
        onNewSession={() => {
          setActiveProjectId(null);
          handleNewSession();
        }}
        onGoHome={() => setShowLanding(true)}
        hasTemplate={Boolean(template)}
      />

      <ProjectsDrawer
        open={projectsOpen}
        onClose={() => setProjectsOpen(false)}
        projects={savedProjects}
        activeProjectId={activeProjectId}
        defaultSaveName={topic.title.trim() || template?.fileName.replace(/\.[^.]+$/, '') || 'Untitled Project'}
        hasActiveWork={Boolean(template || topic.title.trim())}
        isBusy={isLibraryBusy}
        onSaveCurrent={handleSaveToLibrary}
        onOpenProject={handleOpenFromLibrary}
        onDuplicateProject={handleDuplicateInLibrary}
        onDeleteProject={handleDeleteFromLibrary}
        onStartNewProject={() => {
          setActiveProjectId(null);
          handleNewSession();
        }}
      />

      <ManifestLibraryDrawer
        open={manifestLibraryOpen}
        onClose={() => setManifestLibraryOpen(false)}
        manifests={universityManifests}
        hasTemplate={Boolean(template)}
        onApplyManifest={handleApplyUniversityManifest}
        onPublishCurrentManifest={handlePublishCurrentManifest}
        onDeleteManifest={handleDeleteManifest}
        onExportPack={handleExportManifestPack}
        onImportPackFile={handleImportManifestPack}
      />

      <BatchQueueDrawer
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        jobs={batchJobs}
        isRunningBatch={isRunningBatch}
        hasActiveTemplate={Boolean(template)}
        onEnqueueCurrent={handleEnqueueCurrent}
        onImportSessionFiles={handleImportBatchFiles}
        onStartBatch={handleStartBatch}
        onStopBatch={handleStopBatch}
        onRemoveJob={handleRemoveBatchJob}
        onClearCompleted={handleClearCompletedBatch}
        onDownloadJobDocx={handleDownloadJobDocx}
        onLoadJobIntoEditor={handleLoadJobIntoEditor}
        errorMessage={batchError}
      />

      <ConnectAIDrawer
        open={connectAIOpen}
        onClose={() => setConnectAIOpen(false)}
        model={model}
        onChangeModel={setModel}
        availableModels={availableModels}
        accuracyMode={accuracyMode}
        onChangeAccuracyMode={setAccuracyMode}
        enableSearchGrounding={enableSearchGrounding}
        onToggleSearchGrounding={setEnableSearchGrounding}
        connectionStatus={connectionStatus}
        serverKeyConfigured={serverKeyConfigured}
        onTestAndLoadModels={handleTestAndLoadModels}
        onSwitchToNextWorkingModel={handleSwitchToNextWorkingModel}
        routingPreferences={routingPreferences}
        onChangeRoutingPreferences={setRoutingPreferences}
        providers={providers}
        isTestingProviders={isTestingProviders}
        onTestAllProviders={handleTestAllProviders}
        onResetProviderHealth={handleResetProviderHealth}
      />

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-8">
        {sessionNotice && (
          <div className="no-print mb-5 px-4 py-2.5 rounded-lg bg-indigo-50 border border-indigo-200 flex items-center justify-between gap-3 text-xs text-indigo-900">
            <span>{sessionNotice}</span>
            <button
              type="button"
              onClick={() => setSessionNotice(null)}
              className="font-medium text-indigo-800 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
        {activeTab === 'inputs' && (
          <StepInputs
            topic={topic}
            onChangeTopic={setTopic}
            references={references}
            onAddReferenceFiles={handleAddReferenceFiles}
            onTogglePrimaryRef={(id) =>
              setReferences((prev) =>
                prev.map((r) =>
                  r.id === id ? { ...r, isPrimaryCitationSource: !r.isPrimaryCitationSource } : r
                )
              )
            }
            onRemoveRef={(id) => setReferences((prev) => prev.filter((r) => r.id !== id))}
            template={template}
            onUploadTemplateFile={handleUploadTemplateFile}
            onClearTemplate={() => {
              setTemplate(null);
              setManifest(null);
              setGrounding(null);
              setRewrittenTexts({});
              setSelectedSectionId(null);
            }}
            onLoadSampleWorkspace={handleLoadSampleWorkspace}
            isLoadingTemplate={isLoadingTemplate}
            isLoadingRefs={isLoadingRefs}
            onProceedToManifest={() => setActiveTab(1)}
            onRunFullPipeline={handleRunFullPipeline}
            onPausePipeline={handlePauseRunning}
            isRunningPipeline={isRunningPipeline}
            pipelineStatusText={pipelineStatusText}
            onDeleteSession={handleNewSession}
            hasActiveDraft={Boolean(template || references.length > 0 || topic.title.trim())}
            errorMessage={errorBanner}
          />
        )}

        {activeTab === 1 && (
          <StepManifest
            template={template}
            manifest={manifest}
            isGenerating={isGeneratingManifest}
            errorMessage={errorBanner}
            onGenerateManifest={async () => {
              await handleGenerateManifest();
            }}
            onUpdateManifest={setManifest}
            onUpdateAssetAction={handleUpdateAssetAction}
            onUpdateSectionAction={handleUpdateSectionAction}
            onToggleSectionKeepOriginal={handleToggleSectionKeepOriginal}
            onLockAllSensitiveSections={handleLockAllSensitiveSections}
            onBulkSectionLock={handleBulkSectionLock}
            editPolicy={editPolicy}
            onChangeEditPolicy={setEditPolicy}
            onOpenManifestLibrary={() => setManifestLibraryOpen(true)}
            onTogglePdfPageKeepOriginal={handleTogglePdfPageKeepOriginal}
            onAddSnippedAsset={handleAddSnippedAsset}
            onRemoveAsset={handleRemoveAsset}
            onNext={() => setActiveTab(2)}
          />
        )}

        {activeTab === 2 && (
          <StepGrounding
            topic={topic}
            references={references}
            enableSearchGrounding={enableSearchGrounding}
            onToggleSearchGrounding={setEnableSearchGrounding}
            grounding={grounding}
            isBuilding={isBuildingGrounding}
            isSearchingMore={isSearchingMore}
            errorMessage={errorBanner}
            searchNotice={searchNotice}
            onBuildGrounding={async () => {
              await handleBuildGrounding();
            }}
            onSearchMoreSources={handleSearchMoreSources}
            onUpdateEvidenceCards={handleUpdateEvidenceCards}
            onNext={() => setActiveTab(3)}
          />
        )}

        {activeTab === 3 && (
          <StepRewrite
            template={template}
            hasManifest={Boolean(manifest)}
            approvedEvidenceCount={evidenceCards.filter((c) => c.included).length}
            activeModel={model}
            hasModelUnavailableError={hasModelUnavailableError}
            onSwitchToNextWorkingModel={handleSwitchToNextWorkingModel}
            concurrency={concurrency}
            onChangeConcurrency={setConcurrency}
            pacingDelayMs={pacingDelayMs}
            onChangePacingDelay={setPacingDelayMs}
            isRunningAll={isRunningAll}
            progressText={progressText}
            logs={logs}
            onRunAllSections={async () => {
              await handleRunAllSections();
            }}
            onPauseRunning={handlePauseRunning}
            onRewriteSingleSection={(id) => rewriteSingleSectionInternal(id)}
            onUpdateSectionAction={handleUpdateSectionAction}
            onToggleSectionKeepOriginal={handleToggleSectionKeepOriginal}
            onUpdateSectionDataNote={(sectionId, note) =>
              updateSectionStatus(sectionId, { userDataNote: note })
            }
            onOpenBatchQueue={() => setBatchOpen(true)}
            batchQueueCount={batchJobs.length}
            precisionSummary={precisionSummary}
            editPolicy={editPolicy}
            onChangeEditPolicy={setEditPolicy}
            onBulkSectionLock={handleBulkSectionLock}
            onNext={() => setActiveTab(4)}
          />
        )}

        {activeTab === 4 && (
          <StepReviewExport
            template={template}
            topic={topic}
            manifest={manifest}
            evidenceCards={evidenceCards}
            references={references}
            audit={audit}
            rewrittenTexts={rewrittenTexts}
            includeBibliography={includeBibliography}
            onToggleBibliography={setIncludeBibliography}
            includeAiDisclosure={includeAiDisclosure}
            onToggleAiDisclosure={setIncludeAiDisclosure}
            externalSimilarityReport={externalSimilarityReport}
            onChangeExternalSimilarityReport={setExternalSimilarityReport}
            onLockAllSensitiveSections={handleLockAllSensitiveSections}
            onParaphraseUnit={handleParaphraseUnit}
            onRewriteSingleUnit={handleRewriteSingleUnit}
            onUseRealDataForSection={(sectionId) => {
              setSelectedSectionId(sectionId);
              setActiveTab(3);
            }}
            precisionSummary={precisionSummary}
            onReplaceAllUngroundedNumbers={handleReplaceAllUngroundedNumbers}
            onKeepAllFlaggedOriginal={handleKeepAllFlaggedOriginal}
            onBulkRewriteFlaggedUnits={handleBulkRewriteFlaggedUnits}
            isBulkRewritingFlagged={isBulkRewritingFlagged}
            onRenumberCitations={handleRenumberCitations}
            selectedSectionId={selectedSectionId}
            focusedUnitId={focusedUnitId}
            isFixingLeakage={isFixingLeakage}
            onSelectSection={(id) => {
              setSelectedSectionId(id);
              setFocusedUnitId(null);
            }}
            onJumpToUnit={handleJumpToUnit}
            onEditUnitText={(unitId, nextText) =>
              setRewrittenTexts((prev) => ({ ...prev, [unitId]: nextText }))
            }
            onResetUnit={(unitId) =>
              setRewrittenTexts((prev) => {
                const copy = { ...prev };
                delete copy[unitId];
                return copy;
              })
            }
            onRunSectionWithMode={(id, mode) =>
              rewriteSingleSectionInternal(id, undefined, mode)
            }
            onFixRemainingLeakages={handleFixRemainingLeakages}
            onDownloadDocx={handleDownloadDocx}
            isExportingDocx={isExportingDocx}
            isBuildingRemaining={isRunningAll}
            errorMessage={errorBanner}
            onBuildRemainingSections={async () => {
              await handleRunAllSections();
            }}
            onUpdateSectionChartSpec={handleUpdateSectionChartSpec}
            onSaveProject={handleSaveProject}
            editPolicy={editPolicy}
            onToggleUnitLock={handleToggleUnitLock}
            onBulkUnitLockInSection={handleBulkUnitLockInSection}
          />
        )}
      </main>

      <footer className="no-print border-t border-slate-200 bg-white mt-auto">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>TemplateShift AI · Lossless document adaptation</span>
          <span>Preserves formatting, emblems, headers, footers &amp; locked names</span>
        </div>
      </footer>
    </div>
  );
}
