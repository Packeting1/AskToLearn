import { LockOutlined, MailOutlined, SmileOutlined } from "@ant-design/icons";
import { Alert, Button, Input } from "antd";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";

import {
  type Captcha,
  fetchAvatars,
  fetchCaptcha,
  loginAccount,
  registerAccount,
} from "../lib/auth";
import { backendFetch, backendUrl, getConfig } from "../lib/backend";
import { type StoredSession } from "../lib/session";
import "../styles/auth.css";

interface AuthViewProps {
  onAuthenticated: (session: StoredSession) => void;
}

type Mode = "login" | "register";

const backendRequest = backendFetch(getConfig);

function avatarSrc(name: string): string {
  try {
    return backendUrl(`/avatars/${encodeURIComponent(name)}`);
  } catch {
    return "";
  }
}

function avatarLabel(name: string): string {
  return name.replace(/\.png$/i, "").replace(/Face$/, "") || name;
}

export function AuthView({ onAuthenticated }: AuthViewProps) {
  const [mode, setMode] = useState<Mode>("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [nickname, setNickname] = useState("");
  const [avatar, setAvatar] = useState("");
  const [captchaCode, setCaptchaCode] = useState("");

  const [avatars, setAvatars] = useState<string[]>([]);
  const [avatarsLoading, setAvatarsLoading] = useState(true);
  const [avatarsError, setAvatarsError] = useState<string>();
  const [captcha, setCaptcha] = useState<Captcha>();
  const [captchaLoading, setCaptchaLoading] = useState(false);

  const avatarAbort = useRef<AbortController>(undefined);
  const captchaAbort = useRef<AbortController>(undefined);

  const fetchAvatarList = useCallback(
    (signal: AbortSignal) =>
      fetchAvatars(backendRequest, signal).then(
        (names) => {
          if (signal.aborted) return;
          setAvatars(names);
          setAvatarsError(undefined);
          setAvatar((current) => (names.includes(current) ? current : ""));
        },
        (reason: unknown) => {
          if (signal.aborted) return;
          setAvatarsError(reason instanceof Error ? reason.message : "头像列表加载失败");
        },
      ),
    [],
  );

  useEffect(() => {
    avatarAbort.current?.abort();
    const controller = new AbortController();
    avatarAbort.current = controller;
    void fetchAvatarList(controller.signal).finally(() => {
      if (!controller.signal.aborted) setAvatarsLoading(false);
    });
    return () => controller.abort();
  }, [fetchAvatarList]);

  function reloadAvatars() {
    avatarAbort.current?.abort();
    const controller = new AbortController();
    avatarAbort.current = controller;
    setAvatarsLoading(true);
    setAvatarsError(undefined);
    void fetchAvatarList(controller.signal).finally(() => {
      if (!controller.signal.aborted) setAvatarsLoading(false);
    });
  }

  const loadCaptcha = useCallback(() => {
    captchaAbort.current?.abort();
    const controller = new AbortController();
    captchaAbort.current = controller;
    setCaptchaLoading(true);
    void fetchCaptcha(backendRequest, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setCaptcha(next);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setCaptcha(undefined);
        setError(reason instanceof Error ? reason.message : "验证码加载失败，点一下重试");
      })
      .finally(() => {
        if (!controller.signal.aborted) setCaptchaLoading(false);
      });
  }, []);

  function switchMode(next: Mode) {
    setMode(next);
    setError(undefined);
    setPassword("");
    setConfirm("");
    setCaptchaCode("");
    setCaptcha(undefined);
    if (next === "register") loadCaptcha();
  }

  function validateRegister(): string | undefined {
    if (!email.trim()) return "请填写邮箱";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return "邮箱格式不对";
    if (password.length < 8) return "密码至少 8 位";
    if (password !== confirm) return "两次输入的密码不一样";
    if (!nickname.trim()) return "请填写昵称";
    if (!avatar) return "请选择一个头像";
    if (!captcha) return "验证码还没加载出来，点一下验证码图片重试";
    if (!captchaCode.trim()) return "请填写图形验证码";
    return undefined;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(undefined);

    if (mode === "login") {
      if (!email.trim() || !password) {
        setError("请填写邮箱和密码");
        return;
      }
      setBusy(true);
      try {
        const session = await loginAccount(email.trim(), password, backendRequest);
        onAuthenticated(session);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "登录失败");
      } finally {
        setBusy(false);
      }
      return;
    }

    const problem = validateRegister();
    if (problem) {
      setError(problem);
      return;
    }
    if (!captcha) return;
    setBusy(true);
    try {
      const session = await registerAccount(
        {
          email: email.trim(),
          password,
          captcha_id: captcha.id,
          captcha_code: captchaCode.trim(),
          nickname: nickname.trim(),
          avatar,
        },
        backendRequest,
      );
      onAuthenticated(session);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "注册失败");
      setCaptchaCode("");
      loadCaptcha();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-title">
        <header className="auth-brand">
          <span className="auth-mark" aria-hidden>π</span>
          <div>
            <p className="auth-brand-name">AskToLearn</p>
            <p className="auth-brand-sub">考研 AI 学习助手</p>
          </div>
        </header>

        <div className="auth-heading">
          <h1 id="auth-title">{mode === "login" ? "登录账号" : "创建账号"}</h1>
          {mode === "login" && <p>登录后接着用你的学习记录和对话。</p>}
        </div>

        {error && <Alert className="auth-alert" type="error" showIcon title={error} />}

        <form className="auth-form" onSubmit={(event) => void submit(event)} noValidate>
          <label className="auth-field">
            <span className="auth-label">邮箱</span>
            <Input
              size="large"
              prefix={<MailOutlined aria-hidden />}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={busy}
            />
          </label>

          <label className="auth-field">
            <span className="auth-label">密码</span>
            <Input.Password
              size="large"
              prefix={<LockOutlined aria-hidden />}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={mode === "register" ? "至少 8 位" : "输入密码"}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              disabled={busy}
            />
          </label>

          {mode === "register" && (
            <>
              <label className="auth-field">
                <span className="auth-label">确认密码</span>
                <Input.Password
                  size="large"
                  prefix={<LockOutlined aria-hidden />}
                  value={confirm}
                  onChange={(event) => setConfirm(event.target.value)}
                  placeholder="再输入一遍密码"
                  autoComplete="new-password"
                  disabled={busy}
                />
              </label>

              <label className="auth-field">
                <span className="auth-label">昵称</span>
                <Input
                  size="large"
                  prefix={<SmileOutlined aria-hidden />}
                  value={nickname}
                  onChange={(event) => setNickname(event.target.value)}
                  placeholder="想让我怎么称呼你"
                  maxLength={24}
                  autoComplete="nickname"
                  disabled={busy}
                />
              </label>

              <div className="auth-field">
                <span className="auth-label" id="auth-avatar-label">选择头像</span>
                {avatarsError ? (
                  <div className="auth-inline-error" role="alert">
                    <span>{avatarsError}</span>
                    <Button type="link" size="small" onClick={reloadAvatars}>重试</Button>
                  </div>
                ) : avatars.length === 0 ? (
                  <p className="auth-hint">{avatarsLoading ? "正在加载头像…" : "后端没有可用头像"}</p>
                ) : (
                  <div className="auth-avatar-grid" role="radiogroup" aria-labelledby="auth-avatar-label">
                    {avatars.map((name) => (
                      <button
                        key={name}
                        type="button"
                        role="radio"
                        aria-checked={avatar === name}
                        aria-label={avatarLabel(name)}
                        title={avatarLabel(name)}
                        className={avatar === name ? "auth-avatar-option is-picked" : "auth-avatar-option"}
                        onClick={() => setAvatar(name)}
                        disabled={busy}
                      >
                        <img src={avatarSrc(name)} alt="" width={44} height={44} draggable={false} />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="auth-field">
                <span className="auth-label">图形验证码</span>
                <div className="auth-captcha-row">
                  <Input
                    size="large"
                    value={captchaCode}
                    onChange={(event) => setCaptchaCode(event.target.value)}
                    placeholder="输入右侧 4 位字符"
                    maxLength={8}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    disabled={busy}
                    aria-label="图形验证码"
                  />
                  <button
                    type="button"
                    className="auth-captcha-button"
                    onClick={() => loadCaptcha()}
                    aria-label="刷新图形验证码"
                    disabled={captchaLoading}
                  >
                    {captcha ? (
                      <img src={captcha.image} alt="图形验证码，点击换一张" draggable={false} />
                    ) : (
                      <span>{captchaLoading ? "加载中…" : "点击重试"}</span>
                    )}
                  </button>
                </div>
                <span className="auth-hint">看不清可以点图片换一张，验证码 5 分钟内有效。</span>
              </div>
            </>
          )}

          <Button type="primary" htmlType="submit" size="large" block loading={busy}>
            {mode === "login" ? "登录" : "注册并登录"}
          </Button>
        </form>

        <p className="auth-switch">
          {mode === "login" ? "还没有账号？" : "已经有账号了？"}
          <button
            type="button"
            className="auth-link"
            onClick={() => switchMode(mode === "login" ? "register" : "login")}
            disabled={busy}
          >
            {mode === "login" ? "注册一个" : "直接登录"}
          </button>
        </p>
      </section>
    </main>
  );
}
