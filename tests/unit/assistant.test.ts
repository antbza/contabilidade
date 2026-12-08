import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AI_NOT_ENABLED_MESSAGE, aiErrorMessage } from '../../src/assistant/errors.ts';
import { buildSystemInstruction } from '../../src/assistant/prompt.ts';
import {
  type AssistantQuery,
  describePeriod,
  involvesToday,
  parseInterpretation,
  runQuery,
} from '../../src/assistant/query.ts';
import type { Category, Transaction } from '../../src/types/accounting.ts';

const NAMES = ['Aluguel', 'Vendas', 'Alimentação'];
const TODAY = '2026-12-08';

const base = {
  atendivel: true,
  mensagem: '',
  dataInicio: null,
  dataFim: null,
  tipo: 'todos',
  categorias: [],
  texto: null,
  status: 'todos',
  agrupamento: 'nenhum',
  metrica: 'soma',
  exibicao: 'total',
  ordem: 'data',
  limite: null,
  titulo: 'Teste',
};

const parse = (patch: Record<string, unknown>) =>
  parseInterpretation(JSON.stringify({ ...base, ...patch }), NAMES);

function query(patch: Record<string, unknown> = {}): AssistantQuery {
  const parsed = parse(patch);
  assert.equal(parsed.kind, 'consulta');
  return (parsed as { query: AssistantQuery }).query;
}

const categories = NAMES.map((nome, i) => ({ id: `c${i}`, nome }) as Category);

const tx = (
  id: string,
  data: string,
  valor: number,
  tipo: 'receita' | 'despesa',
  categoriaId: string | null,
  extra: Partial<Transaction> = {}
) =>
  ({
    id,
    data,
    valor,
    tipo,
    categoriaId,
    descricao: id,
    vulgo: '',
    observacao: '',
    status: 'confirmado',
    ...extra,
  }) as Transaction;

const data = [
  tx('a', '2026-10-05', 0.1, 'despesa', 'c0'),
  tx('b', '2026-10-31', 0.2, 'despesa', 'c0'),
  tx('c', '2026-12-01', 100, 'receita', 'c1'),
  tx('d', '2026-12-07', 30, 'despesa', 'c2', { estabelecimento: 'Padaria São João' }),
  tx('e', '2026-12-08', 10, 'despesa', null, { status: 'pendente' }),
];

const run = (patch: Record<string, unknown> = {}) =>
  runQuery(query(patch), data, categories, TODAY);

describe('assistente: validação da resposta da IA', () => {
  it('recusa JSON inválido ou fora do formato', () => {
    for (const raw of ['', 'não é json', '```json\n{}\n```', '[]', 'null', '{}', '"x"']) {
      assert.equal(parseInterpretation(raw, NAMES).kind, 'invalida', raw);
    }
  });

  it('recusa valores fora do contrato', () => {
    const patches: Array<Record<string, unknown>> = [
      { extra: 1 },
      { tipo: 'tudo' },
      { status: null },
      { agrupamento: 'hora' },
      { metrica: 'mediana' },
      { exibicao: 'html' },
      { ordem: 'asc' },
      { limite: 0 },
      { limite: 1.5 },
      { limite: '5' },
      { categorias: ['Inexistente'] },
      { categorias: 'Aluguel' },
      { categorias: [1] },
      { texto: 'x'.repeat(101) },
      { titulo: 5 },
      { atendivel: 'sim' },
      { valores: ['300'] },
      { valorMin: -1 },
      { diasSemana: [7] },
      { formasPagamento: ['cheque'] },
      { excluirCategorias: ['Inexistente'] },
      { definirCategoria: 'Inexistente' },
    ];
    for (const patch of patches) {
      assert.equal(parse(patch).kind, 'invalida', JSON.stringify(patch));
    }
    const { titulo: _titulo, ...incomplete } = base;
    assert.equal(parseInterpretation(JSON.stringify(incomplete), NAMES).kind, 'invalida');
  });

  it('recusa datas impossíveis ou invertidas', () => {
    for (const dataInicio of ['2026-02-30', '08/12/2026', '2026-1-1', 20261208, '']) {
      assert.equal(parse({ dataInicio }).kind, 'invalida', String(dataInicio));
    }
    assert.equal(parse({ dataInicio: '2026-12-02', dataFim: '2026-12-01' }).kind, 'invalida');
  });

  it('devolve a mensagem de pedido fora do alcance', () => {
    assert.deepEqual(parse({ atendivel: false, mensagem: 'Não faço previsões.' }), {
      kind: 'fora_do_alcance',
      mensagem: 'Não faço previsões.',
    });
  });

  it('normaliza nomes de categorias e combinações incoerentes', () => {
    assert.deepEqual(query({ categorias: ['alimentacao', 'sem categoria'] }).categorias, [
      'Alimentação',
      'Sem categoria',
    ]);
    assert.equal(query({ exibicao: 'linha' }).agrupamento, 'mes');
    assert.equal(query({ exibicao: 'pizza', tipo: 'despesa' }).agrupamento, 'categoria');
    assert.equal(query({ exibicao: 'pizza' }).exibicao, 'barras');
    assert.equal(query({ exibicao: 'pizza', agrupamento: 'tipo' }).exibicao, 'pizza');
    assert.equal(query({ agrupamento: 'mes' }).exibicao, 'tabela');
    assert.equal(query({ metrica: 'saldo_liquido', tipo: 'despesa' }).tipo, 'todos');
  });
});

