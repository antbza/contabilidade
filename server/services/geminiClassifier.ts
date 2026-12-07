import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  parseFlexibleAmount,
  parseFlexibleDate,
  type MovementType,
  type RawExtractedTransaction,
} from '../parsers/types.ts';

export interface CategoryHint {
  id: string;
  nome: string;
  tipo: MovementType;
  codigoContabil?: string;
}

export interface AccountHint {
  id: string;
  nome: string;
  instituicao: string;
  tipoConta: string;
}

export interface ExistingTransactionRef {
  data: string;
  descricao: string;
  valor: number;
  tipo: MovementType;
  hashUnico?: string;
}

export interface PdfStructuredExtractionItem {
  data: string;
  descricao: string;
  estabelecimento?: string;
  numeroDocumento?: string;
  valor: number;
  tipo: MovementType;
  saldo: number | null;
}

export interface PdfStructuredExtractionOutput {
  instituicaoDetectada: string | null;
  contaDetectada: string | null;
  periodoAbrangido: string | null;
  saldoFinal: number | null;
  movimentacoes: PdfStructuredExtractionItem[];
}

export interface ClassifiedTransactionResult {
  index: number;
  natureza: string;
  tipo: MovementType;
  estabelecimento: string;
  categoriaSugerida: string;
  vulgoSugerido: string;
  observacaoExplicativa: string;
  recorrente: boolean;
  motivoRecorrencia: string;
  transferenciaInterna: boolean;
  motivoTransferencia: string;
  confianca: number;
  requerRevisao: boolean;
  motivoRevisao: string;
  possivelDuplicataIa: boolean;
  motivoDuplicataIa: string;
}

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

const STANDARD_EXPENSE_CATEGORIES = [
  'Fornecedores',
  'Aluguel',
  'Salários',
  'Impostos',
  'Alimentação',
  'Transporte',
  'Serviços',
  'Tarifas Bancárias',
  'Transferência entre Contas',
  'Outras Despesas',
];

const STANDARD_INCOME_CATEGORIES = [
  'Receita de Serviços',
  'Receita de Vendas',
  'Rendimentos Financeiros',
  'Transferência entre Contas',
  'Outras Receitas',
];

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'Chave da API Gemini não configurada no servidor. Configure GEMINI_API_KEY em Settings > Secrets para habilitar a classificação e o OCR por IA.'
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(
  operation: (model: string) => Promise<T>,
  maxAttemptsPerModel = 2
): Promise<T> {
  const models = [PRIMARY_MODEL, FALLBACK_MODEL];
  let lastError: unknown;

  for (const model of models) {
    for (let attempt = 1; attempt <= maxAttemptsPerModel; attempt += 1) {
      try {
        return await operation(model);
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        const isTransient =
          /429|503|500|404|NOT_FOUND|RESOURCE_EXHAUSTED|UNAVAILABLE|fetch failed|ECONNRESET|ETIMEDOUT/i.test(
            message
          );
        if (!isTransient) {
          throw error;
        }
        if (attempt < maxAttemptsPerModel && !/404|NOT_FOUND/i.test(message)) {
          const delayMs = 800 * attempt;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        } else {
          break;
        }
      }
    }
  }
  throw lastError;
}

function mapGeminiErrorToMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(raw)) {
    return 'Não foi possível autenticar com a API Gemini. Verifique sua chave em Settings > Secrets.';
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return 'Limite de requisições da API Gemini atingido no momento. Aguarde alguns instantes e tente novamente.';
  }
  if (/503|UNAVAILABLE|high demand/i.test(raw)) {
    return 'O serviço Gemini está temporariamente sobrecarregado. Aguarde alguns instantes e tente novamente.';
  }
  if (/Chave da API Gemini não configurada/i.test(raw)) {
    return raw;
  }
  return `Falha na comunicação com o serviço de inteligência artificial: ${raw}`;
}

