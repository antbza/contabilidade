// Endereço (URL) de cada página e dos filtros de Movimentações. Módulo puro.
import type { NavigationRoute } from '../types/accounting';

const ROTAS: NavigationRoute[] = [
  'dashboard',
  'assistente',
  'importacao',
  'movimentacoes',
  'categorias',
  'contrapartes',
  'relatorios',
  'historico',
  'configuracoes',
];

export const caminhoDaRota = (rota: NavigationRoute) => (rota === 'dashboard' ? '/' : `/${rota}`);

export const rotaDoCaminho = (caminho: string): NavigationRoute => {
  const nome = caminho.replace(/^\/+|\/+$/g, '').toLowerCase();
  return ROTAS.find((rota) => rota === nome) ?? 'dashboard';
};

export type VisaoUrl = 'recibos' | 'bobina' | 'tabela';

export interface FiltrosMovimentacoes {
  busca: string;
  de: string;
  ate: string;
  tipo: 'todos' | 'receita' | 'despesa';
  categoria: string;
  conta: string;
  origem: 'todas' | 'manual' | 'extrato';
  status: 'todos' | 'confirmado' | 'pendente';
  parte: string;
  valor: string;
  conciliados: boolean;
  visao: VisaoUrl | '';
}

const dia = (v: string | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const um = <T extends string>(v: string | null, validos: readonly T[], padrao: T): T =>
  validos.find((x) => x === v) ?? padrao;

export function lerFiltros(search: string): FiltrosMovimentacoes {
  const p = new URLSearchParams(search);
  return {
    busca: (p.get('busca') ?? '').slice(0, 200),
    de: dia(p.get('de')),
    ate: dia(p.get('ate')),
    tipo: um(p.get('tipo'), ['todos', 'receita', 'despesa'], 'todos'),
    categoria: (p.get('categoria') ?? 'todas').slice(0, 128),
    conta: (p.get('conta') ?? 'todas').slice(0, 128),
    origem: um(p.get('origem'), ['todas', 'manual', 'extrato'], 'todas'),
    status: um(p.get('status'), ['todos', 'confirmado', 'pendente'], 'todos'),
    parte: (p.get('parte') ?? '').slice(0, 200),
    valor: (p.get('valor') ?? '').slice(0, 60),
    conciliados: p.get('conciliados') === '1',
    visao: um(p.get('visao'), ['recibos', 'bobina', 'tabela', ''], ''),
  };
}

/** Só o que difere do padrão entra no endereço. Devolve "" ou "?a=b&c=d". */
export function escreverFiltros(f: FiltrosMovimentacoes): string {
  const p = new URLSearchParams();
  const pôr = (chave: string, valor: string, padrao = '') => {
    if (valor.trim() && valor !== padrao) p.set(chave, valor);
  };
  pôr('busca', f.busca);
  pôr('de', f.de);
  pôr('ate', f.ate);
  pôr('tipo', f.tipo, 'todos');
  pôr('categoria', f.categoria, 'todas');
  pôr('conta', f.conta, 'todas');
  pôr('origem', f.origem, 'todas');
  pôr('status', f.status, 'todos');
  pôr('parte', f.parte);
  pôr('valor', f.valor);
  if (f.conciliados) p.set('conciliados', '1');
  pôr('visao', f.visao);
  const texto = p.toString();
  return texto ? `?${texto}` : '';
}
