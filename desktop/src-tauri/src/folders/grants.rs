//! The folders this computer's person has granted Duct, and what Duct made in each.
//!
//! A grant is made only by the person, in the system's own folder dialog
//! (`folder_pick`); the page can name a grant, never a directory. The id is
//! 128 random bits, so a page that could guess one could not reach a folder
//! nobody chose. Stored as `folders.json` in the per-user data directory,
//! `0600` where the platform has modes: a list of folders someone chose is
//! nobody else's business, though it is a preference, not a secret.
//!
//! `made` is the files Duct created in the folder. It is what `edit` is held
//! to: Duct may change what it wrote, and a change to anything else is the
//! person's call (issue #603, "Approval").
//!
//! `upload_hosts` is the addresses the person said this folder's videos may
//! be sent to (issue #599): a host joins it only from the system's own
//! question (`editor::consent`), so a page cannot add one.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

const FILE: &str = "folders.json";
/// More grants than anyone attaches; past this the oldest unused goes.
const MAX_GRANTS: usize = 64;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Grant {
    pub id: String,
    pub path: PathBuf,
    pub name: String,
    /// Seconds since the Unix epoch; orders "Recent folders".
    pub last_used: u64,
    #[serde(default)]
    pub made: BTreeSet<String>,
    /// Hosts the person allowed a video from this folder to be sent to.
    #[serde(default)]
    pub upload_hosts: BTreeSet<String>,
}

/// What the page may see of a grant: never the path.
#[derive(Debug, Serialize, PartialEq)]
pub struct GrantView {
    pub grant_id: String,
    pub name: String,
    pub last_used: u64,
    /// False when the folder was moved or deleted since it was granted.
    pub available: bool,
}

impl Grant {
    pub fn view(&self) -> GrantView {
        GrantView {
            grant_id: self.id.clone(),
            name: self.name.clone(),
            last_used: self.last_used,
            available: self.path.is_dir(),
        }
    }
}

/// One lock for the file: two commands in flight must not both read it,
/// change it and write it back.
static LOCK: Mutex<()> = Mutex::new(());

pub struct Store {
    file: PathBuf,
}

impl Store {
    pub fn in_dir(dir: &Path) -> Self {
        Store { file: dir.join(FILE) }
    }

