export type NavigationRoute =
  | 'dashboard'
  | 'assistente'
  | 'importacao'
  | 'movimentacoes'
  | 'categorias'
  | 'contrapartes'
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

/** Dados lidos de um comprovante (sempre conferíveis e editáveis pelo usuário). */
export interface DetalhesPagamento {
  horario?: string; // HH:MM
  identificacao?: string; // ID Pix (E...)
  recebedorNome?: string;
  recebedorDocumento?: string; // CPF mascarado ou CNPJ
  recebedorInstituicao?: string;
  pagadorNome?: string;
  pagadorDocumento?: string;
  pagadorInstituicao?: string;
}

/** Destino de uma parte do valor. Não é um lançamento: não entra em saldo nem em totais. */
export interface RateioParte {
  id: string;
  descricao: string;
  valor: number;
  categoriaId: string | null;
  data: string; // YYYY-MM-DD
  observacao?: string;
  comprovanteId?: string | null;
  detalhes?: DetalhesPagamento;
  contraparteId?: string | null;
}

/** Remetente (receitas) ou destinatário (despesas). */
export interface Contraparte {
  id: string;
  nome: string;
  /** Apelido pelo qual o usuário conhece a pessoa ou empresa. */
  vulgo?: string;
  nomesAlternativos: string[];
  documento: string; // como veio, inclusive mascarado
  instituicao: string;
  categoriaPadraoId: string | null;
  observacao: string;
  ativo: boolean;
  criadoEm: string;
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
  /** Texto do extrato antes da limpeza do prefixo. */
  descricaoOriginal?: string;
  /** Data em que o banco lançou, quando difere da data real da movimentação. */
  dataBanco?: string;
  rateio?: RateioParte[];
  detalhes?: DetalhesPagamento;
  comprovanteId?: string | null;
  /** Ausente: ainda não analisado; null: sem contraparte por decisão do usuário. */
  contraparteId?: string | null;
  /** Par da conciliação (preenchido nos dois lados). */
  conciliadoCom?: string | null;
  /** Conciliação desfeita pelo usuário: nunca revincular sozinho. */
  conciliacaoDesfeita?: boolean;
  /** No lançamento bancário: campos copiados do manual, para poder desfazer. */
  herdados?: string[];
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

export type UserRole = 'administrador' | 'operador' | 'leitor';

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
