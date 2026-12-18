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
    # Resolve the dialog by its native controls. The desktop automation
    # root on a hosted runner need not expose the folder browser's tree.
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FolderWindow {
    public delegate bool Visit(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr hwnd, IntPtr after, string cls, string name);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
    public static IntPtr Dialog(uint pid) {
        IntPtr found = IntPtr.Zero;
        EnumWindows(delegate (IntPtr hwnd, IntPtr unused) {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner == pid && GetDlgItem(hwnd, 1) != IntPtr.Zero && GetDlgItem(hwnd, 2) != IntPtr.Zero) {
                found = hwnd; return false;
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }
    public static IntPtr Tree(IntPtr hwnd) {
        return FindWindowEx(hwnd, IntPtr.Zero, "SysTreeView32", null);
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr param, IntPtr item);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern bool PostMessage(IntPtr hwnd, int msg, IntPtr param, IntPtr item);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
    static IntPtr GetNode(IntPtr tree, int relation, IntPtr node) {
        return SendMessage(tree, 0x110A, new IntPtr(relation), node);
    }
    // The hosted desktop may provide no accessible text for virtual tree
    // nodes. Use the actual tree's incremental search in that case. No path
    // is passed to the dialog. The scanner must return the full random name.
    public static bool Choose(IntPtr tree, string name) {
        var root = GetNode(tree, 0, IntPtr.Zero);
        if (root == IntPtr.Zero) return false;
        SendMessage(tree, 0x1102, new IntPtr(2), root);
        if (GetNode(tree, 4, root) == IntPtr.Zero) return false;
        SendMessage(tree, 0x110B, new IntPtr(9), root);
        foreach (char ch in name.Substring(0,10))
            SendMessage(tree, 0x102, new IntPtr(ch), new IntPtr(1));
        var selected = GetNode(tree, 9, IntPtr.Zero);
        return selected != IntPtr.Zero && selected != root;
    }
    public static bool Press(IntPtr hwnd, int id) {
        var button = GetDlgItem(hwnd,id);
        return button != IntPtr.Zero && IsWindowEnabled(button) &&
           PostMessage(button, 0xf5, IntPtr.Zero, IntPtr.Zero);
    }
}
'@
    $phase = 'child dialog'
    $window = $null
    do {
        $handle = [FolderWindow]::Dialog($procId)
        if ($handle -ne [IntPtr]::Zero) {
            $phase = 'child dialog tree'
            $dialog = $ui::FromHandle($handle)
            $treeHandle = [FolderWindow]::Tree($handle)
            if ($treeHandle -ne [IntPtr]::Zero) {
                $tree = $ui::FromHandle($treeHandle)
            } else {
                $tree = $dialog.FindFirst($scope::Descendants,(ByProp ($ui::ClassNameProperty) 'SysTreeView32'))
            }
            if ($tree -and $tree.Current.ProcessId -eq $procId) { $window = $dialog; break }
        }
        if (!(Get-Process -Id $procId -ErrorAction SilentlyContinue)) {
            $phase = 'child exited before selection'
            throw 'Unexpected early exit'
        }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $stop)
    if (!$window) { throw 'No folder window' }
    if ($Action -eq 'confirm') {
        $phase = 'desktop tree'
        $treeControl = [IntPtr]::new($tree.Current.NativeWindowHandle)
        $item = $tree.FindFirst($scope::Descendants,(ByProp ($ui::NameProperty) $leaf))
        if ($item -and $item.Current.ControlType -eq $types::TreeItem) {
            $sel = $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
            $sel.Select()
            if (!$sel.Current.IsSelected) { throw 'Item unavailable' }
        } else {
            $phase = 'folder search'
            if (![FolderWindow]::Choose($treeControl,$leaf)) { throw 'Folder tree did not respond' }
        }
    }
    $phase = 'dialog action'
    $buttonId = if ($Action -eq 'cancel') {2} else {1}
    if (![FolderWindow]::Press($handle,$buttonId)) { throw 'Dialog action unavailable' }
    $phase = 'waiting for the picker to exit'
    $picker = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($picker -and !$picker.WaitForExit(8000)) { throw 'Picker still open' }
    Write-Output "native-$Action"
} catch {
    [Console]::Error.WriteLine("Picker failed at $phase ($($_.Exception.GetType().Name)), interactive=$([Environment]::UserInteractive)")
    exit 1
}
