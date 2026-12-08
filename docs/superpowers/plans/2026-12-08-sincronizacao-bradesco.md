# Sincronização com o Bradesco — plano

**Spec:** `docs/superpowers/specs/2026-12-08-sincronizacao-bradesco-design.md` (aprovado)

**Execução:** direta, na própria sessão. Cada tarefa tem teste antes e commit ao final.

## Modelo (`empresa/principal/…`)

| Caminho | Quem escreve |
|---|---|
| `membros/{email minúsculo}` `{email,nome,papel,ativo}` | administrador (nunca o próprio registro) |
| `agentes/{uid}` `{nome,ativo}` | administrador |
| `transactions`, `categories`, `accounts`, `imports`, `settings` | administrador e operador; agente só cria transação pendente |
| `sincronizacao/pedido` | administrador e operador criam; agente muda o estado |
| `sincronizacao/agenda` `{ativa,hora,dias}` | administrador |
| `sincronizacao/agente` `{vistoEm}` | agente |
| `registros/{id}` | agente cria; ninguém altera |

Pedido: `{inicio,fim,solicitante,origem:'manual'|'periodica',estado,criadoEm,expiraEm,mensagem,quantidade}`;
estados `pendente → executando → concluido|erro`, `pendente → recusado`. Período ≤ 31 dias,
validade ≤ 24 h, um aberto por vez.

## Tarefas

1. **Regras** — `firestore.rules`, `tests/rules.test.ts` (emulador). Casos negados: não membro,
   e-mail não verificado, inativo, leitor escrevendo, admin alterando a si, agente lendo ou
   alterando transação, pedido com campo extra, período de 32 dias, segundo pedido aberto.
2. **API** — `server/auth.ts` (`requireMember`), limite de requisições, `/api` protegido,
   escuta em `127.0.0.1` por padrão; `tests/auth.test.ts`.
3. **App** — acesso por membro, dados na empresa, paginação, logs sem dados pessoais,
   duplicidade com ordem entre iguais; `tests/hash.test.ts`.
4. **Telas** — usuários e agente (Configurações), botão Sincronizar com estado e agenda.
5. **Agente** — `agent/` em Python 3.12 só com a biblioteca padrão; `agent/tests/`.
6. **Operação** — `scripts/admin.ts` (cadastro inicial e migração, com simulação), `docs/SINCRONIZACAO.md`.
7. **Verificação e pull request.**

## Foco da revisão

- Sincronizar o mesmo período duas vezes não duplica.
- Falha no meio da sincronização: o pedido vira `erro`, e repetir completa o que faltou.
- Agente morto durante `executando`: o pedido vencido pode ser substituído.
- Serviço Bradesco já ligado não é desligado.
- Resposta do banco com várias páginas.
