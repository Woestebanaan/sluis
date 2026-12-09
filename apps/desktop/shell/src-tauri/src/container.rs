// The Mac's data, moved once from the Mac App Store shape's container to where the cask's shape
// keeps it (PLAN.md M27, step 9e). The store's shape is sandboxed, so macOS keeps its folder in
// its container, ~/Library/Containers/<id>/Data/Library/Application Support/<id>. The cask's
// shape isn't sandboxed, and keeps it in ~/Library/Application Support/<id>. Its first start
// moves the data folder there, with the copies made before migrating (`data-before-*`), when the
// new place has no data yet and the container has. A rename on the same disk: nothing is copied,
// and the keys keep who may read them.
//
// Inside the sandbox the home folder is the container itself, so the container's path, seen from
// there, doesn't exist and the store's shape never moves anything. Only the Mac calls this
// (main.rs); its tests run everywhere.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use std::path::{Path, PathBuf};

/// Where the store's sandboxed shape keeps the app's folder: inside its container.
pub fn container_folder(home: &Path, identifier: &str) -> PathBuf {
    home.join("Library/Containers").join(identifier).join("Data/Library/Application Support").join(identifier)
}

/// What a start moves: the data folder, and the copies the backend made before migrating it.
fn moves(name: &str) -> bool {
    name == "data" || name.starts_with("data-before-")
}

/// Moves the data from the container into `folder` when `folder` has none yet and the container
/// has, and says what it moved, by name. The data folder goes last: if anything fails, it's still
/// in the container, and the next start tries again. A copy already in `folder` stays as it is.
pub fn from_the_container(home: &Path, folder: &Path, identifier: &str) -> std::io::Result<Vec<String>> {
    let old = container_folder(home, identifier);
    if folder.join("data").exists() || !old.join("data").is_dir() {
        return Ok(Vec::new());
    }
    std::fs::create_dir_all(folder)?;
    let mut names: Vec<String> = std::fs::read_dir(&old)?
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| moves(name))
        .collect();
    names.sort_by_key(|name| (name == "data", name.clone()));
    let mut moved = Vec::new();
    for name in names {
        let target = folder.join(&name);
        if target.exists() {
            continue;
        }
        std::fs::rename(old.join(&name), target)?;
        moved.push(name);
    }
    Ok(moved)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "cloud.smeding.sluis";

    fn temp_home(name: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!("sluis-container-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        std::fs::create_dir_all(&home).unwrap();
        home
    }

    fn put(folder: &Path, file: &str, text: &str) {
        std::fs::create_dir_all(folder.join(file).parent().unwrap()).unwrap();
        std::fs::write(folder.join(file), text).unwrap();
    }

    #[test]
    fn the_first_start_out_of_the_sandbox_moves_the_data_and_its_copies() {
        let home = temp_home("moves");
        let old = container_folder(&home, ID);
        put(&old, "data/settings.key", "the key");
        put(&old, "data-before-0.56.0/settings.key", "the copy's key");
        put(&old, "backend.log", "the store's log");
        let folder = home.join("Library/Application Support").join(ID);

        assert_eq!(from_the_container(&home, &folder, ID).unwrap(), ["data-before-0.56.0", "data"]);
        assert_eq!(std::fs::read_to_string(folder.join("data/settings.key")).unwrap(), "the key");
        assert_eq!(std::fs::read_to_string(folder.join("data-before-0.56.0/settings.key")).unwrap(), "the copy's key");
        assert!(!old.join("data").exists());
        // The rest stays in the container: its log is the store's own.
        assert!(old.join("backend.log").exists());
        assert!(!folder.join("backend.log").exists());

        // The next start finds its data where it is, and moves nothing.
        assert!(from_the_container(&home, &folder, ID).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn data_already_out_of_the_sandbox_is_never_overwritten() {
        let home = temp_home("kept");
        put(&container_folder(&home, ID), "data/settings.key", "the store's");
        let folder = home.join("Library/Application Support").join(ID);
        put(&folder, "data/settings.key", "the cask's");

        assert!(from_the_container(&home, &folder, ID).unwrap().is_empty());
        assert_eq!(std::fs::read_to_string(folder.join("data/settings.key")).unwrap(), "the cask's");
        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn nothing_moves_without_a_container_as_on_a_new_mac_or_inside_the_sandbox() {
        let home = temp_home("none");
        let folder = home.join("Library/Application Support").join(ID);
        assert!(from_the_container(&home, &folder, ID).unwrap().is_empty());
        assert!(!folder.exists());
        let _ = std::fs::remove_dir_all(&home);
    }
}
