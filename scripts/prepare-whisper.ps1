param([string]$ShaderCache)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -eq 'Desktop') {
  Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1"
}
$artifacts = Join-Path $PSScriptRoot '../artifacts'
$cache = Join-Path $artifacts 'subtitle-build'
$runtime = Join-Path $artifacts 'speech-runtime'
New-Item -ItemType Directory -Path $cache,$runtime -Force | Out-Null
function Get-VerifiedFile($path, $url, $sha) {
  if ((Test-Path -LiteralPath $path) -and ((Get-FileHash -LiteralPath $path).Hash -eq $sha)) { return }
  & curl.exe --fail --location --retry 3 --output "$path.part" $url
  if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath "$path.part").Hash -ne $sha) { throw "Download or checksum failed: $url" }
  Move-Item -LiteralPath "$path.part" -Destination $path -Force
}
$archive = Join-Path $cache 'source.zip'
Get-VerifiedFile $archive 'https://codeload.github.com/ggml-org/whisper.cpp/zip/refs/tags/v1.8.2' '9877f0a41a6277adc2f44f896d99be9c102578423048064002ee5b18bf8e5ce7'
Get-VerifiedFile (Join-Path $runtime 'LICENSE-whisper') 'https://raw.githubusercontent.com/ggml-org/whisper.cpp/v1.8.2/LICENSE' 'e562a2ddfaf8280537795ac5ecd34e3012b6582a147ef69ba6a6a5c08c84757d'
Get-VerifiedFile (Join-Path $runtime 'LICENSE-model') 'https://raw.githubusercontent.com/openai/whisper/main/LICENSE' 'b5d65a59060e68c4ff940e1eddfa6f94b2d68fdf58ed7f4dd57721c997e35e9d'

