import { Check, ChevronDown } from 'lucide-react';
import {
  Children,
  type CSSProperties,
  type ReactNode,
  type RefObject,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { chaveNome } from '../../domain/contrapartes';

interface Item {
  value: string;
  label: string;
  disabled?: boolean;
}

const LIMITE = 300;

const textOf = (node: ReactNode): string =>
  Children.toArray(node)
    .map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c) : ''))
    .join('');

/** Lê as <option> (inclusive dentro de fragmentos e listas) como no select nativo. */
function lerItens(children: ReactNode): Item[] {
  const itens: Item[] = [];
  const visitar = (nodes: ReactNode) =>
    Children.forEach(nodes, (child) => {
      if (!isValidElement<{ value?: unknown; disabled?: boolean; children?: ReactNode }>(child)) return;
      if (child.type === 'option') {
        const label = textOf(child.props.children);
        itens.push({
          value: child.props.value === undefined ? label : String(child.props.value),
          label,
          disabled: child.props.disabled,
        });
      } else {
        visitar(child.props.children);
      }
    });
  visitar(children);
  return itens;
}

const filtrar = (itens: Item[], busca: string) => {
  const chave = chaveNome(busca);
  return (chave ? itens.filter((i) => chaveNome(i.label).includes(chave)) : itens).slice(0, LIMITE);
};

/** Posição da lista logo abaixo (ou acima, se faltar espaço) do campo, acompanhando a rolagem. */
function useAncora(ancora: RefObject<HTMLElement | null>, aberto: boolean) {
  const [estilo, setEstilo] = useState<CSSProperties>(INICIAL);
  useLayoutEffect(() => {
    if (!aberto) {
      setEstilo(INICIAL);
      return;
    }
    const calcular = () => {
      const caixa = ancora.current?.getBoundingClientRect();
      if (!caixa) return;
      const abaixo = window.innerHeight - caixa.bottom;
      const acima = caixa.top;
      const emCima = abaixo < 260 && acima > abaixo;
      setEstilo({
        position: 'fixed',
        left: Math.min(caixa.left, Math.max(8, window.innerWidth - Math.max(caixa.width, 240) - 8)),
        minWidth: Math.max(caixa.width, 200),
        maxWidth: 'min(28rem, calc(100vw - 16px))',
        ...(emCima
          ? { bottom: window.innerHeight - caixa.top + 4 }
          : { top: caixa.bottom + 4 }),
      });
    };
    calcular();
    window.addEventListener('resize', calcular);
    window.addEventListener('scroll', calcular, true);
    return () => {
      window.removeEventListener('resize', calcular);
      window.removeEventListener('scroll', calcular, true);
    };
  }, [ancora, aberto]);
  return estilo;
}

const INICIAL: CSSProperties = { position: 'fixed', top: 0, left: 0, visibility: 'hidden' };

