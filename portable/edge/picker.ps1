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
    Add-Type -AssemblyName Accessibility
    Add-Type -ReferencedAssemblies 'Accessibility' -TypeDefinition @'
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
    [DllImport("oleacc.dll")]
    static extern int AccessibleObjectFromWindow(IntPtr hwnd, uint id, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out Accessibility.IAccessible result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr param, IntPtr item);
    static IntPtr GetNode(IntPtr tree, int relation, IntPtr node) {
        return SendMessage(tree, 0x110A, new IntPtr(relation), node);
    }
    // Only the Desktop and its direct children. Use the tree control's
    // accessibility IDs on runners where UI Automation omits virtual nodes.
    public static string Choose(IntPtr tree, string name) {
        var root = GetNode(tree, 0, IntPtr.Zero);
        if (root == IntPtr.Zero) return "empty";
        SendMessage(tree, 0x1102, new IntPtr(2), root);
        var child = GetNode(tree, 4, root);
        if (child == IntPtr.Zero) return "collapsed";
        var id = typeof(Accessibility.IAccessible).GUID;
        Accessibility.IAccessible acc;
        if (AccessibleObjectFromWindow(tree, 0xfffffffc, ref id, out acc) != 0) return "unavailable";
        bool names = false;
        for (var n = child; n != IntPtr.Zero; n = GetNode(tree, 1, n)) {
            int key = SendMessage(tree, 0x112B, IntPtr.Zero, n).ToInt32();
            if (key == 0) continue;
            string label;
            try { label = acc.get_accName(key); } catch (COMException) { continue; }
            if (!String.IsNullOrEmpty(label)) names = true;
            if (String.Equals(name, label, StringComparison.Ordinal)) {
                SendMessage(tree, 0x1114, IntPtr.Zero, n);
                SendMessage(tree, 0x110B, new IntPtr(9), n);
                return GetNode(tree, 9, IntPtr.Zero) == n ? "selected" : "selection failed";
            }
        }
        return names ? "folder absent" : "names unavailable";
    }
    public static IntPtr Button(IntPtr hwnd, int id) { return GetDlgItem(hwnd, id); }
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
        $selection = 'unknown'
        do {
            $selection = [FolderWindow]::Choose($treeControl,$leaf)
            if ($selection -eq 'selected') { break }
            $item = $tree.FindFirst($scope::Descendants,(ByProp ($ui::NameProperty) $leaf))
            if ($item -and $item.Current.ControlType -eq $types::TreeItem) {
                $sel = $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
                $sel.Select()
                if ($sel.Current.IsSelected) { $selection = 'selected'; break }
            }
            Start-Sleep -Milliseconds 200
        } while ([DateTime]::UtcNow -lt $stop)
        if ($selection -ne 'selected') { $phase = "desktop tree $selection"; throw 'No exact desktop item' }
    }
    $phase = 'dialog action'
    $buttonId = if ($Action -eq 'cancel') {'2'} else {'1'}
    $button = $ui::FromHandle([FolderWindow]::Button($handle,[int]$buttonId))
    if (!$button -or $button.Current.ProcessId -ne $procId -or $button.Current.ControlType -ne $types::Button) { throw 'No dialog button' }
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
