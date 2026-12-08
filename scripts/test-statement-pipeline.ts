import 'dotenv/config';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import express from 'express';
import { createApiRouter } from '../server.ts';

/**
 * Gera um PDF 1.4 válido mínimo contendo linhas reais de extrato bancário
 * para validar a extração real via biblioteca `unpdf` (PDF.js).
 */
function buildValidBankStatementPdf(lines: string[]): Buffer {
  const escapePdfText = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  const contentCommands = [
    'BT',
    '/F1 10 Tf',
    '40 760 Td',
    '14 TL',
    ...lines.map((line, i) => `${i === 0 ? '' : 'T* '}(${escapePdfText(line)}) Tj`),
    'ET',
  ].join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(contentCommands, 'latin1')} >>\nstream\n${contentCommands}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

/**
 * Gera uma planilha .xlsx real usando ExcelJS com datas nativas do Excel,
 * cabeçalho institucional e valores brasileiros.
 */
async function buildRealXlsxBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Movimentacoes');

  ws.addRow(['Itaú Unibanco - Relatório de Movimentações Financeiras']);
  ws.addRow(['Agência: 0412 / Conta Corrente: 98765-4']);
  ws.addRow(['Período: 01/12/2026 a 10/12/2026']);
  ws.addRow([]);
  ws.addRow(['Data', 'Histórico', 'Favorecido', 'Nº Doc', 'Valor', 'Saldo']);
  ws.addRow([
    new Date(Date.UTC(2026, 11, 1)),
    'CREDITO RECEBIMENTO SERVICOS CONTABEIS',
    'Empresa Horizonte LTDA',
    'NF-1042',
    'R$ 6.250,00',
    'R$ 16.250,00',
  ]);
  ws.addRow([
    '03/12/2026',
    'PAGAMENTO BOLETO FORNECEDOR',
    'Papelaria Central S/A',
    'DOC-8812',
    -740.5,
    15509.5,
  ]);
  ws.addRow([
    '05/12/2026',
    'TRANSF MESMA TITULARIDADE CONTA RESERVA',
    'Conta Reserva Itaú',
    'TR-0091',
    '-1.200,00',
    '14.309,50',
  ]);

  const raw = await wb.xlsx.writeBuffer();
  return Buffer.from(raw as ArrayBuffer);
}

/**
 * Gera um arquivo binário OLE2 + BIFF8 (.xls) válido mínimo com SST, LABELSST e NUMBER
 * para testar o leitor binário nativo de .xls sem dependências externas.
 */
