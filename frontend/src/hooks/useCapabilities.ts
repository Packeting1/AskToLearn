import { useEffect, useState } from "react";

import { type Capabilities, NO_CAPABILITIES, fetchCapabilities } from "../lib/api";
import { type BackendConfig, backendFetch } from "../lib/backend";

/** 能力探测还没结束：侧栏据此先摆占位入口，避免 footer 从一行突然变四行。 */
export type CapabilitiesState = Capabilities & { pending: boolean };

/** 切换服务时重新探测。短暂断线时保留本服务上次确认过的入口。 */
export function useCapabilities(
  config: BackendConfig,
  online: boolean | undefined,
): CapabilitiesState {
  const [loaded, setLoaded] = useState<{ config: BackendConfig; capabilities: Capabilities }>();

  useEffect(() => {
    if (!online) return;
    const request = backendFetch(() => config);
    let controller: AbortController | undefined;
    const load = () => {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      void fetchCapabilities(request, current.signal).then((result) => {
        if (!current.signal.aborted) setLoaded({ config, capabilities: result });
      });
    };
    load();
    // 在后端配置页改了功能开关，回到应用时要能看到，不用等断线重连。
    window.addEventListener("focus", load);
    return () => {
      controller?.abort();
      window.removeEventListener("focus", load);
    };
  }, [config, online]);

  // 连接检查中、或者线上但当前配置还没探测完，都算 pending；不写 state，避免多余渲染。
  const pending = online === undefined || (online === true && loaded?.config !== config);
  const capabilities = loaded?.config === config ? loaded.capabilities : NO_CAPABILITIES;

  return { ...capabilities, pending };
}
