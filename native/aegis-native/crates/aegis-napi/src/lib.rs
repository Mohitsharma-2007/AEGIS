use napi_derive::napi;

#[napi(object)]
pub struct MonitorRectJs {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_w: i32,
    pub work_h: i32,
    pub scale_factor: f64,
}

#[napi(object)]
pub struct CaptureResultJs {
    pub image_data_url: String,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale_factor: f64,
    pub fg_hwnd: String,
    pub fg_title: String,
}

#[napi(object)]
pub struct TelemetryJs {
    pub total_ram_mb: i64,
    pub avail_ram_mb: i64,
    pub fg_hwnd: String,
    pub fg_pid: u32,
    pub fg_title: String,
}

#[napi(object)]
pub struct WindowInfoJs {
    pub hwnd: String,
    pub pid: u32,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub title: String,
}

#[napi]
pub fn apply_borderless_no_flicker(hwnd_str: String, round_corners: Option<bool>) {
    if let Ok(hwnd) = hwnd_str.parse::<u64>() {
        aegis_core::apply_borderless_no_flicker(hwnd, round_corners.unwrap_or(false));
    }
}

#[napi]
pub fn set_topmost_no_activate(hwnd_str: String) {
    if let Ok(hwnd) = hwnd_str.parse::<u64>() {
        aegis_core::set_topmost_no_activate(hwnd);
    }
}

#[napi]
pub fn get_cursor_monitor_rect() -> MonitorRectJs {
    let r = aegis_core::get_cursor_monitor_rect();
    MonitorRectJs {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        work_x: r.work_x,
        work_y: r.work_y,
        work_w: r.work_w,
        work_h: r.work_h,
        scale_factor: r.scale_factor,
    }
}

#[napi]
pub fn capture_cursor_monitor() -> napi::Result<CaptureResultJs> {
    let cap = aegis_core::capture_cursor_monitor()
        .map_err(|e| napi::Error::from_reason(e))?;
    let bmp = aegis_core::encode_bmp(cap.meta.width as u32, cap.meta.height as u32, &cap.bgra);
    let b64 = aegis_core::base64_encode(&bmp);
    Ok(CaptureResultJs {
        image_data_url: format!("data:image/bmp;base64,{b64}"),
        x: cap.meta.x,
        y: cap.meta.y,
        width: cap.meta.width,
        height: cap.meta.height,
        scale_factor: cap.meta.scale_factor,
        fg_hwnd: cap.meta.fg_hwnd.to_string(),
        fg_title: cap.fg_title,
    })
}

#[napi]
pub fn start_hotkey_hook() {
    aegis_core::start_hotkey_hook();
}

#[napi]
pub fn poll_hotkey_events() -> i32 {
    aegis_core::poll_hotkey_events()
}

#[napi]
pub fn get_telemetry() -> TelemetryJs {
    let t = aegis_core::get_telemetry();
    TelemetryJs {
        total_ram_mb: t.total_ram_mb as i64,
        avail_ram_mb: t.avail_ram_mb as i64,
        fg_hwnd: t.fg_hwnd.to_string(),
        fg_pid: t.fg_pid,
        fg_title: t.fg_title,
    }
}

#[napi]
pub fn list_windows() -> Vec<WindowInfoJs> {
    aegis_core::list_windows()
        .into_iter()
        .map(|(hwnd, pid, x, y, w, h, title)| WindowInfoJs {
            hwnd: hwnd.to_string(),
            pid,
            x,
            y,
            w,
            h,
            title,
        })
        .collect()
}

#[napi]
pub fn focus_window(hwnd_str: String) -> bool {
    hwnd_str.parse::<u64>().map(aegis_core::focus_window).unwrap_or(false)
}

#[napi]
pub fn set_notch_region(hwnd_str: String, x: i32, y: i32, w: i32, h: i32, top_radius: Option<i32>, bottom_radius: Option<i32>) {
    if let Ok(hwnd) = hwnd_str.parse::<u64>() {
        aegis_core::set_notch_region(
            hwnd,
            x,
            y,
            w,
            h,
            top_radius.unwrap_or(0),
            bottom_radius.unwrap_or(20),
        );
    }
}
