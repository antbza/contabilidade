import { doc, onSnapshot } from 'firebase/firestore';
import { Landmark } from 'lucide-react';
import { useEffect, useState } from 'react';
import { db } from '../../firebase';
import { formatCurrency } from '../../utils/formatters';

interface Saldo {
  valor: number;
  observadoEm: string;
  desatualizado: boolean;
  /** JSON: [[secao, nome, valor], ...] com todas as linhas de saldo do banco. */
  linhas?: string;
}

type Linha = [string, string, string];
const lerLinhas = (saldo: Saldo | null): Linha[] => {
  try {
    const dados: unknown = JSON.parse(saldo?.linhas ?? '[]');
    return Array.isArray(dados) ? (dados as Linha[]) : [];
  } catch {
    return [];
  }
};

const quando = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

/** Saldo informado pelo próprio Bradesco, gravado pelo agente a cada sincronização. */
export function SaldoBancario() {
  const [saldo, setSaldo] = useState<Saldo | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(
    () =>
      onSnapshot(
        doc(db, 'empresa/principal/sincronizacao', 'saldo'),
        (s) => {
          setSaldo((s.data() as Saldo | undefined) ?? null);
          setFalhou(false);
        },
        () => setFalhou(true)
      ),
    []
  );

  // O saldo da conta corrente já vem em `valor`; as aplicações (Invest Fácil etc.) somam ao total.
  const aplicacoes = lerLinhas(saldo).filter(([secao]) => secao === 'aplicacao');
  const aplicado = aplicacoes.reduce((total, [, , valor]) => total + Number(valor), 0);
  const total = saldo ? saldo.valor + aplicado : 0;

  return (
    <div className="bg-white dark:bg-slate-900 p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Saldo atual no Bradesco
        </span>
        <Landmark className="h-4 w-4 text-slate-500 dark:text-slate-400" strokeWidth={1.75} />
      </div>
      <p
        className={`mt-3 text-2xl font-semibold tracking-tight tabular-nums-mono ${
          saldo && total < 0
            ? 'text-red-700 dark:text-red-400'
            : 'text-slate-900 dark:text-slate-100'
        }`}
      >
        {saldo ? formatCurrency(total) : '—'}
      </p>
      {saldo && (
        <ul className="mt-2 space-y-0.5 text-xs text-slate-600 dark:text-slate-300">
          <li className="flex justify-between gap-3">
            <span>Conta corrente</span>
            <span className="tabular-nums-mono">{formatCurrency(saldo.valor)}</span>
          </li>
          {aplicacoes.map(([, nome, valor]) => (
            <li key={nome} className="flex justify-between gap-3">
              <span className="truncate">{nome}</span>
              <span className="tabular-nums-mono">{formatCurrency(Number(valor))}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
        {saldo
          ? `Consultado em ${quando(saldo.observadoEm)}`
          : falhou
            ? 'Não foi possível ler o saldo agora.'
            : 'Aparece após a próxima sincronização.'}
        {saldo?.desatualizado && (
          <span className="block font-medium text-amber-700 dark:text-amber-400">
            Banco indisponível na última consulta: este é o saldo anterior.
          </span>
        )}
      </p>
    </div>
  );
}
