# Types keys into a lab VM's 86Box window as real keyboard scan codes, and takes 86Box's raw screenshots. Windows only.
#   powershell -NoProfile -File vm-keys.ps1 -Vm mirror-msdos 'type D:' 'tap Enter' 'wait 500' 'shot'
# The VM is named (its process id is read from <home>/vms/<vm>/synblast.pid, home being $SYNBLAST_HOME or ~/.synblast)
# or given with -ProcId. Each argument after it is one step, and the steps run in order:
#   type <text>   letters, digits, space and . , : ; \ / - = _ (Shift is added where needed)
#   tap <key>     press and release one key            down <key> / up <key>  hold or release it
#   chord <keys>  e.g. Ctrl+Z or Alt+4: hold the first keys, tap the last, release
#   wait <ms>     pause
#   shot [name]   86Box's Tools > Take raw screenshot: the card's own pixels, written to <home>/vms/<vm>/screenshots/.
#                 The new file's path is printed, copied to <name>.png beside the others when a name is given
# Key names: Esc Enter Space Tab Bksp Ctrl Shift Alt F1-F12 Up Down Left Right Home End PgUp PgDn Ins Del,
# or one letter or digit. The window is brought to the front first, and the script fails (exit 2) if it can't be.
# It needs an unlocked desktop: a locked session drops injected keys, and the person at it must not type meanwhile.
[CmdletBinding(PositionalBinding = $false)]
param([string]$Vm = '', [int]$ProcId = 0,
  [Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)][string[]]$Steps)

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @"
using System; using System.Runtime.InteropServices;
public class VmKeys {
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  public struct POINT { public int X, Y; }
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  public delegate bool EnumCb(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumCb cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  public struct RECT { public int L, T, R, B; }
  // The rectangle of the process's open popup menu (a Qt popup is its own top-level window, which UI Automation does not
  // list), or null.
  public static int[] Popup(uint pid) {
    int[] found = null;
    EnumWindows((h, l) => {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p != pid || !IsWindowVisible(h)) return true;
      var c = new System.Text.StringBuilder(256); GetClassName(h, c, 256);
      if (c.ToString().IndexOf("Popup", StringComparison.Ordinal) < 0) return true;
      RECT r; GetWindowRect(h, out r);
      found = new int[] { r.L, r.T, r.R - r.L, r.B - r.T };
      return false;
    }, IntPtr.Zero);
    return found;
  }
  public static uint Key(ushort scan, bool extended, bool up) {
    INPUT[] a = new INPUT[1];
    a[0].type = 1;
    a[0].u.ki.wScan = scan;
    a[0].u.ki.dwFlags = 0x0008 | (extended ? 0x0001u : 0u) | (up ? 0x0002u : 0u);
    return SendInput(1, a, Marshal.SizeOf(typeof(INPUT)));
  }
}
"@

# Set-1 scan codes. Extended keys (E0 prefix) are listed in $extended.
$codes = @{
  Esc = 0x01; Bksp = 0x0E; Tab = 0x0F; Enter = 0x1C; Ctrl = 0x1D; Shift = 0x2A; Alt = 0x38; Space = 0x39
  F1 = 0x3B; F2 = 0x3C; F3 = 0x3D; F4 = 0x3E; F5 = 0x3F; F6 = 0x40; F7 = 0x41; F8 = 0x42; F9 = 0x43; F10 = 0x44
  F11 = 0x57; F12 = 0x58; Up = 0x48; Down = 0x50; Left = 0x4B; Right = 0x4D; Home = 0x47; End = 0x4F
  PgUp = 0x49; PgDn = 0x51; Ins = 0x52; Del = 0x53
}
$extended = 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PgUp', 'PgDn', 'Ins', 'Del'
$row = @{ 'Q' = 0x10; 'W' = 0x11; 'E' = 0x12; 'R' = 0x13; 'T' = 0x14; 'Y' = 0x15; 'U' = 0x16; 'I' = 0x17; 'O' = 0x18; 'P' = 0x19
  'A' = 0x1E; 'S' = 0x1F; 'D' = 0x20; 'F' = 0x21; 'G' = 0x22; 'H' = 0x23; 'J' = 0x24; 'K' = 0x25; 'L' = 0x26
  'Z' = 0x2C; 'X' = 0x2D; 'C' = 0x2E; 'V' = 0x2F; 'B' = 0x30; 'N' = 0x31; 'M' = 0x32
  '1' = 0x02; '2' = 0x03; '3' = 0x04; '4' = 0x05; '5' = 0x06; '6' = 0x07; '7' = 0x08; '8' = 0x09; '9' = 0x0A; '0' = 0x0B }