const PDF_EXTRACTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    instituicaoDetectada: {
      type: Type.STRING,
      nullable: true,
      description: 'Nome do banco ou instituição emissora se constar no documento; senão null.',
    },
    contaDetectada: {
      type: Type.STRING,
      nullable: true,
      description: 'Agência e/ou número da conta bancária se constar no documento; senão null.',
    },
    periodoAbrangido: {
      type: Type.STRING,
      nullable: true,
      description:
        'Período abrangido pelo documento no formato DD/MM/AAAA a DD/MM/AAAA se constar; senão null.',
    },
    saldoFinal: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Saldo final explícito do documento, se existir; senão null.',
    },
    movimentacoes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          data: {
            type: Type.STRING,
            description: 'Data da movimentação no formato YYYY-MM-DD.',
          },
          descricao: {
            type: Type.STRING,
            description: 'Descrição ou histórico exatamente como consta no documento.',
          },
          estabelecimento: {
            type: Type.STRING,
            nullable: true,
            description:
              'Nome do estabelecimento ou favorecido se explicitamente identificável; senão string vazia.',
          },
          numeroDocumento: {
            type: Type.STRING,
            nullable: true,
            description:
              'Número de documento, NSU, cheque ou identificador da transação se constar; senão string vazia.',
          },
          valor: {
            type: Type.NUMBER,
            description: 'Valor absoluto positivo da movimentação.',
          },
          tipo: {
            type: Type.STRING,
            description: 'receita para entradas/créditos ou despesa para saídas/débitos.',
          },
          saldo: {
            type: Type.NUMBER,
            nullable: true,
            description: 'Saldo após a movimentação, se constar na linha; caso contrário null.',
          },
        },
        required: ['data', 'descricao', 'valor', 'tipo'],
      },
    },
  },
  required: ['movimentacoes'],
};

function normalizePdfExtractionResponse(
  jsonStr: string,
  fallbackYear: number
): PdfStructuredExtractionOutput {
  const parsed = JSON.parse(jsonStr) as {
    instituicaoDetectada?: string | null;
    contaDetectada?: string | null;
    periodoAbrangido?: string | null;
    saldoFinal?: number | string | null;
    movimentacoes?: Array<{
      data?: string;
      descricao?: string;
      estabelecimento?: string | null;
      numeroDocumento?: string | null;
      valor?: number | string;
      tipo?: string;
      saldo?: number | string | null;
    }>;
  };

  const items = Array.isArray(parsed.movimentacoes) ? parsed.movimentacoes : [];
  const normalized: PdfStructuredExtractionItem[] = [];

  for (const item of items) {
    const data = parseFlexibleDate(item.data, fallbackYear);
    const amount = parseFlexibleAmount(item.valor);
    if (!data || amount.value === null || amount.value === 0) continue;

    const descricao = String(item.descricao || '').trim();
    if (!descricao) continue;

    const tipo: MovementType =
      String(item.tipo || '').toLowerCase() === 'receita' ? 'receita' : 'despesa';

    const saldoParsed =
      item.saldo !== undefined && item.saldo !== null
        ? parseFlexibleAmount(item.saldo).value
        : null;

    const estabelecimento = String(item.estabelecimento || '').trim();
    const numeroDocumento = String(item.numeroDocumento || '').trim();

    normalized.push({
      data,
      descricao,
      ...(estabelecimento ? { estabelecimento } : {}),
      ...(numeroDocumento ? { numeroDocumento } : {}),
      valor: Math.round(Math.abs(amount.value) * 100) / 100,
      tipo,
      saldo: saldoParsed,
    });
  }

  const saldoFinalParsed =
    parsed.saldoFinal !== undefined && parsed.saldoFinal !== null
      ? parseFlexibleAmount(parsed.saldoFinal).value
      : null;

  return {
    instituicaoDetectada: parsed.instituicaoDetectada
      ? String(parsed.instituicaoDetectada).trim() || null
      : null,
    contaDetectada: parsed.contaDetectada
      ? String(parsed.contaDetectada).trim() || null
      : null,
    periodoAbrangido: parsed.periodoAbrangido
      ? String(parsed.periodoAbrangido).trim() || null
      : null,
    saldoFinal: saldoFinalParsed,
    movimentacoes: normalized,
  };
}

/**
 * Extração estruturada via Gemini sobre texto real lido de PDFs digitais com layout complexo.
 * Nunca inventa dados — extrai estritamente o que existe no documento.
 */
