import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Monitor, Printer } from 'lucide-react';
import { useAccounting } from '../../context/AccountingContext';
import type { LinhaImpressa } from '../../domain/impressao';
import { enviarParaImpressora, imprimirNoSistema, type TipoImpressao } from '../../services/impressao';

interface Props {
  tipo: TipoImpressao;
  titulo: string;
  /** Montado só na hora de imprimir. */
  linhas?: () => LinhaImpressa[];
  /** Impressão grande, já dividida no tamanho de cada pedido à impressora. */
  partes?: () => LinhaImpressa[][];
  /** Texto ao lado do ícone. */
  rotulo?: string;
}

/** Acima disto (perto de 1,5 m de papel) a impressora só começa depois de confirmar. */
const BOBINA_LONGA = 300;

const item =
  'flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-normal tracking-normal normal-case whitespace-nowrap text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-700';

export function BotaoImprimir({ tipo, titulo, linhas, partes, rotulo }: Props) {
  const blocos = () => (partes ? partes() : [linhas!()]);
  const { notify } = useAccounting();
  // Posição fixa na tela: assim a rolagem da tabela não corta o menu.
  const [posicao, setPosicao] = useState<CSSProperties | null>(null);
  const aberto = posicao !== null;
  const raiz = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => {
      if (!raiz.current?.contains(e.target as Node)) setPosicao(null);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setPosicao(null);
    const fechar = () => setPosicao(null);
    window.addEventListener('scroll', fechar, true);
    window.addEventListener('resize', fechar);
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('scroll', fechar, true);
      window.removeEventListener('resize', fechar);
      document.removeEventListener('pointerdown', fora);
      document.removeEventListener('keydown', esc);
    };
  }, [aberto]);

  const alternar = (botao: HTMLElement) => {
    if (aberto) return setPosicao(null);
    const r = botao.getBoundingClientRect();
    const acima = window.innerHeight - r.bottom < 90;
    setPosicao({
      right: document.documentElement.clientWidth - r.right,
      ...(acima ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
    });
  };
  const local = () => {
    setPosicao(null);
    const pedidos = blocos();
    const total = pedidos.reduce((soma, p) => soma + p.length, 0);
    const metros = ((total * 5) / 1000).toFixed(1).replace('.', ',');
    if (total > BOBINA_LONGA && !window.confirm(`A impressão usa cerca de ${metros} m de papel. Imprimir?`)) {
      return;
    }
    void (async () => {
      // Um de cada vez, para as partes saírem na ordem.
      for (const [i, parte] of pedidos.entries()) {
        const nome = pedidos.length > 1 ? `${titulo} (${i + 1}/${pedidos.length})` : titulo;
        await enviarParaImpressora(tipo, nome, parte, notify);
      }
    })().catch(() => notify('Não foi possível enviar para a impressora.', 'error'));
  };
  const sistema = () => {
    setPosicao(null);
    imprimirNoSistema(titulo, blocos().flat());
  };

  return (
    <span ref={raiz} className="relative inline-flex shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-label={`Imprimir ${titulo}`}
        title="Imprimir"
        onClick={(e) => alternar(e.currentTarget)}
        className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-medium ${
          rotulo ? 'border border-slate-300 bg-white px-3 dark:border-slate-700 dark:bg-slate-900' : 'w-8'
        } text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100`}
      >
        <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
        {rotulo}
      </button>
      {aberto && (
        <span
          role="menu"
          style={posicao}
          className="fixed z-30 block overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800"
        >
          <button type="button" role="menuitem" className={item} onClick={local}>
            <Printer className="h-3.5 w-3.5" strokeWidth={1.75} />
            Na impressora
          </button>
          <button type="button" role="menuitem" className={item} onClick={sistema}>
            <Monitor className="h-3.5 w-3.5" strokeWidth={1.75} />
            Pelo sistema
          </button>
        </span>
      )}
    </span>
  );
}
