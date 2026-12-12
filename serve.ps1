# Tiny static file server for local play. ES modules and fetch() need http://, not file://.
#   powershell -ExecutionPolicy Bypass -File .\serve.ps1
#   then open http://localhost:8137/

param(
  [int]$Port = 8137,
  [string]$Root = $PSScriptRoot
)

$types = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.mjs'  = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.svg'  = 'image/svg+xml'
  '.png'  = 'image/png'
  '.ico'  = 'image/x-icon'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Furroland serving $Root at http://localhost:$Port/  (Ctrl+C to stop)"

while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $req = $ctx.Request
  $res = $ctx.Response

  $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)
  if ($path.EndsWith('/')) { $path += 'index.html' }

  $full = Join-Path $Root ($path -replace '/', '\')
  $rootFull = [IO.Path]::GetFullPath($Root)
  $full = [IO.Path]::GetFullPath($full)

  if (-not $full.StartsWith($rootFull) -or -not (Test-Path $full -PathType Leaf)) {
    $res.StatusCode = 404
    $bytes = [Text.Encoding]::UTF8.GetBytes("404 $path")
    $res.OutputStream.Write($bytes, 0, $bytes.Length)
  } else {
    $ext = [IO.Path]::GetExtension($full).ToLower()
    $res.ContentType = if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' }
    $res.Headers.Add('Cache-Control', 'no-store')
    $bytes = [IO.File]::ReadAllBytes($full)
    $res.OutputStream.Write($bytes, 0, $bytes.Length)
  }
  $res.Close()
}
