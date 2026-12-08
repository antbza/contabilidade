// Firebase AI Logic no cliente (Gemini Developer API, camada gratuita): sem chave própria no
// código e sem servidor.
import { GoogleAIBackend, getAI, getGenerativeModel } from 'firebase/ai';
import { ReCaptchaEnterpriseProvider, initializeAppCheck } from 'firebase/app-check';
import firebaseConfig from '../../firebase-applet-config.json';
import { app } from '../firebase';
import { MAX_QUESTION_LENGTH, buildSystemInstruction } from './prompt';
import { RESPONSE_SCHEMA } from './query';

// Modelos disponíveis: https://firebase.google.com/docs/ai-logic/models
// Flash-Lite: 500 pedidos por dia na camada gratuita (o Flash comum permite 20).
export const GEMINI_MODEL = 'gemini-3.5-flash-lite';

// App Check é opcional: só liga se a configuração tiver uma site key do reCAPTCHA Enterprise.
const siteKey = (firebaseConfig as { appCheckSiteKey?: string }).appCheckSiteKey;
if (siteKey) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(siteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

const ai = getAI(app, { backend: new GoogleAIBackend() });

/** Devolve o JSON bruto da IA; quem chama deve validar com parseInterpretation. */
export async function askGemini(
  question: string,
  today: string,
  categoryNames: string[],
  previous = ''
): Promise<string> {
  const model = getGenerativeModel(ai, {
    model: GEMINI_MODEL,
    systemInstruction: buildSystemInstruction(today, categoryNames, previous),
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: RESPONSE_SCHEMA,
    },
  });
  const result = await model.generateContent(question.slice(0, MAX_QUESTION_LENGTH));
  return result.response.text();
}
