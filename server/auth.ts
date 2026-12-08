import type { NextFunction, Request, Response } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface Identidade {
  uid: string;
  email: string;
}

export interface AuthDeps {
  /** Valida o token de login e devolve a identidade; lança se for inválido. */
  verificarToken(token: string): Promise<Identidade>;
  /** Papel do membro ativo, ou null. */
  papelDoMembro(identidade: Identidade, token: string): Promise<string | null>;
}

export function criarAuthFirebase(config: {
  projectId: string;
  firestoreDatabaseId: string;
}): AuthDeps {
  const jwks = createRemoteJWKSet(
    new URL(
      'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'
    )
  );
  const base =
    `https://firestore.googleapis.com/v1/projects/${config.projectId}` +
    `/databases/${config.firestoreDatabaseId}/documents/empresa/principal/membros/`;

  return {
    async verificarToken(token) {
      const { payload } = await jwtVerify(token, jwks, {
        algorithms: ['RS256'],
        issuer: `https://securetoken.google.com/${config.projectId}`,
        audience: config.projectId,
      });
      const firebase = payload.firebase as { sign_in_provider?: string } | undefined;
      if (
        !payload.sub ||
        typeof payload.email !== 'string' ||
        payload.email_verified !== true ||
        firebase?.sign_in_provider !== 'google.com'
      ) {
        throw new Error('Token sem login Google verificado.');
      }
      return { uid: payload.sub, email: payload.email.toLowerCase() };
    },

    // Lê o próprio cadastro com o token do usuário: as regras do Firestore valem aqui também.
    async papelDoMembro(identidade, token) {
      const resposta = await fetch(base + encodeURIComponent(identidade.email), {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (resposta.status === 403 || resposta.status === 404) return null;
      if (!resposta.ok) throw new Error(`Falha ao consultar o cadastro (${resposta.status}).`);
      const { fields } = (await resposta.json()) as {
        fields?: { ativo?: { booleanValue?: boolean }; papel?: { stringValue?: string } };
      };
      return fields?.ativo?.booleanValue === true ? (fields.papel?.stringValue ?? null) : null;
    },
  };
}

/** Exige membro ativo com permissão de escrita e limita requisições por usuário. */
export function exigirMembro(
  deps: AuthDeps,
  opcoes: { limitePorMinuto?: number; agora?: () => number } = {}
) {
  const limite = opcoes.limitePorMinuto ?? 30;
  const agora = opcoes.agora ?? Date.now;
  const janelas = new Map<string, { inicio: number; total: number }>();

  return async (req: Request, res: Response, next: NextFunction) => {
    const token = /^Bearer ([\w.-]+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) {
      res.status(401).json({ error: 'Entre com sua conta para continuar.' });
      return;
    }

    let identidade: Identidade;
    try {
      identidade = await deps.verificarToken(token);
    } catch {
      res.status(401).json({ error: 'Sessão inválida ou expirada. Entre novamente.' });
      return;
    }

    const instante = agora();
    let janela = janelas.get(identidade.uid);
    if (!janela || instante - janela.inicio >= 60_000) {
      janela = { inicio: instante, total: 0 };
      janelas.set(identidade.uid, janela);
    }
    janela.total += 1;
    if (janela.total > limite) {
      res.status(429).json({ error: 'Muitas requisições. Aguarde um minuto.' });
      return;
    }

    try {
      const papel = await deps.papelDoMembro(identidade, token);
      if (papel !== 'administrador' && papel !== 'operador') {
        res.status(403).json({ error: 'Seu acesso não permite esta operação.' });
        return;
      }
    } catch {
      res.status(503).json({ error: 'Não foi possível verificar seu acesso agora.' });
      return;
    }
    next();
  };
}
