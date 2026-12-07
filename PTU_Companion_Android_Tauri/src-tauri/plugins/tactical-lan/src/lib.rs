#![cfg(target_os = "android")]

use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    AppHandle, Manager, Runtime,
};

pub struct TacticalLan<R: Runtime>(pub PluginHandle<R>);

#[tauri::command]
async fn scan_invitation<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value, String> {
    let client = app.state::<TacticalLan<R>>();
    client
        .0
        .run_mobile_plugin_async("scanInvitation", ())
        .await
        .map_err(|error| error.to_string())
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("ptu-tactical-lan")
        .invoke_handler(tauri::generate_handler![scan_invitation])
        .setup(|app, api| {
            let handle =
                api.register_android_plugin("com.ptu.companion.lan", "TacticalLanPlugin")?;
            app.manage(TacticalLan(handle));
            Ok(())
        })
        .build()
}
