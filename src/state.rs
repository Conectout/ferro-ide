use crate::settings::IdeSettings;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{Mutex, RwLock};

#[derive(Clone)]
pub struct AppState {
    pub workspace_root: Arc<RwLock<PathBuf>>,
    pub settings: Arc<RwLock<IdeSettings>>,
    pub active_cargo_pid: Arc<Mutex<Option<u32>>>,
}

impl AppState {
    pub fn new(initial_workspace: PathBuf, settings: IdeSettings) -> Self {
        Self {
            workspace_root: Arc::new(RwLock::new(initial_workspace)),
            settings: Arc::new(RwLock::new(settings)),
            active_cargo_pid: Arc::new(Mutex::new(None)),
        }
    }

    pub async fn get_workspace(&self) -> PathBuf {
        self.workspace_root.read().await.clone()
    }

    pub async fn record_recent_workspace(&self, path: &PathBuf) {
        let path_str = path.to_string_lossy().to_string();
        let mut settings = self.settings.write().await;
        settings.recent_workspaces.retain(|w| !w.eq_ignore_ascii_case(&path_str));
        settings.recent_workspaces.insert(0, path_str.clone());
        settings.recent_workspaces.truncate(12);
        settings.last_workspace = Some(path_str);
        let _ = crate::settings::save_settings(&settings);
    }
}
