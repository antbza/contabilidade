import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, History, Loader2, ShieldAlert } from 'lucide-react';
import { useAccounting } from '../../context/AccountingContext';
import {
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  TRANSACTION_STATUS_LABELS,
  type TransactionStatus,
  type TransactionType,
} from '../../types/accounting';
import { formatDateTime } from '../../utils/formatters';
import { Modal } from '../ui/Modal';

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

function parseBrazilianAmount(raw: string): number {
  const cleaned = raw.trim().replace(/^R\$\s*/i, '').replace(/\s+/g, '');
  if (!cleaned) return Number.NaN;
  // Suporta "1.234,56", "1234,56" ou "1234.56"
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  return Number(cleaned);
}

function isValidCalendarDate(isoDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const [y, m, d] = isoDate.split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  );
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
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [confirmProtectedEdit, setConfirmProtectedEdit] = useState(false);
  const [showAudit, setShowAudit] = useState(false);

  useEffect(() => {
    if (!transactionModalOpen) return;
    setFormError(null);
    setConfirmProtectedEdit(false);
    setShowAudit(false);

    if (editingTransaction) {
      setForm({
        data: editingTransaction.data,
        descricao: editingTransaction.descricao,
        vulgo: editingTransaction.vulgo,
        valor: editingTransaction.valor.toFixed(2).replace('.', ','),
        tipo: editingTransaction.tipo,
        categoriaId: editingTransaction.categoriaId || '',
        observacao: editingTransaction.observacao,
        formaPagamento: editingTransaction.formaPagamento || 'outros',
        contaId: editingTransaction.contaId || '',
        status: editingTransaction.status || 'confirmado',
      });
    } else {
      const firstActiveAccount = accounts.find((a) => a.ativa);
      setForm({
        ...getInitialForm(),
        contaId: firstActiveAccount ? firstActiveAccount.id : '',
      });
    }
  }, [transactionModalOpen, editingTransaction, accounts]);

  const selectableCategories = useMemo(
    () =>
      categories
        .filter(
          (c) =>
            c.tipo === form.tipo &&
            (c.ativa || (editingTransaction && c.id === editingTransaction.categoriaId))
        )
        .sort(
          (a, b) =>
            a.codigoContabil.localeCompare(b.codigoContabil) || a.nome.localeCompare(b.nome)
        ),
    [categories, form.tipo, editingTransaction]
  );

  const selectableAccounts = useMemo(
    () =>
      accounts
        .filter(
          (a) => a.ativa || (editingTransaction && a.id === editingTransaction.contaId)
        )
        .sort((a, b) => a.nome.localeCompare(b.nome)),
    [accounts, editingTransaction]
  );

  const isEditingConfirmed = Boolean(
    editingTransaction && editingTransaction.status === 'confirmado'
  );

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!form.data || !isValidCalendarDate(form.data)) {
      setFormError('Informe uma data válida no formato AAAA-MM-DD.');
      return;
    }

    const trimmedDesc = form.descricao.trim();
    if (!trimmedDesc) {
      setFormError('A descrição do lançamento é obrigatória.');
      return;
    }
    if (trimmedDesc.length > 300) {
      setFormError('A descrição deve ter no máximo 300 caracteres.');
      return;
    }

    const parsedValue = parseBrazilianAmount(form.valor);
    if (!Number.isFinite(parsedValue) || parsedValue <= 0) {
      setFormError('Informe um valor financeiro válido maior que R$ 0,00.');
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

    if (isEditingConfirmed && !confirmProtectedEdit) {
      setFormError(
        'Confirme a caixa de verificação de segurança para alterar um lançamento já confirmado.'
      );
      return;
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
          { allowConfirmedEdit: !isEditingConfirmed || confirmProtectedEdit }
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
        err instanceof Error ? err.message : 'Não foi possível salvar o lançamento.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      open={transactionModalOpen}
      onClose={isSubmitting ? () => {} : closeTransactionModal}
      title={editingTransaction ? 'Editar Lançamento Financeiro' : 'Adicionar Lançamento'}
      description={
        editingTransaction
          ? 'Revise ou corrija os dados do lançamento. A origem original e o histórico de alterações são preservados.'
          : 'Cadastre uma receita ou despesa manualmente. Campos marcados com * são obrigatórios.'
      }
      maxWidthClass="max-w-2xl"
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {editingTransaction && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                Origem:{' '}
                <strong className="font-semibold text-slate-900">
                  {editingTransaction.origem === 'manual' ? 'Manual' : 'Importação'}
                </strong>
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-[11px] text-slate-500">
                ID: {editingTransaction.id.slice(0, 18)}
              </span>
            </div>

            {editingTransaction.historicoAlteracoes &&
              editingTransaction.historicoAlteracoes.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAudit((prev) => !prev)}
                  className="inline-flex items-center gap-1 font-medium text-[#0B1F3A] hover:underline"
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
          <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs">
            <p className="font-semibold text-slate-800">Histórico de alterações</p>
            <ul className="mt-2 divide-y divide-slate-100">
              {[...editingTransaction.historicoAlteracoes].reverse().map((entry, idx) => (
                <li key={`${entry.alteradoEm}_${idx}`} className="py-1.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="tabular-nums-mono">
                      {formatDateTime(entry.alteradoEm)}
                    </span>
                    {entry.usuarioEmail && <span>{entry.usuarioEmail}</span>}
                  </div>
                  <p className="mt-0.5 text-slate-700">{entry.resumo}</p>
                </li>
              ))}
            </ul>
          </div>
        )}

        {isEditingConfirmed && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-900">
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" strokeWidth={1.75} />
              <div className="space-y-2">
                <p className="font-medium">
                  Este lançamento já está com status Confirmado e possui proteção contra modificações acidentais.
                </p>
                <label className="flex cursor-pointer items-center gap-2 font-medium text-amber-950">
                  <input
                    type="checkbox"
                    checked={confirmProtectedEdit}
                    onChange={(e) => setConfirmProtectedEdit(e.target.checked)}
                    className="h-4 w-4 rounded border-amber-400 text-[#0B1F3A] focus:ring-[#0B1F3A]"
                  />
                  Confirmo que desejo alterar este lançamento confirmado e registrar no histórico
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Linha 1: Data, Tipo, Status */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="tx-data" className="block text-xs font-medium text-slate-700">
              Data <span className="text-red-700">*</span>
            </label>
            <input
              id="tx-data"
              type="date"
              required
              value={form.data}
              onChange={(e) => setForm((prev) => ({ ...prev, data: e.target.value }))}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums-mono focus:border-[#0B1F3A] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="tx-tipo" className="block text-xs font-medium text-slate-700">
              Tipo <span className="text-red-700">*</span>
            </label>
            <select
              id="tx-tipo"
              required
              value={form.tipo}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  tipo: e.target.value as TransactionType,
                  categoriaId: '',
                }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
            >
              <option value="receita">Receita</option>
              <option value="despesa">Despesa</option>
            </select>
          </div>

          <div>
            <label htmlFor="tx-status" className="block text-xs font-medium text-slate-700">
              Status <span className="text-red-700">*</span>
            </label>
            <select
              id="tx-status"
              required
              value={form.status}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, status: e.target.value as TransactionStatus }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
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

        {/* Linha 2: Descrição */}
        <div>
          <label htmlFor="tx-descricao" className="block text-xs font-medium text-slate-700">
            Descrição <span className="text-red-700">*</span>
          </label>
          <input
            id="tx-descricao"
            type="text"
            required
            maxLength={300}
            value={form.descricao}
            onChange={(e) => setForm((prev) => ({ ...prev, descricao: e.target.value }))}
            placeholder="Identificação original da movimentação (ex.: Pagamento NF 1042 - Energia)"
            className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none"
          />
        </div>

        {/* Linha 3: Vulgo e Valor */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="tx-vulgo" className="block text-xs font-medium text-slate-700">
              Vulgo
            </label>
            <input
              id="tx-vulgo"
              type="text"
              maxLength={120}
              value={form.vulgo}
              onChange={(e) => setForm((prev) => ({ ...prev, vulgo: e.target.value }))}
              placeholder="Nome curto para facilitar busca (ex.: Energia Escritório)"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="tx-valor" className="block text-xs font-medium text-slate-700">
              Valor (R$) <span className="text-red-700">*</span>
            </label>
            <input
              id="tx-valor"
              type="text"
              inputMode="decimal"
              required
              value={form.valor}
              onChange={(e) => setForm((prev) => ({ ...prev, valor: e.target.value }))}
              placeholder="0,00"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums-mono placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none"
            />
          </div>
        </div>

        {/* Linha 4: Categoria e Forma de pagamento */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="tx-categoria" className="block text-xs font-medium text-slate-700">
              Categoria ({form.tipo === 'receita' ? 'Receitas' : 'Despesas'})
            </label>
            <select
              id="tx-categoria"
              value={form.categoriaId}
              onChange={(e) => setForm((prev) => ({ ...prev, categoriaId: e.target.value }))}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
            >
              <option value="">Sem categoria definida</option>
              {selectableCategories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.codigoContabil ? `${cat.codigoContabil} — ${cat.nome}` : cat.nome}
                </option>
              ))}
            </select>
            {selectableCategories.length === 0 && (
              <p className="mt-1 text-[11px] text-slate-500">
                Nenhuma categoria de {form.tipo} ativa.{' '}
                <button
                  type="button"
                  onClick={() => {
                    closeTransactionModal();
                    setActiveRoute('categorias');
                  }}
                  className="font-medium text-[#0B1F3A] hover:underline"
                >
                  Cadastrar categoria
                </button>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="tx-pagamento" className="block text-xs font-medium text-slate-700">
              Forma de pagamento <span className="text-red-700">*</span>
            </label>
            <select
              id="tx-pagamento"
              required
              value={form.formaPagamento}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  formaPagamento: e.target.value as PaymentMethod,
                }))
              }
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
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

        {/* Linha 5: Conta financeira */}
        <div>
          <label htmlFor="tx-conta" className="block text-xs font-medium text-slate-700">
            Conta financeira
          </label>
          <select
            id="tx-conta"
            value={form.contaId}
            onChange={(e) => setForm((prev) => ({ ...prev, contaId: e.target.value }))}
            className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
          >
            <option value="">Sem conta vinculada</option>
            {selectableAccounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.instituicao ? `${acc.nome} (${acc.instituicao})` : acc.nome}
              </option>
            ))}
          </select>
          {selectableAccounts.length === 0 && (
            <p className="mt-1 text-[11px] text-slate-500">
              Nenhuma conta bancária ou caixa cadastrado.{' '}
              <button
                type="button"
                onClick={() => {
                  closeTransactionModal();
                  setActiveRoute('categorias');
                }}
                className="font-medium text-[#0B1F3A] hover:underline"
              >
                Gerenciar contas financeiras
              </button>
            </p>
          )}
        </div>

        {/* Linha 6: Observação */}
        <div>
          <label htmlFor="tx-obs" className="block text-xs font-medium text-slate-700">
            Observação
          </label>
          <textarea
            id="tx-obs"
            rows={2}
            maxLength={1000}
            value={form.observacao}
            onChange={(e) => setForm((prev) => ({ ...prev, observacao: e.target.value }))}
            placeholder="Informações adicionais, número de nota fiscal, centro de custo ou detalhes de conciliação"
            className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none"
          />
        </div>

        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" strokeWidth={1.75} />
            <span>{formError}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={closeTransactionModal}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={isSubmitting || (isEditingConfirmed && !confirmProtectedEdit)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0B1F3A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#163156] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
          >
            {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />}
            {editingTransaction ? 'Salvar alterações' : 'Salvar lançamento'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
