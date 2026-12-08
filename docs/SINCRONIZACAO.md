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

A cada minuto uma tarefa consulta se há pedido e termina. Havendo, mostra a notificação
**Autorizar / Recusar**; sem resposta, avisa de novo em 30 minutos, até o pedido expirar
(23 horas). Só dias encerrados (até ontem) são importados, como lançamentos pendentes. O período vai até
151 dias, consultado no banco em blocos de 31.

Log: `%LOCALAPPDATA%\ContabilSync\agente.log`.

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
