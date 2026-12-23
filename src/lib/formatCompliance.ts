import type { TemplateDocument } from '../types/workspace';

export type UniversityFormatPresetId =
  | 'anna_univ'
  | 'srm_vit'
  | 'medical_inc_mgr'
  | 'apa_7'
  | 'ieee_conf';

export interface UniversityFormatPreset {
  id: UniversityFormatPresetId;
  name: string;
  pageSize: 'A4' | 'Letter' | 'A4 or Letter';
  leftMarginIn: number;
  otherMarginsIn: number;
  marginToleranceIn: number;
  allowedFonts: string[];
  fontSizePtMin: number;
  fontSizePtMax: number;
  lineSpacingMin: number;
  lineSpacingMax: number;
  lineSpacingLabel: string;
  requireBodyJustified?: boolean;
}

export const UNIVERSITY_FORMAT_PRESETS: UniversityFormatPreset[] = [
  {
    id: 'anna_univ',
    name: 'Anna University (PhD / ME / MBA)',
    pageSize: 'A4',
    leftMarginIn: 1.5,
    otherMarginsIn: 1.0,
    marginToleranceIn: 0.2,
    allowedFonts: ['times new roman', 'times'],
    fontSizePtMin: 12,
    fontSizePtMax: 12,
    lineSpacingMin: 1.4,
    lineSpacingMax: 1.65,
    lineSpacingLabel: '1.5×',
    requireBodyJustified: true,
  },
  {
    id: 'srm_vit',
    name: 'SRM / VIT / Indian Engineering Thesis',
    pageSize: 'A4',
    leftMarginIn: 1.25,
    otherMarginsIn: 1.0,
    marginToleranceIn: 0.3,
    allowedFonts: ['times new roman', 'times'],
    fontSizePtMin: 12,
    fontSizePtMax: 12,
    lineSpacingMin: 1.4,
    lineSpacingMax: 1.65,
    lineSpacingLabel: '1.5×',
    requireBodyJustified: true,
  },
  {
    id: 'medical_inc_mgr',
    name: 'Medical / Nursing (INC / MGR / ICMJE)',
    pageSize: 'A4',
    leftMarginIn: 1.5,
    otherMarginsIn: 1.0,
    marginToleranceIn: 0.25,
    allowedFonts: ['times new roman', 'times'],
    fontSizePtMin: 12,
    fontSizePtMax: 12,
    lineSpacingMin: 1.85,
    lineSpacingMax: 2.15,
    lineSpacingLabel: '2.0× (Double)',
    requireBodyJustified: false,
  },
  {
    id: 'apa_7',
    name: 'APA 7th Dissertation / Manuscript',
    pageSize: 'A4 or Letter',
    leftMarginIn: 1.0,
    otherMarginsIn: 1.0,
    marginToleranceIn: 0.15,
    allowedFonts: ['times new roman', 'calibri', 'arial', 'georgia'],
    fontSizePtMin: 11,
    fontSizePtMax: 12,
    lineSpacingMin: 1.85,
    lineSpacingMax: 2.15,
    lineSpacingLabel: '2.0× (Double)',
    requireBodyJustified: false,
  },
  {
    id: 'ieee_conf',
    name: 'IEEE Thesis / Transactions',
    pageSize: 'A4 or Letter',
    leftMarginIn: 0.75,
    otherMarginsIn: 0.75,
    marginToleranceIn: 0.35,
    allowedFonts: ['times new roman', 'times'],
    fontSizePtMin: 10,
    fontSizePtMax: 12,
    lineSpacingMin: 1.0,
    lineSpacingMax: 1.35,
    lineSpacingLabel: '1.0× – 1.15×',
    requireBodyJustified: true,
  },
];

export interface FormatCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'mismatch' | 'unknown';
  detected: string;
  expected: string;
  note: string;
}

export interface FormatComplianceReport {
  presetId: UniversityFormatPresetId;
  presetName: string;
  checks: FormatCheckItem[];
  passCount: number;
  mismatchCount: number;
  unknownCount: number;
  checkedAt: string;
}

function twipsToInches(twips: number): number {
  return Math.round((twips / 1440) * 100) / 100;
}

