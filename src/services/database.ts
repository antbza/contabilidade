import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  documentId,
  limit,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  orderBy,
  query,
  startAfter,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  onSnapshot,
  where,
} from 'firebase/firestore';
import { OperationType, db, handleFirestoreError } from '../firebase';
import type {
  AccountingPreferences,
  Category,
  DetalhesPagamento,
  RateioParte,
  ExtractedTransactionDraft,
  FinancialAccount,
  ImportRecord,
  PaymentMethod,
  SupportedFileFormat,
  SystemUser,
  Transaction,
  TransactionAuditEntry,
  TransactionStatus,
} from '../types/accounting';
import { generateId } from '../utils/formatters';

export interface AccountingRepository {
  // Movimentações financeiras
  listTransactions(): Promise<Transaction[]>;
  observarNovos(desde: Date, aoChegar: (novos: Transaction[]) => void): () => void;
  createTransaction(
    input: Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>
  ): Promise<Transaction>;
  createTransactionsBatch(
    inputs: Array<Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>>
  ): Promise<Transaction[]>;
  updateTransaction(
    id: string,
    patch: Partial<Omit<Transaction, 'id' | 'criadoEm' | 'origem'>>
  ): Promise<Transaction>;
  deleteTransaction(id: string): Promise<void>;

  // Categorias financeiras
  listCategories(): Promise<Category[]>;
  createCategory(input: Omit<Category, 'id' | 'criadoEm'>): Promise<Category>;
  updateCategory(
    id: string,
    patch: Partial<Omit<Category, 'id' | 'criadoEm'>>
  ): Promise<Category>;
  deleteCategory(id: string): Promise<void>;

  // Contas financeiras / bancárias
  listAccounts(): Promise<FinancialAccount[]>;
  createAccount(
    input: Omit<FinancialAccount, 'id' | 'criadoEm'>
  ): Promise<FinancialAccount>;
  updateAccount(
    id: string,
    patch: Partial<Omit<FinancialAccount, 'id' | 'criadoEm'>>
  ): Promise<FinancialAccount>;
  deleteAccount(id: string): Promise<void>;

  // Histórico de importação de extratos
  listImports(): Promise<ImportRecord[]>;
  createImportRecord(
    input: Omit<ImportRecord, 'id' | 'enviadoEm'>
  ): Promise<ImportRecord>;
  updateImportRecord(
    id: string,
    patch: Partial<Omit<ImportRecord, 'id' | 'enviadoEm'>>
  ): Promise<ImportRecord>;
  deleteImportRecord(id: string): Promise<void>;

  // Usuários do sistema
  listUsers(): Promise<SystemUser[]>;
  createUser(input: Omit<SystemUser, 'id' | 'criadoEm'>): Promise<SystemUser>;
  updateUser(
    id: string,
    patch: Partial<Omit<SystemUser, 'id' | 'criadoEm'>>
  ): Promise<SystemUser>;
  deleteUser(id: string): Promise<void>;

  // Preferências gerais
  getPreferences(): Promise<AccountingPreferences>;
  savePreferences(preferences: AccountingPreferences): Promise<AccountingPreferences>;
}

export interface StatementParserPort {
  readonly supportedFormats: ReadonlyArray<SupportedFileFormat>;
  parseFile(file: File): Promise<Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>[]>;
}

export interface AIClassifierPort {
  classifyTransactions(
    transactions: Transaction[],
    categories: Category[]
  ): Promise<
    Array<{ transactionId: string; suggestedCategoryId: string | null; confidence: number }>
  >;
}

export const DEFAULT_PREFERENCES: AccountingPreferences = {
  nomeOrganizacao: '',
  cnpj: '',
  regimeTributario: 'nao_definido',
  moeda: 'BRL',
  anoFiscalPadrao: new Date().getFullYear(),
  formatoData: 'DD/MM/AAAA',
};

export const OPTIONAL_CATEGORY_TEMPLATE: Array<
  Omit<Category, 'id' | 'criadoEm' | 'ativa'>
> = [
  {
    nome: 'Receita de Serviços',
    tipo: 'receita',
    codigoContabil: '3.1.01',
    descricao: 'Faturamento proveniente da prestação de serviços contábeis ou operacionais.',
  },
  {
    nome: 'Receita de Vendas',
    tipo: 'receita',
    codigoContabil: '3.1.02',
    descricao: 'Entradas oriundas da comercialização de mercadorias e produtos.',
  },
  {
    nome: 'Rendimentos Financeiros',
    tipo: 'receita',
    codigoContabil: '3.2.01',
    descricao: 'Juros recebidos, aplicações financeiras e descontos obtidos.',
  },
  {
    nome: 'Fornecedores',
    tipo: 'despesa',
    codigoContabil: '4.1.01',
    descricao: 'Pagamentos a fornecedores recorrentes, mercadorias e insumos diretos.',
  },
  {
    nome: 'Aluguel',
    tipo: 'despesa',
    codigoContabil: '4.1.02',
    descricao: 'Locação de imóveis comerciais, condomínio e IPTU vinculado.',
  },
  {
    nome: 'Salários',
    tipo: 'despesa',
    codigoContabil: '4.1.03',
    descricao: 'Folha de pagamento, pró-labore, férias, 13º e encargos trabalhistas.',
  },
  {
    nome: 'Impostos',
    tipo: 'despesa',
    codigoContabil: '4.2.01',
    descricao: 'Guias federais, estaduais e municipais (DAS, DARF, ISS, FGTS, INSS).',
  },
  {
    nome: 'Alimentação',
    tipo: 'despesa',
    codigoContabil: '4.1.04',
    descricao: 'Refeições corporativas, vale-alimentação, supermercado e copa.',
  },
  {
    nome: 'Transporte',
    tipo: 'despesa',
    codigoContabil: '4.1.05',
    descricao: 'Combustível, pedágio, estacionamento, aplicativos de mobilidade e fretes.',
  },
  {
    nome: 'Serviços',
    tipo: 'despesa',
    codigoContabil: '4.1.06',
    descricao: 'Energia, internet, telefonia, softwares, manutenção e serviços terceirizados.',
  },
  {
    nome: 'Tarifas Bancárias',
    tipo: 'despesa',
    codigoContabil: '4.3.01',
    descricao: 'Manutenção de conta, taxas de TED/PIX empresarial e cobrança bancária.',
  },
];

