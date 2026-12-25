import { useState } from 'react';
import { Paperclip, Pencil, Trash2 } from 'lucide-react';
import { bobinaGeralImpressa, bobinaImpressa, dividirImpressao, reciboImpresso } from '../../domain/impressao';
import { porDia, porSemana, type Dia, type Semana } from '../../domain/porDia';
import { FimDaLista, useRolagemInfinita } from '../../hooks/useRolagemInfinita';
import { PAYMENT_METHOD_LABELS, type Transaction } from '../../types/accounting';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { BotaoImprimir } from '../print/BotaoImprimir';

export type Visao = 'recibos' | 'bobina' | 'tabela';

const PASSO = { recibos: 60, bobina: 120 };

interface Props {
  visao: 'recibos' | 'bobina';
  lista: Transaction[];
  /** Quanto cada lançamento soma, em centavos (zero se não deve contar). */
  centavos: (tx: Transaction) => number;
  categoria: (tx: Transaction) => string;
  destino: (id: string | null | undefined) => string;
  onEditar: (tx: Transaction) => void;
  onExcluir: (tx: Transaction) => void;
  /** Muda quando a busca ou os filtros mudam, para voltar ao início da lista. */
  chave?: string;
  /** Na bobina, oferece imprimir a lista inteira (o filtro atual) com o somatório no final. */
  imprimirTudo?: boolean;
  /** Agrupa os lançamentos por semana (segunda a domingo), com o resultado de cada uma. */
  semanas?: boolean;
}

const cor = (tipo: Transaction['tipo']) =>
  tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400';
const comSinal = (tx: Transaction) =>
  `${tx.tipo === 'receita' ? '+' : '−'} ${formatCurrency(tx.valor)}`;
const suave = 'text-slate-500 dark:text-slate-400';

function Partes({ tx, destino }: { tx: Transaction; destino: Props['destino'] }) {
  if (!tx.rateio?.length) return null;
  return (
    <ul className="space-y-0.5 text-xs text-slate-700 dark:text-slate-300">
      {tx.rateio.map((p) => (
        <li key={p.id} className="flex justify-between gap-3">
          <span className="truncate">↳ {destino(p.contraparteId) || p.descricao}</span>
          <span className="tabular-nums-mono whitespace-nowrap">{formatCurrency(p.valor)}</span>
        </li>
      ))}
    </ul>
  );
}

type PropsAcoes = { tx: Transaction } & Pick<Props, 'destino' | 'onEditar' | 'onExcluir'>;

export function ImprimirRecibo({ tx, destino }: Pick<PropsAcoes, 'tx' | 'destino'>) {
  return (
    <BotaoImprimir
      tipo="recibo"
      titulo={`Recibo de ${formatDate(tx.data)} - ${formatCurrency(tx.valor)}`}
      linhas={() => reciboImpresso(tx, { destino })}
    />
  );
}

function Acoes({ tx, destino, onEditar, onExcluir }: PropsAcoes) {
  const botao =
    'inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100';
  return (
    <span className="inline-flex shrink-0">
      <ImprimirRecibo tx={tx} destino={destino} />
      <button type="button" className={botao} aria-label={`Editar ${tx.descricao}`} title="Editar" onClick={() => onEditar(tx)}>
        <Pencil className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>
      <button type="button" className={botao} aria-label={`Excluir ${tx.descricao}`} title="Excluir" onClick={() => onExcluir(tx)}>
        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
      </button>
    </span>
  );
}

/** Borda serrilhada de comprovante, na cor do cartão. */
const SERRA =
  "after:absolute after:inset-x-0 after:-bottom-2 after:h-2 after:content-[''] after:[background:linear-gradient(135deg,var(--papel)_50%,transparent_50%)_0_0/16px_8px,linear-gradient(225deg,var(--papel)_50%,transparent_50%)_0_0/16px_8px] [--papel:#ffffff] dark:[--papel:#0f172a]";

