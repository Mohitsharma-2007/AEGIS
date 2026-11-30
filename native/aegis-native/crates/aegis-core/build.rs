fn main() {
    println!("cargo:rerun-if-changed=csrc/win_core.c");
    cc::Build::new()
        .file("csrc/win_core.c")
        .define("UNICODE", None)
        .define("_UNICODE", None)
        .compile("aegis_win_core");

    for lib in [
        "user32", "gdi32", "dwmapi", "psapi", "shell32", "ole32", "shcore", "winhttp",
    ] {
        println!("cargo:rustc-link-lib={lib}");
    }
}
