import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { monthKey } from '../utils/currentMonth';
import { caminhoDaRota, rotaDoCaminho } from '../utils/rotas';
import { ehInvestFacil } from '../domain/descricao';
import {
  type AccountingRepository,
  DEFAULT_PREFERENCES,
  OPTIONAL_CATEGORY_TEMPLATE,
  createFirestoreAccountingRepository,
} from '../services/database';
import type {
  AccountingPreferences,
  Category,
  Contraparte,
  ExtractedTransactionDraft,
  FinancialAccount,
  ImportRecord,
  NavigationRoute,
  SystemUser,
  ToastNotification,
  Transaction,
  TransactionAuditEntry,
} from '../types/accounting';
import { formatCurrency, formatDate, generateId } from '../utils/formatters';
import { categoryNameKey } from '../utils/categorySearch';
import { useAuth } from './AuthContext';
import { comprovanteRepetido, comprovantesDe } from '../domain/anexos';
import { analisar, efetivos, estaConciliado, indexar } from '../domain/conciliacao';
import { comVulgos, idContraparte, mesclar, planejarContrapartes, resolver } from '../domain/contrapartes';
import { planejarCategorias } from '../domain/aprendizado';
import { datasParaCorrigir, descricoesParaLimpar } from '../domain/descricao';
import { validarRateio } from '../domain/rateio';
import * as vinculos from '../services/vinculos';
import type { Alteracao, Anexo } from '../services/vinculos';

interface AccountingContextValue {
  activeRoute: NavigationRoute;
  /** Mês (AAAA-MM) mostrado no Dashboard; o padrão é o mês atual, que acompanha o relógio. */
  dashboardMonth: string;
  isCurrentMonth: boolean;
  /** null volta para o mês atual. */
  setDashboardMonth: (month: string | null) => void;
  setActiveRoute: (route: NavigationRoute) => void;
  isLoading: boolean;
  refreshTransactions: () => Promise<void>;

  /** O que conta em totais: sem os manuais conciliados. */
  transactions: Transaction[];
  /** Tudo, para a tela de movimentações e a conciliação. */
  allTransactions: Transaction[];
  contrapartes: Contraparte[];
  podeEscrever: boolean;

  salvarLancamento: (params: {
    id?: string;
    dados: Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>;
    anexos: Map<string, Anexo>;
  }) => Promise<void>;
  vincular: (manualId: string, bancoId: string) => Promise<void>;
  desvincular: (id: string) => Promise<void>;
  baixarComprovante: (id: string) => Promise<void>;
  criarContraparte: (nome: string) => Promise<Contraparte>;
  salvarContraparte: (contraparte: Contraparte) => Promise<void>;
  mesclarContrapartes: (origemId: string, destinoId: string) => Promise<void>;
  categories: Category[];
  accounts: FinancialAccount[];
  imports: ImportRecord[];
  users: SystemUser[];
  preferences: AccountingPreferences;
  toasts: ToastNotification[];
  activeReviewImportId: string | null;
  setActiveReviewImportId: (id: string | null) => void;

  // Modal global "Adicionar lançamento" / Edição
  transactionModalOpen: boolean;
  editingTransaction: Transaction | null;
  openCreateTransactionModal: () => void;
  openEditTransactionModal: (tx: Transaction) => void;
  closeTransactionModal: () => void;

  notify: (message: string, variant?: ToastNotification['variant']) => void;
  dismissToast: (id: string) => void;

  createTransaction: (
    input: Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>
  ) => Promise<Transaction>;
  updateTransaction: (
    id: string,
    patch: Partial<Omit<Transaction, 'id' | 'criadoEm' | 'origem'>>,
    options?: { allowConfirmedEdit?: boolean }
  ) => Promise<void>;
  deleteTransaction: (id: string) => Promise<void>;

  createCategory: (input: Omit<Category, 'id' | 'criadoEm'>) => Promise<Category>;
  updateCategory: (
    id: string,
    patch: Partial<Omit<Category, 'id' | 'criadoEm'>>
  ) => Promise<void>;
  deleteCategory: (id: string) => Promise<void>;
  loadCategoryTemplate: () => Promise<void>;

  createAccount: (input: Omit<FinancialAccount, 'id' | 'criadoEm'>) => Promise<void>;
  updateAccount: (
    id: string,
    patch: Partial<Omit<FinancialAccount, 'id' | 'criadoEm'>>
  ) => Promise<void>;
  deleteAccount: (id: string) => Promise<void>;

  registerImportRecord: (
    input: Omit<ImportRecord, 'id' | 'enviadoEm'>
  ) => Promise<ImportRecord>;
  updateImportRecord: (
    id: string,
    patch: Partial<Omit<ImportRecord, 'id' | 'enviadoEm'>>
  ) => Promise<ImportRecord>;
  deleteImportRecord: (id: string) => Promise<void>;
  commitReviewedImport: (params: {
    importId: string;
    drafts: ExtractedTransactionDraft[];
    saldoFinal?: number | null;
    contaId?: string | null;
  }) => Promise<{ savedCount: number; ignoredCount: number; duplicateSkippedCount: number }>;

