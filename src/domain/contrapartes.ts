// Remetentes e destinos. Módulo puro. União automática só por nome idêntico (sem acento, caixa
// ou espaços) ou CNPJ completo; qualquer dúvida fica para o usuário mesclar.
import type { Category, Contraparte, RateioParte, Transaction } from '../types/accounting';
import { cleanDescription } from './descricao';

export const chaveNome = (nome: string) =>
  nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

const cnpjCompleto = (documento: string) => {
  const numeros = documento.replace(/\D/g, '');
  return numeros.length === 14 && !documento.includes('*') ? numeros : '';
};

/** Identificador determinístico: duas abas ou uma nova sincronização chegam ao mesmo. */
export async function idContraparte(nome: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(chaveNome(nome)));
  return `cp_${[...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32)}`;
}

export interface Candidato {
  nome: string;
  documento: string;
  instituicao: string;
}

/** Quem está do outro lado, pelo comprovante (conforme o tipo) ou pelo extrato. */
export function candidatoDe(
  tipo: Transaction['tipo'],
  item: { detalhes?: Transaction['detalhes'] },
  descricaoOriginal?: string
): Candidato | null {
  const d = item.detalhes ?? {};
  const doComprovante =
    tipo === 'despesa'
      ? { nome: d.recebedorNome, documento: d.recebedorDocumento, instituicao: d.recebedorInstituicao }
      : { nome: d.pagadorNome, documento: d.pagadorDocumento, instituicao: d.pagadorInstituicao };
  let nome = doComprovante.nome ?? '';
  if (!nome && descricaoOriginal) {
    const limpo = cleanDescription(descricaoOriginal);
    // Só quando o padrão do extrato é claro; a data no fim não faz parte do nome.
    if (limpo !== descricaoOriginal) nome = limpo.replace(/\s+\d{2}\/\d{2}$/, '');
  }
  nome = nome.replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!chaveNome(nome)) return null;
  return {
    nome,
    documento: (doComprovante.documento ?? '').slice(0, 24),
    instituicao: (doComprovante.instituicao ?? '').slice(0, 120),
  };
}

export type Resolucao =
  | { tipo: 'existente'; id: string }
  | { tipo: 'nova' }
  | { tipo: 'ambigua' };

export function resolver(candidato: Candidato, lista: Contraparte[]): Resolucao {
  const chave = chaveNome(candidato.nome);
  const cnpj = cnpjCompleto(candidato.documento);
  const contradiz = (c: Contraparte) =>
    Boolean(cnpj && cnpjCompleto(c.documento) && cnpjCompleto(c.documento) !== cnpj);
  const porNome = lista.filter((c) =>
    [c.nome, ...c.nomesAlternativos].some((nome) => chaveNome(nome) === chave)
  );
  const achadas = porNome.length ? porNome : lista.filter((c) => cnpj && cnpjCompleto(c.documento) === cnpj);
  if (achadas.length === 0) return { tipo: 'nova' };
  if (achadas.length > 1 || contradiz(achadas[0])) return { tipo: 'ambigua' };
  return { tipo: 'existente', id: achadas[0].id };
}

/** Como a pessoa é identificada na tela: pelo vulgo, com o nome do banco junto. */
export const nomeExibido = (c: Pick<Contraparte, 'nome' | 'vulgo'>) =>
  c.vulgo ? `${c.vulgo} (${c.nome})` : c.nome;

/**
 * Cadastro sem vulgo herda o vulgo mais usado nos lançamentos daquela pessoa (empate: o mais
 * recente). Só para exibição: nada é gravado aqui.
 */
export function comVulgos(lista: Contraparte[], transactions: Transaction[]): Contraparte[] {
  const usos = new Map<string, Map<string, number>>();
  for (const tx of [...transactions].sort((a, b) => b.data.localeCompare(a.data))) {
    const vulgo = tx.vulgo?.trim();
    if (!vulgo || !tx.contraparteId) continue;
    const contagem = usos.get(tx.contraparteId) ?? new Map<string, number>();
    contagem.set(vulgo, (contagem.get(vulgo) ?? 0) + 1);
    usos.set(tx.contraparteId, contagem);
  }
  return lista.map((c) => {
    const contagem = usos.get(c.id);
    if (c.vulgo || !contagem) return c;
    const [vulgo] = [...contagem].sort((a, b) => b[1] - a[1])[0];
    return { ...c, vulgo };
  });
}

/** De que lado do pagamento está o remetente/destinatário do lançamento. */
export const ladoDaContraparte = (tipo: Transaction['tipo']) =>
  tipo === 'despesa' ? ('recebedor' as const) : ('pagador' as const);

/**
 * Preenche um dos lados dos dados do pagamento a partir do cadastro. CPF/CNPJ e instituição já
 * digitados só são mantidos quando se referem à mesma pessoa.
 */
