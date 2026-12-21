import process from "node:process";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

import { pdfjsData } from "./pdfjsData.ts";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), pdfjsData()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },

  test: {
    environment: "node",
    // OpenUI 自带匿名统计（默认不发）；测试里确保关着。
    env: { OPENUI_TELEMETRY_DISABLED: "1" },
    // 11 英寸 iPad Pro (2025) 竖屏的 CSS 视口，横屏和分屏用例单独覆盖。
    environmentOptions: { happyDOM: { width: 834, height: 1210 } },
  },
}));
