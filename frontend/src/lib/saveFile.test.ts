import { describe, expect, it, vi } from "vitest";

import { type NativeFiles, type SaveEnv, describeSave, saveFile } from "./saveFile";

const blob = new Blob(["docx内容"]);
const size = new TextEncoder().encode("docx内容").length;

function nativeFiles(overrides: Partial<NativeFiles> = {}): NativeFiles {
  return {
    pick: vi.fn(async () => "/picked/exam.docx"),
    write: vi.fn(async () => {}),
    size: vi.fn(async () => size),
    writeToDocuments: vi.fn(async () => {}),
    ...overrides,
  };
}

function env(files: NativeFiles, overrides: Partial<SaveEnv> = {}): SaveEnv {
  return { native: true, ios: false, files: async () => files, anchor: vi.fn(), ...overrides };
}

describe("保存文件", () => {
  it("浏览器里走 <a download>，不碰原生插件", async () => {
    const anchor = vi.fn();
    const files = vi.fn(async () => nativeFiles());
    const result = await saveFile(blob, "exam-1.docx", { native: false, ios: false, files, anchor });
    expect(anchor).toHaveBeenCalledWith(blob, "exam-1.docx");
    expect(files).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "saved", filename: "exam-1.docx" });
    expect(describeSave({ status: "saved", filename: "exam-1.docx" })).toContain("浏览器的下载列表");
  });

  it("Tauri 里先选位置再写文件，并核对写进去的大小", async () => {
    const files = nativeFiles();
    const result = await saveFile(blob, "exam-1.docx", env(files));
    expect(files.pick).toHaveBeenCalledWith("exam-1.docx");
    expect(files.write).toHaveBeenCalledWith("/picked/exam.docx", expect.any(Uint8Array));
    expect(files.writeToDocuments).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: "saved", location: "你选的位置" });
  });

  it("用户取消不是错误，也不写任何文件", async () => {
    const files = nativeFiles({ pick: vi.fn(async () => null) });
    expect(await saveFile(blob, "exam-1.docx", env(files))).toEqual({ status: "cancelled" });
    expect(files.write).not.toHaveBeenCalled();
    expect(files.writeToDocuments).not.toHaveBeenCalled();
  });

  it("写进去的大小对不上（iOS 保存面板的路径写了等于没写）就改存应用文档目录", async () => {
    const files = nativeFiles({ size: vi.fn(async () => 0) });
    const result = await saveFile(blob, "exam-1.docx", env(files, { ios: true }));
    expect(files.writeToDocuments).toHaveBeenCalledWith("exam-1.docx", expect.any(Uint8Array));
    expect(result).toMatchObject({ status: "saved", location: "「文件」App 里的 AskToLearn 文件夹" });
  });

  it("写所选路径抛错时同样退到文档目录", async () => {
    const files = nativeFiles({ write: vi.fn(async () => Promise.reject("os error 1")) });
    const result = await saveFile(blob, "exam-1.docx", env(files));
    expect(files.writeToDocuments).toHaveBeenCalled();
    expect(result).toMatchObject({ status: "saved", location: "「文档」文件夹" });
  });

  it("所有路径都失败时抛出带原因的中文错误（Tauri 的错误是字符串）", async () => {
    const files = nativeFiles({
      write: vi.fn(async () => Promise.reject("denied")),
      writeToDocuments: vi.fn(async () => Promise.reject("fs.write_file not allowed")),
    });
    await expect(saveFile(blob, "exam-1.docx", env(files))).rejects.toThrow(
      "没能保存文件：fs.write_file not allowed",
    );
  });

  it("保存对话框本身出错（插件没装进应用）也抛出来，而不是什么都不发生", async () => {
    const files = nativeFiles({ pick: vi.fn(async () => Promise.reject("plugin dialog not found")) });
    await expect(saveFile(blob, "exam-1.docx", env(files))).rejects.toThrow("plugin dialog not found");
  });

  it("原生插件模块加载不出来时也有错误", async () => {
    const failing: SaveEnv = {
      native: true,
      ios: false,
      files: () => Promise.reject(new Error("加载失败")),
      anchor: vi.fn(),
    };
    await expect(saveFile(blob, "exam-1.docx", failing)).rejects.toThrow("没能保存文件：加载失败");
  });

  it("描述保存位置", () => {
    expect(describeSave({ status: "saved", filename: "a.docx", location: "你选的位置" })).toBe(
      "已保存 a.docx 到你选的位置。",
    );
  });
});