export function preencherLado(
  detalhes: NonNullable<Transaction['detalhes']>,
  lado: 'recebedor' | 'pagador',
  c: Contraparte | null
): NonNullable<Transaction['detalhes']> {
  const anterior = chaveNome(detalhes[`${lado}Nome`] ?? '');
  const mesma = Boolean(c && (!anterior || [c.nome, ...c.nomesAlternativos].some((n) => chaveNome(n) === anterior)));
  const manter = (valor?: string) => (mesma ? (valor ?? '') : '');
  return {
    ...detalhes,
    [`${lado}Nome`]: c?.nome.slice(0, 120) ?? '',
    [`${lado}Documento`]: c?.documento || manter(detalhes[`${lado}Documento`]),
    [`${lado}Instituicao`]: c?.instituicao || manter(detalhes[`${lado}Instituicao`]),
  };
}

/** Categoria padrão só quando falta categoria e o tipo combina. */
export function categoriaPadrao(
  contraparte: Contraparte | undefined,
  tipo: Transaction['tipo'],
  categories: Category[]
): string | null {
  const id = contraparte?.categoriaPadraoId;
  return id && categories.some((c) => c.id === id && c.tipo === tipo) ? id : null;
}

export interface PlanoContrapartes {
  novas: Contraparte[];
  patches: Array<{ id: string; patch: Partial<Transaction> }>;
}

/**
 * Preenchimento retroativo e idempotente: só olha o que ainda não tem `contraparteId`
 * (null significa "o usuário tirou" e é respeitado).
 */
export async function planejarContrapartes(
  transactions: Transaction[],
  contrapartes: Contraparte[],
  categories: Category[],
  agora: string
): Promise<PlanoContrapartes> {
  const lista = [...contrapartes];
  const plano: PlanoContrapartes = { novas: [], patches: [] };

  const obter = async (candidato: Candidato | null): Promise<Contraparte | undefined> => {
    if (!candidato) return undefined;
    const resolucao = resolver(candidato, lista);
    if (resolucao.tipo === 'ambigua') return undefined;
    if (resolucao.tipo === 'existente') return lista.find((c) => c.id === resolucao.id);
    const id = await idContraparte(candidato.nome);
    // Mesmo id com outro nome: a contraparte foi renomeada; não sobrescrever.
    if (lista.some((c) => c.id === id)) return undefined;
    const nova: Contraparte = {
      id,
      ...candidato,
      nomesAlternativos: [],
      categoriaPadraoId: null,
      observacao: '',
      ativo: true,
      criadoEm: agora,
    };
    lista.push(nova);
    plano.novas.push(nova);
    return nova;
  };

  for (const tx of transactions) {
    const patch: Partial<Transaction> = {};
    if (tx.contraparteId === undefined) {
      const achada = await obter(candidatoDe(tx.tipo, tx, tx.descricaoOriginal));
      if (achada) {
        patch.contraparteId = achada.id;
        const categoria = !tx.categoriaId && categoriaPadrao(achada, tx.tipo, categories);
        if (categoria) patch.categoriaId = categoria;
      }
    }
    let mudouRateio = false;
    const rateio: RateioParte[] = [];
    for (const parte of tx.rateio ?? []) {
      const achada =
        parte.contraparteId === undefined ? await obter(candidatoDe(tx.tipo, parte)) : undefined;
      if (!achada) {
        rateio.push(parte);
        continue;
      }
      mudouRateio = true;
      rateio.push({
        ...parte,
        contraparteId: achada.id,
        categoriaId: parte.categoriaId ?? categoriaPadrao(achada, tx.tipo, categories),
      });
    }
    if (mudouRateio) patch.rateio = rateio;
    if (Object.keys(patch).length) plano.patches.push({ id: tx.id, patch });
  }
  return plano;
}

/** Junta `origem` em `destino`, guardando os nomes para as próximas sincronizações. */
export function mesclar(
  origem: Contraparte,
  destino: Contraparte,
  transactions: Transaction[]
): { destino: Contraparte; patches: PlanoContrapartes['patches'] } {
  const conhecidos = new Set([destino.nome, ...destino.nomesAlternativos].map(chaveNome));
  const novos = [origem.nome, ...origem.nomesAlternativos].filter((nome) => {
    const chave = chaveNome(nome);
    if (conhecidos.has(chave)) return false;
    conhecidos.add(chave);
    return true;
  });
  const patches: PlanoContrapartes['patches'] = [];
  for (const tx of transactions) {
    const patch: Partial<Transaction> = {};
    if (tx.contraparteId === origem.id) patch.contraparteId = destino.id;
    if (tx.rateio?.some((p) => p.contraparteId === origem.id)) {
      patch.rateio = tx.rateio.map((p) =>
        p.contraparteId === origem.id ? { ...p, contraparteId: destino.id } : p
      );
    }
    if (Object.keys(patch).length) patches.push({ id: tx.id, patch });
  }
  return {
    destino: {
      ...destino,
      nomesAlternativos: [...destino.nomesAlternativos, ...novos].slice(0, 100),
      vulgo: destino.vulgo || origem.vulgo || '',
      documento: destino.documento || origem.documento,
      instituicao: destino.instituicao || origem.instituicao,
      categoriaPadraoId: destino.categoriaPadraoId ?? origem.categoriaPadraoId,
      observacao: destino.observacao || origem.observacao,
    },
    patches,
  };
}