function Recibo({ tx, ...p }: { tx: Transaction } & Props) {
  const nome = p.destino(tx.contraparteId) || tx.descricao;
  return (
    <article className={`relative flex flex-col rounded-t-xl bg-white p-4 shadow-xs dark:bg-slate-900 ${SERRA}`}>
      <div className={`flex justify-between gap-2 text-xs ${suave}`}>
        <span>
          {tx.tipo === 'receita' ? 'Recebido' : 'Pago'} · {PAYMENT_METHOD_LABELS[tx.formaPagamento] ?? 'Outros'}
        </span>
        <span className="tabular-nums-mono">
          {formatDate(tx.data)} {tx.detalhes?.horario ?? ''}
        </span>
      </div>
      <p className={`mt-1.5 text-2xl font-semibold tabular-nums-mono ${cor(tx.tipo)}`}>{comSinal(tx)}</p>
      <h3 className="text-sm font-semibold break-words text-slate-900 dark:text-slate-100">{nome}</h3>
      <p className={`min-h-4 text-xs break-words ${suave}`}>
        {[nome.includes(tx.vulgo) ? '' : tx.vulgo, tx.observacao === 'Sincronizado do Bradesco.' ? '' : tx.observacao].filter(Boolean).join(' · ')}
      </p>
      <hr className="my-3 border-dashed border-slate-200 dark:border-slate-700" />
      {tx.rateio?.length ? (
        <>
          <Partes tx={tx} destino={p.destino} />
          <hr className="my-3 border-dashed border-slate-200 dark:border-slate-700" />
        </>
      ) : null}
      <div className="mt-auto flex items-center justify-between gap-2">
        <span className="truncate rounded-md bg-slate-100 px-2 py-1 text-[11px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
          {p.categoria(tx)}
        </span>
        <span className={`flex shrink-0 items-center gap-1 text-[11px] whitespace-nowrap tabular-nums-mono ${suave}`}>
          {tx.numeroDocumento && `Doc. ${tx.numeroDocumento}`}
          {tx.comprovanteId && <Paperclip className="h-3 w-3" aria-label="Com comprovante" />}
          {tx.status === 'pendente' && <strong className="text-amber-700 dark:text-amber-400">Pendente</strong>}
        </span>
      </div>
      <div className="mt-2 flex justify-end">
        <Acoes tx={tx} destino={p.destino} onEditar={p.onEditar} onExcluir={p.onExcluir} />
      </div>
    </article>
  );
}

