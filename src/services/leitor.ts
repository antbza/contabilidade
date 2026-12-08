// Leitura de comprovantes no navegador. Nada sai do aparelho: PDF pelo pdf.js e imagens por OCR
// (tesseract.js), ambos carregados sob demanda e servidos pelo próprio site (/ocr/).
import {
  type DadosLidos,
  type ItemTexto,
  LIMITE_ARQUIVO,
  detectarTipo,
  lerComprovante,
  montarLinhas,
} from '../domain/comprovante';
import type { Anexo } from './vinculos';

const MAX_ENTRADA = 15 * 1024 * 1024;

export interface Leitura {
  anexo: Anexo;
  dados: DadosLidos;
  aviso: string | null;
}

const hex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

function desenhar(source: ImageBitmap | HTMLCanvasElement, largura: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(largura);
  canvas.height = Math.round((source.height * largura) / source.width);
  const context = canvas.getContext('2d')!;
  // Fundo branco para PNG transparente.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Reduz até caber no limite do Firestore. */
async function comprimir(bitmap: ImageBitmap): Promise<Uint8Array> {
  let largura = Math.min(bitmap.width, 1600);
  for (let tentativa = 0; tentativa < 8; tentativa += 1) {
    const canvas = desenhar(bitmap, largura);
    for (const qualidade of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', qualidade)
      );
      if (blob && blob.size <= LIMITE_ARQUIVO) return new Uint8Array(await blob.arrayBuffer());
    }
    largura *= 0.8;
  }
  throw new Error('Não foi possível reduzir a imagem para o limite de 700 KB.');
}

type OcrWorker = { recognize(image: HTMLCanvasElement): Promise<{ data: { text: string } }> };
let ocr: Promise<OcrWorker> | null = null;

async function reconhecer(canvas: HTMLCanvasElement): Promise<string[]> {
  ocr ??= import('tesseract.js').then((modulo) => {
    const api = (modulo as unknown as { default?: typeof modulo }).default ?? modulo;
    return api.createWorker('por', 1, {
      workerPath: '/ocr/worker.min.js',
      corePath: '/ocr',
      langPath: '/ocr',
      workerBlobURL: false,
    });
  });
  try {
    const { data } = await (await ocr).recognize(canvas);
    return data.text.split('\n');
  } catch (error) {
    ocr = null;
    throw error;
  }
}

async function lerPdf(bytes: Uint8Array): Promise<string[]> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // O pdf.js toma posse do buffer: entregar uma cópia.
  const task = pdfjs.getDocument({ data: bytes.slice() });
  try {
    const document_ = await task.promise;
    const itens: ItemTexto[] = [];
    const paginas = Math.min(document_.numPages, 3);
    for (let n = 1; n <= paginas; n += 1) {
      const content = await (await document_.getPage(n)).getTextContent();
      for (const item of content.items) {
        if ('str' in item) {
          itens.push({ str: item.str, x: item.transform[4], y: item.transform[5], page: n });
        }
      }
    }
    const linhas = montarLinhas(itens);
    if (linhas.length) return linhas;
    // PDF escaneado: desenhar a primeira página e usar OCR.
    const page = await document_.getPage(1);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    await page.render({ canvas, viewport }).promise;
    return reconhecer(canvas);
  } finally {
    await task.destroy();
  }
}

export async function lerArquivo(file: File): Promise<Leitura> {
  if (file.size > MAX_ENTRADA) throw new Error('Arquivo grande demais (máximo de 15 MB).');
  const original = new Uint8Array(await file.arrayBuffer());
  const mime = detectarTipo(original);
  if (!mime) throw new Error('Envie um PDF ou uma imagem JPG, PNG ou WEBP.');
  if (mime === 'application/pdf' && original.length > LIMITE_ARQUIVO) {
    throw new Error('O PDF passa de 700 KB. Envie uma versão menor ou uma imagem.');
  }
  const hash = hex(await crypto.subtle.digest('SHA-256', original));
  const anexo: Anexo = { hash, nome: file.name.slice(-160), mime, bytes: original };

  let bitmap: ImageBitmap | null = null;
  if (mime !== 'application/pdf') {
    bitmap = await createImageBitmap(file).catch(() => {
      throw new Error('Não foi possível abrir a imagem.');
    });
    if (original.length > LIMITE_ARQUIVO) {
      anexo.bytes = await comprimir(bitmap);
      anexo.mime = 'image/jpeg';
      anexo.nome = anexo.nome.replace(/\.\w+$/, '') + '.jpg';
    }
  }

  let linhas: string[] = [];
  let aviso: string | null = null;
  try {
    linhas = bitmap
      ? await reconhecer(desenhar(bitmap, Math.min(Math.max(bitmap.width, 1200), 2000)))
      : await lerPdf(original);
  } catch (error) {
    console.error('Falha ao ler o comprovante:', error);
    aviso = 'O arquivo foi anexado, mas não foi possível ler os dados. Preencha manualmente.';
  } finally {
    bitmap?.close();
  }
  return { anexo, dados: lerComprovante(linhas), aviso };
}
