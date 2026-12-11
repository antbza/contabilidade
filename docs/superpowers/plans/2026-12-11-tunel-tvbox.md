# Túnel no TV box: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Passos com `- [ ]`.

**Goal:** o TV box escuta a plataforma, avisa o PC e imprime.

**Architecture:** app Kotlin com serviço em primeiro plano e Firestore em tempo real; escuta HTTP
mínima no agente do PC; identidade própria e restrita nas regras.

**Tech Stack:** Python 3.12 (stdlib), Firestore rules + emulador, Kotlin, Gradle 8.10.2, SDK 34,
JDK 17.

**Spec:** `docs/superpowers/specs/2026-12-11-tunel-tvbox-design.md`

## Global Constraints

- O PC nunca conecta no box. `POST /verificar`: sem corpo lido, resposta 204.
- Box sem conta de administrador, chave do banco ou certificado.
- Escuta: `10.0.0.148:9191`, só o cliente `10.0.0.163`, no máximo 1 execução a cada 5 s.
- Aviso periódico do box: 60 s (sincronização automática, sem rotina diária; pedido posterior).
- Ao ligar, o box abre `com.intelbras.isiclite`.
- Impressora: `10.0.0.169:9100`, limite 30 s.
- ESC/POS idêntico ao de `agent/contabil_agent/impressora.py`; 1500 linhas; expira em 24 h.
- Não publicar regras nem site (outra sessão lança). Sem commit nem push.
- Não alterar `firebase-applet-config.json` (já estava modificado).

## Desvio do desenho

UID não fica escrito nas regras: o aparelho é autorizado pelo documento
`empresa/principal/dispositivos/{uid}` com `ativo == true`, que nenhuma regra permite gravar (só o
console). Assim as regras podem ser publicadas antes de o usuário existir.

## Review Focus

- PC desligado no aviso: o box segue imprimindo.
- Impressora sem resposta: pedido vira `erro` com mensagem; o próximo é tentado.
- Pedido com mais de 24 h ao reconectar: `erro`, sem imprimir.
- Dois eventos para o mesmo pedido: a transação deixa só um imprimir.
- Cliente que não é o box, ou outro método/caminho: recusado, nada executa.

### Task 1: Escuta no PC

**Files:** Create `agent/contabil_agent/escuta.py`, `agent/tests/test_escuta.py`,
`agent/instalar_escuta.ps1`; Modify `agent/contabil_agent/__main__.py`.

**Interfaces:** `make_server(host: str, port: int, allowed: str, poke: Callable[[], None])`;
`Runner(run: Callable[[], None], min_interval: float = 5.0)` com `poke()`, `loop_once()`;
comandos `escutar` e `verificar --esperar`; `config.json`:
`"escuta": {"host", "porta", "box"}`.

- [ ] Testes: 204 e um `poke` no POST do cliente permitido; 403 para outro IP; 404 para outro
  caminho; GET não executa; vários `poke` antes de rodar viram uma execução.
- [ ] Implementar e rodar `python -m unittest discover -s agent/tests -t agent`.
- [ ] `instalar_escuta.ps1`: copia o código para `%LOCALAPPDATA%\ContabilSync\app`, grava
  `escuta` e remove `impressora` do `config.json`, cria a tarefa `ContabilEscuta` no logon e a
  regra de firewall (esta parte só se elevado; senão, imprime o comando).

### Task 2: Regras e textos da plataforma

**Files:** Modify `firestore.rules`, `src/services/impressao.ts`; Create
`tests/rules/impressora.test.ts`.

**Interfaces:** `isImpressora()`.

- [ ] Testes: aparelho autorizado lê `sincronizacao/pedido`, lista `impressoes`, faz
  `pendente→imprimindo→impresso`; não lê `transactions`, `sincronizacao/saldo`, `membros`; não
  cria pedido nem impressão; não grava `dispositivos`; sem documento ou `ativo == false`, nada.
- [ ] Implementar; `npm run test:rules` e `npm run lint`.
- [ ] Textos: "Enviado para a impressora."; "A impressora ainda não respondeu. Confira se o
  aparelho de impressão está ligado."; espera de 30 s.

### Task 3: App Android

**Files:** Create `tunel-android/` (`settings.gradle.kts`, `build.gradle.kts`,
`app/build.gradle.kts`, manifest, `network_security_config.xml`, `Escpos.kt`, `Tunel.kt`,
`TunelService.kt`, `Inicio.kt`, `app/src/test/.../EscposTest.kt`, `provisionar.ps1`).

**Interfaces:** pacote `br.contabil.tunel`; `Escpos.render(content: String): ByteArray` (lança
`PrinterError`); provisão em `files/provisao.json` (gravada por adb como root, lida e apagada
pelo app): `apiKey, appId, projectId, email, senha, pcHost, pcPorta, impressoraHost,
impressoraPorta`.

- [ ] Vetores gerados pelo `render` do Python e teste Kotlin que compara os bytes.
- [ ] Implementar `Escpos`; `gradle :app:testReleaseUnitTest`.
- [ ] Serviço, tela de estado, início no boot; `gradle :app:assembleRelease` assinado com chave
  fora do repositório.

### Task 4: Instalação e verificação

- [ ] Instalar o APK no box e conferir que o serviço sobe.
- [ ] Instalar a escuta no PC; testar o `POST /verificar` a partir do box.
- [ ] Ações do usuário: ativar E-mail/senha no console, rodar `provisionar.ps1`, criar o
  documento do aparelho, regra de firewall, IPs no roteador.
- [ ] Fechar o ADB pela rede só depois de a impressão estar validada.
- [ ] Avisar a sessão "Integração de extrato em produção" para lançar a nova versão.
