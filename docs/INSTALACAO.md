# Instalação própria, sem custo

O app roda no seu computador; o Firebase (plano **Spark**, gratuito, sem cartão) guarda o login
e os dados. Não use o plano Blaze nem o Cloud Run.

## 1. Projeto Firebase (com a sua conta Google)

```powershell
npx firebase login
npx firebase projects:create <id-unico>
npx firebase apps:create web contabilidade --project <id-unico>
npx firebase apps:sdkconfig web --project <id-unico>
npx firebase firestore:databases:create "(default)" --location southamerica-east1 --project <id-unico>
npx firebase deploy --only firestore --project <id-unico>
```

Copie os valores do `sdkconfig` para `firebase-applet-config.json` (mantenha
`firestoreDatabaseId` como `(default)`). Essa chave web é pública por natureza.

No console (<https://console.firebase.google.com>), no projeto:

1. **Authentication → Sign-in method:** ative **somente Google**. Não ative Anônimo nem
   e-mail e senha.
2. **Firestore → Dados:** crie os administradores. Coleção `empresa`, documento `principal`,
   subcoleção `membros`; um documento por pessoa, com o **e-mail em minúsculas** como
   identificador e os campos `email` (texto, igual ao identificador), `nome` (texto),
   `papel` (texto, `administrador`) e `ativo` (booleano, `true`).

Cadastre somente as duas pessoas com acesso. Depois que as duas entrarem pela primeira vez,
desligue em **Authentication → Settings → User actions** a opção de criar contas: nenhuma outra
conta Google conseguirá nem se registrar. Para incluir alguém no futuro, religue
temporariamente.

## 2. App

```powershell
npm ci --ignore-scripts
npm run build
$env:NODE_ENV = 'production'; $env:HOST = '127.0.0.1'; npm start
```

Abra <http://localhost:3000>. `HOST=127.0.0.1` mantém o app acessível só neste computador.

**IA (opcional):** crie uma chave em <https://aistudio.google.com/apikey> e grave em `.env` como
`GEMINI_API_KEY=...`. No plano gratuito do Gemini o Google pode usar o conteúdo enviado para
melhorar seus produtos: não envie extratos reais por esse caminho se isso for um problema. A
sincronização com o Bradesco **não** usa IA.

## Publicar na internet (Firebase Hosting, gratuito)

```powershell
npm run build
npx firebase deploy --only hosting --project <id-unico>
```

O app fica em `https://<id-unico>.web.app`. Só membros veem dados. A importação de arquivos
precisa do servidor e funciona apenas pelo app local.

## 3. Agente de sincronização

Veja [SINCRONIZACAO.md](SINCRONIZACAO.md).

## Limites do plano gratuito

Cerca de 50 mil leituras e 20 mil gravações por dia. O agente, verificando a cada minuto, usa
uma pequena parte. Ao atingir o limite o serviço para até o dia seguinte, sem cobrança.
