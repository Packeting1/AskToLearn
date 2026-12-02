import { inTauri, isIOSDevice } from "./platform";

export type SaveResult =
  /** 没有 location 说明是浏览器下载，存到哪里由浏览器决定。 */
  | { status: "saved"; filename: string; location?: string }
  | { status: "cancelled" };

/** 原生保存的几个动作；单独列出来是为了测试里换掉。 */
export interface NativeFiles {
  /** 让用户选存放位置，取消返回 null。 */
  pick(filename: string): Promise<string | null>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  size(path: string): Promise<number>;
  /** 写进应用自己的「文档」目录。 */
  writeToDocuments(filename: string, bytes: Uint8Array): Promise<void>;
}

export interface SaveEnv {
  native: boolean;
  ios: boolean;
  files: () => Promise<NativeFiles>;
  anchor: (blob: Blob, filename: string) => void;
}

async function loadNativeFiles(): Promise<NativeFiles> {
  const [dialog, fs] = await Promise.all([import("@tauri-apps/plugin-dialog"), import("@tauri-apps/plugin-fs")]);
  return {
    pick: (filename) => {
      const extension = filename.split(".").pop() ?? "";
      return dialog.save({ defaultPath: filename, filters: extension ? [{ name: extension, extensions: [extension] }] : [] });
    },
    write: (path, bytes) => fs.writeFile(path, bytes),
    size: async (path) => (await fs.stat(path)).size,
    writeToDocuments: (filename, bytes) => fs.writeFile(filename, bytes, { baseDir: fs.BaseDirectory.Document }),
  };
}

function anchorDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const defaultEnv = (): SaveEnv => ({
  native: inTauri(),
  ios: isIOSDevice(),
  files: loadNativeFiles,
  anchor: anchorDownload,
});

function reasonOf(failure: unknown): string {
  // Tauri 的命令失败时 reject 的是字符串，不是 Error。
  return failure instanceof Error ? failure.message : String(failure);
}

/**
 * 把一个文件交给用户存下来。Tauri 的 webview 不处理 blob 的 <a download>
 * （iOS 的 WKWebView 上点了什么都不发生），所以那里走系统的保存对话框再写文件。
 * 失败一律抛出带中文原因的 Error；用户取消不算失败。
 */
export async function saveFile(blob: Blob, filename: string, env: SaveEnv = defaultEnv()): Promise<SaveResult> {
  if (!env.native) {
    env.anchor(blob, filename);
    return { status: "saved", filename };
  }
  try {
    const files = await env.files();
    const path = await files.pick(filename);
    if (path === null) return { status: "cancelled" };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    try {
      await files.write(path, bytes);
      // iOS 的保存面板返回的路径写进去可能没有任何效果也不报错，所以写完要核对大小。
      if ((await files.size(path)) === bytes.length) return { status: "saved", filename, location: "你选的位置" };
    } catch {
      // 落到下面的应用文档目录。
    }
    await files.writeToDocuments(filename, bytes);
    return {
      status: "saved",
      filename,
      location: env.ios ? "「文件」App 里的 AskToLearn 文件夹" : "「文档」文件夹",
    };
  } catch (failure) {
    throw Object.assign(new Error(`没能保存文件：${reasonOf(failure)}`), { cause: failure });
  }
}

export function describeSave(result: Extract<SaveResult, { status: "saved" }>): string {
  return result.location
    ? `已保存 ${result.filename} 到${result.location}。`
    : `已开始下载 ${result.filename}，请在浏览器的下载列表里查看。`;
}
