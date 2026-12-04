# Her hands, when she is allowed to act on the PC (Windows only): moves the mouse, clicks, scrolls,
# presses keys and types, one JSON line in, one JSON line out. Positions are physical pixels.
# Texts and titles go through base64 (UTF-8), so accents and emoji arrive as they are.
#
#   powershell -File input.ps1
#
# It stops by itself when its stdin closes (Capri quit, or crashed).

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

public static class CapriInput {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);

  const uint EXTENDED = 1, KEYUP = 2, UNICODE = 4, SCANCODE = 8;

  public static void Init() { SetProcessDPIAware(); }

  public static string Title() {
    var sb = new StringBuilder(512);
    GetWindowText(GetForegroundWindow(), sb, sb.Capacity);
    return sb.ToString();
  }

  public static string Cursor() {
    POINT p; GetCursorPos(out p);
    return p.X + "," + p.Y;
  }

  public static void Move(int x, int y) { SetCursorPos(x, y); }

  // a window to the front (Windows only lets a program that just had the keyboard do it: a tap on Alt does)
  public static void Focus(long handle) {
    var h = new IntPtr(handle);
    if (IsIconic(h)) ShowWindow(h, 9);
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(h);
  }

  static void Mouse(uint flags, uint data) {
    var i = new INPUT[1];
    i[0].type = 0;
    i[0].u.mi.dwFlags = flags;
    i[0].u.mi.mouseData = data;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Down(string button) { Mouse(button == "right" ? 0x8u : 0x2u, 0); }
  public static void Up(string button) { Mouse(button == "right" ? 0x10u : 0x4u, 0); }

  public static void Click(string button, int clicks) {
    for (int n = 0; n < clicks; n++) {
      Down(button); Thread.Sleep(45); Up(button); Thread.Sleep(70);
    }
  }

  public static void Wheel(int notches) { Mouse(0x800u, unchecked((uint)(notches * 120))); }

  static bool IsExtended(int vk) {
    return (vk >= 33 && vk <= 40) || vk == 45 || vk == 46 || vk == 91 || vk == 92 || vk == 111 || vk == 144;
  }

  // keys by scan code (games read those), not by virtual key
  public static void Key(int vk, bool up) {
    var i = new INPUT[1];
    i[0].type = 1;
    i[0].u.ki.wVk = 0;
    i[0].u.ki.wScan = (ushort)MapVirtualKey((uint)vk, 0);
    i[0].u.ki.dwFlags = SCANCODE | (IsExtended(vk) ? EXTENDED : 0u) | (up ? KEYUP : 0u);
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Text(string s) {
    foreach (char c in s) {
      var i = new INPUT[2];
      i[0].type = 1; i[0].u.ki.wScan = c; i[0].u.ki.dwFlags = UNICODE;
      i[1].type = 1; i[1].u.ki.wScan = c; i[1].u.ki.dwFlags = UNICODE | KEYUP;
      SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
      Thread.Sleep(12);
    }
  }
}
"@

[CapriInput]::Init()
$utf8 = New-Object System.Text.UTF8Encoding($false)
$b64 = { param($s) [Convert]::ToBase64String($utf8.GetBytes([string]$s)) }

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $reply = @{ ok = $false }
  try {
    $r = $line | ConvertFrom-Json
    $reply['id'] = $r.id
    switch ($r.op) {
      'title' { $reply['title'] = & $b64 ([CapriInput]::Title()) }
      'cursor' { $reply['pos'] = [CapriInput]::Cursor() }
      'move' { [CapriInput]::Move([int]$r.x, [int]$r.y) }
      'click' {
        [CapriInput]::Move([int]$r.x, [int]$r.y); Start-Sleep -Milliseconds 60
        [CapriInput]::Click([string]$r.button, [int]$r.clicks)
      }
      'drag' {
        [CapriInput]::Move([int]$r.x, [int]$r.y); Start-Sleep -Milliseconds 60
        [CapriInput]::Down('left'); Start-Sleep -Milliseconds 80
        $steps = 12
        for ($i = 1; $i -le $steps; $i++) {
          [CapriInput]::Move([int]($r.x + ($r.x2 - $r.x) * $i / $steps), [int]($r.y + ($r.y2 - $r.y) * $i / $steps))
          Start-Sleep -Milliseconds 18
        }
        Start-Sleep -Milliseconds 60
        [CapriInput]::Up('left')
      }
      'scroll' {
        [CapriInput]::Move([int]$r.x, [int]$r.y); Start-Sleep -Milliseconds 40
        [CapriInput]::Wheel([int]$r.amount)
      }
      'keys' {
        $vks = @($r.vks | ForEach-Object { [int]$_ })
        foreach ($vk in $vks) { [CapriInput]::Key($vk, $false); Start-Sleep -Milliseconds 20 }
        Start-Sleep -Milliseconds ([int]$r.hold)
        [array]::Reverse($vks)
        foreach ($vk in $vks) { [CapriInput]::Key($vk, $true); Start-Sleep -Milliseconds 20 }
      }
      'focus' {
        # only a program by name that Capri itself lists (messaging.js), never text from a message
        $p = Get-Process -Name ([string]$r.proc) -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
        if ($p) { [CapriInput]::Focus([int64]$p.MainWindowHandle); $reply['found'] = $true } else { $reply['found'] = $false }
      }
      'text' { [CapriInput]::Text($utf8.GetString([Convert]::FromBase64String([string]$r.b64))) }
      default { throw "unknown op $($r.op)" }
    }
    $reply['ok'] = $true
  } catch {
    $reply['error'] = $_.Exception.Message
  }
  [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}
