import path from 'node:path';
import { parseCsvStatement } from './csvParser.ts';
import { parseExcelStatement } from './excelParser.ts';
import { parseOfxStatement } from './ofxParser.ts';
import { parsePdfStatement } from './pdfParser.ts';
import type { StatementExtractionResult, StatementFormat } from './types.ts';

const EXTENSION_TO_FORMAT: Record<string, StatementFormat> = {
  '.pdf': 'PDF',
  '.ofx': 'OFX',
  '.csv': 'CSV',
  '.xls': 'XLS',
  '.xlsx': 'XLSX',
};

export function detectStatementFormat(filename: string): StatementFormat | null {
  const ext = path.extname(filename || '').toLowerCase();
  return EXTENSION_TO_FORMAT[ext] ?? null;
}

export async function extractStatementFromBuffer(params: {
  buffer: Buffer;
  filename: string;
  existingHashes: Set<string>;
}): Promise<StatementExtractionResult> {
  const { buffer, filename, existingHashes } = params;
  const format = detectStatementFormat(filename);

  if (!format) {
    throw new Error(
      'Formato de arquivo não suportado para leitura automática. Envie arquivos PDF, XLS, XLSX, CSV ou OFX.'
    );
  }

  if (!buffer || buffer.length === 0) {
    throw new Error('O arquivo enviado está vazio.');
  }

  switch (format) {
    case 'CSV':
      return parseCsvStatement(buffer, filename, existingHashes);
    case 'OFX':
      return parseOfxStatement(buffer, filename, existingHashes);
    case 'PDF':
      return parsePdfStatement(buffer, filename, existingHashes);
    case 'XLS':
    case 'XLSX':
      return parseExcelStatement(buffer, filename, format, existingHashes);
  }
}
