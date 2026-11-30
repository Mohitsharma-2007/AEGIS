#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <windowsx.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <d2d1.h>
#include <dwrite.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef DWMWA_WINDOW_CORNER_PREFERENCE
#define DWMWA_WINDOW_CORNER_PREFERENCE 33
#endif
#ifndef DWMWA_BORDER_COLOR
#define DWMWA_BORDER_COLOR 34
#endif

#define WM_AEGIS_SYNC (WM_APP + 10)
#define ID_TIMER_ANIM 101

typedef void (*AegisActionCallback)(int action_id, const wchar_t* payload);

typedef struct {
    int phase; // 0=standby, 1=listening, 2=thinking, 3=working, 4=speaking
    int expanded;
    int lang_mode; // 0=AUTO, 1=EN-IN, 2=HI
    int active_tab; // 0=Tasks, 1=Timer, 2=Notepad, 3=Calendar, 4=RAG Drop
    int timer_secs;
    int timer_running;
    wchar_t phase_text[160];
    wchar_t agent_badge[64];
    wchar_t tasks_summary[512];
    wchar_t agents_strip[256];
} NotchUiState;

static HWND g_hwnd = NULL;
static ID2D1Factory* g_d2d_factory = NULL;
static ID2D1HwndRenderTarget* g_rt = NULL;
static IDWriteFactory* g_dw_factory = NULL;
static IDWriteTextFormat* g_font_ui = NULL;
static IDWriteTextFormat* g_font_bold = NULL;
static IDWriteTextFormat* g_font_sm = NULL;
static AegisActionCallback g_cb = NULL;

static NotchUiState g_state = {
    0, 0, 0, 0, 1500, 0,
    L"Standing by \x00B7 Alt+A Voice",
    L"Aegis",
    L"No pending tasks",
    L"Agents: Ready | Memory: Synced | Plugins: Active"
};

static float g_cur_w = 296.0f;
static float g_cur_h = 34.0f;
static float g_anim_t = 0.0f;
static int g_tick = 0;

static void apply_dwm_attrs(HWND hwnd) {
    int nc = 1;
    DwmSetWindowAttribute(hwnd, DWMWA_NCRENDERING_POLICY, &nc, sizeof(nc));
    int trans = 1;
    DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, &trans, sizeof(trans));
    int corner = 1;
    DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, &corner, sizeof(corner));
    unsigned int border_none = 0xFFFFFFFEu;
    DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, &border_none, sizeof(border_none));
    MARGINS m = { -1, -1, -1, -1 };
    DwmExtendFrameIntoClientArea(hwnd, &m);
}

static void ensure_d2d_resources(HWND hwnd) {
    if (!g_d2d_factory) {
        D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, &IID_ID2D1Factory, NULL, (void**)&g_d2d_factory);
    }
    if (!g_dw_factory) {
        DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, &IID_IDWriteFactory, (IUnknown**)&g_dw_factory);
        if (g_dw_factory) {
            g_dw_factory->lpVtbl->CreateTextFormat(g_dw_factory, L"Segoe UI", NULL, DWRITE_FONT_WEIGHT_NORMAL,
                DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, 12.5f, L"en-US", &g_font_ui);
            g_dw_factory->lpVtbl->CreateTextFormat(g_dw_factory, L"Segoe UI", NULL, DWRITE_FONT_WEIGHT_SEMI_BOLD,
                DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, 12.5f, L"en-US", &g_font_bold);
            g_dw_factory->lpVtbl->CreateTextFormat(g_dw_factory, L"Segoe UI", NULL, DWRITE_FONT_WEIGHT_NORMAL,
                DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, 11.0f, L"en-US", &g_font_sm);
        }
    }
    if (!g_rt && g_d2d_factory) {
        RECT rc;
        GetClientRect(hwnd, &rc);
        D2D1_SIZE_U sz = { (UINT32)(rc.right - rc.left), (UINT32)(rc.bottom - rc.top) };
        D2D1_RENDER_TARGET_PROPERTIES props = {
            D2D1_RENDER_TARGET_TYPE_DEFAULT,
            { DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED },
            0.0f, 0.0f, D2D1_RENDER_TARGET_USAGE_NONE, D2D1_FEATURE_LEVEL_DEFAULT
        };
        D2D1_HWND_RENDER_TARGET_PROPERTIES hprops = { hwnd, sz, D2D1_PRESENT_OPTIONS_NONE };
        g_d2d_factory->lpVtbl->CreateHwndRenderTarget(g_d2d_factory, &props, &hprops, &g_rt);
    }
}

