import type {
  EditPolicy,
  TemplateDocument,
  TemplateSection,
  TextUnit,
  UnitKind,
} from '../types/workspace';

export const ALL_UNIT_KINDS: UnitKind[] = [
  'paragraph',
  'heading',
  'table_cell',
  'list_item',
  'caption',
  'header',
  'footer',
];

export const UNIT_KIND_LABELS: Record<UnitKind, string> = {
  paragraph: 'Body Paragraphs',
  heading: 'Headings',
  table_cell: 'Table Cells',
  list_item: 'List Items',
  caption: 'Captions',
  header: 'Running Headers',
  footer: 'Running Footers',
};

export const DEFAULT_EDIT_POLICY: EditPolicy = {
  allowedUnitKinds: {
    paragraph: true,
    heading: true,
    table_cell: true,
    list_item: true,
    caption: true,
    header: true,
    footer: true,
  },
  preserveNumbersVerbatim: false,
  preserveCitationsVerbatim: false,
  frozenPhrases: [],
};

export function normalizeEditPolicy(
  input?: (Omit<Partial<EditPolicy>, 'allowedUnitKinds'> & {
    allowedUnitKinds?: Partial<Record<UnitKind, boolean>>;
  }) | null
): EditPolicy {
  const allowedUnitKinds: Record<UnitKind, boolean> = {
    ...DEFAULT_EDIT_POLICY.allowedUnitKinds,
  };
  if (input?.allowedUnitKinds) {
    for (const kind of ALL_UNIT_KINDS) {
      if (typeof input.allowedUnitKinds[kind] === 'boolean') {
        allowedUnitKinds[kind] = input.allowedUnitKinds[kind];
      }
    }
  }
  const phrases = Array.isArray(input?.frozenPhrases)
    ? Array.from(
        new Set(
          input.frozenPhrases
            .map((p) => String(p || '').trim())
            .filter((p) => p.length > 0)
        )
      )
    : [];

  return {
    allowedUnitKinds,
    preserveNumbersVerbatim: Boolean(input?.preserveNumbersVerbatim),
    preserveCitationsVerbatim: Boolean(input?.preserveCitationsVerbatim),
    frozenPhrases: phrases,
  };
}

export function findMatchingFrozenPhrase(text: string, policy?: EditPolicy | null): string | null {
  if (!policy || !policy.frozenPhrases.length || !text) return null;
  const lower = text.toLowerCase();
  for (const phrase of policy.frozenPhrases) {
    const clean = phrase.trim();
    if (!clean) continue;
    if (lower.includes(clean.toLowerCase())) {
      return clean;
    }
  }
  return null;
}

export function hasFrozenPhrase(text: string, policy?: EditPolicy | null): boolean {
  return findMatchingFrozenPhrase(text, policy) !== null;
}

export type UnitLockReason =
  | 'unit_locked'
  | 'section_locked'
  | 'section_sensitive_locked'
  | 'kind_disabled'
  | 'frozen_phrase'
  | null;

export function getUnitLockReason(
  unit: Pick<TextUnit, 'kind' | 'text' | 'locked'>,
  section?: Pick<TemplateSection, 'keepOriginalUnchanged' | 'sensitive' | 'sensitiveAction'> | null,
  policy?: EditPolicy | null
): UnitLockReason {
  if (unit.locked) return 'unit_locked';
  if (section?.keepOriginalUnchanged) return 'section_locked';
  if (section?.sensitive && section.sensitiveAction === 'keep_original') {
    return 'section_sensitive_locked';
  }
  if (policy && policy.allowedUnitKinds && policy.allowedUnitKinds[unit.kind] === false) {
    return 'kind_disabled';
  }
  if (policy && hasFrozenPhrase(unit.text, policy)) {
    return 'frozen_phrase';
  }
  return null;
}

export function isUnitEditable(
  unit: Pick<TextUnit, 'kind' | 'text' | 'locked'>,
  section?: Pick<TemplateSection, 'keepOriginalUnchanged' | 'sensitive' | 'sensitiveAction'> | null,
  policy?: EditPolicy | null
): boolean {
  return getUnitLockReason(unit, section, policy) === null;
}

export interface EditabilityKindStats {
  total: number;
  editable: number;
  locked: number;
}

export interface EditabilityStats {
  totalUnits: number;
  editableUnits: number;
  lockedUnits: number;
  editableSectionsCount: number;
  lockedSectionsCount: number;
  byKind: Record<UnitKind, EditabilityKindStats>;
}

