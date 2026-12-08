// Conciliação entre lançamentos manuais e do banco. Módulo puro: nada é apagado; o manual
// conciliado só deixa de contar, porque o dinheiro já está no lançamento bancário.
import type { Transaction } from '../types/accounting';
import { centavos, restanteCentavos } from './rateio';

const OBSERVACAO_PADRAO = 'Sincronizado do Bradesco.';

export const ehBancario = (tx: Transaction) => tx.origem === 'extrato';

export const indexar = (transactions: Transaction[]) =>
  new Map(transactions.map((tx) => [tx.id, tx]));

/** Manual cujo par bancário existe e aponta de volta. Vínculo quebrado volta a contar. */
export function estaConciliado(tx: Transaction, porId: Map<string, Transaction>): boolean {
  if (tx.origem !== 'manual' || !tx.conciliadoCom) return false;
  const banco = porId.get(tx.conciliadoCom);
  return Boolean(banco && ehBancario(banco) && banco.conciliadoCom === tx.id);
}

/** O que conta em totais, saldos, relatórios, dashboard e assistente. */
export function efetivos(transactions: Transaction[]): Transaction[] {
  const porId = indexar(transactions);
  return transactions.filter((tx) => !estaConciliado(tx, porId));
}

const diaEpoch = (data: string) => Date.parse(`${data.slice(0, 10)}T00:00:00Z`) / 86_400_000;

const idPix = (tx: Transaction) => tx.detalhes?.identificacao?.toUpperCase() ?? '';

export function bancoLivre(banco: Transaction, porId: Map<string, Transaction>): boolean {
  if (!ehBancario(banco)) return false;
  const par = banco.conciliadoCom ? porId.get(banco.conciliadoCom) : undefined;
  return !par || par.conciliadoCom !== banco.id;
}

/** Mesmo tipo, mesmo valor em centavos, até 1 dia de diferença, sem dados contraditórios. */
export function compativeis(manual: Transaction, banco: Transaction): boolean {
  return (
    manual.tipo === banco.tipo &&
    centavos(manual.valor) === centavos(banco.valor) &&
    Math.abs(diaEpoch(manual.data) - diaEpoch(banco.data)) <= 1 &&
    !(idPix(manual) && idPix(banco) && idPix(manual) !== idPix(banco)) &&
    !(manual.contaId && banco.contaId && manual.contaId !== banco.contaId)
  );
}

export interface Analise {
  /** Casamentos únicos (1 para 1) de manuais pendentes: podem ser vinculados sozinhos. */
  automaticos: Array<{ manualId: string; bancoId: string }>;
  /** Precisam de escolha do usuário (ambíguos ou manual já confirmado). */
  sugestoes: Array<{ manual: Transaction; bancos: Transaction[] }>;
}

export function analisar(transactions: Transaction[]): Analise {
  const porId = indexar(transactions);
  const bancos = transactions.filter((tx) => bancoLivre(tx, porId));
  const candidatos = transactions
    .filter(
      (tx) => tx.origem === 'manual' && !tx.conciliacaoDesfeita && !estaConciliado(tx, porId)
    )
    .map((manual) => ({ manual, bancos: bancos.filter((banco) => compativeis(manual, banco)) }));
  const disputa = new Map<string, number>();
  for (const { bancos: lista } of candidatos) {
    for (const banco of lista) disputa.set(banco.id, (disputa.get(banco.id) ?? 0) + 1);
  }
  const analise: Analise = { automaticos: [], sugestoes: [] };
  for (const item of candidatos) {
    if (item.bancos.length === 0) continue;
    const [banco] = item.bancos;
    const unico =
      item.bancos.length === 1 &&
      disputa.get(banco.id) === 1 &&
      item.manual.status === 'pendente' &&
      // Dinheiro em espécie não passa pelo extrato: só com escolha explícita.
      item.manual.formaPagamento !== 'dinheiro';
    if (unico) analise.automaticos.push({ manualId: item.manual.id, bancoId: banco.id });
    else analise.sugestoes.push(item);
  }
  return analise;
}

export interface PatchesVinculo {
  manual: Partial<Transaction>;
  banco: Partial<Transaction>;
}

