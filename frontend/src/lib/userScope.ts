/**
 * 本机多账号数据的作用域前缀。
 *
 * IndexedDB 库名和 localStorage 键按登录邮箱隔离：同一台设备换账号登录不会读到上一个人的
 * 会话、画板、资料和草稿。没有登录用户时（单元测试、旧数据）返回原名字，保持兼容。
 */

let scope = "";

export function setUserScope(email: string | undefined): void {
  scope = email?.trim().toLowerCase() ?? "";
}

export function userScope(): string {
  return scope;
}

export function scopedStorageKey(key: string): string {
  return scope ? `${key}:${encodeURIComponent(scope)}` : key;
}

export function scopedDatabaseName(name: string): string {
  return scope ? `${name}:${encodeURIComponent(scope)}` : name;
}
