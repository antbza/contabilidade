import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { comprovanteRepetido } from '../../src/domain/anexos.ts';
import {
  analisar,
  aplicarVinculo,
  buscarBancarios,
  desfazerVinculo,
  efetivos,
} from '../../src/domain/conciliacao.ts';
import {
  chaveNome,
  idContraparte,
  mesclar,
  planejarContrapartes,
  resolver,
} from '../../src/domain/contrapartes.ts';
import { cleanDescription, descricoesParaLimpar } from '../../src/domain/descricao.ts';
import { agrupar, fatias, restanteCentavos, validarRateio } from '../../src/domain/rateio.ts';
import type { Category, Contraparte, RateioParte, Transaction } from '../../src/types/accounting.ts';

const tx = (id: string, extra: Partial<Transaction> = {}): Transaction => ({
  id,
  data: '2026-03-10',
  descricao: id,
  valor: 600,
  tipo: 'despesa',
  vulgo: '',
  categoriaId: null,
  observacao: '',
  formaPagamento: 'pix',
  contaId: null,
  status: 'pendente',
  origem: 'manual',
  criadoEm: '',
  atualizadoEm: '',
  ...extra,
});
const banco = (id: string, extra: Partial<Transaction> = {}) =>
  tx(id, { origem: 'extrato', status: 'confirmado', ...extra });
const parte = (id: string, valor: number, extra: Partial<RateioParte> = {}): RateioParte => ({
  id,
  descricao: id,
  valor,
  categoriaId: null,
  data: '2026-03-11',
  ...extra,
});
const pessoa = (id: string, nome: string, extra: Partial<Contraparte> = {}): Contraparte => ({
  id,
  nome,
  nomesAlternativos: [],
  documento: '',
  instituicao: '',
  categoriaPadraoId: null,
  observacao: '',
  ativo: true,
  criadoEm: '',
  ...extra,
});

describe('conciliação', () => {
  it('vincula sozinho só o casamento único (1 para 1), com até 1 dia de diferença', () => {
    const um = analisar([tx('m'), banco('b', { data: '2026-03-11' })]);
    assert.deepEqual(um.automaticos, [{ manualId: 'm', bancoId: 'b' }]);
    for (const diferente of [
      { data: '2026-03-12' },
      { valor: 600.01 },
      { tipo: 'receita' as const },
    ]) {
      const nada = analisar([tx('m'), banco('b', diferente)]);
      assert.deepEqual([nada.automaticos, nada.sugestoes], [[], []]);
    }
  });

  it('ambiguidade, manual confirmado e dinheiro ficam para o usuário', () => {
    for (const lista of [
      [tx('m'), banco('b1'), banco('b2')],
      [tx('m1'), tx('m2'), banco('b')],
      [tx('m', { status: 'confirmado' }), banco('b')],
      [tx('m', { formaPagamento: 'dinheiro' }), banco('b')],
    ]) {
      const analise = analisar(lista);
      assert.deepEqual(analise.automaticos, []);
      assert.ok(analise.sugestoes.length > 0);
    }
  });

  it('o conciliado sai dos totais; vínculo quebrado volta a contar', () => {
    const m = tx('m', { conciliadoCom: 'b' });
    const b = banco('b', { conciliadoCom: 'm' });
    assert.deepEqual(efetivos([m, b]).map((t) => t.id), ['b']);
    assert.deepEqual(efetivos([m]).map((t) => t.id), ['m']);
    assert.deepEqual(efetivos([m, banco('b')]).map((t) => t.id), ['m', 'b']);
    // um bancário já vinculado não recebe outro manual
    assert.deepEqual(analisar([m, b, tx('outro')]).automaticos, []);
  });

  it('herda o que falta e desfazer devolve, sem revincular sozinho', () => {
    const m = tx('m', { categoriaId: 'c1', observacao: 'nota', rateio: [parte('p', 100)] });
    const b = banco('b', { observacao: 'Sincronizado do Bradesco.' });
    const ida = aplicarVinculo(m, b);
    assert.equal(ida.manual.status, 'confirmado');
    assert.deepEqual(
      [ida.banco.categoriaId, ida.banco.observacao, ida.banco.rateio?.length],
      ['c1', 'nota', 1]
    );
    const manual = { ...m, ...ida.manual };
    const vinculado = { ...b, ...ida.banco };
    const volta = desfazerVinculo(manual, vinculado);
    assert.deepEqual(
      [volta.manual?.status, volta.manual?.conciliacaoDesfeita, volta.banco?.categoriaId],
      ['pendente', true, null]
    );
    assert.deepEqual(volta.banco?.rateio, []);
    const depois = analisar([{ ...manual, ...volta.manual }, { ...vinculado, ...volta.banco }]);
    assert.deepEqual([depois.automaticos, depois.sugestoes], [[], []]);
    // categoria trocada depois do vínculo é preservada
    const editado = desfazerVinculo(manual, { ...vinculado, categoriaId: 'c2' });
    assert.equal('categoriaId' in editado.banco!, false);
    assert.throws(() => aplicarVinculo(tx('m', { valor: 1 }), b), /mesmo/);
  });

  it('busca bancários por documento, valor e data', () => {
    const lista = [banco('b', { numeroDocumento: '0012345', valor: 1250.5 }), tx('m')];
    for (const termo of ['12345', '1.250,50', '1250,50', '10/03/2026']) {
      assert.deepEqual(buscarBancarios(lista, termo).map((t) => t.id), ['b']);
    }
  });
});

