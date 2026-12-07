import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import {
  decodeStatementBuffer,
  detectAccountFromText,
  detectBrazilianInstitution,
  detectDateRangeFromText,
  detectDuplicatesInBatch,
  inferDateRangeFromTransactions,
  inferPeriodFromTransactions,
  parseFlexibleAmount,
  parseFlexibleDate,
  type MovementType,
  type StatementExtractionResult,
  type StatementFormat,
} from './types.ts';

type CellPrimitive = string | number | Date | null;

function normalizeHeader(header: string): string {
  return header
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const normalized = headers.map(normalizeHeader);
  for (const candidate of candidates) {
    const exact = normalized.findIndex((h) => h === candidate);
    if (exact !== -1) return exact;
  }
  for (const candidate of candidates) {
    const partial = normalized.findIndex((h) => h.includes(candidate));
    if (partial !== -1) return partial;
  }
  return -1;
}

function unwrapExcelJsCellValue(value: ExcelJS.CellValue): CellPrimitive {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'boolean') return value ? 'true' : 'false';

  if (typeof value === 'object') {
    if ('result' in value && value.result !== undefined) {
      return unwrapExcelJsCellValue(value.result as ExcelJS.CellValue);
    }
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) => String(part.text ?? ''))
        .join('')
        .trim();
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text.trim();
    }
    if ('sharedFormula' in value) {
      return null;
    }
  }
  return String(value).trim();
}

function decodeHtmlEntities(input: string): string {
  const named: Record<string, string> = {
    '&nbsp;': ' ',
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&aacute;': 'á',
    '&Aacute;': 'Á',
    '&agrave;': 'à',
    '&acirc;': 'â',
    '&atilde;': 'ã',
    '&Atilde;': 'Ã',
    '&eacute;': 'é',
    '&Eacute;': 'É',
    '&ecirc;': 'ê',
    '&iacute;': 'í',
    '&oacute;': 'ó',
    '&ocirc;': 'ô',
    '&otilde;': 'õ',
    '&uacute;': 'ú',
    '&ccedil;': 'ç',
    '&Ccedil;': 'Ç',
  };

  let result = input;
  for (const [entity, replacement] of Object.entries(named)) {
    result = result.replaceAll(entity, replacement);
  }
  result = result.replace(/&#(\d+);/g, (_, code) =>
    String.fromCharCode(Number(code) || 32)
  );
  result = result.replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16) || 32)
  );
  return result.replace(/\s+/g, ' ').trim();
}

function parseHtmlTableToRows(html: string): CellPrimitive[][] {
  const rows: CellPrimitive[][] = [];
  const trMatches = html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi);
  if (!trMatches) return rows;

  for (const tr of trMatches) {
    const cells: CellPrimitive[] = [];
    const cellRegex = /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi;
    let match: RegExpExecArray | null;
    while ((match = cellRegex.exec(tr)) !== null) {
      const stripped = match[1].replace(/<[^>]+>/g, ' ');
      cells.push(decodeHtmlEntities(stripped));
    }
    if (cells.some((c) => c !== null && String(c).trim().length > 0)) {
      rows.push(cells);
    }
  }
  return rows;
}

function parseSpreadsheetMlXmlToRows(xml: string): CellPrimitive[][] {
  const rows: CellPrimitive[][] = [];
  const rowMatches = xml.match(/<Row\b[^>]*>[\s\S]*?<\/Row>/gi);
  if (!rowMatches) return rows;

  for (const rowXml of rowMatches) {
    const cells: CellPrimitive[] = [];
    const cellRegex = /<Cell\b([^>]*)>([\s\S]*?)<\/Cell>/gi;
    let match: RegExpExecArray | null;
    while ((match = cellRegex.exec(rowXml)) !== null) {
      const attrs = match[1] || '';
      const idxMatch = attrs.match(/Index="(\d+)"/i);
      if (idxMatch) {
        const targetIndex = Number(idxMatch[1]) - 1;
        while (cells.length < targetIndex) cells.push('');
      }
      const dataMatch = match[2].match(/<Data\b[^>]*>([\s\S]*?)<\/Data>/i);
      const val = dataMatch ? decodeHtmlEntities(dataMatch[1]) : '';
      cells.push(val);
    }
    if (cells.some((c) => c !== null && String(c).trim().length > 0)) {
      rows.push(cells);
    }
  }
  return rows;
}