function buildMinimalBinaryBiff8Xls(): Buffer {
  const biffRecord = (opcode: number, payload: Buffer): Buffer => {
    const hdr = Buffer.alloc(4);
    hdr.writeUInt16LE(opcode, 0);
    hdr.writeUInt16LE(payload.length, 2);
    return Buffer.concat([hdr, payload]);
  };

  const makeBof = (substreamType: number): Buffer => {
    const p = Buffer.alloc(16);
    p.writeUInt16LE(0x0600, 0);
    p.writeUInt16LE(substreamType, 2);
    return biffRecord(0x0809, p);
  };

  const strings = [
    'Data',
    'Descricao',
    'Valor',
    'Saldo',
    '02/12/2026',
    'PAGAMENTO ENERGIA ENEL SP',
    '04/12/2026',
    'RECEBIMENTO CLIENTE OMEGA',
  ];

  // SST record
  const sstParts: Buffer[] = [];
  const sstHeader = Buffer.alloc(8);
  sstHeader.writeUInt32LE(strings.length, 0);
  sstHeader.writeUInt32LE(strings.length, 4);
  sstParts.push(sstHeader);
  for (const s of strings) {
    const bytes = Buffer.from(s, 'latin1');
    const rec = Buffer.alloc(3 + bytes.length);
    rec.writeUInt16LE(bytes.length, 0);
    rec[2] = 0x00; // compressed Latin1
    bytes.copy(rec, 3);
    sstParts.push(rec);
  }
  const sstRec = biffRecord(0x00fc, Buffer.concat(sstParts));

  const labelSst = (row: number, col: number, sstIdx: number): Buffer => {
    const p = Buffer.alloc(10);
    p.writeUInt16LE(row, 0);
    p.writeUInt16LE(col, 2);
    p.writeUInt16LE(0, 4);
    p.writeUInt32LE(sstIdx, 6);
    return biffRecord(0x00fd, p);
  };

  const numberCell = (row: number, col: number, val: number): Buffer => {
    const p = Buffer.alloc(14);
    p.writeUInt16LE(row, 0);
    p.writeUInt16LE(col, 2);
    p.writeUInt16LE(0, 4);
    p.writeDoubleLE(val, 6);
    return biffRecord(0x0203, p);
  };

  const eofRec = biffRecord(0x000a, Buffer.alloc(0));

  const workbookStream = Buffer.concat([
    // Workbook globals substream
    makeBof(0x0005),
    sstRec,
    eofRec,
    // Worksheet substream
    makeBof(0x0010),
    labelSst(0, 0, 0),
    labelSst(0, 1, 1),
    labelSst(0, 2, 2),
    labelSst(0, 3, 3),
    labelSst(1, 0, 4),
    labelSst(1, 1, 5),
    numberCell(1, 2, -412.35),
    numberCell(1, 3, 9587.65),
    labelSst(2, 0, 6),
    labelSst(2, 1, 7),
    numberCell(2, 2, 3150.0),
    numberCell(2, 3, 12737.65),
    eofRec,
  ]);

  // Empacota stream "Workbook" em container OLE2 (setores de 512 bytes)
  // Para evitar MiniStream, preenche o stream até >= 4096 bytes (8 setores)
  const sectorSize = 512;
  const paddedStreamLen = Math.max(4096, Math.ceil(workbookStream.length / sectorSize) * sectorSize);
  const paddedStream = Buffer.alloc(paddedStreamLen);
  workbookStream.copy(paddedStream);
  const streamSectors = paddedStreamLen / sectorSize;

  // Layout dos setores:
  // Setor 0: FAT
  // Setor 1: Directory
  // Setores 2 .. (2 + streamSectors - 1): Workbook stream
  const header = Buffer.alloc(sectorSize, 0);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0);
  header.writeUInt16LE(0x003e, 24); // minor version
  header.writeUInt16LE(0x0003, 26); // major version 3
  header.writeUInt16LE(0xfffe, 28); // little endian
  header.writeUInt16LE(9, 30); // sector shift (512)
  header.writeUInt16LE(6, 32); // mini sector shift (64)
  header.writeUInt32LE(1, 44); // total FAT sectors
  header.writeInt32LE(1, 48); // first directory sector
  header.writeUInt32LE(4096, 56); // mini stream cutoff
  header.writeInt32LE(-2, 60); // first mini FAT sector (ENDOFCHAIN)
  header.writeUInt32LE(0, 64); // total mini FAT sectors
  header.writeInt32LE(-2, 68); // first DIFAT sector
  header.writeUInt32LE(0, 72); // total DIFAT sectors
  for (let i = 0; i < 109; i += 1) {
    header.writeInt32LE(i === 0 ? 0 : -1, 76 + i * 4);
  }

  const fat = Buffer.alloc(sectorSize);
  for (let i = 0; i < sectorSize / 4; i += 1) fat.writeInt32LE(-1, i * 4);
  fat.writeInt32LE(-3, 0); // sector 0 = FATSECT
  fat.writeInt32LE(-2, 4); // sector 1 = Directory ENDOFCHAIN
  for (let i = 0; i < streamSectors; i += 1) {
    const secId = 2 + i;
    fat.writeInt32LE(i === streamSectors - 1 ? -2 : secId + 1, secId * 4);
  }

  const dir = Buffer.alloc(sectorSize, 0);
  // Entry 0: Root Entry
  const rootName = Buffer.from('Root Entry\0', 'utf16le');
  rootName.copy(dir, 0);
  dir.writeUInt16LE(rootName.length, 64);
  dir[66] = 5; // Root Storage
  dir.writeInt32LE(-1, 68);
  dir.writeInt32LE(-1, 72);
  dir.writeInt32LE(1, 76); // child = entry 1
  dir.writeInt32LE(-2, 116);
  dir.writeUInt32LE(0, 120);

  // Entry 1: Workbook
  const wbName = Buffer.from('Workbook\0', 'utf16le');
  wbName.copy(dir, 128);
  dir.writeUInt16LE(wbName.length, 128 + 64);
  dir[128 + 66] = 2; // Stream
  dir.writeInt32LE(-1, 128 + 68);
  dir.writeInt32LE(-1, 128 + 72);
  dir.writeInt32LE(-1, 128 + 76);
  dir.writeInt32LE(2, 128 + 116); // start sector 2
  dir.writeUInt32LE(paddedStreamLen, 128 + 120);

  return Buffer.concat([header, fat, dir, paddedStream]);
}