# Characters typed with or without Shift: char -> scan, shifted.
$punct = @{ ' ' = @(0x39, $false); '.' = @(0x34, $false); ',' = @(0x33, $false); ';' = @(0x27, $false); ':' = @(0x27, $true)
  '\' = @(0x2B, $false); '/' = @(0x35, $false); '-' = @(0x0C, $false); '=' = @(0x0D, $false); '_' = @(0x0C, $true) }

function Get-Scan([string]$name) {
  foreach ($k in $codes.Keys) { if ($k -ieq $name) { return @{ Scan = $codes[$k]; Ext = ($extended -contains $k) } } }
  $u = $name.ToUpperInvariant()
  if ($u.Length -eq 1 -and $row.ContainsKey($u)) { return @{ Scan = $row[$u]; Ext = $false } }
  throw "unknown key '$name'"
}
function Send-Key($k, [bool]$up) {
  if ([VmKeys]::Key([uint16]$k.Scan, [bool]$k.Ext, $up) -ne 1) { Write-Error "SendInput failed (is the desktop locked?)"; exit 2 }
  Start-Sleep -Milliseconds 30
}
function Send-Tap($k) { Send-Key $k $false; Start-Sleep -Milliseconds 40; Send-Key $k $true }

# The VM's process: by name, from the pid file the CLI writes, and only if it is an 86Box.
$home_ = if ($env:SYNBLAST_HOME) { $env:SYNBLAST_HOME } else { Join-Path $env:USERPROFILE '.synblast' }
$shots = $null
if ($Vm -ne '') {
  $pidFile = Join-Path $home_ "vms/$Vm/synblast.pid"
  if (-not (Test-Path $pidFile)) { Write-Error "no ${pidFile}: start the VM with 'synblast vm run $Vm'"; exit 2 }
  $ProcId = [int](Get-Content $pidFile -Raw | ConvertFrom-Json).pid
  $shots = Join-Path $home_ "vms/$Vm/screenshots"
}
if ($ProcId -le 0) { Write-Error 'give -Vm <name> or -ProcId <pid>'; exit 2 }
$proc = Get-Process -Id $ProcId -ErrorAction SilentlyContinue
if (-not $proc -or $proc.ProcessName -notlike '86Box*') { Write-Error "process $ProcId is not a running 86Box"; exit 2 }
$handle = $proc.MainWindowHandle
if ($handle -eq [IntPtr]::Zero) { Write-Error "process $ProcId has no window"; exit 2 }
[VmKeys]::SetProcessDPIAware() | Out-Null
if ([VmKeys]::IsIconic($handle)) { [VmKeys]::ShowWindow($handle, 9) | Out-Null }
if ([VmKeys]::GetForegroundWindow() -ne $handle) {
  # Windows lets a process take the foreground right after a key event, so tap Alt first.
  [VmKeys]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero); [VmKeys]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  [VmKeys]::SetForegroundWindow($handle) | Out-Null
  Start-Sleep -Milliseconds 250
}
if ([VmKeys]::GetForegroundWindow() -ne $handle) { Write-Error "could not bring process $ProcId's window to the front"; exit 2 }

