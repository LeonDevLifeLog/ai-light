//! Antigravity uses the same Adapter sources as npm. Keep a stable script path
//! outside the application bundle, including on temporary AppImage mounts.

use super::{validate_adapter_script, ResolvedToolchain};
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[cfg(any(feature = "custom-protocol", not(debug_assertions)))]
fn script_bytes() -> std::io::Result<&'static [u8]> {
    Ok(include_bytes!(
        "../../../packages/ailight-adapter/dist/desktop/cli.mjs"
    ))
}

#[cfg(all(not(feature = "custom-protocol"), debug_assertions))]
fn script_bytes() -> std::io::Result<Vec<u8>> {
    std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../packages/ailight-adapter/dist/desktop/cli.mjs"
    ))
}

fn cache_script(home: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    let dir = home.join("antigravity-adapter");
    let script = dir.join("cli.mjs");
    if !script.is_absolute() || dir.is_symlink() || script.is_symlink() {
        return Err("内置接入组件路径异常，已停止写入".into());
    }
    if std::fs::read(&script).is_ok_and(|existing| existing == bytes) {
        return Ok(script);
    }
    // Never execute a partial update, even if a Hook starts during an upgrade.
    let temporary = dir.join(format!("cli-{}.tmp", crate::storage::runtime_token()));
    crate::storage::write_private_file(&temporary, bytes)?;
    if let Err(error) = std::fs::rename(&temporary, &script) {
        let _ = std::fs::remove_file(&temporary);
        return Err(format!("无法更新内置接入组件：{error}"));
    }
    Ok(script)
}

/// Refresh existing Hook targets on application upgrade, including tray-only startup.
/// This never opens or writes the user's Antigravity configuration.
pub fn refresh_existing() -> Result<(), String> {
    let home = crate::storage::ai_light_home()?;
    if home.join("antigravity-adapter/cli.mjs").is_file() {
        let bytes = script_bytes().map_err(|_| "缺少内置接入组件")?;
        cache_script(&home, &bytes)?;
    }
    Ok(())
}

/// Use a private copy of the resolved toolchain. Never persist this selection
/// as the global npm adapter or change the version range for other tools.
pub fn for_antigravity(
    mut chain: Arc<ResolvedToolchain>,
) -> Result<Arc<ResolvedToolchain>, String> {
    let bytes = script_bytes().map_err(|_| "缺少内置接入组件，请重新安装 AI-Light")?;
    let script = cache_script(&crate::storage::ensure_home()?, &bytes)?;
    let mut adapter = validate_adapter_script(&chain.node, &script)?;
    adapter.source = "bundled".to_owned();
    Arc::make_mut(&mut chain).adapter = Some(adapter);
    Ok(chain)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_private_path_survives_updates() {
        let home = std::env::temp_dir().join(crate::storage::runtime_token());
        let first = cache_script(&home, b"first").unwrap();
        assert_eq!(cache_script(&home, b"first").unwrap(), first);
        assert_eq!(cache_script(&home, b"second").unwrap(), first);
        assert_eq!(std::fs::read(&first).unwrap(), b"second");
        assert_eq!(
            std::fs::read_dir(first.parent().unwrap()).unwrap().count(),
            1
        );
        std::fs::remove_dir_all(home).unwrap();
    }
}
