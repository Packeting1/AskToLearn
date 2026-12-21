// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthView } from "./AuthView";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const AVATARS = ["BeeFace.png", "HumanFace.png"];
const USER = {
  email: "alice@example.com",
  nickname: "小艾",
  avatar: "HumanFace.png",
  created_at: "2026-01-01T00:00:00+00:00",
};

let container: HTMLDivElement;
let root: Root;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubBackend(options: { registerError?: string } = {}) {
  const calls: { url: string; method: string; body?: unknown; headers: Headers }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url, method, body, headers: new Headers(init?.headers) });
    if (url.endsWith("/auth/avatars")) return json({ avatars: AVATARS });
    if (url.endsWith("/auth/captcha")) {
      return json({ id: `cap-${calls.length}`, image: "data:image/png;base64,QQ==", expires_in: 300 });
    }
    if (url.endsWith("/auth/login")) return json({ token: "login-token", user: USER });
    if (url.endsWith("/auth/register")) {
      if (options.registerError) return json({ detail: options.registerError }, 422);
      return json({ token: "register-token", user: USER });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

function mount(
  overrides: Partial<Parameters<typeof AuthView>[0]> = {},
): { onAuthenticated: ReturnType<typeof vi.fn> } {
  const onAuthenticated = vi.fn();
  root.render(
    <AntApp>
      <AuthView onAuthenticated={onAuthenticated} {...overrides} />
    </AntApp>,
  );
  return { onAuthenticated };
}

function setValue(element: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

const input = (placeholder: string) =>
  container.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
const buttonByText = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.replace(/\s/g, "") === label,
  )!;

async function fillRegister() {
  act(() => buttonByText("注册一个").click());
  await flush();
  await flush();
  act(() => setValue(input("name@example.com"), "alice@example.com"));
  act(() => setValue(input("至少 8 位"), "password123"));
  act(() => setValue(input("再输入一遍密码"), "password123"));
  act(() => setValue(input("想让我怎么称呼你"), "小艾"));
  act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Human"]')?.click());
  act(() => setValue(input("输入右侧 4 位字符"), "ab12"));
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("AuthView", () => {
  it("登录提交邮箱和密码，成功后把会话交回 App", async () => {
    const calls = stubBackend();
    const { onAuthenticated } = mount();
    await flush();

    act(() => setValue(input("name@example.com"), "alice@example.com"));
    act(() => setValue(input("输入密码"), "password123"));
    await act(async () => {
      buttonByText("登录").click();
      await Promise.resolve();
    });
    await flush();

    expect(calls.find((call) => call.url.endsWith("/auth/login"))?.body).toEqual({
      email: "alice@example.com",
      password: "password123",
    });
    expect(onAuthenticated).toHaveBeenCalledWith({ token: "login-token", user: USER });
  });

  it("注册要求头像和图形验证码，提交完整字段", async () => {
    const calls = stubBackend();
    const { onAuthenticated } = mount();
    await flush();
    await fillRegister();

    const avatars = container.querySelectorAll(".auth-avatar-option");
    expect(avatars).toHaveLength(2);
    expect(container.querySelector<HTMLButtonElement>('button[aria-label="Human"]')?.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector<HTMLImageElement>(".auth-captcha-button img")?.src).toBe(
      "data:image/png;base64,QQ==",
    );

    await act(async () => {
      buttonByText("注册并登录").click();
      await Promise.resolve();
    });
    await flush();

    const registerCall = calls.find((call) => call.url.endsWith("/auth/register"));
    expect(registerCall?.body).toMatchObject({
      email: "alice@example.com",
      password: "password123",
      captcha_code: "ab12",
      nickname: "小艾",
      avatar: "HumanFace.png",
    });
    expect(onAuthenticated).toHaveBeenCalledWith({ token: "register-token", user: USER });
  });

  it("两次密码不一致时不发请求并显示提示", async () => {
    const calls = stubBackend();
    mount();
    await flush();
    await fillRegister();
    act(() => setValue(input("再输入一遍密码"), "different123"));
    await act(async () => {
      buttonByText("注册并登录").click();
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("两次输入的密码不一样");
    expect(calls.some((call) => call.url.endsWith("/auth/register"))).toBe(false);
  });

  it("注册失败显示后端原因并换一张验证码", async () => {
    const calls = stubBackend({ registerError: "验证码不正确或已过期" });
    const { onAuthenticated } = mount();
    await flush();
    await fillRegister();
    const before = calls.filter((call) => call.url.endsWith("/auth/captcha")).length;

    await act(async () => {
      buttonByText("注册并登录").click();
      await Promise.resolve();
    });
    await flush();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain("验证码不正确或已过期");
    expect(calls.filter((call) => call.url.endsWith("/auth/captcha")).length).toBe(before + 1);
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("登录前没有自定义连接设置，请求发往固定后端", async () => {
    const calls = stubBackend();
    mount();
    await flush();

    expect(container.textContent).not.toContain("连接设置");
    expect(container.textContent).not.toContain("访问令牌");
    expect(calls[0].url.startsWith("https://yoswitassistant.mob-mob.com/")).toBe(true);
    expect(calls[0].headers.has("X-Access-Token")).toBe(false);
  });
});