function detectDocxPageInfo(documentXml: string | undefined): {
  pageSize?: 'A4' | 'Letter' | 'Custom';
  widthIn?: number;
  heightIn?: number;
  margins?: { top: number; right: number; bottom: number; left: number };
} {
  if (!documentXml) return {};

  const szMatch = documentXml.match(/<w:pgSz\b[^>]*>/);
  let pageSize: 'A4' | 'Letter' | 'Custom' | undefined;
  let widthIn: number | undefined;
  let heightIn: number | undefined;

  if (szMatch) {
    const wMatch = szMatch[0].match(/w:w="(\d+)"/);
    const hMatch = szMatch[0].match(/w:h="(\d+)"/);
    if (wMatch && hMatch) {
      const w = Number(wMatch[1]);
      const h = Number(hMatch[1]);
      widthIn = twipsToInches(w);
      heightIn = twipsToInches(h);
      if (Math.abs(w - 11906) <= 200 && Math.abs(h - 16838) <= 200) {
        pageSize = 'A4';
      } else if (Math.abs(w - 12240) <= 200 && Math.abs(h - 15840) <= 200) {
        pageSize = 'Letter';
      } else {
        pageSize = 'Custom';
      }
    }
  }

  const marMatch = documentXml.match(/<w:pgMar\b[^>]*>/);
  let margins: { top: number; right: number; bottom: number; left: number } | undefined;
  if (marMatch) {
    const getAttr = (name: string) => {
      const m = marMatch[0].match(new RegExp(`w:${name}="(\\d+)"`));
      return m ? twipsToInches(Number(m[1])) : undefined;
    };
    const top = getAttr('top');
    const right = getAttr('right');
    const bottom = getAttr('bottom');
    const left = getAttr('left');
    if (top !== undefined && right !== undefined && bottom !== undefined && left !== undefined) {
      margins = { top, right, bottom, left };
    }
  }

  return { pageSize, widthIn, heightIn, margins };
}

function modeOf(values: string[]): string | undefined {
  if (values.length === 0) return undefined;
  const counts = new Map<string, number>();
  for (const v of values) {
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0];
}

function detectTypographyAndSpacing(
  template: TemplateDocument,
  documentXml: string | undefined,
  stylesXml: string | undefined
): {
  fontFamily?: string;
  fontSizePt?: number;
  lineSpacing?: number;
  bodyAlignment?: string;
} {
  const bodyUnits = template.units.filter((u) => u.kind === 'paragraph');
  const unitFonts = bodyUnits
    .map((u) => u.style?.fontFamily)
    .filter((f): f is string => Boolean(f));
  const unitSizes = bodyUnits
    .map((u) => (u.style?.fontSizePt ? String(u.style.fontSizePt) : undefined))
    .filter((s): s is string => Boolean(s));
  const unitAligns = bodyUnits
    .map((u) => u.style?.alignment)
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  let fontFamily = modeOf(unitFonts);
  const modeSizeStr = modeOf(unitSizes);
  let fontSizePt = modeSizeStr ? Number(modeSizeStr) : undefined;
  const bodyAlignment = modeOf(unitAligns);

  // Fall back to styles.xml docDefaults or Normal style if inline runs omit rFonts/sz
  if (stylesXml) {
    if (!fontFamily) {
      const normalFontMatch =
        stylesXml.match(/w:styleId="Normal"[\s\S]{0,600}?<w:rFonts\b[^>]*w:ascii="([^"]+)"/) ||
        stylesXml.match(/<w:rFonts\b[^>]*w:ascii="([^"]+)"/);
      if (normalFontMatch) fontFamily = normalFontMatch[1];
    }
    if (fontSizePt === undefined) {
      const normalSzMatch =
        stylesXml.match(/w:styleId="Normal"[\s\S]{0,600}?<w:sz\b[^>]*w:val="(\d+)"/) ||
        stylesXml.match(/<w:docDefaults>[\s\S]{0,600}?<w:sz\b[^>]*w:val="(\d+)"/);
      if (normalSzMatch) fontSizePt = Number(normalSzMatch[1]) / 2;
    }
  }

  // Detect modal line spacing from word/document.xml or styles.xml (w:line="360" => 1.5x)
  const spacingCandidates: number[] = [];
  const collectSpacing = (xml: string | undefined) => {
    if (!xml) return;
    for (const m of xml.matchAll(/<w:spacing\b[^>]*w:line="(\d+)"([^>]*)\/>/g)) {
      const lineRuleMatch = m[0].match(/w:lineRule="([^"]+)"/);
      const rule = lineRuleMatch ? lineRuleMatch[1] : 'auto';
      if (rule === 'auto' || !lineRuleMatch) {
        const mult = Math.round((Number(m[1]) / 240) * 100) / 100;
        if (mult >= 0.9 && mult <= 3.0) {
          spacingCandidates.push(mult);
        }
      }
    }
  };
  collectSpacing(documentXml);
  if (spacingCandidates.length === 0) collectSpacing(stylesXml);
  const modeSpacingStr = modeOf(spacingCandidates.map((n) => n.toFixed(2)));
  const lineSpacing = modeSpacingStr ? Number(modeSpacingStr) : undefined;

  return { fontFamily, fontSizePt, lineSpacing, bodyAlignment };
}

