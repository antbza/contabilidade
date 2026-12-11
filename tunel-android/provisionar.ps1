# Cria o usuario do aparelho no Firebase e entrega a configuracao ao TV box por adb (root).
# Antes: no console do Firebase, ative o provedor "E-mail/senha". A senha nunca aparece.
param(
  [string]$Aparelho = '10.0.0.163:8989',
  [string]$Pc = '10.0.0.148',
  [string]$Impressora = '10.0.0.169',
  [string]$Email = 'impressora-tvbox@contabil.invalid',
  [string]$Config = (Join-Path $PSScriptRoot '..\firebase-applet-config.json')
)
$ErrorActionPreference = 'Stop'
$firebase = Get-Content $Config -Raw | ConvertFrom-Json
$pacote = 'br.contabil.tunel'

$bytes = [byte[]]::new(24)
[Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$senha = [Convert]::ToBase64String($bytes)

try {
  $conta = Invoke-RestMethod -Method Post -ContentType 'application/json' `
    -Uri "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=$($firebase.apiKey)" `
    -Body (@{ email = $Email; password = $senha; returnSecureToken = $true } | ConvertTo-Json)
} catch {
  $motivo = ($_.ErrorDetails.Message | ConvertFrom-Json).error.message
  if ($motivo -eq 'OPERATION_NOT_ALLOWED') { throw 'Ative o provedor E-mail/senha no console do Firebase e rode de novo.' }
  if ($motivo -eq 'EMAIL_EXISTS') { throw "O usuario $Email ja existe. Apague-o em Authentication > Users e rode de novo." }
  throw "O Firebase recusou a criacao do usuario: $motivo"
}

$provisao = [ordered]@{
  apiKey = $firebase.apiKey; appId = $firebase.appId; projectId = $firebase.projectId
  email = $Email; senha = $senha
  pcHost = $Pc; pcPorta = '9191'; impressoraHost = $Impressora; impressoraPorta = '9100'
} | ConvertTo-Json -Compress

adb connect $Aparelho | Out-Null
$dir = "/data/data/$pacote/files"
adb -s $Aparelho shell "am force-stop $pacote; mkdir -p $dir"
# Pela entrada padrao: a senha nao vai para a linha de comando.
$provisao | adb -s $Aparelho shell "umask 077; cat > $dir/provisao.json"
adb -s $Aparelho shell "d=/data/data/$pacote; u=`$(stat -c %u `$d); chown -R `$u:`$u $dir; restorecon -R `$d; am start -n $pacote/.Inicio" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Falha ao entregar a configuracao ao aparelho.' }

# A tela do tunel abriu para ler a configuracao: devolve o ISIC Lite para a frente.
Start-Sleep -Seconds 10
adb -s $Aparelho shell 'monkey -p com.intelbras.isiclite -c android.intent.category.LAUNCHER 1' | Out-Null

Write-Host ''
Write-Host 'Falta autorizar o aparelho. No console do Firestore, crie o documento:'
Write-Host "  empresa/principal/dispositivos/$($conta.localId)"
Write-Host '  campo: ativo  tipo: boolean  valor: true'
