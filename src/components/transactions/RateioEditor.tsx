import { Plus, Trash2 } from 'lucide-react';
import { useAccounting } from '../../context/AccountingContext';
import { categoriaPadrao, ladoDaContraparte, preencherLado } from '../../domain/contrapartes';
import { centavos, restanteCentavos } from '../../domain/rateio';
import type { Leitura } from '../../services/leitor';
import type { Anexo } from '../../services/vinculos';
import type { DetalhesPagamento, TransactionType } from '../../types/accounting';
import { formatCurrency, parseBrazilianAmount } from '../../utils/formatters';
import { CategoryCombobox } from '../categories/CategoryCombobox';
import { BotaoArquivo, ComprovanteAnexado, DetalhesFields } from './Comprovante';
import { ContraparteField } from './ContraparteField';
import { BUTTON, FIELD } from './styles';

export interface ParteForm {
  id: string;
  descricao: string;
  valor: string;
  categoriaId: string | null;
  data: string;
  observacao: string;
  comprovanteId: string | null;
  detalhes: DetalhesPagamento;
  contraparteId?: string | null;
}

export const valorDaParte = (parte: ParteForm) => {
  const valor = parseBrazilianAmount(parte.valor);
  return Number.isFinite(valor) ? valor : 0;
};

interface Props {
  tipo: TransactionType;
  total: number;
  partes: ParteForm[];
  anexos: Map<string, Anexo>;
  disabled: boolean;
  busy: boolean;
  novaParte: () => ParteForm;
  /** Atualização funcional: a leitura é demorada e o usuário pode editar enquanto isso. */
  onChange: (mudar: (partes: ParteForm[]) => ParteForm[]) => void;
  onFiles: (files: File[], aplicar: (leitura: Leitura) => void) => void;
}

