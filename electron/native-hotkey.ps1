# Native Windows WH_KEYBOARD_LL hook to detect clean Win+Shift chord release
# Emits "AGES_HOTKEY_WIN_SHIFT" on stdout whenever Win+Shift is pressed and released
# without another key (so Win+Shift+S Snipping Tool continues to work untouched).
Add-Type -TypeDefinition @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class AgesHotkeyHook {
    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;

    private const int VK_LSHIFT = 0xA0;
    private const int VK_RSHIFT = 0xA1;
    private const int VK_LWIN = 0x5B;
    private const int VK_RWIN = 0x5C;

    private static IntPtr _hookID = IntPtr.Zero;
    private static LowLevelKeyboardProc _proc = HookCallback;
    private static bool winDown = false;
    private static bool shiftDown = false;
    private static bool chordArmed = false;
    private static bool otherKeyPressed = false;
    private static long lastFireMs = 0;

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    public static void Run() {
        _hookID = SetHook(_proc);
        Console.WriteLine("AGES_HOOK_READY");
        Console.Out.Flush();
        Application.Run();
        UnhookWindowsHookEx(_hookID);
    }

    private static IntPtr SetHook(LowLevelKeyboardProc proc) {
        using (Process curProcess = Process.GetCurrentProcess())
        using (ProcessModule curModule = curProcess.MainModule) {
            return SetWindowsHookEx(WH_KEYBOARD_LL, proc, GetModuleHandle(curModule.ModuleName), 0);
        }
    }

    private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam) {
        if (nCode >= 0) {
            int vk = Marshal.ReadInt32(lParam);
            int msg = wParam.ToInt32();
            bool isDown = (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN);
            bool isUp = (msg == WM_KEYUP || msg == WM_SYSKEYUP);

            if (vk == VK_LWIN || vk == VK_RWIN) {
                if (isDown) { winDown = true; if (shiftDown) chordArmed = true; }
                if (isUp) {
                    if (chordArmed && !otherKeyPressed) Trigger();
                    winDown = false;
                    if (!shiftDown) { chordArmed = false; otherKeyPressed = false; }
                }
            } else if (vk == VK_LSHIFT || vk == VK_RSHIFT) {
                if (isDown) { shiftDown = true; if (winDown) chordArmed = true; }
                if (isUp) {
                    if (chordArmed && !otherKeyPressed) Trigger();
                    shiftDown = false;
                    if (!winDown) { chordArmed = false; otherKeyPressed = false; }
                }
            } else if (isDown && (winDown || shiftDown)) {
                otherKeyPressed = true;
                chordArmed = false;
            }
        }
        return CallNextHookEx(_hookID, nCode, wParam, lParam);
    }

    private static void Trigger() {
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        if (now - lastFireMs < 400) return;
        lastFireMs = now;
        chordArmed = false;
        Console.WriteLine("AGES_HOTKEY_WIN_SHIFT");
        Console.Out.Flush();
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);
}
"@ -ReferencedAssemblies System.Windows.Forms

[AgesHotkeyHook]::Run()
