#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <dwmapi.h>
#include <psapi.h>
#include <shellscalingapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef DWMWA_WINDOW_CORNER_PREFERENCE
#define DWMWA_WINDOW_CORNER_PREFERENCE 33
#endif
#ifndef DWMWA_BORDER_COLOR
#define DWMWA_BORDER_COLOR 34
#endif

typedef struct {
    int x;
    int y;
    int width;
    int height;
    int work_x;
    int work_y;
    int work_w;
    int work_h;
    double scale_factor;
} AegisMonitorRect;

typedef struct {
    int x;
    int y;
    int width;
    int height;
    double scale_factor;
    int data_len;
    unsigned long long fg_hwnd;
    wchar_t fg_title[256];
} AegisCaptureMeta;

// 1. Win32 & DWM Window Primitives
__declspec(dllexport) void aegis_apply_borderless_no_flicker(unsigned long long hwnd_val, int round_corners) {
    HWND hwnd = (HWND)(uintptr_t)hwnd_val;
    if (!IsWindow(hwnd)) return;
    int nc = 1; // DWMNCRP_DISABLED
    DwmSetWindowAttribute(hwnd, DWMWA_NCRENDERING_POLICY, &nc, sizeof(nc));
    int trans = 1;
    DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, &trans, sizeof(trans));
    int corner = round_corners ? 2 : 1; // DWMWCP_ROUND : DWMWCP_DONOTROUND
    DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof(corner));
    unsigned int border_none = 0xFFFFFFFEu;
    DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &border_none, sizeof(border_none));
}

