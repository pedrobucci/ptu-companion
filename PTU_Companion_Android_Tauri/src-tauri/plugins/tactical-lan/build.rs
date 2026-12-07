fn main() {
    tauri_plugin::Builder::new(&["scan_invitation"])
        .android_path("android")
        .build();
}
