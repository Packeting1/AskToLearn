import { Form, Input, Modal, Switch, Typography } from "antd";

import type { BackendConfig } from "../lib/backend";

interface SettingsValues {
  baseUrl: string;
  token: string;
  autoRead: boolean;
}

interface SettingsModalProps {
  config: BackendConfig;
  autoRead: boolean;
  hint?: string;
  onSave: (config: BackendConfig, autoRead: boolean) => void;
  onClose: () => void;
}

export function SettingsModal({ config, autoRead, hint, onSave, onClose }: SettingsModalProps) {
  const [form] = Form.useForm<SettingsValues>();

  return (
    <Modal
      open
      title="设置"
      okText="保存"
      cancelText="取消"
      onOk={() => form.submit()}
      onCancel={onClose}
    >
      <Form<SettingsValues>
        form={form}
        layout="vertical"
        initialValues={{ baseUrl: config.baseUrl, token: config.token, autoRead }}
        onFinish={(values) => onSave({ baseUrl: values.baseUrl, token: values.token }, values.autoRead)}
      >
        <Form.Item
          name="baseUrl"
          label="后端地址"
          extra={hint ?? "例如 https://yoswitassistant.mob-mob.com 或 http://192.168.1.10:8000"}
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

        <Form.Item
          name="autoRead"
          label="回答生成完后自动朗读"
          valuePropName="checked"
          extra={
            <Typography.Text type="secondary">
              需要后端开启朗读；桌面端可直接播放，iPad 上首次可能要先点一次朗读授权。
            </Typography.Text>
          }
        >
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
