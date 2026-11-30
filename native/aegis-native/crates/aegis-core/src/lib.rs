use std::ffi::c_void;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default)]
pub struct AegisMonitorRect {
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

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AegisCaptureMeta {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub scale_factor: f64,
    pub data_len: i32,
    pub fg_hwnd: u64,
    pub fg_title: [u16; 256],
}

impl Default for AegisCaptureMeta {
    fn default() -> Self {
        Self {
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            scale_factor: 1.0,
            data_len: 0,
            fg_hwnd: 0,
            fg_title: [0u16; 256],
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct AegisWinInfo {
    pub hwnd: u64,
    pub pid: u32,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub title: [u16; 256],
}

impl Default for AegisWinInfo {
    fn default() -> Self {
        Self {
            hwnd: 0,
            pid: 0,
            x: 0,
            y: 0,
            w: 0,
            h: 0,
            title: [0u16; 256],
        }
    }
}

extern "C" {
    fn aegis_apply_borderless_no_flicker(hwnd_val: u64, round_corners: i32);
    fn aegis_set_topmost_no_activate(hwnd_val: u64);
    fn aegis_get_cursor_monitor_rect(out: *mut AegisMonitorRect) -> i32;
    fn aegis_capture_cursor_monitor_bgra(out_buf: *mut *mut u8, out_meta: *mut AegisCaptureMeta) -> i32;
    fn aegis_free_buffer(ptr: *mut c_void);
    fn aegis_start_hotkey_hook() -> i32;
    fn aegis_poll_hotkey_events() -> i32;
    fn aegis_get_system_telemetry(
        total_ram_mb: *mut u64,
        avail_ram_mb: *mut u64,
        fg_hwnd: *mut u64,
        fg_pid: *mut u32,
        fg_title: *mut u16,
        fg_title_cap: i32,
    ) -> i32;
    fn aegis_list_windows(out_items: *mut AegisWinInfo, max_items: i32) -> i32;
    fn aegis_focus_window(hwnd_val: u64) -> i32;
    fn aegis_set_notch_region(hwnd_val: u64, x: i32, y: i32, w: i32, h: i32, top_radius: i32, bottom_radius: i32);
}

pub fn apply_borderless_no_flicker(hwnd: u64, round_corners: bool) {
    unsafe { aegis_apply_borderless_no_flicker(hwnd, if round_corners { 1 } else { 0 }) }
}

pub fn set_topmost_no_activate(hwnd: u64) {
    unsafe { aegis_set_topmost_no_activate(hwnd) }
}

pub fn get_cursor_monitor_rect() -> AegisMonitorRect {
    let mut r = AegisMonitorRect::default();
    unsafe { aegis_get_cursor_monitor_rect(&mut r) };
    r
}

pub struct CapturedScreen {
    pub meta: AegisCaptureMeta,
    pub fg_title: String,
    pub bgra: Vec<u8>,
}

pub fn capture_cursor_monitor() -> Result<CapturedScreen, String> {
    let mut ptr: *mut u8 = std::ptr::null_mut();
    let mut meta = AegisCaptureMeta::default();
    let rc = unsafe { aegis_capture_cursor_monitor_bgra(&mut ptr, &mut meta) };
    if rc != 0 || ptr.is_null() || meta.data_len <= 0 {
        return Err(format!("Native capture failed (code {rc})"));
    }
    let slice = unsafe { std::slice::from_raw_parts(ptr, meta.data_len as usize) };
    let bgra = slice.to_vec();
    unsafe { aegis_free_buffer(ptr as *mut c_void) };
    let len = meta.fg_title.iter().position(|&c| c == 0).unwrap_or(256);
    let fg_title = String::from_utf16_lossy(&meta.fg_title[..len]);
    Ok(CapturedScreen { meta, fg_title, bgra })
}

pub fn encode_bmp(width: u32, height: u32, bgra: &[u8]) -> Vec<u8> {
    let row_bytes = width as usize * 4;
    let pixel_bytes = row_bytes * height as usize;
    let file_size = 54 + pixel_bytes;
    let mut out = Vec::with_capacity(file_size);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&(file_size as u32).to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(width as i32).to_le_bytes());
    out.extend_from_slice(&(-(height as i32)).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&(pixel_bytes as u32).to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&2835i32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(bgra);
    out
}

pub fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[(n >> 18) & 63] as char);
        out.push(TABLE[(n >> 12) & 63] as char);
        out.push(if chunk.len() > 1 { TABLE[(n >> 6) & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[n & 63] as char } else { '=' });
    }
    out
}

pub fn start_hotkey_hook() {
    unsafe { aegis_start_hotkey_hook() };
}

pub fn poll_hotkey_events() -> i32 {
    unsafe { aegis_poll_hotkey_events() }
}

#[derive(Debug)]
pub struct Telemetry {
    pub total_ram_mb: u64,
    pub avail_ram_mb: u64,
    pub fg_hwnd: u64,
    pub fg_pid: u32,
    pub fg_title: String,
}

pub fn get_telemetry() -> Telemetry {
    let mut total = 0u64;
    let mut avail = 0u64;
    let mut hwnd = 0u64;
    let mut pid = 0u32;
    let mut title_buf = [0u16; 256];
    unsafe {
        aegis_get_system_telemetry(&mut total, &mut avail, &mut hwnd, &mut pid, title_buf.as_mut_ptr(), 256);
    }
    let len = title_buf.iter().position(|&c| c == 0).unwrap_or(256);
    Telemetry {
        total_ram_mb: total,
        avail_ram_mb: avail,
        fg_hwnd: hwnd,
        fg_pid: pid,
        fg_title: String::from_utf16_lossy(&title_buf[..len]),
    }
}

pub fn list_windows() -> Vec<(u64, u32, i32, i32, i32, i32, String)> {
    let mut items = vec![AegisWinInfo::default(); 64];
    let n = unsafe { aegis_list_windows(items.as_mut_ptr(), 64) };
    items.truncate(n.max(0) as usize);
    items
        .into_iter()
        .map(|w| {
            let len = w.title.iter().position(|&c| c == 0).unwrap_or(256);
            (w.hwnd, w.pid, w.x, w.y, w.w, w.h, String::from_utf16_lossy(&w.title[..len]))
        })
        .collect()
}

pub fn focus_window(hwnd: u64) -> bool {
    unsafe { aegis_focus_window(hwnd) == 0 }
}

pub fn set_notch_region(hwnd: u64, x: i32, y: i32, w: i32, h: i32, top_radius: i32, bottom_radius: i32) {
    unsafe { aegis_set_notch_region(hwnd, x, y, w, h, top_radius, bottom_radius) }
}