/**
 * Leitor puro de arquivos binários OLE2 (CFB) + BIFF8 (.xls legado)
 * sem dependências externas com vulnerabilidades.
 */
function isOle2CompoundFile(buffer: Buffer): boolean {
  return (
    buffer.length >= 512 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  );
}

function extractOle2WorkbookStream(buffer: Buffer): Buffer | null {
  if (!isOle2CompoundFile(buffer)) return null;

  const sectorShift = buffer.readUInt16LE(30);
  const miniSectorShift = buffer.readUInt16LE(32);
  if (sectorShift < 9 || sectorShift > 12) return null;

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << (miniSectorShift || 6);
  const totalFatSectors = buffer.readUInt32LE(44);
  const firstDirSector = buffer.readInt32LE(48);
  const miniCutoff = buffer.readUInt32LE(56) || 4096;
  const firstMiniFatSector = buffer.readInt32LE(60);
  const firstDifatSector = buffer.readInt32LE(68);
  const totalDifatSectors = buffer.readUInt32LE(72);

  const ENDOFCHAIN = -2;
  const FREESECT = -1;

  const readSector = (secId: number): Buffer => {
    const offset = (secId + 1) * sectorSize;
    if (offset < 0 || offset >= buffer.length) return Buffer.alloc(0);
    return buffer.subarray(offset, Math.min(offset + sectorSize, buffer.length));
  };

  // Monta lista de setores FAT a partir do cabeçalho (109 entradas DIFAT) + cadeia DIFAT
  const fatSectorIds: number[] = [];
  for (let i = 0; i < 109 && fatSectorIds.length < totalFatSectors; i += 1) {
    const secId = buffer.readInt32LE(76 + i * 4);
    if (secId >= 0) fatSectorIds.push(secId);
  }

  let difatSec = firstDifatSector;
  let difatSteps = 0;
  while (difatSec >= 0 && difatSteps < totalDifatSectors && difatSteps < 256) {
    const sec = readSector(difatSec);
    if (sec.length < sectorSize) break;
    const entriesPerSec = sectorSize / 4 - 1;
    for (let i = 0; i < entriesPerSec && fatSectorIds.length < totalFatSectors; i += 1) {
      const secId = sec.readInt32LE(i * 4);
      if (secId >= 0) fatSectorIds.push(secId);
    }
    difatSec = sec.readInt32LE(entriesPerSec * 4);
    difatSteps += 1;
  }

  const fat: number[] = [];
  for (const fatSecId of fatSectorIds) {
    const sec = readSector(fatSecId);
    for (let pos = 0; pos + 4 <= sec.length; pos += 4) {
      fat.push(sec.readInt32LE(pos));
    }
  }

  const readChain = (startSec: number, maxBytes?: number): Buffer => {
    const chunks: Buffer[] = [];
    let current = startSec;
    const visited = new Set<number>();
    let totalRead = 0;
    while (current >= 0 && current !== ENDOFCHAIN && current !== FREESECT && !visited.has(current)) {
      visited.add(current);
      const sec = readSector(current);
      if (sec.length === 0) break;
      chunks.push(sec);
      totalRead += sec.length;
      if (maxBytes !== undefined && totalRead >= maxBytes) break;
      current = fat[current] ?? ENDOFCHAIN;
    }
    const combined = Buffer.concat(chunks);
    return maxBytes !== undefined ? combined.subarray(0, maxBytes) : combined;
  };

  // Lê diretório
  const dirBuffer = readChain(firstDirSector);
  let rootStartSector = -1;
  let rootSize = 0;
  let workbookStartSector = -1;
  let workbookSize = 0;

  for (let offset = 0; offset + 128 <= dirBuffer.length; offset += 128) {
    const nameLen = dirBuffer.readUInt16LE(offset + 64);
    const objType = dirBuffer[offset + 66];
    if (objType === 0 || nameLen < 2 || nameLen > 64) continue;

    const rawName = dirBuffer.subarray(offset, offset + nameLen - 2).toString('utf16le');
    const startSec = dirBuffer.readInt32LE(offset + 116);
    const streamSize = dirBuffer.readUInt32LE(offset + 120);

    if (objType === 5) {
      rootStartSector = startSec;
      rootSize = streamSize;
    } else if (
      objType === 2 &&
      (rawName.toLowerCase() === 'workbook' || rawName.toLowerCase() === 'book')
    ) {
      workbookStartSector = startSec;
      workbookSize = streamSize;
    }
  }

  if (workbookStartSector < 0 || workbookSize <= 0) return null;

  if (workbookSize >= miniCutoff) {
    return readChain(workbookStartSector, workbookSize);
  }

  // Stream pequeno armazenado no MiniStream do Root Entry
  if (rootStartSector < 0 || firstMiniFatSector < 0) return null;
  const miniStream = readChain(rootStartSector, rootSize);
  const miniFatBuf = readChain(firstMiniFatSector);
  const miniFat: number[] = [];
  for (let pos = 0; pos + 4 <= miniFatBuf.length; pos += 4) {
    miniFat.push(miniFatBuf.readInt32LE(pos));
  }

  const miniChunks: Buffer[] = [];
  let currentMini = workbookStartSector;
  const visitedMini = new Set<number>();
  let readMiniBytes = 0;
  while (
    currentMini >= 0 &&
    currentMini !== ENDOFCHAIN &&
    currentMini !== FREESECT &&
    !visitedMini.has(currentMini) &&
    readMiniBytes < workbookSize
  ) {
    visitedMini.add(currentMini);
    const start = currentMini * miniSectorSize;
    if (start >= miniStream.length) break;
    miniChunks.push(miniStream.subarray(start, Math.min(start + miniSectorSize, miniStream.length)));
    readMiniBytes += miniSectorSize;
    currentMini = miniFat[currentMini] ?? ENDOFCHAIN;
  }

  return Buffer.concat(miniChunks).subarray(0, workbookSize);
}