__declspec(dllexport) void aegis_set_topmost_no_activate(unsigned long long hwnd_val) {
    HWND hwnd = (HWND)(uintptr_t)hwnd_val;
    if (!IsWindow(hwnd)) return;
    SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

// 2. Cursor-Monitor Rect (MonitorFromPoint + GetMonitorInfoW + GetDpiForMonitor)
__declspec(dllexport) int aegis_get_cursor_monitor_rect(AegisMonitorRect* out) {
    if (!out) return -1;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    POINT pt = { 0, 0 };
    GetCursorPos(&pt);
    HMONITOR hMon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
    MONITORINFOEXW mi;
    ZeroMemory(&mi, sizeof(mi));
    mi.cbSize = sizeof(mi);
    if (!GetMonitorInfoW(hMon, (MONITORINFO*)&mi)) {
        out->x = 0; out->y = 0;
        out->width = GetSystemMetrics(SM_CXSCREEN);
        out->height = GetSystemMetrics(SM_CYSCREEN);
        out->work_x = 0; out->work_y = 0;
        out->work_w = out->width; out->work_h = out->height;
        out->scale_factor = 1.0;
        return 0;
    }
    UINT dpiX = 96, dpiY = 96;
    if (FAILED(GetDpiForMonitor(hMon, MDT_EFFECTIVE_DPI, &dpiX, &dpiY))) {
        dpiX = 96;
    }
    out->x = mi.rcMonitor.left;
    out->y = mi.rcMonitor.top;
    out->width = mi.rcMonitor.right - mi.rcMonitor.left;
    out->height = mi.rcMonitor.bottom - mi.rcMonitor.top;
    out->work_x = mi.rcWork.left;
    out->work_y = mi.rcWork.top;
    out->work_w = mi.rcWork.right - mi.rcWork.left;
    out->work_h = mi.rcWork.bottom - mi.rcWork.top;
    out->scale_factor = (double)dpiX / 96.0;
    return 0;
}

// 3. Fast BitBlt Screen Capture of Cursor-Active Monitor
__declspec(dllexport) int aegis_capture_cursor_monitor_bgra(
    unsigned char** out_buf,
    AegisCaptureMeta* out_meta
) {
    if (!out_buf || !out_meta) return -1;
    AegisMonitorRect mon;
    aegis_get_cursor_monitor_rect(&mon);
    if (mon.width <= 0 || mon.height <= 0) return -2;

    HDC hScreen = GetDC(NULL);
    HDC hMem = CreateCompatibleDC(hScreen);
    BITMAPINFO bmi;
    ZeroMemory(&bmi, sizeof(bmi));
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = mon.width;
    bmi.bmiHeader.biHeight = -mon.height; // top-down
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;

    void* bits = NULL;
    HBITMAP hBmp = CreateDIBSection(hScreen, &bmi, DIB_RGB_COLORS, &bits, NULL, 0);
    if (!hBmp || !bits) {
        DeleteDC(hMem);
        ReleaseDC(NULL, hScreen);
        return -3;
    }

    HGDIOBJ old = SelectObject(hMem, hBmp);
    BitBlt(hMem, 0, 0, mon.width, mon.height, hScreen, mon.x, mon.y, SRCCOPY | CAPTUREBLT);
    SelectObject(hMem, old);

    int total_bytes = mon.width * mon.height * 4;
    unsigned char* copy = (unsigned char*)malloc((size_t)total_bytes);
    if (!copy) {
        DeleteObject(hBmp);
        DeleteDC(hMem);
        ReleaseDC(NULL, hScreen);
        return -4;
    }
    memcpy(copy, bits, (size_t)total_bytes);

    DeleteObject(hBmp);
    DeleteDC(hMem);
    ReleaseDC(NULL, hScreen);

    out_meta->x = mon.x;
    out_meta->y = mon.y;
    out_meta->width = mon.width;
    out_meta->height = mon.height;
    out_meta->scale_factor = mon.scale_factor;
    out_meta->data_len = total_bytes;

    HWND fg = GetForegroundWindow();
    out_meta->fg_hwnd = (unsigned long long)(uintptr_t)fg;
    if (fg) {
        GetWindowTextW(fg, out_meta->fg_title, 255);
        out_meta->fg_title[255] = 0;
    } else {
        out_meta->fg_title[0] = 0;
    }

    *out_buf = copy;
    return 0;
}

__declspec(dllexport) void aegis_free_buffer(void* ptr) {
    if (ptr) free(ptr);
}

// 4. Low-Level Global Keyboard Hook (Hold/Tap Ctrl+Alt, Double-Tap Ctrl, Hold/Tap Ctrl+Win, Esc Cancel)
static volatile LONG g_hotkey_events = 0;
static volatile LONG g_hook_started = 0;
static HHOOK g_kb_hook = NULL;
static int g_ctrl_alt_active = 0;
static int g_ctrl_win_active = 0;
static int g_lbtn_was_down = 0;
static ULONGLONG g_last_ctrl_up_ms = 0;
static int g_ctrl_was_alone = 0;

static LRESULT CALLBACK aegis_ll_kb_proc(int nCode, WPARAM wParam, LPARAM lParam) {
    if (nCode == HC_ACTION && lParam) {
        KBDLLHOOKSTRUCT* kb = (KBDLLHOOKSTRUCT*)lParam;
        DWORD vk = kb->vkCode;
        // Ignore our own injected dummy VK_NONAME events used to suppress Windows Start menu
        if (vk == 0xFC) {
            return CallNextHookEx(g_kb_hook, nCode, wParam, lParam);
        }
        int is_down = (wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN);
        int is_up = (wParam == WM_KEYUP || wParam == WM_SYSKEYUP);

        int ctrl = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0 || vk == VK_LCONTROL || vk == VK_RCONTROL;
        int alt = (GetAsyncKeyState(VK_MENU) & 0x8000) != 0 || vk == VK_LMENU || vk == VK_RMENU;
        int win = (GetAsyncKeyState(VK_LWIN) & 0x8000) != 0 || (GetAsyncKeyState(VK_RWIN) & 0x8000) != 0 || vk == VK_LWIN || vk == VK_RWIN;
        int shift = (GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0 || vk == VK_LSHIFT || vk == VK_RSHIFT;

        if (is_down) {
            if (vk == VK_ESCAPE) {
                InterlockedOr(&g_hotkey_events, 64); // bit 6: escape_cancel
            }
            if (vk == VK_LCONTROL || vk == VK_RCONTROL) {
                g_ctrl_was_alone = !alt && !shift && !win;
            } else {
                g_ctrl_was_alone = 0;
            }
            // Hold/Tap Ctrl+Alt -> Talk + HeyClicky Overlay (never collides with Win+Shift+S!)
            if (ctrl && alt && !win && !shift && !g_ctrl_alt_active) {
                g_ctrl_alt_active = 1;
                InterlockedOr(&g_hotkey_events, 1); // bit 0: ctrl_alt_down
            }
            // Hold/Tap Ctrl+Win -> Dictate into active input field
            if (ctrl && win && !alt && !shift && !g_ctrl_win_active) {
                g_ctrl_win_active = 1;
                // Mask Start menu popup on Win key-up using standard dummy VK_NONAME tap
                keybd_event(0xFC, 0, 0, 0);
                keybd_event(0xFC, 0, KEYEVENTF_KEYUP, 0);
                InterlockedOr(&g_hotkey_events, 16); // bit 4: ctrl_win_down
            }
            // NOTE: Win+Shift is intentionally NOT hooked so Windows Snipping Tool (Win+Shift+S) always works natively.
        } else if (is_up) {
            if (g_ctrl_alt_active && (vk == VK_LCONTROL || vk == VK_RCONTROL || vk == VK_LMENU || vk == VK_RMENU)) {
                g_ctrl_alt_active = 0;
                InterlockedOr(&g_hotkey_events, 2); // bit 1: ctrl_alt_up
            }
            if (g_ctrl_win_active && (vk == VK_LCONTROL || vk == VK_RCONTROL || vk == VK_LWIN || vk == VK_RWIN)) {
                g_ctrl_win_active = 0;
                InterlockedOr(&g_hotkey_events, 32); // bit 5: ctrl_win_up
            }
            if ((vk == VK_LCONTROL || vk == VK_RCONTROL) && g_ctrl_was_alone) {
                ULONGLONG now = GetTickCount64();
                if (now - g_last_ctrl_up_ms < 360) {
                    g_last_ctrl_up_ms = 0;
                    InterlockedOr(&g_hotkey_events, 4); // bit 2: double_tap_ctrl
                } else {
                    g_last_ctrl_up_ms = now;
                }
                g_ctrl_was_alone = 0;
            }
        }
    }
    return CallNextHookEx(g_kb_hook, nCode, wParam, lParam);
}

static DWORD WINAPI hotkey_thread_proc(LPVOID param) {
    (void)param;
    g_kb_hook = SetWindowsHookExW(WH_KEYBOARD_LL, aegis_ll_kb_proc, GetModuleHandleW(NULL), 0);
    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    if (g_kb_hook) {
        UnhookWindowsHookEx(g_kb_hook);
        g_kb_hook = NULL;
    }
    return 0;
}

__declspec(dllexport) int aegis_start_hotkey_hook(void) {
    if (InterlockedCompareExchange(&g_hook_started, 1, 0) == 0) {
        HANDLE h = CreateThread(NULL, 0, hotkey_thread_proc, NULL, 0, NULL);
        if (h) CloseHandle(h);
    }
    return 0;
}

__declspec(dllexport) int aegis_poll_hotkey_events(void) {
    // Self-heal modifier latch if Windows swallowed a key-up (e.g. UAC/lock/focus shift)
    if (g_ctrl_alt_active) {
        int c = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
        int a = (GetAsyncKeyState(VK_MENU) & 0x8000) != 0;
        if (!c || !a) {
            g_ctrl_alt_active = 0;
            InterlockedOr(&g_hotkey_events, 2);
        }
    }
    if (g_ctrl_win_active) {
        int c = (GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0;
        int w = (GetAsyncKeyState(VK_LWIN) & 0x8000) != 0 || (GetAsyncKeyState(VK_RWIN) & 0x8000) != 0;
        if (!c || !w) {
            g_ctrl_win_active = 0;
            InterlockedOr(&g_hotkey_events, 32);
        }
    }
    // Lightweight edge-triggered left-click detection for HeyClicky cursor ripple/squish
    int lbtn = (GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0;
    if (lbtn && !g_lbtn_was_down) {
        g_lbtn_was_down = 1;
        InterlockedOr(&g_hotkey_events, 128); // bit 7: mouse_left_down
    } else if (!lbtn && g_lbtn_was_down) {
        g_lbtn_was_down = 0;
        InterlockedOr(&g_hotkey_events, 256); // bit 8: mouse_left_up
    }
    return (int)InterlockedExchange(&g_hotkey_events, 0);
}

// 5. System Telemetry & Window Operations
__declspec(dllexport) int aegis_get_system_telemetry(
    unsigned long long* total_ram_mb,
    unsigned long long* avail_ram_mb,
    unsigned long long* fg_hwnd,
    unsigned int* fg_pid,
    wchar_t* fg_title,
    int fg_title_cap
) {
    MEMORYSTATUSEX ms;
    ZeroMemory(&ms, sizeof(ms));
    ms.dwLength = sizeof(ms);
    if (GlobalMemoryStatusEx(&ms)) {
        if (total_ram_mb) *total_ram_mb = ms.ullTotalPhys / (1024ULL * 1024ULL);
        if (avail_ram_mb) *avail_ram_mb = ms.ullAvailPhys / (1024ULL * 1024ULL);
    }
    HWND fg = GetForegroundWindow();
    if (fg_hwnd) *fg_hwnd = (unsigned long long)(uintptr_t)fg;
    if (fg) {
        DWORD pid = 0;
        GetWindowThreadProcessId(fg, &pid);
        if (fg_pid) *fg_pid = (unsigned int)pid;
        if (fg_title && fg_title_cap > 0) {
            GetWindowTextW(fg, fg_title, fg_title_cap);
        }
    } else {
        if (fg_pid) *fg_pid = 0;
        if (fg_title && fg_title_cap > 0) fg_title[0] = 0;
    }
    return 0;
}

typedef struct {
    unsigned long long hwnd;
    unsigned int pid;
    int x, y, w, h;
    wchar_t title[256];
} AegisWinInfo;

typedef struct {
    AegisWinInfo* items;
    int count;
    int cap;
} EnumWinCtx;

static BOOL CALLBACK enum_win_cb(HWND hwnd, LPARAM lParam) {
    EnumWinCtx* ctx = (EnumWinCtx*)lParam;
    if (ctx->count >= ctx->cap) return FALSE;
    if (!IsWindowVisible(hwnd)) return TRUE;
    int len = GetWindowTextLengthW(hwnd);
    if (len <= 0) return TRUE;
    RECT rc;
    if (!GetWindowRect(hwnd, &rc)) return TRUE;
    if (rc.right - rc.left < 50 || rc.bottom - rc.top < 50) return TRUE;

    AegisWinInfo* info = &ctx->items[ctx->count++];
    info->hwnd = (unsigned long long)(uintptr_t)hwnd;
    DWORD pid = 0;
    GetWindowThreadProcessId(hwnd, &pid);
    info->pid = (unsigned int)pid;
    info->x = rc.left;
    info->y = rc.top;
    info->w = rc.right - rc.left;
    info->h = rc.bottom - rc.top;
    GetWindowTextW(hwnd, info->title, 255);
    info->title[255] = 0;
    return TRUE;
}

__declspec(dllexport) int aegis_list_windows(AegisWinInfo* out_items, int max_items) {
    if (!out_items || max_items <= 0) return 0;
    EnumWinCtx ctx = { out_items, 0, max_items };
    EnumWindows(enum_win_cb, (LPARAM)&ctx);
    return ctx.count;
}

__declspec(dllexport) int aegis_focus_window(unsigned long long hwnd_val) {
    HWND hwnd = (HWND)(uintptr_t)hwnd_val;
    if (!IsWindow(hwnd)) return -1;
    if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE);
    SetForegroundWindow(hwnd);
    return 0;
}

// Clip a frameless transparent Notch HWND pixel-accurately using Win32 GDI regions so
// Windows 11 DWM never renders a 31px non-client white strip across surrounding transparent area.
__declspec(dllexport) void aegis_set_notch_region(
    unsigned long long hwnd_val,
    int x,
    int y,
    int w,
    int h,
    int top_radius,
    int bottom_radius
) {
    HWND hwnd = (HWND)(uintptr_t)hwnd_val;
    if (!IsWindow(hwnd) || w <= 0 || h <= 0) return;

    // Strip any WS_CAPTION / WS_THICKFRAME style bits gently so Non-Client white bar cannot paint
    LONG_PTR style = GetWindowLongPtrW(hwnd, GWL_STYLE);
    LONG_PTR next_style = style & ~(WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU);
    if (next_style != style) {
        SetWindowLongPtrW(hwnd, GWL_STYLE, next_style);
    }

    int br = bottom_radius > 0 ? bottom_radius : 18;
    int topOffset = top_radius > 0 ? 0 : br;
    HRGN rgnRound = CreateRoundRectRgn(x, y - topOffset, x + w + 1, y + h + 1, br * 2, br * 2);
    if (!rgnRound) return;

    if (top_radius <= 0) {
        HRGN rgnClipTop = CreateRectRgn(x, y, x + w + 1, y + h + 1);
        if (rgnClipTop) {
            HRGN finalRgn = CreateRectRgn(0, 0, 1, 1);
            if (finalRgn) {
                CombineRgn(finalRgn, rgnRound, rgnClipTop, RGN_AND);
                DeleteObject(rgnRound);
                DeleteObject(rgnClipTop);
                // SetWindowRgn takes ownership of finalRgn on success
                if (!SetWindowRgn(hwnd, finalRgn, TRUE)) DeleteObject(finalRgn);
                return;
            }
            DeleteObject(rgnClipTop);
        }
    }
    if (!SetWindowRgn(hwnd, rgnRound, TRUE)) DeleteObject(rgnRound);
}
