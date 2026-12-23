//! The embedded page plus the asset folders too large to embed (src/asset-folders.json, "besideExe"), which
//! tools/package-tauri.cjs puts beside the exe.
use std::borrow::Cow;
use std::path::{Component, Path, PathBuf};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, Assets, Context, Wry};

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssetFolder {
    folder: String,
    #[serde(default)]
    beside_exe: bool,
}

#[derive(Default)]
struct StudioAssets {
    embedded: Option<Box<dyn Assets<Wry>>>,
    folders: Vec<(String, PathBuf)>,
}

impl StudioAssets {
    fn beside_exe(&self, key: &str) -> Option<Vec<u8>> {
        let path = key.trim_start_matches('/');
        let (_, root) = self.folders.iter().find(|(folder, _)| path.strip_prefix(folder.as_str()).is_some_and(|rest| rest.starts_with('/')))?;
        read_inside(root, path)
    }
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
        if let Some(embedded) = &self.embedded {
            embedded.setup(app);
        }
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        self.embedded.as_ref().and_then(|embedded| embedded.get(key)).or_else(|| self.beside_exe(key.as_ref()).map(Cow::Owned))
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

/// The folder holding `folder`: beside the exe, or the checkout for `tauri dev`.
fn root_of(folder: &str) -> Option<PathBuf> {
    let beside = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf));
    let checkout = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    beside.into_iter().chain([checkout]).find(|root| root.join(folder).is_dir())
}

pub fn with_folders_beside_exe(mut context: Context<Wry>) -> Context<Wry> {
    let listed: Vec<AssetFolder> = serde_json::from_str(include_str!("../../src/asset-folders.json")).unwrap_or_default();
    let folders = listed.into_iter().filter(|entry| entry.beside_exe).filter_map(|entry| Some((entry.folder.clone(), root_of(&entry.folder)?))).collect();
    let embedded = context.set_assets(Box::new(StudioAssets::default()));
    context.set_assets(Box::new(StudioAssets { embedded: Some(embedded), folders }));
    context
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn listed_folders_are_served_and_nothing_else() {
        let root = std::env::temp_dir().join(format!("strafe-assets-{}", std::process::id()));
        std::fs::create_dir_all(root.join("assets/finishes/7")).unwrap();
        std::fs::write(root.join("assets/finishes/7/color.png"), b"paint").unwrap();
        std::fs::write(root.join("secret.txt"), b"no").unwrap();
        let assets = StudioAssets { embedded: None, folders: vec![("assets/finishes".into(), root.clone())] };
        assert_eq!(assets.beside_exe("/assets/finishes/7/color.png").as_deref(), Some(&b"paint"[..]));
        for path in ["/secret.txt", "/assets/finishes/../../secret.txt", "/assets/finishes/..\\..\\secret.txt", "/assets/finishes-extra/x", "/assets/finishes/none.png"] {
            assert!(assets.beside_exe(path).is_none(), "{path}");
        }
        std::fs::remove_dir_all(&root).unwrap();
    }
}
