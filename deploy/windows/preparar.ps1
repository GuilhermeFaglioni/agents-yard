# Prepara o Windows para hospedar o Agents Yard no WSL2: Ubuntu com systemd, sem dormir, e religando sozinho.
# Uso: PowerShell como administrador, na sua conta de sempre:
#   powershell -ExecutionPolicy Bypass -File preparar.ps1
# Pode rodar de novo. Se pedir para reiniciar, reinicie e rode outra vez.
$ErrorActionPreference = 'Stop'
$Distro = 'Ubuntu-24.04'
$env:WSL_UTF8 = '1'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { throw 'Abra o PowerShell como administrador.' }

Write-Host '== WSL e Ubuntu'
$instaladas = @()
try { $instaladas = @(wsl.exe --list --quiet 2>$null | ForEach-Object { $_.Trim() }) } catch {}
if ($instaladas -notcontains $Distro) {
  wsl.exe --install -d $Distro --no-launch
  if ($LASTEXITCODE -ne 0) { throw 'O WSL nao instalou. Reinicie o Windows, confira a virtualizacao na BIOS e rode de novo.' }
  Write-Host ''
  Write-Host "Agora: 1) reinicie se o Windows pedir; 2) abra '$Distro' no menu Iniciar e crie usuario e senha; 3) rode este script de novo."
  exit 0
}
wsl.exe --update | Out-Null
wsl.exe -d $Distro -u root --exec true
if ($LASTEXITCODE -ne 0) { throw "Abra '$Distro' no menu Iniciar uma vez, crie o usuario e rode de novo." }

Write-Host '== limites do WSL'
$ram = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
$memoria = [math]::Max(4, [math]::Floor($ram * 0.75))
$config = Join-Path $env:USERPROFILE '.wslconfig'
if ((Test-Path $config) -and -not (Test-Path "$config.antes")) { Copy-Item $config "$config.antes" }
# vmIdleTimeout=-1: o WSL nao desliga por falta de uso.
@"
[wsl2]
memory=${memoria}GB
swap=8GB
vmIdleTimeout=-1
"@ | Set-Content -Path $config -Encoding ascii

Write-Host '== systemd ligado e Ubuntu sem acesso aos arquivos do Windows'
$usuario = (wsl.exe -d $Distro --exec whoami).Trim()
if ($usuario -eq 'root') { throw "Abra '$Distro' no menu Iniciar, crie o seu usuario e rode de novo." }
@"
[boot]
systemd=true
[user]
default=$usuario
[automount]
enabled=false
[interop]
enabled=false
appendWindowsPath=false
"@ | wsl.exe -d $Distro -u root --exec sed -n 's/\r$//;w /etc/wsl.conf'

Write-Host '== energia: nunca dormir na tomada, nem com a tampa fechada'
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /hibernate off
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0
powercfg /setactive SCHEME_CURRENT

Write-Host '== Windows Update: sem reiniciar com alguem conectado'
$wu = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU'
New-Item -Path $wu -Force | Out-Null
Set-ItemProperty -Path $wu -Name NoAutoRebootWithLoggedOnUsers -Value 1 -Type DWord

Write-Host '== tarefa que mantem o WSL de pe'
# Precisa rodar na sua conta: o WSL nao funciona como SYSTEM. A senha fica no cofre do Agendador, para a
# tarefa rodar antes de alguem entrar no Windows.
$conta = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$senha = Read-Host "Senha do Windows da conta $conta (a senha, nao o PIN)" -AsSecureString
$clara = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($senha))
$acao = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\wsl.exe" -Argument "-d $Distro -u root --exec /usr/bin/sleep infinity"
$aoLigar = New-ScheduledTaskTrigger -AtStartup
# Se o WSL cair, volta em ate 5 minutos. Se ja estiver rodando, nada acontece.
$vigia = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5)
$opcoes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'Agents Yard' -Action $acao -Trigger $aoLigar, $vigia -Settings $opcoes `
  -User $conta -Password $clara -RunLevel Highest -Force | Out-Null
$clara = $null

wsl.exe --shutdown
Start-Sleep -Seconds 5
Start-ScheduledTask -TaskName 'Agents Yard'
Start-Sleep -Seconds 15
$estado = (Get-ScheduledTask -TaskName 'Agents Yard').State
$systemd = (wsl.exe -d $Distro -u root --exec ps -p 1 -o comm=).Trim()
if ($estado -ne 'Running' -or $systemd -ne 'systemd') {
  throw "Algo nao subiu (tarefa: $estado, processo 1: $systemd). Confira a senha e rode de novo."
}
Write-Host ''
Write-Host "Windows pronto. Siga no '$Distro' com o passo 3 de docs/implantacao.md."
