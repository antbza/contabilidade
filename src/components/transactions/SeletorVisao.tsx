import { Receipt, ScrollText, Table2 } from 'lucide-react';
import type { Visao } from './ReceiptViews';

const OPCOES = [
  { id: 'recibos', label: 'Recibos', icon: Receipt },
  { id: 'bobina', label: 'Bobina por dia', icon: ScrollText },
  { id: 'tabela', label: 'Tabela', icon: Table2 },
] as const;

export function lerVisaoSalva(): Visao {
  const salva = localStorage.getItem('visaoMovimentacoes');
  return salva === 'bobina' || salva === 'tabela' ? salva : 'recibos';
}

export function salvarVisao(visao: Visao) {
  localStorage.setItem('visaoMovimentacoes', visao);
}

/** Escolha entre recibos, bobina e tabela, só com ícones. */
export function SeletorVisao({
  visao,
  onChange,
}: {
  visao: Visao;
  onChange: (visao: Visao) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Tipo de visualização"
      className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 p-0.5 dark:border-slate-700"
    >
      {OPCOES.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-label={label}
          title={label}
          aria-pressed={visao === id}
          onClick={() => onChange(id)}
          className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
            visao === id
              ? 'bg-brand text-on-brand'
              : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
          }`}
        >
          <Icon className="h-4 w-4" strokeWidth={1.75} />
        </button>
      ))}
    </div>
  );
}