static D2D1_COLOR_F rgba_f(float r, float g, float b, float a) {
    D2D1_COLOR_F c = { r / 255.0f, g / 255.0f, b / 255.0f, a };
    return c;
}

static void draw_btn(ID2D1RenderTarget* rt, ID2D1SolidColorBrush* br, float x, float y, float w, float h, const wchar_t* label, int active) {
    D2D1_ROUNDED_RECT rr = { { x, y, x + w, y + h }, 8.0f, 8.0f };
    br->lpVtbl->SetColor(br, active ? rgba_f(217, 107, 82, 0.24f) : rgba_f(255, 255, 255, 0.06f));
    rt->lpVtbl->FillRoundedRect(rt, &rr, (ID2D1Brush*)br);
    br->lpVtbl->SetColor(br, active ? rgba_f(217, 107, 82, 0.75f) : rgba_f(255, 255, 255, 0.12f));
    rt->lpVtbl->DrawRoundedRect(rt, &rr, (ID2D1Brush*)br, 1.0f, NULL);
    br->lpVtbl->SetColor(br, active ? rgba_f(255, 224, 214, 1.0f) : rgba_f(228, 228, 234, 0.95f));
    if (g_font_sm) {
        D2D1_RECT_F tr = { x + 8.0f, y + 5.0f, x + w - 8.0f, y + h - 4.0f };
        rt->lpVtbl->DrawText(rt, label, (UINT32)wcslen(label), g_font_sm, &tr, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_NONE, DWRITE_MEASURING_MODE_NATURAL);
    }
}

