/** 头尾各取这么多字节：中间的内容不读，大 PDF 也是毫秒级。 */
const EDGE_BYTES = 64 * 1024;
const ID_HEX_CHARS = 16;

/**
 * 文件的内容标识：大小 + 头尾 64 KB 的 SHA-256 前 16 位。不含文件名，改名后还是同一个文件；
 * 不足 128 KB 的文件头尾合起来正好是全部内容。重开同一份文件靠它找回之前从它开的子会话。
 */
export async function fileId(file: Blob): Promise<string> {
  const head = file.slice(0, EDGE_BYTES);
  const tail = file.slice(Math.max(EDGE_BYTES, file.size - EDGE_BYTES));
  const bytes = await new Blob([`${file.size}:`, head, tail]).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, ID_HEX_CHARS);
}
