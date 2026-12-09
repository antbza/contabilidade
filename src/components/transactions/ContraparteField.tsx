import { useId, useState } from 'react';
import { useAccounting } from '../../context/AccountingContext';
import { chaveNome } from '../../domain/contrapartes';
import type { Contraparte } from '../../types/accounting';
import { formatUserFriendlyError } from '../../utils/formatters';
import { FIELD } from './styles';

interface Props {
  id?: string;
  label: string;
  value: string | null | undefined;
  disabled?: boolean;
  /** Nome lido do comprovante ou digitado antes, quando ainda não há cadastro ligado. */
  texto?: string;
  /** Mostra o apelido do cadastro escolhido, para ver e editar ali mesmo. */
  comVulgo?: boolean;
  /** null: o usuário deixou sem contraparte. */
  onSelect: (contraparte: Contraparte | null) => void;
}

/** Busca por nome (inclusive os alternativos) e criação na própria lista. */
export function ContraparteField({
  id,
  label,
  value,
  disabled,
  texto,
  comVulgo,
  onSelect,
}: Props) {
  const { contrapartes, criarContraparte, salvarContraparte, podeEscrever } = useAccounting();
  const listId = useId();
  const [query, setQuery] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = contrapartes.find((c) => c.id === value);
  const needle = chaveNome(query ?? '');
  const names = (c: Contraparte) => [c.nome, c.vulgo ?? '', ...c.nomesAlternativos];
  const matches = contrapartes
    .filter((c) => c.ativo && names(c).some((n) => chaveNome(n).includes(needle)))
    .sort((a, b) => a.nome.localeCompare(b.nome))
    .slice(0, 8);
  const exact = contrapartes.some((c) => names(c).some((n) => chaveNome(n) === needle));

  const choose = (contraparte: Contraparte | null) => {
    onSelect(contraparte);
    setQuery(null);
  };
  const create = async () => {
    try {
      choose(await criarContraparte(query!));
    } catch (err) {
      setError(formatUserFriendlyError(err, 'Não foi possível criar.'));
    }
  };

  const salvarVulgo = async (vulgo: string) => {
    if (!selected || vulgo.trim() === (selected.vulgo ?? '')) return;
    try {
      await salvarContraparte({ ...selected, vulgo: vulgo.trim().slice(0, 120) });
      setError(null);
    } catch (err) {
      setError(formatUserFriendlyError(err, 'Não foi possível salvar o vulgo.'));
    }
  };

  const option =
    'block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-700';

  return (
    <div>
      <div className="relative">
      <label htmlFor={id ?? listId} className="block text-xs font-medium">
        {label}
      </label>
      <input
        id={id ?? listId}
        type="text"
        autoComplete="off"
        disabled={disabled}
        maxLength={160}
        placeholder="Buscar ou criar"
        value={query ?? selected?.nome ?? texto ?? ''}
        onFocus={() => setQuery('')}
        onChange={(e) => setQuery(e.target.value)}
        onBlur={() => setQuery(null)}
        onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
        className={FIELD}
      />
      {query !== null && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-800"
        >
          {selected && (
            <button type="button" className={option} onClick={() => choose(null)}>
              Sem remetente/destino
            </button>
          )}
          {matches.map((c) => (
            <button key={c.id} type="button" className={option} onClick={() => choose(c)}>
              {c.nome}
              {c.vulgo && <span className="text-brand"> · {c.vulgo}</span>}
              {c.documento && <span className="text-slate-500"> · {c.documento}</span>}
            </button>
          ))}
          {podeEscrever && needle && !exact && (
            <button type="button" className={`${option} font-medium text-brand`} onClick={create}>
              Criar "{query.trim()}"
            </button>
          )}
        </div>
      )}
      </div>
      {comVulgo && selected && (
        <label className="mt-1.5 block text-xs font-medium">
          Vulgo (salvo no cadastro)
          <input
            key={selected.id}
            type="text"
            maxLength={120}
            disabled={disabled || !podeEscrever}
            defaultValue={selected.vulgo ?? ''}
            placeholder="Como você conhece essa pessoa"
            onBlur={(e) => void salvarVulgo(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              e.currentTarget.blur();
            }}
            className={FIELD}
          />
        </label>
      )}
      {error && <p className="mt-1 text-[11px] text-red-700 dark:text-red-400">{error}</p>}
    </div>
  );
}