export async function extractTransactionsFromPdfTextWithGemini(
  pdfText: string,
  fallbackYear: number
): Promise<PdfStructuredExtractionOutput> {
  const ai = getGeminiClient();
  const truncatedText = pdfText.slice(0, 36000);

  try {
    const response = await withRetry((model) =>
      ai.models.generateContent({
        model,
        contents: `Analise o texto real extraído de um documento financeiro brasileiro (extrato bancário, relatório, nota ou demonstrativo) abaixo e extraia EXCLUSIVAMENTE as movimentações financeiras presentes.

REGRAS ESTRITAS:
- NUNCA invente, estime ou fabrique lançamentos, valores, datas, saldos ou estabelecimentos ausentes.
- Ignore cabeçalhos, rodapés e linhas de resumo "Saldo Anterior", "Saldo Inicial" ou "Saldo Final" como lançamentos (mas registre o saldoFinal se explícito).
- Considere o padrão brasileiro de datas (DD/MM/AAAA) e valores (R$ 1.250,00). Se o ano não aparecer em uma linha DD/MM, utilize ${fallbackYear}.
- Se um campo opcional (estabelecimento, numeroDocumento, saldo, contaDetectada, instituicaoDetectada) não estiver presente no documento, retorne "" ou null.

TEXTO DO DOCUMENTO PDF:
${truncatedText}`,
        config: {
          systemInstruction:
            'Você é um extrator contábil rigoroso de documentos financeiros brasileiros. Trabalhe exclusivamente com os dados presentes no texto fornecido e jamais invente informações.',
          ...(model === PRIMARY_MODEL
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: PDF_EXTRACTION_SCHEMA,
        },
      })
    );

    return normalizePdfExtractionResponse((response.text ?? '{}').trim(), fallbackYear);
  } catch (error) {
    throw new Error(mapGeminiErrorToMessage(error));
  }
}

/**
 * OCR real via Gemini multimodal para PDFs digitalizados (sem camada de texto selecionável).
 * Envia o arquivo PDF original como inlineData e extrai estritamente os registros visíveis.
 */
export async function extractTransactionsFromScannedPdfWithGemini(
  pdfBuffer: Buffer,
  filename: string
): Promise<PdfStructuredExtractionOutput> {
  const ai = getGeminiClient();
  const base64Pdf = pdfBuffer.toString('base64');
  const fallbackYear = new Date().getFullYear();

  try {
    const response = await withRetry((model) =>
      ai.models.generateContent({
        model,
        contents: [
          {
            inlineData: {
              mimeType: 'application/pdf',
              data: base64Pdf,
            },
          },
          `Realize reconhecimento óptico (OCR) neste documento PDF financeiro (${filename}) e extraia EXCLUSIVAMENTE as movimentações financeiras visíveis nas páginas.

REGRAS ESTRITAS DE INTEGRIDADE:
- NUNCA invente, complete ou deduza lançamentos, valores, datas, números de documento ou estabelecimentos que não estejam claramente legíveis na imagem do PDF.
- Se não houver movimentações financeiras legíveis no documento, retorne movimentacoes: [].
- Considere o padrão brasileiro (datas DD/MM/AAAA, valores R$ 1.250,00, débitos/créditos D/C).
- Extraia instituicaoDetectada, contaDetectada, periodoAbrangido e saldoFinal apenas se estiverem legíveis no documento; caso contrário retorne null.
- Ignore linhas de "Saldo Anterior" ou "Saldo Final" como movimentação.`,
        ],
        config: {
          systemInstruction:
            'Você é um especialista em OCR contábil para documentos financeiros brasileiros digitalizados. Extraia somente informações visivelmente presentes no PDF e nunca invente dados.',
          ...(model === PRIMARY_MODEL
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: PDF_EXTRACTION_SCHEMA,
        },
      })
    );

    return normalizePdfExtractionResponse((response.text ?? '{}').trim(), fallbackYear);
  } catch (error) {
    throw new Error(mapGeminiErrorToMessage(error));
  }
}

/**
 * Interpreta e classifica movimentações extraídas usando Gemini API (gemini-4-hydrogen) em lotes controlados:
 * - tipo (receita/despesa), natureza, estabelecimento/favorecido, categoriaSugerida, vulgoSugerido
 * - observacaoExplicativa para abreviações bancárias ou alertas relevantes
 * - detecção de recorrência (no lote e contra o histórico real)
 * - detecção de transferência interna entre contas próprias
 * - detecção de duplicidade e sinalização de revisão humana
 */
export async function classifyTransactionsWithGemini(params: {
  transactions: RawExtractedTransaction[];
  categories: CategoryHint[];
  accounts?: AccountHint[];
  existingTransactions: ExistingTransactionRef[];
}): Promise<ClassifiedTransactionResult[]> {
  const { transactions, categories, accounts = [], existingTransactions } = params;
  if (transactions.length === 0) return [];

  const ai = getGeminiClient();

  const customReceitas = categories
    .filter((c) => c.tipo === 'receita')
    .map((c) => c.nome);
  const customDespesas = categories
    .filter((c) => c.tipo === 'despesa')
    .map((c) => c.nome);

  const allowedReceitas = Array.from(
    new Set([...customReceitas, ...STANDARD_INCOME_CATEGORIES])
  );
  const allowedDespesas = Array.from(
    new Set([...customDespesas, ...STANDARD_EXPENSE_CATEGORIES])
  );

  // Referência compacta dos últimos lançamentos já salvos para duplicidade e recorrência
  const recentExisting = existingTransactions.slice(0, 100).map((tx) => ({
    data: tx.data,
    descricao: tx.descricao,
    valor: tx.valor,
    tipo: tx.tipo,
  }));

  const registeredAccounts = accounts.slice(0, 30).map((a) => ({
    nome: a.nome,
    instituicao: a.instituicao,
    tipoConta: a.tipoConta,
  }));

  const BATCH_SIZE = 30;
  const resultsMap = new Map<number, ClassifiedTransactionResult>();

  for (let start = 0; start < transactions.length; start += BATCH_SIZE) {
    const chunk = transactions.slice(start, start + BATCH_SIZE);
    const payload = chunk.map((tx, offset) => ({
      index: start + offset,
      data: tx.data,
      descricao: tx.descricao,
      estabelecimentoExtraido: tx.estabelecimento || '',
      numeroDocumento: tx.numeroDocumento || '',
      valor: tx.valor,
      tipoExtraido: tx.tipo,
      saldo: tx.saldo,
      duplicataExataDetectada: tx.possivelDuplicata,
    }));

    const prompt = `Interprete e classifique contabilmente cada movimentação financeira do lote abaixo.

REGRAS OBRIGATÓRIAS DE PRECISÃO E INTEGRIDADE (ZERO ALUCINAÇÃO):
1. Trabalhe EXCLUSIVAMENTE com os dados presentes nas movimentações, nas contas cadastradas e no histórico fornecido. NUNCA invente nomes de empresas, estabelecimentos, CNPJs, valores ou detalhes ausentes.
2. Classifique "tipo" como "receita" (entrada) ou "despesa" (saída), respeitando "tipoExtraido" salvo quando a descrição contradisser claramente o sinal.
3. Identifique "natureza" de forma curta e objetiva em português (ex.: "Pagamento a fornecedor", "Locação comercial", "Folha salarial", "Recolhimento de tributo", "Refeição/Alimentação", "Transporte", "Prestação de serviços", "Tarifa bancária", "Recebimento de cliente", "Transferência entre contas"). Se impossível identificar, use "Não identificado".
4. Preencha "estabelecimento" com o nome comercial ou favorecido identificável a partir de "estabelecimentoExtraido" ou "descricao" (decodificando abreviações bancárias reais como "PAGTO ENEL SP" -> "Enel São Paulo", "COMPRA UBER*TRIP" -> "Uber"). Se não houver estabelecimento/favorecido identificável no texto, retorne string vazia "" — nunca invente.
5. Defina "vulgoSugerido": nome curto, limpo e prático para identificar o lançamento (máx. 40 caracteres, sem códigos numéricos bancários extensos). Se a descrição for genérica demais (ex.: "PIX ENVIADO"), deixe curto fiel ao texto ou "".
6. Escolha "categoriaSugerida" PRIORITARIAMENTE dentro das listas permitidas:
   - Para receitas: ${allowedReceitas.join(', ')}
   - Para despesas: ${allowedDespesas.join(', ')}
   Se não for possível classificar com segurança, use "Não identificado" e marque requerRevisao: true.
7. Elabore "observacaoExplicativa" SOMENTE quando agregar clareza real (ex.: decodificação de sigla bancária como "DARF - Receita Federal", aviso de transferência entre contas próprias ou padrão recorrente). Se a descrição já for autossuficiente, retorne "".
8. Identifique "recorrente": true se a movimentação apresentar padrão recorrente (ex.: aparece repetidamente no histórico do sistema ou no próprio lote em datas distintas, ou trata-se de conta fixa mensal inequívoca como aluguel, energia, internet, assinatura SaaS, folha salarial, imposto mensal). Explique brevemente em "motivoRecorrencia" (string vazia se false).
9. Identifique "transferenciaInterna": true se houver indício concreto de transferência entre contas da própria organização (ex.: termos como "MESMA TITULARIDADE", "TRANSF ENTRE CONTAS", "APLICACAO/RESGATE AUTOMATICO", correspondência com uma das CONTAS CADASTRADAS abaixo, ou par de saída/entrada de mesmo valor na mesma data). Explique brevemente em "motivoTransferencia" (string vazia se false).
10. Avalie "confianca" (inteiro de 0 a 100).
11. Marque "requerRevisao": true SEMPRE que a descrição for genérica, ambígua ou insuficiente para classificação segura (ex.: "PIX ENVIADO", "TED", "SAQUE", "COMPRA CARTAO" sem favorecido identificável), ou quando transferenciaInterna for true, ou quando confianca < 75. Explique em "motivoRevisao" (string vazia se false).
12. Avalie "possivelDuplicataIa": true se duas movimentações no lote ou em relação ao histórico parecerem o mesmo lançamento duplicado (mesma data, mesmo valor e descrição muito semelhante). Explique em "motivoDuplicataIa" (string vazia se false).

CONTAS BANCÁRIAS/FINANCEIRAS CADASTRADAS PELO USUÁRIO:
${JSON.stringify(registeredAccounts)}

MOVIMENTAÇÕES JÁ CADASTRADAS NO SISTEMA (referência para duplicidade e recorrência):
${JSON.stringify(recentExisting)}

LOTE ATUAL PARA INTERPRETAR E CLASSIFICAR:
${JSON.stringify(payload)}`;

    try {
      const response = await withRetry((model) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            systemInstruction:
              'Você é um contador brasileiro sênior especializado em conciliação bancária, leitura de extratos e auditoria contábil. Nunca invente informações ausentes, seja conservador em casos ambíguos (sinalizando revisão humana) e responda estritamente no schema JSON especificado.',
            ...(model === PRIMARY_MODEL
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                classificacoes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      index: { type: Type.INTEGER },
                      natureza: { type: Type.STRING },
                      tipo: { type: Type.STRING },
                      estabelecimento: { type: Type.STRING },
                      categoriaSugerida: { type: Type.STRING },
                      vulgoSugerido: { type: Type.STRING },
                      observacaoExplicativa: { type: Type.STRING },
                      recorrente: { type: Type.BOOLEAN },
                      motivoRecorrencia: { type: Type.STRING },
                      transferenciaInterna: { type: Type.BOOLEAN },
                      motivoTransferencia: { type: Type.STRING },
                      confianca: { type: Type.INTEGER },
                      requerRevisao: { type: Type.BOOLEAN },
                      motivoRevisao: { type: Type.STRING },
                      possivelDuplicataIa: { type: Type.BOOLEAN },
                      motivoDuplicataIa: { type: Type.STRING },
                    },
                    required: [
                      'index',
                      'natureza',
                      'tipo',
                      'estabelecimento',
                      'categoriaSugerida',
                      'vulgoSugerido',
                      'observacaoExplicativa',
                      'recorrente',
                      'motivoRecorrencia',
                      'transferenciaInterna',
                      'motivoTransferencia',
                      'confianca',
                      'requerRevisao',
                      'motivoRevisao',
                      'possivelDuplicataIa',
                      'motivoDuplicataIa',
                    ],
                  },
                },
              },
              required: ['classificacoes'],
            },
          },
        })
      );

      const jsonStr = (response.text ?? '{}').trim();
      const parsed = JSON.parse(jsonStr) as {
        classificacoes?: Partial<ClassifiedTransactionResult>[];
      };

      const list = Array.isArray(parsed.classificacoes) ? parsed.classificacoes : [];
      for (const item of list) {
        if (typeof item.index !== 'number') continue;
        const orig = transactions[item.index];
        if (!orig) continue;

        const tipo: MovementType =
          item.tipo === 'receita' || item.tipo === 'despesa' ? item.tipo : orig.tipo;
        const confianca = Math.max(
          0,
          Math.min(100, Math.round(Number(item.confianca) || 0))
        );
        const transferenciaInterna = Boolean(item.transferenciaInterna);
        const recorrente = Boolean(item.recorrente);
        const rawCategoria = String(item.categoriaSugerida || '').trim();
        const isUnidentifiedCategory =
          !rawCategoria || /^n[aã]o identificad/i.test(rawCategoria);
        const requerRevisao =
          Boolean(item.requerRevisao) ||
          confianca < 75 ||
          isUnidentifiedCategory ||
          transferenciaInterna;

        const motivoParts: string[] = [];
        const rawMotivo = String(item.motivoRevisao || '').trim();
        if (rawMotivo) {
          motivoParts.push(rawMotivo);
        } else if (requerRevisao) {
          if (transferenciaInterna) {
            motivoParts.push(
              'Possível transferência entre contas próprias; confirme antes de contabilizar.'
            );
          } else if (isUnidentifiedCategory) {
            motivoParts.push('Categoria não identificada automaticamente; revise manualmente.');
          } else {
            motivoParts.push(
              'Confiança reduzida na classificação automática; recomenda-se conferência manual.'
            );
          }
        }

        const estabelecimento =
          String(item.estabelecimento || '').trim() || orig.estabelecimento || '';

        resultsMap.set(item.index, {
          index: item.index,
          natureza: String(item.natureza || '').trim() || 'Não identificado',
          tipo,
          estabelecimento,
          categoriaSugerida: isUnidentifiedCategory ? 'Não identificado' : rawCategoria,
          vulgoSugerido: String(item.vulgoSugerido || '').trim(),
          observacaoExplicativa: String(item.observacaoExplicativa || '').trim(),
          recorrente,
          motivoRecorrencia: recorrente
            ? String(item.motivoRecorrencia || '').trim() ||
              'Padrão de lançamento recorrente identificado.'
            : '',
          transferenciaInterna,
          motivoTransferencia: transferenciaInterna
            ? String(item.motivoTransferencia || '').trim() ||
              'Indício de transferência entre contas próprias.'
            : '',
          confianca,
          requerRevisao,
          motivoRevisao: requerRevisao ? motivoParts.join(' ') : '',
          possivelDuplicataIa: Boolean(item.possivelDuplicataIa),
          motivoDuplicataIa: item.possivelDuplicataIa
            ? String(item.motivoDuplicataIa || '').trim() ||
              'Lançamento semelhante identificado na análise de duplicidade.'
            : '',
        });
      }
    } catch (error) {
      throw new Error(mapGeminiErrorToMessage(error));
    }
  }

  return transactions.map((tx, idx) => {
    const found = resultsMap.get(idx);
    if (found) return found;
    return {
      index: idx,
      natureza: 'Não identificado',
      tipo: tx.tipo,
      estabelecimento: tx.estabelecimento || '',
      categoriaSugerida: 'Não identificado',
      vulgoSugerido: '',
      observacaoExplicativa: '',
      recorrente: false,
      motivoRecorrencia: '',
      transferenciaInterna: false,
      motivoTransferencia: '',
      confianca: 0,
      requerRevisao: true,
      motivoRevisao: 'A IA não retornou classificação para este item; revise manualmente.',
      possivelDuplicataIa: false,
      motivoDuplicataIa: '',
    };
  });
}
