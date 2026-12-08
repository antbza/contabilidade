# Guia: revisar, publicar e configurar

Para quem administra o repositório e o projeto Google. Siga na ordem. Onde houver `<…>`,
troque pelo valor real. **Nunca** coloque chave, senha ou e-mail pessoal em arquivo do
repositório: ele é público.

## O que muda

- Só entra quem estiver cadastrado como membro (papéis: administrador, operador, leitor).
- Os dados passam a ser da empresa, e não mais de cada login.
- Botão **Sincronizar com o Bradesco**: cria um pedido; o computador que tem o acesso ao banco
  o busca, pede autorização numa notificação do Windows e envia o extrato como pendente.
- As rotas `/api` passam a exigir login.

## 0. Confira antes de tudo

1. Abra <https://console.firebase.google.com> e veja se o projeto do arquivo
   `firebase-applet-config.json` (campo `projectId`) aparece para você.
2. Em <https://console.cloud.google.com/iam-admin/iam>, no mesmo projeto, seu papel deve ser
   **Proprietário** (Owner).

Se o projeto foi criado pelo AI Studio e **não** aparecer nos consoles, pare aqui: será preciso
criar um projeto Firebase próprio e trocar o `firebase-applet-config.json`.

## 1. Proteja as contas

- Ative a verificação em duas etapas na conta Google e no GitHub.
- Dê a outra pessoa administradora apenas o acesso necessário no projeto Google.

## 2. GitHub

Em **Settings** do repositório:

1. **Actions → General**: em *Fork pull request workflows*, exija aprovação para colaboradores
   de fora. Em *Workflow permissions*, marque **Read repository contents**.
2. **Code security**: ative *Secret scanning*, *Push protection* e *Dependabot alerts*.
3. Depois do primeiro CI verde, em **Rules → Rulesets**, proteja a `main`: exigir pull request,
   exigir os checks do workflow **CI**, bloquear force push.

## 3. Revise e aceite o pull request

1. Aba **Pull requests**. Como vem de um fork, clique em **Approve and run** para o CI rodar.
2. Confira em *Files changed*, com atenção especial a:
   - `firestore.rules` — é a barreira de acesso aos dados;
   - `.github/workflows/` — o que roda com permissão no seu repositório;
   - `server/auth.ts` e `agent/`.
3. Com o CI verde, **Merge pull request**. O merge, sozinho, não publica nada.

## 4. Configure o Firebase

No console do Firebase, no projeto:

1. **Authentication → Sign-in method**: **Google** ativado; ative também **Anônimo**
   (é a identidade do computador que sincroniza; sem aprovação ela não acessa nada).
2. **Authentication → Settings → Authorized domains**: deixe só `localhost` e os domínios em
   que o app é publicado.
3. **Authentication → Settings → User actions**: deixe a criação de contas ativada (o primeiro
   login precisa dela). Quem não é membro não acessa dados.
4. **Google Cloud → APIs e serviços → Credenciais → chave de API do navegador**: em
   *Restrições de API*, permita apenas *Identity Toolkit API*, *Token Service API* e
   *Cloud Firestore API*. **Não** use restrição por site (referrer): o computador que
   sincroniza não envia referrer e deixaria de funcionar.
5. **Firestore → Backups**: ative a recuperação pontual ou um backup agendado **antes** da
   migração (pode exigir o plano Blaze).

## 5. Cadastre os administradores e migre os dados

No seu computador, com [Node 22+](https://nodejs.org) e o
[Google Cloud CLI](https://cloud.google.com/sdk/docs/install):

```bash
git pull
npm install --legacy-peer-deps
gcloud auth application-default login
gcloud config set project <projectId>
```

Os comandos abaixo **só simulam**. Leia a saída e repita com `--aplicar`.

```bash
# os dois administradores (os e-mails ficam só no banco, não no código)
npm run admin -- cadastrar --admin <seu-email> --admin <email-do-outro-admin>

# copia os dados que hoje estão no seu login para o espaço da empresa (não apaga a origem)
npm run admin -- migrar --de <email-que-tem-os-dados>
```

## 6. Publique as regras e o app

Faça os dois em seguida: o app antigo não funciona com as regras novas, e vice-versa.

```bash
npx firebase login
npx firebase deploy --only firestore:rules --project <projectId>
```

App:

- **Pelo AI Studio** (se é assim hoje): importe a `main` atualizada e clique em *Publish*.
- **Pelo Cloud Run**: `gcloud run deploy <serviço> --source . --region <região>`.

Nos dois casos, o ambiente precisa de `NODE_ENV=production` e do segredo `GEMINI_API_KEY`
(em *Secrets*, nunca em arquivo). Depois, no console, confira em **Firestore → Rules** que a
data da última publicação é a de hoje.

## 7. Publicação automática das regras (opcional)

O workflow **Publicar regras** roda só manualmente, sem chave guardada no GitHub (usa
*Workload Identity Federation*). Para habilitar:

```bash
PROJETO=<projectId>
NUMERO=$(gcloud projects describe $PROJETO --format='value(projectNumber)')
REPO=evelynmonisesf-hub/contabilidade-

gcloud services enable iamcredentials.googleapis.com sts.googleapis.com firebaserules.googleapis.com
gcloud iam service-accounts create publicador-regras
gcloud projects add-iam-policy-binding $PROJETO \
  --member=serviceAccount:publicador-regras@$PROJETO.iam.gserviceaccount.com \
  --role=roles/firebaserules.admin
gcloud projects add-iam-policy-binding $PROJETO \
  --member=serviceAccount:publicador-regras@$PROJETO.iam.gserviceaccount.com \
  --role=roles/serviceusage.serviceUsageConsumer
gcloud iam workload-identity-pools create github --location=global
gcloud iam workload-identity-pools providers create-oidc repo \
  --location=global --workload-identity-pool=github \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping=google.subject=assertion.sub,attribute.repository=assertion.repository \
  --attribute-condition="assertion.repository=='$REPO' && assertion.ref=='refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding \
  publicador-regras@$PROJETO.iam.gserviceaccount.com \
  --role=roles/iam.workloadIdentityUser \
  --member=principalSet://iam.googleapis.com/projects/$NUMERO/locations/global/workloadIdentityPools/github/attribute.repository/$REPO
echo "projects/$NUMERO/locations/global/workloadIdentityPools/github/providers/repo"
```

No GitHub, **Settings → Environments → New environment** `producao`, com você como revisora
obrigatória. Em **Variables** desse ambiente: `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER` (a linha
impressa acima) e `GCP_SERVICE_ACCOUNT` (o e-mail `publicador-regras@…`).

## 8. Ligue o computador que sincroniza

Quem tem o computador com acesso ao banco segue `docs/SINCRONIZACAO.md` e envia a você o
**identificador do agente**. No app: **Configurações → Usuários e acesso → Computador de
sincronização**, cole o identificador e ative.

## 9. Confira

- [ ] Os dois administradores entram.
- [ ] Uma conta Google não cadastrada vê "acesso não liberado".
- [ ] Os lançamentos antigos aparecem.
- [ ] **Sincronizar** gera a notificação no computador, e após autorizar as transações chegam
      como pendentes.
- [ ] Sincronizar o mesmo período de novo não duplica.

## Se algo der errado

Publique de novo a versão anterior do app e restaure as regras anteriores em **Firestore →
Rules → histórico**. A migração só copia, então os dados originais continuam lá.

## Tirar o acesso de alguém

No app, desative a pessoa em **Usuários e acesso**. Para parar a sincronização, desative o
computador no mesmo lugar.
