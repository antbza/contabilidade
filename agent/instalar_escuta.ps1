# Troca a verificacao de 1 em 1 minuto pela escuta do aviso do TV box.
# Rode como o seu usuario. A regra de firewall so e criada se o PowerShell estiver elevado.
param(
  [string]$Pc = '10.0.0.148',
  [string]$Box = '10.0.0.163',
  [int]$Porta = 9191
)
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:LOCALAPPDATA 'ContabilSync'
$destino = Join-Path $base 'app'
$arquivo = Join-Path $base 'config.json'
if (-not (Test-Path $arquivo)) { throw 'Agente nao configurado. Rode agent\install.ps1 antes.' }

Copy-Item "$PSScriptRoot\main.py" $destino -Force
Copy-Item "$PSScriptRoot\contabil_agent\*.py" "$destino\contabil_agent" -Force

$config = Get-Content $arquivo -Raw | ConvertFrom-Json
$config.PSObject.Properties.Remove('impressora')   # a impressao passa a ser do box
$config | Add-Member -Force escuta ([pscustomobject]@{ host = $Pc; porta = $Porta; box = $Box })
# Sem BOM: o agente le o arquivo como UTF-8 puro.
[IO.File]::WriteAllText($arquivo, ($config | ConvertTo-Json -Depth 5))

$python = (& py -3.12 -c 'import sys; print(sys.executable)').Trim()
$pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
$acao = New-ScheduledTaskAction -Execute $pythonw -Argument "`"$destino\main.py`" escutar"
$gatilho = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$opcoes = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'ContabilEscuta' -Action $acao -Trigger $gatilho -Settings $opcoes -Force | Out-Null
Start-ScheduledTask -TaskName 'ContabilEscuta'
Write-Host "Tarefa ContabilEscuta criada e iniciada ($Pc`:$Porta)."

$regra = "New-NetFirewallRule -DisplayName 'Contabil - aviso do TV box' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Porta -LocalAddress $Pc -RemoteAddress $Box -Profile Private"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole('Administrators')
if ($admin) {
  Get-NetFirewallRule -DisplayName 'Contabil - aviso do TV box' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Invoke-Expression $regra | Out-Null
  Write-Host 'Regra de firewall criada.'
} else {
  Write-Warning "Falta a regra de firewall. Em um PowerShell como Administrador, rode:`n$regra"
}
