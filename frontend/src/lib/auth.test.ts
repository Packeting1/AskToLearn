import { describe, expect, it } from "vitest";

import {
  fetchAvatars,
  fetchCaptcha,
  fetchMe,
  loginAccount,
  logoutAccount,
  registerAccount,
} from "./auth";

function respond(...init: ConstructorParameters<typeof Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(...init));
  };
  return { request, calls };
}

describe("账号接口", () => {
  it("读取头像列表和图形验证码", async () => {
    const avatars = respond(JSON.stringify({ avatars: ["HumanFace.png", 3, "BeeFace.png"] }));
    expect(await fetchAvatars(avatars.request)).toEqual(["HumanFace.png", "BeeFace.png"]);

    const captcha = respond(
      JSON.stringify({ id: "c1", image: "data:image/png;base64,QQ==", expires_in: 300 }),
    );
    expect(await fetchCaptcha(captcha.request)).toEqual({
      id: "c1",
      image: "data:image/png;base64,QQ==",
      expires_in: 300,
    });
  });

  it("登录发送邮箱密码并解析会话", async () => {
    const { request, calls } = respond(
      JSON.stringify({
        token: "t1",
        user: { email: "a@example.com", nickname: "A", avatar: "HumanFace.png" },
      }),
    );
    const session = await loginAccount("a@example.com", "password123", request);
    expect(session.token).toBe("t1");
    expect(session.user.nickname).toBe("A");
    expect(calls[0].url).toContain("/auth/login");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      email: "a@example.com",
      password: "password123",
    });
  });

  it("注册把字段原样交给后端", async () => {
    const { request, calls } = respond(
      JSON.stringify({
        token: "t2",
        user: { email: "b@example.com", nickname: "B", avatar: "BeeFace.png" },
      }),
    );
    const input = {
      email: "b@example.com",
      password: "password123",
      captcha_id: "c1",
      captcha_code: "AB12",
      nickname: "B",
      avatar: "BeeFace.png",
    };
    await registerAccount(input, request);
    expect(calls[0].url).toContain("/auth/register");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual(input);
  });

  it("失败时抛出后端的中文说明", async () => {
    const { request } = respond(JSON.stringify({ detail: "验证码不正确或已过期" }), {
      status: 422,
    });
    await expect(
      loginAccount("a@example.com", "wrong-pass", request),
    ).rejects.toThrow("验证码不正确或已过期");
  });

  it("me 接口 401 返回 null，网络错误照常抛出", async () => {
    const unauthorized = respond(JSON.stringify({ detail: "请先登录" }), { status: 401 });
    expect(await fetchMe(unauthorized.request)).toBeNull();

    const ok = respond(
      JSON.stringify({ email: "a@example.com", nickname: "A", avatar: "HumanFace.png" }),
    );
    expect((await fetchMe(ok.request))?.email).toBe("a@example.com");

    await expect(fetchMe(() => Promise.reject(new TypeError("offline")))).rejects.toThrow("offline");
  });

  it("退出失败不阻塞本地退出", async () => {
    const { request, calls } = respond(null, { status: 401 });
    await expect(logoutAccount(request)).resolves.toBeUndefined();
    expect(calls[0].url).toContain("/auth/logout");
  });
});
