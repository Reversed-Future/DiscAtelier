param([int]$ProcessId, [string]$Expected)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$client = Get-Process -Id $ProcessId
$timer = [Diagnostics.Stopwatch]::StartNew()
while ($timer.Elapsed.TotalSeconds -lt 45) {
    $client.Refresh()
    if ($client.HasExited) { throw "Application exited: $($client.ExitCode)" }
    if ($client.MainWindowHandle -ne [IntPtr]::Zero) {
        $window = [System.Windows.Automation.AutomationElement]::FromHandle($client.MainWindowHandle)
        $nodes = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.Condition]::TrueCondition)
        $names = @($nodes | ForEach-Object { $_.Current.Name } | Where-Object { $_ })
        $text = $names -join ' '
        $failed = $text.Contains('数据库迁移校验失败')
        $homeVisible = $text.Contains('音乐') -and $text.Contains('影像')
        if (($Expected -eq 'home' -and $homeVisible -and !$failed) -or
            ($Expected -eq 'collection' -and $homeVisible -and !$failed -and $text.Contains('UpgradeSample')) -or
            ($Expected -eq 'migration-error' -and $failed)) {
            Write-Output "Verified screen: $Expected"
            exit 0
        }
    }
    Start-Sleep -Milliseconds 800
}
throw "Expected $Expected, found $text"
