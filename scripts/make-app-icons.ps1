Add-Type -AssemblyName System.Drawing

function New-CslIcon {
  param(
    [int]$Size,
    [string]$OutPath,
    [bool]$Maskable
  )

  $bmp = New-Object System.Drawing.Bitmap $Size, $Size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::FromArgb(255, 4, 23, 25))

  $pad = if ($Maskable) { [int]($Size * 0.18) } else { [int]($Size * 0.12) }
  $stroke = [Math]::Max(2.0, $Size / 22.0)
  $penIvory = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 247, 243, 232), $stroke)
  $penGold = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 232, 199, 130), $stroke)
  $penGold.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $penGold.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $penGold.EndCap = [System.Drawing.Drawing2D.LineCap]::Round

  $cx = $Size / 2.0
  $cy = $Size / 2.0
  $r = ($Size / 2.0) - $pad
  $g.DrawEllipse($penIvory, [float]($cx - $r), [float]($cy - $r), [float](2 * $r), [float](2 * $r))

  $yLine = $cy + ($r * 0.18)
  $left = $cx - ($r * 0.72)
  $right = $cx + ($r * 0.72)
  $g.DrawLine($penGold, [float]$left, [float]$yLine, [float]$right, [float]$yLine)

  $peakY = $cy - ($r * 0.55)
  $midL = $cx - ($r * 0.38)
  $midR = $cx + ($r * 0.38)
  $points = @(
    (New-Object System.Drawing.PointF ([float]$midL, [float]$yLine)),
    (New-Object System.Drawing.PointF ([float]$cx, [float]$peakY)),
    (New-Object System.Drawing.PointF ([float]$midR, [float]$yLine))
  )
  $g.DrawLines($penGold, $points)

  $dir = Split-Path $OutPath
  if (!(Test-Path $dir)) {
    New-Item -ItemType Directory -Path $dir | Out-Null
  }
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
  $penIvory.Dispose()
  $penGold.Dispose()
  Write-Output $OutPath
}

$root = Join-Path $PSScriptRoot "..\assets\app"
New-CslIcon -Size 192 -OutPath (Join-Path $root "icon-192.png") -Maskable $false
New-CslIcon -Size 512 -OutPath (Join-Path $root "icon-512.png") -Maskable $false
New-CslIcon -Size 192 -OutPath (Join-Path $root "icon-maskable-192.png") -Maskable $true
New-CslIcon -Size 512 -OutPath (Join-Path $root "icon-maskable-512.png") -Maskable $true
New-CslIcon -Size 180 -OutPath (Join-Path $root "apple-touch-icon.png") -Maskable $false
