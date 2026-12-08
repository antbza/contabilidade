import crypto from 'node:crypto';

export type StatementFormat = 'PDF' | 'OFX' | 'CSV' | 'XLS' | 'XLSX';
export type MovementType = 'receita' | 'despesa';

export interface RawExtractedTransaction {
  data: string; // YYYY-MM-DD
  descricao: string;
  estabelecimento?: string;
  numeroDocumento?: string;
  valor: number; // Always positive magnitude
  tipo: MovementType;
  saldo: number | null;
  fitId?: string;
  hashUnico: string;
  possivelDuplicata: boolean;
  motivoDuplicata: string;
}

export interface StatementExtractionResult {
  formato: StatementFormat;
  nomeArquivo: string;
  instituicaoDetectada: string | null;
  contaDetectada: string | null;
  periodoDetectado: string | null;
  periodoAbrangido: string | null;
  saldoFinal: number | null;
  usouOcr?: boolean;
  avisos: string[];
  movimentacoes: RawExtractedTransaction[];
}

/**
 * Decodifica buffers bancários brasileiros lidando com UTF-8 (com/sem BOM) e Latin-1 / Windows-1252.
 */
export function decodeStatementBuffer(buffer: Buffer): string {
  // Remove UTF-8 BOM se presente
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }

  const utf8Text = buffer.toString('utf8');
  // Se houver caractere de substituição (), decodifica como Latin-1 (muito comum em bancos BR)
  if (utf8Text.includes('\uFFFD')) {
    return buffer.toString('latin1');
  }
  return utf8Text;
}

/**
 * Converte formatos monetários brasileiros ("1.234,56", "-450,00", "R$ (120,50)", "150,00 D")
 * e internacionais ("-1234.56", "1,234.56") em número com sinal.
 */
export function parseFlexibleAmount(raw: string | number | null | undefined): {
  value: number | null;
  explicitType?: MovementType;
} {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { value: Math.round(raw * 100) / 100 } : { value: null };
  }
  if (!raw) return { value: null };

  let text = String(raw).trim();
  if (!text) return { value: null };

  let explicitType: MovementType | undefined;
  let isNegative = false;

  // Indicadores de débito / crédito no final ou início (ex.: "150,00 D", "150,00-", "C 500,00")
  if (/\bD\b$/i.test(text) || /^D\b/i.test(text)) {
    explicitType = 'despesa';
    isNegative = true;
    text = text.replace(/\bD\b$/i, '').replace(/^D\b/i, '').trim();
  } else if (/\bC\b$/i.test(text) || /^C\b/i.test(text)) {
    explicitType = 'receita';
    text = text.replace(/\bC\b$/i, '').replace(/^C\b/i, '').trim();
  }

  // Parênteses contábeis indicam negativo: "(150,00)"
  if (text.startsWith('(') && text.endsWith(')')) {
    isNegative = true;
    text = text.slice(1, -1).trim();
  }

  // Sinal negativo no final: "150,00-"
  if (text.endsWith('-')) {
    isNegative = true;
    text = text.slice(0, -1).trim();
  }

  // Remove símbolo de moeda e espaços
  text = text.replace(/R\$/gi, '').replace(/\s+/g, '');

  if (text.startsWith('-')) {
    isNegative = true;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }

  // Limpa caracteres restantes que não sejam dígitos, ponto ou vírgula
  text = text.replace(/[^0-9.,]/g, '');
  if (!text) return { value: null };

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');

  let normalized = text;
  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // Formato brasileiro: 1.234,56
      normalized = text.replace(/\./g, '').replace(',', '.');
    } else {
      // Formato americano: 1,234.56
      normalized = text.replace(/,/g, '');
    }
  } else if (lastComma !== -1) {
    const decimals = text.length - lastComma - 1;
    if (decimals <= 2) {
      normalized = text.replace(',', '.');
    } else {
      normalized = text.replace(/,/g, '');
    }
  } else if (lastDot !== -1) {
    const decimals = text.length - lastDot - 1;
    if (decimals === 3 && text.split('.').length >= 2) {
      // Ex.: 1.200 (milhar sem centavos)
      normalized = text.replace(/\./g, '');
    }
  }

  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) return { value: null };

  const signed = isNegative ? -Math.abs(parsed) : parsed;
  return { value: Math.round(signed * 100) / 100, explicitType };
}

