import { useState } from "react";

import type { BackendConfig } from "../lib/backend";

interface SettingsProps {
  config: BackendConfig;
  hint?: string;
  onSave: (config: BackendConfig) => void;
  onClose: () => void;
}

export function Settings({ config, hint, onSave, onClose }: SettingsProps) {
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [token, setToken] = useState(config.token);

  return (
    <div className="overlay" role="presentation" onClick={onClose}>
      <form
        className="dialog"
        aria-label="连接设置"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ baseUrl, token });
        }}
      >
        <h2>连接设置</h2>
        {hint && <p className="dialog-hint">{hint}</p>}
        <label>
          后端地址
          <input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder="http://127.0.0.1:8000"
            spellCheck={false}
          />
        </label>
        <label>
          访问令牌（后端设置了令牌时填写）
          <input
            type="password"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            autoComplete="off"
          />
        </label>
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button type="submit">保存</button>
        </div>
      </form>
    </div>
  );
}
