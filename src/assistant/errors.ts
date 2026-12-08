export const AI_NOT_ENABLED_MESSAGE =
  'O Assistente ainda não está ativado neste projeto. Um administrador precisa abrir o console do Firebase, entrar em "AI Logic", clicar em "Começar" e escolher a Gemini Developer API (gratuita). Depois, aguarde alguns minutos e tente de novo.';

/** Mensagem para falhas da chamada ao Firebase AI Logic. */
export function aiErrorMessage(error: unknown): string {
  const err = (error ?? {}) as {
    code?: unknown;
    message?: unknown;
    customErrorData?: { status?: unknown };
  };
  const code = String(err.code ?? '');
  const message = String(err.message ?? '');
  const status = Number(err.customErrorData?.status ?? 0);

  if (
    code.endsWith('api-not-enabled') ||
    /SERVICE_DISABLED|api-not-enabled|firebasevertexai\.googleapis\.com.*(disabled|not been used)/i.test(
      message
    )
  ) {
    return AI_NOT_ENABLED_MESSAGE;
  }
  if (/prepayment credits|billing/i.test(message) && status === 429) {
    return 'O projeto está no plano pago do Gemini e sem créditos. No AI Studio, remova o faturamento do projeto para voltar à camada gratuita, ou adicione créditos.';
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(message)) {
    return 'O limite gratuito do Gemini foi atingido. Aguarde um pouco e tente novamente.';
  }
  if (/app ?check/i.test(message) || status === 401) {
    return 'O App Check recusou o pedido. Confira a chave de site configurada e o registro do app no console do Firebase.';
  }
  if (status === 403) {
    return 'O Gemini recusou o pedido (403). Confira se o "AI Logic" está ativado no console do Firebase e se a chave web permite a API Firebase AI Logic.';
  }
  if (status === 404) {
    return 'O modelo de IA configurado não está disponível. Atualize o nome do modelo no aplicativo.';
  }
  return 'Não foi possível consultar o Gemini. Verifique a internet e tente novamente.';
}