function decodeRkValue(rk: number): number {
  const isDiv100 = (rk & 0x01) !== 0;
  const isInt = (rk & 0x02) !== 0;
  let value: number;
  if (isInt) {
    value = rk >> 2;
  } else {
    const tmp = Buffer.alloc(8);
    tmp.writeUInt32LE(0, 0);
    tmp.writeUInt32LE((rk & 0xfffffffc) >>> 0, 4);
    value = tmp.readDoubleLE(0);
  }
  return isDiv100 ? value / 100 : value;
}

function parseBiff8Sst(chunks: Buffer[]): string[] {
  const strings: string[] = [];
  if (chunks.length === 0 || chunks[0].length < 8) return strings;

  const uniqueCount = chunks[0].readUInt32LE(4);
  let chunkIdx = 0;
  let offset = 8;

  const ensureBytes = (count: number): boolean => {
    while (chunkIdx < chunks.length && offset >= chunks[chunkIdx].length) {
      chunkIdx += 1;
      offset = 0;
    }
    return chunkIdx < chunks.length && offset + count <= chunks[chunkIdx].length;
  };

  const readU8 = (): number => {
    ensureBytes(1);
    const val = chunks[chunkIdx][offset];
    offset += 1;
    return val;
  };

  const readU16 = (): number => {
    if (!ensureBytes(2)) return 0;
    const val = chunks[chunkIdx].readUInt16LE(offset);
    offset += 2;
    return val;
  };

  const readU32 = (): number => {
    if (!ensureBytes(4)) return 0;
    const val = chunks[chunkIdx].readUInt32LE(offset);
    offset += 4;
    return val;
  };

  const skipBytes = (count: number): void => {
    let remaining = count;
    while (remaining > 0 && chunkIdx < chunks.length) {
      const avail = chunks[chunkIdx].length - offset;
      if (avail <= 0) {
        chunkIdx += 1;
        offset = 0;
        continue;
      }
      const step = Math.min(avail, remaining);
      offset += step;
      remaining -= step;
    }
  };

  for (let i = 0; i < uniqueCount && chunkIdx < chunks.length; i += 1) {
    if (!ensureBytes(3)) break;
    const charCount = readU16();
    let flags = readU8();
    let isUtf16 = (flags & 0x01) !== 0;
    const hasPhonetic = (flags & 0x04) !== 0;
    const hasRichText = (flags & 0x08) !== 0;

    const richRuns = hasRichText ? readU16() : 0;
    const phoneticBytes = hasPhonetic ? readU32() : 0;

    let charsRemaining = charCount;
    let built = '';

    while (charsRemaining > 0 && chunkIdx < chunks.length) {
      if (offset >= chunks[chunkIdx].length) {
        chunkIdx += 1;
        offset = 0;
        if (chunkIdx >= chunks.length) break;
        // Em registros CONTINUE do BIFF8, o primeiro byte reinforma a flag UTF-16
        flags = chunks[chunkIdx][offset];
        offset += 1;
        isUtf16 = (flags & 0x01) !== 0;
      }

      const bytesPerChar = isUtf16 ? 2 : 1;
      const availBytes = chunks[chunkIdx].length - offset;
      const availChars = Math.floor(availBytes / bytesPerChar);
      if (availChars <= 0) {
        chunkIdx += 1;
        offset = 0;
        continue;
      }

      const takeChars = Math.min(charsRemaining, availChars);
      const byteLen = takeChars * bytesPerChar;
      const slice = chunks[chunkIdx].subarray(offset, offset + byteLen);
      built += isUtf16 ? slice.toString('utf16le') : slice.toString('latin1');
      offset += byteLen;
      charsRemaining -= takeChars;
    }

    if (richRuns > 0) skipBytes(richRuns * 4);
    if (phoneticBytes > 0) skipBytes(phoneticBytes);
    strings.push(built.trim());
  }

  return strings;
}

