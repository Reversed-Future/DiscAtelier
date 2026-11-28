param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[a-z0-9]+(?:-[a-z0-9]+)*$')]
    [string]$Name
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
Push-Location -LiteralPath $root
try {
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
        $destination = Join-Path $output $tree
        if (!(Test-Path -LiteralPath $source -PathType Container)) { throw "Missing runtime: $tree" }
        robocopy $source $destination /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "Could not copy runtime: $tree" }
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
    Pop-Location
}
