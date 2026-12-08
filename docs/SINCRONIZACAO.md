# Sincronização com o Bradesco

Requer o serviço `IntegracaoBradesco` instalado neste computador e Python 3.12.

## Instalar

1. Em PowerShell **como Administrador**, na pasta do serviço Bradesco, emita uma chave somente
   leitura (aparece uma vez):

   ```powershell
   .\.venv\Scripts\python scripts\windows\client_key.py issue --name contabil-agente --print
   ```

2. Em PowerShell **comum**, na pasta deste projeto:

   ```powershell
   powershell -ExecutionPolicy Bypass -File agent\install.ps1
   ```

   Cole a chave quando for pedida. Ela é guardada cifrada (DPAPI) para o seu usuário.
3. No app: **Configurações → usuários → Computador de sincronização**, cole o identificador
   mostrado e aprove.

## Antes do primeiro uso: simular

```powershell
py -3.12 "$env:LOCALAPPDATA\ContabilSync\app\main.py" simular 2026-12-01 2026-12-07
```

Nada é enviado. Compare com o extrato do banco: o serviço reúne mais de uma seção do retorno
do Bradesco, e itens marcados como repetidos precisam ser conferidos.

## Como funciona

A cada minuto uma tarefa consulta se há pedido e termina. Havendo, mostra a notificação
**Autorizar / Recusar**; sem resposta, avisa de novo em 30 minutos, até o pedido expirar
(23 horas). Só dias encerrados (até ontem) são importados, como lançamentos pendentes.

Log: `%LOCALAPPDATA%\ContabilSync\agente.log`.

## Remover

```powershell
Unregister-ScheduledTask ContabilSync -Confirm:$false
Remove-Item -Recurse "$env:LOCALAPPDATA\ContabilSync"
Remove-Item -Recurse HKCU:\Software\Classes\contabil-sync
```

Depois revogue a chave (`client_key.py revoke --name contabil-agente`) e remova o computador no app.
