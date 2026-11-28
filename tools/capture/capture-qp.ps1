# Small login window for the Quick Play capture tool (Windows).
# Asks for the TETR.IO account in a form, then runs tools/capture/run.mjs in this window.
# The password only lives in this process's environment and is cleared when the capture ends.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$form = New-Object Windows.Forms.Form
$form.Text = 'TETR.3DS - captura de Quick Play'
$form.Size = New-Object Drawing.Size(360, 270)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.TopMost = $true

function Add-Field($label, $y, $password) {
  $l = New-Object Windows.Forms.Label
  $l.Text = $label; $l.Location = New-Object Drawing.Point(16, $y); $l.Size = New-Object Drawing.Size(110, 20)
  $form.Controls.Add($l)
  $t = New-Object Windows.Forms.TextBox
  $t.Location = New-Object Drawing.Point(130, ($y - 3)); $t.Size = New-Object Drawing.Size(195, 22)
  if ($password) { $t.UseSystemPasswordChar = $true }
  $form.Controls.Add($t)
  return $t
}

$user = Add-Field 'Usuario' 20 $false
$pass = Add-Field 'Contrasena' 55 $true
$totp = Add-Field '2FA (opcional)' 90 $false
$mins = Add-Field 'Minutos' 125 $false
$mins.Text = '15'

$info = New-Object Windows.Forms.Label
$info.Text = 'Solo observa partidas de Quick Play (no juega). La contrasena no se guarda.'
$info.Location = New-Object Drawing.Point(16, 155); $info.Size = New-Object Drawing.Size(320, 32)
$form.Controls.Add($info)

$ok = New-Object Windows.Forms.Button
$ok.Text = 'Empezar'; $ok.Location = New-Object Drawing.Point(130, 192); $ok.Size = New-Object Drawing.Size(95, 28)
$ok.DialogResult = [Windows.Forms.DialogResult]::OK
$form.AcceptButton = $ok
$form.Controls.Add($ok)
$cancel = New-Object Windows.Forms.Button
$cancel.Text = 'Cancelar'; $cancel.Location = New-Object Drawing.Point(230, 192); $cancel.Size = New-Object Drawing.Size(95, 28)
$cancel.DialogResult = [Windows.Forms.DialogResult]::Cancel
$form.CancelButton = $cancel
$form.Controls.Add($cancel)

if ($form.ShowDialog() -ne [Windows.Forms.DialogResult]::OK -or -not $user.Text -or -not $pass.Text) {
  Write-Host 'Cancelado.'
  exit 1
}

$minutes = 15
[int]::TryParse($mins.Text, [ref]$minutes) | Out-Null
if ($minutes -lt 1) { $minutes = 15 }

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$outDir = Join-Path (Split-Path -Parent $root) '_tools\captures'
New-Item -ItemType Directory -Force $outDir | Out-Null
$out = Join-Path $outDir ('qp-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')

$env:TETRIO_USER = $user.Text
$env:TETRIO_PASS = $pass.Text
if ($totp.Text) { $env:TETRIO_TOTP = $totp.Text }
$pass.Text = ''

Write-Host "Capturando $minutes minutos en $out ..."
try {
  & node (Join-Path $root 'tools\capture\run.mjs') ($minutes * 60) $out
} finally {
  Remove-Item Env:TETRIO_PASS -ErrorAction SilentlyContinue
  Remove-Item Env:TETRIO_TOTP -ErrorAction SilentlyContinue
}
Write-Host ''
Write-Host 'Listo. Ya puedes cerrar esta ventana y avisar en el chat.'
Read-Host 'Pulsa Enter para cerrar'
