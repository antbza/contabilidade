import { useMemo, useState } from 'react';
import { FimDaLista, useRolagemInfinita } from '../hooks/useRolagemInfinita';
import { Select } from '../components/ui/Select';
import { CategoryCombobox } from '../components/categories/CategoryCombobox';
import { BUTTON, FIELD } from '../components/transactions/styles';
import { Modal } from '../components/ui/Modal';
import { useAccounting } from '../context/AccountingContext';
import { chaveNome, nomeExibido } from '../domain/contrapartes';
import { fatias } from '../domain/rateio';
import type { Contraparte, Transaction } from '../types/accounting';
import { formatCurrency, formatDate, formatUserFriendlyError } from '../utils/formatters';

interface Movimento {
  tx: Transaction;
  centavos: number;
}

export function ContrapartesPage() {
  const { contrapartes, transactions, podeEscrever } = useAccounting();
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const movements = useMemo(() => {
    const map = new Map<string, Movimento[]>();
    for (const tx of transactions) {
      const own = new Map<string, number>();
      for (const f of fatias(tx)) {
        if (f.contraparteId) own.set(f.contraparteId, (own.get(f.contraparteId) ?? 0) + f.centavos);
      }
      for (const [id, centavos] of own) map.set(id, [...(map.get(id) ?? []), { tx, centavos }]);
    }
    return map;
  }, [transactions]);

  const total = (id: string, tipo: Transaction['tipo']) =>
    (movements.get(id) ?? [])
      .filter((m) => m.tx.tipo === tipo)
      .reduce((sum, m) => sum + m.centavos, 0) / 100;

  const needle = chaveNome(search);
  const list = contrapartes
    .filter((c) =>
      [c.nome, c.vulgo ?? '', ...c.nomesAlternativos, c.documento, c.instituicao].some((v) =>
        chaveNome(v).includes(needle)
      )
    )
    .sort((a, b) => a.nome.localeCompare(b.nome));
  const open = contrapartes.find((c) => c.id === openId);
  const rolagemLista = useRolagemInfinita(list.length, search, 80);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Remetentes e destinos
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Quem paga e quem recebe. Cadastros parecidos não são unidos sozinhos: use Mesclar.
        </p>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <input
          type="search"
          aria-label="Buscar remetente ou destino"
          placeholder="Buscar por nome, vulgo, CPF/CNPJ ou instituição"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${FIELD} sm:max-w-sm`}
        />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs text-slate-700 dark:text-slate-300">
            <thead className="text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2 font-medium">Nome</th>
                <th className="py-2 font-medium">Vulgo</th>
                <th className="py-2 font-medium">CPF/CNPJ</th>
                <th className="py-2 font-medium">Instituição</th>
                <th className="py-2 text-right font-medium">Recebido de</th>
                <th className="py-2 text-right font-medium">Enviado para</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {list.slice(0, rolagemLista.visiveis).map((c) => (
                <tr key={c.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="py-2 font-medium">
                    {c.nome}
                    {!c.ativo && <span className="text-slate-500"> (inativo)</span>}
                  </td>
                  <td className="py-2">{c.vulgo || '—'}</td>
                  <td className="py-2">{c.documento || '—'}</td>
                  <td className="py-2">{c.instituicao || '—'}</td>
                  <td className="py-2 text-right tabular-nums-mono">
                    {formatCurrency(total(c.id, 'receita'))}
                  </td>
                  <td className="py-2 text-right tabular-nums-mono">
                    {formatCurrency(total(c.id, 'despesa'))}
                  </td>
                  <td className="py-2 text-right">
                    <button type="button" className={BUTTON} onClick={() => setOpenId(c.id)}>
                      Abrir
                    </button>
                  </td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    Nenhum cadastro encontrado.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <FimDaLista rolagem={rolagemLista} />
        </div>
      </div>
      {open && (
        <Detalhe
          key={open.id}
          contraparte={open}
          movimentos={movements.get(open.id) ?? []}
          readOnly={!podeEscrever}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

function Detalhe({
  contraparte,
  movimentos,
  readOnly,
  onClose,
}: {
  contraparte: Contraparte;
  movimentos: Movimento[];
  readOnly: boolean;
  onClose: () => void;
}) {
  const { contrapartes, categories, salvarContraparte, mesclarContrapartes } = useAccounting();
  const [form, setForm] = useState(contraparte);
  const [aliases, setAliases] = useState(contraparte.nomesAlternativos.join('\n'));
  const [target, setTarget] = useState('');
  const ordenados = useMemo(
    () => [...movimentos].sort((a, b) => b.tx.data.localeCompare(a.tx.data)),
    [movimentos]
  );
  const rolagemMov = useRolagemInfinita(ordenados.length, contraparte.id, 40);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const category = categories.find((c) => c.id === form.categoriaPadraoId);
  const [categoryType, setCategoryType] = useState(category?.tipo ?? 'despesa');

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onClose();
    } catch (err) {
      setError(formatUserFriendlyError(err, 'Não foi possível salvar.'));
      setBusy(false);
    }
  };

  const text = (campo: 'nome' | 'vulgo' | 'documento' | 'instituicao' | 'observacao', label: string, max: number) => (
    <label className="block text-xs font-medium">
      {label}
      <input
        type="text"
        maxLength={max}
        disabled={readOnly || busy}
        value={form[campo] ?? ''}
        onChange={(e) => setForm({ ...form, [campo]: e.target.value })}
        className={FIELD}
      />
    </label>
  );

  return (
    <Modal open onClose={onClose} title={nomeExibido(contraparte)} maxWidthClass="max-w-2xl">
      <div className="space-y-3 text-slate-800 dark:text-slate-200">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {text('nome', 'Nome', 160)}
          {text('vulgo', 'Vulgo', 120)}
          {text('documento', 'CPF/CNPJ', 24)}
          {text('instituicao', 'Instituição', 120)}
          {text('observacao', 'Observação', 1000)}
        </div>
        <label className="block text-xs font-medium">
          Nomes alternativos (um por linha, como aparecem no extrato)
          <textarea
            rows={3}
            disabled={readOnly || busy}
            value={aliases}
            onChange={(e) => setAliases(e.target.value)}
            className={`${FIELD} h-auto py-2`}
          />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium">
            Tipo da categoria padrão
            <Select
              disabled={readOnly || busy}
              value={categoryType}
              onChange={(e) => {
                setCategoryType(e.target.value as 'receita' | 'despesa');
                setForm({ ...form, categoriaPadraoId: null });
              }}
              className={FIELD}
            >
              <option value="despesa">Despesa</option>
              <option value="receita">Receita</option>
            </Select>
          </label>
          <label className="block text-xs font-medium">
            Categoria padrão
            <CategoryCombobox
              tipo={categoryType}
              value={form.categoriaPadraoId ?? ''}
              disabled={readOnly || busy}
              emptyLabel="Nenhuma"
              onSelect={(c) => setForm({ ...form, categoriaPadraoId: c?.id ?? null })}
              className={FIELD}
            />
          </label>
        </div>
        <label className="inline-flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            disabled={readOnly || busy}
            checked={form.ativo}
            onChange={(e) => setForm({ ...form, ativo: e.target.checked })}
          />
          Ativo (aparece nas buscas do formulário)
        </label>
        {error && <p role="alert" className="text-xs text-red-700 dark:text-red-400">{error}</p>}
        {!readOnly && (
          <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-end gap-2">
              <label className="block text-xs font-medium">
                Mesclar este cadastro em
                <Select value={target} onChange={(e) => setTarget(e.target.value)} className={FIELD}>
                  <option value="">Escolha...</option>
                  {contrapartes
                    .filter((c) => c.id !== contraparte.id)
                    .sort((a, b) => a.nome.localeCompare(b.nome))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nome}
                      </option>
                    ))}
                </Select>
              </label>
              <button
                type="button"
                disabled={!target || busy}
                className={BUTTON}
                onClick={() => {
                  if (window.confirm('Mesclar os cadastros? Não há como separar depois.')) {
                    void run(() => mesclarContrapartes(contraparte.id, target));
                  }
                }}
              >
                Mesclar
              </button>
            </div>
            <button
              type="button"
              disabled={busy}
              className={BUTTON}
              onClick={() =>
                void run(() =>
                  salvarContraparte({
                    ...form,
                    nomesAlternativos: aliases.split('\n').map((v) => v.trim()).filter(Boolean),
                  })
                )
              }
            >
              Salvar
            </button>
          </div>
        )}
        <h3 className="text-sm font-semibold">Movimentações ({movimentos.length})</h3>
        <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-slate-800">
          {ordenados
            .slice(0, rolagemMov.visiveis)
            .map(({ tx, centavos }) => (
              <li key={tx.id} className="flex justify-between gap-3 py-1.5">
                <span>
                  {formatDate(tx.data)} · {tx.descricao}
                </span>
                <span className="whitespace-nowrap tabular-nums-mono">
                  {tx.tipo === 'despesa' ? '- ' : '+ '}
                  {formatCurrency(centavos / 100)}
                </span>
              </li>
            ))}
          <li>
            <FimDaLista rolagem={rolagemMov} />
          </li>
        </ul>
      </div>
    </Modal>
  );
}
