import ExcelJS from 'exceljs';
import { nomeExibido } from '../domain/contrapartes';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  type AccountingPreferences,
  type Category,
  type Contraparte,
  type FinancialAccount,
  PAYMENT_METHOD_LABELS,
  TRANSACTION_STATUS_LABELS,
  type Transaction,
} from '../types/accounting';
import { agrupar, fatias } from '../domain/rateio';
import { formatCurrency, formatDate } from './formatters';

interface ExportDatasetParams {
  title: string;
  periodLabel: string;
  fileNameBase: string;
  transactions: Transaction[];
  categories: Category[];
  accounts: FinancialAccount[];
  preferences: AccountingPreferences;
  contrapartes?: Contraparte[];
}

const categoriaTexto = (tx: Transaction, nomes: Map<string, string>, vazio: string) =>
  tx.rateio?.length
    ? `Rateio (${tx.rateio.length})`
    : (tx.categoriaId && nomes.get(tx.categoriaId)) || vazio;

/** Detalhe do rateio: partes e restante. Informativo, não soma de novo nos totais. */
function linhasRateio(
  transactions: Transaction[],
  categorias: Map<string, string>,
  contrapartes: Map<string, string>
) {
  return transactions
    .filter((tx) => tx.rateio?.length)
    .flatMap((tx) =>
      fatias(tx).map((f) => ({
        data: formatDate(f.parte?.data || tx.data),
        lancamento: tx.descricao,
        destino: f.parte
          ? f.parte.descricao
          : 'Restante não detalhado',
        contraparte: (f.contraparteId && contrapartes.get(f.contraparteId)) || '',
        categoria: (f.categoriaId && categorias.get(f.categoriaId)) || 'Sem categoria',
        valor: f.centavos / 100,
      }))
    );
}

function triggerBrowserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function computeSummary(
  transactions: Transaction[],
  categories: Category[]
) {
  let receitas = 0;
  let despesas = 0;
  let manuais = 0;
  let importados = 0;

  const categoryLookup = new Map(categories.map((c) => [c.id, c]));
  const catMap = new Map<
    string,
    { codigo: string; nome: string; tipo: 'Receita' | 'Despesa'; lancamentos: number; total: number }
  >();

  for (const tx of transactions) {
    if (tx.tipo === 'receita') receitas += tx.valor;
    else despesas += tx.valor;

    if (tx.origem === 'manual') manuais += 1;
    else importados += 1;

  }

  for (const grupo of agrupar(transactions, (f) => f.categoriaId ?? '')) {
    const cat = categoryLookup.get(grupo.chave);
    const key = cat ? cat.id : `sem_${grupo.tipo}`;
    const row = catMap.get(key) || {
      codigo: cat?.codigoContabil || '—',
      nome: cat?.nome || 'Sem categoria',
      tipo: grupo.tipo === 'receita' ? 'Receita' : 'Despesa',
      lancamentos: 0,
      total: 0,
    };
    row.lancamentos += grupo.lancamentos;
    row.total = Math.round((row.total + grupo.total) * 100) / 100;
    catMap.set(key, row);
  }

  const saldo = receitas - despesas;
  const margem = receitas > 0 ? (saldo / receitas) * 100 : 0;
  const byCategory = Array.from(catMap.values()).sort((a, b) => b.total - a.total);

  return { receitas, despesas, saldo, margem, manuais, importados, byCategory };
}

