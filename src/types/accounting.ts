export type NavigationRoute =
  | 'dashboard'
  | 'importacao'
  | 'movimentacoes'
  | 'categorias'
  | 'relatorios'
  | 'historico'
  | 'configuracoes';

export type TransactionType = 'receita' | 'despesa';

export type TransactionSource = 'manual' | 'extrato';

export type PaymentMethod =
  | 'pix'
  | 'dinheiro'
  | 'cartao_credito'
  | 'cartao_debito'
  | 'transferencia'
  | 'boleto'
  | 'outros';

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao_credito: 'Cartão de Crédito',
  cartao_debito: 'Cartão de Débito',
  transferencia: 'Transferência',
  boleto: 'Boleto',
  outros: 'Outros',
};

export type TransactionStatus = 'confirmado' | 'pendente';

export const TRANSACTION_STATUS_LABELS: Record<TransactionStatus, string> = {
  confirmado: 'Confirmado',
  pendente: 'Pendente',
};

export interface TransactionAuditEntry {
  alteradoEm: string;
  acao: 'criacao' | 'edicao' | 'confirmacao';
  resumo: string;
  usuarioEmail?: string;
}

export interface Transaction {
  id: string;
  data: string; // YYYY-MM-DD
  descricao: string;
  estabelecimento?: string;
  numeroDocumento?: string;
  valor: number;
  tipo: TransactionType;
  saldo?: number | null;
  natureza?: string;
  vulgo: string;
  categoriaId: string | null;
  observacao: string;
  formaPagamento: PaymentMethod;
  contaId: string | null;
  status: TransactionStatus;
  origem: TransactionSource;
  arquivoImportacaoId?: string | null;
  confiancaIa?: number | null;
  classificadoPorIa?: boolean;
  revisaoPendente?: boolean;
  recorrente?: boolean;
  transferenciaInterna?: boolean;
  hashUnico?: string;
  historicoAlteracoes?: TransactionAuditEntry[];
  criadoEm: string;
  atualizadoEm: string;
}

export interface ExtractedTransactionDraft {
  id: string;
  data: string;
  descricao: string;
  estabelecimento?: string;
  numeroDocumento?: string;
  valor: number;
  tipo: TransactionType;
  saldo: number | null;
  natureza: string;
  vulgo: string;
  categoriaId: string | null;
  categoriaSugerida: string;
  observacao: string;
  confiancaIa: number | null;
  classificadoPorIa: boolean;
  requerRevisao: boolean;
  motivoRevisao: string;
  possivelDuplicata: boolean;
  motivoDuplicata: string;
  recorrente?: boolean;
  motivoRecorrencia?: string;
  transferenciaInterna?: boolean;
  motivoTransferencia?: string;
  confirmada: boolean;
  ignorar: boolean;
  hashUnico: string;
  fitId?: string;
}

export interface Category {
  id: string;
  nome: string;
  tipo: TransactionType;
  codigoContabil: string;
  descricao: string;
  ativa: boolean;
  criadoEm: string;
}

export type AccountType =
  | 'corrente'
  | 'poupanca'
  | 'caixa'
  | 'investimento'
  | 'cartao'
  | 'outros';

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  corrente: 'Conta Corrente',
  poupanca: 'Poupança',
  caixa: 'Caixa Físico',
  investimento: 'Investimento',
  cartao: 'Cartão Corporativo',
  outros: 'Outros',
};

export interface FinancialAccount {
  id: string;
  nome: string;
  instituicao: string;
  tipoConta: AccountType;
  saldoInicial: number;
  ativa: boolean;
  criadoEm: string;
}

export type SupportedFileFormat = 'PDF' | 'OFX' | 'CSV' | 'XLS' | 'XLSX';

export type ImportStatus =
  | 'aguardando_leitura'
  | 'aguardando_revisao'
  | 'processado'
  | 'erro';

export interface ImportRecord {
  id: string;
  nomeArquivo: string;
  formato: SupportedFileFormat;
  tamanhoBytes: number;
  instituicao: string;
  contaReferencia: string;
  contaId?: string | null;
  periodoReferencia: string;
  periodoAbrangido?: string;
  usouOcr?: boolean;
  enviadoEm: string;
  status: ImportStatus;
  quantidadeMovimentacoes: number;
  quantidadeConfirmadas?: number;
  quantidadeDuplicadas?: number;
  quantidadeRevisaoPendente?: number;
  totalReceitas?: number;
  totalDespesas?: number;
  saldoFinal?: number | null;
  movimentacoesExtraidas?: ExtractedTransactionDraft[];
  observacao: string;
}

export type UserRole = 'administrador' | 'contador' | 'analista' | 'visualizador';

export interface SystemUser {
  id: string;
  nome: string;
  email: string;
  perfil: UserRole;
  ativo: boolean;
  criadoEm: string;
}

export type TaxRegime =
  | 'simples_nacional'
  | 'lucro_presumido'
  | 'lucro_real'
  | 'mei'
  | 'nao_definido';

export interface AccountingPreferences {
  nomeOrganizacao: string;
  cnpj: string;
  regimeTributario: TaxRegime;
  moeda: 'BRL';
  anoFiscalPadrao: number;
  formatoData: 'DD/MM/AAAA' | 'AAAA-MM-DD';
}

export interface ToastNotification {
  id: string;
  message: string;
  variant: 'success' | 'info' | 'error';
}