export function RateioEditor({
  tipo,
  total,
  partes,
  anexos,
  disabled,
  busy,
  novaParte,
  onChange,
  onFiles,
}: Props) {
  const { categories } = useAccounting();
  const resto = restanteCentavos(total, partes.map((p) => ({ valor: valorDaParte(p) })));
  const update = (
    id: string,
    patch: Partial<ParteForm> | ((atual: ParteForm) => Partial<ParteForm>)
  ) =>
    onChange((lista) =>
      lista.map((p) =>
        p.id === id ? { ...p, ...(typeof patch === 'function' ? patch(p) : patch) } : p
      )
    );

  const addFromFiles = (files: File[]) =>
    onFiles(files, ({ anexo, dados }) => {
      const base = novaParte();
      onChange((lista) => [
        ...lista,
        {
          ...base,
          descricao: dados.descricao || dados.detalhes.recebedorNome || '',
          valor: dados.valor ? dados.valor.toFixed(2).replace('.', ',') : '',
          data: dados.data ?? base.data,
          detalhes: dados.detalhes,
          comprovanteId: anexo.hash,
        },
      ]);
    });

  return (
    <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <legend className="px-1 text-xs font-semibold">Rateio (vários destinos)</legend>
      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        Detalha para onde o valor foi depois. Não cria lançamentos nem altera totais ou saldo.
      </p>

      {partes.map((parte, index) => (
        <div
          key={parte.id}
          className="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-800"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <label className="block text-xs font-medium sm:col-span-2">
              Destino / descrição da parte {index + 1}
              <input
                type="text"
                maxLength={300}
                disabled={disabled}
                value={parte.descricao}
                onChange={(e) => update(parte.id, { descricao: e.target.value })}
                className={FIELD}
              />
            </label>
            <label className="block text-xs font-medium">
              Valor (R$)
              <input
                type="text"
                inputMode="decimal"
                disabled={disabled}
                value={parte.valor}
                onChange={(e) => update(parte.id, { valor: e.target.value })}
                className={`${FIELD} tabular-nums-mono`}
              />
            </label>
            <label className="block text-xs font-medium">
              Data
              <input
                type="date"
                disabled={disabled}
                value={parte.data}
                onChange={(e) => update(parte.id, { data: e.target.value })}
                className={FIELD}
              />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <ContraparteField
              label={tipo === 'despesa' ? 'Destinatário' : 'Remetente'}
              value={parte.contraparteId}
              disabled={disabled}
              comVulgo
              onSelect={(c) =>
                update(parte.id, {
                  contraparteId: c?.id ?? null,
                  detalhes: c
                    ? preencherLado(parte.detalhes, ladoDaContraparte(tipo), c)
                    : parte.detalhes,
                  descricao: parte.descricao || c?.nome || '',
                  categoriaId:
                    parte.categoriaId ?? categoriaPadrao(c ?? undefined, tipo, categories),
                })
              }
            />
            <label className="block text-xs font-medium">
              Categoria
              <CategoryCombobox
                tipo={tipo}
                value={parte.categoriaId ?? ''}
                disabled={disabled}
                emptyLabel="Sem categoria definida"
                onSelect={(c) => update(parte.id, { categoriaId: c?.id ?? null })}
                className={FIELD}
              />
            </label>
          </div>
          <label className="block text-xs font-medium">
            Observação
            <input
              type="text"
              maxLength={500}
              disabled={disabled}
              value={parte.observacao}
              onChange={(e) => update(parte.id, { observacao: e.target.value })}
              className={FIELD}
            />
          </label>
          <DetalhesFields
            tipo={tipo}
            contraparteId={parte.contraparteId}
            onContraparte={(c, detalhes) =>
              update(parte.id, {
                detalhes,
                contraparteId: c?.id ?? null,
                descricao: parte.descricao || c?.nome || '',
                categoriaId: parte.categoriaId ?? categoriaPadrao(c ?? undefined, tipo, categories),
              })
            }
            value={parte.detalhes}
            disabled={disabled}
            onChange={(detalhes) => update(parte.id, { detalhes })}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {parte.comprovanteId ? (
              <ComprovanteAnexado
                id={parte.comprovanteId}
                anexo={anexos.get(parte.comprovanteId)}
                disabled={disabled}
                onRemove={() => update(parte.id, { comprovanteId: null })}
              />
            ) : (
              <BotaoArquivo
                label="Anexar comprovante"
                busy={busy}
                disabled={disabled}
                onFiles={(files) =>
                  onFiles(files, ({ anexo, dados }) =>
                    update(parte.id, (atual) => ({
                      comprovanteId: anexo.hash,
                      detalhes: { ...dados.detalhes, ...atual.detalhes },
                      valor:
                        atual.valor || (dados.valor?.toFixed(2).replace('.', ',') ?? ''),
                      data: dados.data ?? atual.data,
                      descricao:
                        atual.descricao ||
                        dados.descricao ||
                        dados.detalhes.recebedorNome ||
                        '',
                    }))
                  )
                }
              />
            )}
            <button
              type="button"
              className={BUTTON}
              disabled={disabled}
              onClick={() => onChange((lista) => lista.filter((p) => p.id !== parte.id))}
            >
              <Trash2 className="h-3.5 w-3.5" /> Excluir parte
            </button>
          </div>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={BUTTON}
          disabled={disabled}
          onClick={() => onChange((lista) => [...lista, novaParte()])}
        >
          <Plus className="h-3.5 w-3.5" /> Adicionar parte
        </button>
        <BotaoArquivo
          label="Adicionar a partir de comprovantes"
          multiple
          busy={busy}
          disabled={disabled}
          onFiles={addFromFiles}
        />
        {partes.length > 0 && (
          <span
            role={resto < 0 ? 'alert' : 'status'}
            className={`ml-auto text-xs font-semibold tabular-nums-mono ${
              resto < 0 ? 'text-red-700 dark:text-red-400' : ''
            }`}
          >
            {resto < 0
              ? `Partes excedem o valor em ${formatCurrency(-resto / 100)}`
              : `Restante não detalhado: ${formatCurrency(resto / 100)} de ${formatCurrency(
                  centavos(total) / 100
                )}`}
          </span>
        )}
      </div>
    </fieldset>
  );
}