describe('rateio', () => {
  const rateado = banco('b', {
    categoriaId: 'resto',
    rateio: [parte('a', 500, { categoriaId: 'x' }), parte('c', 60, { categoriaId: 'y' })],
  });

  it('partes mais o restante somam o valor do lançamento', () => {
    assert.deepEqual(fatias(rateado).map((f) => f.centavos), [50000, 6000, 4000]);
    assert.equal(restanteCentavos(0.3, [{ valor: 0.1 }, { valor: 0.2 }]), 0);
    assert.equal(validarRateio(0.3, [parte('a', 0.1), parte('b', 0.2)]), null);
    assert.equal(validarRateio(600, [parte('a', 500), parte('b', 100)]), null);
  });

  it('bloqueia exceder (inclusive ao reduzir o valor) e ignora rateio inconsistente', () => {
    assert.match(validarRateio(599.99, [parte('a', 500), parte('b', 100)])!, /0,01/);
    assert.match(validarRateio(600, [parte('a', 0)])!, /maior que/);
    assert.deepEqual(fatias({ ...rateado, valor: 100 }).map((f) => f.centavos), [10000]);
  });

  it('agrupamento por categoria usa as partes', () => {
    const grupos = agrupar([rateado], (f) => f.categoriaId ?? '');
    assert.deepEqual(grupos.map((g) => [g.chave, g.total]), [['x', 500], ['y', 60], ['resto', 40]]);
  });
});

describe('comprovante repetido', () => {
  const existente = tx('a', { rateio: [parte('p', 1, { comprovanteId: 'hash1', detalhes: { identificacao: 'E123ABC' } })] });

  it('recusa o mesmo arquivo ou a mesma identificação', () => {
    assert.ok(comprovanteRepetido([{ comprovanteId: 'hash1' }], [existente], new Set()));
    assert.ok(comprovanteRepetido([{ detalhes: { identificacao: 'e123abc' } }], [existente], new Set()));
    assert.ok(comprovanteRepetido([{ comprovanteId: 'h' }, { comprovanteId: 'h' }], [], new Set()));
    assert.equal(comprovanteRepetido([{ comprovanteId: 'hash1' }], [existente], new Set(['a'])), null);
  });
});