async function uploadToExtract(
  baseUrl: string,
  filename: string,
  content: Buffer,
  mimeType: string,
  existingHashes: string[] = []
) {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(content)], { type: mimeType });
  form.append('file', blob, filename);
  if (existingHashes.length > 0) {
    form.append('existingHashes', JSON.stringify(existingHashes));
  }

  const response = await fetch(`${baseUrl}/api/statements/extract`, {
    method: 'POST',
    body: form,
  });

  const data = await response.json();
  return { status: response.status, data };
}

async function runTests() {
  let server: import('node:http').Server | null = null;
  let baseUrl = process.env.TEST_BASE_URL?.trim() || '';

  if (!baseUrl) {
    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.use(
      '/api',
      createApiRouter(
        {
          verificarToken: async () => ({ uid: 'teste', email: 'teste@exemplo.test' }),
          papelDoMembro: async () => 'operador',
        },
        { limitePorMinuto: 1000 }
      )
    );
    // As rotas exigem login: o teste envia um token fictício aceito pelo verificador acima.
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = (input, init = {}) => {
      const headers = new Headers(init.headers);
      headers.set('Authorization', 'Bearer teste');
      return fetchOriginal(input, { ...init, headers });
    };

    server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Falha ao obter porta do servidor de teste.');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  }

  try {
    console.log('1. Testando /api/health...');
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.deepEqual(await healthRes.json(), { ok: true });
    console.log('   OK');

    console.log('2. Testando rejeição de formato inválido...');
    const badRes = await uploadToExtract(
      baseUrl,
      'invalido.txt',
      Buffer.from('conteudo qualquer'),
      'text/plain'
    );
    assert.equal(badRes.status, 400);
    assert.ok(typeof badRes.data.error === 'string');
    console.log(`   OK (HTTP 400: ${badRes.data.error})`);

    console.log('3. Testando extração real de CSV (padrão brasileiro + favorecido + doc + duplicata)...');
    const csvSample = [
      'Banco Bradesco - Extrato Mensal',
      'Agência: 2345 / Conta: 11223-4',
      'Data;Historico;Favorecido;Documento;Valor;Saldo',
      '01/12/2026;RECEBIMENTO CLIENTE ALPHA SERVICOS LTDA;Alpha Servicos;NF-101;R$ 8.500,00;18.500,00',
      '02/12/2026;PAGAMENTO ALUGUEL SALA COMERCIAL;Imobiliaria Paulista;BL-202;-2.400,00;16.100,00',
      '03/12/2026;DARF IMPOSTO FEDERAL SIMPLES NACIONAL;Receita Federal;DARF-1226;-980,50;15.119,50',
      '04/12/2026;RESTAURANTE SABOR DO DIA ALMOCO EQUIPE;Sabor do Dia;CUP-77;-145,90;14.973,60',
      '04/12/2026;RESTAURANTE SABOR DO DIA ALMOCO EQUIPE;Sabor do Dia;CUP-77;-145,90;14.827,70',
      '05/12/2026;TRANSF ENTRE CONTAS MESMA TITULARIDADE ITAU PJ;;TR-55;-1.500,00;13.327,70',
      '06/12/2026;PIX ENVIADO;;; -350,00;12.977,70',
    ].join('\n');

    const csvRes = await uploadToExtract(
      baseUrl,
      'extrato_dezembro.csv',
      Buffer.from(csvSample, 'utf8'),
      'text/csv'
    );
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.data.formato, 'CSV');
    assert.equal(csvRes.data.instituicaoDetectada, 'Bradesco');
    assert.equal(csvRes.data.contaDetectada, 'Ag. 2345 · Conta 11223-4');
    assert.equal(csvRes.data.periodoAbrangido, '01/12/2026 a 06/12/2026');
    assert.equal(csvRes.data.movimentacoes.length, 7);
    assert.equal(csvRes.data.movimentacoes[0].estabelecimento, 'Alpha Servicos');
    assert.equal(csvRes.data.movimentacoes[0].numeroDocumento, 'NF-101');
    assert.equal(csvRes.data.movimentacoes[4].possivelDuplicata, true);
    console.log(
      `   OK (${csvRes.data.movimentacoes.length} mov., banco=${csvRes.data.instituicaoDetectada}, conta=${csvRes.data.contaDetectada})`
    );

    console.log('4. Testando extração real de OFX (conta, período, documento, saldo e duplicata cruzada)...');
    const ofxSample = `OFXHEADER:100
DATA:OFXSGML
<OFX>
  <SIGNONMSGSRSV1>
    <SONRS>
      <FI><ORG>Banco do Brasil</ORG></FI>
    </SONRS>
  </SIGNONMSGSRSV1>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <STMTRS>
        <BANKACCTFROM>
          <BANKID>001</BANKID>
          <BRANCHID>1234</BRANCHID>
          <ACCTID>56789-0</ACCTID>
        </BANKACCTFROM>
        <BANKTRANLIST>
          <DTSTART>20261201</DTSTART>
          <DTEND>20261206</DTEND>
          <STMTTRN>
            <TRNTYPE>CREDIT</TRNTYPE>
            <DTPOSTED>20261201120000</DTPOSTED>
            <TRNAMT>8500.00</TRNAMT>
            <FITID>20261201001</FITID>
            <CHECKNUM>DOC-9001</CHECKNUM>
            <MEMO>RECEBIMENTO CLIENTE ALPHA SERVICOS LTDA</MEMO>
          </STMTTRN>
          <STMTTRN>
            <TRNTYPE>DEBIT</TRNTYPE>
            <DTPOSTED>20261205120000</DTPOSTED>
            <TRNAMT>-4200.00</TRNAMT>
            <FITID>20261205002</FITID>
            <NAME>FOLHA SALARIAL</NAME>
            <MEMO>FOLHA DE PAGAMENTO SALARIOS DEZEMBRO</MEMO>
          </STMTTRN>
        </BANKTRANLIST>
        <LEDGERBAL>
          <BALAMT>14300.00</BALAMT>
        </LEDGERBAL>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

    const firstCsvHash = csvRes.data.movimentacoes[0].hashUnico as string;
    const ofxRes = await uploadToExtract(
      baseUrl,
      'extrato_bb.ofx',
      Buffer.from(ofxSample, 'utf8'),
      'application/x-ofx',
      [firstCsvHash]
    );
    assert.equal(ofxRes.status, 200);
    assert.equal(ofxRes.data.formato, 'OFX');
    assert.equal(ofxRes.data.instituicaoDetectada, 'Banco do Brasil');
    assert.equal(ofxRes.data.periodoAbrangido, '01/12/2026 a 06/12/2026');
    assert.equal(ofxRes.data.movimentacoes[0].numeroDocumento, 'DOC-9001');
    assert.equal(ofxRes.data.movimentacoes[0].possivelDuplicata, true);
    assert.equal(ofxRes.data.movimentacoes[1].estabelecimento, 'FOLHA SALARIAL');
    console.log(
      `   OK (${ofxRes.data.movimentacoes.length} mov., período=${ofxRes.data.periodoAbrangido}, saldoFinal=${ofxRes.data.saldoFinal})`
    );

    console.log('5. Testando extração real de XLSX (ExcelJS nativo com datas, moedas BR e metadados)...');
    const xlsxBuffer = await buildRealXlsxBuffer();
    const xlsxRes = await uploadToExtract(
      baseUrl,
      'relatorio_itau.xlsx',
      xlsxBuffer,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    assert.equal(xlsxRes.status, 200);
    assert.equal(xlsxRes.data.formato, 'XLSX');
    assert.equal(xlsxRes.data.instituicaoDetectada, 'Itaú');
    assert.equal(xlsxRes.data.contaDetectada, 'Ag. 0412 · Conta 98765-4');
    assert.equal(xlsxRes.data.periodoAbrangido, '01/12/2026 a 10/12/2026');
    assert.equal(xlsxRes.data.movimentacoes.length, 3);
    assert.equal(xlsxRes.data.movimentacoes[0].data, '2026-12-01');
    assert.equal(xlsxRes.data.movimentacoes[0].valor, 6250);
    assert.equal(xlsxRes.data.movimentacoes[0].estabelecimento, 'Empresa Horizonte LTDA');
    assert.equal(xlsxRes.data.movimentacoes[0].numeroDocumento, 'NF-1042');
    assert.equal(xlsxRes.data.movimentacoes[1].tipo, 'despesa');
    assert.equal(xlsxRes.data.movimentacoes[1].valor, 740.5);
    assert.equal(xlsxRes.data.saldoFinal, 14309.5);
    console.log(
      `   OK (${xlsxRes.data.movimentacoes.length} mov., banco=${xlsxRes.data.instituicaoDetectada}, conta=${xlsxRes.data.contaDetectada})`
    );

    console.log('6. Testando extração real de XLS (tabela HTML bancária + binário OLE2/BIFF8)...');
    const htmlXls = `<html><body>
      <table>
        <tr><td colspan="4">Santander - Extrato Conta Corrente</td></tr>
        <tr><th>Data</th><th>Historico</th><th>Valor</th><th>Saldo</th></tr>
        <tr><td>02/12/2026</td><td>COMPRA CARTAO DEBITO POSTO SHELL</td><td>-220,00</td><td>4.780,00</td></tr>
        <tr><td>04/12/2026</td><td>PIX RECEBIDO CLIENTE GAMA</td><td>1.850,00</td><td>6.630,00</td></tr>
      </table>
    </body></html>`;
    const htmlXlsRes = await uploadToExtract(
      baseUrl,
      'extrato_santander.xls',
      Buffer.from(htmlXls, 'utf8'),
      'application/vnd.ms-excel'
    );
    assert.equal(htmlXlsRes.status, 200);
    assert.equal(htmlXlsRes.data.formato, 'XLS');
    assert.equal(htmlXlsRes.data.instituicaoDetectada, 'Santander');
    assert.equal(htmlXlsRes.data.movimentacoes.length, 2);
    assert.equal(htmlXlsRes.data.movimentacoes[0].valor, 220);
    assert.equal(htmlXlsRes.data.movimentacoes[1].valor, 1850);

    const biffXlsBuffer = buildMinimalBinaryBiff8Xls();
    const biffXlsRes = await uploadToExtract(
      baseUrl,
      'planilha_legada.xls',
      biffXlsBuffer,
      'application/vnd.ms-excel'
    );
    assert.equal(biffXlsRes.status, 200);
    assert.equal(biffXlsRes.data.formato, 'XLS');
    assert.equal(biffXlsRes.data.movimentacoes.length, 2);
    assert.equal(biffXlsRes.data.movimentacoes[0].data, '2026-12-02');
    assert.equal(biffXlsRes.data.movimentacoes[0].valor, 412.35);
    assert.equal(biffXlsRes.data.movimentacoes[0].tipo, 'despesa');
    assert.equal(biffXlsRes.data.movimentacoes[1].valor, 3150);
    assert.equal(biffXlsRes.data.movimentacoes[1].tipo, 'receita');
    console.log(
      `   OK (HTML-XLS=${htmlXlsRes.data.movimentacoes.length} mov., Binário BIFF8-XLS=${biffXlsRes.data.movimentacoes.length} mov.)`
    );

    console.log('7. Testando extração real de PDF digital via unpdf...');
    const pdfBuffer = buildValidBankStatementPdf([
      'Banco Inter - Extrato de Conta Corrente PJ',
      'Agencia: 0001 / Conta: 445566-7',
      'Periodo: 01/12/2026 a 07/12/2026',
      '01/12/2026 Saldo Anterior 10.000,00',
      '02/12/2026 FORNECEDOR DISTRIBUIDORA CENTRAL LTDA DOC 7741 -1.320,00 8.680,00',
      '03/12/2026 ENERGISA ENERGIA ELETRICA SERVICOS -489,35 8.190,65',
      '05/12/2026 TED RECEBIDA CLIENTE BETA CONSULTORIA 5.200,00 13.390,65',
    ]);

    const pdfRes = await uploadToExtract(
      baseUrl,
      'extrato_inter.pdf',
      pdfBuffer,
      'application/pdf'
    );
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.data.formato, 'PDF');
    assert.equal(pdfRes.data.instituicaoDetectada, 'Banco Inter');
    assert.equal(pdfRes.data.contaDetectada, 'Ag. 0001 · Conta 445566-7');
    assert.equal(pdfRes.data.periodoAbrangido, '01/12/2026 a 07/12/2026');
    assert.equal(pdfRes.data.usouOcr, false);
    assert.equal(pdfRes.data.movimentacoes.length, 3);
    assert.equal(pdfRes.data.movimentacoes[0].numeroDocumento, '7741');
    console.log(
      `   OK (${pdfRes.data.movimentacoes.length} mov., conta=${pdfRes.data.contaDetectada}, período=${pdfRes.data.periodoAbrangido})`
    );

    console.log('8. Testando interpretação inteligente com Gemini API (/api/statements/classify)...');
    if (!process.env.GEMINI_API_KEY?.trim()) {
      console.log(
        '   AVISO: GEMINI_API_KEY ausente no ambiente de shell; testando resposta de erro explícita (HTTP 503)...'
      );
      const noKeyRes = await fetch(`${baseUrl}/api/statements/classify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions: csvRes.data.movimentacoes,
          categories: [],
          accounts: [],
          existingTransactions: [],
        }),
      });
      assert.equal(noKeyRes.status, 503);
      console.log('   OK (erro propagado corretamente sem simular resultado)');
    } else {
      const classifyRes = await fetch(`${baseUrl}/api/statements/classify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactions: csvRes.data.movimentacoes,
          categories: [],
          accounts: [
            {
              id: 'cta-1',
              nome: 'Conta Corrente Itaú PJ',
              instituicao: 'Itaú',
              tipoConta: 'corrente',
            },
          ],
          existingTransactions: [
            {
              data: '2026-11-02',
              descricao: 'PAGAMENTO ALUGUEL SALA COMERCIAL',
              valor: 2400,
              tipo: 'despesa',
            },
          ],
        }),
      });
      const classified = (await classifyRes.json()) as {
        error?: string;
        totalProcessado?: number;
        totalRevisaoPendente?: number;
        totalPossiveisDuplicatas?: number;
        totalRecorrentes?: number;
        totalTransferenciasInternas?: number;
        movimentacoes?: Array<{
          descricao: string;
          estabelecimento: string;
          vulgoSugerido: string;
          tipo: string;
          categoriaSugerida: string;
          observacaoExplicativa: string;
          recorrente: boolean;
          transferenciaInterna: boolean;
          confiancaIa: number;
          requerRevisao: boolean;
          possivelDuplicata: boolean;
        }>;
      };
      assert.equal(
        classifyRes.status,
        200,
        `Esperado HTTP 200 na classificação Gemini, recebido ${classifyRes.status}: ${classified.error}`
      );
      assert.equal(classified.totalProcessado, 7);
      assert.ok(Array.isArray(classified.movimentacoes));

      classified.movimentacoes!.forEach((m, idx) => {
        console.log(
          `     [${idx}] ${m.descricao} -> ${m.tipo} | cat="${m.categoriaSugerida}" | vulgo="${m.vulgoSugerido}" | rec=${m.recorrente} | transf=${m.transferenciaInterna} | rev=${m.requerRevisao}`
        );
      });

      const rentTx = classified.movimentacoes![1];
      const internalTransferTx = classified.movimentacoes![5];
      const ambiguousPix = classified.movimentacoes![6];

      assert.equal(
        rentTx.recorrente,
        true,
        'Aluguel recorrente em histórico deve ser marcado como recorrente'
      );
      assert.equal(
        internalTransferTx.transferenciaInterna,
        true,
        'Transferência de mesma titularidade para conta própria deve ser sinalizada como transferenciaInterna'
      );
      assert.equal(
        ambiguousPix.requerRevisao,
        true,
        'Lançamento genérico "PIX ENVIADO" deve ser sinalizado para revisão'
      );
      console.log(
        `   OK (total=${classified.totalProcessado}, rec=${classified.totalRecorrentes}, transf=${classified.totalTransferenciasInternas}, rev=${classified.totalRevisaoPendente})`
      );
    }

    console.log('\nTodos os testes reais (CSV, OFX, XLSX, XLS HTML/BIFF8, PDF e Gemini IA) passaram com sucesso.');
  } finally {
    server?.close();
  }
}

runTests().catch((err) => {
  console.error('Falha nos testes:', err);
  process.exit(1);
});
