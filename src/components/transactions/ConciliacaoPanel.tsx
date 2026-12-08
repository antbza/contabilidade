// Casos que a conciliação não resolve sozinha: o usuário escolhe.
import { useMemo, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { analisar } from '../../domain/conciliacao';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { BUTTON } from './styles';

export function ConciliacaoPanel() {
  const { allTransactions, vincular, podeEscrever, notify } = useAccounting();
  const [busy, setBusy] = useState(false);
  const { sugestoes } = useMemo(() => analisar(allTransactions), [allTransactions]);
  if (!podeEscrever || sugestoes.length === 0) return null;

  const choose = async (manualId: string, bancoId: string) => {
    setBusy(true);
    try {
      await vincular(manualId, bancoId);
    } catch (error) {
      console.error(error);
      notify('Não foi possível conciliar. Atualize a página e tente de novo.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="rounded-xl border border-amber-300 bg-white p-4 dark:border-amber-800 dark:bg-slate-900">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900 dark:text-slate-100">
        Possíveis duplicidades para conciliar ({sugestoes.length})
      </summary>
      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
        Se o lançamento manual for o mesmo do banco, escolha a movimentação: ele passa a não contar
        nos totais. Nada é apagado.
      </p>
      <ul className="mt-3 space-y-3 text-xs text-slate-700 dark:text-slate-300">
        {sugestoes.map(({ manual, bancos }) => (
          <li key={manual.id} className="border-t border-slate-100 pt-2 dark:border-slate-800">
            <p className="font-medium">
              Manual: {formatDate(manual.data)} · {manual.descricao} ·{' '}
              {formatCurrency(manual.valor)}
            </p>
            <div className="mt-1 flex flex-wrap gap-2">
              {bancos.map((banco) => (
                <button
                  key={banco.id}
                  type="button"
                  disabled={busy}
                  className={BUTTON}
                  onClick={() => void choose(manual.id, banco.id)}
                >
                  É este: {formatDate(banco.data)} · {banco.descricao} · Doc.{' '}
                  {banco.numeroDocumento || '—'}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