describe('descrição do extrato', () => {
  it('tira o prefixo quando o padrão é claro', () => {
    for (const bruto of [
      'PIX RECEBIDO - REM: Fulano Exemplo',
      'PIX ENVIADO - DES: Fulano Exemplo',
      'pix  enviado -  des:  Fulano Exemplo',
      'PIX QR CODE DINAMICO - DES: Fulano Exemplo',
      'TED-TRANSF ELET DISPON REMET.Fulano Exemplo',
      'TRANSFERENCIA PIX REM: Fulano Exemplo',
    ]) {
      assert.equal(cleanDescription(bruto), 'Fulano Exemplo', bruto);
    }
    for (const mantem of ['TARIFA BANCARIA', 'PIX ENVIADO - DES: ', 'PAGTO COBRANCA DESCONTO: 1']) {
      assert.equal(cleanDescription(mantem), mantem);
    }
  });

  it('rotina antiga é idempotente e respeita edição manual', () => {
    const antigo = banco('brd_1', { descricao: 'PIX ENVIADO - DES: Fulano' });
    const [patch] = descricoesParaLimpar([antigo]);
    assert.equal(patch.descricao, 'Fulano');
    assert.deepEqual(descricoesParaLimpar([{ ...antigo, ...patch }]), []);
    const editado = {
      ...antigo,
      historicoAlteracoes: [{ alteradoEm: '', acao: 'edicao' as const, resumo: 'Campos alterados: Descrição.' }],
    };
    assert.deepEqual(descricoesParaLimpar([editado, tx('m', { descricao: antigo.descricao })]), []);
  });
});

describe('remetentes e destinos', () => {
  const extrato = (id: string, nome: string) =>
    banco(id, { descricao: nome, descricaoOriginal: `PIX ENVIADO - DES: ${nome}` });

  it('cria sem duplicar por acento, caixa ou espaço, com id determinístico', async () => {
    const lista = [extrato('1', 'João  Exemplo'), extrato('2', 'JOAO EXEMPLO 05/03')];
    const plano = await planejarContrapartes(lista, [], [], 'agora');
    assert.equal(plano.novas.length, 1);
    assert.equal(plano.novas[0].id, await idContraparte('joao exemplo'));
    assert.equal(new Set(plano.patches.map((p) => p.patch.contraparteId)).size, 1);
    const aplicado = lista.map((t) => ({ ...t, ...plano.patches.find((p) => p.id === t.id)!.patch }));
    const repetido = await planejarContrapartes(aplicado, plano.novas, [], 'agora');
    assert.deepEqual([repetido.novas, repetido.patches], [[], []]);
  });

  it('não une pelo documento mascarado nem em caso ambíguo, e respeita a remoção', async () => {
    const a = pessoa('a', 'Empresa Um', { documento: '***.111.222-**' });
    const candidato = { nome: 'Outro Nome', documento: '***.111.222-**', instituicao: '' };
    assert.equal(resolver(candidato, [a]).tipo, 'nova');
    const dois = [pessoa('a', 'Maria'), pessoa('b', 'X', { nomesAlternativos: ['MARIA'] })];
    assert.equal(resolver({ ...candidato, nome: 'maria' }, dois).tipo, 'ambigua');
    const removido = { ...extrato('1', 'Maria'), contraparteId: null };
    assert.deepEqual((await planejarContrapartes([removido], [], [], '')).patches, []);
  });

  it('usa o comprovante (inclusive nas partes) e aplica a categoria padrão', async () => {
    const cadastrada = pessoa('a', 'Loja Teste', { categoriaPadraoId: 'c1' });
    const categorias = [{ id: 'c1', tipo: 'despesa' } as Category];
    const lancamento = banco('1', {
      rateio: [parte('p', 10, { detalhes: { recebedorNome: 'LOJA TESTE' } })],
    });
    const plano = await planejarContrapartes([lancamento], [cadastrada], categorias, '');
    assert.deepEqual(
      [plano.patches[0].patch.rateio![0].contraparteId, plano.patches[0].patch.rateio![0].categoriaId],
      ['a', 'c1']
    );
  });

  it('mesclar atualiza referências e guarda os nomes', () => {
    const resultado = mesclar(pessoa('a', 'Fulano Tr'), pessoa('b', 'Fulano Truncado'), [
      banco('1', { contraparteId: 'a', rateio: [parte('p', 1, { contraparteId: 'a' })] }),
    ]);
    assert.deepEqual(resultado.destino.nomesAlternativos, ['Fulano Tr']);
    assert.equal(resultado.patches[0].patch.contraparteId, 'b');
    assert.equal(resultado.patches[0].patch.rateio![0].contraparteId, 'b');
    assert.equal(chaveNome(' Á b '), 'ab');
  });
});