function parseBiff8WorkbookToSheets(stream: Buffer): CellPrimitive[][][] {
  const sstChunks: Buffer[] = [];
  const sheets: Array<Map<number, Map<number, CellPrimitive>>> = [];
  let currentSheet: Map<number, Map<number, CellPrimitive>> | null = null;
  let lastFormulaPos: { row: number; col: number } | null = null;

  // Passo 1: coleta registros (agrupando CONTINUE do SST)
  let pos = 0;
  let inSst = false;
  while (pos + 4 <= stream.length) {
    const opcode = stream.readUInt16LE(pos);
    const length = stream.readUInt16LE(pos + 2);
    pos += 4;
    if (pos + length > stream.length) break;
    const data = stream.subarray(pos, pos + length);
    pos += length;

    if (opcode === 0x00fc) {
      inSst = true;
      sstChunks.push(data);
    } else if (opcode === 0x003c && inSst) {
      sstChunks.push(data);
    } else {
      inSst = false;
    }
  }

  const sst = parseBiff8Sst(sstChunks);

  const setCell = (row: number, col: number, value: CellPrimitive) => {
    if (!currentSheet) return;
    let rowMap = currentSheet.get(row);
    if (!rowMap) {
      rowMap = new Map<number, CellPrimitive>();
      currentSheet.set(row, rowMap);
    }
    rowMap.set(col, value);
  };

  // Passo 2: percorre planilhas e extrai células
  pos = 0;
  while (pos + 4 <= stream.length) {
    const opcode = stream.readUInt16LE(pos);
    const length = stream.readUInt16LE(pos + 2);
    pos += 4;
    if (pos + length > stream.length) break;
    const data = stream.subarray(pos, pos + length);
    pos += length;

    if (opcode === 0x0809 && data.length >= 4) {
      // BOF
      const substreamType = data.readUInt16LE(2);
      if (substreamType === 0x0010) {
        currentSheet = new Map<number, Map<number, CellPrimitive>>();
        sheets.push(currentSheet);
      } else {
        currentSheet = null;
      }
      lastFormulaPos = null;
      continue;
    }

    if (opcode === 0x000a) {
      // EOF
      currentSheet = null;
      lastFormulaPos = null;
      continue;
    }

    if (!currentSheet) continue;

    if (opcode === 0x00fd && data.length >= 10) {
      // LABELSST
      const row = data.readUInt16LE(0);
      const col = data.readUInt16LE(2);
      const sstIdx = data.readUInt32LE(6);
      setCell(row, col, sst[sstIdx] ?? '');
      lastFormulaPos = null;
    } else if ((opcode === 0x0204 || opcode === 0x00d6) && data.length >= 9) {
      // LABEL / RSTRING
      const row = data.readUInt16LE(0);
      const col = data.readUInt16LE(2);
      const charCount = data.readUInt16LE(6);
      const flags = data[8];
      const isUtf16 = (flags & 0x01) !== 0;
      const byteLen = Math.min(data.length - 9, charCount * (isUtf16 ? 2 : 1));
      const str = isUtf16
        ? data.subarray(9, 9 + byteLen).toString('utf16le')
        : data.subarray(9, 9 + byteLen).toString('latin1');
      setCell(row, col, str.trim());
      lastFormulaPos = null;
    } else if (opcode === 0x0203 && data.length >= 14) {
      // NUMBER
      const row = data.readUInt16LE(0);
      const col = data.readUInt16LE(2);
      const num = data.readDoubleLE(6);
      setCell(row, col, Number.isFinite(num) ? num : null);
      lastFormulaPos = null;
    } else if (opcode === 0x027e && data.length >= 10) {
      // RK
      const row = data.readUInt16LE(0);
      const col = data.readUInt16LE(2);
      const rk = data.readInt32LE(6);
      setCell(row, col, decodeRkValue(rk));
      lastFormulaPos = null;
    } else if (opcode === 0x00bd && data.length >= 12) {
      // MULRK
      const row = data.readUInt16LE(0);
      const firstCol = data.readUInt16LE(2);
      const lastCol = data.readUInt16LE(data.length - 2);
      let p = 4;
      for (let c = firstCol; c <= lastCol && p + 6 <= data.length - 2; c += 1) {
        const rk = data.readInt32LE(p + 2);
        setCell(row, c, decodeRkValue(rk));
        p += 6;
      }
      lastFormulaPos = null;
    } else if (opcode === 0x0006 && data.length >= 14) {
      // FORMULA
      const row = data.readUInt16LE(0);
      const col = data.readUInt16LE(2);
      const marker = data.readUInt16LE(12);
      if (marker === 0xffff) {
        // String result follows in STRING (0x0207) record
        if (data[6] === 0x00) {
          lastFormulaPos = { row, col };
        }
      } else {
        const num = data.readDoubleLE(6);
        setCell(row, col, Number.isFinite(num) ? num : null);
        lastFormulaPos = null;
      }
    } else if (opcode === 0x0207 && lastFormulaPos && data.length >= 3) {
      // STRING result of FORMULA
      const charCount = data.readUInt16LE(0);
      const flags = data[2];
      const isUtf16 = (flags & 0x01) !== 0;
      const byteLen = Math.min(data.length - 3, charCount * (isUtf16 ? 2 : 1));
      const str = isUtf16
        ? data.subarray(3, 3 + byteLen).toString('utf16le')
        : data.subarray(3, 3 + byteLen).toString('latin1');
      setCell(lastFormulaPos.row, lastFormulaPos.col, str.trim());
      lastFormulaPos = null;
    }
  }

  return sheets.map((sheetMap) => {
    const rowIndices = Array.from(sheetMap.keys()).sort((a, b) => a - b);
    const grid: CellPrimitive[][] = [];
    for (const rIdx of rowIndices) {
      const colsMap = sheetMap.get(rIdx)!;
      const maxCol = Math.max(...Array.from(colsMap.keys()));
      const rowArr: CellPrimitive[] = Array.from({ length: maxCol + 1 }, () => null);
      for (const [cIdx, val] of colsMap.entries()) {
        rowArr[cIdx] = val;
      }
      if (rowArr.some((v) => v !== null && String(v).trim().length > 0)) {
        grid.push(rowArr);
      }
    }
    return grid;
  });
}

