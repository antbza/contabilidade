# Instala o agente para o usuario atual (sem administrador).
param([Parameter(Mandatory)][string]$OAuthCliente, [string]$Config)
$ErrorActionPreference = 'Stop'
# No Windows PowerShell, $PSScriptRoot fica vazio no valor padrao de um parametro.
if (-not $Config) { $Config = Join-Path $PSScriptRoot '..\firebase-applet-config.json' }
$Config = (Resolve-Path $Config).Path
$OAuthCliente = (Resolve-Path $OAuthCliente).Path
if (-not (Get-Content $Config -Raw | ConvertFrom-Json).projectId) { throw "Nao e a configuracao do Firebase: $Config" }
if (-not (Get-Content $OAuthCliente -Raw | ConvertFrom-Json).installed) { throw "Nao e um cliente OAuth 'App para computador': $OAuthCliente" }
$destino = Join-Path $env:LOCALAPPDATA 'ContabilSync\app'
New-Item -ItemType Directory -Force "$destino\contabil_agent" | Out-Null
# Copia o codigo: trocar de branch no repositorio nao muda o que esta rodando.
Copy-Item "$PSScriptRoot\main.py" $destino -Force
Copy-Item "$PSScriptRoot\contabil_agent\*.py" "$destino\contabil_agent" -Force
$python = (& py -3.12 -c 'import sys; print(sys.executable)').Trim()
& $python "$destino\main.py" configurar $Config $OAuthCliente
if ($LASTEXITCODE -ne 0) { throw 'Configuracao nao concluida; a tarefa nao foi criada.' }
$pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
$acao = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$destino\main.py`" verificar"
$gatilhos = @(
  New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
)
$opcoes = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
Register-ScheduledTask -TaskName 'ContabilSync' -Action $acao -Trigger $gatilhos -Settings $opcoes -Force | Out-Null
Write-Host 'Tarefa ContabilSync criada (a cada 1 minuto).'
