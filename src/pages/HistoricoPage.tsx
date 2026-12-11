import { useMemo, useState } from 'react';
import { FimDaLista, useRolagemInfinita } from '../hooks/useRolagemInfinita';
import {
  ClipboardCheck,
  Eye,
  FileSpreadsheet,
  FileText,
  FileUp,
  Search,
  Trash2,
} from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { useAccounting } from '../context/AccountingContext';
import type {
  ImportRecord,
  ImportStatus,
  SupportedFileFormat,
} from '../types/accounting';
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatFileSize,
} from '../utils/formatters';

const STATUS_LABELS: Record<ImportStatus, { label: string; colorClass: string }> = {
  aguardando_leitura: {
    label: 'Aguardando leitura',
    colorClass: 'text-slate-600 dark:text-slate-300',
  },
  aguardando_revisao: {
    label: 'Aguardando revisão',
    colorClass: 'text-amber-700 dark:text-amber-400',
  },
  processado: {
    label: 'Processado',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
  },
  erro: {
    label: 'Erro de leitura',
    colorClass: 'text-red-700 dark:text-red-400',
  },
};

export function HistoricoPage() {
  const {
    imports,
    categories,
    deleteImportRecord,
    setActiveReviewImportId,
    setActiveRoute,
  } = useAccounting();

  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'todos' | SupportedFileFormat>('todos');
  const [selectedRecord, setSelectedRecord] = useState<ImportRecord | null>(null);

  const categoryNameById = useMemo(
    () => new Map(categories.map((c) => [c.id, c.nome])),
    [categories]
  );

  const filteredImports = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return imports.filter((item) => {
      if (formatFilter !== 'todos' && item.formato !== formatFilter) return false;
      if (!query) return true;
      return (
        item.nomeArquivo.toLowerCase().includes(query) ||
        item.instituicao.toLowerCase().includes(query) ||
        item.periodoReferencia.toLowerCase().includes(query)
      );
    });
  }, [imports, searchQuery, formatFilter]);

  const rolagemImports = useRolagemInfinita(filteredImports.length, `${searchQuery}|${formatFilter}`, 50);

  const counts = useMemo(() => {
    const revisao = imports.filter(
      (i) => i.status === 'aguardando_revisao' || i.status === 'aguardando_leitura'
    ).length;
    const processados = imports.filter((i) => i.status === 'processado').length;
    const totalExtraidas = imports.reduce(
      (sum, item) => sum + (item.quantidadeMovimentacoes || 0),
      0
    );
    return { total: imports.length, revisao, processados, totalExtraidas };
  }, [imports]);

  const handleOpenReview = (recordId: string) => {
    setActiveReviewImportId(recordId);
    setActiveRoute('importacao');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Histórico de Importações
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Registro completo dos extratos enviados, status de processamento e consulta das movimentações extraídas.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveRoute('importacao')}
          className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap shrink-0"
        >
          <FileUp className="h-4 w-4" strokeWidth={1.75} />
          Enviar novo extrato
        </button>
      </div>

      {/* Summary counters */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Arquivos importados</p>
          <p className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
            {counts.total}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Processados e salvos</p>
          <p className="mt-1.5 text-xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums-mono">
            {counts.processados}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Aguardando revisão</p>
          <p className="mt-1.5 text-xl font-semibold text-amber-700 dark:text-amber-400 tabular-nums-mono">
            {counts.revisao}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">Movimentações extraídas</p>
          <p className="mt-1.5 text-xl font-semibold text-brand tabular-nums-mono">
            {counts.totalExtraidas}
          </p>
        </div>
      </div>

      {/* Filter & table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500 dark:text-slate-400"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar arquivo ou instituição..."
              aria-label="Buscar histórico de importações"
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pr-3 pl-9 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Filtrar por formato"
            className="inline-flex flex-wrap items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-0.5"
          >
            {(['todos', 'PDF', 'XLS', 'XLSX', 'CSV', 'OFX'] as const).map((format) => (
              <button
                key={format}
                type="button"
                onClick={() => setFormatFilter(format)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  formatFilter === format
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {format === 'todos' ? 'Todos' : format}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="px-5 py-3">Arquivo</th>
                <th className="px-4 py-3">Formato</th>
                <th className="px-4 py-3">Instituição / Conta</th>
                <th className="px-4 py-3">Competência</th>
                <th className="px-4 py-3">Data de Envio</th>
                <th className="px-4 py-3 text-right">Lançamentos</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredImports.length > 0 ? (
                filteredImports.slice(0, rolagemImports.visiveis).map((record) => {
                  const Icon =
                    record.formato === 'CSV' ||
                    record.formato === 'XLS' ||
                    record.formato === 'XLSX'
                      ? FileSpreadsheet
                      : FileText;
                  const statusMeta = STATUS_LABELS[record.status];

                  return (
                    <tr key={record.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2.5">
                          <Icon
                            className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400"
                            strokeWidth={1.75}
                          />
                          <div className="min-w-0">
                            <span className="block max-w-[220px] truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                              {record.nomeArquivo}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums-mono">
                              {formatFileSize(record.tamanhoBytes)}
                              {record.usouOcr ? ' · OCR' : ''}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-xs font-semibold text-brand tabular-nums-mono">
                        {record.formato}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-700 dark:text-slate-300">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {record.instituicao}
                        </span>
                        {record.contaReferencia && record.contaReferencia !== '—' && (
                          <>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-600" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">{record.contaReferencia}</span>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                        {record.periodoAbrangido || record.periodoReferencia}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                        {formatDateTime(record.enviadoEm)}
                      </td>
                      <td className="px-4 py-3.5 text-right text-xs text-slate-700 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                        {record.status === 'processado' &&
                        typeof record.quantidadeConfirmadas === 'number'
                          ? `${record.quantidadeConfirmadas} / ${record.quantidadeMovimentacoes}`
                          : record.quantidadeMovimentacoes}
                      </td>
                      <td className="px-4 py-3.5 text-xs font-medium whitespace-nowrap">
                        <span className={statusMeta.colorClass}>{statusMeta.label}</span>
                      </td>
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {record.status === 'aguardando_revisao' &&
                            record.movimentacoesExtraidas &&
                            record.movimentacoesExtraidas.length > 0 && (
                              <button
                                type="button"
                                onClick={() => handleOpenReview(record.id)}
                                aria-label={`Revisar ${record.nomeArquivo}`}
                                title="Retomar revisão"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium text-brand transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50"
                              >
                                <ClipboardCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                                Revisar
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => setSelectedRecord(record)}
                            aria-label={`Ver detalhes de ${record.nomeArquivo}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100"
                          >
                            <Eye className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteImportRecord(record.id)}
                            aria-label={`Remover ${record.nomeArquivo}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 dark:text-slate-400 transition-colors hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={8} className="px-6 py-16 text-center">
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      {imports.length === 0
                        ? 'Nenhum arquivo importado registrado'
                        : 'Nenhum arquivo encontrado para o filtro selecionado'}
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                      {imports.length === 0
                        ? 'Envie documentos em PDF (com OCR), XLS, XLSX, CSV ou OFX na tela de Importação para processar e consultar os resultados aqui.'
                        : 'Ajuste o campo de busca ou o filtro de formato.'}
                    </p>
                    {imports.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveRoute('importacao')}
                        className="mt-5 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover whitespace-nowrap"
                      >
                        <FileUp className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Ir para Importação de Extratos
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <FimDaLista rolagem={rolagemImports} />
        </div>
      </div>

      {/* Record detail modal with stored extracted transactions */}
      <Modal
        open={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        title="Resultados do Processamento"
        description="Metadados do arquivo enviado e movimentações armazenadas nesta importação."
        maxWidthClass="max-w-4xl"
      >
        {selectedRecord && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 border-b border-slate-200 dark:border-slate-800 pb-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Arquivo</p>
                <p className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100 break-all">
                  {selectedRecord.nomeArquivo}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums-mono">
                  {selectedRecord.formato} · {formatFileSize(selectedRecord.tamanhoBytes)}
                  {selectedRecord.usouOcr ? ' · OCR' : ''}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Instituição e Período</p>
                <p className="mt-0.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                  {selectedRecord.instituicao}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums-mono">
                  {selectedRecord.periodoAbrangido || selectedRecord.periodoReferencia} ·{' '}
                  {formatDateTime(selectedRecord.enviadoEm)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Status e Lançamentos</p>
                <p
                  className={`mt-0.5 text-xs font-semibold ${
                    STATUS_LABELS[selectedRecord.status].colorClass
                  }`}
                >
                  {STATUS_LABELS[selectedRecord.status].label}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums-mono">
                  {selectedRecord.quantidadeMovimentacoes} extraídas
                  {typeof selectedRecord.quantidadeDuplicadas === 'number' &&
                  selectedRecord.quantidadeDuplicadas > 0
                    ? ` · ${selectedRecord.quantidadeDuplicadas} duplicadas`
                    : ''}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">Totais Consolidados</p>
                <p className="mt-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 tabular-nums-mono">
                  + {formatCurrency(selectedRecord.totalReceitas ?? 0)}
                </p>
                <p className="text-xs font-medium text-red-700 dark:text-red-400 tabular-nums-mono">
                  - {formatCurrency(selectedRecord.totalDespesas ?? 0)}
                </p>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300">{selectedRecord.observacao}</p>

            {selectedRecord.movimentacoesExtraidas &&
            selectedRecord.movimentacoesExtraidas.length > 0 ? (
              <div className="max-h-[340px] overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                    <tr className="border-b border-slate-200 dark:border-slate-800 font-medium">
                      <th className="px-4 py-2.5">Data</th>
                      <th className="px-3 py-2.5">Descrição</th>
                      <th className="px-3 py-2.5">Tipo</th>
                      <th className="px-3 py-2.5">Categoria</th>
                      <th className="px-3 py-2.5 text-right">Valor</th>
                      <th className="px-3 py-2.5 text-right">Saldo</th>
                      <th className="px-4 py-2.5">Situação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedRecord.movimentacoesExtraidas.map((tx) => (
                      <tr key={tx.id} className={tx.ignorar ? 'opacity-55' : ''}>
                        <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                          {formatDate(tx.data)}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                          <span className="block max-w-[220px] truncate">
                            {tx.descricao}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={
                              tx.tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {tx.tipo === 'receita' ? 'Receita' : 'Despesa'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {(tx.categoriaId && categoryNameById.get(tx.categoriaId)) ||
                            tx.categoriaSugerida ||
                            '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono whitespace-nowrap">
                          {tx.tipo === 'despesa' ? '- ' : '+ '}
                          {formatCurrency(tx.valor)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-600 dark:text-slate-300 tabular-nums-mono whitespace-nowrap">
                          {tx.saldo !== null ? formatCurrency(tx.saldo) : '—'}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {tx.ignorar ? (
                            <span className="text-slate-500 dark:text-slate-400">Ignorada / Duplicata</span>
                          ) : tx.confirmada ? (
                            <span className="text-emerald-700 dark:text-emerald-400">Confirmada</span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400">Pendente</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Nenhuma movimentação extraída armazenada para este registro.
              </div>
            )}

            {selectedRecord.status === 'aguardando_revisao' &&
              selectedRecord.movimentacoesExtraidas &&
              selectedRecord.movimentacoesExtraidas.length > 0 && (
                <div className="flex justify-end border-t border-slate-200 dark:border-slate-800 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      const id = selectedRecord.id;
                      setSelectedRecord(null);
                      handleOpenReview(id);
                    }}
                    className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover"
                  >
                    <ClipboardCheck className="h-4 w-4" strokeWidth={1.75} />
                    Abrir tabela de revisão
                  </button>
                </div>
              )}
          </div>
        )}
      </Modal>
    </div>
  );
}
