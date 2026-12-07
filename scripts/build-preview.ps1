param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-z0-9]+(?:-[a-z0-9]+)*$')]
    [string]$Name,
    [switch]$Rife
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
Push-Location -LiteralPath $root
$previousRife = $env:VITE_RIFE_PREVIEW
try {
    if ($Rife) {
        & (Join-Path $root 'scripts/prepare-rife.ps1')
        $worker = Join-Path $root 'artifacts/rife-build/atelier-rife.exe'
        $filter = Join-Path $root 'artifacts/rife-build/libatelier_rife_plugin.dll'
        if (!(Test-Path -LiteralPath $worker) -or !(Test-Path -LiteralPath $filter)) {
            throw 'Build crates/video-interpolation/build.py first.'
        }
        $env:VITE_RIFE_PREVIEW = '1'
    } else { $env:VITE_RIFE_PREVIEW = '0' }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
    cargo build --locked --release -p discatelier-desktop --features isolated-preview
    if ($LASTEXITCODE -ne 0) { throw 'Preview build failed.' }

    $build = Join-Path $root 'target/release'
    $program = Join-Path $build 'discatelier-desktop.exe'
    $hash = (Get-FileHash -LiteralPath $program -Algorithm SHA256).Hash
    $filename = "DiscAtelier-$Name-preview.exe"
    $output = Join-Path $root "artifacts/previews/$Name-$($hash.Substring(0,12))"
    [IO.Directory]::CreateDirectory($output) | Out-Null
    $config = Get-Content -Raw -Encoding UTF8 -LiteralPath 'apps/desktop/src-tauri/tauri.conf.json' | ConvertFrom-Json
    # Ship the runtime trees beside the program, just as the installed application expects.
    $trees = $config.bundle.resources.PSObject.Properties | ForEach-Object { ($_.Value -split '/')[0] } | Sort-Object -Unique
    foreach ($tree in $trees) {
        $source = Join-Path $build $tree
        if ($tree -eq 'whisper') {
            $source = Join-Path $root 'artifacts/speech-runtime'
            foreach ($asset in 'atelier-speech-cpu.exe','atelier-speech-vulkan.exe','benchmark.pcm','ggml-silero-v5.1.2.bin','LICENSE-silero') {
                if (!(Test-Path -LiteralPath (Join-Path $source $asset) -PathType Leaf)) { throw "Missing speech runtime: $asset" }
            }
        }
        $destination = Join-Path $output $tree
        if (!(Test-Path -LiteralPath $source -PathType Container)) { throw "Missing runtime: $tree" }
        robocopy $source $destination /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "Could not copy runtime: $tree" }
    }
    if ($Rife) {
        $core = Join-Path $output 'vlc/libvlccore.dll'
        if ((Get-FileHash -LiteralPath $core).Hash -ne 'C60BAE45E8ACAD3515294AFA3F8E15D541BE512622A6E689FC35BE60AC4E31A7') {
            throw 'Unexpected VLC runtime for RIFE.'
        }
        Copy-Item -LiteralPath $worker -Destination $output
        $models = Join-Path $output 'bundled-models/rife-v4.6'
        [IO.Directory]::CreateDirectory($models) | Out-Null
        foreach ($modelFile in 'flownet.param','flownet.bin') {
            Copy-Item -LiteralPath (Join-Path $root "artifacts/rife-models/rife-v4.6/$modelFile") -Destination $models
        }
        Copy-Item -LiteralPath $filter -Destination (Join-Path $output 'vlc/plugins/video_filter')
    }
    foreach ($directory in @($build, $output)) {
        $preview = Join-Path $directory $filename
        Copy-Item -LiteralPath $program -Destination $preview -Force
        if ((Get-FileHash -LiteralPath $preview -Algorithm SHA256).Hash -ne $hash) {
            throw "Preview copy failed verification: $preview"
        }
    }
    Write-Output (Join-Path $output $filename)
    Write-Output "SHA256 $hash"
} finally {
    $env:VITE_RIFE_PREVIEW = $previousRife
    Pop-Location
}
