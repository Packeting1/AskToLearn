// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NO_CAPABILITIES, type Capabilities } from "../lib/api";
import { type Preferences, DEFAULT_PREFERENCES } from "../lib/prefs";
import { SettingsView } from "./SettingsView";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const PROFILE = { initial: "我", title: "设置个人资料", subtitle: "填一下目标院校和考试日期" };

let roots: Root[];

beforeEach(() => {
  roots = [];
});

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  setWidth(1024);
});

function setWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
  act(() => void window.dispatchEvent(new Event("resize")));
}

interface Handlers {
  onPreferences: (preferences: Preferences) => void;
  onSaveConfig: (config: { baseUrl: string; token: string }) => void;
  onClose: () => void;
  onOpenProfile: (focus?: "memory") => void;
  onClearHistory: () => void;
}

function mount(overrides: Partial<Parameters<typeof SettingsView>[0]> = {}): Handlers {
  const handlers: Handlers = {
    onPreferences: vi.fn(),
    onSaveConfig: vi.fn(),
    onClose: vi.fn(),
    onOpenProfile: vi.fn(),
    onClearHistory: vi.fn(),
  };
  const capabilities: Capabilities = {
    ...NO_CAPABILITIES,
    learning: true,
    thinking: true,
    boardGlance: true,
  };
  act(() => {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    root.render(
      <AntApp>
        <SettingsView
          config={{ baseUrl: "http://127.0.0.1:8000", token: "" }}
          preferences={DEFAULT_PREFERENCES}
          capabilities={capabilities}
          online
          hasHistory
          profile={PROFILE}
          onOpenLearning={() => {}}
          onOpenNotebook={() => {}}
          {...handlers}
          {...overrides}
        />
      </AntApp>,
    );
  });
  return { ...handlers, ...overrides } as Handlers;
}

const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const text = () => document.body.textContent ?? "";
const row = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button.settings-row")].find((button) =>
    button.textContent?.replace(/\s/g, "").startsWith(label.replace(/\s/g, "")),
  );
const option = (label: string) => {
  const wanted = label.replace(/\s/g, "");
  return [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
    (item) => item.textContent?.replace(/\s/g, "") === wanted,
  );
};
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.replace(/\s/g, "") === label,
  );
