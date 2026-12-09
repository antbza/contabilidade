import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Select } from '../components/ui/Select';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FileUp,
  History,
  Loader2,
  RefreshCw,
  Repeat,
  ScanText,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { CategoryCombobox } from '../components/categories/CategoryCombobox';
import { useAccounting } from '../context/AccountingContext';
import {
  classifyExtractedTransactions,
  extractStatementFile,
  mapClassifiedToReviewDrafts,
  mapRawToReviewDrafts,
  type RawServerTransaction,
} from '../services/statementApi';
import type {
  Category,
  ExtractedTransactionDraft,
  SupportedFileFormat,
  TransactionType,
} from '../types/accounting';
import { formatCurrency, formatFileSize } from '../utils/formatters';

const ACCEPTED_EXTENSIONS: Record<string, SupportedFileFormat> = {
  '.pdf': 'PDF',
  '.xls': 'XLS',
  '.xlsx': 'XLSX',
  '.csv': 'CSV',
  '.ofx': 'OFX',
};

const MAX_UPLOAD_MB = 15;

const FORMAT_SPECS: Array<{
  format: string;
  label: string;
  description: string;
}> = [
  {
    format: 'PDF',
    label: 'Extratos, relatórios e notas (Digital + OCR)',
    description:
      'Extração de texto nativo e reconhecimento óptico (OCR) automático quando o PDF for digitalizado.',
  },
  {
    format: 'XLS / XLSX',
    label: 'Planilhas financeiras Excel',
    description:
      'Leitura real de planilhas modernas (.xlsx) e legadas (.xls), com detecção automática de cabeçalhos e valores BR.',
  },
  {
    format: 'CSV',
    label: 'Movimentações delimitadas (CSV)',
    description:
      'Suporte a separadores ponto e vírgula, vírgula ou tabulação e datas/moedas no padrão brasileiro.',
  },
  {
    format: 'OFX',
    label: 'Open Financial Exchange',
    description:
      'Padrão bancário eletrônico com conta, número de documento, histórico e saldo de fechamento.',
  },
];

const STANDARD_CATEGORIES_BY_TYPE: Record<TransactionType, string[]> = {
  despesa: [
    'Fornecedores',
    'Aluguel',
    'Salários',
    'Impostos',
    'Alimentação',
    'Transporte',
    'Serviços',
    'Tarifas Bancárias',
    'Transferência entre Contas',
    'Outras Despesas',
  ],
  receita: [
    'Receita de Serviços',
    'Receita de Vendas',
    'Rendimentos Financeiros',
    'Transferência entre Contas',
    'Outras Receitas',
  ],
};

type ReviewFilter =
  | 'todas'
  | 'revisao'
  | 'duplicadas'
  | 'recorrentes'
  | 'transferencias'
  | 'validas';

type ProcessingStage = 'idle' | 'extracting' | 'classifying' | 'reviewing' | 'saving';

function detectFormat(fileName: string): SupportedFileFormat | null {
  const lower = fileName.toLowerCase();
  const match = Object.keys(ACCEPTED_EXTENSIONS).find((ext) => lower.endsWith(ext));
  return match ? ACCEPTED_EXTENSIONS[match] : null;
}

