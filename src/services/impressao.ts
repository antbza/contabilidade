// As duas saídas de impressão: a fila atendida pelo computador da impressora e a janela do sistema.
import { addDoc, collection, onSnapshot, serverTimestamp } from 'firebase/firestore';
import type { LinhaImpressa } from '../domain/impressao';
import { auth, db } from '../firebase';

export type TipoImpressao = 'recibo' | 'bobina';

/** O agente passa a cada minuto: depois disto, algo está desligado. */
const ESPERA = 150_000;

export async function enviarParaImpressora(
  tipo: TipoImpressao,
  titulo: string,
  linhas: LinhaImpressa[],
  avisar: (mensagem: string, tom: 'success' | 'error' | 'info') => void
) {
  const referencia = await addDoc(collection(db, 'empresa/principal/impressoes'), {
    tipo,
    titulo: titulo.slice(0, 120),
    conteudo: JSON.stringify(linhas),
    solicitante: auth.currentUser?.email?.toLowerCase() ?? '',
    estado: 'pendente',
    mensagem: '',
    criadoEm: serverTimestamp(),
  });
  avisar('Enviado para a impressora. Sai em até 1 minuto.', 'info');

  let parar = () => {};
  const limite = window.setTimeout(() => {
    parar();
    avisar('A impressora ainda não respondeu. Confira se o computador dela está ligado.', 'error');
  }, ESPERA);
  const encerrar = (mensagem: string, tom: 'success' | 'error') => {
    window.clearTimeout(limite);
    parar();
    avisar(mensagem, tom);
  };
  parar = onSnapshot(referencia, (documento) => {
    const dados = documento.data();
    if (dados?.estado === 'impresso') encerrar(`Impresso: ${titulo}`, 'success');
    if (dados?.estado === 'erro') encerrar(dados.mensagem || 'Falha ao imprimir.', 'error');
  });
}

export function imprimirNoSistema(titulo: string, linhas: LinhaImpressa[]) {
  const quadro = document.createElement('iframe');
  quadro.setAttribute('aria-hidden', 'true');
  quadro.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(quadro);
  const pagina = quadro.contentDocument!;
  pagina.title = titulo;
  const estilo = pagina.createElement('style');
  estilo.textContent =
    '@page{margin:4mm}body{margin:0;color:#000;font:11px/1.35 "Courier New",monospace}' +
    'div{white-space:pre;width:48ch}.c{text-align:center}.b{font-weight:700}' +
    '.g{font-size:18px;width:24ch}';
  pagina.head.appendChild(estilo);
  for (const linha of linhas) {
    const bloco = pagina.createElement('div');
    bloco.className = [linha.c && 'c', linha.b && 'b', linha.g && 'g'].filter(Boolean).join(' ');
    bloco.textContent = linha.t || ' ';
    pagina.body.appendChild(bloco);
  }
  const janela = quadro.contentWindow!;
  janela.onafterprint = () => quadro.remove();
  janela.focus();
  janela.print();
}