  createUser: (input: Omit<SystemUser, 'id' | 'criadoEm'>) => Promise<void>;
  updateUser: (
    id: string,
    patch: Partial<Omit<SystemUser, 'id' | 'criadoEm'>>
  ) => Promise<void>;
  deleteUser: (id: string) => Promise<void>;

  savePreferences: (next: AccountingPreferences) => Promise<void>;
}

const AccountingContext = createContext<AccountingContextValue | null>(null);

function normalizeCategoryKey(name: string, tipo: 'receita' | 'despesa'): string {
  return `${tipo}:${categoryNameKey(name)}`;
}

function summarizeChanges(
  before: Transaction,
  patch: Partial<Omit<Transaction, 'id' | 'criadoEm' | 'origem'>>
): string {
  const changed: string[] = [];
  if (patch.data !== undefined && patch.data !== before.data) {
    changed.push(`Data (${formatDate(before.data)} -> ${formatDate(patch.data)})`);
  }
  if (patch.descricao !== undefined && patch.descricao !== before.descricao) {
    changed.push('Descrição');
  }
  if (patch.vulgo !== undefined && patch.vulgo !== before.vulgo) {
    changed.push('Vulgo');
  }
  if (patch.valor !== undefined && patch.valor !== before.valor) {
    changed.push(`Valor (${formatCurrency(before.valor)} -> ${formatCurrency(patch.valor)})`);
  }
  if (patch.tipo !== undefined && patch.tipo !== before.tipo) {
    changed.push(`Tipo (${before.tipo} -> ${patch.tipo})`);
  }
  if (patch.categoriaId !== undefined && patch.categoriaId !== before.categoriaId) {
    changed.push('Categoria');
  }
  if (patch.formaPagamento !== undefined && patch.formaPagamento !== before.formaPagamento) {
    changed.push('Forma de pagamento');
  }
  if (patch.contaId !== undefined && patch.contaId !== before.contaId) {
    changed.push('Conta');
  }
  if (patch.status !== undefined && patch.status !== before.status) {
    changed.push(`Status (${before.status} -> ${patch.status})`);
  }
  if (patch.observacao !== undefined && patch.observacao !== before.observacao) {
    changed.push('Observação');
  }
  return changed.length > 0
    ? `Campos alterados: ${changed.join(', ')}.`
    : 'Lançamento revisado sem alterações estruturais.';
}