function Lista({
  itens,
  ativo,
  selecionado,
  onEscolher,
  onAtivar,
  id,
}: {
  itens: Item[];
  ativo: number;
  selecionado?: string;
  onEscolher: (item: Item) => void;
  onAtivar: (indice: number) => void;
  id: string;
}) {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    ref.current?.querySelector('[data-ativo="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [ativo]);
  return (
    <ul ref={ref} id={id} role="listbox" className="max-h-60 overflow-y-auto py-1">
      {itens.length === 0 && (
        <li className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">Nada encontrado</li>
      )}
      {itens.map((item, i) => (
        <li
          key={`${item.value}-${i}`}
          role="option"
          aria-selected={item.value === selecionado}
          aria-disabled={item.disabled}
          data-ativo={i === ativo}
          onMouseEnter={() => onAtivar(i)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => !item.disabled && onEscolher(item)}
          className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-xs ${
            item.disabled
              ? 'cursor-not-allowed text-slate-400 dark:text-slate-600'
              : i === ativo
                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                : 'text-slate-700 dark:text-slate-300'
          }`}
        >
          <span className="min-w-0 truncate">{item.label || '—'}</span>
          {item.value === selecionado && (
            <Check className="h-3.5 w-3.5 shrink-0 text-brand" strokeWidth={2} />
          )}
        </li>
      ))}
    </ul>
  );
}

const PAINEL =
  'z-[60] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900';

interface SelectProps {
  value: string | number;
  onChange?: (e: { target: { value: string } }) => void;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
  /** Aceito por compatibilidade com o select nativo; os valores já vêm preenchidos. */
  required?: boolean;
  id?: string;
  title?: string;
  'aria-label'?: string;
}

/**
 * Seletor no tema do sistema, com busca. Usa as mesmas <option> e o mesmo onChange do select
 * nativo, mas a lista é desenhada pelo app (o select nativo ignora o tema escuro).
 */
export function Select({
  value,
  onChange,
  children,
  className = '',
  disabled,
  required: _required,
  ...rest
}: SelectProps) {
  const itens = lerItens(children);
  const atual = itens.find((i) => i.value === String(value));
  const listId = useId();
  const botao = useRef<HTMLButtonElement>(null);
  const painel = useRef<HTMLDivElement>(null);
  const campoBusca = useRef<HTMLInputElement>(null);
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const [ativo, setAtivo] = useState(0);
  const estilo = useAncora(botao, aberto);
  const visiveis = filtrar(itens, busca);

  const fechar = (devolverFoco = true) => {
    setAberto(false);
    setBusca('');
    if (devolverFoco) botao.current?.focus({ preventScroll: true });
  };
  const escolher = (item: Item) => {
    onChange?.({ target: { value: item.value } });
    fechar();
  };
  const abrir = () => {
    setAtivo(Math.max(0, itens.findIndex((i) => i.value === String(value))));
    setAberto(true);
  };

  const pronto = estilo.visibility !== 'hidden';
  useEffect(() => {
    if (aberto && pronto) campoBusca.current?.focus({ preventScroll: true });
  }, [aberto, pronto]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => {
      const alvo = e.target as Node;
      if (!botao.current?.contains(alvo) && !painel.current?.contains(alvo)) fechar(false);
    };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);

  const teclas = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const passo = e.key === 'ArrowDown' ? 1 : -1;
      setAtivo((a) => Math.min(Math.max(a + passo, 0), Math.max(visiveis.length - 1, 0)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = visiveis[ativo];
      if (item && !item.disabled) escolher(item);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      fechar();
    } else if (e.key === 'Tab') {
      fechar(false);
    }
  };

  return (
    <>
      <button
        ref={botao}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={aberto}
        aria-controls={aberto ? listId : undefined}
        onClick={() => (aberto ? fechar() : abrir())}
        onKeyDown={(e) => {
          if (!aberto && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            abrir();
          }
        }}
        className={`${className} inline-flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60`}
        {...rest}
      >
        <span className="min-w-0 truncate">{atual?.label ?? ''}</span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" strokeWidth={1.75} />
      </button>
      {aberto &&
        createPortal(
          <div ref={painel} style={estilo} className={PAINEL}>
            <input
              ref={campoBusca}
              type="text"
              value={busca}
              onChange={(e) => {
                setBusca(e.target.value);
                setAtivo(0);
              }}
              onKeyDown={teclas}
              placeholder="Buscar…"
              aria-label="Buscar na lista"
              aria-controls={listId}
              className="w-full border-b border-slate-200 bg-transparent px-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus:outline-none dark:border-slate-700 dark:text-slate-100"
            />
            <Lista
              id={listId}
              itens={visiveis}
              ativo={ativo}
              selecionado={String(value)}
              onEscolher={escolher}
              onAtivar={setAtivo}
            />
          </div>,
          document.body
        )}
    </>
  );
}

interface SugestoesProps {
  value: string;
  onChange: (texto: string) => void;
  sugestoes: string[];
  className?: string;
  placeholder?: string;
  'aria-label'?: string;
}

/** Campo de texto livre com sugestões no tema (no lugar do datalist nativo). */
export function CampoComSugestoes({ value, onChange, sugestoes, className = '', ...rest }: SugestoesProps) {
  const listId = useId();
  const campo = useRef<HTMLInputElement>(null);
  const [foco, setFoco] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const itens = filtrar(
    sugestoes.map((s) => ({ value: s, label: s })),
    value
  ).slice(0, 12);
  const aberto = foco && itens.length > 0 && !itens.every((i) => i.value === value);
  const estilo = useAncora(campo, aberto);

  return (
    <>
      <input
        ref={campo}
        type="search"
        autoComplete="off"
        value={value}
        role="combobox"
        aria-expanded={aberto}
        aria-controls={listId}
        onFocus={() => setFoco(true)}
        onBlur={() => setFoco(false)}
        onChange={(e) => {
          onChange(e.target.value);
          setAtivo(0);
        }}
        onKeyDown={(e) => {
          if (!aberto) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const passo = e.key === 'ArrowDown' ? 1 : -1;
            setAtivo((a) => Math.min(Math.max(a + passo, 0), itens.length - 1));
          } else if (e.key === 'Enter' && itens[ativo]) {
            e.preventDefault();
            onChange(itens[ativo].value);
            setFoco(false);
          } else if (e.key === 'Escape') {
            setFoco(false);
          }
        }}
        className={className}
        {...rest}
      />
      {aberto &&
        createPortal(
          <div style={estilo} className={PAINEL}>
            <Lista
              id={listId}
              itens={itens}
              ativo={ativo}
              selecionado={value}
              onEscolher={(item) => {
                onChange(item.value);
                setFoco(false);
              }}
              onAtivar={setAtivo}
            />
          </div>,
          document.body
        )}
    </>
  );
}
