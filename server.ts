import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import {
  detectStatementFormat,
  extractStatementFromBuffer,
} from './server/parsers/index.ts';
import {
  buildTransactionHash,
  type RawExtractedTransaction,
} from './server/parsers/types.ts';
import {
  classifyTransactionsWithGemini,
  type AccountHint,
  type CategoryHint,
  type ExistingTransactionRef,
} from './server/services/geminiClassifier.ts';
import { criarAuthFirebase, exigirMembro, type AuthDeps } from './server/auth.ts';

const MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024; // 15 MB (suporta PDFs digitalizados com OCR)
const MAX_CLASSIFY_BATCH = 500;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const format = detectStatementFormat(file.originalname);
    if (!format) {
      cb(
        new Error(
          'Formato de arquivo não suportado. Utilize arquivos PDF, XLS, XLSX, CSV ou OFX.'
        )
      );
      return;
    }
    cb(null, true);
  },
});

export function createApiRouter(auth: AuthDeps, opcoes: { limitePorMinuto?: number } = {}) {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Tudo abaixo exige membro ativo; o corpo só é lido depois da autorização.
  router.use(exigirMembro(auth, opcoes));
  router.use(express.json({ limit: '4mb' }));

  /**
   * Etapa 1: Leitura e extração real de arquivos PDF (digital e OCR), XLS, XLSX, CSV e OFX
   */
  router.post(
    '/statements/extract',
    upload.single('file'),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const uploadedFile = req.file;
        if (!uploadedFile) {
          res.status(400).json({
            error:
              'Nenhum arquivo foi enviado. Selecione um documento PDF, XLS, XLSX, CSV ou OFX.',
          });
          return;
        }

        const existingHashes = new Set<string>();
        if (typeof req.body?.existingHashes === 'string' && req.body.existingHashes.trim()) {
          try {
            const parsedHashes = JSON.parse(req.body.existingHashes);
            if (Array.isArray(parsedHashes)) {
              for (const item of parsedHashes) {
                if (typeof item === 'string' && item.trim()) {
                  existingHashes.add(item.trim());
                }
              }
            }
          } catch {
            // Ignora lista malformada sem interromper a extração
          }
        }

        const safeOriginalName = path.basename(uploadedFile.originalname || 'documento');
        const extraction = await extractStatementFromBuffer({
          buffer: uploadedFile.buffer,
          filename: safeOriginalName,
          existingHashes,
        });

        res.json(extraction);
      } catch (err) {
        next(err);
      }
    }
  );

  /**
   * Etapa 2: Interpretação e classificação contábil com Gemini API
   * (categorias, vulgo, estabelecimento, observação, recorrência, transferências internas e duplicidade)
   */
  router.post(
    '/statements/classify',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const body = req.body as {
          transactions?: RawExtractedTransaction[];
          categories?: CategoryHint[];
          accounts?: AccountHint[];
          existingTransactions?: ExistingTransactionRef[];
        };

        if (!body || !Array.isArray(body.transactions) || body.transactions.length === 0) {
          res.status(400).json({
            error: 'Nenhuma movimentação válida foi enviada para classificação.',
          });
          return;
        }

        if (body.transactions.length > MAX_CLASSIFY_BATCH) {
          res.status(400).json({
            error: `O limite máximo por processamento é de ${MAX_CLASSIFY_BATCH} movimentações.`,
          });
          return;
        }

        const existingHashes = new Set<string>();
        const existingTransactions: ExistingTransactionRef[] = Array.isArray(
          body.existingTransactions
        )
          ? body.existingTransactions
              .filter(
                (item) =>
                  item &&
                  typeof item.data === 'string' &&
                  typeof item.descricao === 'string' &&
                  typeof item.valor === 'number'
              )
              .map((item) => {
                const tipo = item.tipo === 'receita' ? 'receita' : 'despesa';
                const hash =
                  item.hashUnico ||
                  buildTransactionHash({
                    data: item.data,
                    descricao: item.descricao,
                    valor: item.valor,
                    tipo,
                  });
                existingHashes.add(hash);
                return {
                  data: item.data,
                  descricao: item.descricao,
                  valor: Math.abs(item.valor),
                  tipo,
                  hashUnico: hash,
                };
              })
          : [];

        const sanitizedTransactions: RawExtractedTransaction[] = body.transactions.map(
          (tx) => {
            const tipo = tx.tipo === 'receita' ? 'receita' : 'despesa';
            const valor = Math.round(Math.abs(Number(tx.valor) || 0) * 100) / 100;
            const data = String(tx.data || '').slice(0, 10);
            const descricao = String(tx.descricao || '').trim();
            const estabelecimento = tx.estabelecimento
              ? String(tx.estabelecimento).trim().slice(0, 160)
              : undefined;
            const numeroDocumento = tx.numeroDocumento
              ? String(tx.numeroDocumento).trim().slice(0, 120)
              : undefined;
            const hashUnico =
              tx.hashUnico ||
              buildTransactionHash({ data, descricao, valor, tipo, fitId: tx.fitId });

            return {
              data,
              descricao,
              ...(estabelecimento ? { estabelecimento } : {}),
              ...(numeroDocumento ? { numeroDocumento } : {}),
              valor,
              tipo,
              saldo:
                typeof tx.saldo === 'number' && Number.isFinite(tx.saldo)
                  ? Math.round(tx.saldo * 100) / 100
                  : null,
              fitId: tx.fitId,
              hashUnico,
              possivelDuplicata:
                Boolean(tx.possivelDuplicata) || existingHashes.has(hashUnico),
              motivoDuplicata:
                tx.motivoDuplicata ||
                (existingHashes.has(hashUnico)
                  ? 'Movimentação já cadastrada anteriormente no sistema.'
                  : ''),
            };
          }
        );

        const categories: CategoryHint[] = Array.isArray(body.categories)
          ? body.categories
              .filter((c) => c && typeof c.nome === 'string')
              .map((c) => ({
                id: String(c.id || ''),
                nome: c.nome.trim(),
                tipo: c.tipo === 'receita' ? 'receita' : 'despesa',
                codigoContabil: c.codigoContabil ? String(c.codigoContabil) : undefined,
              }))
          : [];

        const accounts: AccountHint[] = Array.isArray(body.accounts)
          ? body.accounts
              .filter((a) => a && typeof a.nome === 'string')
              .map((a) => ({
                id: String(a.id || ''),
                nome: a.nome.trim().slice(0, 120),
                instituicao: String(a.instituicao || '').trim().slice(0, 120),
                tipoConta: String(a.tipoConta || 'corrente').slice(0, 40),
              }))
          : [];

        const classifications = await classifyTransactionsWithGemini({
          transactions: sanitizedTransactions,
          categories,
          accounts,
          existingTransactions,
        });

        const merged = sanitizedTransactions.map((tx, idx) => {
          const aiItem = classifications[idx];
          const possivelDuplicata =
            tx.possivelDuplicata || Boolean(aiItem?.possivelDuplicataIa);
          const motivoDuplicata =
            tx.motivoDuplicata || aiItem?.motivoDuplicataIa || '';

          return {
            ...tx,
            tipo: aiItem?.tipo ?? tx.tipo,
            natureza: aiItem?.natureza ?? 'Não identificado',
            estabelecimento: aiItem?.estabelecimento || tx.estabelecimento || '',
            categoriaSugerida: aiItem?.categoriaSugerida ?? 'Não identificado',
            vulgoSugerido: aiItem?.vulgoSugerido ?? '',
            observacaoExplicativa: aiItem?.observacaoExplicativa ?? '',
            recorrente: Boolean(aiItem?.recorrente),
            motivoRecorrencia: aiItem?.motivoRecorrencia ?? '',
            transferenciaInterna: Boolean(aiItem?.transferenciaInterna),
            motivoTransferencia: aiItem?.motivoTransferencia ?? '',
            confiancaIa: aiItem?.confianca ?? 0,
            requerRevisao: aiItem?.requerRevisao ?? true,
            motivoRevisao: aiItem?.motivoRevisao ?? '',
            possivelDuplicata,
            motivoDuplicata,
          };
        });

        res.json({
          totalProcessado: merged.length,
          totalRevisaoPendente: merged.filter((m) => m.requerRevisao).length,
          totalPossiveisDuplicatas: merged.filter((m) => m.possivelDuplicata).length,
          totalRecorrentes: merged.filter((m) => m.recorrente).length,
          totalTransferenciasInternas: merged.filter((m) => m.transferenciaInterna).length,
          movimentacoes: merged,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Tratamento padronizado de erros das rotas /api
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: 'O arquivo excede o limite máximo permitido de 15 MB.',
        });
        return;
      }
      res.status(400).json({ error: `Erro no envio do arquivo: ${err.message}` });
      return;
    }

    const message =
      err instanceof Error ? err.message : 'Erro interno ao processar a solicitação.';

    const isClientError =
      /não suportado|vazio|inválido|não foi possível identificar|não foi possível ler|nenhuma movimentação|limite máximo/i.test(
        message
      );
    const isServiceUnavailable =
      /autenticar|Chave da API Gemini|temporariamente sobrecarregado/i.test(message);

    res.status(isClientError ? 400 : isServiceUnavailable ? 503 : 500).json({
      error: message,
    });
  });

  return router;
}

export async function createServerApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  const firebaseConfig = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8')
  ) as { projectId: string; firestoreDatabaseId: string };
  app.use('/api', createApiRouter(criarAuthFirebase(firebaseConfig)));

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(process.cwd(), 'server.ts');

if (isDirectExecution) {
  const port = Number(process.env.PORT) || 3000;
  createServerApp()
    .then((app) => {
      // Em publicação (Cloud Run) ouve em todas as interfaces; no computador, só local.
      const host =
        process.env.HOST ||
        (process.env.NODE_ENV === 'production' || process.env.K_SERVICE
          ? '0.0.0.0'
          : '127.0.0.1');
      app.listen(port, host, () => {
        console.log(
          `Sistema Inteligente de Gestão Contábil ativo em http://${host}:${port}`
        );
      });
    })
    .catch((err) => {
      console.error('Erro ao iniciar servidor:', err);
      process.exit(1);
    });
}
