//! The embedded page plus the player's own game files: pictures, sounds and finishes taken from their Counter-Strike 2, in the
//! folders src/asset-folders.json lists. They are never part of the app; app-folders.cjs says where they are.
use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, Assets, Context, Manager, Wry};

#[derive(serde::Deserialize)]
struct AssetFolder {
    folder: String,
}

#[derive(Default)]
struct StudioAssets {
    embedded: Option<Box<dyn Assets<Wry>>>,
    folders: Vec<String>,
    /// Where the game files are, best place first: the library in Documents, then a checkout's own for `tauri dev`.
    roots: OnceLock<Vec<PathBuf>>,
}

impl StudioAssets {
    fn game_file(&self, key: &str) -> Option<Vec<u8>> {
        let path = key.trim_start_matches('/');
        if !self.folders.iter().any(|folder| path.strip_prefix(folder.as_str()).is_some_and(|rest| rest.starts_with('/'))) {
            return None;
        }
        self.roots.get()?.iter().find_map(|root| read_inside(root, path))
    }
}

fn game_file_roots(app: &App<Wry>) -> Vec<PathBuf> {
    let library = std::env::var_os("CSSIM_GAME_FILES").map(PathBuf::from).or_else(|| {
        app.path().document_dir().ok().map(|documents| crate::kept_folder(&documents, "Valorant-Source", "cs-sim").join("game-files"))
    });
    let checkout = cfg!(debug_assertions).then(|| Path::new(env!("CARGO_MANIFEST_DIR")).join(".."));
    library.into_iter().chain(checkout).collect()
}

/// Reads a file by its page path. Only plain names are followed, so a path never leaves the folder it starts in.
fn read_inside(root: &Path, path: &str) -> Option<Vec<u8>> {
    let relative = Path::new(path);
    if path.contains(['\\', ':', '\0']) || !relative.components().all(|part| matches!(part, Component::Normal(_))) {
        return None;
    }
    std::fs::read(root.join(relative)).ok()
}

impl Assets<Wry> for StudioAssets {
    fn setup(&self, app: &App<Wry>) {
        let _ = self.roots.set(game_file_roots(app));
        if let Some(embedded) = &self.embedded {
            embedded.setup(app);
        }
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        self.embedded.as_ref().and_then(|embedded| embedded.get(key)).or_else(|| self.game_file(key.as_ref()).map(Cow::Owned))
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        match &self.embedded {
            Some(embedded) => embedded.iter(),
            None => Box::new(std::iter::empty()),
        }
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        match &self.embedded {
            Some(embedded) => embedded.csp_hashes(html_path),
            None => Box::new(std::iter::empty()),
        }
    }
}

pub fn with_game_files(mut context: Context<Wry>) -> Context<Wry> {
    let listed: Vec<AssetFolder> = serde_json::from_str(include_str!("../../src/asset-folders.json")).unwrap_or_default();
    let folders = listed.into_iter().map(|entry| entry.folder).collect();
    let embedded = context.set_assets(Box::new(StudioAssets::default()));
    context.set_assets(Box::new(StudioAssets { embedded: Some(embedded), folders, roots: OnceLock::new() }));
    context
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listed_folders_are_served_and_nothing_else() {
        let root = std::env::temp_dir().join(format!("cs-sim-assets-{}", std::process::id()));
        std::fs::create_dir_all(root.join("assets/finishes/7")).unwrap();
        std::fs::write(root.join("assets/finishes/7/color.png"), b"paint").unwrap();
        std::fs::write(root.join("secret.txt"), b"no").unwrap();
        let assets = StudioAssets { embedded: None, folders: vec!["assets/finishes".into()], roots: OnceLock::from(vec![root.join("none"), root.clone()]) };
        assert_eq!(assets.game_file("/assets/finishes/7/color.png").as_deref(), Some(&b"paint"[..]));
        for path in ["/secret.txt", "/assets/finishes/../../secret.txt", "/assets/finishes/..\\..\\secret.txt", "/assets/finishes-extra/x", "/assets/finishes/none.png"] {
            assert!(assets.game_file(path).is_none(), "{path}");
        }
        std::fs::remove_dir_all(&root).unwrap();
    }
}
