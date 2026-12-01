import { DefaultChatTransport } from "ai";

import { backendFetch, getConfig } from "./backend";

export const transport = new DefaultChatTransport({
  api: "/chat",
  fetch: backendFetch(getConfig),
});
