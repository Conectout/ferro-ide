use std::env;
use std::path::PathBuf;

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
        let icon_path = manifest_dir
            .parent()
            .unwrap()
            .join("assets")
            .join("ferroide.ico");
        println!("cargo:rerun-if-changed={}", icon_path.display());
        println!(
            "cargo:rerun-if-changed={}",
            manifest_dir
                .parent()
                .unwrap()
                .join("target")
                .join("release")
                .join("ferro-ide.exe")
                .display()
        );

        let mut res = winresource::WindowsResource::new();
        res.set_icon(&icon_path.to_string_lossy())
            .set("ProductName", "FerroIDE Setup")
            .set("FileDescription", "FerroIDE Windows Installer")
            .set("CompanyName", "CONECTOUT")
            .set("LegalCopyright", "Copyright (c) 2026 CONECTOUT")
            .set("OriginalFilename", "FerroIDE-Setup.exe")
            .set_version_info(winresource::VersionInfo::FILEVERSION, 0x0000_0002_0000_0000)
            .set_version_info(winresource::VersionInfo::PRODUCTVERSION, 0x0000_0002_0000_0000);
        res.compile().expect("Failed to compile installer Windows resources");
    }
}
