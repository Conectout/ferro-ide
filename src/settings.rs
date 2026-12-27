use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_font_size")]
    pub font_size: u16,
    #[serde(default = "default_font_family")]
    pub font_family: String,
    #[serde(default = "default_tab_size")]
    pub tab_size: u8,
    #[serde(default = "default_true")]
    pub insert_spaces: bool,
    #[serde(default = "default_word_wrap")]
    pub word_wrap: String,
    #[serde(default = "default_true")]
    pub minimap: bool,
    #[serde(default = "default_true")]
    pub inlay_hints: bool,
    #[serde(default = "default_false")]
    pub vim_mode: bool,
    #[serde(default = "default_true")]
    pub auto_save: bool,
    #[serde(default = "default_auto_save_delay")]
    pub auto_save_delay_ms: u64,
    #[serde(default = "default_true")]
    pub format_on_save: bool,
    #[serde(default = "default_true")]
    pub clippy_on_save: bool,
    #[serde(default = "default_true")]
    pub inline_error_lens: bool,
    #[serde(default = "default_profile")]
    pub default_profile: String,
    #[serde(default)]
    pub custom_rustflags: String,
    #[serde(default)]
    pub cargo_features: String,
    #[serde(default = "default_false")]
    pub all_features: bool,
    #[serde(default = "default_rust_analyzer_path")]
    pub rust_analyzer_path: String,
    #[serde(default = "default_false")]
    pub show_target_dir: bool,
    #[serde(default)]
    pub recent_workspaces: Vec<String>,
    #[serde(default)]
    pub last_workspace: Option<String>,
}

fn default_theme() -> String {
    "dark-pro".to_string()
}
fn default_font_size() -> u16 {
    14
}
fn default_font_family() -> String {
    "'JetBrains Mono', Consolas, 'Courier New', monospace".to_string()
}
fn default_tab_size() -> u8 {
    4
}
fn default_true() -> bool {
    true
}
fn default_false() -> bool {
    false
}
fn default_word_wrap() -> String {
    "off".to_string()
}
fn default_auto_save_delay() -> u64 {
    1200
}
fn default_profile() -> String {
    "debug".to_string()
}
fn default_rust_analyzer_path() -> String {
    "rust-analyzer".to_string()
}

impl Default for IdeSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            font_size: default_font_size(),
            font_family: default_font_family(),
            tab_size: default_tab_size(),
            insert_spaces: true,
            word_wrap: default_word_wrap(),
            minimap: true,
            inlay_hints: true,
            vim_mode: false,
            auto_save: true,
            auto_save_delay_ms: default_auto_save_delay(),
            format_on_save: true,
            clippy_on_save: true,
            inline_error_lens: true,
            default_profile: default_profile(),
            custom_rustflags: String::new(),
            cargo_features: String::new(),
            all_features: false,
            rust_analyzer_path: default_rust_analyzer_path(),
            show_target_dir: false,
            recent_workspaces: Vec::new(),
            last_workspace: None,
        }
    }
}

pub fn settings_file_path() -> PathBuf {
    let base = dirs::home_dir().unwrap_or_else(|| PathBuf::from("."));
    base.join(".ferro-ide").join("settings.json")
}

pub fn load_settings() -> IdeSettings {
    let path = settings_file_path();
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(parsed) = serde_json::from_str::<IdeSettings>(&raw) {
            return parsed;
        }
    }
    IdeSettings::default()
}

pub fn save_settings(settings: &IdeSettings) -> std::io::Result<()> {
    let path = settings_file_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(std::io::Error::other)?;
    std::fs::write(path, json)
}
