#![windows_subsystem = "windows"]

use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::thread;
use std::time::Duration;

extern "C" {
    fn aegis_notch_set_phase(phase: i32, text: *const u16, agent: *const u16);
    fn aegis_notch_set_tasks(summary: *const u16);
    fn aegis_notch_set_strip(strip: *const u16);
    fn aegis_notch_run(cb: extern "C" fn(i32, *const u16)) -> i32;
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn http_post_json(path: &str, json_body: &str) {
    if let Ok(mut stream) = TcpStream::connect("127.0.0.1:4320") {
        let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
        let req = format!(
            "POST {} HTTP/1.1\r\nHost: 127.0.0.1:4320\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            path,
            json_body.len(),
            json_body
        );
        let _ = stream.write_all(req.as_bytes());
    }
}

extern "C" fn on_notch_action(action_id: i32, payload: *const u16) {
    let text = if !payload.is_null() {
        let mut len = 0;
        unsafe {
            while *payload.add(len) != 0 && len < 512 {
                len += 1;
            }
            String::from_utf16_lossy(std::slice::from_raw_parts(payload, len))
        }
    } else {
        String::new()
    };
    thread::spawn(move || match action_id {
        1 => http_post_json("/api/voice/phase", r#"{"phase":"listening","source":"native-notch"}"#),
        2 => http_post_json("/api/voice/command", r#"{"text":"open drawing overlay"}"#),
        3 => http_post_json("/api/voice/command", r#"{"text":"open bots"}"#),
        4 => http_post_json("/api/voice/command", r#"{"text":"open workspace"}"#),
        10 => {
            let escaped = text.replace('\\', "\\\\").replace('"', "\\\"");
            http_post_json("/api/vault/ingest-path", &format!(r#"{{"path":"{}"}}"#, escaped));
        }
        _ => {}
    });
}

fn extract_json_field<'a>(line: &'a str, key: &str) -> Option<String> {
    let needle = format!("\"{}\":\"", key);
    let idx = line.find(&needle)?;
    let rest = &line[idx + needle.len()..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn start_sse_listener() {
    thread::spawn(|| loop {
        if let Ok(mut stream) = TcpStream::connect("127.0.0.1:4320") {
            let req = "GET /api/voice/stream HTTP/1.1\r\nHost: 127.0.0.1:4320\r\nAccept: text/event-stream\r\nConnection: keep-alive\r\n\r\n";
            if stream.write_all(req.as_bytes()).is_ok() {
                let reader = BufReader::new(stream);
                for line in reader.lines().flatten() {
                    if let Some(json) = line.strip_prefix("data: ") {
                        if json.contains("\"type\":\"aegis_phase\"") {
                            let phase_str = extract_json_field(json, "phase").unwrap_or_else(|| "standby".into());
                            let phase_id = match phase_str.as_str() {
                                "listening" => 1,
                                "thinking" => 2,
                                "working" => 3,
                                "speaking" => 4,
                                _ => 0,
                            };
                            let text = extract_json_field(json, "text").unwrap_or_else(|| {
                                if phase_id == 0 {
                                    "Standing by \u{00B7} Alt+A Voice".into()
                                } else {
                                    phase_str.to_uppercase()
                                }
                            });
                            let agent = extract_json_field(json, "agent").unwrap_or_else(|| "Aegis".into());
                            let w_text = to_wide(&text);
                            let w_agent = to_wide(&agent);
                            unsafe { aegis_notch_set_phase(phase_id, w_text.as_ptr(), w_agent.as_ptr()) };
                        } else if json.contains("\"type\":\"agent_task_update\"") {
                            if let Some(obj) = extract_json_field(json, "objective") {
                                let w_tasks = to_wide(&format!("Active Task: {}", obj));
                                unsafe { aegis_notch_set_tasks(w_tasks.as_ptr()) };
                            }
                        }
                    }
                }
            }
        }
        thread::sleep(Duration::from_millis(1200));
    });
}

fn main() {
    start_sse_listener();
    let strip = to_wide("Agents: Synced  |  Memory: 256-dim Active  |  Plugins: Ready");
    unsafe { aegis_notch_set_strip(strip.as_ptr()) };
    let rc = unsafe { aegis_notch_run(on_notch_action) };
    std::process::exit(rc);
}
