/// iPadOS 26 的窗口控件样式。
///
/// tao 0.38 的 `TaoSceneDelegate` 固定返回 `minimal`：系统把窗口按钮放进内容上方的一条
/// 安全区里。我们要的是系统原生的 `unified`（按钮浮在窗口左上角，双击标题栏能进全屏）。
/// tao 没有配置项，所以在运行时把那个方法的实现换掉：
///
/// - `Builder::build()` 里 tauri 已经建好事件循环，tao 在这时注册 `TaoSceneDelegate` 类；
/// - `App::run()` 才进 `UIApplicationMain`、开始连 scene。
///
/// 所以 `build()` 之后、`run()` 之前换，一定早于系统第一次问样式。iOS 26 以前这个方法
/// 根本不会被调用，替换没有副作用。
#[cfg(target_os = "ios")]
mod ios_window_controls {
    use objc2::ffi::class_replaceMethod;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{msg_send, sel};

    /// `-preferredWindowingControlStyleForScene:` 的类型编码：
    /// 返回对象（`UISceneWindowingControlStyle *`）、self、_cmd、一个对象参数。
    const METHOD_TYPES: &std::ffi::CStr = c"@@:@";

    extern "C-unwind" fn unified_style(
        _delegate: *mut AnyObject,
        _cmd: Sel,
        _scene: *mut AnyObject,
    ) -> *mut AnyObject {
        // iOS 26 才有这个类；类不在时返回 nil，系统退回默认样式。
        match AnyClass::get(c"UISceneWindowingControlStyle") {
            Some(style_class) => {
                let style: *mut AnyObject = unsafe { msg_send![style_class, unifiedStyle] };
                style
            }
            None => std::ptr::null_mut(),
        }
    }

    pub fn prefer_unified() {
        // tao 换了类名时这里什么也不做，界面保持它原来的 minimal。
        let Some(delegate) = AnyClass::get(c"TaoSceneDelegate") else {
            return;
        };
        let imp: Imp = unsafe {
            std::mem::transmute::<
                extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> *mut AnyObject,
                Imp,
            >(unified_style)
        };
        unsafe {
            class_replaceMethod(
                delegate as *const AnyClass as *mut AnyClass,
                sel!(preferredWindowingControlStyleForScene:),
                imp,
                METHOD_TYPES.as_ptr(),
            );
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // 回答里的链接和来源用系统浏览器打开，见前端 lib/links.ts。
        .plugin(tauri_plugin_opener::init())
        // 导出 Word 的保存：webview 里的 blob 下载在 Tauri 里不会弹窗，见前端 lib/saveFile.ts。
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // 必须在 run() 之前：run() 才进 UIApplicationMain、开始连 scene。
    #[cfg(target_os = "ios")]
    ios_window_controls::prefer_unified();

    app.run(|_app_handle, _event| {});
}
