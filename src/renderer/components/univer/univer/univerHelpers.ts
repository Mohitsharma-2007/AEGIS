import {
  BooleanNumber,
  CellValueType,
  DocumentFlavor,
  LocaleType,
  NamedStyleType,
  PresetListType,
  type ICellData,
  type IDocumentData,
  type IParagraph,
  type ITextRun,
  type IWorkbookData,
  type IWorksheetData,
} from '@univerjs/core';

export interface LegacySheetTab {
  id: string;
  name: string;
  cells: Record<string, string>;
}

export interface SheetsDocsPayload {
  sheets: LegacySheetTab[];
  doc: string;
  workbookData?: Partial<IWorkbookData>;
  documentData?: Partial<IDocumentData>;
}

export function colIndexToLetters(col: number): string {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function lettersToColIndex(letters: string): number {
  let sum = 0;
  const up = letters.toUpperCase();
  for (let i = 0; i < up.length; i++) {
    sum = sum * 26 + (up.charCodeAt(i) - 64);
  }
  return sum - 1;
}

export function cellRefToRowCol(ref: string): { row: number; col: number } | null {
  const m = ref.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!m) return null;
  const col = lettersToColIndex(m[1]);
  const row = Number(m[2]) - 1;
  if (col < 0 || row < 0) return null;
  return { row, col };
}

