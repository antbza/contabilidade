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
} from './types.ts';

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

function detectDelimiter(sample: string): string {
  const lines = sample
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 10);

  const candidates = [';', ',', '\t'];
  let best = ';';
  let bestScore = -1;

  for (const delimiter of candidates) {
    const counts = lines.map((line) => line.split(delimiter).length - 1);
    const total = counts.reduce((acc, c) => acc + c, 0);
    if (total > bestScore) {
      bestScore = total;
      best = delimiter;
    }
  }
  return bestScore > 0 ? best : ',';
}

export function parseCsvStatement(
  buffer: Buffer,
  nomeArquivo: string,
  existingHashes: Set<string>
): StatementExtractionResult {
  const text = decodeStatementBuffer(buffer);
  const avisos: string[] = [];

  if (!text.trim()) {
    throw new Error('O arquivo CSV está vazio.');
  }

  const delimiter = detectDelimiter(text);
  const parsed = Papa.parse<string[]>(text, {
    delimiter,
    skipEmptyLines: 'greedy',
  });

  const rows = parsed.data.filter(
    (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim().length > 0)
  );

  if (rows.length < 2) {
    throw new Error(
      'O arquivo CSV não possui linhas suficientes de cabeçalho e movimentações.'
    );
  }

  // Localiza a linha de cabeçalho (alguns bancos inserem metadados de conta nas primeiras linhas)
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

  for (let i = 0; i < Math.min(rows.length, 20); i += 1) {
    const candidateRow = rows[i].map((c) => String(c ?? ''));
    const dIdx = findColumnIndex(candidateRow, [
      'data',
      'data lancamento',
      'data movimentacao',
      'data mov',
      'dt lancamento',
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
      'title',
      'description',
    ]);
    const mIdx = findColumnIndex(candidateRow, [
      'estabelecimento',
      'favorecido',
      'beneficiario',
      'fornecedor',
      'contraparte',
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
    ]);
    const cIdx = findColumnIndex(candidateRow, ['credito', 'entrada', 'receita', 'credit']);
    const dbIdx = findColumnIndex(candidateRow, ['debito', 'saida', 'despesa', 'debit']);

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
        'type',
      ]);
      balanceIdx = findColumnIndex(candidateRow, [
        'saldo',
        'saldo r',
        'saldo apos',
        'balance',
      ]);
      docIdx = findColumnIndex(candidateRow, [
        'numero documento',
        'num documento',
        'n doc',
        'nr doc',
        'documento',
        'doc',
        'nsu',
        'identificador',
        'comprovante',
      ]);
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error(
      'Não foi possível identificar as colunas de Data e Valor no arquivo CSV. Verifique se o extrato contém cabeçalho padrão.'
    );
  }

  const preambleText = rows
    .slice(0, headerRowIndex)
    .map((r) => r.join(' '))
    .join('\n');

  const instituicaoDetectada = detectBrazilianInstitution(preambleText);
  const contaDetectada = detectAccountFromText(preambleText);
  const periodoHeader = detectDateRangeFromText(preambleText);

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
    const rawDate = String(row[dateIdx] ?? '').trim();
    const parsedDate = parseFlexibleDate(rawDate);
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
            idx !== balanceIdx &&
            idx !== docIdx &&
            idx !== typeIdx
        )
        .map((c) => String(c ?? '').trim())
        .filter(Boolean)
        .join(' - ') ||
      'Movimentação bancária sem descrição';

    // Ignora linhas de resumo de saldo anterior/final sem valor de transação
    if (/^saldo\s+(anterior|inicial|final|do\s+dia|bloqueado)/i.test(descricao)) {
      if (balanceIdx !== -1) {
        const bal = parseFlexibleAmount(row[balanceIdx]);
        if (bal.value !== null) lastBalance = bal.value;
      }
      continue;
    }

    let valorSigned: number | null = null;
    let explicitType: MovementType | undefined;

    if (amountIdx !== -1 && String(row[amountIdx] ?? '').trim() !== '') {
      const parsedVal = parseFlexibleAmount(row[amountIdx]);
      valorSigned = parsedVal.value;
      explicitType = parsedVal.explicitType;
    } else {
      const creditVal =
        creditIdx !== -1 ? parseFlexibleAmount(row[creditIdx]).value : null;
      const debitVal =
        debitIdx !== -1 ? parseFlexibleAmount(row[debitIdx]).value : null;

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
    if (balanceIdx !== -1) {
      const parsedBal = parseFlexibleAmount(row[balanceIdx]);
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

  if (extracted.length === 0) {
    throw new Error(
      'Nenhuma movimentação financeira válida foi encontrada no arquivo CSV.'
    );
  }

  if (skippedLines > 0) {
    avisos.push(
      `${skippedLines} ${
        skippedLines === 1 ? 'linha auxiliar ignorada' : 'linhas auxiliares ignoradas'
      } durante a leitura do CSV.`
    );
  }

  const movimentacoes = detectDuplicatesInBatch(extracted, existingHashes);

  return {
    formato: 'CSV',
    nomeArquivo,
    instituicaoDetectada,
    contaDetectada,
    periodoDetectado: inferPeriodFromTransactions(movimentacoes),
    periodoAbrangido: periodoHeader || inferDateRangeFromTransactions(movimentacoes),
    saldoFinal: lastBalance,
    usouOcr: false,
    avisos,
    movimentacoes,
  };
}
