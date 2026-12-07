import {
  decodeStatementBuffer,
  detectDuplicatesInBatch,
  formatIsoDateBr,
  inferDateRangeFromTransactions,
  inferPeriodFromTransactions,
  parseFlexibleAmount,
  parseFlexibleDate,
  type MovementType,
  type StatementExtractionResult,
} from './types.ts';

function extractTagValue(block: string, tag: string): string | null {
  // Suporta tanto OFX 2.x (<TAG>valor</TAG>) quanto OFX 1.x SGML (<TAG>valor\n)
  const regex = new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i');
  const match = block.match(regex);
  if (!match) return null;
  return decodeXmlEntities(match[1].trim());
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractNestedBlock(source: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = source.match(regex);
  return match ? match[1] : null;
}

export function parseOfxStatement(
  buffer: Buffer,
  nomeArquivo: string,
  existingHashes: Set<string>
): StatementExtractionResult {
  const text = decodeStatementBuffer(buffer);
  const avisos: string[] = [];

  if (!text.trim() || !/<OFX>/i.test(text)) {
    throw new Error(
      'Arquivo OFX inválido: estrutura <OFX> não encontrada no documento.'
    );
  }

  const instituicaoDetectada =
    extractTagValue(text, 'ORG') || extractTagValue(text, 'BANKID') || null;
  const acctId = extractTagValue(text, 'ACCTID');
  const branchId = extractTagValue(text, 'BRANCHID');
  const contaDetectada = acctId
    ? branchId
      ? `Ag. ${branchId} · Conta ${acctId}`
      : `Conta ${acctId}`
    : null;

  const dtStart = parseFlexibleDate(extractTagValue(text, 'DTSTART'));
  const dtEnd = parseFlexibleDate(extractTagValue(text, 'DTEND'));
  const explicitPeriodRange =
    dtStart && dtEnd
      ? dtStart === dtEnd
        ? formatIsoDateBr(dtStart)
        : `${formatIsoDateBr(dtStart)} a ${formatIsoDateBr(dtEnd)}`
      : null;

  // Saldo final informado no bloco LEDGERBAL
  let saldoFinal: number | null = null;
  const ledgerBlock = extractNestedBlock(text, 'LEDGERBAL');
  if (ledgerBlock) {
    const rawBal = extractTagValue(ledgerBlock, 'BALAMT');
    const parsedBal = parseFlexibleAmount(rawBal);
    if (parsedBal.value !== null) {
      saldoFinal = parsedBal.value;
    }
  }

  // Extrai cada bloco <STMTTRN>...</STMTTRN> (ou delimitado pelo próximo <STMTTRN> em SGML legado)
  const trnBlocks: string[] = [];
  const closedRegex = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi;
  let match: RegExpExecArray | null;
  while ((match = closedRegex.exec(text)) !== null) {
    trnBlocks.push(match[1]);
  }

  // Fallback para OFX 1.x sem tag de fechamento </STMTTRN>
  if (trnBlocks.length === 0) {
    const splitParts = text.split(/<STMTTRN>/i).slice(1);
    for (const part of splitParts) {
      const trimmed = part.split(/<\/BANKTRANLIST>|<LEDGERBAL>/i)[0];
      if (trimmed.trim()) trnBlocks.push(trimmed);
    }
  }

  if (trnBlocks.length === 0) {
    throw new Error(
      'Nenhuma movimentação (<STMTTRN>) foi encontrada neste arquivo OFX.'
    );
  }

  const extracted: Array<{
    data: string;
    descricao: string;
    estabelecimento?: string;
    numeroDocumento?: string;
    valor: number;
    tipo: MovementType;
    saldo: number | null;
    fitId?: string;
  }> = [];

  for (const block of trnBlocks) {
    const rawDate = extractTagValue(block, 'DTPOSTED') || extractTagValue(block, 'DTUSER');
    const data = parseFlexibleDate(rawDate);
    if (!data) continue;

    const rawAmount = extractTagValue(block, 'TRNAMT');
    const parsedVal = parseFlexibleAmount(rawAmount);
    if (parsedVal.value === null || parsedVal.value === 0) continue;

    const trnType = (extractTagValue(block, 'TRNTYPE') || '').toUpperCase();
    const name = extractTagValue(block, 'NAME') || '';
    const memo = extractTagValue(block, 'MEMO') || '';
    const fitId = extractTagValue(block, 'FITID') || undefined;
    const checkNum = extractTagValue(block, 'CHECKNUM');
    const refNum = extractTagValue(block, 'REFNUM');
    const numeroDocumento = checkNum || refNum || fitId || undefined;

    let descricao = '';
    if (name && memo && !memo.toLowerCase().includes(name.toLowerCase())) {
      descricao = `${name} - ${memo}`;
    } else {
      descricao = memo || name || `Movimentação OFX (${trnType || 'LANÇAMENTO'})`;
    }

    let tipo: MovementType = parsedVal.value >= 0 ? 'receita' : 'despesa';
    if (trnType === 'DEBIT' || trnType === 'PAYMENT' || trnType === 'FEE' || trnType === 'SRVCHG') {
      if (parsedVal.value < 0) tipo = 'despesa';
    } else if (trnType === 'CREDIT' || trnType === 'DEP' || trnType === 'INT') {
      if (parsedVal.value > 0) tipo = 'receita';
    }

    extracted.push({
      data,
      descricao: descricao.replace(/\s+/g, ' ').trim(),
      ...(name ? { estabelecimento: name.replace(/\s+/g, ' ').trim() } : {}),
      ...(numeroDocumento ? { numeroDocumento } : {}),
      valor: Math.round(Math.abs(parsedVal.value) * 100) / 100,
      tipo,
      saldo: null,
      fitId,
    });
  }

  if (extracted.length === 0) {
    throw new Error('As transações do arquivo OFX não contêm datas ou valores válidos.');
  }

  // Se houver saldo final no LEDGERBAL, estima saldo linha a linha do fim para o início quando cronológico
  if (saldoFinal !== null && extracted.length > 0) {
    const sortedAsc = [...extracted].sort((a, b) => a.data.localeCompare(b.data));
    let running = saldoFinal;
    for (let i = sortedAsc.length - 1; i >= 0; i -= 1) {
      sortedAsc[i].saldo = Math.round(running * 100) / 100;
      const delta =
        sortedAsc[i].tipo === 'receita' ? sortedAsc[i].valor : -sortedAsc[i].valor;
      running -= delta;
    }
    avisos.push(
      'Saldo progressivo calculado a partir do saldo de fechamento (LEDGERBAL) informado no arquivo OFX.'
    );
  }

  const movimentacoes = detectDuplicatesInBatch(extracted, existingHashes);

  return {
    formato: 'OFX',
    nomeArquivo,
    instituicaoDetectada,
    contaDetectada,
    periodoDetectado: inferPeriodFromTransactions(movimentacoes),
    periodoAbrangido:
      explicitPeriodRange || inferDateRangeFromTransactions(movimentacoes),
    saldoFinal,
    usouOcr: false,
    avisos,
    movimentacoes,
  };
}
