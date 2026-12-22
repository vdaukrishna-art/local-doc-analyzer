$ErrorActionPreference = 'Stop'

$engineVersion = 'v0.40.25'
$engineSha256 = '200af8fb0c11526e1f35fff6302edd18908e571da77d30a228eeed49a73b0ec1'
$model = 'gemma4:e2b'
$deskDirectory = Join-Path $env:LOCALAPPDATA 'Offline PDF Desk'
$engineDirectory = Join-Path $deskDirectory 'ollama'
$modelDirectory = Join-Path $deskDirectory 'models'
$engineExe = Join-Path $engineDirectory 'ollama.exe'

if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64') {
    throw 'This setup supports x64 Windows.'
}

New-Item -ItemType Directory -Force -Path $deskDirectory, $modelDirectory | Out-Null
if (-not (Test-Path -LiteralPath $engineExe)) {
    Write-Host 'Downloading the portable Ollama engine. This may take several minutes.'
    $archive = Join-Path $env:TEMP "offline-pdf-desk-ollama-$engineVersion.zip"
    $staging = Join-Path $deskDirectory ('ollama-staging-' + [Guid]::NewGuid().ToString('N'))
    $url = "https://github.com/ollama/ollama/releases/download/$engineVersion/ollama-windows-amd64.zip"
    if (-not (Test-Path -LiteralPath $archive) -or (Get-FileHash -LiteralPath $archive).Hash -ne $engineSha256) {
        & curl.exe -fL --retry 2 --output $archive $url
        if ($LASTEXITCODE -ne 0) { throw 'Could not download Ollama.' }
    }
    if ((Get-FileHash -LiteralPath $archive).Hash -ne $engineSha256) { throw 'The Ollama archive did not match the release checksum.' }
    New-Item -ItemType Directory -Path $staging | Out-Null
    & tar.exe -xf $archive -C $staging
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $staging 'ollama.exe'))) {
        throw 'Could not extract the portable Ollama engine.'
    }
    if (Test-Path -LiteralPath $engineDirectory) { throw "Close Offline PDF Desk and check the incomplete engine folder at $engineDirectory." }
    Move-Item -LiteralPath $staging -Destination $engineDirectory
}

$portProbe = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$portProbe.Start()
$port = $portProbe.LocalEndpoint.Port
$portProbe.Stop()
$previousHost = $env:OLLAMA_HOST
$previousModels = $env:OLLAMA_MODELS
$previousCloud = $env:OLLAMA_NO_CLOUD
$env:OLLAMA_HOST = "127.0.0.1:$port"
$env:OLLAMA_MODELS = $modelDirectory
$env:OLLAMA_NO_CLOUD = '1'
$server = $null
try {
    $server = Start-Process -FilePath $engineExe -ArgumentList 'serve' -WindowStyle Hidden -PassThru
    $ready = $false
    for ($attempt = 0; $attempt -lt 30 -and -not $server.HasExited; $attempt++) {
        try {
            Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/version" -TimeoutSec 2 | Out-Null
            $ready = $true
            break
        } catch {
            Start-Sleep -Milliseconds 500
        }
    }
    if (-not $ready) { throw 'The local Ollama engine did not start.' }
    Write-Host "Preparing $model for local questions and scanned PDFs."
    & $engineExe pull $model
    if ($LASTEXITCODE -ne 0) { throw 'The model download did not finish. Run setup again when online.' }
    Write-Host 'Local AI is ready. Launch Offline PDF Desk. The app can now work without internet.'
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id }
    $env:OLLAMA_HOST = $previousHost
    $env:OLLAMA_MODELS = $previousModels
    $env:OLLAMA_NO_CLOUD = $previousCloud
}
