import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "vite";

/** pdf.js 按需读取的数据：中文 PDF 的预定义 CMap、没嵌入字体时的替代字体。 */
const DIRECTORIES = ["cmaps", "standard_fonts"];
const PREFIX = "pdfjs";

/**
 * 把这些目录原样放到 `<base>/pdfjs/` 下：pdf.js 要的是带真实文件名的目录地址，
 * 走 `?url` 会被改成带哈希的名字，找不到。dev 里直接读 node_modules，build 里作为静态文件输出。
 */
export function pdfjsData(): Plugin {
  const root = fileURLToPath(new URL("./node_modules/pdfjs-dist/", import.meta.url));

  return {
    name: "pdfjs-data",
    configureServer(server) {
      server.middlewares.use(`/${PREFIX}/`, (request, response, next) => {
        const path = decodeURIComponent((request.url ?? "").split("?")[0]).slice(1);
        const file = resolve(root, path);
        const inside = DIRECTORIES.some(
          (name) => !relative(join(root, name), file).startsWith(".."),
        );
        if (!inside || !existsSync(file) || !statSync(file).isFile()) {
          next();
          return;
        }
        response.setHeader("Content-Type", "application/octet-stream");
        createReadStream(file).pipe(response);
      });
    },
    generateBundle() {
      for (const name of DIRECTORIES) {
        for (const file of readdirSync(join(root, name))) {
          this.emitFile({
            type: "asset",
            fileName: `${PREFIX}/${name}/${file}`,
            source: readFileSync(join(root, name, file)),
          });
        }
      }
    },
  };
}