function Linha({ tx, ...p }: { tx: Transaction } & Props) {
  const [aberta, setAberta] = useState(false);
  return (
    <li className="py-1.5">
      <button
        type="button"
        aria-expanded={aberta}
        onClick={() => setAberta(!aberta)}
        className="flex w-full items-baseline justify-between gap-3 text-left text-sm text-slate-900 dark:text-slate-100"
      >
        <span className="min-w-0 truncate">{p.destino(tx.contraparteId) || tx.descricao}</span>
        <span className={`tabular-nums-mono whitespace-nowrap ${cor(tx.tipo)}`}>{comSinal(tx)}</span>
      </button>
      {aberta && (
        <div className={`mt-1 space-y-1 border-l-2 border-slate-200 pl-3 text-xs dark:border-slate-700 ${suave}`}>
          <p>
            {[
              PAYMENT_METHOD_LABELS[tx.formaPagamento],
              tx.numeroDocumento && `Doc. ${tx.numeroDocumento}`,
              tx.status === 'pendente' && 'Pendente',
              tx.comprovanteId && 'Com comprovante',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <p>{[p.categoria(tx), tx.vulgo, tx.observacao].filter(Boolean).join(' · ')}</p>
          <Partes tx={tx} destino={p.destino} />
          <Acoes tx={tx} destino={p.destino} onEditar={p.onEditar} onExcluir={p.onExcluir} />
        </div>
      )}
    </li>
  );
}

function ResumoSemana({ semana }: { semana: Semana }) {
  const linha = (rotulo: string, centavos: number, classe = '') => (
    <div className="flex justify-between">
      <dt className={suave}>{rotulo}</dt>
      <dd className={`tabular-nums-mono ${classe}`}>{formatCurrency(centavos / 100)}</dd>
    </div>
  );
  return (
    <div className="space-y-1 pt-1 text-sm text-slate-900 dark:text-slate-100">
      <p className={`text-xs ${suave}`}>{semana.quantidade} lançamentos</p>
      <dl className="space-y-1">
        {semana.entradas !== 0 && linha('Entradas', semana.entradas, cor('receita'))}
        {semana.saidas !== 0 && linha('Saídas', semana.saidas, cor('despesa'))}
      </dl>
    </div>
  );
}

function CabecalhoSemana({ semana, ...p }: { semana: Semana } & Props) {
  return (
    <div className="mb-3 grid grid-cols-[1fr_auto_2rem] items-center gap-2 border-b border-slate-300 pb-1.5 dark:border-slate-700">
      <h3 className="text-xs font-semibold tracking-wide text-slate-700 uppercase dark:text-slate-300">
        Semana de {formatDate(semana.inicio)} a {formatDate(semana.fim)}
      </h3>
      <span className={`text-sm font-semibold tabular-nums-mono ${cor(semana.resultado < 0 ? 'despesa' : 'receita')}`}>
        {formatCurrency(semana.resultado / 100)}
      </span>
      <BotaoImprimir
        tipo="bobina"
        titulo={`Bobina da semana de ${formatDate(semana.inicio)}`}
        partes={() => dividirImpressao(bobinaGeralImpressa(semana.completa, p, p.centavos, true))}
      />
    </div>
  );
}

export function ReceiptViews(props: Props) {
  const { visao, lista, centavos } = props;
  const rolagem = useRolagemInfinita(lista.length, props.chave, PASSO[visao]);
  const visiveis = rolagem.visiveis;
  // A impressão leva o dia inteiro, mesmo que a tela ainda não tenha mostrado tudo.
  const diaCompleto = (dia: Dia): Dia => ({ ...dia, itens: lista.filter((tx) => tx.data === dia.data) });
  if (props.semanas) {
    const semanas = porSemana(lista, lista.length, centavos);
    return (
      <div className="bg-slate-100 p-4 dark:bg-slate-950">
        {props.imprimirTudo && visao === 'bobina' && (
          <div className="mb-4 flex justify-center">
            <BotaoImprimir
              tipo="bobina"
              titulo="Bobina do filtro por semana"
              rotulo="Imprimir tudo"
              partes={() =>
                dividirImpressao(bobinaGeralImpressa(porDia(lista, lista.length, centavos), props, centavos, true))
              }
            />
          </div>
        )}
        {visao === 'recibos' ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4 gap-y-6 pb-2">
            {semanas.map((semana) => (
              <article key={semana.inicio} className={`relative rounded-t-xl bg-white p-4 shadow-xs dark:bg-slate-900 ${SERRA}`}>
                <CabecalhoSemana semana={semana} {...props} />
                <ResumoSemana semana={semana} />
              </article>
            ))}
          </div>
        ) : (
          <div className="mx-auto max-w-md rounded-sm bg-white px-5 py-5 shadow-xs dark:bg-slate-900">
            {semanas.map((semana) => (
              <section key={semana.inicio}>
                <div className="mb-2 grid grid-cols-[2rem_1fr_2rem] items-center">
                  <h3 className={`col-start-2 text-center text-xs tracking-widest uppercase ${suave}`}>
                    {formatDate(semana.inicio)} a {formatDate(semana.fim)}
                  </h3>
                  <BotaoImprimir
                    tipo="bobina"
                    titulo={`Bobina da semana de ${formatDate(semana.inicio)}`}
                    partes={() => dividirImpressao(bobinaGeralImpressa(semana.completa, props, centavos, true))}
                  />
                </div>
                <ResumoSemana semana={semana} />
                <p className="my-2 flex justify-between border-y border-dashed border-slate-200 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:text-slate-100">
                  <span>Resultado da semana</span>
                  <span className={`tabular-nums-mono ${cor(semana.resultado < 0 ? 'despesa' : 'receita')}`}>
                    {formatCurrency(semana.resultado / 100)}
                  </span>
                </p>
              </section>
            ))}
          </div>
        )}
      </div>
    );
  }
  const grupos: { dias: Dia[] }[] = [{ dias: porDia(lista, visiveis, centavos) }];

  return (
    <div className="bg-slate-100 p-4 dark:bg-slate-950">
      {visao === 'recibos' ? (
        <div className="space-y-6 pb-2">
          {grupos.map(({ dias }) => (
            <section key="todos">
              <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4 gap-y-6">
                {dias.flatMap((dia) => dia.itens).map((tx) => (
                  <Recibo key={tx.id} {...props} tx={tx} />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="mx-auto max-w-md rounded-sm bg-white px-5 py-5 shadow-xs dark:bg-slate-900">
          {props.imprimirTudo && (
            <div className="mb-4 flex justify-center">
              <BotaoImprimir
                tipo="bobina"
                titulo="Bobina do filtro"
                rotulo="Imprimir tudo"
                partes={() =>
                  dividirImpressao(
                    bobinaGeralImpressa(porDia(lista, lista.length, centavos), props, centavos, props.semanas)
                  )
                }
              />
            </div>
          )}
          {grupos.map(({ dias }) => (
            <div key="todos" >
              {dias.map((dia) => (
                <section key={dia.data}>
                  <div className="mb-2 grid grid-cols-[2rem_1fr_2rem] items-center">
                    <h3 className={`col-start-2 text-center text-xs tracking-widest uppercase ${suave}`}>{formatDate(dia.data)}</h3>
                    <BotaoImprimir
                      tipo="bobina"
                      titulo={`Bobina de ${formatDate(dia.data)}`}
                      linhas={() => bobinaImpressa(diaCompleto(dia), props, centavos)}
                    />
                  </div>
                  <ul>
                    {dia.itens.map((tx) => (
                      <Linha key={tx.id} {...props} tx={tx} />
                    ))}
                  </ul>
                  <p className="my-2 flex justify-between border-y border-dashed border-slate-200 py-2 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:text-slate-100">
                    <span>Resultado do dia</span>
                    <span className={`tabular-nums-mono ${cor(dia.resultado < 0 ? 'despesa' : 'receita')}`}>
                      {formatCurrency(dia.resultado / 100)}
                    </span>
                  </p>
                </section>
              ))}
            </div>
          ))}
        </div>
      )}
      <FimDaLista rolagem={rolagem} />
    </div>
  );
}