# Tools > Take raw screenshot, by the mouse: 86Box passes every key to the guest, even to an open menu. Click the Tools
# item (found through UI Automation, so the window can be anywhere), find the popup that opens (Win32: UI Automation
# does not list it), and click its "Take raw screenshot" row, 37% of the way down it (86Box 7.0 build 11186: the same
# at any display scale). The pointer goes back where it was.
function Invoke-RawShot([string]$name) {
  if (-not $shots) { Write-Error "'shot' needs -Vm, which says where the pictures go"; exit 2 }
  $AE = [System.Windows.Automation.AutomationElement]
  $win = $AE::FromHandle($handle)
  $tools = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, 'Tools')))
  if (-not $tools) { Write-Error "no Tools menu in the window of process $ProcId"; exit 2 }
  $before = @(if (Test-Path $shots) { Get-ChildItem $shots -Filter *.png | ForEach-Object { $_.FullName } })
  $r = $tools.Current.BoundingRectangle
  $old = New-Object VmKeys+POINT; [VmKeys]::GetCursorPos([ref]$old) | Out-Null
  # A click now and then does not open the menu: try again, up to three times.
  $popup = $null
  for ($try = 0; $try -lt 3 -and -not $popup; $try++) {
    [VmKeys]::SetCursorPos([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2)) | Out-Null
    Start-Sleep -Milliseconds 250
    [VmKeys]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60
    [VmKeys]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    for ($i = 0; $i -lt 10 -and -not $popup; $i++) { Start-Sleep -Milliseconds 100; $popup = [VmKeys]::Popup([uint32]$ProcId) }
  }
  if (-not $popup) { [VmKeys]::SetCursorPos($old.X, $old.Y) | Out-Null; Write-Error "the Tools menu did not open"; exit 3 }
  [VmKeys]::SetCursorPos([int]($popup[0] + $popup[2] * 0.3), [int]($popup[1] + $popup[3] * 0.37)) | Out-Null
  Start-Sleep -Milliseconds 250
  [VmKeys]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40
  [VmKeys]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 300
  [VmKeys]::SetCursorPos($old.X, $old.Y) | Out-Null
  $new = $null
  for ($i = 0; $i -lt 40 -and -not $new; $i++) {
    Start-Sleep -Milliseconds 100
    if (Test-Path $shots) { $new = Get-ChildItem $shots -Filter *.png | Where-Object { $before -notcontains $_.FullName } | Select-Object -First 1 }
  }
  if (-not $new) { Write-Error "no new picture in $shots"; exit 3 }
  if ($name) { Copy-Item $new.FullName (Join-Path $shots "$name.png") -Force; Write-Output (Join-Path $shots "$name.png") }
  else { Write-Output $new.FullName }
}

foreach ($step in $Steps) {
  $verb, $arg = $step -split ' ', 2
  switch ($verb.ToLowerInvariant()) {
    'type' {
      foreach ($ch in $arg.ToCharArray()) {
        $c = [string]$ch
        if ($punct.ContainsKey($c)) { $k = @{ Scan = $punct[$c][0]; Ext = $false }; $shift = $punct[$c][1] }
        else { $k = Get-Scan $c; $shift = $false }
        if ($shift) { Send-Key (Get-Scan 'Shift') $false }
        Send-Tap $k
        if ($shift) { Send-Key (Get-Scan 'Shift') $true }
        Start-Sleep -Milliseconds 30
      }
    }
    'tap' { Send-Tap (Get-Scan $arg) }
    'down' { Send-Key (Get-Scan $arg) $false }
    'up' { Send-Key (Get-Scan $arg) $true }
    'chord' {
      $keys = @($arg -split '\+' | ForEach-Object { Get-Scan $_ })
      for ($i = 0; $i -lt $keys.Count - 1; $i++) { Send-Key $keys[$i] $false }
      Send-Tap $keys[-1]
      for ($i = $keys.Count - 2; $i -ge 0; $i--) { Send-Key $keys[$i] $true }
    }
    'wait' { Start-Sleep -Milliseconds ([int]$arg) }
    'shot' { Invoke-RawShot $arg }
    default { Write-Error "unknown step '$step'"; exit 1 }
  }
}
