# Windows CI only. Control only the scanner's own dialog. No foreground
# keystrokes, clipboard, path injection or interception of the picker response.
param(
    [Parameter(Mandatory=$true)][int]$Launcher,
    [Parameter(Mandatory=$true)][ValidateSet("confirm","cancel")][string]$Action,
    [Parameter(Mandatory=$true)][string]$Folder
)
$ErrorActionPreference = 'Stop'
$phase = 'initialisation'
try {
    if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or ![Environment]::UserInteractive) {
        throw 'This test requires an interactive disposable runner'
    }
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    if ([IO.Path]::GetDirectoryName($Folder) -ne $desktop -or
        [IO.Path]::GetFileName($Folder) -notmatch '^Draems (B01|B04|ZIP) \u00e9[0-9a-f]{12}$' -or
        !(Test-Path -LiteralPath $Folder -PathType Container)) { throw 'Fixture mismatch' }
    $leaf = [IO.Path]::GetFileName($Folder)
    function IsChildOfLauncher($proc) {
        for ($i=0; $i -lt 7 -and $proc; $i++) {
            $parentId = [int]$proc.ParentProcessId
            if ($parentId -eq $Launcher) { return $true }
            if ($parentId -le 0) { break }
            $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$parentId"
        }
        return $false
    }
    function ByProp($prop,$value) {
        return [System.Windows.Automation.PropertyCondition]::new($prop,$value)
    }
    $ui = [System.Windows.Automation.AutomationElement]
    $scope = [System.Windows.Automation.TreeScope]
    $types = [System.Windows.Automation.ControlType]
    $stop = [DateTime]::UtcNow.AddSeconds(35)
    $phase = 'locate child'
    do {
        $targets = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
            Where-Object { $_.CommandLine -match 'New-Object Windows.Forms.FolderBrowserDialog' -and (IsChildOfLauncher $_) })
        if ($targets.Count -eq 1) { break }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $stop)
    if ($targets.Count -ne 1) { throw 'Dialog process missing' }
    $procId = [int]$targets[0].ProcessId
    $root = $ui::RootElement
    $phase = 'dialog and folder tree'
    $window = $null
    do {
        $windows = $root.FindAll($scope::Children,(ByProp $ui::ProcessIdProperty $procId))
        foreach ($candidate in $windows) {
            $tree = $candidate.FindFirst($scope::Descendants,(ByProp $ui::ControlTypeProperty $types::Tree))
            if ($null -ne $tree -and $candidate.Current.ClassName -eq '#32770' -and
                $tree.Current.ClassName -eq 'SysTreeView32') { $window = $candidate; break }
        }
        if ($window) { break }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $stop)
    if (!$window) { throw 'No folder window' }
    if ($Action -eq 'confirm') {
        $phase = 'unique desktop tree item'
        $item = $null
        do {
            $item = $tree.FindFirst($scope::Descendants,(ByProp $ui::NameProperty $leaf))
            if ($item) { break }
            Start-Sleep -Milliseconds 150
        } while ([DateTime]::UtcNow -lt $stop)
        if (!$item -or $item.Current.ControlType -ne $types::TreeItem) { throw 'No exact fixture item' }
        $phase = 'select desktop tree item'
        $sel = $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
        $sel.Select()
        while (!$sel.Current.IsSelected -and [DateTime]::UtcNow -lt $stop) { Start-Sleep -Milliseconds 80 }
        if (!$sel.Current.IsSelected) { throw 'Item unavailable' }
    }
    $phase = 'dialog action'
    $buttonId = if ($Action -eq 'cancel') {'2'} else {'1'}
    $button = $window.FindFirst($scope::Descendants,(ByProp $ui::AutomationIdProperty $buttonId))
    if (!$button -or $button.Current.ControlType -ne $types::Button) { throw 'No dialog button' }
    while (!$button.Current.IsEnabled -and [DateTime]::UtcNow -lt $stop) { Start-Sleep -Milliseconds 100 }
    $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    $phase = 'waiting for the picker to exit'
    $picker = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($picker -and !$picker.WaitForExit(8000)) { throw 'Picker still open' }
    Write-Output "native-$Action"
} catch {
    [Console]::Error.WriteLine("Picker failed at $phase ($($_.Exception.GetType().Name)), interactive=$([Environment]::UserInteractive)")
    exit 1
}