/**
 * Inspects DOCX layout, margins, typography, line spacing, and headings/captions against
 * a university preset. Strictly read-only: reports mismatches without modifying styles.
 */
export function inspectDocumentFormatCompliance(
  template: TemplateDocument,
  presetId: UniversityFormatPresetId = 'anna_univ'
): FormatComplianceReport {
  const preset =
    UNIVERSITY_FORMAT_PRESETS.find((p) => p.id === presetId) ?? UNIVERSITY_FORMAT_PRESETS[0];

  const docXml = template.rawXmlEntries?.['word/document.xml'];
  const stylesXml = template.rawXmlEntries?.['word/styles.xml'];
  const pageInfo = detectDocxPageInfo(docXml);
  const typo = detectTypographyAndSpacing(template, docXml, stylesXml);

  const checks: FormatCheckItem[] = [];

  // 1. Page size
  if (template.format === 'pdf') {
    checks.push({
      id: 'page-size',
      label: 'Paper Size',
      status: 'pass',
      detected: 'A4 (print layout)',
      expected: preset.pageSize,
      note: 'PDF rebuild targets A4 dimensions.',
    });
  } else if (!pageInfo.pageSize) {
    checks.push({
      id: 'page-size',
      label: 'Paper Size',
      status: 'unknown',
      detected: 'Not explicitly declared in XML',
      expected: preset.pageSize,
      note: 'Open Page Setup in Word to confirm paper size.',
    });
  } else {
    const matchesSize =
      preset.pageSize === 'A4 or Letter'
        ? pageInfo.pageSize === 'A4' || pageInfo.pageSize === 'Letter'
        : pageInfo.pageSize === preset.pageSize;
    checks.push({
      id: 'page-size',
      label: 'Paper Size',
      status: matchesSize ? 'pass' : 'mismatch',
      detected: `${pageInfo.pageSize} (${pageInfo.widthIn}" × ${pageInfo.heightIn}")`,
      expected: preset.pageSize,
      note: matchesSize
        ? 'Matches preset paper dimensions.'
        : `Switch Page Setup in Word to ${preset.pageSize} after download if required.`,
    });
  }

  // 2. Margins
  if (!pageInfo.margins) {
    checks.push({
      id: 'margins',
      label: 'Page Margins (Binding & Edges)',
      status: 'unknown',
      detected: template.format === 'pdf' ? 'Not embedded in PDF stream' : 'Default Word margins',
      expected: `${preset.leftMarginIn}" left · ${preset.otherMarginsIn}" top/right/bottom`,
      note: 'Verify binding margins in Word after export.',
    });
  } else {
    const { left, right, top, bottom } = pageInfo.margins;
    const tol = preset.marginToleranceIn;
    const okLeft = Math.abs(left - preset.leftMarginIn) <= tol;
    const okRight = Math.abs(right - preset.otherMarginsIn) <= tol;
    const okTop = Math.abs(top - preset.otherMarginsIn) <= tol;
    const okBottom = Math.abs(bottom - preset.otherMarginsIn) <= tol;
    const ok = okLeft && okRight && okTop && okBottom;

    checks.push({
      id: 'margins',
      label: 'Page Margins (Binding & Edges)',
      status: ok ? 'pass' : 'mismatch',
      detected: `L ${left}" · R ${right}" · T ${top}" · B ${bottom}"`,
      expected: `L ${preset.leftMarginIn}" · R/T/B ${preset.otherMarginsIn}" (±${tol}")`,
      note: ok
        ? 'Binding and outer margins match guideline.'
        : 'Margin mismatch detected — original document margins are preserved unchanged.',
    });
  }

  // 3. Font Family
  if (!typo.fontFamily) {
    checks.push({
      id: 'font-family',
      label: 'Body Font Family',
      status: 'unknown',
      detected: 'Inherited theme font',
      expected: preset.allowedFonts.map((f) => f.replace(/\b\w/g, (c) => c.toUpperCase())).join(' / '),
      note: 'Explicit font name not declared on Normal style or body runs.',
    });
  } else {
    const lowerFont = typo.fontFamily.toLowerCase();
    const ok = preset.allowedFonts.some((f) => lowerFont.includes(f));
    checks.push({
      id: 'font-family',
      label: 'Body Font Family',
      status: ok ? 'pass' : 'mismatch',
      detected: typo.fontFamily,
      expected: preset.allowedFonts.map((f) => f.replace(/\b\w/g, (c) => c.toUpperCase())).join(' / '),
      note: ok
        ? 'Matches preset font family.'
        : `Body text uses ${typo.fontFamily}; guideline specifies ${preset.allowedFonts[0]}.`,
    });
  }

  // 4. Font Size
  if (typo.fontSizePt === undefined) {
    checks.push({
      id: 'font-size',
      label: 'Body Font Size',
      status: 'unknown',
      detected: 'Inherited default',
      expected:
        preset.fontSizePtMin === preset.fontSizePtMax
          ? `${preset.fontSizePtMin} pt`
          : `${preset.fontSizePtMin}–${preset.fontSizePtMax} pt`,
      note: 'Confirm body font size in Word Normal style.',
    });
  } else {
    const ok = typo.fontSizePt >= preset.fontSizePtMin && typo.fontSizePt <= preset.fontSizePtMax;
    const expectedStr =
      preset.fontSizePtMin === preset.fontSizePtMax
        ? `${preset.fontSizePtMin} pt`
        : `${preset.fontSizePtMin}–${preset.fontSizePtMax} pt`;
    checks.push({
      id: 'font-size',
      label: 'Body Font Size',
      status: ok ? 'pass' : 'mismatch',
      detected: `${typo.fontSizePt} pt`,
      expected: expectedStr,
      note: ok
        ? 'Body point size matches guideline.'
        : `Detected ${typo.fontSizePt} pt instead of ${expectedStr}.`,
    });
  }

  // 5. Line Spacing
  if (typo.lineSpacing === undefined) {
    checks.push({
      id: 'line-spacing',
      label: 'Line Spacing',
      status: 'unknown',
      detected: 'Inherited style spacing',
      expected: preset.lineSpacingLabel,
      note: 'Paragraph XML did not specify explicit w:line multiplier.',
    });
  } else {
    const ok =
      typo.lineSpacing >= preset.lineSpacingMin && typo.lineSpacing <= preset.lineSpacingMax;
    checks.push({
      id: 'line-spacing',
      label: 'Line Spacing',
      status: ok ? 'pass' : 'mismatch',
      detected: `${typo.lineSpacing.toFixed(2)}×`,
      expected: preset.lineSpacingLabel,
      note: ok
        ? 'Line spacing matches guideline.'
        : `Detected ${typo.lineSpacing.toFixed(2)}× spacing; guideline calls for ${preset.lineSpacingLabel}.`,
    });
  }

  // 6. Heading & Caption Structure
  const headingCount = template.units.filter((u) => u.kind === 'heading').length;
  const hasStructure = headingCount > 0;
  checks.push({
    id: 'headings',
    label: 'Chapter & Section Headings',
    status: hasStructure ? 'pass' : 'mismatch',
    detected: `${headingCount} heading${headingCount === 1 ? '' : 's'} across ${template.sections.length} sections`,
    expected: 'Structured chapter / section headings',
    note: hasStructure
      ? 'Original heading levels and styles remain preserved.'
      : 'No formal heading styles detected; check Table of Contents links in Word.',
  });

  if (preset.requireBodyJustified) {
    const align = typo.bodyAlignment;
    if (!align) {
      checks.push({
        id: 'alignment',
        label: 'Paragraph Justification',
        status: 'unknown',
        detected: 'Default style alignment',
        expected: 'Justified',
        note: 'Verify body paragraphs are justified in Word.',
      });
    } else {
      const ok = align === 'justify';
      checks.push({
        id: 'alignment',
        label: 'Paragraph Justification',
        status: ok ? 'pass' : 'mismatch',
        detected: align.charAt(0).toUpperCase() + align.slice(1),
        expected: 'Justified',
        note: ok
          ? 'Body paragraphs are justified.'
          : 'Guideline typically expects justified body paragraphs.',
      });
    }
  }

  const passCount = checks.filter((c) => c.status === 'pass').length;
  const mismatchCount = checks.filter((c) => c.status === 'mismatch').length;
  const unknownCount = checks.filter((c) => c.status === 'unknown').length;

  return {
    presetId: preset.id,
    presetName: preset.name,
    checks,
    passCount,
    mismatchCount,
    unknownCount,
    checkedAt: new Date().toISOString(),
  };
}