export function parseCsvRfc4180(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export function serializeCsvRfc4180(rows: string[][]): string {
  return rows
    .map((r) =>
      r
        .map((cell) => {
          const s = String(cell ?? '');
          return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\n');
}

function toUniverCell(rawValue: string, isHeaderRow: boolean): ICellData {
  const raw = rawValue.trim();
  const baseStyle = isHeaderRow ? { bl: BooleanNumber.TRUE, fs: 11 } : undefined;
  if (raw.startsWith('=')) {
    // Migrate legacy AVG(...) syntax to Excel/Univer standard AVERAGE(...)
    const normalizedFormula = raw.replace(/\bAVG\(/gi, 'AVERAGE(');
    return { f: normalizedFormula, ...(baseStyle ? { s: baseStyle } : {}) };
  }
  if (raw !== '' && /^-?\d+(\.\d+)?$/.test(raw) && Number.isFinite(Number(raw))) {
    return { v: Number(raw), t: CellValueType.NUMBER, ...(baseStyle ? { s: baseStyle } : {}) };
  }
  return { v: rawValue, t: CellValueType.STRING, ...(baseStyle ? { s: baseStyle } : {}) };
}

export function legacySheetsToWorkbookData(sheets: LegacySheetTab[], projectName = 'Aegis Workbook'): Partial<IWorkbookData> {
  const sheetOrder: string[] = [];
  const sheetsMap: Record<string, Partial<IWorksheetData>> = {};

  for (const tab of sheets) {
    const cellData: Record<number, Record<number, ICellData>> = {};
    let maxR = 25;
    let maxC = 12;
    for (const [ref, rawVal] of Object.entries(tab.cells || {})) {
      const rc = cellRefToRowCol(ref);
      if (!rc) continue;
      if (!cellData[rc.row]) cellData[rc.row] = {};
      cellData[rc.row][rc.col] = toUniverCell(String(rawVal ?? ''), rc.row === 0);
      if (rc.row + 10 > maxR) maxR = rc.row + 10;
      if (rc.col + 4 > maxC) maxC = rc.col + 4;
    }

    sheetOrder.push(tab.id);
    sheetsMap[tab.id] = {
      id: tab.id,
      name: tab.name || 'Sheet 1',
      rowCount: Math.max(40, maxR),
      columnCount: Math.max(16, maxC),
      defaultColumnWidth: 132,
      defaultRowHeight: 26,
      cellData,
    };
  }

  return {
    id: `wb-${Date.now().toString(36)}`,
    name: projectName,
    appVersion: '1.6.2',
    locale: LocaleType.EN_US,
    styles: {},
    sheetOrder,
    sheets: sheetsMap,
  };
}

export function workbookDataToLegacySheets(wb: Partial<IWorkbookData>): LegacySheetTab[] {
  const order = wb.sheetOrder || Object.keys(wb.sheets || {});
  return order.map((id) => {
    const ws = wb.sheets?.[id];
    const cells: Record<string, string> = {};
    const cd = ws?.cellData || {};
    for (const [rKey, cols] of Object.entries(cd)) {
      const r = Number(rKey);
      if (!cols || !Number.isFinite(r)) continue;
      for (const [cKey, rawCell] of Object.entries(cols)) {
        const c = Number(cKey);
        const cell = rawCell as ICellData | undefined;
        if (!cell || !Number.isFinite(c)) continue;
        const ref = `${colIndexToLetters(c)}${r + 1}`;
        if (cell.f) cells[ref] = cell.f;
        else if (cell.v !== undefined && cell.v !== null) cells[ref] = String(cell.v);
      }
    }
    return { id, name: ws?.name || 'Sheet 1', cells };
  });
}

export function markdownToDocumentData(md: string, title = 'Aegis Document'): Partial<IDocumentData> {
  const lines = (md || 'Start typing your document...').replace(/\r\n/g, '\n').split('\n');
  let stream = '';
  const paragraphs: IParagraph[] = [];
  const textRuns: ITextRun[] = [];

  for (const rawLine of lines) {
    let line = rawLine;
    let namedStyleType: NamedStyleType = NamedStyleType.NORMAL_TEXT;
    let isBullet = false;
    let bulletListType: string = PresetListType.BULLET_LIST;

    if (line.startsWith('# ')) {
      namedStyleType = NamedStyleType.HEADING_1;
      line = line.slice(2);
    } else if (line.startsWith('## ')) {
      namedStyleType = NamedStyleType.HEADING_2;
      line = line.slice(3);
    } else if (line.startsWith('### ')) {
      namedStyleType = NamedStyleType.HEADING_3;
      line = line.slice(4);
    } else if (/^[-*•]\s+/.test(line)) {
      isBullet = true;
      line = line.replace(/^[-*•]\s+/, '');
    } else if (/^\d+\.\s+/.test(line)) {
      isBullet = true;
      bulletListType = PresetListType.ORDER_LIST;
      line = line.replace(/^\d+\.\s+/, '');
    }

    // Parse simple **bold** and `code` spans cleanly
    const lineStart = stream.length;
    const tokenRe = /\*\*([^*]+)\*\*|`([^`]+)`/g;
    let lastIdx = 0;
    let plainLine = '';
    let match: RegExpExecArray | null;
    const pendingRuns: Array<{ st: number; ed: number; ts: Record<string, unknown> }> = [];

    while ((match = tokenRe.exec(line)) !== null) {
      if (match.index > lastIdx) {
        plainLine += line.slice(lastIdx, match.index);
      }
      const st = lineStart + plainLine.length;
      if (match[1]) {
        plainLine += match[1];
        pendingRuns.push({ st, ed: st + match[1].length, ts: { bl: BooleanNumber.TRUE } });
      } else if (match[2]) {
        plainLine += match[2];
        pendingRuns.push({ st, ed: st + match[2].length, ts: { ff: 'IBM Plex Mono', bg: { rgb: '#eef2f7' } } });
      }
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < line.length) {
      plainLine += line.slice(lastIdx);
    }

    stream += plainLine + '\r';
    const paraIdx = stream.length - 1;

    if (namedStyleType !== NamedStyleType.NORMAL_TEXT && plainLine.length > 0) {
      textRuns.push({
        st: lineStart,
        ed: lineStart + plainLine.length,
        ts: {
          bl: BooleanNumber.TRUE,
          fs: namedStyleType === NamedStyleType.HEADING_1 ? 22 : namedStyleType === NamedStyleType.HEADING_2 ? 16 : 13,
        },
      });
    }
    textRuns.push(...(pendingRuns as ITextRun[]));

    paragraphs.push({
      paragraphId: `p-${paragraphs.length + 1}`,
      startIndex: paraIdx,
      paragraphStyle: {
        namedStyleType,
        spaceAbove: { v: namedStyleType !== NamedStyleType.NORMAL_TEXT ? 8 : 3 },
        spaceBelow: { v: 4 },
      },
      ...(isBullet
        ? {
            bullet: {
              listId: 'list-main',
              listType: bulletListType,
              nestingLevel: 0,
            },
          }
        : {}),
    });
  }

  stream += '\n';

  return {
    id: `doc-${Date.now().toString(36)}`,
    title,
    locale: LocaleType.EN_US,
    body: {
      dataStream: stream,
      paragraphs,
      textRuns,
      sectionBreaks: [{ sectionId: 'sec-1', startIndex: stream.length - 1 }],
    },
    documentStyle: {
      documentFlavor: DocumentFlavor.TRADITIONAL,
      pageSize: { width: 595, height: 842 },
      marginTop: 56,
      marginBottom: 56,
      marginLeft: 64,
      marginRight: 64,
    },
  };
}

export function documentDataToMarkdown(doc: Partial<IDocumentData> | undefined): string {
  const body = doc?.body;
  if (!body?.dataStream) return '';
  const stream = body.dataStream;
  const paragraphs = body.paragraphs || [];
  const lines: string[] = [];
  let cursor = 0;

  for (const p of paragraphs) {
    const end = p.startIndex;
    const text = stream.slice(cursor, end).replace(/[\r\n]/g, '');
    cursor = end + 1;
    const styleType = p.paragraphStyle?.namedStyleType;
    if (styleType === NamedStyleType.HEADING_1) lines.push(`# ${text}`);
    else if (styleType === NamedStyleType.HEADING_2) lines.push(`## ${text}`);
    else if (styleType === NamedStyleType.HEADING_3) lines.push(`### ${text}`);
    else if (p.bullet) lines.push(`- ${text}`);
    else lines.push(text);
  }
  return lines.join('\n').trim();
}

export function extractWorkbookChartSeries(
  wb: Partial<IWorkbookData> | undefined,
  legacySheets: LegacySheetTab[],
): Array<{ label: string; value: number }> {
  const firstSheetId = wb?.sheetOrder?.[0];
  const cellData = firstSheetId ? wb?.sheets?.[firstSheetId]?.cellData : undefined;
  const list: Array<{ label: string; value: number }> = [];

  if (cellData) {
    for (let r = 1; r <= 20; r++) {
      const row = cellData[r];
      if (!row) continue;
      const lbl = String(row[0]?.v ?? '').trim();
      if (!lbl || lbl.toUpperCase() === 'TOTAL') continue;
      let val = NaN;
      for (const cIdx of [4, 3, 2, 1]) {
        const raw = row[cIdx]?.v;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          val = raw;
          break;
        }
      }
      if (Number.isFinite(val)) list.push({ label: lbl.slice(0, 20), value: val });
    }
    if (list.length > 0) return list;
  }

  const fallback = legacySheets[0]?.cells || {};
  for (let r = 2; r <= 15; r++) {
    const lbl = (fallback[`A${r}`] || '').trim();
    if (!lbl || lbl.toUpperCase() === 'TOTAL') continue;
    for (const c of ['E', 'D', 'C', 'B']) {
      const n = Number(fallback[`${c}${r}`]);
      if (Number.isFinite(n)) {
        list.push({ label: lbl.slice(0, 20), value: n });
        break;
      }
    }
  }
  return list;
}
