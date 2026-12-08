// Todos os dados abaixo são fictícios.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { detectarTipo, lerComprovante, montarLinhas } from '../../src/domain/comprovante.ts';

const ID = 'E00000000202603101834abcDEF12345';

describe('leitor de comprovante', () => {
  it('monta as linhas pela posição mesmo com o texto de baixo para cima', () => {
    const linha = (y: number, rotulo: string, valor?: string) => [
      ...(valor ? [{ str: valor, x: 139, y }] : []),
      { str: rotulo, x: 60, y: y + 0.4 },
    ];
    const itens = [
      ...linha(540, 'Instituição origem:', 'BANCO ORIGEM'),
      ...linha(595, 'Identificação:', ID),
      ...linha(650, 'Valor:', 'R$ 1.234,56'),
      ...linha(668, 'Tarifa:', 'R$ 9,99'),
      ...linha(705, 'Instituição destino:', 'BANCO DESTINO'),
      ...linha(723, 'CNPJ/CPF:', '***.123.456-**'),
      ...linha(741, 'Nome:', 'PESSOA FICTICIA DA SILVA'),
      ...linha(760, 'recebeu'),
      ...linha(771, 'Dados de quem'),
      ...linha(805, 'Empresa:', 'EMPRESA FICTICIA ME | CNPJ: 00.000.000/0001-00'),
      ...linha(874, 'N° de controle: 000.000.000'),
      ...linha(886, 'Data da operação: 10/03/2026 - 18h34'),
      ...linha(912, 'Comprovante de Transação Bancária'),
    ];
    const lido = lerComprovante(montarLinhas(itens));
    assert.deepEqual([lido.valor, lido.data], [1234.56, '2026-03-10']);
    assert.deepEqual(lido.detalhes, {
      horario: '18:34',
      identificacao: ID,
      recebedorNome: 'PESSOA FICTICIA DA SILVA',
      recebedorDocumento: '***.123.456-**',
      recebedorInstituicao: 'BANCO DESTINO',
      pagadorNome: 'EMPRESA FICTICIA ME',
      pagadorDocumento: '00.000.000/0001-00',
      pagadorInstituicao: 'BANCO ORIGEM',
    });
  });

  it('lê o formato de aplicativo de celular, com nome em duas linhas e erros de OCR', () => {
    const lido = lerComprovante([
      'Pix enviado',
      'R$ 5OO,00',
      'Sobre a transação',
      'Data do pagamento Terça, 10/03/2026',
      'Horário 18h34',
      'ID da transação',
      'EOOOOOOOO2O26O31O1834abcDEF12345',
      'Quem recebeu',
      'Nome Beltrano Fictício dos',
      'Santos',
      'CPF/CNPJ •••.123.456-••',
      'Instituigao Banco Exemplo',
      'Quem pagou',
      'Nome Ciclano Teste',
      'Instituição Outro Banco',
    ]);
    assert.deepEqual([lido.valor, lido.data], [500, '2026-03-10']);
    assert.equal(lido.detalhes.identificacao, ID);
    assert.equal(lido.detalhes.recebedorNome, 'Beltrano Fictício dos Santos');
    assert.equal(lido.detalhes.recebedorDocumento, '***.123.456-**');
    assert.equal(lido.detalhes.recebedorInstituicao, 'Banco Exemplo');
    assert.equal(lido.detalhes.pagadorNome, 'Ciclano Teste');
    assert.equal(lido.detalhes.horario, '18:34');
  });

  it('aceita rótulos de outros bancos e mascara CPF completo', () => {
    const lido = lerComprovante([
      '10 MAR 2026 - 09:05:10',
      'Valor',
      'R$ 42,10',
      'Destino',
      'Nome',
      'Mercado Inventado',
      'CPF 123.456.789-09',
    ]);
    assert.deepEqual([lido.valor, lido.data, lido.detalhes.horario], [42.1, '2026-03-10', '09:05']);
    assert.equal(lido.detalhes.recebedorNome, 'Mercado Inventado');
    assert.equal(lido.detalhes.recebedorDocumento, '***.456.789-**');
  });

  it('o que não reconhece fica em branco', () => {
    assert.deepEqual(lerComprovante(['texto qualquer', '31/02/2026']), {
      valor: null,
      data: null,
      descricao: '',
      detalhes: {},
    });
  });

  it('confere a assinatura do arquivo', () => {
    const bytes = (...v: Array<number | string>) =>
      new Uint8Array(v.flatMap((x) => (typeof x === 'string' ? [...Buffer.from(x)] : [x])));
    assert.equal(detectarTipo(bytes('%PDF-1.7')), 'application/pdf');
    assert.equal(detectarTipo(bytes(0xff, 0xd8, 0xff, 0)), 'image/jpeg');
    assert.equal(detectarTipo(bytes(0x89, 'PNG', 0x0d, 0x0a)), 'image/png');
    assert.equal(detectarTipo(bytes('RIFF0000WEBP')), 'image/webp');
    assert.equal(detectarTipo(bytes('<html>')), null);
  });
});
