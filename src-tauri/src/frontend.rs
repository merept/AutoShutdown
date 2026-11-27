use std::{borrow::Cow, collections::HashMap, env, fs, io};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};

#[derive(Default)]
pub struct FrontendAssets(HashMap<String, Vec<u8>>);

impl FrontendAssets {
    pub fn load() -> io::Result<Self> {
        if tauri::is_dev() {
            return Ok(Self::default());
        }

        let executable = env::current_exe()?;
        let root = executable.with_file_name("resources").join("frontend");
        let mut assets =
            HashMap::from([("/index.html".into(), fs::read(root.join("index.html"))?)]);
        for entry in fs::read_dir(root.join("assets"))? {
            let entry = entry?;
            if entry.file_type()?.is_file() {
                let name = format!("/assets/{}", entry.file_name().to_string_lossy());
                assets.insert(name, fs::read(entry.path())?);
            }
        }
        Ok(Self(assets))
    }
}

impl<R: tauri::Runtime> tauri::Assets<R> for FrontendAssets {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        self.0
            .get(key.as_ref())
            .map(|bytes| Cow::Borrowed(bytes.as_slice()))
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(
            self.0
                .iter()
                .map(|(key, bytes)| (key.as_str().into(), bytes.as_slice().into())),
        )
    }

    fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        // Vite emits the scripts and styles as separate files under the local origin.
        Box::new(std::iter::empty())
    }
}
