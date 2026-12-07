import { extractText } from 'unpdf';
import {
  extractTransactionsFromPdfTextWithGemini,
  extractTransactionsFromScannedPdfWithGemini,
} from '../services/geminiClassifier.ts';
import {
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

const MONETARY_TOKEN_REGEX =
  /(?:R\$\s*)?(?:[+-]?\s*)?(?:\(\s*)?\d{1,3}(?:\.\d{3})*,\d{2}(?:\s*\))?(?:\s*[CD-])?/g;

function detectYearInPdfText(text: string): number {
  const fullDateMatch = text.match(/\b\d{2}\/\d{2}\/(20\d{2})\b/);
  if (fullDateMatch) return Number(fullDateMatch[1]);
  const periodMatch = text.match(/\b(20\d{2})\b/);
  if (periodMatch) return Number(periodMatch[1]);
  return new Date().getFullYear();
}

function extractDocumentNumberFromDescription(description: string): string | undefined {
  const docMatch = description.match(
    /\b(?:doc\.?|nsu|aut\.?|nf-?e?|cupom|chq\.?|ref\.?)\s*[:#-]?\s*([A-Z0-9-]{4,24})\b/i
  );
  return docMatch ? docMatch[1].trim() : undefined;
}

function parseLinesHeuristically(
  rawText: string,
  fallbackYear: number
): Array<{
  data: string;
  descricao: string;
  estabelecimento?: string;
  numeroDocumento?: string;
  valor: number;
  tipo: MovementType;
  saldo: number | null;
}> {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const results: Array<{
    data: string;
    descricao: string;
    estabelecimento?: string;
    numeroDocumento?: string;
    valor: number;
    tipo: MovementType;
    saldo: number | null;
  }> = [];

  for (const line of lines) {
    // Procura linha iniciada por data DD/MM/YYYY, DD/MM/YY ou DD/MM
    const dateStart = line.match(/^(\d{2}\/\d{2}(?:\/\d{2,4})?)\s+(.+)$/);
    if (!dateStart) continue;

    const parsedDate = parseFlexibleDate(dateStart[1], fallbackYear);
    if (!parsedDate) continue;

    const rest = dateStart[2];
    const amountMatches = Array.from(rest.matchAll(MONETARY_TOKEN_REGEX));
    if (amountMatches.length === 0) continue;

    const firstAmountMatch = amountMatches[0];
    const descriptionPart = rest
      .slice(0, firstAmountMatch.index ?? 0)
      .replace(/[-–—]+$/, '')
      .trim();

    if (!descriptionPart) continue;
    if (
      /^saldo\s+(anterior|inicial|final|total|disponivel|disponível|bloqueado)/i.test(
        descriptionPart
      )
    ) {
      continue;
    }

    const txAmountRaw = firstAmountMatch[0];
    const parsedAmount = parseFlexibleAmount(txAmountRaw);
    if (parsedAmount.value === null || parsedAmount.value === 0) continue;

    let saldo: number | null = null;
    if (amountMatches.length >= 2) {
      const lastToken = amountMatches[amountMatches.length - 1][0];
      const parsedBal = parseFlexibleAmount(lastToken);
      if (parsedBal.value !== null) {
        saldo = parsedBal.value;
      }
    }

    let tipo: MovementType =
      parsedAmount.explicitType || (parsedAmount.value >= 0 ? 'receita' : 'despesa');

    // Se o valor veio sem sinal explícito, analisa termos contábeis fortes na descrição
    if (!parsedAmount.explicitType && parsedAmount.value > 0) {
      if (
        /\b(pagto|pagamento|boleto|tarifa|compra|saque|deb|débito|pix\s+enviado|ted\s+enviada|darf|das|fgts|inss|aluguel|salario|salário)\b/i.test(
          descriptionPart
        )
      ) {
        tipo = 'despesa';
      }
    }

    const numeroDocumento = extractDocumentNumberFromDescription(descriptionPart);

    results.push({
      data: parsedDate,
      descricao: descriptionPart,
      ...(numeroDocumento ? { numeroDocumento } : {}),
      valor: Math.round(Math.abs(parsedAmount.value) * 100) / 100,
      tipo,
      saldo,
    });
  }

  return results;
}

export async function parsePdfStatement(
  buffer: Buffer,
  nomeArquivo: string,
  existingHashes: Set<string>
): Promise<StatementExtractionResult> {
  const avisos: string[] = [];

  let extractedText = '';
  let textExtractionFailed = false;
  try {
    const uint8 = new Uint8Array(buffer);
    const pdfResult = await extractText(uint8, { mergePages: true });
    extractedText = Array.isArray(pdfResult.text)
      ? pdfResult.text.join('\n')
      : String(pdfResult.text || '');
  } catch {
    // Alguns PDFs escaneados ou com fontes proprietárias falham na camada de texto, mas são legíveis via OCR visual
    textExtractionFailed = true;
  }

  const cleanedText = extractedText.trim();
  const isLikelyScannedPdf = textExtractionFailed || cleanedText.length < 40;

  let instituicaoDetectada: string | null = cleanedText
    ? detectBrazilianInstitution(cleanedText)
    : null;
  let contaDetectada: string | null = cleanedText
    ? detectAccountFromText(cleanedText)
    : null;
  let periodoAbrangido: string | null = cleanedText
    ? detectDateRangeFromText(cleanedText)
    : null;
  let saldoFinalExplicit: number | null = null;
  let usouOcr = false;

  let parsedItems: Array<{
    data: string;
    descricao: string;
    estabelecimento?: string;
    numeroDocumento?: string;
    valor: number;
    tipo: MovementType;
    saldo: number | null;
  }> = [];

  if (isLikelyScannedPdf) {
    // PDF digitalizado (sem texto selecionável): executa OCR visual real via Gemini multimodal
    const ocrResult = await extractTransactionsFromScannedPdfWithGemini(
      buffer,
      nomeArquivo
    );
    usouOcr = true;
    parsedItems = ocrResult.movimentacoes;
    instituicaoDetectada = ocrResult.instituicaoDetectada || instituicaoDetectada;
    contaDetectada = ocrResult.contaDetectada || contaDetectada;
    periodoAbrangido = ocrResult.periodoAbrangido || periodoAbrangido;
    saldoFinalExplicit = ocrResult.saldoFinal;

    avisos.push(
      'PDF digitalizado (sem texto selecionável) processado com reconhecimento óptico (OCR) assistido por IA.'
    );
  } else {
    const fallbackYear = detectYearInPdfText(cleanedText);
    parsedItems = parseLinesHeuristically(cleanedText, fallbackYear);

    // Se o PDF digital tiver layout tabular complexo (notas, relatórios, demonstrativos),
    // extrai estruturadamente via Gemini diretamente sobre o texto real do documento.
    if (parsedItems.length === 0) {
      const structured = await extractTransactionsFromPdfTextWithGemini(
        cleanedText,
        fallbackYear
      );
      parsedItems = structured.movimentacoes;
      instituicaoDetectada = structured.instituicaoDetectada || instituicaoDetectada;
      contaDetectada = structured.contaDetectada || contaDetectada;
      periodoAbrangido = structured.periodoAbrangido || periodoAbrangido;
      saldoFinalExplicit = structured.saldoFinal;

      if (parsedItems.length > 0) {
        avisos.push(
          'Layout complexo detectado no PDF; extração estruturada assistida por IA aplicada sobre o conteúdo do documento.'
        );
      } else {
        // Caso o PDF tenha apenas cabeçalho em texto e a tabela de lançamentos em imagem embutida, tenta OCR visual
        const ocrFallback = await extractTransactionsFromScannedPdfWithGemini(
          buffer,
          nomeArquivo
        );
        if (ocrFallback.movimentacoes.length > 0) {
          usouOcr = true;
          parsedItems = ocrFallback.movimentacoes;
          instituicaoDetectada =
            ocrFallback.instituicaoDetectada || instituicaoDetectada;
          contaDetectada = ocrFallback.contaDetectada || contaDetectada;
          periodoAbrangido = ocrFallback.periodoAbrangido || periodoAbrangido;
          saldoFinalExplicit = ocrFallback.saldoFinal ?? saldoFinalExplicit;
          avisos.push(
            'Conteúdo tabular em imagem detectado no PDF; reconhecimento visual (OCR) aplicado.'
          );
        }
      }
    }
  }

  if (parsedItems.length === 0) {
    throw new Error(
      usouOcr
        ? 'O reconhecimento visual (OCR) foi executado, mas nenhuma movimentação financeira legível foi encontrada neste PDF.'
        : 'Nenhuma movimentação financeira estruturada foi localizada neste arquivo PDF.'
    );
  }

  const lastWithBalance = [...parsedItems]
    .reverse()
    .find((item) => item.saldo !== null);

  const movimentacoes = detectDuplicatesInBatch(parsedItems, existingHashes);

  return {
    formato: 'PDF',
    nomeArquivo,
    instituicaoDetectada,
    contaDetectada,
    periodoDetectado: inferPeriodFromTransactions(movimentacoes),
    periodoAbrangido:
      periodoAbrangido || inferDateRangeFromTransactions(movimentacoes),
    saldoFinal: saldoFinalExplicit ?? lastWithBalance?.saldo ?? null,
    usouOcr,
    avisos,
    movimentacoes,
  };
}
