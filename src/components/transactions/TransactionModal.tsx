import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Select } from '../ui/Select';
import { AlertCircle, Check, History, Loader2 } from 'lucide-react';
import { useAccounting } from '../../context/AccountingContext';
import {
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  TRANSACTION_STATUS_LABELS,
  type TransactionStatus,
  type TransactionType,
} from '../../types/accounting';
import {
  formatAmountInput,
  formatDateTime,
  formatUserFriendlyError,
  isValidCalendarDate,
  parseBrazilianAmount,
  formatCurrency,
  formatDate,
  generateId,
} from '../../utils/formatters';
import { comprovanteRepetido } from '../../domain/anexos';
import { buscarBancarios, estaConciliado, indexar } from '../../domain/conciliacao';
import { categoriaPadrao, ladoDaContraparte, preencherLado } from '../../domain/contrapartes';
import { validarRateio } from '../../domain/rateio';
import type { Leitura } from '../../services/leitor';
import type { Anexo } from '../../services/vinculos';
import type { DetalhesPagamento, Transaction } from '../../types/accounting';
import { AvisoConferir, BotaoArquivo, ComprovanteAnexado, DetalhesFields } from './Comprovante';
import { ContraparteField } from './ContraparteField';
import { type ParteForm, RateioEditor, valorDaParte } from './RateioEditor';
import { BUTTON, FIELD } from './styles';
import { Modal } from '../ui/Modal';
import { CategoryCombobox } from '../categories/CategoryCombobox';

interface TransactionFormState {
  data: string;
  descricao: string;
  vulgo: string;
  valor: string;
  tipo: TransactionType;
  categoriaId: string;
  observacao: string;
  formaPagamento: PaymentMethod;
  contaId: string;
  status: TransactionStatus;
  numeroDocumento: string;
  contraparteId?: string | null;
  comprovanteId: string | null;
  detalhes: DetalhesPagamento;
  rateio: ParteForm[];
}

function formDe(tx: Transaction): TransactionFormState {
  return {
    data: tx.data,
    descricao: tx.descricao,
    vulgo: tx.vulgo,
    valor: formatAmountInput(tx.valor),
    tipo: tx.tipo,
    categoriaId: tx.categoriaId || '',
    observacao: tx.observacao,
    formaPagamento: tx.formaPagamento || 'outros',
    contaId: tx.contaId || '',
    status: tx.status || 'confirmado',
    numeroDocumento: tx.numeroDocumento ?? '',
    contraparteId: tx.contraparteId,
    comprovanteId: tx.comprovanteId ?? null,
    detalhes: tx.detalhes ?? {},
    rateio: (tx.rateio ?? []).map((p) => ({
      ...p,
      valor: formatAmountInput(p.valor),
      observacao: p.observacao ?? '',
      comprovanteId: p.comprovanteId ?? null,
      detalhes: p.detalhes ?? {},
    })),
  };
}

const FORM_ID = 'transaction-modal-form';

function getInitialForm(): TransactionFormState {
  return {
    data: new Date().toISOString().slice(0, 10),
    descricao: '',
    vulgo: '',
    valor: '',
    tipo: 'despesa',
    categoriaId: '',
    observacao: '',
    formaPagamento: 'pix',
    contaId: '',
    // Manual nasce pendente e é confirmado quando o banco mostrar a mesma movimentação.
    status: 'pendente',
    numeroDocumento: '',
    contraparteId: undefined,
    comprovanteId: null,
    detalhes: {},
    rateio: [],
  };
}

