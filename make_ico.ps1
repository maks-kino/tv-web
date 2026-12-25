Add-Type -AssemblyName System.Drawing

$sizes = @(16, 32, 48)
$pngEntries = @()

foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::FromArgb(255, 15, 23, 42))

  $pad = [Math]::Max(1, [Math]::Round($s * 0.08))
  $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 203, 213, 225), [Math]::Max(1, [Math]::Round($s * 0.06)))
  $g.DrawRectangle($borderPen, $pad, $pad, ($s - $pad * 2), ($s - $pad * 2))

  $p1 = New-Object System.Drawing.PointF ($s * 0.36), ($s * 0.25)
  $p2 = New-Object System.Drawing.PointF ($s * 0.75), ($s * 0.50)
  $p3 = New-Object System.Drawing.PointF ($s * 0.36), ($s * 0.75)
  $playBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 248, 250, 252))
  $g.FillPolygon($playBrush, [System.Drawing.PointF[]]@($p1, $p2, $p3))

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngEntries += ,@($s, $ms.ToArray())

  $ms.Dispose()
  $playBrush.Dispose()
  $borderPen.Dispose()
  $g.Dispose()
  $bmp.Dispose()
}

$fs = [System.IO.File]::Open("favicon.ico", [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($fs)

$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$pngEntries.Count)

$offset = 6 + (16 * $pngEntries.Count)
foreach ($entry in $pngEntries) {
  $s = $entry[0]
  $bytes = $entry[1]
  $w = if ($s -ge 256) { [Byte]0 } else { [Byte]$s }
  $h = if ($s -ge 256) { [Byte]0 } else { [Byte]$s }
  $bw.Write($w)
  $bw.Write($h)
  $bw.Write([Byte]0)
  $bw.Write([Byte]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]32)
  $bw.Write([UInt32]$bytes.Length)
  $bw.Write([UInt32]$offset)
  $offset += $bytes.Length
}

foreach ($entry in $pngEntries) {
  $bw.Write($entry[1])
}

$bw.Close()
$fs.Close()