    fn load(&self) -> Vec<Grant> {
        // Unreadable or malformed means no grants: the person picks the folder
        // again, which is a nuisance and never a way into one they did not pick.
        std::fs::read(&self.file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    fn save(&self, grants: &[Grant]) -> Result<(), String> {
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = self.file.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(grants).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
        }
        std::fs::rename(&tmp, &self.file).map_err(|e| e.to_string())
    }

    /// Grant a folder the person just chose. Choosing one already granted
    /// returns that grant, so "Recent folders" never lists a folder twice.
    pub fn grant(&self, path: &Path, now: u64) -> Result<Grant, String> {
        let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let canonical = path.canonicalize().map_err(|e| e.to_string())?;
        let mut grants = self.load();
        if let Some(existing) = grants.iter_mut().find(|g| g.path == canonical) {
            existing.last_used = now;
            let grant = existing.clone();
            self.save(&grants)?;
            return Ok(grant);
        }
        let name = canonical
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Folder")
            .to_string();
        let grant = Grant { id: new_id()?, path: canonical, name, last_used: now, made: BTreeSet::new(), upload_hosts: BTreeSet::new() };
        grants.push(grant.clone());
        if grants.len() > MAX_GRANTS {
            grants.sort_by(|a, b| b.last_used.cmp(&a.last_used));
            grants.truncate(MAX_GRANTS);
        }
        self.save(&grants)?;
        Ok(grant)
    }

    pub fn get(&self, id: &str) -> Option<Grant> {
        let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        self.load().into_iter().find(|g| g.id == id)
    }

    /// Every grant, most recently used first.
    pub fn list(&self) -> Vec<GrantView> {
        let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut grants = self.load();
        grants.sort_by(|a, b| b.last_used.cmp(&a.last_used));
        grants.iter().map(Grant::view).collect()
    }

    pub fn revoke(&self, id: &str) -> Result<bool, String> {
        let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut grants = self.load();
        let before = grants.len();
        grants.retain(|g| g.id != id);
        if grants.len() == before {
            return Ok(false);
        }
        self.save(&grants)?;
        Ok(true)
    }

    /// Note a use of the grant and, after a write, the file it made.
    pub fn touch(&self, id: &str, now: u64, made: Option<String>) -> Result<(), String> {
        let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut grants = self.load();
        let Some(grant) = grants.iter_mut().find(|g| g.id == id) else {
            return Ok(());
        };
        grant.last_used = now;
        if let Some(rel) = made {
            grant.made.insert(rel);
        }
        self.save(&grants)
    }

    /// Remember that the person allowed this folder to send to `host`.
    pub fn allow_upload(&self, id: &str, host: &str) -> Result<(), String> {
        let _guard = LOCK.lock().unwrap_or_else(|p| p.into_inner());
        let mut grants = self.load();
        let Some(grant) = grants.iter_mut().find(|g| g.id == id) else {
            return Ok(());
        };
        grant.upload_hosts.insert(host.to_string());
        self.save(&grants)
    }
}

fn new_id() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_is_granted_once_and_listed_without_its_path() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let store = Store::in_dir(data.path());
        let first = store.grant(folder.path(), 10).unwrap();
        let again = store.grant(folder.path(), 20).unwrap();
        assert_eq!(first.id, again.id);
        assert_eq!(first.id.len(), 32);
        let listed = store.list();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].last_used, 20);
        assert!(listed[0].available);
        let json = serde_json::to_string(&listed).unwrap();
        assert!(!json.contains(&*folder.path().to_string_lossy()), "the page never sees a path");
    }

    #[test]
    fn a_revoked_grant_is_gone_and_unknown_ids_reach_nothing() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let store = Store::in_dir(data.path());
        let grant = store.grant(folder.path(), 1).unwrap();
        assert!(store.get(&grant.id).is_some());
        assert!(store.revoke(&grant.id).unwrap());
        assert!(store.get(&grant.id).is_none());
        assert!(!store.revoke("not-a-grant").unwrap());
        assert!(store.get("0000").is_none());
    }

    #[test]
    fn what_duct_made_is_remembered_across_loads() {
        let data = tempfile::tempdir().unwrap();
        let folder = tempfile::tempdir().unwrap();
        let store = Store::in_dir(data.path());
        let grant = store.grant(folder.path(), 1).unwrap();
        store.touch(&grant.id, 2, Some("chart.svg".into())).unwrap();
        let reloaded = Store::in_dir(data.path()).get(&grant.id).unwrap();
        assert!(reloaded.made.contains("chart.svg"));
        assert_eq!(reloaded.last_used, 2);
    }

    #[test]
    fn an_allowed_host_is_remembered_for_its_folder_only_and_old_stores_have_none() {
        let data = tempfile::tempdir().unwrap();
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let store = Store::in_dir(data.path());
        let first = store.grant(one.path(), 1).unwrap();
        let second = store.grant(two.path(), 1).unwrap();
        store.allow_upload(&first.id, "bucket.storage.example.com").unwrap();
        let reloaded = Store::in_dir(data.path());
        assert!(reloaded.get(&first.id).unwrap().upload_hosts.contains("bucket.storage.example.com"));
        assert!(reloaded.get(&second.id).unwrap().upload_hosts.is_empty());
        // A store written before uploads existed still loads, with nothing allowed.
        let old = format!(r#"[{{"id":"{}","path":{:?},"name":"Old","last_used":1}}]"#, "a".repeat(32), one.path());
        std::fs::write(data.path().join(FILE), old).unwrap();
        assert!(reloaded.get(&"a".repeat(32)).unwrap().upload_hosts.is_empty());
    }

    #[test]
    fn a_malformed_store_means_no_grants_not_an_error() {
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join(FILE), b"{not json").unwrap();
        assert!(Store::in_dir(data.path()).list().is_empty());
    }
}
