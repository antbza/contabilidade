import type {
  Category,
  ExtractedTransactionDraft,
  FinancialAccount,
  SupportedFileFormat,
  Transaction,
  TransactionType,
} from '../types/accounting';
import { auth } from '../firebase';
import { generateId } from '../utils/formatters';

export interface RawServerTransaction {
  data: string;
  descricao: string;
  estabelecimento?: string;
  numeroDocumento?: string;
  valor: number;
  tipo: TransactionType;
  saldo: number | null;
  fitId?: string;
  hashUnico: string;
  possivelDuplicata: boolean;
  motivoDuplicata: string;
}

export interface StatementExtractResponse {
  formato: SupportedFileFormat;
  nomeArquivo: string;
  instituicaoDetectada: string | null;
  contaDetectada: string | null;
  periodoDetectado: string | null;
  periodoAbrangido: string | null;
  saldoFinal: number | null;
  usouOcr?: boolean;
  avisos: string[];
  movimentacoes: RawServerTransaction[];
}

export interface ClassifiedServerTransaction extends RawServerTransaction {
  natureza: string;
  estabelecimento: string;
  categoriaSugerida: string;
  vulgoSugerido: string;
  observacaoExplicativa: string;
  recorrente: boolean;
  motivoRecorrencia: string;
  transferenciaInterna: boolean;
  motivoTransferencia: string;
  confiancaIa: number;
  requerRevisao: boolean;
  motivoRevisao: string;
}

export interface StatementClassifyResponse {
  totalProcessado: number;
  totalRevisaoPendente: number;
  totalPossiveisDuplicatas: number;
  totalRecorrentes: number;
  totalTransferenciasInternas: number;
  movimentacoes: ClassifiedServerTransaction[];
}

async function authHeader(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Sua sessão expirou. Entre novamente.');
  return { Authorization: `Bearer ${token}` };
}

async function parseErrorResponse(response: Response): Promise<string> {
  // Na versão publicada não há servidor de arquivos.
  if (response.status === 404 || response.status === 405) {
    return 'A importação de arquivos funciona apenas no computador da empresa.';
  }
  try {
    const data = (await response.json()) as { error?: string };
    if (data?.error) return data.error;
  } catch {
    // Fallback para texto simples
  }
  return `Erro ao comunicar com o servidor (HTTP ${response.status}).`;
}

export async function extractStatementFile(
  file: File,
  existingHashes: string[]
): Promise<StatementExtractResponse> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('existingHashes', JSON.stringify(existingHashes));

  const response = await fetch('/api/statements/extract', {
    method: 'POST',
    headers: await authHeader(),
    body: formData,
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  return (await response.json()) as StatementExtractResponse;
}

export async function classifyExtractedTransactions(params: {
  transactions: RawServerTransaction[];
  categories: Category[];
  accounts?: FinancialAccount[];
  existingTransactions: Transaction[];
}): Promise<StatementClassifyResponse> {
  const response = await fetch('/api/statements/classify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
    body: JSON.stringify({
      transactions: params.transactions,
      categories: params.categories
        .filter((c) => c.ativa)
        .map((c) => ({
          id: c.id,
          nome: c.nome,
          tipo: c.tipo,
          codigoContabil: c.codigoContabil,
        })),
      accounts: (params.accounts || [])
        .filter((a) => a.ativa)
        .map((a) => ({
          id: a.id,
          nome: a.nome,
          instituicao: a.instituicao,
          tipoConta: a.tipoConta,
        })),
      existingTransactions: params.existingTransactions.map((tx) => ({
        data: tx.data,
        descricao: tx.descricao,
        valor: tx.valor,
        tipo: tx.tipo,
        hashUnico: tx.hashUnico,
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorResponse(response));
  }

  return (await response.json()) as StatementClassifyResponse;
}

export function matchCategoryIdByName(
  categories: Category[],
  suggestedName: string,
  tipo: TransactionType
): string | null {
  const normalizedTarget = suggestedName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (!normalizedTarget || normalizedTarget.startsWith('nao identificad')) {
    return null;
  }

  const exact = categories.find(
    (cat) =>
      cat.tipo === tipo &&
      cat.nome
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim() === normalizedTarget
  );
  if (exact) return exact.id;

  const partial = categories.find(
    (cat) =>
      cat.tipo === tipo &&
      cat.nome
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .includes(normalizedTarget)
  );
  return partial ? partial.id : null;
}

export function mapRawToReviewDrafts(
  items: RawServerTransaction[]
): ExtractedTransactionDraft[] {
  return items.map((item) => ({
    id: generateId('draft'),
    data: item.data,
    descricao: item.descricao,
    estabelecimento: item.estabelecimento || '',
    numeroDocumento: item.numeroDocumento || '',
    valor: item.valor,
    tipo: item.tipo,
    saldo: item.saldo,
    natureza: 'Aguardando classificação',
    vulgo: '',
    categoriaId: null,
    categoriaSugerida: 'Não identificado',
    observacao: '',
    confiancaIa: null,
    classificadoPorIa: false,
    requerRevisao: true,
    motivoRevisao: 'Movimentação ainda não classificada por IA.',
    possivelDuplicata: item.possivelDuplicata,
    motivoDuplicata: item.motivoDuplicata,
    recorrente: false,
    motivoRecorrencia: '',
    transferenciaInterna: false,
    motivoTransferencia: '',
    confirmada: false,
    ignorar: item.possivelDuplicata,
    hashUnico: item.hashUnico,
    fitId: item.fitId,
  }));
}

export function mapClassifiedToReviewDrafts(
  items: ClassifiedServerTransaction[],
  categories: Category[]
): ExtractedTransactionDraft[] {
  return items.map((item) => {
    const matchedCategoryId = matchCategoryIdByName(
      categories,
      item.categoriaSugerida,
      item.tipo
    );

    return {
      id: generateId('draft'),
      data: item.data,
      descricao: item.descricao,
      estabelecimento: item.estabelecimento || '',
      numeroDocumento: item.numeroDocumento || '',
      valor: item.valor,
      tipo: item.tipo,
      saldo: item.saldo,
      natureza: item.natureza,
      vulgo: item.vulgoSugerido,
      categoriaId: matchedCategoryId,
      categoriaSugerida: item.categoriaSugerida,
      observacao: item.observacaoExplicativa || '',
      confiancaIa: item.confiancaIa,
      classificadoPorIa: true,
      requerRevisao: item.requerRevisao,
      motivoRevisao: item.motivoRevisao,
      possivelDuplicata: item.possivelDuplicata,
      motivoDuplicata: item.motivoDuplicata,
      recorrente: Boolean(item.recorrente),
      motivoRecorrencia: item.motivoRecorrencia || '',
      transferenciaInterna: Boolean(item.transferenciaInterna),
      motivoTransferencia: item.motivoTransferencia || '',
      confirmada: !item.requerRevisao && !item.possivelDuplicata,
      ignorar: item.possivelDuplicata,
      hashUnico: item.hashUnico,
      fitId: item.fitId,
    };
  });
}
