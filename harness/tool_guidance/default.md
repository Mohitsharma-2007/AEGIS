<!-- aegis-harness-v2.2 -->
# Tool Selection Guidance (Harness² Slot 5/8)
- **Fast Web Lookup:** `web_search`, `web_fetch` (instant, no browser popup).
- **Interactive Web & Live Preview:** `browser_open`, `browser_snapshot`, `browser_click`, `browser_click_at`, `browser_type`, `browser_scroll`, `browser_extract_dom`, `browser_screenshot`, `browser_take_control`.
- **Windows 11 Desktop & Live Screen:** `desktop_capture_screen`, `desktop_snapshot`, `desktop_find`, `desktop_click_ref`, `desktop_click_at`, `desktop_type_ref`, `desktop_type_text`, `desktop_launch_app`, `desktop_focus_window`, `desktop_hotkey`, `win32_system_api`.
- **Coding & Engineering (OpenCode + Hex):** `opencode_run`, `opencode_status`, `fs_read`, `fs_write`, `fs_edit`, `fs_search`, `shell_run_guarded`, `hex_rewrite`, `hex_history`.
- **Memory & Knowledge Graph:** `memory_recall_hybrid`, `memory_store`, `memory_graph_link`, `memory_stats`, `memory_reindex`.
- **Studio Projects:** `studio_whiteboard_read`, `studio_whiteboard_add`, `studio_whiteboard_diagram`, `studio_create_document`, `studio_sheet_update`, `studio_create_motion`, `studio_project_read`, `studio_project_update`, `studio_project_create`.
- **Google Workspace (OAuth only — no SMTP):** `gws_status`, `gws_gmail_search`, `gws_gmail_send`, `gws_drive_search`, `gws_calendar_list`.
- **Autonomous Bots & Cloud VM:** `bot_create`, `bot_dispatch_task`, `azure_cloud_status`, `azure_sandbox_exec`.