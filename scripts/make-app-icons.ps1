Add-Type -AssemblyName System.Drawing

$root = Join-Path $PSScriptRoot ".."
$logoPath = Join-Path $root "assets\logo-icon.png"
$outDir = Join-Path $root "assets\app"
if (!(Test-Path $outDir)) {
  New-Item -ItemType Directory -Path $outDir | Out-Null
}

function New-CslIcon {
  param(
    [int]$Size,
    [string]$OutPath,
    [bool]$Maskable
  )

  $bmp = New-Object System.Drawing.Bitmap $Size, $Size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::FromArgb(255, 4, 23, 25))

  $logo = [System.Drawing.Image]::FromFile($logoPath)
  $inset = if ($Maskable) { [int]($Size * 0.20) } else { [int]($Size * 0.12) }
  $box = $Size - (2 * $inset)
  $scale = [Math]::Min($box / $logo.Width, $box / $logo.Height)
  $w = [int]($logo.Width * $scale)
  $h = [int]($logo.Height * $scale)
  $x = [int](($Size - $w) / 2)
  $y = [int](($Size - $h) / 2)
  $g.DrawImage($logo, $x, $y, $w, $h)
  $logo.Dispose()

  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
  Write-Output $OutPath
}

New-CslIcon -Size 192 -OutPath (Join-Path $outDir "icon-192.png") -Maskable $false
New-CslIcon -Size 512 -OutPath (Join-Path $outDir "icon-512.png") -Maskable $false
New-CslIcon -Size 192 -OutPath (Join-Path $outDir "icon-maskable-192.png") -Maskable $true
New-CslIcon -Size 512 -OutPath (Join-Path $outDir "icon-maskable-512.png") -Maskable $true
New-CslIcon -Size 180 -OutPath (Join-Path $outDir "apple-touch-icon.png") -Maskable $false