function extractFromSheetGrid(rows: CellPrimitive[][]): {
  instituicaoDetectada: string | null;
  contaDetectada: string | null;
  periodoAbrangidoHeader: string | null;
  lastBalance: number | null;
  skippedLines: number;
  extracted: Array<{
    data: string;
    descricao: string;
    estabelecimento?: string;
    numeroDocumento?: string;
    valor: number;
    tipo: MovementType;
    saldo: number | null;
  }>;
} {
  let headerRowIndex = -1;
  let dateIdx = -1;
  let descIdx = -1;
  let merchantIdx = -1;
  let docIdx = -1;
  let amountIdx = -1;
  let creditIdx = -1;
  let debitIdx = -1;
  let typeIdx = -1;
  let balanceIdx = -1;

  for (let i = 0; i < Math.min(rows.length, 25); i += 1) {
    const candidateRow = rows[i].map((c) => String(c ?? ''));
    const dIdx = findColumnIndex(candidateRow, [
      'data',
      'data lancamento',
      'data movimentacao',
      'data mov',
      'dt lancamento',
      'dt mov',
      'data operacao',
      'date',
      'posting date',
    ]);
    const hIdx = findColumnIndex(candidateRow, [
      'descricao',
      'historico',
      'lancamento',
      'detalhes',
      'memo',
      'discriminacao',
      'description',
      'title',
    ]);
    const mIdx = findColumnIndex(candidateRow, [
      'estabelecimento',
      'favorecido',
      'beneficiario',
      'fornecedor',
      'contraparte',
      'pagador',
      'recebedor',
      'cliente',
      'merchant',
      'payee',
    ]);
    const vIdx = findColumnIndex(candidateRow, [
      'valor',
      'valor r',
      'quantia',
      'amount',
      'montante',
      'valor lancamento',
      'valor liquido',
      'valor total',
    ]);
    const cIdx = findColumnIndex(candidateRow, [
      'credito',
      'entrada',
      'entradas',
      'receita',
      'credit',
    ]);
    const dbIdx = findColumnIndex(candidateRow, [
      'debito',
      'saida',
      'saidas',
      'despesa',
      'debit',
    ]);

    if (dIdx !== -1 && (vIdx !== -1 || cIdx !== -1 || dbIdx !== -1)) {
      headerRowIndex = i;
      dateIdx = dIdx;
      descIdx = hIdx;
      merchantIdx = mIdx;
      amountIdx = vIdx;
      creditIdx = cIdx;
      debitIdx = dbIdx;
      typeIdx = findColumnIndex(candidateRow, [
        'tipo',
        'natureza',
        'dc',
        'd c',
        'operacao',
        'movimento',
        'type',
      ]);
      balanceIdx = findColumnIndex(candidateRow, [
        'saldo',
        'saldo r',
        'saldo apos',
        'saldo final',
        'balance',
      ]);
      docIdx = findColumnIndex(candidateRow, [
        'numero documento',
        'num documento',
        'nr documento',
        'n doc',
        'nr doc',
        'num doc',
        'documento',
        'doc',
        'nsu',
        'identificador',
        'comprovante',
        'id transacao',
      ]);
      break;
    }
  }

  const preambleText = rows
    .slice(0, headerRowIndex > 0 ? headerRowIndex : Math.min(rows.length, 8))
    .map((r) => r.map((c) => String(c ?? '')).join(' '))
    .join('\n');

  const instituicaoDetectada = detectBrazilianInstitution(preambleText);
  const contaDetectada = detectAccountFromText(preambleText);
  const periodoAbrangidoHeader = detectDateRangeFromText(preambleText);

  if (headerRowIndex === -1) {
    return {
      instituicaoDetectada,
      contaDetectada,
      periodoAbrangidoHeader,
      lastBalance: null,
      skippedLines: 0,
      extracted: [],
    };
  }

  const extracted: Array<{
    data: string;
    descricao: string;
    estabelecimento?: string;
    numeroDocumento?: string;
    valor: number;
    tipo: MovementType;
    saldo: number | null;
  }> = [];

  let skippedLines = 0;
  let lastBalance: number | null = null;

  for (let i = headerRowIndex + 1; i < rows.length; i += 1) {
    const row = rows[i];
    const parsedDate = parseFlexibleDate(row[dateIdx]);
    if (!parsedDate) {
      skippedLines += 1;
      continue;
    }

    const rawDesc = descIdx !== -1 ? String(row[descIdx] ?? '').trim() : '';
    const rawMerchant = merchantIdx !== -1 ? String(row[merchantIdx] ?? '').trim() : '';
    const rawDoc = docIdx !== -1 ? String(row[docIdx] ?? '').trim() : '';

    const descricao =
      rawDesc ||
      rawMerchant ||
      row
        .filter(
          (_, idx) =>
            idx !== dateIdx &&
            idx !== amountIdx &&
            idx !== creditIdx &&
            idx !== debitIdx &&
            idx !== balanceIdx &&
            idx !== typeIdx &&
            idx !== docIdx
        )
        .map((c) => String(c ?? '').trim())
        .filter(Boolean)
        .join(' - ') ||
      'Movimentação sem descrição';

    if (/^saldo\s+(anterior|inicial|final|do\s+dia|bloqueado|total)/i.test(descricao)) {
      if (balanceIdx !== -1) {
        const bal = parseFlexibleAmount(
          row[balanceIdx] instanceof Date ? null : (row[balanceIdx] as string | number | null)
        );
        if (bal.value !== null) lastBalance = bal.value;
      }
      continue;
    }

    let valorSigned: number | null = null;
    let explicitType: MovementType | undefined;

    if (amountIdx !== -1 && row[amountIdx] !== null && String(row[amountIdx]).trim() !== '') {
      const parsedVal = parseFlexibleAmount(
        row[amountIdx] instanceof Date ? null : (row[amountIdx] as string | number | null)
      );
      valorSigned = parsedVal.value;
      explicitType = parsedVal.explicitType;
    } else {
      const creditVal =
        creditIdx !== -1 && !(row[creditIdx] instanceof Date)
          ? parseFlexibleAmount(row[creditIdx] as string | number | null).value
          : null;
      const debitVal =
        debitIdx !== -1 && !(row[debitIdx] instanceof Date)
          ? parseFlexibleAmount(row[debitIdx] as string | number | null).value
          : null;

      if (creditVal !== null && Math.abs(creditVal) > 0) {
        valorSigned = Math.abs(creditVal);
        explicitType = 'receita';
      } else if (debitVal !== null && Math.abs(debitVal) > 0) {
        valorSigned = -Math.abs(debitVal);
        explicitType = 'despesa';
      }
    }

    if (valorSigned === null || valorSigned === 0) {
      skippedLines += 1;
      continue;
    }

    let tipo: MovementType =
      explicitType || (valorSigned >= 0 ? 'receita' : 'despesa');

    if (typeIdx !== -1) {
      const rawType = normalizeHeader(String(row[typeIdx] ?? ''));
      if (
        rawType === 'd' ||
        rawType.includes('debito') ||
        rawType.includes('saida') ||
        rawType.includes('despesa')
      ) {
        tipo = 'despesa';
      } else if (
        rawType === 'c' ||
        rawType.includes('credito') ||
        rawType.includes('entrada') ||
        rawType.includes('receita')
      ) {
        tipo = 'receita';
      }
    }

    let saldo: number | null = null;
    if (balanceIdx !== -1 && !(row[balanceIdx] instanceof Date)) {
      const parsedBal = parseFlexibleAmount(row[balanceIdx] as string | number | null);
      if (parsedBal.value !== null) {
        saldo = parsedBal.value;
        lastBalance = saldo;
      }
    }

    extracted.push({
      data: parsedDate,
      descricao,
      ...(rawMerchant ? { estabelecimento: rawMerchant } : {}),
      ...(rawDoc ? { numeroDocumento: rawDoc } : {}),
      valor: Math.round(Math.abs(valorSigned) * 100) / 100,
      tipo,
      saldo,
    });
  }

  return {
    instituicaoDetectada,
    contaDetectada,
    periodoAbrangidoHeader,
    lastBalance,
    skippedLines,
    extracted,
  };
}