export function TransactionModal() {
  const {
    transactionModalOpen,
    editingTransaction,
    closeTransactionModal,
    categories,
    accounts,
    salvarLancamento,
    vincular,
    desvincular,
    allTransactions,
    setActiveRoute,
  } = useAccounting();

  /** Movimentação do banco escolhida no formulário de novo lançamento. */
  const [banco, setBanco] = useState<Transaction | null>(null);
  const [busca, setBusca] = useState<string | null>(null);
  const [lendo, setLendo] = useState(false);
  const [leu, setLeu] = useState(false);
  const anexos = useRef(new Map<string, Anexo>());

  const [form, setForm] = useState<TransactionFormState>(getInitialForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showAudit, setShowAudit] = useState(false);

  const accountsRef = useRef(accounts);
  accountsRef.current = accounts;

  const editingTransactionRef = useRef(editingTransaction);
  editingTransactionRef.current = editingTransaction;
  const editingId = editingTransaction?.id ?? null;

  useEffect(() => {
    if (!transactionModalOpen) return;
    setFormError(null);
    setShowAudit(false);

    setBanco(null);
    setBusca(null);
    setLeu(false);
    anexos.current = new Map();

    const currentTx = editingTransactionRef.current;
    if (currentTx) {
      setForm(formDe(currentTx));
    } else {
      const firstActiveAccount = accountsRef.current.find((a) => a.ativa);
      setForm({
        ...getInitialForm(),
        contaId: firstActiveAccount ? firstActiveAccount.id : '',
      });
    }
  }, [transactionModalOpen, editingId]);

  const handleCancel = useCallback(() => {
    if (isSubmitting) return;
    setFormError(null);
    setShowAudit(false);
    closeTransactionModal();
  }, [isSubmitting, closeTransactionModal]);

  const selectableAccounts = useMemo(
    () =>
      accounts
        .filter(
          (a) => a.ativa || (editingTransaction && a.id === editingTransaction.contaId)
        )
        .sort((a, b) => a.nome.localeCompare(b.nome)),
    [accounts, editingTransaction]
  );

  const alvo = banco ?? editingTransaction;
  const porId = indexar(allTransactions);
  const atual = editingTransaction ? porId.get(editingTransaction.id) : undefined;
  const conciliado = Boolean(atual && estaConciliado(atual, porId));
  const par = atual?.conciliadoCom ? porId.get(atual.conciliadoCom) : undefined;
  const parConciliado = Boolean(
    atual && par && (conciliado || estaConciliado(par, porId))
  );
  const bloqueado = isSubmitting || conciliado;
  const total = parseBrazilianAmount(form.valor);

  /** Lê um arquivo por vez, recusa repetidos e entrega os dados a quem pediu. */
  const lerComprovantes = async (files: File[], aplicar: (leitura: Leitura) => void) => {
    setFormError(null);
    setLendo(true);
    const vistos: Array<{ comprovanteId: string; detalhes: DetalhesPagamento }> = [
      form,
      ...form.rateio,
    ].flatMap((item) =>
      item.comprovanteId
        ? [{ comprovanteId: item.comprovanteId, detalhes: item.detalhes }]
        : []
    );
    const ignorar = new Set(
      [alvo?.id, alvo?.conciliadoCom].filter((v): v is string => Boolean(v))
    );
    const erros: string[] = [];
    const { lerArquivo } = await import('../../services/leitor');
    for (const file of files) {
      try {
        const leitura = await lerArquivo(file);
        const novo = { comprovanteId: leitura.anexo.hash, detalhes: leitura.dados.detalhes };
        const repetido = comprovanteRepetido([...vistos, novo], allTransactions, ignorar);
        if (repetido) throw new Error(repetido);
        vistos.push(novo);
        anexos.current.set(leitura.anexo.hash, leitura.anexo);
        aplicar(leitura);
        setLeu(true);
        if (leitura.aviso) erros.push(leitura.aviso);
      } catch (err) {
        erros.push(`${file.name}: ${formatUserFriendlyError(err, 'não foi possível anexar.')}`);
      }
    }
    if (erros.length) setFormError(erros.join(' '));
    setLendo(false);
  };

  const anexarPrincipal = (files: File[]) =>
    void lerComprovantes(files, ({ anexo, dados }) => {
      if (banco === null && !editingTransaction) {
        setForm((prev) => ({
          ...prev,
          comprovanteId: anexo.hash,
          detalhes: dados.detalhes,
          valor: prev.valor || (dados.valor ? formatAmountInput(dados.valor) : ''),
          data: dados.data ?? prev.data,
          descricao: prev.descricao || dados.descricao || dados.detalhes.recebedorNome || '',
          formaPagamento: dados.detalhes.identificacao ? 'pix' : prev.formaPagamento,
        }));
      } else {
        setForm((prev) => ({
          ...prev,
          comprovanteId: anexo.hash,
          detalhes: { ...prev.detalhes, ...dados.detalhes },
        }));
        if (dados.valor && Math.round(dados.valor * 100) !== Math.round(total * 100)) {
          setFormError(
            `Atenção: o comprovante mostra ${formatCurrency(dados.valor)}, diferente do lançamento.`
          );
        }
      }
    });

  /** Escolher a movimentação do banco: o que já foi digitado vai para ela, sem criar outra. */
  const escolherBanco = async (tx: Transaction) => {
    setFormError(null);
    if (editingTransaction) {
      try {
        await vincular(editingTransaction.id, tx.id);
        closeTransactionModal();
      } catch (err) {
        setFormError(formatUserFriendlyError(err, 'Não foi possível vincular.'));
      }
      return;
    }
    setBanco(tx);
    setBusca(null);
    setForm((prev) => {
      const doBanco = formDe(tx);
      const observacaoPadrao = doBanco.observacao === 'Sincronizado do Bradesco.';
      return {
        ...doBanco,
        categoriaId: doBanco.categoriaId || (prev.tipo === tx.tipo ? prev.categoriaId : ''),
        observacao:
          !doBanco.observacao || observacaoPadrao
            ? prev.observacao || doBanco.observacao
            : doBanco.observacao,
        vulgo: doBanco.vulgo || prev.vulgo,
        comprovanteId: doBanco.comprovanteId ?? prev.comprovanteId,
        detalhes: { ...prev.detalhes, ...doBanco.detalhes },
        rateio: doBanco.rateio.length ? doBanco.rateio : prev.rateio,
      };
    });
  };

  const encontrados = busca === null ? [] : buscarBancarios(allTransactions, busca);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;
    setFormError(null);

    if (!form.data || !isValidCalendarDate(form.data)) {
      setFormError('Informe uma data válida no formato DD/MM/AAAA.');
      return;
    }

    const trimmedDesc = form.descricao.trim();
    if (!trimmedDesc) {
      setFormError('A descrição original do lançamento é obrigatória.');
      return;
    }
    if (trimmedDesc.length > 300) {
      setFormError('A descrição deve ter no máximo 300 caracteres.');
      return;
    }

    const parsedValue = parseBrazilianAmount(form.valor);
    if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
      setFormError('Informe um valor financeiro válido maior que R$ 0,00 (ex.: 1.250,00).');
      return;
    }
    if (parsedValue > 1000000000) {
      setFormError('O valor informado excede o limite máximo permitido.');
      return;
    }

    if (form.categoriaId) {
      const selectedCat = categories.find((c) => c.id === form.categoriaId);
      if (selectedCat && selectedCat.tipo !== form.tipo) {
        setFormError(
          'A categoria selecionada não corresponde ao tipo (Receita/Despesa) do lançamento.'
        );
        return;
      }
    }

    const normalizedValue = Math.round(parsedValue * 100) / 100;
    const rateio = form.rateio.map((p) => ({
      ...p,
      descricao: p.descricao.trim(),
      valor: valorDaParte(p),
    }));
    const erroRateio = validarRateio(normalizedValue, rateio);
    if (erroRateio) {
      setFormError(erroRateio);
      return;
    }

    setIsSubmitting(true);
    try {
      const base = alvo;
      await salvarLancamento({
        id: base?.id,
        anexos: anexos.current,
        dados: {
          data: form.data,
          descricao: trimmedDesc,
          vulgo: form.vulgo.trim().slice(0, 120),
          valor: normalizedValue,
          tipo: form.tipo,
          categoriaId: form.categoriaId || null,
          observacao: form.observacao.trim().slice(0, 1000),
          formaPagamento: form.formaPagamento,
          contaId: form.contaId || null,
          status: form.status,
          origem: base?.origem ?? 'manual',
          numeroDocumento: form.numeroDocumento.trim().slice(0, 120),
          contraparteId: form.contraparteId,
          comprovanteId: form.comprovanteId,
          detalhes: form.detalhes,
          rateio,
        },
      });
      closeTransactionModal();
    } catch (err) {
      setFormError(
        formatUserFriendlyError(
          err,
          alvo
            ? 'Não foi possível salvar as alterações no banco de dados.'
            : 'Não foi possível salvar o lançamento no banco de dados.'
        )
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const modalFooter = (
    <div className="space-y-3">
      {formError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-400" strokeWidth={1.75} />
          <span>{formError}</span>
        </div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {editingTransaction
            ? 'As alterações são gravadas no banco de dados e registradas no histórico.'
            : 'Campos marcados com * são obrigatórios.'}
        </p>
        <div className="flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleCancel}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form={FORM_ID}
            disabled={isSubmitting || creatingCategory || lendo || conciliado}
            className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-400 dark:disabled:bg-slate-500"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                {editingTransaction ? 'Salvando alterações...' : 'Salvando lançamento...'}
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5" strokeWidth={2} />
                {editingTransaction ? 'Salvar alterações' : 'Salvar lançamento'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <Modal
      open={transactionModalOpen}
      onClose={handleCancel}
      disableClose={isSubmitting}
      title={editingTransaction ? 'Editar Lançamento Financeiro' : 'Adicionar Lançamento'}
      description={
        editingTransaction
          ? 'Atualize os campos desejados e clique em Salvar alterações. O identificador e a origem do lançamento serão preservados.'
          : 'Cadastre uma receita ou despesa manualmente. Campos marcados com * são obrigatórios.'
      }
      footer={modalFooter}
      maxWidthClass="max-w-2xl"
    >
      <form id={FORM_ID} onSubmit={handleSubmit} noValidate className="space-y-4">
        {parConciliado && par && atual && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs dark:border-slate-700">
            <span>
              {conciliado
                ? 'Conciliado: este lançamento não conta nos totais; quem conta é o do banco: '
                : 'Conciliado com o lançamento manual: '}
              <strong>
                {par.descricao} ({formatCurrency(par.valor)} em {formatDate(par.data)})
              </strong>
            </span>
            <button
              type="button"
              className={BUTTON}
              onClick={async () => {
                try {
                  await desvincular(atual.id);
                  closeTransactionModal();
                } catch (err) {
                  setFormError(formatUserFriendlyError(err, 'Não foi possível desfazer.'));
                }
              }}
            >
              Desfazer conciliação
            </button>
          </div>
        )}

        {(!editingTransaction || (editingTransaction.origem === 'manual' && !conciliado)) && (
          <div className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            {banco ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>
                  Movimentação do banco selecionada · documento{' '}
                  <strong>{banco.numeroDocumento || 'não informado'}</strong>. Nenhum lançamento
                  novo será criado.
                </span>
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => {
                    setBanco(null);
                    setForm(getInitialForm());
                    anexos.current = new Map();
                  }}
                >
                  Trocar
                </button>
              </div>
            ) : (
              <label className="block text-xs font-medium">
                {editingTransaction
                  ? 'Vincular a uma movimentação do banco (mesmo tipo e valor)'
                  : 'Já está no extrato? Escolha a movimentação do banco'}
                <input
                  type="search"
                  value={busca ?? ''}
                  placeholder="Documento, descrição, valor ou data"
                  onFocus={() => setBusca((prev) => prev ?? '')}
                  onChange={(e) => setBusca(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
                  className={FIELD}
                />
              </label>
            )}
            {!banco && busca !== null && (
              <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {encontrados.map((tx) => (
                  <li key={tx.id}>
                    <button
                      type="button"
                      onClick={() => void escolherBanco(tx)}
                      className="flex w-full flex-wrap justify-between gap-2 px-2 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>
                        {formatDate(tx.data)} · {tx.descricao} · Doc. {tx.numeroDocumento || '—'}
                      </span>
                      <strong className="tabular-nums-mono">
                        {tx.tipo === 'despesa' ? '- ' : '+ '}
                        {formatCurrency(tx.valor)}
                      </strong>
                    </button>
                  </li>
                ))}
                {encontrados.length === 0 && (
                  <li className="px-2 py-1.5 text-xs text-slate-500">Nada encontrado.</li>
                )}
              </ul>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {form.comprovanteId ? (
            <ComprovanteAnexado
              id={form.comprovanteId}
              anexo={anexos.current.get(form.comprovanteId)}
              disabled={bloqueado}
              onRemove={() => setForm((prev) => ({ ...prev, comprovanteId: null }))}
            />
          ) : (
            <BotaoArquivo
              label="Anexar comprovante (PDF ou imagem)"
              busy={lendo}
              disabled={bloqueado}
              onFiles={anexarPrincipal}
            />
          )}
        </div>
        {leu && <AvisoConferir />}
        {alvo?.descricaoOriginal && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Texto original do extrato: {alvo.descricaoOriginal}
            {alvo.dataBanco && ` · lançado pelo banco em ${alvo.dataBanco.split('-').reverse().join('/')}`}
          </p>
        )}
        {editingTransaction && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Origem:{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {editingTransaction.origem === 'manual' ? 'Manual' : 'Importação'}
                </strong>
              </span>
              {editingTransaction.atualizadoEm && (
                <>
                  <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Última atualização:{' '}
                    <span className="tabular-nums-mono text-slate-700 dark:text-slate-300">
                      {formatDateTime(editingTransaction.atualizadoEm)}
                    </span>
                  </span>
                </>
              )}
              <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                ID: {editingTransaction.id.slice(0, 18)}
              </span>
            </div>

            {editingTransaction.historicoAlteracoes &&
              editingTransaction.historicoAlteracoes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAudit((prev) => !prev)}
                  className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
                >
                  <History className="h-3.5 w-3.5" strokeWidth={1.75} />
                  {showAudit
                    ? 'Ocultar histórico'
                    : `Histórico (${editingTransaction.historicoAlteracoes.length})`}
                </button>
              )}
          </div>
        )}

        {editingTransaction && showAudit && editingTransaction.historicoAlteracoes && (
          <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs">
            <p className="font-semibold text-slate-800 dark:text-slate-200">Histórico de alterações</p>
            <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
              {[...editingTransaction.historicoAlteracoes].reverse().map((entry, idx) => (
                <li key={`${entry.alteradoEm}_${idx}`} className="py-1.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="tabular-nums-mono">
                      {formatDateTime(entry.alteradoEm)}
                    </span>
                    {entry.usuarioEmail && <span>{entry.usuarioEmail}</span>}
                  </div>
                  <p className="mt-0.5 text-slate-700 dark:text-slate-300">{entry.resumo}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Linha 1: Data, Tipo, Status */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="tx-data" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Data <span className="text-red-700 dark:text-red-400">*</span>
            </label>
            <input
              id="tx-data"
              type="date"
              required
              disabled={isSubmitting}
              value={form.data}
              onChange={(e) => setForm((prev) => ({ ...prev, data: e.target.value }))}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 tabular-nums-mono focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>

          <div>
            <label htmlFor="tx-tipo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tipo <span className="text-red-700 dark:text-red-400">*</span>
            </label>
            <Select
              id="tx-tipo"
              required
              disabled={isSubmitting}
              value={form.tipo}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  tipo: e.target.value as TransactionType,
                  categoriaId: '',
                  rateio: prev.rateio.map((p) => ({ ...p, categoriaId: null })),
                }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            >
              <option value="receita">Receita</option>
              <option value="despesa">Despesa</option>
            </Select>
          </div>

          <div>
            <label htmlFor="tx-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Status <span className="text-red-700 dark:text-red-400">*</span>
            </label>
            <Select
              id="tx-status"
              required
              disabled={isSubmitting}
              value={form.status}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, status: e.target.value as TransactionStatus }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            >
              {(Object.entries(TRANSACTION_STATUS_LABELS) as Array<[TransactionStatus, string]>).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                )
              )}
            </Select>
          </div>
        </div>

        {/* Linha 2: Descrição original */}
        <div>
          <label htmlFor="tx-descricao" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Descrição original <span className="text-red-700 dark:text-red-400">*</span>
          </label>
          <input
            id="tx-descricao"
            type="text"
            required
            disabled={isSubmitting}
            maxLength={300}
            value={form.descricao}
            onChange={(e) => setForm((prev) => ({ ...prev, descricao: e.target.value }))}
            placeholder="Identificação original da movimentação (ex.: Pagamento NF 1042 - Energia)"
            className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
          />
        </div>

        {/* Linha 3: Vulgo e Valor */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="tx-vulgo" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Vulgo
            </label>
            <input
              id="tx-vulgo"
              type="text"
              disabled={isSubmitting}
              maxLength={120}
              value={form.vulgo}
              onChange={(e) => setForm((prev) => ({ ...prev, vulgo: e.target.value }))}
              placeholder="Nome curto para facilitar busca (ex.: Energia Escritório)"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>

          <div>
            <label htmlFor="tx-valor" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Valor (R$) <span className="text-red-700 dark:text-red-400">*</span>
            </label>
            <input
              id="tx-valor"
              type="text"
              inputMode="decimal"
              required
              disabled={isSubmitting}
              value={form.valor}
              onChange={(e) => setForm((prev) => ({ ...prev, valor: e.target.value }))}
              placeholder="0,00"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 text-sm text-slate-900 dark:text-slate-100 tabular-nums-mono placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>
        </div>

        {/* Linha 4: Categoria e Forma de pagamento */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="tx-categoria" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Categoria ({form.tipo === 'receita' ? 'Receitas' : 'Despesas'})
            </label>
            <CategoryCombobox
              id="tx-categoria"
              tipo={form.tipo}
              value={form.categoriaId}
              disabled={isSubmitting}
              emptyLabel="Sem categoria definida"
              onSelect={(category) =>
                setForm((prev) => ({ ...prev, categoriaId: category?.id ?? '' }))
              }
              onBusyChange={setCreatingCategory}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>

          <div>
            <label htmlFor="tx-pagamento" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Forma de pagamento <span className="text-red-700 dark:text-red-400">*</span>
            </label>
            <Select
              id="tx-pagamento"
              required
              disabled={isSubmitting}
              value={form.formaPagamento}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  formaPagamento: e.target.value as PaymentMethod,
                }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            >
              {(Object.entries(PAYMENT_METHOD_LABELS) as Array<[PaymentMethod, string]>).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                )
              )}
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ContraparteField
            id="tx-contraparte"
            label={form.tipo === 'despesa' ? 'Destinatário' : 'Remetente'}
            value={form.contraparteId}
            disabled={bloqueado}
            comVulgo
            onSelect={(c) =>
              setForm((prev) => ({
                ...prev,
                contraparteId: c?.id ?? null,
                detalhes: c
                  ? preencherLado(prev.detalhes, ladoDaContraparte(prev.tipo), c)
                  : prev.detalhes,
                categoriaId:
                  prev.categoriaId ||
                  categoriaPadrao(c ?? undefined, prev.tipo, categories) ||
                  '',
              }))
            }
          />
          <label className="block text-xs font-medium">
            Nº do documento
            <input
              type="text"
              maxLength={120}
              disabled={bloqueado}
              value={form.numeroDocumento}
              onChange={(e) => setForm((prev) => ({ ...prev, numeroDocumento: e.target.value }))}
              className={FIELD}
            />
          </label>
        </div>

        <DetalhesFields
          tipo={form.tipo}
          contraparteId={form.contraparteId}
          onContraparte={(c, detalhes) =>
            setForm((prev) => ({
              ...prev,
              detalhes,
              contraparteId: c?.id ?? null,
              categoriaId:
                prev.categoriaId || categoriaPadrao(c ?? undefined, prev.tipo, categories) || '',
            }))
          }
          value={form.detalhes}
          disabled={bloqueado}
          open={leu}
          onChange={(detalhes) => setForm((prev) => ({ ...prev, detalhes }))}
        />

        <RateioEditor
          tipo={form.tipo}
          total={Number.isFinite(total) ? total : 0}
          partes={form.rateio}
          anexos={anexos.current}
          disabled={bloqueado}
          busy={lendo}
          novaParte={() => ({
            id: generateId('par'),
            descricao: '',
            valor: '',
            categoriaId: null,
            data: form.data,
            observacao: '',
            comprovanteId: null,
            detalhes: {},
          })}
          onChange={(mudar) => setForm((prev) => ({ ...prev, rateio: mudar(prev.rateio) }))}
          onFiles={(files, aplicar) => void lerComprovantes(files, aplicar)}
        />

        {/* Linha 5: Conta bancária / financeira */}
        <div>
          <label htmlFor="tx-conta" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Conta bancária
          </label>
          <Select
            id="tx-conta"
            disabled={isSubmitting}
            value={form.contaId}
            onChange={(e) => setForm((prev) => ({ ...prev, contaId: e.target.value }))}
            className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
          >
            <option value="">Sem conta vinculada</option>
            {selectableAccounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.instituicao ? `${acc.nome} (${acc.instituicao})` : acc.nome}
              </option>
            ))}
          </Select>
          {selectableAccounts.length === 0 && (
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Nenhuma conta bancária ou caixa cadastrado.{' '}
              <button
                type="button"
                onClick={() => {
                  closeTransactionModal();
                  setActiveRoute('categorias');
                }}
                className="font-medium text-brand hover:underline"
              >
                Gerenciar contas financeiras
              </button>
            </p>
          )}
        </div>

        {/* Linha 6: Observação */}
        <div>
          <label htmlFor="tx-obs" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Observação
          </label>
          <textarea
            id="tx-obs"
            rows={2}
            disabled={isSubmitting}
            maxLength={1000}
            value={form.observacao}
            onChange={(e) => setForm((prev) => ({ ...prev, observacao: e.target.value }))}
            placeholder="Informações adicionais, número de nota fiscal, centro de custo ou detalhes de conciliação"
            className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
          />
        </div>
      </form>
    </Modal>
  );
}
