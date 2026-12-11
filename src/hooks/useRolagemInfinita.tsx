import { useEffect, useState } from 'react';

export interface Rolagem {
  /** Quantos itens já podem aparecer. */
  visiveis: number;
  total: number;
  sentinela: (no: Element | null) => void;
}

/**
 * Rolagem infinita: mostra `passo` itens e libera mais quando o fim da lista se aproxima da tela.
 * `chave` volta a lista ao começo (use uma string com a busca e os filtros atuais).
 */
export function useRolagemInfinita(total: number, chave = '', passo = 60): Rolagem {
  const [visiveis, setVisiveis] = useState(passo);
  const [no, setNo] = useState<Element | null>(null);

  useEffect(() => setVisiveis(passo), [chave, passo]);

  useEffect(() => {
    if (!no || visiveis >= total) return;
    const observador = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((e) => e.isIntersecting)) setVisiveis((v) => v + passo);
      },
      { rootMargin: '600px' }
    );
    observador.observe(no);
    return () => observador.disconnect();
  }, [no, visiveis, total, passo]);

  return { visiveis, total, sentinela: setNo };
}

/** Marca o fim da lista; só existe enquanto ainda há o que carregar. */
export function FimDaLista({ rolagem }: { rolagem: Rolagem }) {
  if (rolagem.visiveis >= rolagem.total) return null;
  return (
    <div
      ref={rolagem.sentinela}
      role="status"
      className="py-4 text-center text-xs text-slate-500 dark:text-slate-400"
    >
      Carregando mais…
    </div>
  );
}