export async function exportAccountingExcel({
  title,
  periodLabel,
  fileNameBase,
  transactions,
  categories,
  accounts,
  preferences,
  contrapartes = [],
}: ExportDatasetParams): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = preferences.nomeOrganizacao || 'Sistema Inteligente de Gestão Contábil';
  workbook.created = new Date();

  const summary = computeSummary(transactions, categories);
  const categoryMap = new Map(categories.map((c) => [c.id, c.nome]));
  const accountMap = new Map(accounts.map((a) => [a.id, a.nome]));
  const contraparteMap = new Map(contrapartes.map((c) => [c.id, nomeExibido(c)]));
  const rateio = linhasRateio(transactions, categoryMap, contraparteMap);

  // Aba 1: Resumo Gerencial
  const wsSummary = workbook.addWorksheet('Resumo Gerencial');
  wsSummary.columns = [
    { header: 'Indicador', key: 'label', width: 34 },
    { header: 'Valor', key: 'value', width: 32 },
  ];

  const styleHeaderRow = (row: ExcelJS.Row) => {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    row.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0B1F3A' },
    };
    row.alignment = { vertical: 'middle', horizontal: 'left' };
    row.height = 24;
  };

  styleHeaderRow(wsSummary.getRow(1));

  wsSummary.addRow({ label: 'Relatório', value: title });
  wsSummary.addRow({
    label: 'Organização',
    value: preferences.nomeOrganizacao || 'Não informada',
  });
  wsSummary.addRow({ label: 'CNPJ', value: preferences.cnpj || '—' });
  wsSummary.addRow({ label: 'Competência / Período', value: periodLabel });
  wsSummary.addRow({ label: 'Data de Emissão', value: new Date().toLocaleString('pt-BR') });
  wsSummary.addRow({ label: '', value: '' });

  const rRec = wsSummary.addRow({ label: 'Total de Receitas', value: summary.receitas });
  rRec.getCell('value').numFmt = '"R$ "#,##0.00';

  const rDesp = wsSummary.addRow({ label: 'Total de Despesas', value: summary.despesas });
  rDesp.getCell('value').numFmt = '"R$ "#,##0.00';

  const rSaldo = wsSummary.addRow({ label: 'Resultado Líquido (Saldo)', value: summary.saldo });
  rSaldo.getCell('value').numFmt = '"R$ "#,##0.00';
  rSaldo.font = { bold: true };

  wsSummary.addRow({
    label: 'Margem Operacional',
    value: `${summary.margem.toFixed(1).replace('.', ',')}%`,
  });
  wsSummary.addRow({ label: 'Total de Lançamentos', value: transactions.length });
  wsSummary.addRow({ label: 'Lançamentos Manuais', value: summary.manuais });
  wsSummary.addRow({ label: 'Lançamentos via Importação', value: summary.importados });

  // Aba 2: Lançamentos Detalhados
  const wsTx = workbook.addWorksheet('Lançamentos');
  wsTx.columns = [
    { header: 'Data', key: 'data', width: 14 },
    { header: 'Descrição', key: 'descricao', width: 38 },
    { header: 'Documento', key: 'documento', width: 16 },
    { header: 'Remetente / Destino', key: 'contraparte', width: 30 },
    { header: 'Vulgo', key: 'vulgo', width: 22 },
    { header: 'Tipo', key: 'tipo', width: 12 },
    { header: 'Valor (R$)', key: 'valor', width: 16 },
    { header: 'Categoria', key: 'categoria', width: 24 },
    { header: 'Forma de Pagamento', key: 'formaPagamento', width: 20 },
    { header: 'Conta', key: 'conta', width: 24 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Origem', key: 'origem', width: 14 },
    { header: 'Observação', key: 'observacao', width: 32 },
  ];
  styleHeaderRow(wsTx.getRow(1));

  transactions.forEach((tx) => {
    const row = wsTx.addRow({
      data: formatDate(tx.data),
      descricao: tx.descricao,
      documento: tx.numeroDocumento || '',
      contraparte: (tx.contraparteId && contraparteMap.get(tx.contraparteId)) || '',
      vulgo: tx.vulgo || '—',
      tipo: tx.tipo === 'receita' ? 'Receita' : 'Despesa',
      valor: tx.tipo === 'despesa' ? -tx.valor : tx.valor,
      categoria: categoriaTexto(tx, categoryMap, 'Sem categoria'),
      formaPagamento: PAYMENT_METHOD_LABELS[tx.formaPagamento] || 'Outros',
      conta: tx.contaId ? accountMap.get(tx.contaId) || 'Sem conta' : 'Sem conta',
      status: TRANSACTION_STATUS_LABELS[tx.status] || 'Confirmado',
      origem: tx.origem === 'manual' ? 'Manual' : 'Importação',
      observacao: tx.observacao || '',
    });
    row.getCell('valor').numFmt = '"R$ "#,##0.00;-"R$ "#,##0.00';
  });

  // Aba 3: Demonstrativo por Categoria
  const wsCat = workbook.addWorksheet('Por Categoria');
  wsCat.columns = [
    { header: 'Código', key: 'codigo', width: 14 },
    { header: 'Categoria', key: 'nome', width: 30 },
    { header: 'Natureza', key: 'tipo', width: 14 },
    { header: 'Qtd. Lançamentos', key: 'lancamentos', width: 18 },
    { header: 'Total (R$)', key: 'total', width: 18 },
    { header: 'Participação', key: 'part', width: 16 },
  ];
  styleHeaderRow(wsCat.getRow(1));

  summary.byCategory.forEach((row) => {
    const base = row.tipo === 'Receita' ? summary.receitas : summary.despesas;
    const pct = base > 0 ? (row.total / base) * 100 : 0;
    const added = wsCat.addRow({
      codigo: row.codigo,
      nome: row.nome,
      tipo: row.tipo,
      lancamentos: row.lancamentos,
      total: row.total,
      part: `${pct.toFixed(1).replace('.', ',')}%`,
    });
    added.getCell('total').numFmt = '"R$ "#,##0.00';
  });

  // Aba 4: Rateio (vários destinos de um mesmo lançamento)
  if (rateio.length) {
    const wsRateio = workbook.addWorksheet('Rateio');
    wsRateio.columns = [
      { header: 'Data', key: 'data', width: 14 },
      { header: 'Lançamento', key: 'lancamento', width: 34 },
      { header: 'Destino', key: 'destino', width: 30 },
      { header: 'Remetente / Destino', key: 'contraparte', width: 30 },
      { header: 'Categoria', key: 'categoria', width: 24 },
      { header: 'Valor (R$)', key: 'valor', width: 16 },
    ];
    styleHeaderRow(wsRateio.getRow(1));
    rateio.forEach((linha) => {
      wsRateio.addRow(linha).getCell('valor').numFmt = '"R$ "#,##0.00';
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBrowserDownload(blob, `${fileNameBase}.xlsx`);
}

export function exportAccountingPdf({
  title,
  periodLabel,
  fileNameBase,
  transactions,
  categories,
  accounts,
  preferences,
  contrapartes = [],
}: ExportDatasetParams): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const summary = computeSummary(transactions, categories);
  const categoryMap = new Map(categories.map((c) => [c.id, c.nome]));
  const accountMap = new Map(accounts.map((a) => [a.id, a.nome]));
  const contraparteMap = new Map(contrapartes.map((c) => [c.id, nomeExibido(c)]));
  const rateio = linhasRateio(transactions, categoryMap, contraparteMap);

  // Faixa superior em azul-marinho executivo
  doc.setFillColor(11, 31, 58);
  doc.rect(0, 0, pageWidth, 68, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(title, 36, 30);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const orgLine = [
    preferences.nomeOrganizacao || 'Sistema Inteligente de Gestão Contábil',
    preferences.cnpj ? `CNPJ: ${preferences.cnpj}` : '',
    `Período: ${periodLabel}`,
  ]
    .filter(Boolean)
    .join('  |  ');
  doc.text(orgLine, 36, 49);

  doc.text(`Emitido em ${new Date().toLocaleDateString('pt-BR')}`, pageWidth - 36, 49, {
    align: 'right',
  });

  // Resumo financeiro
  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: 84,
    head: [
      [
        'Receitas',
        'Despesas',
        'Resultado Líquido',
        'Margem',
        'Total de Lançamentos',
        'Manuais / Importados',
      ],
    ],
    body: [
      [
        formatCurrency(summary.receitas),
        formatCurrency(summary.despesas),
        formatCurrency(summary.saldo),
        `${summary.margem.toFixed(1).replace('.', ',')}%`,
        String(transactions.length),
        `${summary.manuais} manuais · ${summary.importados} importados`,
      ],
    ],
    theme: 'grid',
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    styles: { fontSize: 9, cellPadding: 6 },
    margin: { left: 36, right: 36 },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
    ?.finalY ?? 140;

  // Tabela por Categoria
  if (summary.byCategory.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Demonstrativo por Categoria', 36, afterSummaryY + 24);

    autoTable(doc, {
      startY: afterSummaryY + 32,
      head: [['Código', 'Categoria', 'Natureza', 'Lançamentos', 'Total']],
      body: summary.byCategory.map((row) => [
        row.codigo,
        row.nome,
        row.tipo,
        String(row.lancamentos),
        formatCurrency(row.total),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [11, 31, 58], textColor: [255, 255, 255] },
      styles: { fontSize: 8.5, cellPadding: 5 },
      columnStyles: {
        3: { halign: 'right' },
        4: { halign: 'right' },
      },
      margin: { left: 36, right: 36 },
    });
  }

  const afterCatY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
    ?.finalY ?? afterSummaryY + 30;

  // Tabela de Lançamentos
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Detalhamento de Lançamentos', 36, afterCatY + 24);

  autoTable(doc, {
    startY: afterCatY + 32,
    head: [
      [
        'Data',
        'Descrição',
        'Vulgo',
        'Tipo',
        'Categoria',
        'Pagamento',
        'Conta',
        'Status',
        'Origem',
        'Valor',
      ],
    ],
    body: transactions.map((tx) => [
      formatDate(tx.data),
      tx.descricao.slice(0, 48),
      tx.vulgo ? tx.vulgo.slice(0, 22) : '—',
      tx.tipo === 'receita' ? 'Receita' : 'Despesa',
      categoriaTexto(tx, categoryMap, 'Sem cat.'),
      PAYMENT_METHOD_LABELS[tx.formaPagamento] || 'Outros',
      tx.contaId ? accountMap.get(tx.contaId) || '—' : '—',
      TRANSACTION_STATUS_LABELS[tx.status] || 'Confirmado',
      tx.origem === 'manual' ? 'Manual' : 'Importação',
      `${tx.tipo === 'despesa' ? '- ' : '+ '}${formatCurrency(tx.valor)}`,
    ]),
    theme: 'striped',
    headStyles: { fillColor: [11, 31, 58], textColor: [255, 255, 255] },
    styles: { fontSize: 8, cellPadding: 4 },
    columnStyles: {
      9: { halign: 'right' },
    },
    margin: { left: 36, right: 36 },
  });

  if (rateio.length) {
    autoTable(doc, {
      head: [['Data', 'Lançamento rateado', 'Destino', 'Categoria', 'Valor']],
      body: rateio.map((r) => [
        r.data,
        r.lancamento.slice(0, 48),
        r.destino.slice(0, 48),
        r.categoria,
        formatCurrency(r.valor),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [11, 31, 58], textColor: [255, 255, 255] },
      styles: { fontSize: 8, cellPadding: 4 },
      columnStyles: { 4: { halign: 'right' } },
      margin: { left: 36, right: 36 },
    });
  }

  // Numeração de páginas
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i += 1) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Página ${i} de ${totalPages}  ·  Sistema Inteligente de Gestão Contábil`,
      pageWidth - 36,
      doc.internal.pageSize.getHeight() - 20,
      { align: 'right' }
    );
  }

  doc.save(`${fileNameBase}.pdf`);
}