/** Valida e monta a gravação do vínculo. A data só importa no automático. */
export function aplicarVinculo(manual: Transaction, banco: Transaction): PatchesVinculo {
  if (manual.origem !== 'manual' || !ehBancario(banco)) {
    throw new Error('O vínculo é entre um lançamento manual e um do banco.');
  }
  if (manual.tipo !== banco.tipo || centavos(manual.valor) !== centavos(banco.valor)) {
    throw new Error('Só é possível vincular lançamentos de mesmo tipo e mesmo valor.');
  }
  const herdados: string[] = [];
  const patch: Partial<Transaction> = {
    conciliadoCom: manual.id,
    status: 'confirmado',
    revisaoPendente: false,
  };
  const herdar = (campo: keyof Transaction, vazio: boolean) => {
    if (vazio && manual[campo]) {
      Object.assign(patch, { [campo]: manual[campo] });
      herdados.push(campo);
    }
  };
  herdar('categoriaId', !banco.categoriaId);
  herdar('observacao', !banco.observacao || banco.observacao === OBSERVACAO_PADRAO);
  herdar('vulgo', !banco.vulgo);
  herdar('contaId', !banco.contaId);
  herdar('contraparteId', !banco.contraparteId);
  herdar('comprovanteId', !banco.comprovanteId);
  herdar('detalhes', !Object.keys(banco.detalhes ?? {}).length);
  herdar(
    'rateio',
    !banco.rateio?.length &&
      Boolean(manual.rateio?.length) &&
      restanteCentavos(banco.valor, manual.rateio) >= 0
  );
  patch.herdados = herdados;
  return {
    manual: { conciliadoCom: banco.id, status: 'confirmado', conciliacaoDesfeita: false },
    banco: patch,
  };
}

const VAZIOS: Record<string, unknown> = {
  categoriaId: null,
  observacao: '',
  vulgo: '',
  contaId: null,
  contraparteId: null,
  comprovanteId: null,
  detalhes: {},
  rateio: [],
};

/** Igualdade sem depender da ordem das chaves (o Firestore devolve em outra ordem). */
const estavel = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v
  );

/**
 * Desfaz: o manual volta a pendente e a contar; o bancário devolve o que herdou (se não foi
 * alterado depois). `porUsuario` impede que o par volte a se vincular sozinho.
 */
export function desfazerVinculo(
  manual: Transaction | undefined,
  banco: Transaction | undefined,
  porUsuario = true
): Partial<PatchesVinculo> {
  const result: Partial<PatchesVinculo> = {};
  if (manual) {
    result.manual = { conciliadoCom: null, status: 'pendente', conciliacaoDesfeita: porUsuario };
  }
  if (banco) {
    const patch: Record<string, unknown> = { conciliadoCom: null, herdados: [] };
    for (const campo of banco.herdados ?? []) {
      const atual = banco[campo as keyof Transaction];
      const doManual = manual?.[campo as keyof Transaction];
      if (campo in VAZIOS && (!manual || estavel(atual) === estavel(doManual))) {
        patch[campo] = VAZIOS[campo];
      }
    }
    result.banco = patch as Partial<Transaction>;
  }
  return result;
}

const normal = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Busca para escolher uma movimentação do banco: documento, descrição, valor ou data. */
export function buscarBancarios(
  transactions: Transaction[],
  termo: string,
  limite = 20
): Transaction[] {
  const q = normal(termo.trim());
  const porId = indexar(transactions);
  return transactions
    .filter((tx) => {
      if (!bancoLivre(tx, porId)) return false;
      if (!q) return true;
      const [ano, mes, dia] = tx.data.split('-');
      const valor = tx.valor.toFixed(2).replace('.', ',');
      return [
        tx.numeroDocumento,
        tx.descricao,
        tx.descricaoOriginal,
        tx.vulgo,
        tx.detalhes?.identificacao,
        valor,
        valor.replace(/\B(?=(\d{3})+,)/g, '.'),
        `${dia}/${mes}/${ano}`,
        tx.data,
      ].some((campo) => campo && normal(campo).includes(q));
    })
    .sort((a, b) => b.data.localeCompare(a.data))
    .slice(0, limite);
}