describe('assistente: execução local', () => {
  it('filtra por período, tipo, categoria, status e texto', () => {
    const ids = (patch: Record<string, unknown>) =>
      run({ exibicao: 'tabela', ...patch }).lancamentos.map((item) => item.id);
    assert.deepEqual(ids({ dataInicio: '2026-12-01', dataFim: '2026-12-07' }), ['d', 'c']);
    assert.deepEqual(ids({ tipo: 'receita' }), ['c']);
    assert.deepEqual(ids({ categorias: ['Sem categoria'] }), ['e']);
    assert.deepEqual(ids({ status: 'pendente' }), ['e']);
    assert.deepEqual(ids({ texto: 'sao joao' }), ['d']);
    assert.deepEqual(ids({ ordem: 'valor', limite: 2 }), ['c', 'd']);
  });

  it('separa receitas e despesas e calcula as métricas', () => {
    assert.deepEqual(run().total, { rotulo: 'Total', receitas: 100, despesas: 40.3 });
    assert.equal(run({ metrica: 'saldo_liquido' }).total.valor, 59.7);
    assert.equal(run({ metrica: 'contagem' }).total.valor, 5);
    assert.equal(run({ metrica: 'media', tipo: 'despesa' }).total.valor, 10.08);
    assert.equal(run({ tipo: 'despesa', categorias: ['Aluguel'] }).total.valor, 0.3);
  });

  it('agrupa por categoria em ordem decrescente, com limite', () => {
    const result = run({ tipo: 'despesa', agrupamento: 'categoria', exibicao: 'pizza' });
    assert.deepEqual(
      result.linhas.map((row) => [row.rotulo, row.valor]),
      [
        ['Alimentação', 30],
        ['Sem categoria', 10],
        ['Aluguel', 0.3],
      ]
    );
    assert.equal(run({ tipo: 'despesa', agrupamento: 'categoria', limite: 1 }).linhas.length, 1);
  });

  it('junta o excedente da pizza em "Outros" sem perder valor', () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      tx(`m${i}`, TODAY, i + 1, 'despesa', null, { estabelecimento: `Loja ${i}` })
    );
    const result = runQuery(
      query({ tipo: 'despesa', agrupamento: 'estabelecimento', exibicao: 'pizza' }),
      many,
      categories,
      TODAY
    );
    assert.equal(result.linhas.length, 8);
    assert.equal(result.linhas[7].rotulo, 'Outros');
    assert.equal(
      result.linhas.reduce((acc, row) => acc + (row.valor ?? 0), 0),
      78
    );
  });

  it('preenche meses e dias sem movimento sem passar de hoje', () => {
    const months = run({
      tipo: 'despesa',
      exibicao: 'linha',
      dataInicio: '2026-10-01',
      dataFim: '2027-03-31',
    });
    assert.deepEqual(
      months.linhas.map((row) => [row.rotulo, row.valor]),
      [
        ['10/2026', 0.3],
        ['11/2026', 0],
        ['12/2026', 40],
      ]
    );
    const days = run({ agrupamento: 'dia', dataInicio: '2026-12-06', dataFim: '2026-12-08' });
    assert.deepEqual(
      days.linhas.map((row) => [row.rotulo, row.despesas]),
      [
        ['06/12/2026', 0],
        ['07/12/2026', 30],
        ['08/12/2026', 10],
      ]
    );
  });

  it('resultado vazio não quebra', () => {
    const result = run({ exibicao: 'linha', dataInicio: '2020-01-01', dataFim: '2020-12-31' });
    assert.equal(result.quantidade, 0);
    assert.deepEqual(result.linhas, []);
  });
});

