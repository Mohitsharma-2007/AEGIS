fn main() {
    println!("cargo:rerun-if-changed=csrc/dwm_notch.cpp");
    cc::Build::new()
        .cpp(true)
        .file("csrc/dwm_notch.cpp")
        .define("UNICODE", None)
        .define("_UNICODE", None)
        .compile("aegis_dwm_notch");

    for lib in [
        "user32", "gdi32", "dwmapi", "d2d1", "dwrite", "shell32", "ole32", "shcore",
    ] {
        println!("cargo:rustc-link-lib={lib}");
    }
}
