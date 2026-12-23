import type {
  PreservationManifest,
  TemplateDocument,
  TemplateSection,
  TopicConfig,
} from '../types/workspace';

export interface UniversityManifestBlueprint {
  id: string;
  name: string;
  university: string;
  department: string;
  degree: string;
  citationStyle: TopicConfig['citationStyle'];
  writingStyle: NonNullable<TopicConfig['writingStyle']>;
  description: string;
  lockedSectionKinds: TemplateSection['kind'][];
  sensitiveTitlePatterns: string[];
  defaultBannedCategories: string[];
  lockedEntityCategories: string[];
  keepLogoSealsLocked: boolean;
  keepOfficialScansLocked: boolean;
  isBuiltIn?: boolean;
  contributorNote?: string;
  createdAt: string;
}

const DB_NAME = 'templateshift_manifest_library_v1';
const DB_VERSION = 1;
const STORE_NAME = 'manifests';
export const MAX_MANIFEST_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB safety cap

export const BUILT_IN_UNIVERSITY_MANIFESTS: UniversityManifestBlueprint[] = [
  {
    id: 'builtin-apa7-thesis',
    name: 'APA 7th Graduate Thesis / Dissertation',
    university: 'Global Standard (APA 7)',
    department: 'Social Sciences, Psychology & Education',
    degree: 'Master / PhD',
    citationStyle: 'APA',
    writingStyle: 'dissertation_formal',
    description:
      'Preserves institutional cover, declaration, ethics/IRB approvals, primary data results, and appendices while keeping author-year citations alphabetical.',
    lockedSectionKinds: ['certificate_or_approval', 'results_primary_data', 'appendix_multilingual'],
    sensitiveTitlePatterns: ['ethics', 'irb', 'consent', 'declaration', 'approval', 'signature', 'raw data'],
    defaultBannedCategories: ['old_title', 'keyword', 'old_citation'],
    lockedEntityCategories: ['institution', 'university', 'department', 'degree', 'year'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin-vancouver-med',
    name: 'Vancouver Biomedical & Nursing Dissertation',
    university: 'Global Standard (ICMJE / Vancouver)',
    department: 'Medicine, Nursing & Public Health',
    degree: 'MBBS / MD / MSc / PhD',
    citationStyle: 'Vancouver',
    writingStyle: 'scholarly_natural',
    description:
      'Sequential numeric citations across chapters, hard-locks Institutional Ethics Committee certificates, informed consent forms, and collected clinical results tables.',
    lockedSectionKinds: ['certificate_or_approval', 'results_primary_data', 'appendix_tool', 'appendix_multilingual'],
    sensitiveTitlePatterns: ['iec', 'ethics', 'institutional review', 'informed consent', 'patient', 'clinical data', 'certificate'],
    defaultBannedCategories: ['old_title', 'keyword', 'abbreviation', 'old_citation'],
    lockedEntityCategories: ['institution', 'university', 'department', 'degree', 'person_official'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin-ieee-eng',
    name: 'IEEE Engineering & Computer Science Thesis',
    university: 'Global Standard (IEEE)',
    department: 'Engineering, CS & Data Science',
    degree: 'BTech / MSc / PhD',
    citationStyle: 'IEEE',
    writingStyle: 'concise_technical',
    description:
      'Bracketed sequential citations [1], [2–4], concise technical prose, locks experimental benchmark results, signed declarations, and university emblems.',
    lockedSectionKinds: ['certificate_or_approval', 'results_primary_data'],
    sensitiveTitlePatterns: ['declaration', 'certificate', 'benchmark results', 'evaluation data', 'approval'],
    defaultBannedCategories: ['old_title', 'keyword', 'abbreviation'],
    lockedEntityCategories: ['institution', 'university', 'department', 'degree', 'year'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin-harvard-uk',
    name: 'Harvard Commonwealth / UK Dissertation',
    university: 'Global Standard (Harvard)',
    department: 'Business, Law, Humanities & Life Sciences',
    degree: 'Honours / Masters / PhD',
    citationStyle: 'Harvard',
    writingStyle: 'clear_accessible',
    description:
      'Author-year citations sorted alphabetically in References, preserves declaration of originality, ethics statements, and primary interview transcripts.',
    lockedSectionKinds: ['certificate_or_approval', 'results_primary_data', 'appendix_multilingual'],
    sensitiveTitlePatterns: ['originality', 'declaration', 'ethics', 'consent', 'transcript', 'primary data'],
    defaultBannedCategories: ['old_title', 'keyword', 'old_citation'],
    lockedEntityCategories: ['institution', 'university', 'department', 'degree'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin-anna-univ',
    name: 'Anna University (PhD / ME / MBA Thesis)',
    university: 'Anna University',
    department: 'Engineering, Technology & Management',
    degree: 'ME / MTech / MBA / PhD',
    citationStyle: 'IEEE',
    writingStyle: 'dissertation_formal',
    description:
      'Preserves Bonafide Certificate, Declaration, college crest, and Tamil/multilingual appendices while locking names, degrees, and chapter formatting.',
    lockedSectionKinds: ['certificate_or_approval', 'results_primary_data', 'appendix_multilingual'],
    sensitiveTitlePatterns: ['bonafide', 'declaration', 'certificate', 'approval', 'viva', 'tamil'],
    defaultBannedCategories: ['old_title', 'keyword', 'abbreviation', 'old_citation'],
    lockedEntityCategories: ['institution', 'university', 'department', 'degree', 'person_guide', 'person_official'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin-srm-vit',
    name: 'SRM / VIT Project & Dissertation Format',
    university: 'SRM / VIT University Format',
    department: 'Engineering, Computing & Sciences',
    degree: 'BTech / MTech / PhD',
    citationStyle: 'IEEE',
    writingStyle: 'concise_technical',
    description:
      'Locks Bonafide & Plagiarism certificates, experimental evaluation tables, and bracketed [1] IEEE citations across chapters.',
    lockedSectionKinds: ['certificate_or_approval', 'results_primary_data', 'appendix_multilingual'],
    sensitiveTitlePatterns: ['bonafide', 'declaration', 'plagiarism', 'certificate', 'results'],
    defaultBannedCategories: ['old_title', 'keyword', 'abbreviation'],
    lockedEntityCategories: ['institution', 'university', 'department', 'degree', 'person_guide'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'builtin-medical-mgr-inc',
    name: 'Medical / Nursing (INC / Dr. MGR University)',
    university: 'INC / Health Sciences Format',
    department: 'Medicine, Nursing & Allied Health',
    degree: 'MBBS / MD / MSc Nursing / PhD',
    citationStyle: 'Vancouver',
    writingStyle: 'scholarly_natural',
    description:
      'Sequential Vancouver citations, hard-locks IEC Ethics Clearance, Informed Consent forms, Tamil/Malayalam/Hindi patient tools, and Chapter IV findings.',
    lockedSectionKinds: ['certificate_or_approval', 'results_primary_data', 'appendix_tool', 'appendix_multilingual'],
    sensitiveTitlePatterns: ['iec', 'ethics', 'consent', 'certificate', 'master sheet', 'proforma', 'patient'],
    defaultBannedCategories: ['old_title', 'keyword', 'abbreviation', 'old_citation'],
    lockedEntityCategories: ['institution', 'university', 'department', 'degree', 'person_guide', 'person_official'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    isBuiltIn: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

function openManifestDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Could not open manifest library.'));
  });
}

export async function listUniversityManifests(): Promise<UniversityManifestBlueprint[]> {
  try {
    const db = await openManifestDb();
    const custom = await new Promise<UniversityManifestBlueprint[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as UniversityManifestBlueprint[] | undefined) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Could not read manifest library.'));
    });
    custom.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return [...custom, ...BUILT_IN_UNIVERSITY_MANIFESTS];
  } catch {
    return [...BUILT_IN_UNIVERSITY_MANIFESTS];
  }
}

export async function saveUniversityManifest(
  blueprint: UniversityManifestBlueprint
): Promise<UniversityManifestBlueprint> {
  const db = await openManifestDb();
  const clean: UniversityManifestBlueprint = {
    ...blueprint,
    id: blueprint.id || `um-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    isBuiltIn: false,
    name: blueprint.name.trim().slice(0, 120) || 'Custom University Manifest',
    university: blueprint.university.trim().slice(0, 120) || 'Custom University',
    department: blueprint.department.trim().slice(0, 120) || 'General',
    degree: blueprint.degree.trim().slice(0, 80) || 'Thesis',
    description: blueprint.description.trim().slice(0, 400),
    createdAt: new Date().toISOString(),
  };

  return new Promise<UniversityManifestBlueprint>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).put(clean);
    req.onsuccess = () => resolve(clean);
    req.onerror = () => reject(req.error ?? new Error('Could not save manifest blueprint.'));
  });
}

export async function deleteUniversityManifest(id: string): Promise<void> {
  if (id.startsWith('builtin-')) return;
  const db = await openManifestDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Could not delete manifest blueprint.'));
  });
}

/**
 * Creates a privacy-safe, anonymized manifest blueprint from the student's active workspace.
 * Deliberately strips personal names (authors, guides, officials, family) and document text
 * so only structural formatting and lock rules are shared or saved to the template library.
 */
export function buildAnonymizedManifestBlueprint(
  meta: {
    name: string;
    university: string;
    department: string;
    degree: string;
    contributorNote?: string;
  },
  template: TemplateDocument,
  manifest: PreservationManifest | null,
  topic: TopicConfig
): UniversityManifestBlueprint {
  const lockedKinds = Array.from(
    new Set(
      template.sections
        .filter((s) => s.keepOriginalUnchanged || (s.sensitive && s.sensitiveAction === 'keep_original'))
        .map((s) => s.kind)
        .filter((k) => k !== 'general' && k !== 'chapter')
    )
  );

  // Strip all personal-name categories — keep structural institutional categories only
  const safeEntityCategories = Array.from(
    new Set(
      (manifest?.lockedEntities ?? [])
        .filter(
          (e) =>
            e.locked &&
            e.category !== 'person_author' &&
            e.category !== 'person_guide' &&
            e.category !== 'person_official' &&
            e.category !== 'person_family'
        )
        .map((e) => e.category)
    )
  );

  const bannedCategories = Array.from(
    new Set((manifest?.bannedTerms ?? []).filter((b) => b.active).map((b) => b.category))
  );

  const sensitiveKeywords = Array.from(
    new Set(
      template.sections
        .filter((s) => s.sensitive || s.keepOriginalUnchanged)
        .flatMap((s) =>
          (s.title.toLowerCase().match(/\b(ethics|irb|iec|consent|declaration|certificate|approval|signature|results|primary data|appendix|questionnaire)\b/g) ?? [])
        )
    )
  );

  return {
    id: `um-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: meta.name.trim() || `${meta.university.trim() || 'University'} Thesis Blueprint`,
    university: meta.university.trim() || 'University Template',
    department: meta.department.trim() || 'General',
    degree: meta.degree.trim() || 'Graduate Thesis',
    citationStyle: topic.citationStyle,
    writingStyle: topic.writingStyle ?? 'scholarly_natural',
    description: `Anonymized lock blueprint (${lockedKinds.length} locked section type(s), ${topic.citationStyle} style). Personal names and manuscript text stripped.`,
    lockedSectionKinds:
      lockedKinds.length > 0 ? lockedKinds : ['certificate_or_approval', 'results_primary_data'],
    sensitiveTitlePatterns:
      sensitiveKeywords.length > 0
        ? sensitiveKeywords
        : ['ethics', 'irb', 'consent', 'declaration', 'certificate', 'approval'],
    defaultBannedCategories:
      bannedCategories.length > 0 ? bannedCategories : ['old_title', 'keyword', 'old_citation'],
    lockedEntityCategories:
      safeEntityCategories.length > 0 ? safeEntityCategories : ['institution', 'university', 'department'],
    keepLogoSealsLocked: true,
    keepOfficialScansLocked: true,
    contributorNote: meta.contributorNote?.trim().slice(0, 200),
    createdAt: new Date().toISOString(),
  };
}

/**
 * Applies a university manifest blueprint onto an active template (locking matching
 * section kinds and sensitive titles, locking seals/scans, and syncing citation/writing styles).
 */
export function applyUniversityManifestToTemplate(
  template: TemplateDocument,
  blueprint: UniversityManifestBlueprint
): { updatedTemplate: TemplateDocument; lockedSectionsCount: number } {
  const kindSet = new Set(blueprint.lockedSectionKinds);
  const patternRes = blueprint.sensitiveTitlePatterns
    .map((p) => p.trim())
    .filter((p) => p.length >= 2)
    .map((p) => new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'));

  let lockedSectionsCount = 0;
  const lockedSectionIds = new Set<string>();

  const sections = template.sections.map((sec) => {
    const matchesKind = kindSet.has(sec.kind);
    const matchesPattern = patternRes.some((re) => re.test(sec.title));
    if (matchesKind || matchesPattern) {
      lockedSectionsCount += 1;
      lockedSectionIds.add(sec.id);
      return {
        ...sec,
        sensitive: true,
        sensitiveAction: 'keep_original' as const,
        keepOriginalUnchanged: true,
        sensitiveReason:
          sec.sensitiveReason ||
          `Locked by "${blueprint.name}" university manifest blueprint.`,
        status: 'skipped' as const,
      };
    }
    return sec;
  });

  const units = template.units.map((u) =>
    lockedSectionIds.has(u.sectionId) ? { ...u, locked: true } : u
  );

  const assets = template.assets.map((a) => {
    if (blueprint.keepLogoSealsLocked && a.category === 'LOGO_SEAL') {
      return { ...a, locked: true, action: 'keep_original' as const };
    }
    if (blueprint.keepOfficialScansLocked && a.category === 'OFFICIAL_SCAN') {
      return { ...a, locked: true, action: 'keep_original' as const };
    }
    return a;
  });

  return {
    updatedTemplate: { ...template, sections, units, assets },
    lockedSectionsCount,
  };
}

export function serializeManifestPack(blueprints: UniversityManifestBlueprint[]): string {
  return JSON.stringify(
    {
      format: 'templateshift-manifest-pack',
      version: 1,
      exportedAt: new Date().toISOString(),
      manifests: blueprints.map(({ isBuiltIn: _omit, ...rest }) => rest),
    },
    null,
    2
  );
}

export function parseManifestPackJson(rawJson: string): UniversityManifestBlueprint[] {
  if (rawJson.length > MAX_MANIFEST_IMPORT_BYTES) {
    throw new Error('Manifest pack exceeds the 2 MB safety limit.');
  }
  const parsed = JSON.parse(rawJson) as unknown;
  const arr = Array.isArray(parsed)
    ? parsed
    : parsed &&
      typeof parsed === 'object' &&
      Array.isArray((parsed as { manifests?: unknown[] }).manifests)
    ? (parsed as { manifests: unknown[] }).manifests
    : null;

  if (!arr || arr.length === 0) {
    throw new Error('No valid university manifests found in this JSON file.');
  }
  if (arr.length > 100) {
    throw new Error('Manifest pack contains too many entries (limit 100).');
  }

  const validStyles = new Set(['Auto-match', 'Vancouver', 'APA', 'IEEE', 'Harvard']);
  const validWriting = new Set([
    'scholarly_natural',
    'dissertation_formal',
    'concise_technical',
    'clear_accessible',
  ]);

  return arr.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid manifest entry at position ${idx + 1}.`);
    }
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) {
      throw new Error(`Manifest entry ${idx + 1} is missing a name.`);
    }
    const citationStyle = validStyles.has(String(obj.citationStyle))
      ? (String(obj.citationStyle) as TopicConfig['citationStyle'])
      : 'Auto-match';
    const writingStyle = validWriting.has(String(obj.writingStyle))
      ? (String(obj.writingStyle) as NonNullable<TopicConfig['writingStyle']>)
      : 'scholarly_natural';

    return {
      id: `um-imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      name: name.slice(0, 120),
      university: typeof obj.university === 'string' ? obj.university.trim().slice(0, 120) : 'Shared University',
      department: typeof obj.department === 'string' ? obj.department.trim().slice(0, 120) : 'General',
      degree: typeof obj.degree === 'string' ? obj.degree.trim().slice(0, 80) : 'Thesis',
      citationStyle,
      writingStyle,
      description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 400) : '',
      lockedSectionKinds: Array.isArray(obj.lockedSectionKinds)
        ? obj.lockedSectionKinds.filter((x): x is TemplateSection['kind'] => typeof x === 'string')
        : ['certificate_or_approval', 'results_primary_data'],
      sensitiveTitlePatterns: Array.isArray(obj.sensitiveTitlePatterns)
        ? obj.sensitiveTitlePatterns.filter((x): x is string => typeof x === 'string').slice(0, 30)
        : ['ethics', 'irb', 'consent', 'declaration'],
      defaultBannedCategories: Array.isArray(obj.defaultBannedCategories)
        ? obj.defaultBannedCategories.filter((x): x is string => typeof x === 'string').slice(0, 10)
        : ['old_title', 'keyword'],
      lockedEntityCategories: Array.isArray(obj.lockedEntityCategories)
        ? obj.lockedEntityCategories.filter((x): x is string => typeof x === 'string').slice(0, 15)
        : ['institution', 'university', 'department'],
      keepLogoSealsLocked: obj.keepLogoSealsLocked !== false,
      keepOfficialScansLocked: obj.keepOfficialScansLocked !== false,
      contributorNote:
        typeof obj.contributorNote === 'string' ? obj.contributorNote.trim().slice(0, 200) : undefined,
      isBuiltIn: false,
      createdAt: new Date().toISOString(),
    };
  });
}
