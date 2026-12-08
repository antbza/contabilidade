import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
} from '../../utils/formatters';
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
    status: 'confirmado',
  };
}

export function TransactionModal() {
  const {
    transactionModalOpen,
    editingTransaction,
    closeTransactionModal,
    categories,
    accounts,
    createTransaction,
    updateTransaction,
    setActiveRoute,
  } = useAccounting();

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

    const currentTx = editingTransactionRef.current;
    if (currentTx) {
      setForm({
        data: currentTx.data,
        descricao: currentTx.descricao,
        vulgo: currentTx.vulgo,
        valor: formatAmountInput(currentTx.valor),
        tipo: currentTx.tipo,
        categoriaId: currentTx.categoriaId || '',
        observacao: currentTx.observacao,
        formaPagamento: currentTx.formaPagamento || 'outros',
        contaId: currentTx.contaId || '',
        status: currentTx.status || 'confirmado',
      });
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

    setIsSubmitting(true);
    try {
      const normalizedValue = Math.round(parsedValue * 100) / 100;
      if (editingTransaction) {
        await updateTransaction(
          editingTransaction.id,
          {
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
          },
          { allowConfirmedEdit: true }
        );
      } else {
        await createTransaction({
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
          origem: 'manual',
        });
      }
      closeTransactionModal();
    } catch (err) {
      setFormError(
        formatUserFriendlyError(
          err,
          editingTransaction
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
            disabled={isSubmitting || creatingCategory}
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
            <select
              id="tx-tipo"
              required
              disabled={isSubmitting}
              value={form.tipo}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  tipo: e.target.value as TransactionType,
                  categoriaId: '',
                }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            >
              <option value="receita">Receita</option>
              <option value="despesa">Despesa</option>
            </select>
          </div>

          <div>
            <label htmlFor="tx-status" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Status <span className="text-red-700 dark:text-red-400">*</span>
            </label>
            <select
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
            </select>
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
            <select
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
            </select>
          </div>
        </div>

        {/* Linha 5: Conta bancária / financeira */}
        <div>
          <label htmlFor="tx-conta" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Conta bancária
          </label>
          <select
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
          </select>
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