describe('assistente: textos e privacidade', () => {
  it('avisa quando o pedido envolve hoje', () => {
    assert.equal(involvesToday('movimentações HOJE', query(), TODAY), true);
    assert.equal(involvesToday('x', query({ dataInicio: '2026-12-01' }), TODAY), true);
    assert.equal(
      involvesToday('x', query({ dataInicio: '2026-11-01', dataFim: '2026-11-30' }), TODAY),
      false
    );
    assert.equal(describePeriod(query({ dataInicio: TODAY, dataFim: TODAY })), '08/12/2026');
  });

  it('a instrução leva somente a data e os nomes das categorias', () => {
    const text = buildSystemInstruction(TODAY, NAMES);
    assert.match(text, /2026-12-08 \(terça-feira\)/);
    assert.match(text, /"Aluguel","Vendas","Alimentação","Sem categoria"/);
  });

  it('explica como ativar o AI Logic', () => {
    assert.equal(aiErrorMessage({ code: 'AI/api-not-enabled' }), AI_NOT_ENABLED_MESSAGE);
    assert.match(AI_NOT_ENABLED_MESSAGE, /AI Logic/);
    assert.match(aiErrorMessage({ customErrorData: { status: 429 } }), /limite gratuito/);
    assert.match(aiErrorMessage(new Error('falhou')), /Não foi possível/);
  });
});

describe('rateio e remetentes no assistente', () => {
  const rateado = tx('r', '2026-12-01', 600, 'despesa', 'c0', {
    rateio: [
      { id: 'p1', descricao: 'Mercado Fictício', valor: 500, categoriaId: 'c2', data: '2026-12-02' },
      { id: 'p2', descricao: 'Outro', valor: 60, categoriaId: 'c1', data: '2026-12-02', contraparteId: 'x' },
    ],
  });
  const contrapartes = [{ id: 'x', nome: 'Pessoa Teste', nomesAlternativos: [] }] as never;

  it('total usa só o lançamento; categoria usa partes e restante', () => {
    assert.equal(runQuery(query(), [rateado], categories, TODAY).total.despesas, 600);
    const grupos = runQuery(query({ agrupamento: 'categoria', tipo: 'despesa' }), [rateado], categories, TODAY);
    assert.deepEqual(
      grupos.linhas.map((l) => [l.rotulo, l.valor]),
      [['Alimentação', 500], ['Vendas', 60], ['Aluguel', 40]]
    );
    assert.equal(grupos.total.valor, 600);
    assert.equal(grupos.quantidade, 1);
  });

  it('filtro por categoria ou destino soma só a parte', () => {
    const porCategoria = runQuery(query({ categorias: ['Alimentação'], exibicao: 'tabela' }), [rateado], categories, TODAY);
    assert.equal(porCategoria.total.despesas, 500);
    assert.equal(porCategoria.lancamentos[0].valor, 500);
    const porNome = runQuery(query({ texto: 'pessoa teste' }), [rateado], categories, TODAY, contrapartes);
    assert.equal(porNome.total.despesas, 60);
    const porDestino = runQuery(query({ agrupamento: 'estabelecimento', tipo: 'despesa' }), [rateado], categories, TODAY, contrapartes);
    assert.ok(porDestino.linhas.some((l) => l.rotulo === 'Pessoa Teste' && l.valor === 60));
  });
});

describe('assistente: filtros combinados', () => {
  const ids = (patch: Record<string, unknown>) =>
    run({ exibicao: 'tabela', ...patch }).lancamentos.map((item) => item.id);

  it('aceita vários valores, faixas, termos e exclusões', () => {
    assert.deepEqual(ids({ valores: [100, 30] }), ['d', 'c']);
    assert.deepEqual(ids({ valorMin: 10, valorMax: 30 }), ['e', 'd']);
    assert.deepEqual(ids({ textos: ['sao joao', 'c'] }), ['d', 'c']);
    assert.deepEqual(ids({ excluirCategorias: ['Aluguel'], excluirTextos: ['joao'] }), ['e', 'c']);
    assert.deepEqual(ids({ diasSemana: [1] }), ['d', 'a']);
    assert.deepEqual(ids({ ordem: 'valor_crescente', limite: 2 }), ['a', 'b']);
  });

  it('pergunta de quantidade também lista quais foram', () => {
    const result = run({ metrica: 'contagem', exibicao: 'total', valores: [100] });
    assert.deepEqual(result.lancamentos.map((item) => item.id), ['c']);
  });

  it('resultado agrupado traz os lançamentos de cada grupo', () => {
    const result = run({ metrica: 'contagem', agrupamento: 'mes' });
    assert.deepEqual(
      result.linhas.map((row) => row.itens?.map((item) => item.id)),
      [['b', 'a'], [], ['e', 'd', 'c']]
    );
  });

  it('classificar sempre mostra a lista inteira afetada', () => {
    const q = query({ definirCategoria: 'aluguel', agrupamento: 'mes', limite: 1 });
    assert.deepEqual([q.agrupamento, q.exibicao, q.limite], ['nenhum', 'tabela', null]);
    assert.equal(runQuery(q, data, categories, TODAY).ids.length, 5);
  });

  it('leva a consulta anterior para continuações', () => {
    assert.match(buildSystemInstruction(TODAY, NAMES, '{"tipo":"receita"}'), /Consulta anterior/);
    assert.doesNotMatch(buildSystemInstruction(TODAY, NAMES), /Consulta anterior/);
  });
});