/**
 * Converte números seriais de data do Excel (sistema 1900) para YYYY-MM-DD.
 */
export function parseExcelSerialDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 32874 || serial > 73415) {
    // Faixa aproximada 1990-01-01 .. 2100-12-31
    return null;
  }
  const wholeDays = Math.floor(serial);
  // Excel conta 29/02/1900 erroneamente (bug histórico Lotus 1-2-3)
  const adjustedDays = wholeDays > 59 ? wholeDays - 1 : wholeDays;
  const epochUtc = Date.UTC(1899, 11, 31);
  const date = new Date(epochUtc + adjustedDays * 86400 * 1000);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  if (!isValidCalendarDate(y, m, d)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Converte datas em formatos comuns (DD/MM/YYYY, DD/MM/YY, YYYY-MM-DD, YYYYMMDD, DD/MM, Date, serial Excel)
 * para ISO YYYY-MM-DD.
 */
export function parseFlexibleDate(
  raw: string | number | Date | null | undefined,
  fallbackYear?: number
): string | null {
  if (raw === null || raw === undefined) return null;

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    const y = raw.getUTCFullYear();
    const m = raw.getUTCMonth() + 1;
    const d = raw.getUTCDate();
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  if (typeof raw === 'number') {
    return parseExcelSerialDate(raw);
  }

  const text = String(raw).trim();
  if (!text) return null;

  // YYYY-MM-DD (ou com timestamp)
  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM/YYYY ou DD-MM-YYYY ou DD.MM.YYYY
  const brFullMatch = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (brFullMatch) {
    const d = Number(brFullMatch[1]);
    const m = Number(brFullMatch[2]);
    let y = Number(brFullMatch[3]);
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // OFX YYYYMMDD...
  const ofxMatch = text.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ofxMatch) {
    const y = Number(ofxMatch[1]);
    const m = Number(ofxMatch[2]);
    const d = Number(ofxMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // DD/MM sem ano (comum em extratos PDF)
  const shortBrMatch = text.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (shortBrMatch) {
    const d = Number(shortBrMatch[1]);
    const m = Number(shortBrMatch[2]);
    const y = fallbackYear || new Date().getFullYear();
    if (isValidCalendarDate(y, m, d)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Número serial do Excel salvo como string
  if (/^\d{5}(?:\.\d+)?$/.test(text)) {
    const serial = Number(text);
    const parsedSerial = parseExcelSerialDate(serial);
    if (parsedSerial) return parsedSerial;
  }

  return null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function formatIsoDateBr(isoDate: string): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function detectBrazilianInstitution(text: string): string | null {
  const knownBanks: Array<[string, string]> = [
    ['Banco do Brasil', 'Banco do Brasil'],
    ['Itaú Unibanco', 'Itaú'],
    ['Itaú', 'Itaú'],
    ['Itau', 'Itaú'],
    ['Bradesco', 'Bradesco'],
    ['Santander', 'Santander'],
    ['Caixa Econômica', 'Caixa Econômica Federal'],
    ['Caixa Economica', 'Caixa Econômica Federal'],
    ['Nu Pagamentos', 'Nubank'],
    ['Nubank', 'Nubank'],
    ['Banco Inter', 'Banco Inter'],
    ['Sicoob', 'Sicoob'],
    ['Sicredi', 'Sicredi'],
    ['BTG Pactual', 'BTG Pactual'],
    ['Cora', 'Cora'],
    ['Mercado Pago', 'Mercado Pago'],
    ['PagBank', 'PagBank'],
    ['PagSeguro', 'PagBank'],
    ['Stone', 'Stone'],
    ['Banco Safra', 'Safra'],
    ['Banrisul', 'Banrisul'],
    ['C6 Bank', 'C6 Bank'],
    ['Banco Original', 'Banco Original'],
    ['Banco BS2', 'BS2'],
    ['XP Investimentos', 'XP'],
  ];
  const lower = text.toLowerCase();
  for (const [needle, label] of knownBanks) {
    if (lower.includes(needle.toLowerCase())) {
      return label;
    }
  }
  return null;
}

export function detectAccountFromText(text: string): string | null {
  // Padrão Agência + Conta
  const agConta = text.match(
    /ag[êe]ncia\s*[:\-]?\s*(\d{3,5}(?:-\d)?)\s*[\/|·,\s]+(?:c\/?c|conta(?:\s+corrente|\s+pj)?)\s*[:\-]?\s*([\d.\-xX]{3,20})/i
  );
  if (agConta) {
    return `Ag. ${agConta[1].trim()} · Conta ${agConta[2].trim()}`;
  }

  const agShort = text.match(
    /\bag\.?\s*[:\-]?\s*(\d{3,5}(?:-\d)?)\s*[\/|·,\s]+(?:c\/?c|conta)\s*[:\-]?\s*([\d.\-xX]{3,20})/i
  );
  if (agShort) {
    return `Ag. ${agShort[1].trim()} · Conta ${agShort[2].trim()}`;
  }

  const onlyAccount = text.match(
    /\bconta(?:\s+corrente|\s+banc[áa]ria|\s+pj)?\s*[:\-]\s*([\d.\-xX]{4,20})/i
  );
  if (onlyAccount) {
    return `Conta ${onlyAccount[1].trim()}`;
  }

  return null;
}

export function detectDateRangeFromText(text: string): string | null {
  const match = text.match(
    /per[íi]odo\s*[:\-]?\s*(\d{2}\/\d{2}\/\d{2,4})\s*(?:a|at[ée]|-|–)\s*(\d{2}\/\d{2}\/\d{2,4})/i
  );
  if (match) {
    const start = parseFlexibleDate(match[1]);
    const end = parseFlexibleDate(match[2]);
    if (start && end) {
      return `${formatIsoDateBr(start)} a ${formatIsoDateBr(end)}`;
    }
  }
  return null;
}

export function normalizeDescriptionForHash(description: string): string {
  return description
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function buildTransactionHash(params: {
  data: string;
  descricao: string;
  valor: number;
  tipo: MovementType;
  fitId?: string;
}): string {
  const canonical = [
    params.data,
    params.tipo,
    Math.abs(params.valor).toFixed(2),
    normalizeDescriptionForHash(params.descricao),
  ].join('|');

  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 24);
}

export function detectDuplicatesInBatch(
  items: Omit<RawExtractedTransaction, 'hashUnico' | 'possivelDuplicata' | 'motivoDuplicata'>[],
  existingHashes: Set<string>
): RawExtractedTransaction[] {
  const seenInBatch = new Map<string, number>();

  return items.map((item) => {
    const base = buildTransactionHash({
      data: item.data,
      descricao: item.descricao,
      valor: item.valor,
      tipo: item.tipo,
      fitId: item.fitId,
    });
    // Itens iguais recebem ordem: continuam distintos e podem ser salvos após revisão.
    const index = seenInBatch.get(base) ?? 0;
    seenInBatch.set(base, index + 1);
    const hashUnico = index === 0 ? base : `${base}-${index}`;

    let possivelDuplicata = false;
    let motivoDuplicata = '';

    if (existingHashes.has(hashUnico)) {
      possivelDuplicata = true;
      motivoDuplicata = 'Movimentação já cadastrada anteriormente no sistema.';
    } else if (index > 0) {
      possivelDuplicata = true;
      motivoDuplicata = 'Movimentação repetida no mesmo arquivo de extrato.';
    }

    return {
      ...item,
      hashUnico,
      possivelDuplicata,
      motivoDuplicata,
    };
  });
}

export function inferPeriodFromTransactions(
  transactions: Array<{ data: string }>
): string | null {
  if (transactions.length === 0) return null;
  const counts = new Map<string, number>();
  for (const tx of transactions) {
    const ym = tx.data.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(ym)) {
      counts.set(ym, (counts.get(ym) || 0) + 1);
    }
  }
  let topPeriod: string | null = null;
  let maxCount = 0;
  for (const [period, count] of counts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      topPeriod = period;
    }
  }
  return topPeriod;
}

export function inferDateRangeFromTransactions(
  transactions: Array<{ data: string }>
): string | null {
  const dates = transactions
    .map((tx) => tx.data)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (dates.length === 0) return null;
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (first === last) return formatIsoDateBr(first);
  return `${formatIsoDateBr(first)} a ${formatIsoDateBr(last)}`;
}
