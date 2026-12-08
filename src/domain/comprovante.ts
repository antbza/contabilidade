// Leitura de comprovantes (texto de PDF ou OCR). Módulo puro: o que não for reconhecido com
// segurança fica em branco para o usuário preencher.
import type { DetalhesPagamento } from '../types/accounting';

export const LIMITE_ARQUIVO = 700 * 1024;

export type ComprovanteMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';

/** Tipo pela assinatura do arquivo, nunca pelo nome ou pelo tipo declarado. */
export function detectarTipo(bytes: Uint8Array): ComprovanteMime | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (ascii(0, 4) === '%PDF') return 'application/pdf';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a) {
    return 'image/png';
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

export interface ItemTexto {
  str: string;
  x: number;
  /** Coordenada do PDF: cresce de baixo para cima. */
  y: number;
  page?: number;
}

/** Monta as linhas pela posição: a ordem do texto extraído pode vir invertida. */
export function montarLinhas(itens: ItemTexto[], tolerancia = 3): string[] {
  const ordenados = itens
    .filter((item) => item.str.trim())
    .sort((a, b) => (a.page ?? 1) - (b.page ?? 1) || b.y - a.y);
  const linhas: ItemTexto[][] = [];
  for (const item of ordenados) {
    const atual = linhas[linhas.length - 1];
    if (
      atual &&
      (atual[0].page ?? 1) === (item.page ?? 1) &&
      Math.abs(atual[0].y - item.y) <= tolerancia
    ) {
      atual.push(item);
    } else linhas.push([item]);
  }
  return linhas.map((linha) =>
    linha
      .sort((a, b) => a.x - b.x)
      .map((item) => item.str.trim())
      .join(' ')
  );
}

export interface DadosLidos {
  valor: number | null;
  data: string | null;
  descricao: string;
  detalhes: DetalhesPagamento;
}

// Linhas chegam em NFC; remover acentos mantém o comprimento, então os índices valem nas duas.
const plano = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Erros comuns do OCR onde só cabem dígitos. */
const digitos = (s: string) =>
  s.replace(/[OoQD]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

const QUANTIA = '(?<![\\d.,])(\\d{1,3}(?:[. ]\\d{3})+|\\d+) ?, ?(\\d{2})(?!\\d)';
const VALOR = new RegExp(QUANTIA);
const VALOR_COM_MOEDA = new RegExp(`R ?[$S] ?${QUANTIA}`);
const OUTROS_VALORES = /tarifa|taxa|saldo|juros|multa|desconto|limite|cashback|encargo/;

function lerValorDe(linha: string, exigirMoeda: boolean): number | null {
  // Corrige "6OO,OO" somente depois de "R$".
  const corrigida = linha.replace(
    /(R ?[$S] ?)([\dOoIl., ]+)/g,
    (_, moeda: string, numero: string) => moeda + numero.replace(/[Oo]/g, '0').replace(/[Il]/g, '1')
  );
  const m = corrigida.match(exigirMoeda ? VALOR_COM_MOEDA : VALOR);
  if (!m) return null;
  const valor = Number(`${m[1].replace(/\D/g, '')}.${m[2]}`);
  return valor > 0 && valor <= 1_000_000_000 ? valor : null;
}

function lerValor(linhas: string[]): number | null {
  for (let i = 0; i < linhas.length; i += 1) {
    if (!/^(valor|total)(?![a-z])/.test(plano(linhas[i]))) continue;
    for (const vizinha of [linhas[i], linhas[i + 1], linhas[i - 1]]) {
      if (!vizinha || OUTROS_VALORES.test(plano(vizinha))) continue;
      const valor = lerValorDe(vizinha, false);
      if (valor) return valor;
    }
  }
  for (let i = 0; i < linhas.length; i += 1) {
    if (OUTROS_VALORES.test(plano(linhas[i]))) continue;
    const anterior = linhas[i - 1] ?? '';
    if (OUTROS_VALORES.test(plano(anterior)) && !/\d/.test(anterior)) continue;
    const valor = lerValorDe(linhas[i], true);
    if (valor) return valor;
  }
  return null;
}

function dataDe(linha: string): string | null {
  const numerica = linha.match(/(?<![\dA-Za-z])([\dOIl]{2}) ?\/ ?([\dOIl]{2}) ?\/ ?(2[\dOIl]{3})/);
  const extenso = plano(linha).match(
    new RegExp(`(?<!\\d)(\\d{1,2}) ?(?:de )?(${MESES.join('|')})[a-z]*\\.? ?(?:de )?(20\\d{2})`)
  );
  const [dia, mes, ano] = numerica
    ? [numerica[1], numerica[2], numerica[3]].map((p) => Number(digitos(p)))
    : extenso
      ? [Number(extenso[1]), MESES.indexOf(extenso[2]) + 1, Number(extenso[3])]
      : [0, 0, 0];
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  if (!ano || data.getUTCMonth() !== mes - 1 || data.getUTCDate() !== dia) return null;
  return data.toISOString().slice(0, 10);
}

function lerData(linhas: string[]): { data: string | null; linha: number } {
  for (let i = 0; i < linhas.length; i += 1) {
    if (!/data|realizad|pagamento em|quando/.test(plano(linhas[i]))) continue;
    const mesma = dataDe(linhas[i]);
    if (mesma) return { data: mesma, linha: i };
    const seguinte = dataDe(linhas[i + 1] ?? '');
    if (seguinte) return { data: seguinte, linha: i + 1 };
  }
  for (let i = 0; i < linhas.length; i += 1) {
    const data = dataDe(linhas[i]);
    if (data) return { data, linha: i };
  }
  return { data: null, linha: -1 };
}

function lerHorario(linhas: string[], linhaData: number): string | undefined {
  const rotulada = linhas.findIndex((l) => /^(horario|hora)(?![a-z])/.test(plano(l)));
  const alvos = [
    linhas[rotulada],
    rotulada >= 0 ? linhas[rotulada + 1] : undefined,
    linhas[linhaData],
    linhas[linhaData + 1],
  ];
  for (const alvo of alvos) {
    const m = alvo?.match(/(?<![\d/.,])([01]?\d|2[0-3]) ?[h:] ?([0-5]\d)(?!\d)/i);
    if (m) return `${m[1].padStart(2, '0')}:${m[2]}`;
  }
  return undefined;
}

/** E + 8 dígitos da instituição + 12 de data/hora + 11 alfanuméricos. */
function normalizarEndToEnd(bruto: string): string | null {
  const s = bruto.replace(/[^0-9A-Za-z|]/g, '');
  if (s.length < 32 || !/^[Ee]/.test(s)) return null;
  const numeros = digitos(s.slice(1, 21));
  const fim = s.slice(21, 32);
  return /^\d{20}$/.test(numeros) && /^[0-9A-Za-z]{11}$/.test(fim) ? `E${numeros}${fim}` : null;
}

function lerIdentificacao(linhas: string[]): string | undefined {
  const rotulo =
    /^.*?(id(?:entificacao|entificador)?(?: da)? ?(?:transacao|pix)?|end[ -]?to[ -]?end|autenticacao)(?![a-z]) ?:?/;
  for (let i = 0; i < linhas.length; i += 1) {
    const m = plano(linhas[i]).match(rotulo);
    if (!m) continue;
    const resto = linhas[i].slice(m[0].length);
    // O código pode estar na mesma linha, na seguinte ou quebrado em duas.
    for (const candidato of [
      resto,
      resto + (linhas[i + 1] ?? ''),
      linhas[i + 1] ?? '',
      (linhas[i + 1] ?? '') + (linhas[i + 2] ?? ''),
    ]) {
      const inicio = candidato.search(/[Ee] ?[\dOIl]{8}/);
      const id = inicio >= 0 ? normalizarEndToEnd(candidato.slice(inicio)) : null;
      if (id) return id;
    }
  }
  for (const linha of linhas) {
    const m = linha.match(/(?<![0-9A-Za-z])E[\dOIl]{8}[0-9A-Za-z]{23}(?![0-9A-Za-z])/);
    const id = m ? normalizarEndToEnd(m[0]) : null;
    if (id) return id;
  }
  return undefined;
}

type Lado = 'recebedor' | 'pagador';

const SECOES: Array<[RegExp, Lado]> = [
  [/^(dados de )?(quem pagou|quem enviou|pagador|origem|de)$|^dados do pagador$|^pagou$|^conta de origem$/, 'pagador'],
  [/^(dados de )?(quem recebeu|quem vai receber|recebedor|favorecido|destino|para)$|^dados d[eo] (recebedor|favorecido|destinatario)$|^recebeu$|^dados de quem$|^destinatario$|^conta de destino$/, 'recebedor'],
];

const ROTULO_QUALQUER =
  /^(nome|n0me|cpf|cnpj|institui|banco |agencia|conta|chave|tipo|valor|data|horario|hora |id |identifica|descricao|mensagem|documento|tarifa|sobre|dados|quem|autentica|n. de controle|empresa|debitado|midia|comprovante|ouvidoria|sac )/;

function secaoDe(linha: string): Lado | null {
  const limpa = plano(linha).replace(/[^a-z ]/g, '').trim();
  return SECOES.find(([padrao]) => padrao.test(limpa))?.[1] ?? null;
}

/** CPF completo é mascarado; texto que não parece documento fica em branco. */
function documentoSeguro(bruto: string): string | undefined {
  const m = bruto.match(/[\d*•xX][\d*•xX./ -]{9,20}[\d*•xX]/);
  if (!m) return undefined;
  const texto = m[0].replace(/\s+/g, '').replace(/[•xX]/g, '*');
  const numeros = texto.replace(/\D/g, '');
  if (numeros.length === 11 && !texto.includes('*') && !texto.includes('/')) {
    return `***.${numeros.slice(3, 6)}.${numeros.slice(6, 9)}-**`;
  }
  return numeros.length >= 5 ? texto : undefined;
}

const ROTULO_PARTE =
  /^(nome(?: do (?:recebedor|favorecido|destinatario|pagador))?|n0me|favorecido|destinatario|recebedor|pagador|empresa|cpf ?\/ ?cnpj|cnpj ?\/ ?cpf|cpf|cnpj|institui[a-z]*(?: (?:de )?(?:destino|origem))?|banco(?: (?:de )?(?:destino|origem))?)(?![a-z]) ?[:-]?/;

function lerPartes(linhas: string[]): DetalhesPagamento {
  const detalhes: DetalhesPagamento = {};
  const definir = (campo: keyof DetalhesPagamento, valor: string | undefined, max = 120) => {
    const limpo = valor?.trim().slice(0, max);
    if (limpo && !detalhes[campo]) detalhes[campo] = limpo;
  };
  const ehValor = (texto: string | undefined): texto is string =>
    Boolean(texto) && !secaoDe(texto!) && !ROTULO_QUALQUER.test(plano(texto!));
  let lado: Lado | null = null;
  for (let i = 0; i < linhas.length; i += 1) {
    const secao = secaoDe(linhas[i]);
    if (secao) {
      lado = secao;
      continue;
    }
    const rotulo = plano(linhas[i]).match(ROTULO_PARTE);
    if (!rotulo) continue;
    const nomeRotulo = rotulo[1];
    let valor = linhas[i].slice(rotulo[0].length).trim();
    let usadas = 0;
    if (!valor && ehValor(linhas[i + 1])) {
      valor = linhas[i + 1];
      usadas = 1;
    }
    const doDestino = /destino/.test(nomeRotulo);
    const daOrigem = /origem/.test(nomeRotulo);
    if (/^(nome|n0me|favorecido|destinatario|recebedor|pagador|empresa)/.test(nomeRotulo)) {
      // Nome longo quebra em duas linhas.
      const proxima = linhas[i + 1 + usadas];
      if (valor && ehValor(proxima) && /^[\p{L} .'&-]+$/u.test(proxima)) {
        valor = `${valor} ${proxima}`;
      }
      const dono: Lado | null = /recebedor|favorecido|destinatario/.test(nomeRotulo)
        ? 'recebedor'
        : /pagador|empresa/.test(nomeRotulo)
          ? 'pagador'
          : lado;
      if (dono) definir(`${dono}Nome`, valor.split('|')[0]);
      // "Empresa: NOME | CNPJ: 00.000..." traz o documento na mesma linha.
      const cnpj = valor.match(/cnpj ?: ?([\d./-]{14,20})/i);
      if (dono && cnpj) definir(`${dono}Documento`, documentoSeguro(cnpj[1]), 24);
    } else if (/cpf|cnpj/.test(nomeRotulo)) {
      if (lado) definir(`${lado}Documento`, documentoSeguro(valor), 24);
    } else {
      const dono: Lado | null = doDestino ? 'recebedor' : daOrigem ? 'pagador' : lado;
      if (dono) definir(`${dono}Instituicao`, valor);
    }
  }
  return detalhes;
}

export function lerComprovante(linhasBrutas: string[]): DadosLidos {
  const linhas = linhasBrutas
    .map((l) => l.normalize('NFC').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const { data, linha } = lerData(linhas);
  const detalhes = lerPartes(linhas);
  const horario = lerHorario(linhas, linha);
  const identificacao = lerIdentificacao(linhas);
  if (horario) detalhes.horario = horario;
  if (identificacao) detalhes.identificacao = identificacao;
  const rotuloDescricao = /^(descricao|mensagem)(?![a-z]) ?:? ?/;
  const comDescricao = linhas.find((l) => rotuloDescricao.test(plano(l)));
  const descricao = comDescricao
    ? comDescricao.slice(plano(comDescricao).match(rotuloDescricao)![0].length).slice(0, 300)
    : '';
  return { valor: lerValor(linhas), data, descricao, detalhes };
}

export const idPixNormalizado = (id: string | undefined) =>
  (id ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);
