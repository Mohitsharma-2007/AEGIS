using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Ages.Platform;

/// <summary>
/// Native Win32 low-level keyboard hook & DWM window controller (mirrors HeyClicky.Platform.dll).
/// Intercepts Win+Shift (Ages Drawing), Ctrl+Alt+Space (Voice), and Ctrl+Alt+D (Dictation)
/// even when the app is minimized.
/// </summary>
public sealed class NativeHotkeyService : IDisposable
{
    private const int WH_KEYBOARD_LL = 13;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int VK_LWIN = 0x5B;
    private const int VK_RWIN = 0x5C;
    private const int VK_LSHIFT = 0xA0;
    private const int VK_RSHIFT = 0xA1;
    private const int VK_CONTROL = 0x11;
    private const int VK_MENU = 0x12; // Alt
    private const int VK_SPACE = 0x20;
    private const int VK_D = 0x44;

    private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

    private IntPtr _hookId = IntPtr.Zero;
    private LowLevelKeyboardProc? _proc;

    public event Action? DrawingShortcutTriggered;
    public event Action? VoiceShortcutTriggered;
    public event Action? DictationShortcutTriggered;

    public void Start()
    {
        if (_hookId != IntPtr.Zero) return;
        _proc = HookCallback;
        using var curProcess = Process.GetCurrentProcess();
        using var curModule = curProcess.MainModule;
        var hMod = curModule != null ? GetModuleHandle(curModule.ModuleName) : IntPtr.Zero;
        _hookId = SetWindowsHookEx(WH_KEYBOARD_LL, _proc, hMod, 0);
    }

    private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && (wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN))
        {
            int vk = Marshal.ReadInt32(lParam);
            bool winDown = IsKeyDown(VK_LWIN) || IsKeyDown(VK_RWIN);
            bool shiftDown = IsKeyDown(VK_LSHIFT) || IsKeyDown(VK_RSHIFT);
            bool ctrlDown = IsKeyDown(VK_CONTROL);
            bool altDown = IsKeyDown(VK_MENU);

            if ((vk == VK_LSHIFT || vk == VK_RSHIFT) && winDown)
            {
                DrawingShortcutTriggered?.Invoke();
            }
            else if (vk == VK_SPACE && ctrlDown && altDown)
            {
                VoiceShortcutTriggered?.Invoke();
            }
            else if (vk == VK_D && ctrlDown && altDown)
            {
                DictationShortcutTriggered?.Invoke();
            }
        }
        return CallNextHookEx(_hookId, nCode, wParam, lParam);
    }

    private static bool IsKeyDown(int vk) => (GetAsyncKeyState(vk) & 0x8000) != 0;

    public void Dispose()
    {
        if (_hookId != IntPtr.Zero)
        {
            UnhookWindowsHookEx(_hookId);
            _hookId = IntPtr.Zero;
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string? lpModuleName);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);
}
