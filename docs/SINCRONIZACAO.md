# Sincronização com o Bradesco

Requer o serviço `IntegracaoBradesco` instalado neste computador e Python 3.12.

## Instalar

1. Em PowerShell **como Administrador**, na pasta do serviço Bradesco, emita uma chave somente
   leitura (aparece uma vez):

   ```powershell
   .\.venv\Scripts\python scripts\windows\client_key.py issue --name contabil-agente --print
   ```

2. No Google Cloud, no seu projeto: **APIs e serviços → Credenciais → Criar credenciais → ID
   do cliente OAuth → App para computador**. Baixe o JSON e guarde fora do repositório.
3. Em PowerShell **comum**, na pasta deste projeto:

   ```powershell
   powershell -ExecutionPolicy Bypass -File agent\install.ps1 -OAuthCliente <caminho-do-json>
   ```

   Cole a chave quando for pedida e entre no navegador com a conta de administrador. Chave e
   login ficam cifrados (DPAPI) para o seu usuário do Windows.

**Atenção:** o computador age com a sua conta de administrador. Quem controlar a sua sessão do
Windows controla os dados do app. Mantenha o computador protegido.

## Antes do primeiro uso: simular

```powershell
py -3.12 "$env:LOCALAPPDATA\ContabilSync\app\main.py" simular 2026-12-01 2026-12-07
```

Nada é enviado. Compare com o extrato do banco: o serviço reúne mais de uma seção do retorno
do Bradesco, e itens marcados como repetidos precisam ser conferidos.

## Como funciona

O TV box escuta a plataforma e envia um aviso sem dados para o PC (`POST /verificar` na porta
9191) a cada minuto e quando há pedido. A cada aviso o PC:

- sincroniza ontem e hoje **sem pedir autorização** (depois de uma parada, retoma de onde ficou,
  até 31 dias). Não existe mais rotina diária;
- cria um recibo para cada **entrada nova** de hoje, que o box imprime. Invest Fácil não é
  impresso. O que já saiu fica registrado no PC e na nuvem e não se repete após reiniciar;
- trata o pedido manual: mostra **Autorizar / Recusar** e, sem resposta, avisa de novo em 30
  minutos, até expirar (23 horas). O período vai até 151 dias, em blocos de 31.

**Pausa noturna (22h às 4h, horário do PC):** nesse período o agente não manda sinal de vida
nem sincroniza sozinho; só atende pedidos feitos na plataforma. Ao voltar, retoma de onde
parou, e os recibos desse intervalo saem sem horário. O recibo automático só leva a hora
quando a comunicação com o banco foi contínua; as paradas ficam em `banco.paradas` no estado
local do agente.

A tarefa antiga `ContabilSync` (1 em 1 minuto) fica **desativada**; quem roda é a
`ContabilEscuta`. Log: `%LOCALAPPDATA%\ContabilSync\agente.log`.

Para atualizar o código no PC: `powershell -ExecutionPolicy Bypass -File agent\instalar_escuta.ps1`.
**Não** rode `agent\install.ps1` para atualizar: ele recria a tarefa de 1 minuto.

App do box: `tunel-android/`. Primeira configuração: `tunel-android\provisionar.ps1`.

## Remover

```powershell
Unregister-ScheduledTask ContabilSync -Confirm:$false
Remove-Item -Recurse "$env:LOCALAPPDATA\ContabilSync"
Remove-Item -Recurse HKCU:\Software\Classes\contabil-sync
```

Depois revogue a chave (`client_key.py revoke --name contabil-agente`) e, em
<https://myaccount.google.com/permissions>, o acesso do app.

## Como cada movimentação é identificada

O identificador usa data, número do documento, código do lançamento, tipo e valor informados pelo
banco, e não o texto nem a posição na lista. Sincronizar de novo não repete lançamentos.
Requer o serviço IntegracaoBradesco 1.5.0 ou mais novo.

## Atualizar uma instalação existente

Nesta ordem: publicar as regras do Firestore, publicar o site e rodar
`agent\instalar_escuta.ps1` (o agente instalado é uma cópia).

## Nome da movimentação

Prefixos como `PIX ENVIADO - DES:` são removidos do nome. O texto do banco fica em
`descricaoOriginal`; identificadores e duplicidade continuam calculados sobre ele.

## Conciliação

Um lançamento manual **pendente** é vinculado sozinho quando há exatamente um lançamento do banco
de mesmo tipo e valor, com até 1 dia de diferença, e nenhum outro manual disputa esse lançamento.
Dinheiro em espécie, manuais já confirmados e casos ambíguos aparecem em Movimentações para
escolha. O manual conciliado deixa de contar em totais; nada é apagado. "Desfazer" devolve o que o
lançamento do banco herdou, e o par não se vincula sozinho de novo. As rotinas rodam no navegador
de quem pode escrever.

## Rateio

As partes ficam dentro do próprio lançamento. Saldo, receitas e despesas usam só o valor original;
agrupamentos por categoria e destino usam as partes mais o restante. A soma das partes é validada
pelo aplicativo (as regras do Firestore limitam apenas a quantidade).

## Comprovantes

PDF, JPG, PNG ou WEBP, até 700 KB (imagens maiores são reduzidas no navegador), guardados no
Firestore em `comprovantes`. A leitura (pdf.js e OCR em português) acontece no aparelho; os
arquivos do OCR são servidos pelo próprio site em `/ocr/`. Confira sempre os campos lidos. O mesmo
arquivo ou a mesma identificação Pix é recusado. No plano gratuito o espaço total do Firestore é
de 1 GiB.

## Remetentes e destinos

Cadastro em `contrapartes`, criado a partir do nome do extrato e dos comprovantes. A união
automática exige nome igual (sem acento, caixa e espaços) ou CNPJ completo; nomes truncados pelo
banco são unidos pela opção Mesclar.

## Autoaprovação (opcional)

Pedidos **manuais** de e-mails listados em `autoaprovar` no `config.json` do computador
(`%LOCALAPPDATA%\ContabilSync\config.json`) rodam sem o aviso do Windows. A lista fica só nesse
computador, nunca no repositório. A rotina diária e pedidos de outros e-mails continuam pedindo
autorização. O e-mail do pedido é verificado pelas regras do Firestore: só quem entrou com a
conta Google correspondente consegue criar o pedido.