export async function parseExcelStatement(
  buffer: Buffer,
  nomeArquivo: string,
  formato: Extract<StatementFormat, 'XLS' | 'XLSX'>,
  existingHashes: Set<string>
): Promise<StatementExtractionResult> {
  const avisos: string[] = [];
  let sheetGrids: CellPrimitive[][][] = [];

  if (formato === 'XLSX') {
    try {
      const workbook = new ExcelJS.Workbook();
      const uint8 = new Uint8Array(buffer);
      await workbook.xlsx.load(uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength));
      workbook.eachSheet((worksheet) => {
        const grid: CellPrimitive[][] = [];
        worksheet.eachRow({ includeEmpty: false }, (row) => {
          const cells: CellPrimitive[] = [];
          const colCount = Math.max(row.cellCount, row.actualCellCount);
          for (let c = 1; c <= colCount; c += 1) {
            cells.push(unwrapExcelJsCellValue(row.getCell(c).value));
          }
          if (cells.some((cell) => cell !== null && String(cell).trim().length > 0)) {
            grid.push(cells);
          }
        });
        if (grid.length > 0) sheetGrids.push(grid);
      });
    } catch (err) {
      throw new Error(
        `Não foi possível ler a planilha XLSX. Verifique se o arquivo não está corrompido ou protegido por senha. (${
          err instanceof Error ? err.message : 'erro interno'
        })`
      );
    }
  } else {
    // Formato .XLS: suporta OLE2/BIFF8 binário, tabelas HTML exportadas como .xls, XML SpreadsheetML e texto delimitado
    if (isOle2CompoundFile(buffer)) {
      const workbookStream = extractOle2WorkbookStream(buffer);
      if (!workbookStream) {
        throw new Error(
          'Não foi possível localizar a planilha interna (Workbook) neste arquivo XLS binário.'
        );
      }
      sheetGrids = parseBiff8WorkbookToSheets(workbookStream).filter((g) => g.length > 0);
    } else {
      const decoded = decodeStatementBuffer(buffer);
      if (/<table\b|<tr\b|<html\b/i.test(decoded)) {
        const htmlRows = parseHtmlTableToRows(decoded);
        if (htmlRows.length > 0) {
          sheetGrids = [htmlRows];
          avisos.push(
            'Arquivo XLS estruturado em tabela HTML bancária interpretado automaticamente.'
          );
        }
      } else if (/<Workbook\b|<Row\b/i.test(decoded)) {
        const xmlRows = parseSpreadsheetMlXmlToRows(decoded);
        if (xmlRows.length > 0) {
          sheetGrids = [xmlRows];
        }
      } else {
        const parsedCsv = Papa.parse<string[]>(decoded, { skipEmptyLines: 'greedy' });
        const rows = parsedCsv.data.filter(
          (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim().length > 0)
        );
        if (rows.length > 0) {
          sheetGrids = [rows];
        }
      }
    }
  }

  if (sheetGrids.length === 0) {
    throw new Error(
      `A planilha ${formato} não contém abas ou linhas com dados legíveis.`
    );
  }

  // Analisa todas as abas e seleciona a de maior quantidade de lançamentos válidos (ou consolida se houver várias)
  const parsedSheets = sheetGrids.map(extractFromSheetGrid);
  const validSheets = parsedSheets.filter((s) => s.extracted.length > 0);

  if (validSheets.length === 0) {
    throw new Error(
      `Não foi possível identificar as colunas de Data e Valor nesta planilha ${formato}. Verifique se há cabeçalho com Data e Valor/Débito/Crédito.`
    );
  }

  // Consolida abas válidas
  const combinedExtracted = validSheets.flatMap((s) => s.extracted);
  const totalSkipped = validSheets.reduce((acc, s) => acc + s.skippedLines, 0);
  const instituicaoDetectada =
    validSheets.find((s) => s.instituicaoDetectada)?.instituicaoDetectada ??
    parsedSheets.find((s) => s.instituicaoDetectada)?.instituicaoDetectada ??
    null;
  const contaDetectada =
    validSheets.find((s) => s.contaDetectada)?.contaDetectada ??
    parsedSheets.find((s) => s.contaDetectada)?.contaDetectada ??
    null;
  const periodoAbrangidoHeader =
    validSheets.find((s) => s.periodoAbrangidoHeader)?.periodoAbrangidoHeader ??
    parsedSheets.find((s) => s.periodoAbrangidoHeader)?.periodoAbrangidoHeader ??
    null;
  const lastBalance =
    [...validSheets].reverse().find((s) => s.lastBalance !== null)?.lastBalance ?? null;

  if (validSheets.length > 1) {
    avisos.push(
      `${validSheets.length} abas com movimentações financeiras foram consolidadas na leitura da planilha.`
    );
  }
  if (totalSkipped > 0) {
    avisos.push(
      `${totalSkipped} ${
        totalSkipped === 1 ? 'linha auxiliar ignorada' : 'linhas auxiliares ignoradas'
      } durante a leitura da planilha ${formato}.`
    );
  }

  const movimentacoes = detectDuplicatesInBatch(combinedExtracted, existingHashes);

  return {
    formato,
    nomeArquivo,
    instituicaoDetectada,
    contaDetectada,
    periodoDetectado: inferPeriodFromTransactions(movimentacoes),
    periodoAbrangido:
      periodoAbrangidoHeader || inferDateRangeFromTransactions(movimentacoes),
    saldoFinal: lastBalance,
    usouOcr: false,
    avisos,
    movimentacoes,
  };
}
