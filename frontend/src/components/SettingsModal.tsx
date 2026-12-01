import {
  ApiOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  LinkOutlined,
  SoundOutlined,
  SkinOutlined,
} from "@ant-design/icons";
import {
  Alert,
  App as AntApp,
  Button,
  Form,
  Input,
  Menu,
  Modal,
  Segmented,
  Slider,
  Switch,
} from "antd";
import { type ReactNode, useState } from "react";

import { fetchCapabilities } from "../lib/api";
import {
  type BackendConfig,
  backendFetch,
  checkHealth,
  normalizeBaseUrl,
} from "../lib/backend";
import {
  type FontSize,
  type Preferences,
  type SendShortcut,
  SPEECH_RATE_MAX,
  SPEECH_RATE_MIN,
  type ThemeMode,
} from "../lib/prefs";

interface SettingsValues {
  baseUrl: string;
  token: string;
  autoRead: boolean;
  theme: ThemeMode;
  fontSize: FontSize;
  sendShortcut: SendShortcut;
  speechRate: number;
  showThinking: boolean;
}

interface SettingsModalProps {
  config: BackendConfig;
  preferences: Preferences;
  hint?: string;
  /** 本机是否已经有历史会话，决定"清空"按钮是否可点。 */
  hasHistory: boolean;
  onSave: (config: BackendConfig, preferences: Preferences) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

interface TestResult {
  ok: boolean;
  text: string;
}

type Section = "connection" | "appearance" | "reading" | "data";

const SECTIONS = [
  { key: "connection", icon: <LinkOutlined />, label: "连接" },
  { key: "appearance", icon: <SkinOutlined />, label: "界面" },
  { key: "reading", icon: <SoundOutlined />, label: "朗读与思考" },
  { key: "data", icon: <DatabaseOutlined />, label: "本机数据" },
] satisfies { key: Section; icon: ReactNode; label: string }[];

export function SettingsModal({
  config,
  preferences,
  hint,
  hasHistory,
  onSave,
  onClearHistory,
  onClose,
}: SettingsModalProps) {
  const [form] = Form.useForm<SettingsValues>();
  const { modal } = AntApp.useApp();
  const [section, setSection] = useState<Section>("connection");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<TestResult>();

  async function testConnection() {
    const { baseUrl, token } = form.getFieldsValue(["baseUrl", "token"]);
    if (!baseUrl?.trim()) {
      setResult({ ok: false, text: "先填写后端地址" });
      return;
    }
    const target: BackendConfig = { baseUrl: normalizeBaseUrl(baseUrl), token: (token ?? "").trim() };
    setTesting(true);
    setResult(undefined);
    try {
      const healthy = await checkHealth(target);
      if (!healthy) {
        setResult({ ok: false, text: "连不上这个地址，检查地址、网络和后端是否在运行" });
        return;
      }
      const capabilities = await fetchCapabilities(backendFetch(() => target));
      const features = [
        capabilities.vision ? "图片提问" : undefined,
        capabilities.stt ? "语音输入" : undefined,
        capabilities.tts ? "朗读" : undefined,
      ].filter((item) => item !== undefined);
      setResult({
        ok: true,
        text:
          features.length > 0
            ? `连接成功，后端支持：${features.join("、")}`
            : "连接成功，但后端没有启用图片、语音输入和朗读",
      });
    } finally {
      setTesting(false);
    }
  }

  function askClearHistory() {
    modal.confirm({
      title: "清空本机所有会话？",
      content: "只删除这台设备上保存的会话记录，后端和别的设备不受影响，删除后无法恢复。",
      okText: "清空",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: () => {
        onClearHistory();
        onClose();
      },
    });
  }

  // 所有分类的表单项一直挂载，只是隐藏，这样切换分类不会丢掉没保存的修改。
  const pane = (key: Section) => ({ hidden: section !== key });

  return (
    <Modal
      open
      title="设置"
      width={720}
      okText="保存"
      cancelText="取消"
      onOk={() => form.submit()}
      onCancel={onClose}
    >
      <div className="settings">
        <Menu
          className="settings-nav"
          mode="inline"
          selectedKeys={[section]}
          items={SECTIONS}
          onClick={({ key }) => setSection(key as Section)}
        />

        <Form<SettingsValues>
          className="settings-body"
          form={form}
          layout="vertical"
          initialValues={{ ...preferences, baseUrl: config.baseUrl, token: config.token }}
          // 必填项在“连接”里，校验失败时要切回去，不然用户看不到错误。
          onFinishFailed={() => setSection("connection")}
          onFinish={(values) =>
            onSave(
              { baseUrl: values.baseUrl, token: values.token },
              {
                // 表单里没有的偏好（如思考强度）保持原样。
                ...preferences,
                autoRead: values.autoRead,
                theme: values.theme,
                fontSize: values.fontSize,
                sendShortcut: values.sendShortcut,
                speechRate: values.speechRate,
                showThinking: values.showThinking,
              },
            )
          }
        >
          <div {...pane("connection")}>
            <Form.Item
              name="baseUrl"
              label="后端地址"
              extra={hint ?? "例如 https://asktolearn.example.com 或 http://192.168.1.10:8000"}
              rules={[{ required: true, message: "请填写后端地址" }]}
            >
              <Input placeholder="http://127.0.0.1:8000" spellCheck={false} autoComplete="off" />
            </Form.Item>

            <Form.Item
              name="token"
              label="访问令牌"
              extra="后端设置了访问令牌时填写，留空表示不需要。"
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>

            <Form.Item>
              <Button icon={<ApiOutlined />} loading={testing} onClick={() => void testConnection()}>
                测试连接
              </Button>
              {result && (
                <Alert
                  className="settings-result"
                  type={result.ok ? "success" : "error"}
                  showIcon
                  title={result.text}
                />
              )}
            </Form.Item>
          </div>

          <div {...pane("appearance")}>
            <Form.Item name="theme" label="主题">
              <Segmented
                block
                options={[
                  { label: "跟随系统", value: "system" },
                  { label: "浅色", value: "light" },
                  { label: "深色", value: "dark" },
                ]}
              />
            </Form.Item>

            <Form.Item name="fontSize" label="正文字号">
              <Segmented
                block
                options={[
                  { label: "小", value: "small" },
                  { label: "中", value: "medium" },
                  { label: "大", value: "large" },
                ]}
              />
            </Form.Item>

            <Form.Item
              name="sendShortcut"
              label="发送快捷键"
              extra="选 Ctrl+Enter 时，直接按 Enter 是换行。"
            >
              <Segmented
                block
                options={[
                  { label: "Enter 发送", value: "enter" },
                  { label: "Ctrl+Enter 发送", value: "ctrl" },
                ]}
              />
            </Form.Item>
          </div>

          <div {...pane("reading")}>
            <Form.Item
              name="autoRead"
              label="边生成边朗读回答"
              valuePropName="checked"
              extra="需要后端开启朗读；iPad 上首次可能要先点一次朗读授权。"
            >
              <Switch />
            </Form.Item>

            <Form.Item name="speechRate" label="朗读语速" extra="本地变速播放，不改后端配置。">
              <Slider
                min={SPEECH_RATE_MIN}
                max={SPEECH_RATE_MAX}
                step={0.05}
                marks={{ 0.5: "0.5x", 1: "1x", 1.5: "1.5x", 2: "2x" }}
                tooltip={{ formatter: (value) => `${value}x` }}
              />
            </Form.Item>

            <Form.Item name="showThinking" label="显示思考过程" valuePropName="checked">
              <Switch />
            </Form.Item>
          </div>

          <div {...pane("data")}>
            <Form.Item label="历史会话" extra="会话只保存在这台设备上；清空后无法恢复。">
              <Button
                danger
                icon={<DeleteOutlined />}
                disabled={!hasHistory}
                onClick={askClearHistory}
              >
                清空全部会话
              </Button>
            </Form.Item>
          </div>
        </Form>
      </div>
    </Modal>
  );
}