export function AccountingProvider({ children }: { children: React.ReactNode }) {
  const { user, role } = useAuth();
  const podeEscrever = role === 'administrador' || role === 'operador';
  const [activeRoute, setRoute] = useState<NavigationRoute>(() =>
    rotaDoCaminho(window.location.pathname)
  );
  // O endereço acompanha a página: links, "voltar" e atualizar funcionam como num site comum.
  const setActiveRoute = useCallback((rota: NavigationRoute) => {
    const caminho = caminhoDaRota(rota);
    if (window.location.pathname !== caminho) window.history.pushState(null, '', caminho);
    setRoute(rota);
  }, []);
  const [chosenMonth, setChosenMonth] = useState<string | null>(() => {
    const mes = new URLSearchParams(window.location.search).get('mes');
    return mes && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) ? mes : null;
  });
  const [clockMonth, setClockMonth] = useState(() => monthKey(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setClockMonth(monthKey(new Date())), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const dashboardMonth = chosenMonth ?? clockMonth;
  const setDashboardMonth = useCallback(
    (month: string | null) => setChosenMonth(month && month !== monthKey(new Date()) ? month : null),
    []
  );
  useEffect(() => {
    if (activeRoute !== 'dashboard') return;
    const busca = chosenMonth ? `?mes=${chosenMonth}` : '';
    if (window.location.search !== busca) {
      window.history.replaceState(null, '', window.location.pathname + busca);
    }
  }, [activeRoute, chosenMonth]);

  useEffect(() => {
    const aoVoltar = () => setRoute(rotaDoCaminho(window.location.pathname));
    window.addEventListener('popstate', aoVoltar);
    return () => window.removeEventListener('popstate', aoVoltar);
  }, []);
  const [isLoading, setIsLoading] = useState(true);
  const [activeReviewImportId, setActiveReviewImportId] = useState<string | null>(null);

  const [carregadas, setTransactions] = useState<Transaction[]>([]);
  const allTransactions = useMemo(
    () => carregadas.filter((tx) => !ehInvestFacil(tx)),
    [carregadas]
  );
  const transactions = useMemo(() => efetivos(allTransactions), [allTransactions]);
  const [contrapartes, setContrapartes] = useState<Contraparte[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<FinancialAccount[]>([]);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [users, setUsers] = useState<SystemUser[]>([]);
  const [preferences, setPreferences] = useState<AccountingPreferences>(DEFAULT_PREFERENCES);
  const falhas = useRef(new Set<string>());
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const [transactionModalOpen, setTransactionModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);

  const repository: AccountingRepository | null = useMemo(
    () => (user ? createFirestoreAccountingRepository(user.uid) : null),
    [user]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, variant: ToastNotification['variant'] = 'info') => {
      const id = generateId('toast');
      setToasts((prev) => [...prev.slice(-2), { id, message, variant }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4500);
    },
    []
  );

  const openCreateTransactionModal = useCallback(() => {
    setEditingTransaction(null);
    setTransactionModalOpen(true);
  }, []);

  const openEditTransactionModal = useCallback((tx: Transaction) => {
    setEditingTransaction(tx);
    setTransactionModalOpen(true);
  }, []);

  const closeTransactionModal = useCallback(() => {
    setTransactionModalOpen(false);
    setEditingTransaction(null);
  }, []);

  useEffect(() => {
    if (!repository) {
      setTransactions([]);
      setContrapartes([]);
      setCategories([]);
      setAccounts([]);
      setImports([]);
      setUsers([]);
      setPreferences(DEFAULT_PREFERENCES);
      setIsLoading(false);
      return;
    }

    let active = true;
    setIsLoading(true);

    async function hydrate() {
      try {
        const [txs, cats, accs, imps, usrs, prefs, cps] = await Promise.all([
          repository!.listTransactions(),
          repository!.listCategories(),
          repository!.listAccounts(),
          repository!.listImports(),
          repository!.listUsers(),
          repository!.getPreferences(),
          // Regras novas ainda não publicadas não podem impedir o app de abrir.
          vinculos.listarContrapartes().catch(() => null),
        ]);
        if (!active) return;
        setTransactions(txs);
        setCategories(cats);
        setAccounts(accs);
        setImports(imps);
        setUsers(usrs);
        setPreferences(prefs);
        setContrapartes(cps ?? []);
        if (!cps) falhas.current.add('contrapartes');
      } catch (err) {
        console.error('Erro ao carregar base contábil do Firestore:', err);
        if (active) {
          notify(
            'Não foi possível carregar todos os registros do banco de dados. Tente atualizar a página.',
            'error'
          );
        }
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, [repository, notify]);

  // A sincronização automática grava a cada minuto: os lançamentos novos entram na tela sozinhos.
  useEffect(() => {
    if (!repository) return;
    // Folga para o relógio do aparelho; o que vier repetido só substitui o mesmo lançamento.
    return repository.observarNovos(new Date(Date.now() - 10 * 60_000), (novos) =>
      setTransactions((atuais) => {
        const porId = new Map(atuais.map((tx) => [tx.id, tx]));
        novos.forEach((tx) => porId.set(tx.id, tx));
        return [...porId.values()].sort(
          (a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm)
        );
      })
    );
  }, [repository]);

  const refreshTransactions = useCallback(async () => {
    if (!repository) return;
    setContrapartes(await vinculos.listarContrapartes());
    setTransactions(await repository.listTransactions());
  }, [repository]);

  const validateCategoryType = useCallback(
    (tipo: 'receita' | 'despesa', categoriaId: string | null) => {
      if (!categoriaId) return;
      const category = categories.find((c) => c.id === categoriaId);
      if (category && category.tipo !== tipo) {
        throw new Error(
          `A categoria "${category.nome}" pertence a ${
            category.tipo === 'receita' ? 'Receitas' : 'Despesas'
          } e não pode ser vinculada a um lançamento de ${
            tipo === 'receita' ? 'Receita' : 'Despesa'
          }.`
        );
      }
    },
    [categories]
  );

  const aplicarLocal = useCallback((alteracoes: Alteracao[]) => {
    const porId = new Map(alteracoes.map((a) => [a.id, a.patch]));
    setTransactions((prev) =>
      prev.map((tx) => (porId.has(tx.id) ? { ...tx, ...porId.get(tx.id) } : tx))
    );
  }, []);

  // Rotinas idempotentes de quem pode escrever: limpar descrições antigas, preencher
  // contrapartes e conciliar os casamentos únicos. Um passo por vez; falha não se repete.
  const ocupado = useRef(false);
  const [rodada, setRodada] = useState(0);
  useEffect(() => {
    if (!repository || !podeEscrever || isLoading || ocupado.current) return;
    const executar = async (): Promise<boolean> => {
      const limpar = descricoesParaLimpar(allTransactions).filter((i) => !falhas.current.has(i.id));
      if (limpar.length) {
        const alteracoes = limpar.map(({ id, ...patch }) => ({ id, patch }));
        try {
          await vinculos.aplicarAlteracoes(alteracoes);
        } catch (error) {
          limpar.forEach((i) => falhas.current.add(i.id));
          throw error;
        }
        aplicarLocal(alteracoes);
        return true;
      }
      const datas = datasParaCorrigir(allTransactions).filter(
        (i) => !falhas.current.has(`data ${i.id}`)
      );
      if (datas.length) {
        const alteracoes = datas.map(({ id, ...patch }) => ({ id, patch }));
        try {
          await vinculos.aplicarAlteracoes(alteracoes);
        } catch (error) {
          datas.forEach((i) => falhas.current.add(`data ${i.id}`));
          throw error;
        }
        aplicarLocal(alteracoes);
        return true;
      }
      if (!falhas.current.has('contrapartes')) {
        const plano = await planejarContrapartes(
          allTransactions,
          contrapartes,
          categories,
          new Date().toISOString()
        );
        if (plano.patches.length) {
          try {
            for (const nova of plano.novas) await vinculos.criarContraparteSeAusente(nova);
            await vinculos.aplicarAlteracoes(plano.patches);
          } catch (error) {
            falhas.current.add('contrapartes');
            throw error;
          }
          setContrapartes(await vinculos.listarContrapartes());
          aplicarLocal(plano.patches);
          return true;
        }
      }
      const aprendidas = planejarCategorias(allTransactions, categories).filter(
        (a) => !falhas.current.has(`categoria ${a.id}`)
      );
      if (aprendidas.length) {
        try {
          await vinculos.aplicarAlteracoes(aprendidas);
        } catch (error) {
          aprendidas.forEach((a) => falhas.current.add(`categoria ${a.id}`));
          throw error;
        }
        aplicarLocal(aprendidas);
        return true;
      }
      const par = analisar(allTransactions).automaticos.find(
        (p) => !falhas.current.has(`${p.manualId} ${p.bancoId}`)
      );
      if (par) {
        try {
          aplicarLocal(
            await vinculos.vincular(par.manualId, par.bancoId, true, user?.email || undefined)
          );
        } catch (error) {
          falhas.current.add(`${par.manualId} ${par.bancoId}`);
          throw error;
        }
        notify('Lançamento manual identificado no banco e confirmado.', 'success');
        return true;
      }
      return false;
    };
    ocupado.current = true;
    void executar()
      .catch((error) => {
        console.error('Falha na rotina de conciliação:', error);
        return true;
      })
      .then((continuar) => {
        ocupado.current = false;
        if (continuar) setRodada((n) => n + 1);
      });
  }, [
    repository,
    podeEscrever,
    isLoading,
    allTransactions,
    contrapartes,
    categories,
    user?.email,
    aplicarLocal,
    notify,
    rodada,
  ]);

  const createTransaction = useCallback(
    async (input: Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      validateCategoryType(input.tipo, input.categoriaId);
      input.rateio?.forEach((p) => validateCategoryType(input.tipo, p.categoriaId));
      const erroRateio = validarRateio(input.valor, input.rateio);
      if (erroRateio) throw new Error(erroRateio);

      const nowIso = new Date().toISOString();
      const initialAudit: TransactionAuditEntry = {
        alteradoEm: nowIso,
        acao: 'criacao',
        resumo:
          input.origem === 'manual'
            ? 'Lançamento cadastrado manualmente.'
            : 'Lançamento integrado via importação de extrato.',
        usuarioEmail: user?.email || undefined,
      };

      const created = await repository.createTransaction({
        ...input,
        historicoAlteracoes: [...(input.historicoAlteracoes || []), initialAudit],
      });
      setTransactions((prev) =>
        [created, ...prev].sort(
          (a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm)
        )
      );
      notify('Lançamento registrado no banco de dados.', 'success');
      return created;
    },
    [repository, user?.email, validateCategoryType, notify]
  );

  const updateTransaction = useCallback(
    async (
      id: string,
      patch: Partial<Omit<Transaction, 'id' | 'criadoEm' | 'origem'>>,
      options?: { allowConfirmedEdit?: boolean }
    ) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const existing = allTransactions.find((item) => item.id === id);
      if (!existing) {
        throw new Error('Lançamento não encontrado.');
      }
      const porId = indexar(allTransactions);
      if (estaConciliado(existing, porId)) {
        throw new Error('Lançamento conciliado: edite o do banco ou desfaça a conciliação.');
      }
      const parceiro = existing.conciliadoCom ? porId.get(existing.conciliadoCom) : undefined;
      if (
        parceiro &&
        estaConciliado(parceiro, porId) &&
        ((patch.valor !== undefined && patch.valor !== existing.valor) ||
          (patch.tipo !== undefined && patch.tipo !== existing.tipo))
      ) {
        throw new Error('Desfaça a conciliação antes de alterar o valor ou o tipo.');
      }
      const proximoRateio = patch.rateio ?? existing.rateio;
      const erroRateio = validarRateio(patch.valor ?? existing.valor, proximoRateio);
      if (erroRateio) throw new Error(erroRateio);
      proximoRateio?.forEach((p) =>
        validateCategoryType(patch.tipo ?? existing.tipo, p.categoriaId)
      );

      if (existing.status === 'confirmado' && options?.allowConfirmedEdit === false) {
        throw new Error(
          'Lançamentos confirmados não podem ser alterados automaticamente.'
        );
      }

      if (patch.descricao !== undefined && !patch.descricao.trim()) {
        throw new Error('A descrição do lançamento é obrigatória.');
      }
      if (
        patch.valor !== undefined &&
        (!Number.isFinite(patch.valor) || patch.valor <= 0 || patch.valor > 1000000000)
      ) {
        throw new Error('Informe um valor financeiro válido maior que R$ 0,00.');
      }

      const nextType = patch.tipo ?? existing.tipo;
      const nextCategoryId =
        patch.categoriaId !== undefined ? patch.categoriaId : existing.categoriaId;
      validateCategoryType(nextType, nextCategoryId);

      const nowIso = new Date().toISOString();
      const auditEntry: TransactionAuditEntry = {
        alteradoEm: nowIso,
        acao:
          existing.status === 'pendente' && patch.status === 'confirmado'
            ? 'confirmacao'
            : 'edicao',
        resumo: summarizeChanges(existing, patch),
        usuarioEmail: user?.email || undefined,
      };

      const nextHistory = [...(existing.historicoAlteracoes || []), auditEntry].slice(-30);
      const updated = await repository.updateTransaction(id, {
        ...patch,
        historicoAlteracoes: nextHistory,
      });

      setTransactions((prev) =>
        prev
          .map((item) => (item.id === id ? updated : item))
          .sort(
            (a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm)
          )
      );
      notify('Alterações salvas com sucesso no banco de dados.', 'success');
    },
    [repository, allTransactions, user?.email, validateCategoryType, notify]
  );

  /** Apaga os comprovantes que nenhum lançamento cita mais. */
  const limparComprovantes = useCallback(async (antigos: string[], restantes: Transaction[]) => {
    const emUso = new Set(restantes.flatMap(comprovantesDe));
    for (const id of new Set(antigos)) {
      if (!emUso.has(id)) {
        await vinculos.apagarComprovante(id).catch((e) => console.error(e));
      }
    }
  }, []);

  const deleteTransaction = useCallback(
    async (id: string) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const existing = allTransactions.find((item) => item.id === id);
      const alteracoes = await vinculos.desvincular(id, true, user?.email || undefined);
      const porId = new Map(alteracoes.map((a) => [a.id, a.patch]));
      const restantes = allTransactions
        .filter((item) => item.id !== id)
        .map((item) => (porId.has(item.id) ? { ...item, ...porId.get(item.id) } : item));
      setTransactions(restantes);
      if (existing) await limparComprovantes(comprovantesDe(existing), restantes);
      notify('Lançamento excluído permanentemente.', 'info');
    },
    [repository, allTransactions, user?.email, limparComprovantes, notify]
  );

  const salvarLancamento = useCallback(
    async ({
      id,
      dados,
      anexos,
    }: {
      id?: string;
      dados: Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>;
      anexos: Map<string, Anexo>;
    }) => {
      if (!user) throw new Error('Sessão não autenticada.');
      const existing = allTransactions.find((item) => item.id === id);
      const itens = [dados, ...(dados.rateio ?? [])];
      const ignorar = new Set(
        [id, existing?.conciliadoCom].filter((v): v is string => Boolean(v))
      );
      const repetido = comprovanteRepetido(itens, allTransactions, ignorar);
      if (repetido) throw new Error(repetido);
      const erroRateio = validarRateio(dados.valor, dados.rateio);
      if (erroRateio) throw new Error(erroRateio);

      const emUso = new Set(allTransactions.flatMap(comprovantesDe));
      for (const item of itens) {
        const anexo = item.comprovanteId ? anexos.get(item.comprovanteId) : undefined;
        if (anexo) {
          await vinculos.salvarComprovante(anexo, item.detalhes?.identificacao, user.uid, emUso);
        }
      }
      if (existing) {
        const { origem: _origem, ...patch } = dados;
        await updateTransaction(existing.id, patch);
        await limparComprovantes(comprovantesDe(existing), [
          ...allTransactions.filter((t) => t.id !== existing.id),
          { ...existing, ...patch },
        ]);
      } else {
        await createTransaction(dados);
      }
    },
    [user, allTransactions, updateTransaction, createTransaction, limparComprovantes]
  );

  const vincular = useCallback(
    async (manualId: string, bancoId: string) => {
      aplicarLocal(await vinculos.vincular(manualId, bancoId, false, user?.email || undefined));
      notify('Lançamentos conciliados.', 'success');
    },
    [aplicarLocal, user?.email, notify]
  );

  const desvincular = useCallback(
    async (id: string) => {
      aplicarLocal(await vinculos.desvincular(id, false, user?.email || undefined));
      notify('Conciliação desfeita.', 'info');
    },
    [aplicarLocal, user?.email, notify]
  );

  const baixarComprovante = useCallback(
    async (id: string) => {
      try {
        await vinculos.baixarComprovante(id);
      } catch (error) {
        console.error(error);
        notify('Não foi possível baixar o comprovante.', 'error');
      }
    },
    [notify]
  );

  const salvarContraparte = useCallback(
    async (contraparte: Contraparte) => {
      if (!contraparte.nome.trim()) throw new Error('Informe o nome.');
      await vinculos.salvarContraparte(contraparte);
      setContrapartes((prev) => [...prev.filter((c) => c.id !== contraparte.id), contraparte]);
    },
    []
  );

  const criarContraparte = useCallback(
    async (nome: string) => {
      const candidato = { nome: nome.trim().slice(0, 160), documento: '', instituicao: '' };
      const achada = resolver(candidato, contrapartes);
      if (achada.tipo === 'existente') return contrapartes.find((c) => c.id === achada.id)!;
      let id = await idContraparte(candidato.nome);
      if (contrapartes.some((c) => c.id === id)) id = generateId('cp');
      const nova: Contraparte = {
        id,
        ...candidato,
        nomesAlternativos: [],
        categoriaPadraoId: null,
        observacao: '',
        ativo: true,
        criadoEm: new Date().toISOString(),
      };
      await salvarContraparte(nova);
      return nova;
    },
    [contrapartes, salvarContraparte]
  );

  const mesclarContrapartes = useCallback(
    async (origemId: string, destinoId: string) => {
      const origem = contrapartes.find((c) => c.id === origemId);
      const destino = contrapartes.find((c) => c.id === destinoId);
      if (!origem || !destino || origemId === destinoId) {
        throw new Error('Escolha duas contrapartes diferentes.');
      }
      const resultado = mesclar(origem, destino, allTransactions);
      // Nesta ordem, uma mesclagem interrompida pode ser repetida.
      await vinculos.salvarContraparte(resultado.destino);
      await vinculos.aplicarAlteracoes(resultado.patches);
      await vinculos.excluirContraparte(origemId);
      aplicarLocal(resultado.patches);
      setContrapartes((prev) =>
        prev
          .filter((c) => c.id !== origemId)
          .map((c) => (c.id === destinoId ? resultado.destino : c))
      );
      notify('Contrapartes mescladas.', 'success');
    },
    [contrapartes, allTransactions, aplicarLocal, notify]
  );

  const createCategory = useCallback(
    async (input: Omit<Category, 'id' | 'criadoEm'>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const created = await repository.createCategory(input);
      setCategories((prev) => [...prev, created]);
      notify('Categoria adicionada ao plano de contas.', 'success');
      return created;
    },
    [repository, notify]
  );

  const updateCategory = useCallback(
    async (id: string, patch: Partial<Omit<Category, 'id' | 'criadoEm'>>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const existing = categories.find((c) => c.id === id);
      if (existing && patch.tipo && patch.tipo !== existing.tipo) {
        const linkedCount = allTransactions.filter(
          (tx) => tx.categoriaId === id || tx.rateio?.some((parte) => parte.categoriaId === id)
        ).length;
        if (linkedCount > 0) {
          throw new Error(
            `Não é possível alterar o tipo da categoria "${existing.nome}" porque existem ${linkedCount} lançamentos vinculados a ela.`
          );
        }
      }
      const updated = await repository.updateCategory(id, patch);
      setCategories((prev) => prev.map((item) => (item.id === id ? updated : item)));
      notify('Categoria atualizada.', 'success');
    },
    [repository, categories, allTransactions, notify]
  );

  const deleteCategory = useCallback(
    async (id: string) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      await repository.deleteCategory(id);
      const alteracoes: Alteracao[] = allTransactions.flatMap((tx) => {
        const patch: Partial<Transaction> = {};
        if (tx.categoriaId === id) patch.categoriaId = null;
        if (tx.rateio?.some((parte) => parte.categoriaId === id)) {
          patch.rateio = tx.rateio.map((parte) =>
            parte.categoriaId === id ? { ...parte, categoriaId: null } : parte
          );
        }
        return Object.keys(patch).length ? [{ id: tx.id, patch }] : [];
      });
      await vinculos.aplicarAlteracoes(alteracoes);
      for (const c of contrapartes.filter((c) => c.categoriaPadraoId === id)) {
        await salvarContraparte({ ...c, categoriaPadraoId: null });
      }
      setCategories((prev) => prev.filter((item) => item.id !== id));
      aplicarLocal(alteracoes);
      notify('Categoria excluída.', 'info');
    },
    [repository, allTransactions, contrapartes, salvarContraparte, aplicarLocal, notify]
  );

  const loadCategoryTemplate = useCallback(async () => {
    if (!repository) throw new Error('Sessão não autenticada.');
    const existingKeys = new Set(
      categories.map((c) => normalizeCategoryKey(c.nome, c.tipo))
    );
    const toInsert = OPTIONAL_CATEGORY_TEMPLATE.filter(
      (item) => !existingKeys.has(normalizeCategoryKey(item.nome, item.tipo))
    );
    if (toInsert.length === 0) {
      notify('Todas as categorias do modelo padrão já estão cadastradas.', 'info');
      return;
    }
    const createdList: Category[] = [];
    for (const item of toInsert) {
      const created = await repository.createCategory({
        ...item,
        ativa: true,
      });
      createdList.push(created);
    }
    setCategories((prev) => [...prev, ...createdList]);
    notify(
      `${createdList.length} categorias padrão carregadas para organização.`,
      'success'
    );
  }, [repository, categories, notify]);

  const createAccount = useCallback(
    async (input: Omit<FinancialAccount, 'id' | 'criadoEm'>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const created = await repository.createAccount(input);
      setAccounts((prev) => [...prev, created]);
      notify('Conta financeira cadastrada com sucesso.', 'success');
    },
    [repository, notify]
  );

  const updateAccount = useCallback(
    async (id: string, patch: Partial<Omit<FinancialAccount, 'id' | 'criadoEm'>>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const updated = await repository.updateAccount(id, patch);
      setAccounts((prev) => prev.map((item) => (item.id === id ? updated : item)));
      notify('Conta financeira atualizada.', 'success');
    },
    [repository, notify]
  );

  const deleteAccount = useCallback(
    async (id: string) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      await repository.deleteAccount(id);
      const affected = allTransactions.filter((tx) => tx.contaId === id);
      for (const tx of affected) {
        await repository.updateTransaction(tx.id, { contaId: null });
      }
      setAccounts((prev) => prev.filter((item) => item.id !== id));
      setTransactions((prev) =>
        prev.map((tx) => (tx.contaId === id ? { ...tx, contaId: null } : tx))
      );
      notify('Conta financeira excluída.', 'info');
    },
    [repository, allTransactions, notify]
  );

  const registerImportRecord = useCallback(
    async (input: Omit<ImportRecord, 'id' | 'enviadoEm'>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const created = await repository.createImportRecord(input);
      setImports((prev) => [created, ...prev]);
      return created;
    },
    [repository]
  );

  const updateImportRecord = useCallback(
    async (id: string, patch: Partial<Omit<ImportRecord, 'id' | 'enviadoEm'>>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const updated = await repository.updateImportRecord(id, patch);
      setImports((prev) => prev.map((item) => (item.id === id ? updated : item)));
      return updated;
    },
    [repository]
  );

  const deleteImportRecord = useCallback(
    async (id: string) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      await repository.deleteImportRecord(id);
      setImports((prev) => prev.filter((item) => item.id !== id));
      if (activeReviewImportId === id) {
        setActiveReviewImportId(null);
      }
      notify('Registro removido do histórico.', 'info');
    },
    [repository, activeReviewImportId, notify]
  );

  const commitReviewedImport = useCallback(
    async ({
      importId,
      drafts,
      saldoFinal,
      contaId,
    }: {
      importId: string;
      drafts: ExtractedTransactionDraft[];
      saldoFinal?: number | null;
      contaId?: string | null;
    }) => {
      if (!repository) throw new Error('Sessão não autenticada.');

      const categoryIndex = new Map<string, Category>();
      categories.forEach((cat) => {
        categoryIndex.set(normalizeCategoryKey(cat.nome, cat.tipo), cat);
      });

      const newlyCreatedCategories: Category[] = [];
      const existingHashes = new Set(
        allTransactions.map((tx) => tx.hashUnico).filter((h): h is string => Boolean(h))
      );

      let ignoredCount = 0;
      let duplicateSkippedCount = 0;
      let totalReceitas = 0;
      let totalDespesas = 0;

      const resolvedDrafts: ExtractedTransactionDraft[] = [];
      const toPersist: Array<Omit<Transaction, 'id' | 'criadoEm' | 'atualizadoEm'>> = [];
      const nowIso = new Date().toISOString();

      for (const draft of drafts) {
        if (draft.ignorar) {
          ignoredCount += 1;
          resolvedDrafts.push(draft);
          continue;
        }

        if (draft.hashUnico && existingHashes.has(draft.hashUnico)) {
          duplicateSkippedCount += 1;
          resolvedDrafts.push({
            ...draft,
            possivelDuplicata: true,
            ignorar: true,
            motivoDuplicata: 'Duplicata bloqueada ao salvar no sistema.',
          });
          continue;
        }

        let resolvedCategoryId = draft.categoriaId;
        if (resolvedCategoryId) {
          const matched = categories.find((c) => c.id === resolvedCategoryId);
          if (matched && matched.tipo !== draft.tipo) {
            resolvedCategoryId = null;
          }
        }

        const suggestedClean = draft.categoriaSugerida.trim();
        const isUnidentifiedSuggested =
          !suggestedClean || /^n[aã]o identificad/i.test(suggestedClean);

        if (!resolvedCategoryId && !isUnidentifiedSuggested) {
          const key = normalizeCategoryKey(suggestedClean, draft.tipo);
          let existingCat = categoryIndex.get(key);
          if (!existingCat) {
            existingCat = await repository.createCategory({
              nome: suggestedClean,
              tipo: draft.tipo,
              codigoContabil: '',
              descricao: 'Categoria criada automaticamente durante a revisão de extrato.',
              ativa: true,
            });
            categoryIndex.set(key, existingCat);
            newlyCreatedCategories.push(existingCat);
          }
          resolvedCategoryId = existingCat.id;
        }

        if (draft.hashUnico) {
          existingHashes.add(draft.hashUnico);
        }

        if (draft.tipo === 'receita') totalReceitas += draft.valor;
        else totalDespesas += draft.valor;

        const finalizedDraft: ExtractedTransactionDraft = {
          ...draft,
          categoriaId: resolvedCategoryId,
          confirmada: true,
          requerRevisao: false,
        };
        resolvedDrafts.push(finalizedDraft);

        toPersist.push({
          data: draft.data,
          descricao: draft.descricao.trim(),
          ...(draft.estabelecimento?.trim()
            ? { estabelecimento: draft.estabelecimento.trim() }
            : {}),
          ...(draft.numeroDocumento?.trim()
            ? { numeroDocumento: draft.numeroDocumento.trim() }
            : {}),
          valor: Math.round(Math.abs(draft.valor) * 100) / 100,
          tipo: draft.tipo,
          saldo: draft.saldo,
          natureza: draft.natureza,
          vulgo: draft.vulgo.trim(),
          categoriaId: resolvedCategoryId,
          observacao: draft.observacao.trim(),
          formaPagamento: 'transferencia',
          contaId: contaId ?? null,
          status: 'confirmado',
          origem: 'extrato',
          arquivoImportacaoId: importId,
          confiancaIa: draft.confiancaIa,
          classificadoPorIa: draft.classificadoPorIa,
          revisaoPendente: false,
          recorrente: Boolean(draft.recorrente),
          transferenciaInterna: Boolean(draft.transferenciaInterna),
          hashUnico: draft.hashUnico,
          historicoAlteracoes: [
            {
              alteradoEm: nowIso,
              acao: 'criacao',
              resumo: 'Movimentação importada de documento financeiro e confirmada na revisão.',
              usuarioEmail: user?.email || undefined,
            },
          ],
        });
      }

      if (newlyCreatedCategories.length > 0) {
        setCategories((prev) => [...prev, ...newlyCreatedCategories]);
      }

      const createdTransactions = await repository.createTransactionsBatch(toPersist);
      if (createdTransactions.length > 0) {
        setTransactions((prev) =>
          [...createdTransactions, ...prev].sort(
            (a, b) => b.data.localeCompare(a.data) || b.criadoEm.localeCompare(a.criadoEm)
          )
        );
      }

      const duplicateCount = resolvedDrafts.filter((d) => d.possivelDuplicata).length;
      const updatedRecord = await repository.updateImportRecord(importId, {
        status: 'processado',
        contaId: contaId ?? null,
        quantidadeMovimentacoes: resolvedDrafts.length,
        quantidadeConfirmadas: createdTransactions.length,
        quantidadeDuplicadas: duplicateCount,
        quantidadeRevisaoPendente: 0,
        totalReceitas: Math.round(totalReceitas * 100) / 100,
        totalDespesas: Math.round(totalDespesas * 100) / 100,
        saldoFinal: saldoFinal ?? null,
        movimentacoesExtraidas: resolvedDrafts,
        observacao: `Processamento concluído: ${createdTransactions.length} movimentações integradas ao controle contábil${
          ignoredCount + duplicateSkippedCount > 0
            ? ` e ${ignoredCount + duplicateSkippedCount} ignoradas/duplicadas.`
            : '.'
        }`,
      });

      setImports((prev) =>
        prev.map((item) => (item.id === importId ? updatedRecord : item))
      );
      setActiveReviewImportId(null);

      notify(
        `${createdTransactions.length} ${
          createdTransactions.length === 1
            ? 'movimentação confirmada e salva'
            : 'movimentações confirmadas e salvas'
        } no banco de dados.`,
        'success'
      );

      return {
        savedCount: createdTransactions.length,
        ignoredCount,
        duplicateSkippedCount,
      };
    },
    [repository, categories, allTransactions, user?.email, notify]
  );

  const createUser = useCallback(
    async (input: Omit<SystemUser, 'id' | 'criadoEm'>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const created = await repository.createUser(input);
      setUsers((prev) => [...prev, created]);
      notify('Usuário adicionado com sucesso.', 'success');
    },
    [repository, notify]
  );

  const updateUser = useCallback(
    async (id: string, patch: Partial<Omit<SystemUser, 'id' | 'criadoEm'>>) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const updated = await repository.updateUser(id, patch);
      setUsers((prev) => prev.map((item) => (item.id === id ? updated : item)));
      notify('Dados do usuário atualizados.', 'success');
    },
    [repository, notify]
  );

  const deleteUser = useCallback(
    async (id: string) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      await repository.deleteUser(id);
      setUsers((prev) => prev.filter((item) => item.id !== id));
      notify('Usuário removido.', 'info');
    },
    [repository, notify]
  );

  const savePreferences = useCallback(
    async (next: AccountingPreferences) => {
      if (!repository) throw new Error('Sessão não autenticada.');
      const saved = await repository.savePreferences(next);
      setPreferences(saved);
      notify('Preferências do sistema salvas.', 'success');
    },
    [repository, notify]
  );

  const contrapartesComVulgo = useMemo(
    () => comVulgos(contrapartes, allTransactions),
    [contrapartes, allTransactions]
  );

  return (
    <AccountingContext.Provider
      value={{
        activeRoute,
        dashboardMonth,
        isCurrentMonth: chosenMonth === null,
        setDashboardMonth,
        setActiveRoute,
        isLoading,
        refreshTransactions,
        transactions,
        allTransactions,
        contrapartes: contrapartesComVulgo,
        podeEscrever,
        salvarLancamento,
        vincular,
        desvincular,
        baixarComprovante,
        criarContraparte,
        salvarContraparte,
        mesclarContrapartes,
        categories,
        accounts,
        imports,
        users,
        preferences,
        toasts,
        activeReviewImportId,
        setActiveReviewImportId,
        transactionModalOpen,
        editingTransaction,
        openCreateTransactionModal,
        openEditTransactionModal,
        closeTransactionModal,
        notify,
        dismissToast,
        createTransaction,
        updateTransaction,
        deleteTransaction,
        createCategory,
        updateCategory,
        deleteCategory,
        loadCategoryTemplate,
        createAccount,
        updateAccount,
        deleteAccount,
        registerImportRecord,
        updateImportRecord,
        deleteImportRecord,
        commitReviewedImport,
        createUser,
        updateUser,
        deleteUser,
        savePreferences,
      }}
    >
      {children}
    </AccountingContext.Provider>
  );
}

export function useAccounting() {
  const ctx = useContext(AccountingContext);
  if (!ctx) {
    throw new Error('useAccounting deve ser utilizado dentro de AccountingProvider.');
  }
  return ctx;
}
