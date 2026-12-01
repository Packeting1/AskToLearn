import { MenuOutlined, PlusOutlined, SettingOutlined } from "@ant-design/icons";
import { App as AntApp, Badge, Button, ConfigProvider, Drawer, Grid, Tooltip, theme } from "antd";
import type { UIMessage } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";

import { ConversationPanel } from "./components/ConversationPanel";
import { ChatView } from "./components/ChatView";
import { SettingsModal } from "./components/SettingsModal";
import { useCapabilities } from "./hooks/useCapabilities";
import { useDarkMode } from "./hooks/useDarkMode";
import { useHistory } from "./hooks/useHistory";
import {
  type BackendConfig,
  checkHealth,
  getConfig,
  hasSavedConfig,
  updateConfig,
} from "./lib/backend";
import { newConversationId } from "./lib/history";
import { getPreferences, updatePreferences } from "./lib/prefs";
import { isIOSDevice } from "./lib/platform";

const HEALTH_INTERVAL_MS = 15_000;

interface Session {
  id: string;
  messages: UIMessage[];
}

function useBackendOnline(config: BackendConfig): boolean | undefined {
  const [online, setOnline] = useState<boolean>();

  useEffect(() => {
    const controller = new AbortController();
    const check = () => {
      void checkHealth(config, controller.signal).then((ok) => {
        if (!controller.signal.aborted) setOnline(ok);
      });
    };
    check();
    const timer = setInterval(check, HEALTH_INTERVAL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [config]);

  return online;
}

function Workspace({ dark }: { dark: boolean }) {
  // iPad 上不能运行后端，首次启动必须先填写服务器地址。
  const [firstRun, setFirstRun] = useState(() => isIOSDevice() && !hasSavedConfig(localStorage));
  const [config, setConfig] = useState(getConfig);
  const [preferences, setPreferences] = useState(getPreferences);
  const [settingsOpen, setSettingsOpen] = useState(firstRun);
  const [session, setSession] = useState<Session>(() => ({
    id: newConversationId(),
    messages: [],
  }));
  const [drawerOpen, setDrawerOpen] = useState(false);

  const online = useBackendOnline(config);
  const capabilities = useCapabilities(config, online);
  const history = useHistory();
  const screens = Grid.useBreakpoint();
  const wide = screens.lg ?? window.innerWidth >= 992;

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  const save = history.save;
  const deleted = useRef(new Set<string>());
  // 会话内容在生成结束后由 ChatView 交回来，这里统一写进本机历史。
  const persist = useCallback(
    (id: string, messages: UIMessage[]) => {
      if (deleted.current.has(id)) return;
      void save(id, messages);
    },
    [save],
  );

  const title = history.items.find((item) => item.id === session.id)?.title ?? "新对话";

  function startNew() {
    setSession({ id: newConversationId(), messages: [] });
    setDrawerOpen(false);
  }

  async function openConversation(id: string) {
    setDrawerOpen(false);
    if (id === session.id) return;
    const stored = await history.load(id);
    if (stored) setSession({ id: stored.id, messages: stored.messages });
  }

  async function deleteConversation(id: string) {
    deleted.current.add(id);
    await history.remove(id);
    if (id === session.id) startNew();
  }

  const panel = (
    <ConversationPanel
      items={history.items}
      activeId={session.id}
      hasMore={history.hasMore}
      loadingMore={history.loadingMore}
      onNew={startNew}
      onSelect={(id) => void openConversation(id)}
      onRename={(id, next) => void history.rename(id, next)}
      onDelete={(id) => void deleteConversation(id)}
      onLoadMore={history.loadMore}
      onOpenSettings={() => {
        setDrawerOpen(false);
        setSettingsOpen(true);
      }}
    />
  );

  const status = online === undefined ? "检查连接…" : online ? "已连接" : "无法连接";
  const badge = online === undefined ? "processing" : online ? "success" : "error";

  return (
    <div className="shell">
      {wide ? (
        <aside className="sidebar">{panel}</aside>
      ) : (
        <Drawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          placement="left"
          width={290}
          closable={false}
          styles={{ body: { padding: 0 } }}
        >
          {panel}
        </Drawer>
      )}

      <main className="main">
        <header className="topbar">
          {!wide && (
            <Button
              type="text"
              icon={<MenuOutlined />}
              aria-label="会话列表"
              onClick={() => setDrawerOpen(true)}
            />
          )}
          <span className="topbar-title">{title}</span>
          <Badge status={badge} text={status} className="topbar-status" />
          <div className="spacer" />
          <Tooltip title="新对话">
            <Button type="text" aria-label="新对话" icon={<PlusOutlined />} onClick={startNew} />
          </Tooltip>
          <Tooltip title="设置">
            <Button
              type="text"
              aria-label="设置"
              icon={<SettingOutlined />}
              onClick={() => setSettingsOpen(true)}
            />
          </Tooltip>
        </header>

        <ChatView
          key={session.id}
          sessionId={session.id}
          initialMessages={session.messages}
          capabilities={capabilities}
          autoRead={preferences.autoRead}
          onPersist={persist}
        />
      </main>

      {settingsOpen && (
        <SettingsModal
          config={config}
          autoRead={preferences.autoRead}
          hint={
            firstRun
              ? "请输入服务器上后端的地址，例如 http://192.168.1.10:8000"
              : undefined
          }
          onClose={() => setSettingsOpen(false)}
          onSave={(next, autoRead) => {
            setConfig(updateConfig(next));
            setPreferences(updatePreferences({ autoRead }));
            setFirstRun(false);
            setSettingsOpen(false);
          }}
        />
      )}
    </div>
  );
}

export default function App() {
  const dark = useDarkMode();
  return (
    <ConfigProvider
      theme={{
        algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: { colorPrimary: "#2f6fed", borderRadius: 10 },
      }}
    >
      <AntApp className="app-root">
        <Workspace dark={dark} />
      </AntApp>
    </ConfigProvider>
  );
}