static void render_notch(HWND hwnd) {
    ensure_d2d_resources(hwnd);
    if (!g_rt) return;

    RECT rc;
    GetClientRect(hwnd, &rc);
    float w = (float)(rc.right - rc.left);
    float h = (float)(rc.bottom - rc.top);
    D2D1_SIZE_U sz = { (UINT32)w, (UINT32)h };
    g_rt->lpVtbl->Resize(g_rt, &sz);

    g_rt->lpVtbl->BeginDraw(g_rt);
    D2D1_COLOR_F clear_col = { 0, 0, 0, 0 };
    g_rt->lpVtbl->Clear(g_rt, &clear_col);

    ID2D1SolidColorBrush* br = NULL;
    D2D1_COLOR_F init_col = rgba_f(14, 14, 17, 0.96f);
    g_rt->lpVtbl->CreateSolidColorBrush(g_rt, &init_col, NULL, &br);
    if (br) {
        D2D1_ROUNDED_RECT bg = { { 1.0f, 1.0f, w - 1.0f, h - 1.0f }, g_state.expanded ? 18.0f : 16.0f, g_state.expanded ? 18.0f : 16.0f };
        br->lpVtbl->SetColor(br, rgba_f(14, 14, 17, 0.96f));
        g_rt->lpVtbl->FillRoundedRect(g_rt, &bg, (ID2D1Brush*)br);
        br->lpVtbl->SetColor(br, rgba_f(255, 255, 255, 0.10f));
        g_rt->lpVtbl->DrawRoundedRect(g_rt, &bg, (ID2D1Brush*)br, 1.0f, NULL);

        // Status dot color
        D2D1_COLOR_F dot_col = rgba_f(124, 124, 133, 1.0f);
        if (g_state.phase == 1) dot_col = rgba_f(52, 211, 153, 1.0f);
        else if (g_state.phase == 2) dot_col = rgba_f(167, 139, 250, 1.0f);
        else if (g_state.phase == 3) dot_col = rgba_f(217, 107, 82, 1.0f);
        else if (g_state.phase == 4) dot_col = rgba_f(56, 189, 248, 1.0f);

        D2D1_ELLIPSE dot = { { 18.0f, 17.0f }, 4.5f, 4.5f };
        br->lpVtbl->SetColor(br, dot_col);
        g_rt->lpVtbl->FillEllipse(g_rt, &dot, (ID2D1Brush*)br);

        // Header text
        br->lpVtbl->SetColor(br, rgba_f(242, 242, 246, 0.96f));
        if (g_font_bold) {
            D2D1_RECT_F tr = { 30.0f, 8.0f, w - 70.0f, 28.0f };
            g_rt->lpVtbl->DrawText(g_rt, g_state.phase_text, (UINT32)wcslen(g_state.phase_text), g_font_bold, &tr, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_CLIP, DWRITE_MEASURING_MODE_NATURAL);
        }

        // Animated audio visualizer bars when listening/speaking/working
        if (g_state.phase != 0) {
            br->lpVtbl->SetColor(br, rgba_f(217, 107, 82, 0.90f));
            for (int i = 0; i < 4; i++) {
                float bh = 4.0f + 7.0f * (0.5f + 0.5f * sinf((float)g_tick * 0.25f + (float)i * 1.1f));
                float bx = w - 62.0f + (float)i * 5.0f;
                D2D1_RECT_F bar = { bx, 17.0f - bh * 0.5f, bx + 2.5f, 17.0f + bh * 0.5f };
                g_rt->lpVtbl->FillRectangle(g_rt, &bar, (ID2D1Brush*)br);
            }
        }

        // Clock on right
        SYSTEMTIME st;
        GetLocalTime(&st);
        wchar_t clk[16];
        swprintf(clk, 16, L"%02d:%02d", st.wHour, st.wMinute);
        br->lpVtbl->SetColor(br, rgba_f(161, 161, 170, 0.90f));
        if (g_font_sm) {
            D2D1_RECT_F cr = { w - 46.0f, 9.0f, w - 10.0f, 26.0f };
            g_rt->lpVtbl->DrawText(g_rt, clk, (UINT32)wcslen(clk), g_font_sm, &cr, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_NONE, DWRITE_MEASURING_MODE_NATURAL);
        }

        if (g_state.expanded && h > 140.0f) {
            // Top action bar
            const wchar_t* langs[3] = { L"AUTO", L"EN-IN", L"HI" };
            draw_btn(g_rt, br, 16.0f, 44.0f, 92.0f, 28.0f, L"Talk (Alt+A)", g_state.phase == 1);
            draw_btn(g_rt, br, 116.0f, 44.0f, 64.0f, 28.0f, langs[g_state.lang_mode % 3], 0);
            draw_btn(g_rt, br, 188.0f, 44.0f, 76.0f, 28.0f, L"Drawing", 0);
            draw_btn(g_rt, br, 272.0f, 44.0f, 64.0f, 28.0f, L"Bots", 0);
            draw_btn(g_rt, br, 344.0f, 44.0f, 64.0f, 28.0f, L"App", 0);
            draw_btn(g_rt, br, w - 92.0f, 44.0f, 76.0f, 28.0f, L"Collapse", 0);

            // Widget Tabs
            const wchar_t* tabs[5] = { L"Tasks", L"Focus Timer", L"Notepad", L"Calendar", L"RAG Drop" };
            for (int t = 0; t < 5; t++) {
                draw_btn(g_rt, br, 16.0f + (float)t * 108.0f, 84.0f, 100.0f, 26.0f, tabs[t], g_state.active_tab == t);
            }

            // Content card
            D2D1_ROUNDED_RECT card = { { 16.0f, 122.0f, w - 16.0f, h - 46.0f }, 12.0f, 12.0f };
            br->lpVtbl->SetColor(br, rgba_f(21, 21, 26, 0.95f));
            g_rt->lpVtbl->FillRoundedRect(g_rt, &card, (ID2D1Brush*)br);
            br->lpVtbl->SetColor(br, rgba_f(255, 255, 255, 0.08f));
            g_rt->lpVtbl->DrawRoundedRect(g_rt, &card, (ID2D1Brush*)br, 1.0f, NULL);

            br->lpVtbl->SetColor(br, rgba_f(228, 228, 234, 0.94f));
            D2D1_RECT_F body_rc = { 28.0f, 134.0f, w - 28.0f, h - 54.0f };
            if (g_state.active_tab == 0 && g_font_ui) {
                g_rt->lpVtbl->DrawText(g_rt, g_state.tasks_summary, (UINT32)wcslen(g_state.tasks_summary), g_font_ui, &body_rc, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_CLIP, DWRITE_MEASURING_MODE_NATURAL);
            } else if (g_state.active_tab == 1 && g_font_bold) {
                wchar_t tb[96];
                swprintf(tb, 96, L"Focus Timer: %02d:%02d   (Click to Start/Pause, +5m)", g_state.timer_secs / 60, g_state.timer_secs % 60);
                g_rt->lpVtbl->DrawText(g_rt, tb, (UINT32)wcslen(tb), g_font_bold, &body_rc, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_CLIP, DWRITE_MEASURING_MODE_NATURAL);
            } else if (g_state.active_tab == 2 && g_font_ui) {
                const wchar_t* np = L"Quick Notepad: Press Ctrl+Enter in Main Workspace or speak to append a note/task.";
                g_rt->lpVtbl->DrawText(g_rt, np, (UINT32)wcslen(np), g_font_ui, &body_rc, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_CLIP, DWRITE_MEASURING_MODE_NATURAL);
            } else if (g_state.active_tab == 3 && g_font_ui) {
                SYSTEMTIME now;
                GetLocalTime(&now);
                wchar_t cal[128];
                swprintf(cal, 128, L"Today: %04d-%02d-%02d  |  Synced with Aegis Calendar & Meeting Schedule", now.wYear, now.wMonth, now.wDay);
                g_rt->lpVtbl->DrawText(g_rt, cal, (UINT32)wcslen(cal), g_font_ui, &body_rc, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_CLIP, DWRITE_MEASURING_MODE_NATURAL);
            } else if (g_font_ui) {
                const wchar_t* rag = L"Files & RAG Drop Folder: Drag and drop any PDF, DOCX, TXT, MD, or Code file onto this Notch window to ingest directly into Aegis Vault.";
                g_rt->lpVtbl->DrawText(g_rt, rag, (UINT32)wcslen(rag), g_font_ui, &body_rc, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_CLIP, DWRITE_MEASURING_MODE_NATURAL);
            }

            // Bottom Agents / Plugins / Memory strip
            br->lpVtbl->SetColor(br, rgba_f(161, 161, 170, 0.90f));
            if (g_font_sm) {
                D2D1_RECT_F sr = { 18.0f, h - 32.0f, w - 18.0f, h - 10.0f };
                g_rt->lpVtbl->DrawText(g_rt, g_state.agents_strip, (UINT32)wcslen(g_state.agents_strip), g_font_sm, &sr, (ID2D1Brush*)br, D2D1_DRAW_TEXT_OPTIONS_CLIP, DWRITE_MEASURING_MODE_NATURAL);
            }
        }
        br->lpVtbl->Release(br);
    }

    HRESULT hr = g_rt->lpVtbl->EndDraw(g_rt, NULL, NULL);
    if (hr == D2DERR_RECREATE_TARGET) {
        g_rt->lpVtbl->Release(g_rt);
        g_rt = NULL;
    }
}

