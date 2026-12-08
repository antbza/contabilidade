import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { useAuth } from '../../context/AuthContext';
import type { Category, TransactionType } from '../../types/accounting';
import {
  CATEGORY_NAME_MAX,
  categoryNameKey,
  searchCategories,
} from '../../utils/categorySearch';
import { formatUserFriendlyError } from '../../utils/formatters';

/** Evita gravar duas vezes o mesmo nome (cliques repetidos ou duas linhas da revisão). */
const pending = new Map<string, Promise<Category>>();

type Option =
  | { kind: 'none' }
  | { kind: 'category'; category: Category }
  | { kind: 'suggestion'; name: string }
  | { kind: 'create'; name: string };

interface CategoryComboboxProps {
  tipo: TransactionType;
  /** Id da categoria escolhida; vazio quando não há. */
  value: string;
  onSelect: (category: Category | null) => void;
  emptyLabel: string;
  id?: string;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  /** Nomes que só serão cadastrados ao salvar (revisão de importação). */
  suggestedNames?: string[];
  suggestedValue?: string;
  onSelectSuggestion?: (name: string) => void;
  onBusyChange?: (busy: boolean) => void;
}

export function CategoryCombobox({
  tipo,
  value,
  onSelect,
  emptyLabel,
  id,
  ariaLabel,
  disabled,
  className = '',
  suggestedNames,
  suggestedValue = '',
  onSelectSuggestion,
  onBusyChange,
}: CategoryComboboxProps) {
  const { categories, createCategory } = useAccounting();
  const { role } = useAuth();
  const canCreate = role === 'administrador' || role === 'operador';

  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const currentType = useRef(tipo);
  currentType.current = tipo;

  const [open, setOpen] = useState(false);
  /** null = o usuário ainda não digitou; mostra a escolha atual e a lista inteira. */
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<React.CSSProperties>({});

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const selected = categories.find((category) => category.id === value);
  const selectedText = selected?.nome ?? suggestedValue;
  const result = searchCategories(categories, tipo, query ?? '', suggestedNames);

  const options: Option[] = [
    ...(query?.trim() ? [] : [{ kind: 'none' } as const]),
    ...result.matches.map((category) => ({ kind: 'category', category }) as const),
    ...result.suggestions.map((name) => ({ kind: 'suggestion', name }) as const),
    ...(canCreate && result.newName
      ? [{ kind: 'create', name: result.newName } as const]
      : []),
  ];
  const activeIndex = Math.min(active, options.length - 1);

  // Posição fixa para a lista não ser cortada pelo modal nem pela tabela com rolagem.
  const place = useCallback(() => {
    const rect = inputRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(Math.max(rect.width, 240), window.innerWidth - 16);
    const above = window.innerHeight - rect.bottom < 260 && rect.top > 260;
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      width,
      ...(above ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  useEffect(() => {
    if (open) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex, listId]);

  const show = () => {
    if (disabled) return;
    setOpen(true);
    setActive(0);
  };

  const close = () => {
    setOpen(false);
    setQuery(null);
  };

  const create = async (name: string) => {
    const key = `${tipo}:${categoryNameKey(name)}`;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      let request = pending.get(key);
      if (!request) {
        request = createCategory({
          nome: name,
          tipo,
          codigoContabil: '',
          descricao: '',
          ativa: true,
        }).finally(() => pending.delete(key));
        pending.set(key, request);
      }
      const category = await request;
      if (mounted.current && currentType.current === category.tipo) {
        onSelect(category);
        close();
      }
    } catch (err) {
      if (mounted.current) {
        setError(formatUserFriendlyError(err, 'Não foi possível criar a categoria.'));
      }
    } finally {
      if (mounted.current) setBusy(false);
      onBusyChange?.(false);
    }
  };

  const choose = (option: Option) => {
    if (busy) return;
    if (option.kind === 'create') {
      void create(option.name);
      return;
    }
    setError(null);
    if (option.kind === 'category') onSelect(option.category);
    else if (option.kind === 'suggestion') onSelectSuggestion?.(option.name);
    else onSelect(null);
    close();
  };

  const handleBlur = () => {
    if (!busy && query !== null) {
      // Campo apagado deixa sem categoria; nome igual ao cadastrado é selecionado.
      if (!query.trim()) onSelect(null);
      else if (result.exact?.ativa) onSelect(result.exact);
    }
    close();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return show();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((activeIndex + step + options.length) % Math.max(options.length, 1));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      if (options[activeIndex]) choose(options[activeIndex]);
    } else if (event.key === 'Escape' && open) {
      // não deixa o Esc fechar também o modal
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  const label = (option: Option) => {
    if (option.kind === 'none') return emptyLabel;
    if (option.kind === 'create') return busy ? 'Criando categoria...' : `Criar "${option.name}"`;
    if (option.kind === 'suggestion') return `${option.name} (sugestão, cria ao salvar)`;
    const { codigoContabil, nome } = option.category;
    return codigoContabil ? `${codigoContabil} — ${nome}` : nome;
  };

  return (
    <div>
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && options.length ? `${listId}-${activeIndex}` : undefined}
        aria-busy={busy}
        autoComplete="off"
        maxLength={CATEGORY_NAME_MAX}
        disabled={disabled}
        placeholder={emptyLabel}
        value={query ?? selectedText}
        onChange={(event) => {
          setQuery(event.target.value);
          setError(null);
          setOpen(true);
          setActive(0);
        }}
        onFocus={(event) => {
          event.target.select();
          show();
        }}
        onClick={show}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className={className}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Categorias"
          style={position}
          // mantém o foco no campo ao clicar ou rolar a lista
          onMouseDown={(event) => event.preventDefault()}
          className="fixed z-[60] max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-left text-sm font-normal shadow-lg dark:border-slate-700 dark:bg-slate-800"
        >
          {options.map((option, index) => (
            <li
              key={`${option.kind}-${index}`}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              onClick={() => choose(option)}
              onMouseEnter={() => setActive(index)}
              className={`cursor-pointer px-3 py-2 break-words ${
                index === activeIndex ? 'bg-brand-soft' : ''
              } ${
                option.kind === 'create'
                  ? 'font-medium text-brand'
                  : option.kind === 'category'
                    ? 'text-slate-900 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {label(option)}
            </li>
          ))}
          {result.exact && !result.exact.ativa && (
            <li role="presentation" className="px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              "{result.exact.nome}" está inativa. Reative em Categorias e Contas.
            </li>
          )}
          {!canCreate && options.length === 0 && (
            <li role="presentation" className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">
              Nenhuma categoria encontrada.
            </li>
          )}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-1 max-w-[240px] text-[11px] text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  );
}