export function ImportacaoPage() {
  const {
    transactions,
    categories,
    accounts,
    imports,
    activeReviewImportId,
    setActiveReviewImportId,
    registerImportRecord,
    updateImportRecord,
    commitReviewedImport,
    notify,
    setActiveRoute,
  } = useAccounting();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<{
    file: File;
    format: SupportedFileFormat;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [aiWarning, setAiWarning] = useState<string | null>(null);

  const [instituicao, setInstituicao] = useState('');
  const [contaReferencia, setContaReferencia] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [periodoReferencia, setPeriodoReferencia] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });

  const [stage, setStage] = useState<ProcessingStage>('idle');
  const [currentImportId, setCurrentImportId] = useState<string | null>(null);
  const [currentFileName, setCurrentFileName] = useState<string>('');
  const [currentFormat, setCurrentFormat] = useState<SupportedFileFormat | null>(null);
  const [currentPeriodoAbrangido, setCurrentPeriodoAbrangido] = useState<string | null>(null);
  const [currentUsouOcr, setCurrentUsouOcr] = useState<boolean>(false);
  const [currentSaldoFinal, setCurrentSaldoFinal] = useState<number | null>(null);
  const [rawExtracted, setRawExtracted] = useState<RawServerTransaction[]>([]);
  const [drafts, setDrafts] = useState<ExtractedTransactionDraft[]>([]);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>('todas');

  // Reabre um lote pendente de revisão se acionado a partir do Histórico
  useEffect(() => {
    if (!activeReviewImportId) return;
    const record = imports.find((item) => item.id === activeReviewImportId);
    if (record && record.movimentacoesExtraidas && record.movimentacoesExtraidas.length > 0) {
      setCurrentImportId(record.id);
      setCurrentFileName(record.nomeArquivo);
      setCurrentFormat(record.formato);
      setCurrentPeriodoAbrangido(record.periodoAbrangido || null);
      setCurrentUsouOcr(Boolean(record.usouOcr));
      setCurrentSaldoFinal(record.saldoFinal ?? null);
      setDrafts(record.movimentacoesExtraidas);
      setInstituicao(record.instituicao === 'Não informada' ? '' : record.instituicao);
      setContaReferencia(record.contaReferencia === '—' ? '' : record.contaReferencia);
      setSelectedAccountId(record.contaId || '');
      setPeriodoReferencia(record.periodoReferencia || '');
      setStage('reviewing');
      setErrorMessage(null);
      setAiWarning(null);
    }
  }, [activeReviewImportId, imports]);

  const handleIncomingFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMessage(null);
    setAiWarning(null);
    setWarnings([]);

    const file = fileList[0];
    const format = detectFormat(file.name);
    if (!format) {
      setErrorMessage(
        `Formato não suportado para "${file.name}". Envie um documento em PDF, XLS, XLSX, CSV ou OFX.`
      );
      return;
    }

    if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setErrorMessage(`O arquivo excede o limite de ${MAX_UPLOAD_MB} MB.`);
      return;
    }

    setSelectedFile({ file, format });
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    handleIncomingFiles(event.dataTransfer.files);
  };

  const handleProcessStatement = async () => {
    if (!selectedFile) return;

    setErrorMessage(null);
    setAiWarning(null);
    setWarnings([]);
    setStage('extracting');

    const existingHashes = transactions
      .map((tx) => tx.hashUnico)
      .filter((h): h is string => Boolean(h));

    let createdImportId: string | null = null;

    try {
      // Etapa 1: Leitura e extração real no backend (PDF digital/OCR, XLS, XLSX, CSV, OFX)
      const extraction = await extractStatementFile(selectedFile.file, existingHashes);
      setRawExtracted(extraction.movimentacoes);
      setWarnings(extraction.avisos || []);
      setCurrentSaldoFinal(extraction.saldoFinal ?? null);
      setCurrentFileName(selectedFile.file.name);
      setCurrentFormat(selectedFile.format);
      setCurrentPeriodoAbrangido(extraction.periodoAbrangido || null);
      setCurrentUsouOcr(Boolean(extraction.usouOcr));

      const resolvedInstituicao =
        instituicao.trim() || extraction.instituicaoDetectada || 'Não informada';
      const resolvedConta =
        contaReferencia.trim() || extraction.contaDetectada || '—';
      const resolvedPeriodo =
        periodoReferencia || extraction.periodoDetectado || '—';

      if (!instituicao.trim() && extraction.instituicaoDetectada) {
        setInstituicao(extraction.instituicaoDetectada);
      }
      if (!contaReferencia.trim() && extraction.contaDetectada) {
        setContaReferencia(extraction.contaDetectada);
      }
      if (extraction.periodoDetectado) {
        setPeriodoReferencia(extraction.periodoDetectado);
      }

      const initialDrafts = mapRawToReviewDrafts(extraction.movimentacoes);
      const record = await registerImportRecord({
        nomeArquivo: selectedFile.file.name,
        formato: selectedFile.format,
        tamanhoBytes: selectedFile.file.size,
        instituicao: resolvedInstituicao,
        contaReferencia: resolvedConta,
        contaId: selectedAccountId || null,
        periodoReferencia: resolvedPeriodo,
        ...(extraction.periodoAbrangido
          ? { periodoAbrangido: extraction.periodoAbrangido }
          : {}),
        usouOcr: Boolean(extraction.usouOcr),
        status: 'aguardando_revisao',
        quantidadeMovimentacoes: extraction.movimentacoes.length,
        quantidadeConfirmadas: 0,
        quantidadeDuplicadas: extraction.movimentacoes.filter((m) => m.possivelDuplicata)
          .length,
        quantidadeRevisaoPendente: extraction.movimentacoes.length,
        saldoFinal: extraction.saldoFinal,
        movimentacoesExtraidas: initialDrafts,
        observacao: extraction.usouOcr
          ? 'Extração via OCR concluída. Iniciando interpretação inteligente com IA.'
          : 'Extração concluída. Iniciando interpretação inteligente com IA.',
      });

      createdImportId = record.id;
      setCurrentImportId(record.id);

      // Etapa 2: Interpretação e classificação real via Gemini API no backend
      setStage('classifying');
      try {
        const aiResult = await classifyExtractedTransactions({
          transactions: extraction.movimentacoes,
          categories,
          accounts,
          existingTransactions: transactions,
        });

        const classifiedDrafts = mapClassifiedToReviewDrafts(
          aiResult.movimentacoes,
          categories
        );

        setDrafts(classifiedDrafts);
        await updateImportRecord(record.id, {
          status: 'aguardando_revisao',
          quantidadeMovimentacoes: classifiedDrafts.length,
          quantidadeDuplicadas: aiResult.totalPossiveisDuplicatas,
          quantidadeRevisaoPendente: aiResult.totalRevisaoPendente,
          movimentacoesExtraidas: classifiedDrafts,
          observacao: `${classifiedDrafts.length} movimentações extraídas${
            extraction.usouOcr ? ' (com OCR)' : ''
          } e interpretadas pela IA. Aguardando revisão e confirmação.`,
        });

        notify(
          `${classifiedDrafts.length} movimentações extraídas e organizadas pela IA. Revise e confirme antes de salvar.`,
          'success'
        );
      } catch (aiErr) {
        const msg =
          aiErr instanceof Error
            ? aiErr.message
            : 'Falha ao classificar movimentações com IA.';
        setAiWarning(msg);
        setDrafts(initialDrafts);
        await updateImportRecord(record.id, {
          status: 'aguardando_revisao',
          movimentacoesExtraidas: initialDrafts,
          observacao: `Extração concluída (${initialDrafts.length} itens), porém a interpretação por IA retornou erro: ${msg}`,
        });
        notify(
          'Documento lido com sucesso, mas a interpretação por IA falhou. Você pode tentar novamente ou revisar manualmente.',
          'error'
        );
      }

      setStage('reviewing');
      setSelectedFile(null);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Não foi possível ler ou extrair as movimentações do arquivo.';
      setErrorMessage(msg);
      setStage('idle');

      // Registra falha no histórico para rastreabilidade
      if (!createdImportId && selectedFile) {
        await registerImportRecord({
          nomeArquivo: selectedFile.file.name,
          formato: selectedFile.format,
          tamanhoBytes: selectedFile.file.size,
          instituicao: instituicao.trim() || 'Não informada',
          contaReferencia: contaReferencia.trim() || '—',
          periodoReferencia: periodoReferencia || '—',
          status: 'erro',
          quantidadeMovimentacoes: 0,
          observacao: msg,
        });
      }
      notify(msg, 'error');
    }
  };

  const handleRetryAiClassification = async () => {
    if (!currentImportId || drafts.length === 0) return;
    setAiWarning(null);
    setStage('classifying');

    const payloadToClassify: RawServerTransaction[] =
      rawExtracted.length === drafts.length
        ? rawExtracted
        : drafts.map((d) => ({
            data: d.data,
            descricao: d.descricao,
            estabelecimento: d.estabelecimento,
            numeroDocumento: d.numeroDocumento,
            valor: d.valor,
            tipo: d.tipo,
            saldo: d.saldo,
            fitId: d.fitId,
            hashUnico: d.hashUnico,
            possivelDuplicata: d.possivelDuplicata,
            motivoDuplicata: d.motivoDuplicata,
          }));

    try {
      const aiResult = await classifyExtractedTransactions({
        transactions: payloadToClassify,
        categories,
        accounts,
        existingTransactions: transactions,
      });

      const classifiedDrafts = mapClassifiedToReviewDrafts(
        aiResult.movimentacoes,
        categories
      );
      setDrafts(classifiedDrafts);
      await updateImportRecord(currentImportId, {
        quantidadeDuplicadas: aiResult.totalPossiveisDuplicatas,
        quantidadeRevisaoPendente: aiResult.totalRevisaoPendente,
        movimentacoesExtraidas: classifiedDrafts,
        observacao: `${classifiedDrafts.length} movimentações interpretadas pela IA. Aguardando confirmação.`,
      });
      notify('Interpretação por IA concluída com sucesso.', 'success');
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Erro ao reprocessar interpretação com IA.';
      setAiWarning(msg);
      notify(msg, 'error');
    } finally {
      setStage('reviewing');
    }
  };

  const updateDraftField = <K extends keyof ExtractedTransactionDraft>(
    id: string,
    field: K,
    value: ExtractedTransactionDraft[K]
  ) => {
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next: ExtractedTransactionDraft = { ...item, [field]: value };
        if (field === 'tipo') {
          next.categoriaId = null;
          next.categoriaSugerida = 'Não identificado';
        }
        return next;
      })
    );
  };

  const handleCategorySelection = (
    draftId: string,
    category: Category | null,
    suggestion = ''
  ) => {
    setDrafts((prev) =>
      prev.map((item) => {
        if (item.id !== draftId) return item;
        if (category) {
          return {
            ...item,
            categoriaId: category.id,
            categoriaSugerida: category.nome,
            confirmada: true,
            requerRevisao: false,
          };
        }
        if (suggestion) {
          return {
            ...item,
            categoriaId: null,
            categoriaSugerida: suggestion,
            confirmada: true,
            requerRevisao: false,
          };
        }
        return { ...item, categoriaId: null, categoriaSugerida: 'Não identificado' };
      })
    );
  };

  const handleConfirmAllNonDuplicates = () => {
    setDrafts((prev) =>
      prev.map((item) =>
        item.ignorar
          ? item
          : {
              ...item,
              confirmada: true,
              requerRevisao: false,
            }
      )
    );
    notify('Todas as movimentações válidas marcadas como confirmadas.', 'info');
  };

  const handleCommitImport = async () => {
    if (!currentImportId || drafts.length === 0) return;

    const activeItems = drafts.filter((d) => !d.ignorar);
    if (activeItems.length === 0) {
      setErrorMessage(
        'Todas as movimentações estão desmarcadas. Selecione ao menos um item para salvar.'
      );
      return;
    }

    const invalidItem = activeItems.find(
      (d) => !d.data || !d.descricao.trim() || !Number.isFinite(d.valor) || d.valor <= 0
    );
    if (invalidItem) {
      setErrorMessage(
        'Existem movimentações com data, descrição ou valor inválido. Corrija os campos destacados antes de confirmar.'
      );
      return;
    }

    setErrorMessage(null);
    setStage('saving');
    try {
      await commitReviewedImport({
        importId: currentImportId,
        drafts,
        saldoFinal: currentSaldoFinal,
        contaId: selectedAccountId || null,
      });
      setDrafts([]);
      setRawExtracted([]);
      setCurrentImportId(null);
      setCurrentFileName('');
      setCurrentFormat(null);
      setCurrentPeriodoAbrangido(null);
      setCurrentUsouOcr(false);
      setCurrentSaldoFinal(null);
      setWarnings([]);
      setAiWarning(null);
      setStage('idle');
    } finally {
      setStage((prev) => (prev === 'saving' ? 'reviewing' : prev));
    }
  };

  const handleCancelReview = async () => {
    if (currentImportId && drafts.length > 0) {
      await updateImportRecord(currentImportId, {
        movimentacoesExtraidas: drafts,
      });
    }
    setActiveReviewImportId(null);
    setCurrentImportId(null);
    setCurrentFileName('');
    setCurrentFormat(null);
    setCurrentPeriodoAbrangido(null);
    setCurrentUsouOcr(false);
    setDrafts([]);
    setRawExtracted([]);
    setWarnings([]);
    setAiWarning(null);
    setStage('idle');
  };

  const reviewStats = useMemo(() => {
    let receitas = 0;
    let despesas = 0;
    let pendentes = 0;
    let duplicadas = 0;
    let recorrentes = 0;
    let transferencias = 0;
    let ativas = 0;

    for (const d of drafts) {
      if (d.requerRevisao && !d.ignorar) pendentes += 1;
      if (d.possivelDuplicata) duplicadas += 1;
      if (d.recorrente) recorrentes += 1;
      if (d.transferenciaInterna) transferencias += 1;
      if (!d.ignorar) {
        ativas += 1;
        if (d.tipo === 'receita') receitas += d.valor;
        else despesas += d.valor;
      }
    }

    return {
      total: drafts.length,
      ativas,
      receitas,
      despesas,
      saldo: receitas - despesas,
      pendentes,
      duplicadas,
      recorrentes,
      transferencias,
    };
  }, [drafts]);

  const filteredDrafts = useMemo(() => {
    return drafts.filter((item) => {
      if (reviewFilter === 'revisao') return item.requerRevisao && !item.ignorar;
      if (reviewFilter === 'duplicadas') return item.possivelDuplicata;
      if (reviewFilter === 'recorrentes') return Boolean(item.recorrente);
      if (reviewFilter === 'transferencias') return Boolean(item.transferenciaInterna);
      if (reviewFilter === 'validas') return !item.ignorar;
      return true;
    });
  }, [drafts, reviewFilter]);

  const isBusy = stage === 'extracting' || stage === 'classifying' || stage === 'saving';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Importação de Documentos Financeiros
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            Leitura automática de extratos, planilhas e demonstrativos em PDF (com OCR), XLS, XLSX, CSV e OFX com interpretação via IA.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setActiveRoute('historico')}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap shrink-0"
        >
          <History className="h-4 w-4" strokeWidth={1.75} />
          Consultar histórico
        </button>
      </div>

      {/* Stage 1 & 2: File upload & batch metadata (shown when not actively reviewing) */}
      {stage !== 'reviewing' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                    Envio e Leitura Automática
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Envie um documento financeiro para extrair movimentações, aplicar OCR quando necessário e organizar com IA.
                  </p>
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400">Limite: {MAX_UPLOAD_MB} MB</span>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isBusy) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`mt-5 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-11 text-center transition-colors duration-150 ${
                  isDragging
                    ? 'border-brand bg-brand-soft'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/30 hover:border-slate-400 dark:hover:border-slate-500'
                }`}
              >
                {isBusy ? (
                  <div className="flex flex-col items-center">
                    <Loader2
                      className="h-8 w-8 animate-spin text-brand"
                      strokeWidth={1.75}
                    />
                    <p className="mt-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {stage === 'extracting'
                        ? 'Lendo documento e extraindo movimentações financeiras...'
                        : 'Interpretando descrições, categorias, recorrências e transferências com IA...'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      {stage === 'extracting'
                        ? 'Reconhecendo datas, valores no padrão brasileiro, favorecidos, documentos, saldos e OCR em PDFs digitalizados.'
                        : 'Sugerindo vulgo, categoria contábil, observações explicativas e pendências de revisão humana.'}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-brand">
                      <FileUp className="h-6 w-6" strokeWidth={1.75} />
                    </div>
                    <p className="mt-4 text-sm font-medium text-slate-900 dark:text-slate-100">
                      Arraste e solte seu extrato, planilha ou demonstrativo aqui
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      Formatos aceitos com leitura real: PDF (digital e OCR) · XLS · XLSX · CSV · OFX
                    </p>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.xls,.xlsx,.csv,.ofx"
                      onChange={(e) => {
                        handleIncomingFiles(e.target.files);
                        e.target.value = '';
                      }}
                      className="sr-only"
                    />

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-5 inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2.5 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap"
                    >
                      Selecionar arquivo
                    </button>
                  </>
                )}
              </div>

              {errorMessage && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-800 dark:text-red-300"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-400" strokeWidth={1.75} />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Selected file action bar */}
              {selectedFile && !isBusy && (
                <div className="mt-5 flex flex-col gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    {selectedFile.format === 'CSV' ||
                    selectedFile.format === 'XLS' ||
                    selectedFile.format === 'XLSX' ? (
                      <FileSpreadsheet
                        className="h-5 w-5 shrink-0 text-brand"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <FileText
                        className="h-5 w-5 shrink-0 text-brand"
                        strokeWidth={1.75}
                      />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                        {selectedFile.file.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums-mono">
                        {selectedFile.format} · {formatFileSize(selectedFile.file.size)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      aria-label="Remover arquivo selecionado"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-700 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={handleProcessStatement}
                      className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover whitespace-nowrap"
                    >
                      <Sparkles className="h-4 w-4" strokeWidth={1.75} />
                      Ler e organizar com IA
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Process steps explanation */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Etapas da Leitura e Organização Automática
              </h2>
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <p className="text-xs font-semibold text-brand tabular-nums-mono">
                    01. Extração real + OCR
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Leitura de PDFs (incluindo digitalizados via OCR), planilhas XLS/XLSX, CSV e OFX no padrão brasileiro.
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-brand tabular-nums-mono">
                    02. Interpretação com IA
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Sugestão de categoria, vulgo, favorecido, observação explicativa, recorrências e transferências internas.
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-brand tabular-nums-mono">
                    03. Revisão e persistência
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Confira, edite ou descarte itens na tabela de revisão antes de gravar no banco de dados e relatórios.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right column: Batch metadata & formats */}
          <div className="space-y-6 lg:col-span-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Identificação do Documento
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Opcional: instituição, conta e período abrangido também são identificados automaticamente na leitura.
              </p>

              <div className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="imp-instituicao"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Instituição financeira
                  </label>
                  <input
                    id="imp-instituicao"
                    type="text"
                    disabled={isBusy}
                    value={instituicao}
                    onChange={(e) => setInstituicao(e.target.value)}
                    placeholder="Ex.: Banco do Brasil, Itaú, Bradesco"
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="imp-conta-select"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Conta cadastrada (opcional)
                  </label>
                  <Select
                    id="imp-conta-select"
                    disabled={isBusy}
                    value={selectedAccountId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedAccountId(nextId);
                      const acc = accounts.find((a) => a.id === nextId);
                      if (acc) {
                        if (!instituicao.trim() && acc.instituicao) {
                          setInstituicao(acc.instituicao);
                        }
                        if (!contaReferencia.trim()) {
                          setContaReferencia(acc.nome);
                        }
                      }
                    }}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
                  >
                    <option value="">Não vincular a uma conta cadastrada</option>
                    {accounts
                      .filter((a) => a.ativa)
                      .map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.instituicao ? `${acc.nome} (${acc.instituicao})` : acc.nome}
                        </option>
                      ))}
                  </Select>
                </div>

                <div>
                  <label
                    htmlFor="imp-conta"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Conta / Referência
                  </label>
                  <input
                    id="imp-conta"
                    type="text"
                    disabled={isBusy}
                    value={contaReferencia}
                    onChange={(e) => setContaReferencia(e.target.value)}
                    placeholder="Ex.: Conta Corrente PJ 0001"
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="imp-periodo"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Competência de referência
                  </label>
                  <input
                    id="imp-periodo"
                    type="month"
                    disabled={isBusy}
                    value={periodoReferencia}
                    onChange={(e) => setPeriodoReferencia(e.target.value)}
                    className="mt-1.5 h-10 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 tabular-nums-mono focus:border-brand focus:outline-none disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Formatos com Leitura Ativa
              </h2>
              <dl className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                {FORMAT_SPECS.map((spec) => (
                  <div key={spec.format} className="py-3 first:pt-0 last:pb-0">
                    <dt className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <span className="font-mono text-brand">{spec.format}</span>
                      <span className="text-slate-300 dark:text-slate-600" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">{spec.label}</span>
                    </dt>
                    <dd className="mt-1 text-xs text-slate-500 dark:text-slate-400">{spec.description}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      )}

      {/* Stage 3: Full interactive review & confirmation workspace */}
      {stage === 'reviewing' && (
        <div className="space-y-5">
          {/* Extracted document metadata strip */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600 dark:text-slate-300">
                <div>
                  <span className="text-slate-500 dark:text-slate-400">Documento: </span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {currentFileName || 'Extrato em revisão'}
                  </span>
                  {currentFormat && (
                    <span className="ml-1.5 font-mono font-semibold text-brand">
                      ({currentFormat})
                    </span>
                  )}
                </div>
                {instituicao && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Instituição: </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{instituicao}</span>
                  </div>
                )}
                {contaReferencia && contaReferencia !== '—' && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Conta: </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100">{contaReferencia}</span>
                  </div>
                )}
                {currentPeriodoAbrangido && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Período: </span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono">
                      {currentPeriodoAbrangido}
                    </span>
                  </div>
                )}
                {currentSaldoFinal !== null && (
                  <div>
                    <span className="text-slate-500 dark:text-slate-400">Saldo final: </span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
                      {formatCurrency(currentSaldoFinal)}
                    </span>
                  </div>
                )}
              </div>

              {currentUsouOcr && (
                <div className="inline-flex items-center gap-1.5 text-xs font-medium text-brand">
                  <ScanText className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>OCR aplicado (PDF digitalizado)</span>
                </div>
              )}
            </div>
          </div>

          {/* Warnings & AI error banners */}
          {aiWarning && (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" strokeWidth={1.75} />
                <div>
                  <p className="font-semibold">
                    Interpretação automática por IA indisponível neste momento
                  </p>
                  <p className="mt-0.5">{aiWarning}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRetryAiClassification}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 dark:border-amber-900 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-950/60 whitespace-nowrap shrink-0"
              >
                <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                Tentar interpretar com IA
              </button>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-5 py-4 text-xs text-red-800 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700 dark:text-red-400" strokeWidth={1.75} />
              <span>{errorMessage}</span>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5 py-3.5 text-xs text-slate-600 dark:text-slate-300">
              {warnings.join(' · ')}
            </div>
          )}

          {/* Review KPI strip */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Ativas / Extraídas</p>
              <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
                {reviewStats.ativas} / {reviewStats.total}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Receitas no lote</p>
              <p className="mt-1 text-lg font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums-mono">
                {formatCurrency(reviewStats.receitas)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Despesas no lote</p>
              <p className="mt-1 text-lg font-semibold text-red-700 dark:text-red-400 tabular-nums-mono">
                {formatCurrency(reviewStats.despesas)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Revisão humana</p>
              <p
                className={`mt-1 text-lg font-semibold tabular-nums-mono ${
                  reviewStats.pendentes > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {reviewStats.pendentes}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Recorrentes</p>
              <p className="mt-1 text-lg font-semibold text-brand tabular-nums-mono">
                {reviewStats.recorrentes}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5">
              <p className="text-xs text-slate-500 dark:text-slate-400">Duplicatas / Transf.</p>
              <p className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums-mono">
                <span className={reviewStats.duplicadas > 0 ? 'text-red-700 dark:text-red-400' : ''}>
                  {reviewStats.duplicadas}
                </span>
                <span className="mx-1 text-slate-300 dark:text-slate-600">/</span>
                <span className={reviewStats.transferencias > 0 ? 'text-amber-700 dark:text-amber-400' : ''}>
                  {reviewStats.transferencias}
                </span>
              </p>
            </div>
          </div>

          {/* Interactive Review Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex flex-col gap-3 border-b border-slate-200 dark:border-slate-800 p-4 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Revisão antes da Importação
                </h2>

                <div
                  role="tablist"
                  aria-label="Filtrar movimentações da revisão"
                  className="inline-flex flex-wrap items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-0.5"
                >
                  {(
                    [
                      { id: 'todas', label: `Todas (${drafts.length})` },
                      { id: 'revisao', label: `Revisão (${reviewStats.pendentes})` },
                      { id: 'duplicadas', label: `Duplicatas (${reviewStats.duplicadas})` },
                      { id: 'recorrentes', label: `Recorrentes (${reviewStats.recorrentes})` },
                      {
                        id: 'transferencias',
                        label: `Transf. internas (${reviewStats.transferencias})`,
                      },
                      { id: 'validas', label: `Ativas (${reviewStats.ativas})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={reviewFilter === tab.id}
                      onClick={() => setReviewFilter(tab.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        reviewFilter === tab.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleConfirmAllNonDuplicates}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap"
                >
                  <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Confirmar todas válidas
                </button>
                <button
                  type="button"
                  onClick={handleCancelReview}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50 whitespace-nowrap"
                >
                  Pausar revisão
                </button>
                <button
                  type="button"
                  disabled={reviewStats.ativas === 0}
                  onClick={handleCommitImport}
                  className="inline-flex items-center gap-2 rounded-lg bg-brand px-4 py-2 text-xs font-medium text-on-brand transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
                  Confirmar e salvar ({reviewStats.ativas})
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1260px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 font-medium text-slate-500 dark:text-slate-400">
                    <th className="px-4 py-3 whitespace-nowrap">Incluir</th>
                    <th className="px-3 py-3 whitespace-nowrap">Data</th>
                    <th className="px-3 py-3 whitespace-nowrap">Descrição original</th>
                    <th className="px-3 py-3 whitespace-nowrap">Vulgo</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Valor (R$)</th>
                    <th className="px-3 py-3 whitespace-nowrap">Tipo</th>
                    <th className="px-3 py-3 whitespace-nowrap">Categoria</th>
                    <th className="px-4 py-3 whitespace-nowrap">Observação e Análise IA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredDrafts.map((item) => {
                    const suggestedIsValid =
                      Boolean(item.categoriaSugerida) &&
                      !/^n[aã]o identificad/i.test(item.categoriaSugerida);
                    const suggestedOptions = [
                      ...(suggestedIsValid ? [item.categoriaSugerida] : []),
                      ...STANDARD_CATEGORIES_BY_TYPE[item.tipo],
                    ];

                    return (
                      <tr
                        key={item.id}
                        className={`align-top transition-colors ${
                          item.ignorar
                            ? 'bg-slate-50/70 dark:bg-slate-800/40 opacity-60'
                            : item.possivelDuplicata
                              ? 'bg-red-50/35 dark:bg-red-950/20'
                              : item.transferenciaInterna
                                ? 'bg-amber-50/30 dark:bg-amber-950/20'
                                : item.requerRevisao
                                  ? 'bg-amber-50/25 dark:bg-amber-950/20'
                                  : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Incluir movimentação ${item.descricao}`}
                            checked={!item.ignorar}
                            onChange={(e) =>
                              updateDraftField(item.id, 'ignorar', !e.target.checked)
                            }
                            className="mt-2 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-brand focus:ring-brand"
                          />
                        </td>

                        <td className="px-3 py-3">
                          <input
                            type="date"
                            aria-label="Data da movimentação"
                            value={item.data}
                            onChange={(e) =>
                              updateDraftField(item.id, 'data', e.target.value)
                            }
                            className="h-8 w-[124px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-900 dark:text-slate-100 tabular-nums-mono focus:border-brand focus:outline-none"
                          />
                        </td>

                        <td className="px-3 py-3">
                          <input
                            type="text"
                            aria-label="Descrição original"
                            value={item.descricao}
                            onChange={(e) =>
                              updateDraftField(item.id, 'descricao', e.target.value)
                            }
                            className="h-8 w-full min-w-[230px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-brand focus:outline-none"
                          />
                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {item.estabelecimento ? (
                              <span>
                                Favorecido:{' '}
                                <strong className="font-medium text-slate-700 dark:text-slate-300">
                                  {item.estabelecimento}
                                </strong>
                              </span>
                            ) : (
                              <span>Favorecido: Não identificado</span>
                            )}
                            {item.numeroDocumento && (
                              <span className="tabular-nums-mono">
                                · Doc: {item.numeroDocumento}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-3">
                          <input
                            type="text"
                            aria-label="Vulgo"
                            value={item.vulgo}
                            onChange={(e) =>
                              updateDraftField(item.id, 'vulgo', e.target.value)
                            }
                            placeholder="Nome curto"
                            className="h-8 w-[140px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
                          />
                        </td>

                        <td className="px-3 py-3 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0.01"
                            aria-label="Valor da movimentação"
                            value={item.valor}
                            onChange={(e) =>
                              updateDraftField(
                                item.id,
                                'valor',
                                Math.max(0, Number(e.target.value) || 0)
                              )
                            }
                            className="h-8 w-[108px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-right text-xs font-medium text-slate-900 dark:text-slate-100 tabular-nums-mono focus:border-brand focus:outline-none"
                          />
                          {item.saldo !== null && (
                            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums-mono">
                              Saldo: {formatCurrency(item.saldo)}
                            </p>
                          )}
                        </td>

                        <td className="px-3 py-3">
                          <Select
                            aria-label="Tipo da movimentação"
                            value={item.tipo}
                            onChange={(e) =>
                              updateDraftField(
                                item.id,
                                'tipo',
                                e.target.value as TransactionType
                              )
                            }
                            className={`h-8 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs font-medium focus:border-brand focus:outline-none ${
                              item.tipo === 'receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            <option value="receita">Receita</option>
                            <option value="despesa">Despesa</option>
                          </Select>
                        </td>

                        <td className="px-3 py-3">
                          <CategoryCombobox
                            ariaLabel="Categoria da movimentação"
                            tipo={item.tipo}
                            value={item.categoriaId ?? ''}
                            emptyLabel="Não identificado"
                            suggestedNames={suggestedOptions}
                            suggestedValue={suggestedIsValid ? item.categoriaSugerida : ''}
                            onSelect={(category) => handleCategorySelection(item.id, category)}
                            onSelectSuggestion={(name) =>
                              handleCategorySelection(item.id, null, name)
                            }
                            className="h-8 w-[176px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
                          />
                        </td>

                        <td className="px-4 py-3">
                          <input
                            type="text"
                            aria-label="Observação explicativa"
                            value={item.observacao}
                            onChange={(e) =>
                              updateDraftField(item.id, 'observacao', e.target.value)
                            }
                            placeholder="Observação opcional"
                            className="h-8 w-full min-w-[210px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-500 dark:placeholder:text-slate-500 focus:border-brand focus:outline-none"
                          />

                          <div className="mt-1.5 space-y-1 text-[11px]">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              {item.classificadoPorIa && item.confiancaIa !== null && (
                                <span
                                  className={`font-medium tabular-nums-mono ${
                                    item.confiancaIa >= 80
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : item.confiancaIa >= 60
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-red-700 dark:text-red-400'
                                  }`}
                                >
                                  IA {item.confiancaIa}%
                                </span>
                              )}
                              {item.recorrente && (
                                <span
                                  title={item.motivoRecorrencia || 'Lançamento recorrente'}
                                  className="inline-flex items-center gap-1 font-medium text-brand"
                                >
                                  <Repeat className="h-3 w-3" strokeWidth={1.75} />
                                  Recorrente
                                </span>
                              )}
                              {item.transferenciaInterna && (
                                <span
                                  title={
                                    item.motivoTransferencia ||
                                    'Possível transferência entre contas'
                                  }
                                  className="inline-flex items-center gap-1 font-medium text-amber-800 dark:text-amber-300"
                                >
                                  <ArrowLeftRight className="h-3 w-3" strokeWidth={1.75} />
                                  Transf. entre contas
                                </span>
                              )}
                              {item.possivelDuplicata && (
                                <span className="font-semibold text-red-700 dark:text-red-400">
                                  Possível duplicata
                                </span>
                              )}
                              {!item.possivelDuplicata && item.requerRevisao && (
                                <span className="font-semibold text-amber-700 dark:text-amber-400">
                                  Revisão humana
                                </span>
                              )}
                            </div>

                            {item.motivoDuplicata && (
                              <p className="text-red-700 dark:text-red-400">{item.motivoDuplicata}</p>
                            )}
                            {item.transferenciaInterna && item.motivoTransferencia && (
                              <p className="text-amber-800 dark:text-amber-300">{item.motivoTransferencia}</p>
                            )}
                            {!item.possivelDuplicata &&
                              item.requerRevisao &&
                              item.motivoRevisao && (
                                <p className="text-amber-800 dark:text-amber-300">{item.motivoRevisao}</p>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredDrafts.length === 0 && (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400"
                      >
                        Nenhuma movimentação encontrada para este filtro de revisão.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