static void position_window(HWND hwnd) {
    int sw = GetSystemMetrics(SM_CXSCREEN);
    int w = (int)roundf(g_cur_w);
    int h = (int)roundf(g_cur_h);
    int x = (sw - w) / 2;
    SetWindowPos(hwnd, HWND_TOPMOST, x, 6, w, h, SWP_NOACTIVATE | SWP_NOZORDER);
}

static LRESULT CALLBACK notch_wnd_proc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_CREATE:
            apply_dwm_attrs(hwnd);
            DragAcceptFiles(hwnd, TRUE);
            SetTimer(hwnd, ID_TIMER_ANIM, 16, NULL);
            return 0;
        case WM_TIMER:
            if (wParam == ID_TIMER_ANIM) {
                g_tick++;
                if (g_state.timer_running && g_tick % 60 == 0 && g_state.timer_secs > 0) {
                    g_state.timer_secs--;
                }
                float target_w = g_state.expanded ? 640.0f : 296.0f;
                float target_h = g_state.expanded ? 340.0f : 34.0f;
                if (fabsf(g_cur_w - target_w) > 0.8f || fabsf(g_cur_h - target_h) > 0.8f) {
                    g_cur_w += (target_w - g_cur_w) * 0.28f;
                    g_cur_h += (target_h - g_cur_h) * 0.28f;
                    position_window(hwnd);
                } else {
                    g_cur_w = target_w;
                    g_cur_h = target_h;
                }
                InvalidateRect(hwnd, NULL, FALSE);
            }
            return 0;
        case WM_LBUTTONUP: {
            int x = GET_X_LPARAM(lParam);
            int y = GET_Y_LPARAM(lParam);
            if (!g_state.expanded) {
                g_state.expanded = 1;
            } else if (y >= 44 && y <= 72) {
                if (x >= 16 && x <= 108) { if (g_cb) g_cb(1, L"talk"); }
                else if (x >= 116 && x <= 180) { g_state.lang_mode = (g_state.lang_mode + 1) % 3; }
                else if (x >= 188 && x <= 264) { if (g_cb) g_cb(2, L"drawing"); }
                else if (x >= 272 && x <= 336) { if (g_cb) g_cb(3, L"bots"); }
                else if (x >= 344 && x <= 408) { if (g_cb) g_cb(4, L"app"); }
                else if (x >= (int)g_cur_w - 92) { g_state.expanded = 0; }
            } else if (y >= 84 && y <= 110) {
                int tab = (x - 16) / 108;
                if (tab >= 0 && tab < 5) g_state.active_tab = tab;
            } else if (y < 36) {
                g_state.expanded = 0;
            }
            InvalidateRect(hwnd, NULL, FALSE);
            return 0;
        }
        case WM_DROPFILES: {
            HDROP hDrop = (HDROP)wParam;
            UINT count = DragQueryFileW(hDrop, 0xFFFFFFFF, NULL, 0);
            for (UINT i = 0; i < count; i++) {
                wchar_t path[MAX_PATH];
                if (DragQueryFileW(hDrop, i, path, MAX_PATH) && g_cb) {
                    g_cb(10, path);
                }
            }
            DragFinish(hDrop);
            return 0;
        }
        case WM_PAINT: {
            PAINTSTRUCT ps;
            BeginPaint(hwnd, &ps);
            render_notch(hwnd);
            EndPaint(hwnd, &ps);
            return 0;
        }
        case WM_DESTROY:
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