const switchOf = (label: string) =>
  document.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="${label}"]`);

describe("设置面板的导航", () => {
  it("宽窗口左右分栏：列表一直在，点一行右边换内容", async () => {
    setWidth(1180);
    mount();

    expect(document.querySelector(".sheet")?.getAttribute("role")).toBe("dialog");
    expect(text()).toContain("AI 的记忆");
    expect(document.querySelector(".settings-columns")?.getAttribute("data-view")).toBe("detail");
    // 列表里只显示主机，完整地址在详情页里改。
    expect(row("后端地址")?.textContent).toContain("127.0.0.1:8000");
    expect(row("后端地址")?.textContent).not.toContain("http://");
    // 默认停在连接页。
    expect(document.querySelector(".settings-detail-title")?.textContent).toBe("连接");

    act(() => row("主题")?.click());
    expect(document.querySelector(".settings-detail-title")?.textContent).toBe("主题");
    expect(option("深色")).toBeDefined();
  });

  it("窄窗口推入式导航：列表 → 详情 → 返回，标题跟着换", async () => {
    setWidth(390);
    mount();

    expect(document.querySelector(".settings-columns")?.getAttribute("data-view")).toBe("list");
    expect(document.querySelector(".settings-detail")).toBeNull();
    expect(document.querySelector(".sheet-title")?.textContent).toBe("设置");

    act(() => row("主题")?.click());
    expect(document.querySelector(".sheet-title")?.textContent).toBe("主题");
    expect(document.querySelector(".settings-columns")?.getAttribute("data-view")).toBe("detail");

    act(() => document.querySelector<HTMLButtonElement>('[aria-label="返回"]')?.click());
    expect(document.querySelector(".sheet-title")?.textContent).toBe("设置");
    expect(document.querySelector(".settings-detail")).toBeNull();
  });

  it("Esc 在详情里是返回，在列表里是关闭", () => {
    setWidth(390);
    const handlers = mount();
    act(() => row("朗读语速")?.click());

    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(handlers.onClose).not.toHaveBeenCalled();
    expect(document.querySelector(".settings-detail")).toBeNull();

    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("设置项写进偏好", () => {
  it("开关直接改偏好", () => {
    const handlers = mount();
    act(() => switchOf("显示思考过程")?.click());
    expect(handlers.onPreferences).toHaveBeenCalledWith(
      expect.objectContaining({ showThinking: false }),
    );

    act(() => switchOf("自动朗读回答")?.click());
    expect(handlers.onPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ autoRead: true }),
    );

    act(() => switchOf("随消息自动附带画板")?.click());
    expect(handlers.onPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ attachBoard: true }),
    );
  });

  it("主题、字号、细度、思考强度、快捷键都走单选页", () => {
    setWidth(1180);
    const handlers = mount();
    const detail = () => document.querySelector(".settings-detail-title")?.textContent;

    act(() => row("主题")?.click());
    expect(detail()).toBe("主题");
    act(() => option("深色")?.click());
    expect(handlers.onPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ theme: "dark" }),
    );

    act(() => row("正文字号")?.click());
    expect(detail()).toBe("正文字号");
    act(() => option("大")?.click());
    expect(handlers.onPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ fontSize: "large" }),
    );

    act(() => row("讲解细度")?.click());
    expect(detail()).toBe("讲解细度");
    act(() => option("详解")?.click());
    expect(handlers.onPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ detail: "deep" }),
    );

    act(() => row("思考强度")?.click());
    expect(detail()).toBe("思考强度");
    act(() => option("最高")?.click());
    expect(handlers.onPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ thinking: "max" }),
    );

    act(() => row("发送快捷键")?.click());
    expect(detail()).toBe("发送快捷键");
    act(() => option("Ctrl+Enter 发送")?.click());
    expect(handlers.onPreferences).toHaveBeenLastCalledWith(
      expect.objectContaining({ sendShortcut: "ctrl" }),
    );
  });

  it("语速在详情页里拖，不经过保存", () => {
    mount();
    act(() => row("朗读语速")?.click());
    expect(text()).toContain("1.00x");
    // 滑块在 happy-dom 里量不出位置，直接验证页面反映了当前偏好。
    expect(document.querySelector(".settings-slider .ant-slider")).not.toBeNull();
  });

  it("旁观的安静时间和最小间隔在详情页里改", () => {
    setWidth(1180);
    mount();
    const detail = () => document.querySelector(".settings-detail-title")?.textContent;

    act(() => row("旁观安静时间")?.click());
    expect(detail()).toBe("旁观安静时间");
    expect(text()).toContain("15 秒");
    expect(document.querySelector(".settings-slider .ant-slider")).not.toBeNull();

    act(() => row("旁观最小间隔")?.click());
    expect(detail()).toBe("旁观最小间隔");
    expect(text()).toContain("60 秒");
  });

  it("后端不支持的开关不出现", () => {
    mount({ capabilities: { ...NO_CAPABILITIES, learning: false } });
    expect(row("思考强度")).toBeUndefined();
    expect(row("画板旁观")).toBeUndefined();
    expect(row("旁观安静时间")).toBeUndefined();
    expect(row("旁观最小间隔")).toBeUndefined();
    expect(row("AI 的记忆")).toBeUndefined();
  });
});

describe("设置里的连接和个人资料", () => {
  it("改后端地址后保存，地址按规范写回", () => {
    const handlers = mount();
    const input = document.querySelector<HTMLInputElement>(".settings-field input");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        " 192.168.1.10:8000/ ",
      );
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => button("保存")?.click());
    expect(handlers.onSaveConfig).toHaveBeenCalledWith({
      baseUrl: "http://192.168.1.10:8000",
      token: "",
    });
  });

  it("首次启动的地址提示下，没改动也能保存退出引导", () => {
    const handlers = mount({ hint: "请输入服务器上后端的地址" });
    expect(button("保存")?.hasAttribute("disabled")).toBe(false);
    act(() => button("保存")?.click());
    expect(handlers.onSaveConfig).toHaveBeenCalledWith({
      baseUrl: "http://127.0.0.1:8000",
      token: "",
    });
  });

  it("地址格式不对时就地提示，不把坏地址写进配置", () => {
    const handlers = mount();
    const input = document.querySelector<HTMLInputElement>(".settings-field input");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        "ftp://192.168.1.10:8000",
      );
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // 输入时不立刻标红；点保存后才给原因。
    expect(text()).not.toContain("地址要以 http:// 或 https:// 开头");
    act(() => button("保存")?.click());
    expect(text()).toContain("地址要以 http:// 或 https:// 开头");
    expect(input?.getAttribute("aria-invalid")).toBe("true");
    expect(handlers.onSaveConfig).not.toHaveBeenCalled();
  });

  it("没改动时保存禁用；保存失败给出原因，成功后给出确认", () => {
    let fail = true;
    const onSaveConfig = vi.fn(() => {
      if (fail) throw new Error("本机存储写入失败");
    });
    mount({ onSaveConfig });
    expect(button("保存")?.hasAttribute("disabled")).toBe(true);

    const input = document.querySelector<HTMLInputElement>(".settings-field input");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        "192.168.1.10:8000",
      );
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button("保存")?.hasAttribute("disabled")).toBe(false);

    act(() => button("保存")?.click());
    expect(text()).toContain("本机存储写入失败");
    expect(onSaveConfig).toHaveBeenCalledTimes(1);

    fail = false;
    act(() => button("保存")?.click());
    expect(onSaveConfig).toHaveBeenCalledTimes(2);
    expect(text()).toContain("已保存");
  });

  it("测试连接说清楚后端支持什么", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/health")) return new Response("ok");
      return Response.json({ vision: true, stt: false, tts: true, learning: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    mount();
    act(() => button("测试连接")?.click());
    await flush();
    await vi.waitFor(() => expect(text()).toContain("连接成功，后端支持：图片提问、朗读、学习与记忆"));
  });

  it("测试连接失败时说清楚检查什么", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    mount();
    act(() => button("测试连接")?.click());
    await flush();
    await vi.waitFor(() =>
      expect(text()).toContain("连不上这个地址，检查地址、网络和后端是否在运行"),
    );
  });

  it("健康检查可用但访问令牌无效时显示鉴权错误", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/health")) return new Response("ok");
      return Response.json({ detail: "访问令牌无效" }, { status: 401 });
    }));
    mount();
    act(() => button("测试连接")?.click());
    await vi.waitFor(() => expect(text()).toContain("连接失败：访问令牌无效"));
  });

  it("点资料卡进个人资料页", () => {
    const handlers = mount();
    act(() => document.querySelector<HTMLButtonElement>(".profile-card")?.click());
    expect(handlers.onOpenProfile).toHaveBeenCalledWith();
  });

  it("「AI 的记忆」进个人资料页的记忆那一段", () => {
    const handlers = mount();
    act(() => row("AI 的记忆")?.click());
    expect(handlers.onOpenProfile).toHaveBeenCalledWith("memory");
  });

  it("清空会话要确认", async () => {
    const handlers = mount();
    act(() => row("清空全部会话")?.click());
    await flush();
    const confirm = [...document.querySelectorAll<HTMLElement>(".ant-modal-confirm button")].find(
      (item) => item.textContent?.replace(/\s/g, "") === "清空",
    );
    act(() => confirm?.click());
    expect(handlers.onClearHistory).toHaveBeenCalledTimes(1);
  });
});
