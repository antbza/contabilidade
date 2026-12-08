import React, { useEffect, useRef, useState } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { aiErrorMessage } from '../assistant/errors';
import { askGemini } from '../assistant/gemini';
import { MAX_QUESTION_LENGTH } from '../assistant/prompt';
import { type Interpretation, parseInterpretation } from '../assistant/query';
import { AssistantResult } from '../components/assistant/AssistantResult';
import { localDay } from '../components/sync/syncData';
import { useAccounting } from '../context/AccountingContext';
import { useAuth } from '../context/AuthContext';
import {
  carregarHistorico,
  limparHistorico,
  salvarHistorico,
  type ItemHistorico,
} from '../services/historicoAssistente';

interface Message {
  id: number;
  question: string;
  today: string;
  answer?: Interpretation | { kind: 'erro'; mensagem: string };
  /** Resposta da IA, guardada no histórico. */
  raw?: string;
}

const EXAMPLES = [
  'Movimentações de hoje',
  'Gráfico de gastos deste mês',
  'Entradas acima de 1.000 nos últimos 30 dias',
  'Receitas e despesas por mês neste ano',
  '5 maiores despesas do mês passado',
];

export function AssistentePage() {
  const { transactions, categories } = useAccounting();
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const uid = user?.uid;
  const historico = useRef<ItemHistorico[]>([]);

  const temCategorias = categories.length > 0;
  useEffect(() => {
    if (!uid || !temCategorias) return;
    let ativo = true;
    const names = categories.map((c) => c.nome);
    carregarHistorico(uid)
      .then((itens) => {
        if (!ativo) return;
        historico.current = itens;
        const anteriores: Message[] = itens.map((i) => ({
          ...i,
          answer: parseInterpretation(i.raw, names),
        }));
        setMessages((atuais) => [
          ...anteriores,
          ...atuais.filter((m) => !itens.some((i) => i.id === m.id)),
        ]);
      })
      .catch((error) => console.error('Falha ao carregar o histórico:', error));
    return () => {
      ativo = false;
    };
    // Carrega uma vez por usuário; mudanças de categoria não reabrem o histórico.
  }, [uid, temCategorias]);

  const limpar = () => {
    if (!uid || !window.confirm('Apagar o seu histórico do assistente?')) return;
    historico.current = [];
    setMessages([]);
    limparHistorico(uid).catch((error) => console.error('Falha ao limpar o histórico:', error));
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages]);

  const ask = async (text: string) => {
    const asked = text.trim();
    if (!asked || busy) return;
    const id = Date.now();
    const today = localDay(0);
    const names = categories.map((c) => c.nome);
    setBusy(true);
    setQuestion('');
    setMessages((prev) => [...prev, { id, question: asked, today }]);

    let answer: Message['answer'];
    try {
      const anterior = historico.current[historico.current.length - 1]?.raw;
      const raw = await askGemini(asked, today, names, anterior);
      answer = parseInterpretation(raw, names);
      if (uid && answer.kind === 'consulta') {
        historico.current = [...historico.current, { id, question: asked, today, raw }];
        salvarHistorico(uid, historico.current).catch((error) =>
          console.error('Falha ao salvar o histórico:', error)
        );
      }
    } catch (error) {
      answer = { kind: 'erro', mensagem: aiErrorMessage(error) };
    }
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, answer } : m)));
    setBusy(false);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    void ask(question);
  };

  const notice =
    'rounded-xl border p-4 text-sm border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300';

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Assistente
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Peça informações em texto livre. Ao Gemini vão apenas a sua pergunta, a data de hoje, os
          nomes das categorias e os filtros da consulta anterior; os valores são calculados aqui no navegador. Na camada gratuita o
          Google pode usar o que é enviado para melhorar os produtos dele: não escreva dados
          sensíveis na pergunta. Você pode continuar a anterior ("agora só os de 500").
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            disabled={busy}
            onClick={() => void ask(example)}
            className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {example}
          </button>
        ))}
      </div>

      {messages.length > 0 && (
        <button
          type="button"
          onClick={limpar}
          disabled={busy}
          className="text-xs text-slate-500 underline hover:text-slate-800 disabled:opacity-50 dark:text-slate-400 dark:hover:text-slate-200"
        >
          Limpar histórico
        </button>
      )}

      <div className="space-y-4" aria-live="polite">
        {messages.map((message) => (
          <div key={message.id} className="space-y-2">
            <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-slate-800 px-4 py-2 text-sm whitespace-pre-wrap break-words text-white dark:bg-slate-700">
              {message.question}
            </p>
            {!message.answer ? (
              <div className={`${notice} flex items-center gap-2`}>
                <Sparkles className="h-4 w-4 animate-pulse" /> Interpretando o pedido...
              </div>
            ) : message.answer.kind === 'consulta' ? (
              <AssistantResult
                question={message.question}
                today={message.today}
                query={message.answer.query}
                transactions={transactions}
                categories={categories}
              />
            ) : (
              <div className={notice}>
                {message.answer.kind === 'invalida'
                  ? `Não consegui montar uma consulta confiável (${message.answer.motivo}). Tente reformular, por exemplo informando o período.`
                  : message.answer.mensagem}
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="sticky bottom-3 flex gap-2">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={MAX_QUESTION_LENGTH}
          aria-label="Pergunta ao assistente"
          placeholder="Ex.: quanto gastei com fornecedores este mês?"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-4 py-3 text-sm text-slate-900 shadow-sm focus:border-slate-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
          className="inline-flex items-center gap-2 rounded-lg bg-slate-800 px-4 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50 dark:bg-slate-200 dark:text-slate-900 dark:hover:bg-white"
        >
          <Send className="h-4 w-4" /> Enviar
        </button>
      </form>
    </div>
  );
}
