import { utf8ToBytes } from '@/infra/crypto/sha256';

export type XlsxCellStyle = 'default' | 'header' | 'currency' | 'percent1' | 'percent2' | 'integer';

export interface XlsxCell {
  value: string | number | null | undefined;
  style?: XlsxCellStyle;
}

export type XlsxCellInput = string | number | null | undefined | XlsxCell;

export interface XlsxSheetSpec {
  name: string;
  headers: string[];
  rows: XlsxCellInput[][];
  freezeHeader?: boolean;
  minColWidth?: number;
  maxColWidth?: number;
}

const STYLE_INDEX: Record<XlsxCellStyle, number> = {
  default: 0,
  header: 1,
  currency: 2,
  percent2: 3,
  percent1: 4,
  integer: 5,
};

// Standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXmlText(raw: string): string {
  // Strip illegal XML 1.0 control characters while preserving tab, LF, CR
  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSheetName(name: string, used: Set<string>, index: number): string {
  const cleaned = name
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  let base = cleaned || `Sheet${index + 1}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tag = ` (${suffix++})`;
    candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function columnLetter(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function displayWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    // Wide CJK / full-width glyphs count as ~2 character widths in Excel
    w += code > 0x2e7f ? 2 : 1;
  }
  return w;
}

function normalizeCell(input: XlsxCellInput): XlsxCell {
  if (input !== null && typeof input === 'object') {
    return input;
  }
  return { value: input };
}

function buildWorksheetXml(sheet: XlsxSheetSpec): string {
  const colCount = Math.max(
    sheet.headers.length,
    ...sheet.rows.map((r) => r.length),
  );
  const minWidth = sheet.minColWidth ?? 10;
  const maxWidth = sheet.maxColWidth ?? 44;
  const colWidths = new Array<number>(colCount).fill(minWidth);

  for (let c = 0; c < sheet.headers.length; c++) {
    colWidths[c] = Math.max(colWidths[c], displayWidth(sheet.headers[c]) + 4);
  }

  const rowXmlParts: string[] = [];

  // Header row (row 1)
  if (sheet.headers.length > 0) {
    const headerCells: string[] = [];
    for (let c = 0; c < sheet.headers.length; c++) {
      const ref = `${columnLetter(c)}1`;
      headerCells.push(
        `<c r="${ref}" t="inlineStr" s="${STYLE_INDEX.header}"><is><t xml:space="preserve">${escapeXmlText(sheet.headers[c])}</t></is></c>`,
      );
    }
    rowXmlParts.push(`<row r="1" ht="22" customHeight="1">${headerCells.join('')}</row>`);
  }

  // Data rows (starting at row 2 if headers present, else row 1)
  const startRow = sheet.headers.length > 0 ? 2 : 1;
  for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
    const rowNum = startRow + rIdx;
    const row = sheet.rows[rIdx];
    const cellsXml: string[] = [];

    for (let c = 0; c < row.length; c++) {
      const cell = normalizeCell(row[c]);
      const val = cell.value;
      if (val === null || val === undefined || val === '') continue;

      const ref = `${columnLetter(c)}${rowNum}`;
      const styleIdx = cell.style ? STYLE_INDEX[cell.style] : STYLE_INDEX.default;

      if (typeof val === 'number' && Number.isFinite(val)) {
        const formattedLen = String(val).length + 3;
        colWidths[c] = Math.max(colWidths[c], formattedLen);
        const sAttr = styleIdx > 0 ? ` s="${styleIdx}"` : '';
        cellsXml.push(`<c r="${ref}"${sAttr}><v>${val}</v></c>`);
      } else {
        const str = String(val);
        colWidths[c] = Math.max(colWidths[c], displayWidth(str) + 2);
        const sAttr = styleIdx > 0 ? ` s="${styleIdx}"` : '';
        cellsXml.push(
          `<c r="${ref}" t="inlineStr"${sAttr}><is><t xml:space="preserve">${escapeXmlText(str)}</t></is></c>`,
        );
      }
    }

    if (cellsXml.length > 0) {
      rowXmlParts.push(`<row r="${rowNum}">${cellsXml.join('')}</row>`);
    }
  }

  const colsXml =
    colCount > 0
      ? `<cols>${colWidths
          .map((w, idx) => {
            const clamped = Math.min(maxWidth, Math.max(minWidth, w));
            return `<col min="${idx + 1}" max="${idx + 1}" width="${clamped.toFixed(1)}" customWidth="1"/>`;
          })
          .join('')}</cols>`
      : '';

  const sheetViewsXml =
    sheet.freezeHeader !== false && sheet.headers.length > 0
      ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';

  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    sheetViewsXml +
    '<sheetFormatPr defaultRowHeight="19"/>' +
    colsXml +
    `<sheetData>${rowXmlParts.join('')}</sheetData>` +
    '</worksheet>'
  );
}

function buildStylesXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="4">' +
    '<numFmt numFmtId="164" formatCode="#,##0.00"/>' +
    '<numFmt numFmtId="165" formatCode="0.00"/>' +
    '<numFmt numFmtId="166" formatCode="0.0"/>' +
    '<numFmt numFmtId="167" formatCode="0"/>' +
    '</numFmts>' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE5E7EB"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FF9CA3AF"/></bottom><diagonal/></border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="6">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'
  );
}

function buildContentTypesXml(sheetCount: number): string {
  const sheetOverrides = Array.from(
    { length: sheetCount },
    (_, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    sheetOverrides +
    '</Types>'
  );
}

function buildRootRelsXml(): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>'
  );
}

function buildWorkbookXml(sheetNames: string[]): string {
  const sheets = sheetNames
    .map(
      (name, idx) =>
        `<sheet name="${escapeXmlText(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`,
    )
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets>${sheets}</sheets>` +
    '</workbook>'
  );
}

function buildWorkbookRelsXml(sheetCount: number): string {
  const sheetRels = Array.from(
    { length: sheetCount },
    (_, i) =>
      `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
  ).join('');
  const styleRel = `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheetRels +
    styleRel +
    '</Relationships>'
  );
}

function encodeDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  return {
    dosTime: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    dosDate: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

/**
 * Packages files into a standard uncompressed (STORE) ZIP archive compatible with
 * Excel, WPS, Numbers, Google Sheets, and all unzip tools.
 */
function buildZipStore(
  entries: readonly { path: string; data: Uint8Array }[],
  nowMs = Date.now(),
): Uint8Array {
  const { dosTime, dosDate } = encodeDosDateTime(new Date(nowMs));
  const prepared = entries.map((e) => ({
    nameBytes: utf8ToBytes(e.path),
    data: e.data,
    crc: computeCrc32(e.data),
    offset: 0,
  }));

  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    item.offset = localTotal;
    localTotal += 30 + item.nameBytes.length + item.data.length;
    centralTotal += 46 + item.nameBytes.length;
  }

  const totalSize = localTotal + centralTotal + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  let pos = 0;

  // 1. Local file headers + file payloads
  for (const item of prepared) {
    view.setUint32(pos, 0x04034b50, true); // Local file header signature
    view.setUint16(pos + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(pos + 6, 0x0800, true); // General purpose bit flag (UTF-8)
    view.setUint16(pos + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(pos + 10, dosTime, true);
    view.setUint16(pos + 12, dosDate, true);
    view.setUint32(pos + 14, item.crc, true);
    view.setUint32(pos + 18, item.data.length, true);
    view.setUint32(pos + 22, item.data.length, true);
    view.setUint16(pos + 26, item.nameBytes.length, true);
    view.setUint16(pos + 28, 0, true); // Extra field length
    pos += 30;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
    out.set(item.data, pos);
    pos += item.data.length;
  }

  // 2. Central directory headers
  const centralOffset = pos;
  for (const item of prepared) {
    view.setUint32(pos, 0x02014b50, true); // Central directory signature
    view.setUint16(pos + 4, 20, true); // Version made by
    view.setUint16(pos + 6, 20, true); // Version needed
    view.setUint16(pos + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(pos + 10, 0, true); // STORE
    view.setUint16(pos + 12, dosTime, true);
    view.setUint16(pos + 14, dosDate, true);
    view.setUint32(pos + 16, item.crc, true);
    view.setUint32(pos + 20, item.data.length, true);
    view.setUint32(pos + 24, item.data.length, true);
    view.setUint16(pos + 28, item.nameBytes.length, true);
    view.setUint16(pos + 30, 0, true); // Extra
    view.setUint16(pos + 32, 0, true); // Comment
    view.setUint16(pos + 34, 0, true); // Disk number start
    view.setUint16(pos + 36, 0, true); // Internal attrs
    view.setUint32(pos + 38, 0, true); // External attrs
    view.setUint32(pos + 42, item.offset, true); // Relative offset of local header
    pos += 46;
    out.set(item.nameBytes, pos);
    pos += item.nameBytes.length;
  }

  // 3. End of central directory record
  view.setUint32(pos, 0x06054b50, true);
  view.setUint16(pos + 4, 0, true); // Disk number
  view.setUint16(pos + 6, 0, true); // Start disk
  view.setUint16(pos + 8, prepared.length, true);
  view.setUint16(pos + 10, prepared.length, true);
  view.setUint32(pos + 12, centralTotal, true);
  view.setUint32(pos + 16, centralOffset, true);
  view.setUint16(pos + 20, 0, true); // Comment length

  return out;
}

/**
 * Generates a standards-compliant multi-sheet OOXML `.xlsx` workbook as a `Uint8Array`
 * with zero external dependencies (runs identically on Hermes, Android, iOS, Web, and Node).
 */
export function buildXlsxWorkbookBytes(
  sheets: readonly XlsxSheetSpec[],
  nowMs = Date.now(),
): Uint8Array {
  const safeSheets =
    sheets.length > 0
      ? sheets
      : [{ name: 'Sheet1', headers: [], rows: [] }];

  const usedNames = new Set<string>();
  const sheetNames = safeSheets.map((s, idx) =>
    sanitizeSheetName(s.name, usedNames, idx),
  );

  const zipEntries: { path: string; data: Uint8Array }[] = [
    {
      path: '[Content_Types].xml',
      data: utf8ToBytes(buildContentTypesXml(safeSheets.length)),
    },
    {
      path: '_rels/.rels',
      data: utf8ToBytes(buildRootRelsXml()),
    },
    {
      path: 'xl/workbook.xml',
      data: utf8ToBytes(buildWorkbookXml(sheetNames)),
    },
    {
      path: 'xl/_rels/workbook.xml.rels',
      data: utf8ToBytes(buildWorkbookRelsXml(safeSheets.length)),
    },
    {
      path: 'xl/styles.xml',
      data: utf8ToBytes(buildStylesXml()),
    },
  ];

  for (let i = 0; i < safeSheets.length; i++) {
    zipEntries.push({
      path: `xl/worksheets/sheet${i + 1}.xml`,
      data: utf8ToBytes(buildWorksheetXml(safeSheets[i])),
    });
  }

  return buildZipStore(zipEntries, nowMs);
}
