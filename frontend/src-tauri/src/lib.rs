#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 回答里的链接和来源用系统浏览器打开，见前端 lib/links.ts。
        .plugin(tauri_plugin_opener::init())
        // 导出 Word 的保存：webview 里的 blob 下载在 Tauri 里不会弹窗，见前端 lib/saveFile.ts。
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
