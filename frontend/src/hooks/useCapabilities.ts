import { useEffect, useState } from "react";

import { type Capabilities, NO_CAPABILITIES, fetchCapabilities } from "../lib/api";
import type { BackendConfig } from "../lib/backend";

/** 后端启用了哪些功能（图片、语音识别、朗读）。后端连不上时一律视为没有。 */
export function useCapabilities(config: BackendConfig, online: boolean | undefined): Capabilities {
  const [capabilities, setCapabilities] = useState(NO_CAPABILITIES);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const load = () => {
      void fetchCapabilities(undefined, controller.signal).then((result) => {
        if (!controller.signal.aborted) setCapabilities(result);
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

  return online ? capabilities : NO_CAPABILITIES;
}
