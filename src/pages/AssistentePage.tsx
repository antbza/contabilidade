import React, { useEffect, useRef, useState } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { aiErrorMessage } from '../assistant/errors';
import { askGemini } from '../assistant/gemini';
import { MAX_QUESTION_LENGTH } from '../assistant/prompt';
import { type Interpretation, parseInterpretation } from '../assistant/query';
import { AssistantResult } from '../components/assistant/AssistantResult';
import { localDay } from '../components/sync/syncData';
import { useAccounting } from '../context/AccountingContext';

interface Message {
  id: number;
  question: string;
  today: string;
  answer?: Interpretation | { kind: 'erro'; mensagem: string };
}

const EXAMPLES = [
  'Movimentações de hoje',
  'Gráfico de gastos deste mês',
  'Receitas e despesas por mês neste ano',
  '5 maiores despesas do mês passado',
];

export function AssistentePage() {
  const { transactions, categories } = useAccounting();
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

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
      answer = parseInterpretation(await askGemini(asked, today, names), names);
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
          Peça informações em texto livre. Ao Gemini vão apenas a sua pergunta, a data de hoje e os
          nomes das categorias; os valores são calculados aqui no navegador. Na camada gratuita o
          Google pode usar o que é enviado para melhorar os produtos dele: não escreva dados
          sensíveis na pergunta. Cada pergunta é respondida de forma independente.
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
