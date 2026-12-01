# Petit serveur web local pour tester l appli. Banc d essai : http://localhost:8766/outils/banc.html
param([int]$Port = 8766, [string]$Racine = (Join-Path $PSScriptRoot ".."))
$Racine = (Resolve-Path $Racine).Path
$types = @{ ".gs" = "text/plain; charset=utf-8"; ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"; ".css" = "text/css; charset=utf-8"; ".json" = "application/json"; ".webmanifest" = "application/manifest+json"; ".png" = "image/png"; ".jpg" = "image/jpeg"; ".svg" = "image/svg+xml" }
$l = New-Object System.Net.HttpListener
$l.Prefixes.Add("http://localhost:$Port/")
$l.Start()
Write-Host "Serveur local : http://localhost:$Port/  (racine $Racine)"
while ($l.IsListening) {
  $ctx = $l.GetContext()
  $chemin = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart("/"))
  if (-not $chemin) { $chemin = "index.html" }
  # Banc d'essai : dépôt d'un fichier produit par l'appli (ex. export Excel) dans outils/depot.bin
  if ($ctx.Request.HttpMethod -eq "POST" -and $chemin -eq "outils/depot") {
    $ms = New-Object IO.MemoryStream; $ctx.Request.InputStream.CopyTo($ms)
    [IO.File]::WriteAllBytes((Join-Path $Racine "outils\depot.bin"), $ms.ToArray())
    $ctx.Response.StatusCode = 204; $ctx.Response.Close(); continue
  }
  $f = Join-Path $Racine $chemin
  if ((Test-Path $f -PathType Leaf) -and ((Resolve-Path $f).Path.StartsWith($Racine))) {
    $b = [IO.File]::ReadAllBytes($f)
    $ext = [IO.Path]::GetExtension($f).ToLower()
    $ctx.Response.ContentType = $(if ($types.ContainsKey($ext)) { $types[$ext] } else { "application/octet-stream" })
    $ctx.Response.Headers.Add("Cache-Control", "no-store")
    $ctx.Response.OutputStream.Write($b, 0, $b.Length)
  } else { $ctx.Response.StatusCode = 404 }
  $ctx.Response.Close()
}
