# Only the two pinned upstream files are packaged. Never read a user's library.
param([string]$SourceDirectory)
$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot '../artifacts/rife-models/rife-v4.6'
[IO.Directory]::CreateDirectory($target) | Out-Null
$files = [ordered]@{
    'flownet.param' = '724569596bcd1e7b9fa50455c604777ebed99746d2ef40aa86e31b5725f1053c'
    'flownet.bin' = 'f334ed2260149ce0188a6dcf049844e8b0cdd912e01cbcfb63553157d2508958'
}
function Get-ModelHash([string]$Path) {
    $hash = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($Path)
    try { return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '') }
    finally { $stream.Dispose(); $hash.Dispose() }
}
foreach ($name in $files.Keys) {
    $file = Join-Path $target $name
    if ((Test-Path -LiteralPath $file) -and (Get-ModelHash $file) -eq $files[$name]) { continue }
    $part = "$file.part"
    if ($SourceDirectory) {
        Copy-Item -LiteralPath (Join-Path $SourceDirectory $name) -Destination $part -Force
    } else {
        $url = "https://raw.githubusercontent.com/nihui/rife-ncnn-vulkan/master/models/rife-v4.6/$name"
        & curl.exe --fail --location --retry 3 --output $part $url
        if ($LASTEXITCODE -ne 0) { throw "RIFE download failed: $name" }
    }
    if ((Get-ModelHash $part) -ne $files[$name]) { throw "RIFE checksum mismatch: $name" }
    Move-Item -LiteralPath $part -Destination $file -Force
}