export function computeEditabilityStats(
  template: Pick<TemplateDocument, 'units' | 'sections'>,
  policy?: EditPolicy | null
): EditabilityStats {
  const secMap = new Map(template.sections.map((s) => [s.id, s]));
  const byKind: Record<UnitKind, EditabilityKindStats> = {
    paragraph: { total: 0, editable: 0, locked: 0 },
    heading: { total: 0, editable: 0, locked: 0 },
    table_cell: { total: 0, editable: 0, locked: 0 },
    list_item: { total: 0, editable: 0, locked: 0 },
    caption: { total: 0, editable: 0, locked: 0 },
    header: { total: 0, editable: 0, locked: 0 },
    footer: { total: 0, editable: 0, locked: 0 },
  };

  let editableUnits = 0;
  let lockedUnits = 0;
  const editableSectionIds = new Set<string>();

  for (const unit of template.units) {
    const sec = secMap.get(unit.sectionId);
    const editable = isUnitEditable(unit, sec, policy);
    byKind[unit.kind].total += 1;
    if (editable) {
      byKind[unit.kind].editable += 1;
      editableUnits += 1;
      editableSectionIds.add(unit.sectionId);
    } else {
      byKind[unit.kind].locked += 1;
      lockedUnits += 1;
    }
  }

  const editableSectionsCount = template.sections.filter((s) => editableSectionIds.has(s.id)).length;

  return {
    totalUnits: template.units.length,
    editableUnits,
    lockedUnits,
    editableSectionsCount,
    lockedSectionsCount: Math.max(0, template.sections.length - editableSectionsCount),
    byKind,
  };
}

export type BulkSectionLockPreset =
  | 'lock_all'
  | 'unlock_all'
  | 'lock_sensitive'
  | 'lock_front_matter'
  | 'lock_references'
  | 'lock_headers_footers';

export function applyBulkSectionLock(
  sections: TemplateSection[],
  preset: BulkSectionLockPreset
): TemplateSection[] {
  return sections.map((sec) => {
    switch (preset) {
      case 'lock_all':
        return { ...sec, keepOriginalUnchanged: true };
      case 'unlock_all':
        return {
          ...sec,
          keepOriginalUnchanged: false,
          sensitiveAction:
            sec.sensitive && sec.sensitiveAction === 'keep_original'
              ? 'replace_placeholder'
              : sec.sensitiveAction,
        };
      case 'lock_sensitive':
        if (sec.sensitive || sec.kind === 'certificate_or_approval' || sec.kind === 'results_primary_data') {
          return { ...sec, keepOriginalUnchanged: true, sensitiveAction: 'keep_original' };
        }
        return sec;
      case 'lock_front_matter':
        if (sec.kind === 'front_matter' || sec.kind === 'certificate_or_approval') {
          return { ...sec, keepOriginalUnchanged: true };
        }
        return sec;
      case 'lock_references':
        if (sec.kind === 'references') {
          return { ...sec, keepOriginalUnchanged: true };
        }
        return sec;
      case 'lock_headers_footers':
        if (sec.kind === 'header_footer') {
          return { ...sec, keepOriginalUnchanged: true };
        }
        return sec;
      default:
        return sec;
    }
  });
}

export type BulkUnitLockMode =
  | 'lock_all'
  | 'unlock_all'
  | 'lock_headings'
  | 'lock_table_cells'
  | 'lock_numbers_only';

function isNumbersOnlyUnit(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return /^[\d.,%+\-–—/<>=≤≥()\s:;$₹€£]+$/.test(clean);
}

export function applyBulkUnitLockInSection(
  units: TextUnit[],
  sectionId: string,
  mode: BulkUnitLockMode
): TextUnit[] {
  return units.map((unit) => {
    if (unit.sectionId !== sectionId) return unit;
    switch (mode) {
      case 'lock_all':
        return { ...unit, locked: true };
      case 'unlock_all':
        return { ...unit, locked: false };
      case 'lock_headings':
        return unit.kind === 'heading' ? { ...unit, locked: true } : unit;
      case 'lock_table_cells':
        return unit.kind === 'table_cell' ? { ...unit, locked: true } : unit;
      case 'lock_numbers_only':
        return isNumbersOnlyUnit(unit.text) ? { ...unit, locked: true } : unit;
      default:
        return unit;
    }
  });
}