Get-VerifiedFile (Join-Path $runtime 'ggml-silero-v5.1.2.bin') 'https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin' '29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf'
Get-VerifiedFile (Join-Path $runtime 'LICENSE-silero') 'https://raw.githubusercontent.com/snakers4/silero-vad/master/LICENSE' '2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b'
$worker = Join-Path $PSScriptRoot '../crates/whisper-worker'
$stamp = Join-Path $cache 'speech-version.txt'
$key = ((Get-FileHash -LiteralPath @("$worker/worker.cpp","$worker/CMakeLists.txt","$PSScriptRoot/whisper-sample.ps1",$PSCommandPath,$archive)).Hash -join '-')
$files = @('atelier-speech-cpu.exe','atelier-speech-vulkan.exe','benchmark.pcm') | ForEach-Object { Join-Path $runtime $_ }
if ((Test-Path $stamp) -and !($files | Where-Object { !(Test-Path $_) })) {
  if ((Get-Content $stamp -Raw).Trim() -eq ($key + '-' + ((Get-FileHash -LiteralPath $files).Hash -join '-'))) { return }
}
if (!$env:VULKAN_SDK) { throw 'Building speech workers requires Vulkan SDK with glslc.' }
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
& "$vs/Common7/Tools/Launch-VsDevShell.ps1" -Arch amd64 -HostArch amd64 -SkipAutomaticLocation
$tools=Join-Path $vs 'Common7/IDE/CommonExtensions/Microsoft/CMake'
$env:Path="$tools/CMake/bin;$tools/Ninja;$env:Path"
$src = Join-Path $cache 'worker-source'
New-Item -ItemType Directory -Path $src -Force | Out-Null
& tar -xf $archive -C $src
if ($LASTEXITCODE) { throw 'Could not extract whisper.cpp' }
$src = Join-Path $src 'whisper.cpp-1.8.2'
# MSVC expands __FILE__ to the absolute checkout path in Whisper and ggml
# assertions. Keep source names and line numbers in the packaged workers.
$utf8 = New-Object System.Text.UTF8Encoding($false, $true)
foreach ($folder in 'src','ggml/src','ggml/src/ggml-cpu','ggml/src/ggml-cpu/arch/x86','ggml/src/ggml-vulkan') {
  $directory = Join-Path $src $folder
  foreach ($file in (Get-ChildItem -LiteralPath $directory -File | Where-Object { $_.Extension -in '.cpp','.c','.h','.hpp' })) {
    $text = [IO.File]::ReadAllText($file.FullName, $utf8)
    $line = '#line 1 "' + $folder + '/' + $file.Name + '"'
    [IO.File]::WriteAllText($file.FullName, $line + "`n" + $text, $utf8)
  }
}
# With recent glslc, nested includes of rte.glsl duplicate OpExecutionMode.
$rte = Join-Path $src 'ggml/src/ggml-vulkan/vulkan-shaders/rte.glsl'
[IO.File]::WriteAllLines($rte, @('#ifndef ATELIER_RTE_GLSL','#define ATELIER_RTE_GLSL',(Get-Content $rte -Raw),'#endif'))
# Avoid launching dozens of glslc processes at once on a clean build.
$vulkan = Join-Path $src 'ggml/src/ggml-vulkan'
$generator = Join-Path $vulkan 'vulkan-shaders/vulkan-shaders-gen.cpp'
[IO.File]::WriteAllText($generator, [IO.File]::ReadAllText($generator).Replace('std::min(16u, std::thread::hardware_concurrency())', 'std::min(2u, std::thread::hardware_concurrency())'), $utf8)
if ($ShaderCache) {
  # The only accepted cache is the generated shader source set for the
  # pinned whisper.cpp 1.8.2 build, never object files or a prebuilt worker.
  [string[]]$sources = Get-ChildItem -LiteralPath $ShaderCache -File -Name | Where-Object { $_.EndsWith('.comp.cpp', [StringComparison]::Ordinal) }
  [Array]::Sort($sources, [StringComparer]::Ordinal)
  $names = @('ggml-vulkan-shaders.hpp') + $sources
  $manifest = ($names | ForEach-Object { $_ + ' ' + (Get-FileHash -LiteralPath (Join-Path $ShaderCache $_)).Hash }) -join "`n"
  $sha = [Security.Cryptography.SHA256]::Create()
  $digest = [BitConverter]::ToString($sha.ComputeHash($utf8.GetBytes($manifest))).Replace('-','')
  if ($digest -ne '643548B65C95DC4C43AFB7B2D9FE2E80573843EA46B64D2F7DF3F2D3CCDAFC3A') { throw "Unexpected Vulkan shader cache: $digest" }
  $cmakeFile = Join-Path $vulkan 'CMakeLists.txt'
  $cmakeText = [IO.File]::ReadAllText($cmakeFile)
  $marker = '    # Because external projects do not provide source-level tracking,'
  if (!$cmakeText.Contains($marker)) { throw 'Unexpected ggml-vulkan build layout' }
  $cached = @'
    set(_cache "${CMAKE_CURRENT_SOURCE_DIR}/verified-shaders")
    target_include_directories(ggml-vulkan BEFORE PRIVATE "${_cache}")
    foreach(shader ${_ggml_vk_shader_files})
        get_filename_component(name "${shader}" NAME)
        target_sources(ggml-vulkan PRIVATE "${_cache}/${name}.cpp")
    endforeach()
    return()
'@
  $dest = Join-Path $vulkan 'verified-shaders'
  [IO.Directory]::CreateDirectory($dest) | Out-Null
  foreach ($name in $names) {
    $sourceFile = Join-Path $ShaderCache $name
    $cachedFile = Join-Path $dest $name
    if (!(Test-Path -LiteralPath $cachedFile) -or (Get-FileHash -LiteralPath $cachedFile).Hash -ne (Get-FileHash -LiteralPath $sourceFile).Hash) {
      Copy-Item -LiteralPath $sourceFile -Destination $dest -Force
    }
  }
  [IO.File]::WriteAllText($cmakeFile, $cmakeText.Replace($marker, $cached + "`n" + $marker), $utf8)
}
foreach ($backend in 'cpu','vulkan') {
  $gpu = if ($backend -eq 'vulkan') { 'ON' } else { 'OFF' }
  $build = Join-Path $cache "worker-$backend"
  & cmake -S $worker -B $build -G Ninja "-DWHISPER_SOURCE:PATH=$src" "-DGGML_VULKAN=$gpu" -DCMAKE_BUILD_TYPE=Release
  if ($LASTEXITCODE) { throw 'Speech worker configuration failed' }
  & cmake --build $build --target atelier-speech -j 2
  if ($LASTEXITCODE) { throw 'Speech worker compilation failed' }
  Copy-Item -LiteralPath "$build/atelier-speech.exe" -Destination "$runtime/atelier-speech-$backend.exe" -Force
}
& "$PSScriptRoot/whisper-sample.ps1" -OutputFile "$runtime/benchmark.pcm"
Set-Content $stamp ($key + '-' + ((Get-FileHash -LiteralPath $files).Hash -join '-')) -Encoding Ascii