__declspec(dllexport) void aegis_notch_set_phase(int phase, const wchar_t* text, const wchar_t* agent) {
    g_state.phase = phase;
    if (text && text[0]) {
        wcsncpy_s(g_state.phase_text, 160, text, _TRUNCATE);
    }
    if (agent && agent[0]) {
        wcsncpy_s(g_state.agent_badge, 64, agent, _TRUNCATE);
    }
    if (g_hwnd) InvalidateRect(g_hwnd, NULL, FALSE);
}

__declspec(dllexport) void aegis_notch_set_tasks(const wchar_t* summary) {
    if (summary) {
        wcsncpy_s(g_state.tasks_summary, 512, summary, _TRUNCATE);
        if (g_hwnd) InvalidateRect(g_hwnd, NULL, FALSE);
    }
}

__declspec(dllexport) void aegis_notch_set_strip(const wchar_t* strip) {
    if (strip) {
        wcsncpy_s(g_state.agents_strip, 256, strip, _TRUNCATE);
        if (g_hwnd) InvalidateRect(g_hwnd, NULL, FALSE);
    }
}

__declspec(dllexport) int aegis_notch_run(AegisActionCallback cb) {
    g_cb = cb;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    HINSTANCE hInst = GetModuleHandleW(NULL);
    WNDCLASSEXW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = notch_wnd_proc;
    wc.hInstance = hInst;
    wc.lpszClassName = L"AegisNativeNotchClass";
    wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
    RegisterClassExW(&wc);

    int sw = GetSystemMetrics(SM_CXSCREEN);
    int x = (sw - 296) / 2;
    g_hwnd = CreateWindowExW(
        WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        wc.lpszClassName,
        L"Aegis Notch",
        WS_POPUP | WS_VISIBLE,
        x, 6, 296, 34,
        NULL, NULL, hInst, NULL
    );
    if (!g_hwnd) return -1;

    ShowWindow(g_hwnd, SW_SHOWNOACTIVATE);
    UpdateWindow(g_hwnd);

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    return 0;
}
