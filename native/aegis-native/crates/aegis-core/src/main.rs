use std::env;
use std::fs;

fn escape_json(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("telemetry");
    match cmd {
        "capture" => {
            let out_path = args.windows(2).find(|w| w[0] == "--out").map(|w| w[1].clone());
            match aegis_core::capture_cursor_monitor() {
                Ok(cap) => {
                    let bmp = aegis_core::encode_bmp(cap.meta.width as u32, cap.meta.height as u32, &cap.bgra);
                    if let Some(p) = out_path {
                        let _ = fs::write(&p, &bmp);
                        println!(
                            "{{\"ok\":true,\"path\":\"{}\",\"bounds\":{{\"x\":{},\"y\":{},\"width\":{},\"height\":{}}},\"scaleFactor\":{:.3},\"fgHwnd\":\"{}\",\"fgTitle\":\"{}\"}}",
                            escape_json(&p),
                            cap.meta.x,
                            cap.meta.y,
                            cap.meta.width,
                            cap.meta.height,
                            cap.meta.scale_factor,
                            cap.meta.fg_hwnd,
                            escape_json(&cap.fg_title)
                        );
                    } else {
                        let b64 = aegis_core::base64_encode(&bmp);
                        println!(
                            "{{\"ok\":true,\"imageDataUrl\":\"data:image/bmp;base64,{}\",\"bounds\":{{\"x\":{},\"y\":{},\"width\":{},\"height\":{}}},\"scaleFactor\":{:.3},\"fgHwnd\":\"{}\",\"fgTitle\":\"{}\"}}",
                            b64,
                            cap.meta.x,
                            cap.meta.y,
                            cap.meta.width,
                            cap.meta.height,
                            cap.meta.scale_factor,
                            cap.meta.fg_hwnd,
                            escape_json(&cap.fg_title)
                        );
                    }
                }
                Err(e) => {
                    eprintln!("{{\"ok\":false,\"error\":\"{}\"}}", escape_json(&e));
                    std::process::exit(1);
                }
            }
        }
        "windows" => {
            let wins = aegis_core::list_windows();
            print!("{{\"ok\":true,\"windows\":[");
            for (i, (hwnd, pid, x, y, w, h, title)) in wins.iter().enumerate() {
                if i > 0 {
                    print!(",");
                }
                print!(
                    "{{\"hwnd\":\"{}\",\"pid\":{},\"x\":{},\"y\":{},\"w\":{},\"h\":{},\"title\":\"{}\"}}",
                    hwnd, pid, x, y, w, h, escape_json(title)
                );
            }
            println!("]}}");
        }
        "focus" => {
            let hwnd: u64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(0);
            let ok = aegis_core::focus_window(hwnd);
            println!("{{\"ok\":{ok}}}");
        }
        _ => {
            let t = aegis_core::get_telemetry();
            println!(
                "{{\"ok\":true,\"totalRamMb\":{},\"availRamMb\":{},\"fgHwnd\":\"{}\",\"fgPid\":{},\"fgTitle\":\"{}\"}}",
                t.total_ram_mb,
                t.avail_ram_mb,
                t.fg_hwnd,
                t.fg_pid,
                escape_json(&t.fg_title)
            );
        }
    }
}
