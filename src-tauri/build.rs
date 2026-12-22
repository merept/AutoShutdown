fn main() {
    println!("cargo:rerun-if-changed=../resources/icon.ico");
    tauri_build::build()
}
