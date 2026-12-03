import { useEffect, useState } from "react";

import { type Capabilities, NO_CAPABILITIES, fetchCapabilities } from "../lib/api";
import type { BackendConfig } from "../lib/backend";

/** 能力探测还没结束：侧栏据此先摆占位入口，避免 footer 从一行突然变四行。 */
export type CapabilitiesState = Capabilities & { pending: boolean };

/** 后端启用了哪些功能（图片、语音识别、朗读）。后端连不上时一律视为没有。 */
export function useCapabilities(
  config: BackendConfig,
  online: boolean | undefined,
): CapabilitiesState {
  const [loaded, setLoaded] = useState<{ config: BackendConfig; capabilities: Capabilities }>();

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const load = () => {
      void fetchCapabilities(undefined, controller.signal).then((result) => {
        if (!controller.signal.aborted) setLoaded({ config, capabilities: result });
      });
    };
    load();
    // 在后端配置页改了功能开关，回到应用时要能看到，不用等断线重连。
    window.addEventListener("focus", load);
    return () => {
      controller.abort();
      window.removeEventListener("focus", load);
    };
  }, [config, online]);

  // 连接检查中、或者线上但当前配置还没探测完，都算 pending；不写 state，避免多余渲染。
  const pending = online === undefined || (online === true && loaded?.config !== config);
  const capabilities = online ? (loaded?.capabilities ?? NO_CAPABILITIES) : NO_CAPABILITIES;

  return { ...capabilities, pending };
}
