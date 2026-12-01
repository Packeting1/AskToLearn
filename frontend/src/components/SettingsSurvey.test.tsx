// @vitest-environment happy-dom
import { App as AntApp } from "antd";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NO_CAPABILITIES, type Capabilities } from "../lib/api";
import { DEFAULT_PREFERENCES } from "../lib/prefs";
import { SettingsView } from "./SettingsView";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const CAPABILITIES: Capabilities = { ...NO_CAPABILITIES, learning: true };

let roots: Root[];

beforeEach(() => {
  roots = [];
});

afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  document.body.replaceChildren();
});

const text = () => document.body.textContent ?? "";
const row = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button.settings-row")].find((button) =>
    button.textContent?.replace(/\s/g, "").startsWith(label.replace(/\s/g, "")),
  );

function mount(survey?: { status: "none" | "partial" | "done"; onOpen: () => void }) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <AntApp>
        <SettingsView
          config={{ baseUrl: "http://127.0.0.1:8000", token: "" }}
          preferences={DEFAULT_PREFERENCES}
          capabilities={CAPABILITIES}
          online
          hasHistory={false}
          profile={{ initial: "我", title: "设置个人资料", subtitle: "填一下目标院校和考试日期" }}
          survey={survey}
          onOpenLearning={() => {}}
          onOpenProfile={() => {}}
          onSaveConfig={() => {}}
          onPreferences={() => {}}
          onClose={() => {}}
          onClearHistory={() => {}}
        />
      </AntApp>,
    );
  });
}

describe("设置里的问卷入口", () => {
  it("显示问卷状态，点了打开问卷", () => {
    const onOpen = vi.fn();
    mount({ status: "partial", onOpen });
    expect(text()).toContain("个人调查问卷");
    expect(text()).toContain("填了一部分");
    act(() => row("个人调查问卷")?.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("后端没有问卷接口时不显示这一行", () => {
    mount();
    expect(text()).not.toContain("个人调查问卷");
  });
});