function clampStr(value: string | undefined | null, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

function sanitizeAuditList(
  entries: TransactionAuditEntry[] | undefined
): TransactionAuditEntry[] {
  if (!entries || !Array.isArray(entries)) return [];
  return entries.slice(-30).map((entry) => {
    const clean: TransactionAuditEntry = {
      alteradoEm: clampStr(entry.alteradoEm, 40),
      acao: entry.acao,
      resumo: clampStr(entry.resumo, 300),
    };
    if (entry.usuarioEmail) {
      clean.usuarioEmail = clampStr(entry.usuarioEmail, 254);
    }
    return clean;
  });
}

function sanitizeDrafts(
  drafts: ExtractedTransactionDraft[] | undefined
): ExtractedTransactionDraft[] | undefined {
  if (!drafts) return undefined;
  return drafts.slice(0, 500).map((d) => {
    const clean: ExtractedTransactionDraft = {
      id: clampStr(d.id, 128),
      data: clampStr(d.data, 10),
      descricao: clampStr(d.descricao, 300),
      estabelecimento: clampStr(d.estabelecimento, 160),
      numeroDocumento: clampStr(d.numeroDocumento, 120),
      valor: Number(d.valor) || 0,
      tipo: d.tipo,
      saldo: typeof d.saldo === 'number' && Number.isFinite(d.saldo) ? d.saldo : null,
      natureza: clampStr(d.natureza, 120),
      vulgo: clampStr(d.vulgo, 120),
      categoriaId: d.categoriaId ?? null,
      categoriaSugerida: clampStr(d.categoriaSugerida, 120),
      observacao: clampStr(d.observacao, 1000),
      confiancaIa:
        typeof d.confiancaIa === 'number' && Number.isFinite(d.confiancaIa)
          ? d.confiancaIa
          : null,
      classificadoPorIa: Boolean(d.classificadoPorIa),
      requerRevisao: Boolean(d.requerRevisao),
      motivoRevisao: clampStr(d.motivoRevisao, 300),
      possivelDuplicata: Boolean(d.possivelDuplicata),
      motivoDuplicata: clampStr(d.motivoDuplicata, 300),
      recorrente: Boolean(d.recorrente),
      motivoRecorrencia: clampStr(d.motivoRecorrencia, 240),
      transferenciaInterna: Boolean(d.transferenciaInterna),
      motivoTransferencia: clampStr(d.motivoTransferencia, 240),
      confirmada: Boolean(d.confirmada),
      ignorar: Boolean(d.ignorar),
      hashUnico: clampStr(d.hashUnico, 160),
    };
    if (d.fitId) {
      clean.fitId = clampStr(d.fitId, 160);
    }
    return clean;
  });
}

const CAMPOS_DETALHES = [
  'horario', 'identificacao', 'recebedorNome', 'recebedorDocumento', 'recebedorInstituicao',
  'pagadorNome', 'pagadorDocumento', 'pagadorInstituicao',
] as const;

function sanitizeDetalhes(detalhes: DetalhesPagamento | undefined): DetalhesPagamento {
  const clean: DetalhesPagamento = {};
  for (const campo of CAMPOS_DETALHES) {
    const valor = clampStr(detalhes?.[campo], 120);
    if (valor) clean[campo] = valor;
  }
  return clean;
}

function sanitizeRateio(partes: RateioParte[] | undefined): RateioParte[] {
  return (partes ?? []).slice(0, 50).map((parte) => ({
    id: clampStr(parte.id, 64),
    descricao: clampStr(parte.descricao, 300),
    valor: Math.round(Number(parte.valor) * 100) / 100,
    categoriaId: parte.categoriaId ?? null,
    data: clampStr(parte.data, 10),
    observacao: clampStr(parte.observacao, 500),
    comprovanteId: parte.comprovanteId ?? null,
    detalhes: sanitizeDetalhes(parte.detalhes),
    // Ausente continua ausente: é o que permite o vínculo automático.
    ...(parte.contraparteId !== undefined ? { contraparteId: parte.contraparteId } : {}),
  }));
}

export function mapTransactionDoc(id: string, raw: Record<string, unknown>): Transaction {
  const formaPagamento = (raw.formaPagamento as PaymentMethod) || 'outros';
  const status = (raw.status as TransactionStatus) || 'confirmado';
  return {
    id,
    data: String(raw.data || ''),
    descricao: String(raw.descricao || ''),
    estabelecimento: typeof raw.estabelecimento === 'string' ? raw.estabelecimento : undefined,
    numeroDocumento: typeof raw.numeroDocumento === 'string' ? raw.numeroDocumento : undefined,
    valor: Number(raw.valor) || 0,
    tipo: raw.tipo === 'receita' ? 'receita' : 'despesa',
    saldo: typeof raw.saldo === 'number' ? raw.saldo : null,
    natureza: typeof raw.natureza === 'string' ? raw.natureza : undefined,
    vulgo: String(raw.vulgo || ''),
    categoriaId: typeof raw.categoriaId === 'string' ? raw.categoriaId : null,
    observacao: String(raw.observacao || ''),
    formaPagamento,
    contaId: typeof raw.contaId === 'string' ? raw.contaId : null,
    status,
    origem: raw.origem === 'extrato' ? 'extrato' : 'manual',
    arquivoImportacaoId:
      typeof raw.arquivoImportacaoId === 'string' ? raw.arquivoImportacaoId : null,
    confiancaIa: typeof raw.confiancaIa === 'number' ? raw.confiancaIa : null,
    classificadoPorIa: Boolean(raw.classificadoPorIa),
    revisaoPendente: Boolean(raw.revisaoPendente),
    recorrente: Boolean(raw.recorrente),
    transferenciaInterna: Boolean(raw.transferenciaInterna),
    hashUnico: typeof raw.hashUnico === 'string' ? raw.hashUnico : undefined,
    historicoAlteracoes: Array.isArray(raw.historicoAlteracoes)
      ? (raw.historicoAlteracoes as TransactionAuditEntry[])
      : [],
    criadoEm: String(raw.criadoEm || ''),
    atualizadoEm: String(raw.atualizadoEm || ''),
    descricaoOriginal:
      typeof raw.descricaoOriginal === 'string' ? raw.descricaoOriginal : undefined,
    dataBanco: typeof raw.dataBanco === 'string' ? raw.dataBanco : undefined,
    rateio: Array.isArray(raw.rateio) ? (raw.rateio as RateioParte[]) : [],
    detalhes: (raw.detalhes as DetalhesPagamento | undefined) ?? {},
    comprovanteId: typeof raw.comprovanteId === 'string' ? raw.comprovanteId : null,
    contraparteId:
      'contraparteId' in raw ? ((raw.contraparteId as string | null) ?? null) : undefined,
    conciliadoCom: typeof raw.conciliadoCom === 'string' ? raw.conciliadoCom : null,
    conciliacaoDesfeita: raw.conciliacaoDesfeita === true,
    herdados: Array.isArray(raw.herdados) ? (raw.herdados as string[]) : [],
  };
}

function toMember(id: string, d: Record<string, unknown>): SystemUser {
  return {
    id,
    email: id,
    nome: String(d.nome || ''),
    perfil: (d.papel as SystemUser['perfil']) || 'leitor',
    ativo: d.ativo === true,
    criadoEm: '',
  };
}

export function buildTransactionUpdate(
  patch: Partial<Omit<Transaction, 'id' | 'criadoEm' | 'origem'>>
): Record<string, unknown> {
  const nowIso = new Date().toISOString();
  const updateData: Record<string, unknown> = {
    atualizadoEm: nowIso,
    updatedAt: serverTimestamp(),
  };

  if (patch.data !== undefined) {
    const normalizedDate = clampStr(patch.data, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
      throw new Error('Data do lançamento inválida.');
    }
    updateData.data = normalizedDate;
  }
  if (patch.descricao !== undefined) {
    const normalizedDesc = clampStr(patch.descricao, 300);
    if (!normalizedDesc) {
      throw new Error('A descrição do lançamento é obrigatória.');
    }
    updateData.descricao = normalizedDesc;
  }
  if (patch.estabelecimento !== undefined) {
    updateData.estabelecimento = clampStr(patch.estabelecimento, 160);
  }
  if (patch.numeroDocumento !== undefined) {
    updateData.numeroDocumento = clampStr(patch.numeroDocumento, 120);
  }
  if (patch.valor !== undefined) {
    const numericValue = Math.round(Number(patch.valor) * 100) / 100;
    if (!Number.isFinite(numericValue) || numericValue <= 0 || numericValue > 1000000000) {
      throw new Error('Valor do lançamento inválido.');
    }
    updateData.valor = numericValue;
  }
  if (patch.tipo !== undefined) updateData.tipo = patch.tipo;
  if (patch.saldo !== undefined) updateData.saldo = patch.saldo;
  if (patch.natureza !== undefined) updateData.natureza = clampStr(patch.natureza, 120);
  if (patch.vulgo !== undefined) updateData.vulgo = clampStr(patch.vulgo, 120);
  if (patch.categoriaId !== undefined) updateData.categoriaId = patch.categoriaId ?? null;
  if (patch.observacao !== undefined) {
    updateData.observacao = clampStr(patch.observacao, 1000);
  }
  if (patch.formaPagamento !== undefined) updateData.formaPagamento = patch.formaPagamento;
  if (patch.contaId !== undefined) updateData.contaId = patch.contaId ?? null;
  if (patch.status !== undefined) updateData.status = patch.status;
  if (patch.revisaoPendente !== undefined) {
    updateData.revisaoPendente = Boolean(patch.revisaoPendente);
  }
  if (patch.recorrente !== undefined) {
    updateData.recorrente = Boolean(patch.recorrente);
  }
  if (patch.transferenciaInterna !== undefined) {
    updateData.transferenciaInterna = Boolean(patch.transferenciaInterna);
  }
  if (patch.historicoAlteracoes !== undefined) {
    updateData.historicoAlteracoes = sanitizeAuditList(patch.historicoAlteracoes);
  }
  if (patch.dataBanco !== undefined) {
    updateData.dataBanco = clampStr(patch.dataBanco, 10);
  }
  if (patch.descricaoOriginal !== undefined) {
    updateData.descricaoOriginal = clampStr(patch.descricaoOriginal, 300);
  }
  if (patch.rateio !== undefined) updateData.rateio = sanitizeRateio(patch.rateio);
  if (patch.detalhes !== undefined) updateData.detalhes = sanitizeDetalhes(patch.detalhes);
  if (patch.comprovanteId !== undefined) updateData.comprovanteId = patch.comprovanteId;
  if (patch.contraparteId !== undefined) updateData.contraparteId = patch.contraparteId;
  if (patch.conciliadoCom !== undefined) updateData.conciliadoCom = patch.conciliadoCom;
  if (patch.conciliacaoDesfeita !== undefined) {
    updateData.conciliacaoDesfeita = patch.conciliacaoDesfeita;
  }
  if (patch.herdados !== undefined) updateData.herdados = patch.herdados;
  return updateData;
}

class FirestoreAccountingRepository implements AccountingRepository {
  private readonly uid: string;

  constructor(uid: string) {
    this.uid = uid;
  }

  private userColPath(subcollection: string): string {
    return `empresa/principal/${subcollection}`;
  }

  private buildTransactionFirestorePayload(
    input: Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>,
    nowIso: string
  ): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      ownerId: this.uid,
      data: clampStr(input.data, 10),
      descricao: clampStr(input.descricao, 300),
      valor: Math.round(Math.abs(Number(input.valor)) * 100) / 100,
      tipo: input.tipo,
      vulgo: clampStr(input.vulgo, 120),
      categoriaId: input.categoriaId ?? null,
      observacao: clampStr(input.observacao, 1000),
      formaPagamento: input.formaPagamento || 'outros',
      contaId: input.contaId ?? null,
      status: input.status || 'confirmado',
      origem: input.origem,
      criadoEm: nowIso,
      atualizadoEm: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (input.saldo !== undefined) payload.saldo = input.saldo;
    if (input.natureza !== undefined) payload.natureza = clampStr(input.natureza, 120);
    if (input.estabelecimento !== undefined) {
      payload.estabelecimento = clampStr(input.estabelecimento, 160);
    }
    if (input.numeroDocumento !== undefined) {
      payload.numeroDocumento = clampStr(input.numeroDocumento, 120);
    }
    if (input.arquivoImportacaoId !== undefined) {
      payload.arquivoImportacaoId = input.arquivoImportacaoId;
    }
    if (input.confiancaIa !== undefined) payload.confiancaIa = input.confiancaIa;
    if (input.classificadoPorIa !== undefined) {
      payload.classificadoPorIa = Boolean(input.classificadoPorIa);
    }
    if (input.revisaoPendente !== undefined) {
      payload.revisaoPendente = Boolean(input.revisaoPendente);
    }
    if (input.recorrente !== undefined) {
      payload.recorrente = Boolean(input.recorrente);
    }
    if (input.transferenciaInterna !== undefined) {
      payload.transferenciaInterna = Boolean(input.transferenciaInterna);
    }
    if (input.hashUnico !== undefined) payload.hashUnico = clampStr(input.hashUnico, 160);
    if (input.historicoAlteracoes !== undefined) {
      payload.historicoAlteracoes = sanitizeAuditList(input.historicoAlteracoes);
    }
    if (input.rateio?.length) payload.rateio = sanitizeRateio(input.rateio);
    if (input.detalhes) payload.detalhes = sanitizeDetalhes(input.detalhes);
    if (input.comprovanteId) payload.comprovanteId = input.comprovanteId;
    if (input.contraparteId !== undefined) payload.contraparteId = input.contraparteId;

    return payload;
  }

  async listTransactions(): Promise<Transaction[]> {
    const path = this.userColPath('transactions');
    try {
      // Em páginas, até o fim: nada de corte silencioso.
      const docs: QueryDocumentSnapshot[] = [];
      for (;;) {
        const last: QueryDocumentSnapshot | undefined = docs[docs.length - 1];
        const snap: QuerySnapshot = await getDocs(
          query(
            collection(db, path),
            orderBy(documentId()),
            ...(last ? [startAfter(last)] : []),
            limit(1000)
          )
        );
        docs.push(...snap.docs);
        if (snap.size < 1000) break;
      }
      return docs
        .map((docSnap) => mapTransactionDoc(docSnap.id, docSnap.data()))
        .sort((a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  /** Só o que for criado depois de `desde`: não relê a base inteira a cada sincronização. */
  observarNovos(desde: Date, aoChegar: (novos: Transaction[]) => void): () => void {
    return onSnapshot(
      query(collection(db, this.userColPath('transactions')), where('createdAt', '>', desde)),
      (snap) => {
        const novos = snap
          .docChanges()
          .filter((mudanca) => mudanca.type !== 'removed')
          .map((mudanca) => mapTransactionDoc(mudanca.doc.id, mudanca.doc.data()));
        if (novos.length) aoChegar(novos);
      },
      (error) => console.error('Não foi possível acompanhar os lançamentos novos:', error)
    );
  }

  async createTransaction(
    input: Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>
  ): Promise<Transaction> {
    const id = generateId('mov');
    const path = `${this.userColPath('transactions')}/${id}`;
    const nowIso = new Date().toISOString();
    const firestorePayload = this.buildTransactionFirestorePayload(input, nowIso);
    try {
      await setDoc(doc(db, path), firestorePayload);
      return {
        ...input,
        id,
        descricao: clampStr(input.descricao, 300),
        valor: Math.round(Math.abs(Number(input.valor)) * 100) / 100,
        vulgo: clampStr(input.vulgo, 120),
        observacao: clampStr(input.observacao, 1000),
        formaPagamento: input.formaPagamento || 'outros',
        contaId: input.contaId ?? null,
        status: input.status || 'confirmado',
        historicoAlteracoes: sanitizeAuditList(input.historicoAlteracoes),
        criadoEm: nowIso,
        atualizadoEm: nowIso,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async createTransactionsBatch(
    inputs: Array<Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>>
  ): Promise<Transaction[]> {
    if (inputs.length === 0) return [];
    const basePath = this.userColPath('transactions');
    const nowIso = new Date().toISOString();
    const createdList: Transaction[] = [];

    try {
      const chunkSize = 400;
      for (let i = 0; i < inputs.length; i += chunkSize) {
        const chunk = inputs.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        for (const input of chunk) {
          const id = generateId('mov');
          const ref = doc(db, basePath, id);
          const payload = this.buildTransactionFirestorePayload(input, nowIso);
          batch.set(ref, payload);
          createdList.push({
            ...input,
            id,
            descricao: clampStr(input.descricao, 300),
            valor: Math.round(Math.abs(Number(input.valor)) * 100) / 100,
            vulgo: clampStr(input.vulgo, 120),
            observacao: clampStr(input.observacao, 1000),
            formaPagamento: input.formaPagamento || 'outros',
            contaId: input.contaId ?? null,
            status: input.status || 'confirmado',
            historicoAlteracoes: sanitizeAuditList(input.historicoAlteracoes),
            criadoEm: nowIso,
            atualizadoEm: nowIso,
          });
        }
        await batch.commit();
      }
      return createdList;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, basePath);
    }
  }

  async updateTransaction(
    id: string,
    patch: Partial<Omit<Transaction, 'id' | 'criadoEm' | 'origem'>>
  ): Promise<Transaction> {
    const path = `${this.userColPath('transactions')}/${id}`;
    const updateData = buildTransactionUpdate(patch);

    try {
      const ref = doc(db, path);
      await updateDoc(ref, updateData);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error('Movimentação não encontrada.');
      }
      return mapTransactionDoc(snap.id, snap.data());
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async deleteTransaction(id: string): Promise<void> {
    const path = `${this.userColPath('transactions')}/${id}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async listCategories(): Promise<Category[]> {
    const path = this.userColPath('categories');
    try {
      const snap = await getDocs(query(collection(db, path), limit(500)));
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          nome: String(d.nome || ''),
          tipo: d.tipo === 'receita' ? 'receita' : 'despesa',
          codigoContabil: String(d.codigoContabil || ''),
          descricao: String(d.descricao || ''),
          ativa: d.ativa !== false,
          criadoEm: String(d.criadoEm || ''),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  async createCategory(input: Omit<Category, 'id' | 'criadoEm'>): Promise<Category> {
    const id = generateId('cat');
    const path = `${this.userColPath('categories')}/${id}`;
    const nowIso = new Date().toISOString();
    const clean: Category = {
      id,
      nome: clampStr(input.nome, 120),
      tipo: input.tipo,
      codigoContabil: clampStr(input.codigoContabil, 40),
      descricao: clampStr(input.descricao, 400),
      ativa: Boolean(input.ativa),
      criadoEm: nowIso,
    };
    try {
      await setDoc(doc(db, path), {
        ownerId: this.uid,
        nome: clean.nome,
        tipo: clean.tipo,
        codigoContabil: clean.codigoContabil,
        descricao: clean.descricao,
        ativa: clean.ativa,
        criadoEm: clean.criadoEm,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return clean;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async updateCategory(
    id: string,
    patch: Partial<Omit<Category, 'id' | 'criadoEm'>>
  ): Promise<Category> {
    const path = `${this.userColPath('categories')}/${id}`;
    const updateData: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.nome !== undefined) updateData.nome = clampStr(patch.nome, 120);
    if (patch.tipo !== undefined) updateData.tipo = patch.tipo;
    if (patch.codigoContabil !== undefined) {
      updateData.codigoContabil = clampStr(patch.codigoContabil, 40);
    }
    if (patch.descricao !== undefined) updateData.descricao = clampStr(patch.descricao, 400);
    if (patch.ativa !== undefined) updateData.ativa = Boolean(patch.ativa);

    try {
      const ref = doc(db, path);
      await updateDoc(ref, updateData);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error('Categoria não encontrada.');
      }
      const d = snap.data();
      return {
        id: snap.id,
        nome: String(d.nome || ''),
        tipo: d.tipo === 'receita' ? 'receita' : 'despesa',
        codigoContabil: String(d.codigoContabil || ''),
        descricao: String(d.descricao || ''),
        ativa: d.ativa !== false,
        criadoEm: String(d.criadoEm || ''),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async deleteCategory(id: string): Promise<void> {
    const path = `${this.userColPath('categories')}/${id}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async listAccounts(): Promise<FinancialAccount[]> {
    const path = this.userColPath('accounts');
    try {
      const snap = await getDocs(query(collection(db, path), limit(500)));
      return snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          nome: String(d.nome || ''),
          instituicao: String(d.instituicao || ''),
          tipoConta: (d.tipoConta as FinancialAccount['tipoConta']) || 'corrente',
          saldoInicial: Number(d.saldoInicial) || 0,
          ativa: d.ativa !== false,
          criadoEm: String(d.criadoEm || ''),
        };
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  async createAccount(
    input: Omit<FinancialAccount, 'id' | 'criadoEm'>
  ): Promise<FinancialAccount> {
    const id = generateId('cta');
    const path = `${this.userColPath('accounts')}/${id}`;
    const nowIso = new Date().toISOString();
    const clean: FinancialAccount = {
      id,
      nome: clampStr(input.nome, 120),
      instituicao: clampStr(input.instituicao, 120),
      tipoConta: input.tipoConta,
      saldoInicial: Math.round((Number(input.saldoInicial) || 0) * 100) / 100,
      ativa: Boolean(input.ativa),
      criadoEm: nowIso,
    };
    try {
      await setDoc(doc(db, path), {
        ownerId: this.uid,
        nome: clean.nome,
        instituicao: clean.instituicao,
        tipoConta: clean.tipoConta,
        saldoInicial: clean.saldoInicial,
        ativa: clean.ativa,
        criadoEm: clean.criadoEm,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return clean;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async updateAccount(
    id: string,
    patch: Partial<Omit<FinancialAccount, 'id' | 'criadoEm'>>
  ): Promise<FinancialAccount> {
    const path = `${this.userColPath('accounts')}/${id}`;
    const updateData: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.nome !== undefined) updateData.nome = clampStr(patch.nome, 120);
    if (patch.instituicao !== undefined) {
      updateData.instituicao = clampStr(patch.instituicao, 120);
    }
    if (patch.tipoConta !== undefined) updateData.tipoConta = patch.tipoConta;
    if (patch.saldoInicial !== undefined) {
      updateData.saldoInicial = Math.round((Number(patch.saldoInicial) || 0) * 100) / 100;
    }
    if (patch.ativa !== undefined) updateData.ativa = Boolean(patch.ativa);

    try {
      const ref = doc(db, path);
      await updateDoc(ref, updateData);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error('Conta financeira não encontrada.');
      }
      const d = snap.data();
      return {
        id: snap.id,
        nome: String(d.nome || ''),
        instituicao: String(d.instituicao || ''),
        tipoConta: (d.tipoConta as FinancialAccount['tipoConta']) || 'corrente',
        saldoInicial: Number(d.saldoInicial) || 0,
        ativa: d.ativa !== false,
        criadoEm: String(d.criadoEm || ''),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async deleteAccount(id: string): Promise<void> {
    const path = `${this.userColPath('accounts')}/${id}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async listImports(): Promise<ImportRecord[]> {
    const path = this.userColPath('imports');
    try {
      const snap = await getDocs(query(collection(db, path), limit(500)));
      return snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            nomeArquivo: String(d.nomeArquivo || ''),
            formato: (d.formato as SupportedFileFormat) || 'CSV',
            tamanhoBytes: Number(d.tamanhoBytes) || 0,
            instituicao: String(d.instituicao || ''),
            contaReferencia: String(d.contaReferencia || ''),
            contaId: typeof d.contaId === 'string' ? d.contaId : null,
            periodoReferencia: String(d.periodoReferencia || ''),
            periodoAbrangido:
              typeof d.periodoAbrangido === 'string' ? d.periodoAbrangido : undefined,
            usouOcr: typeof d.usouOcr === 'boolean' ? d.usouOcr : undefined,
            enviadoEm: String(d.enviadoEm || ''),
            status: (d.status as ImportRecord['status']) || 'processado',
            quantidadeMovimentacoes: Number(d.quantidadeMovimentacoes) || 0,
            quantidadeConfirmadas:
              typeof d.quantidadeConfirmadas === 'number' ? d.quantidadeConfirmadas : undefined,
            quantidadeDuplicadas:
              typeof d.quantidadeDuplicadas === 'number' ? d.quantidadeDuplicadas : undefined,
            quantidadeRevisaoPendente:
              typeof d.quantidadeRevisaoPendente === 'number'
                ? d.quantidadeRevisaoPendente
                : undefined,
            totalReceitas: typeof d.totalReceitas === 'number' ? d.totalReceitas : undefined,
            totalDespesas: typeof d.totalDespesas === 'number' ? d.totalDespesas : undefined,
            saldoFinal: typeof d.saldoFinal === 'number' ? d.saldoFinal : null,
            movimentacoesExtraidas: Array.isArray(d.movimentacoesExtraidas)
              ? (d.movimentacoesExtraidas as ExtractedTransactionDraft[])
              : undefined,
            observacao: String(d.observacao || ''),
          };
        })
        .sort((a, b) => b.enviadoEm.localeCompare(a.enviadoEm));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  async createImportRecord(
    input: Omit<ImportRecord, 'id' | 'enviadoEm'>
  ): Promise<ImportRecord> {
    const id = generateId('imp');
    const path = `${this.userColPath('imports')}/${id}`;
    const nowIso = new Date().toISOString();
    const sanitizedDrafts = sanitizeDrafts(input.movimentacoesExtraidas);

    const payload: Record<string, unknown> = {
      ownerId: this.uid,
      nomeArquivo: clampStr(input.nomeArquivo, 240),
      formato: input.formato,
      tamanhoBytes: Math.max(0, Math.round(Number(input.tamanhoBytes) || 0)),
      instituicao: clampStr(input.instituicao, 140),
      contaReferencia: clampStr(input.contaReferencia, 140),
      periodoReferencia: clampStr(input.periodoReferencia, 40),
      enviadoEm: nowIso,
      status: input.status,
      quantidadeMovimentacoes: Math.max(0, Math.trunc(Number(input.quantidadeMovimentacoes) || 0)),
      observacao: clampStr(input.observacao, 1000),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (input.contaId !== undefined) payload.contaId = input.contaId;
    if (input.periodoAbrangido !== undefined) {
      payload.periodoAbrangido = clampStr(input.periodoAbrangido, 80);
    }
    if (input.usouOcr !== undefined) {
      payload.usouOcr = Boolean(input.usouOcr);
    }
    if (input.quantidadeConfirmadas !== undefined) {
      payload.quantidadeConfirmadas = Math.max(0, Math.trunc(input.quantidadeConfirmadas));
    }
    if (input.quantidadeDuplicadas !== undefined) {
      payload.quantidadeDuplicadas = Math.max(0, Math.trunc(input.quantidadeDuplicadas));
    }
    if (input.quantidadeRevisaoPendente !== undefined) {
      payload.quantidadeRevisaoPendente = Math.max(
        0,
        Math.trunc(input.quantidadeRevisaoPendente)
      );
    }
    if (input.totalReceitas !== undefined) {
      payload.totalReceitas = Math.max(0, Number(input.totalReceitas) || 0);
    }
    if (input.totalDespesas !== undefined) {
      payload.totalDespesas = Math.max(0, Number(input.totalDespesas) || 0);
    }
    if (input.saldoFinal !== undefined) payload.saldoFinal = input.saldoFinal;
    if (sanitizedDrafts !== undefined) payload.movimentacoesExtraidas = sanitizedDrafts;

    try {
      await setDoc(doc(db, path), payload);
      return {
        ...input,
        id,
        enviadoEm: nowIso,
        movimentacoesExtraidas: sanitizedDrafts,
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async updateImportRecord(
    id: string,
    patch: Partial<Omit<ImportRecord, 'id' | 'enviadoEm'>>
  ): Promise<ImportRecord> {
    const path = `${this.userColPath('imports')}/${id}`;
    const updateData: Record<string, unknown> = { updatedAt: serverTimestamp() };

    if (patch.instituicao !== undefined) {
      updateData.instituicao = clampStr(patch.instituicao, 140);
    }
    if (patch.contaReferencia !== undefined) {
      updateData.contaReferencia = clampStr(patch.contaReferencia, 140);
    }
    if (patch.contaId !== undefined) updateData.contaId = patch.contaId;
    if (patch.periodoReferencia !== undefined) {
      updateData.periodoReferencia = clampStr(patch.periodoReferencia, 40);
    }
    if (patch.periodoAbrangido !== undefined) {
      updateData.periodoAbrangido = clampStr(patch.periodoAbrangido, 80);
    }
    if (patch.usouOcr !== undefined) {
      updateData.usouOcr = Boolean(patch.usouOcr);
    }
    if (patch.status !== undefined) updateData.status = patch.status;
    if (patch.quantidadeMovimentacoes !== undefined) {
      updateData.quantidadeMovimentacoes = Math.max(
        0,
        Math.trunc(patch.quantidadeMovimentacoes)
      );
    }
    if (patch.quantidadeConfirmadas !== undefined) {
      updateData.quantidadeConfirmadas = Math.max(
        0,
        Math.trunc(patch.quantidadeConfirmadas)
      );
    }
    if (patch.quantidadeDuplicadas !== undefined) {
      updateData.quantidadeDuplicadas = Math.max(
        0,
        Math.trunc(patch.quantidadeDuplicadas)
      );
    }
    if (patch.quantidadeRevisaoPendente !== undefined) {
      updateData.quantidadeRevisaoPendente = Math.max(
        0,
        Math.trunc(patch.quantidadeRevisaoPendente)
      );
    }
    if (patch.totalReceitas !== undefined) {
      updateData.totalReceitas = Math.max(0, Number(patch.totalReceitas) || 0);
    }
    if (patch.totalDespesas !== undefined) {
      updateData.totalDespesas = Math.max(0, Number(patch.totalDespesas) || 0);
    }
    if (patch.saldoFinal !== undefined) updateData.saldoFinal = patch.saldoFinal;
    if (patch.movimentacoesExtraidas !== undefined) {
      updateData.movimentacoesExtraidas = sanitizeDrafts(patch.movimentacoesExtraidas);
    }
    if (patch.observacao !== undefined) {
      updateData.observacao = clampStr(patch.observacao, 1000);
    }

    try {
      const ref = doc(db, path);
      await updateDoc(ref, updateData);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        throw new Error('Registro de importação não encontrado.');
      }
      const d = snap.data();
      return {
        id: snap.id,
        nomeArquivo: String(d.nomeArquivo || ''),
        formato: (d.formato as SupportedFileFormat) || 'CSV',
        tamanhoBytes: Number(d.tamanhoBytes) || 0,
        instituicao: String(d.instituicao || ''),
        contaReferencia: String(d.contaReferencia || ''),
        contaId: typeof d.contaId === 'string' ? d.contaId : null,
        periodoReferencia: String(d.periodoReferencia || ''),
        periodoAbrangido:
          typeof d.periodoAbrangido === 'string' ? d.periodoAbrangido : undefined,
        usouOcr: typeof d.usouOcr === 'boolean' ? d.usouOcr : undefined,
        enviadoEm: String(d.enviadoEm || ''),
        status: (d.status as ImportRecord['status']) || 'processado',
        quantidadeMovimentacoes: Number(d.quantidadeMovimentacoes) || 0,
        quantidadeConfirmadas:
          typeof d.quantidadeConfirmadas === 'number' ? d.quantidadeConfirmadas : undefined,
        quantidadeDuplicadas:
          typeof d.quantidadeDuplicadas === 'number' ? d.quantidadeDuplicadas : undefined,
        quantidadeRevisaoPendente:
          typeof d.quantidadeRevisaoPendente === 'number'
            ? d.quantidadeRevisaoPendente
            : undefined,
        totalReceitas: typeof d.totalReceitas === 'number' ? d.totalReceitas : undefined,
        totalDespesas: typeof d.totalDespesas === 'number' ? d.totalDespesas : undefined,
        saldoFinal: typeof d.saldoFinal === 'number' ? d.saldoFinal : null,
        movimentacoesExtraidas: Array.isArray(d.movimentacoesExtraidas)
          ? (d.movimentacoesExtraidas as ExtractedTransactionDraft[])
          : undefined,
        observacao: String(d.observacao || ''),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async deleteImportRecord(id: string): Promise<void> {
    const path = `${this.userColPath('imports')}/${id}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  // Usuários são os membros da empresa; o identificador é o próprio e-mail.
  async listUsers(): Promise<SystemUser[]> {
    const path = this.userColPath('membros');
    try {
      const snap = await getDocs(query(collection(db, path), limit(500)));
      return snap.docs.map((docSnap) => toMember(docSnap.id, docSnap.data()));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }

  private async saveMember(user: SystemUser): Promise<SystemUser> {
    const path = `${this.userColPath('membros')}/${user.id}`;
    try {
      await setDoc(doc(db, path), {
        email: user.id,
        nome: clampStr(user.nome, 120),
        papel: user.perfil,
        ativo: Boolean(user.ativo),
      });
      return user;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  async createUser(input: Omit<SystemUser, 'id' | 'criadoEm'>): Promise<SystemUser> {
    const email = clampStr(input.email, 254).toLowerCase();
    return this.saveMember({ ...input, id: email, email, criadoEm: '' });
  }

  async updateUser(
    id: string,
    patch: Partial<Omit<SystemUser, 'id' | 'criadoEm'>>
  ): Promise<SystemUser> {
    const snap = await getDoc(doc(db, this.userColPath('membros'), id));
    if (!snap.exists()) throw new Error('Usuário não encontrado.');
    if (patch.email && patch.email.toLowerCase() !== id) {
      throw new Error('O e-mail não pode ser alterado: remova e cadastre novamente.');
    }
    return this.saveMember({ ...toMember(id, snap.data()), ...patch, id, email: id });
  }

  async deleteUser(id: string): Promise<void> {
    const path = `${this.userColPath('membros')}/${id}`;
    try {
      await deleteDoc(doc(db, path));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async getPreferences(): Promise<AccountingPreferences> {
    const path = `${this.userColPath('settings')}/preferences`;
    try {
      const snap = await getDoc(doc(db, path));
      if (!snap.exists()) return DEFAULT_PREFERENCES;
      const d = snap.data();
      return {
        nomeOrganizacao: String(d.nomeOrganizacao || ''),
        cnpj: String(d.cnpj || ''),
        regimeTributario:
          (d.regimeTributario as AccountingPreferences['regimeTributario']) ||
          'nao_definido',
        moeda: 'BRL',
        anoFiscalPadrao: Number(d.anoFiscalPadrao) || new Date().getFullYear(),
        formatoData: d.formatoData === 'AAAA-MM-DD' ? 'AAAA-MM-DD' : 'DD/MM/AAAA',
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }

  async savePreferences(
    preferences: AccountingPreferences
  ): Promise<AccountingPreferences> {
    const path = `${this.userColPath('settings')}/preferences`;
    const clean: AccountingPreferences = {
      nomeOrganizacao: clampStr(preferences.nomeOrganizacao, 160),
      cnpj: clampStr(preferences.cnpj, 32),
      regimeTributario: preferences.regimeTributario,
      moeda: 'BRL',
      anoFiscalPadrao: Math.min(
        2100,
        Math.max(2000, Math.trunc(Number(preferences.anoFiscalPadrao) || new Date().getFullYear()))
      ),
      formatoData: preferences.formatoData === 'AAAA-MM-DD' ? 'AAAA-MM-DD' : 'DD/MM/AAAA',
    };
    try {
      await setDoc(doc(db, path), {
        ownerId: this.uid,
        ...clean,
        updatedAt: serverTimestamp(),
      });
      return clean;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }
}

export function createFirestoreAccountingRepository(uid: string): AccountingRepository {
  return new FirestoreAccountingRepository(uid);
}
