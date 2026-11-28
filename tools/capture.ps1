# Captures README screenshots from the Azahar emulator (dev tool, Windows).
# Usage: powershell -File tools/capture.ps1 -Azahar <path to Azahar folder>   (build first)
# Each run: write config + autotest screen, boot the .3dsx, wait, grab the window, crop both 3DS screens.
param([Parameter(Mandatory = $true)][string]$Azahar)  # folder with azahar.exe and a portable user/ dir
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Wn { [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint f);
[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); public struct R { public int L,T,Rt,B; } }
"@
$root = Split-Path -Parent $PSScriptRoot
$sd = "$Azahar\user\sdmc\3ds\tetrio3ds"
$out = "$root\docs\screenshots"
$shots = @(
  @('',        'dark',  'classic', 'guideline', 'title',        14),
  @('home',    'dark',  'classic', 'guideline', 'home',         14),
  @('demo',    'dark',  'classic', 'guideline', 'game',         27),
  @('skins',   'dark',  'classic', 'guideline', 'skins',        14),
  @('handling','dark',  'classic', 'guideline', 'handling',     14),
  @('',        'aero',  'candy',   'guideline', 'theme-aero',   14),
  @('',        'wii',   'classic', 'pastel',    'theme-wii',    14),
  @('',        'night', 'neon',    'neon',      'theme-night',  14),
  @('',        'basic', 'flat',    'guideline', 'theme-basic',  14),
  @('demo',    'aero',  'candy',   'guideline', 'game-aero',    27),
  @('demo',    'handheld','retro', 'handheld',  'game-handheld',27)
)
foreach ($s in $shots) {
  Stop-Process -Name azahar -ErrorAction SilentlyContinue; Start-Sleep 1
  [IO.File]::WriteAllText("$sd\config.json", '{"version":1,"video":{"ghost":true,"grid":true,"opponentBoard":true,"shake":false,"actionText":true,"theme":"' + $s[1] + '","blockSkin":"' + $s[2] + '","palette":"' + $s[3] + '"}}')
  [IO.File]::WriteAllText("$sd\autotest.txt", $s[0])
  Start-Process "$Azahar\azahar.exe" -ArgumentList "`"$root\tetrio3ds.3dsx`""
  Start-Sleep $s[5]
  $p = Get-Process azahar | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  $r = New-Object Wn+R; [Wn]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
  $full = New-Object System.Drawing.Bitmap ($r.Rt - $r.L), ($r.B - $r.T)
  $g = [System.Drawing.Graphics]::FromImage($full); $hdc = $g.GetHdc(); [Wn]::PrintWindow($p.MainWindowHandle, $hdc, 2) | Out-Null; $g.ReleaseHdc($hdc)
  # both screens: top 400x240 above bottom 320x240 (emulator renders them stacked, centered)
  $crop = New-Object System.Drawing.Rectangle 444, 53, 406, 488
  $img = $full.Clone($crop, $full.PixelFormat)
  $img.Save("$out\$($s[4]).png", [System.Drawing.Imaging.ImageFormat]::Png)
  "saved $($s[4]).png"
}
Stop-Process -Name azahar -ErrorAction SilentlyContinue
[IO.File]::WriteAllText("$sd\autotest.txt", "")
