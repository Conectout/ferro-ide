use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn collect_files(base: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_files(base, &path, out);
        } else if path.is_file() {
            if let Ok(rel) = path.strip_prefix(base) {
                let rel_slash = rel.to_string_lossy().replace('\\', "/");
                if let Ok(abs) = fs::canonicalize(&path) {
                    let clean = abs.to_string_lossy();
                    let stripped = clean.strip_prefix(r"\\?\").unwrap_or(&clean);
                    out.push((rel_slash, PathBuf::from(stripped)));
                }
            }
        }
    }
}

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let dist_dir = manifest_dir.join("frontend").join("dist");
    println!("cargo:rerun-if-changed=frontend/dist");

    let mut files = Vec::new();
    if dist_dir.exists() {
        collect_files(&dist_dir, &dist_dir, &mut files);
        files.sort_by(|a, b| a.0.cmp(&b.0));
    }

    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let dest = out_dir.join("embedded_dist.rs");

    let mut code = String::from("pub fn get_embedded_asset(path: &str) -> Option<&'static [u8]> {\n    match path {\n");
    for (rel, abs) in &files {
        println!("cargo:rerun-if-changed={}", abs.display());
        code.push_str(&format!(
            "        {:?} => Some(include_bytes!(r#\"{}\"#)),\n",
            rel,
            abs.display()
        ));
    }
    code.push_str("        _ => None,\n    }\n}\n");

    fs::write(dest, code).expect("Failed to write embedded_dist.rs");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let icon_path = manifest_dir.join("assets").join("ferroide.ico");
        println!("cargo:rerun-if-changed={}", icon_path.display());
        let mut res = winresource::WindowsResource::new();
        res.set_icon(&icon_path.to_string_lossy())
            .set("ProductName", "FerroIDE")
            .set("FileDescription", "FerroIDE — Professional Rust IDE")
            .set("CompanyName", "CONECTOUT")
            .set("LegalCopyright", "Copyright (c) 2026 CONECTOUT")
            .set("OriginalFilename", "ferro-ide.exe")
            .set_version_info(winresource::VersionInfo::FILEVERSION, 0x0000_0002_0000_0000)
            .set_version_info(winresource::VersionInfo::PRODUCTVERSION, 0x0000_0002_0000_0000);
        res.compile().expect("Failed to compile Windows resources");
    }
}
