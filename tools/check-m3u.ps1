param(
  [string]$InputPath = "",
  [int]$TimeoutSec = 4,
  [int]$Throttle = 32
)

if (-not $InputPath) {
  $dl = Join-Path $env:USERPROFILE "Downloads"
  $p = Join-Path $dl "playlist.m3u"
  if (-not (Test-Path $p)) {
    $f = Get-ChildItem -Path $dl -Filter "*.m3u*" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($f) { $p = $f.FullName }
  }
  $InputPath = $p
}

if (-not (Test-Path $InputPath)) {
  "File not found: $InputPath"
  exit
}

$lines = Get-Content -Path $InputPath -Encoding UTF8
$items = @()
$cur = $null
$idx = 0

foreach ($l in $lines) {
  $t = $l.Trim()
  if (-not $t) { continue }
  if ($t -like "#EXTINF:*") {
    $grp = "Default"
    if ($t -match 'group-title="([^"]+)"') { $grp = $matches[1] }
    $nm = "Channel"
    if ($t -match ",(.*)$") { $nm = $matches[1].Trim() }
    $idx++
    $cur = [PSCustomObject]@{ Index = $idx; Group = $grp; Name = $nm; Url = "" }
  } elseif ($t -notlike "#*" -and $cur) {
    $cur.Url = $t
    $items += $cur
    $cur = $null
  }
}

$total = $items.Count
if ($total -eq 0) {
  "No channels found in: $InputPath"
  exit
}

"Source: $InputPath"
"Total channels: $total"

$pool = [runspacefactory]::CreateRunspacePool(1, $Throttle)
$pool.Open()

$jobs = New-Object System.Collections.Generic.List[object]
foreach ($item in $items) {
  $ps = [powershell]::Create().AddScript({
    param($it, $tout)
    $status = "ERR"
    $code = 0
    try {
      $req = [System.Net.HttpWebRequest]::Create($it.Url)
      $req.Method = "HEAD"
      $req.Timeout = $tout * 1000
      $req.ReadWriteTimeout = $tout * 1000
      $req.UserAgent = "VLC/3.0.20 LibVLC/3.0.20"
      $req.AllowAutoRedirect = $true
      try {
        $resp = $req.GetResponse()
        $code = [int]$resp.StatusCode
        $resp.Close()
        $status = "OK"
      } catch [System.Net.WebException] {
        $wex = $_.Exception
        if ($wex.Response) {
          $code = [int]$wex.Response.StatusCode
          $wex.Response.Close()
          if ($code -in 200,206,301,302,401,403,405) { $status = "CHECK" } else { $status = "DEAD" }
        } else {
          $status = "TIMEOUT"
        }
      }
    } catch {
      $status = "BAD_URL"
    }
    [PSCustomObject]@{
      Index  = $it.Index
      Status = $status
      Code   = $code
      Group  = $it.Group
      Name   = $it.Name
      Url    = $it.Url
    }
  }).AddArgument($item).AddArgument($TimeoutSec)

  $ps.RunspacePool = $pool
  $jobs.Add([PSCustomObject]@{
    Item   = $item
    Pipe   = $ps
    Handle = $ps.BeginInvoke()
    Done   = $false
    Result = $null
  })
}

$results = New-Object System.Collections.Generic.List[object]
$doneCount = 0
$aliveCount = 0
$deadCount = 0
$currentName = $items[0].Name
$currentIndex = 1
$lastLineLen = 0

while ($doneCount -lt $total) {
  foreach ($j in $jobs) {
    if (-not $j.Done -and $j.Handle.IsCompleted) {
      $res = $j.Pipe.EndInvoke($j.Handle)
      $j.Pipe.Dispose()
      $j.Done = $true
      $j.Result = $res
      $results.Add($res)

      $doneCount++
      $currentIndex = $j.Item.Index
      $currentName = $j.Item.Name
      if ($res.Status -in "OK","CHECK") {
        $aliveCount++
      } else {
        $deadCount++
      }
    }
  }

  $pct = [math]::Round(($doneCount / $total) * 100, 1)
  $shortName = $currentName
  if ($shortName.Length -gt 28) { $shortName = $shortName.Substring(0, 25) + "..." }

  $line = "[{0,5}%] {1}/{2} | Alive: {3} | Dead: {4} | {5}" -f $pct, $currentIndex, $total, $aliveCount, $deadCount, $shortName
  $pad = ""
  if ($lastLineLen -gt $line.Length) { $pad = " " * ($lastLineLen - $line.Length) }
  [Console]::Write("`r" + $line + $pad)
  $lastLineLen = $line.Length

  Start-Sleep -Milliseconds 150
}

[Console]::WriteLine("")

$pool.Close()
$pool.Dispose()

$results | Group-Object Status | Sort-Object Count -Descending | Format-Table Count, Name -AutoSize

$utf8 = New-Object System.Text.UTF8Encoding($false)
$aliveLines = @("#EXTM3U")
$deadReport = @()

foreach ($r in ($results | Sort-Object Index)) {
  if ($r.Status -in "OK","CHECK") {
    $aliveLines += ('#EXTINF:-1 group-title="{0}",{1}' -f ($r.Group -replace '"',''), $r.Name)
    $aliveLines += $r.Url
  } else {
    $deadReport += ('[{0} {1}] [{2}] {3} -> {4}' -f $r.Status, $r.Code, $r.Group, $r.Name, $r.Url)
  }
}

[System.IO.File]::WriteAllLines("C:\MaksTv-Web\playlists\alive.m3u8", $aliveLines, $utf8)
[System.IO.File]::WriteAllLines("C:\MaksTv-Web\playlists\dead-report.txt", $deadReport, $utf8)

"Finished: Alive=$aliveCount, Dead=$deadCount"
"Saved: C:\MaksTv-Web\playlists\alive.m3u8 and dead-report.txt"