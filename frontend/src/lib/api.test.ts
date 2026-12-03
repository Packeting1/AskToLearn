import { describe, expect, it } from "vitest";

import {
  NO_CAPABILITIES,
  boardGlance,
  fetchAssist,
  fetchCapabilities,
  synthesize,
  transcribe,
} from "./api";

function respond(init: ConstructorParameters<typeof Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const request = (input: RequestInfo | URL, requestInit?: RequestInit) => {
    calls.push({ url: String(input), init: requestInit });
    return Promise.resolve(new Response(...init));
  };
  return { request, calls };
}

describe("fetchCapabilities", () => {
  it("读取后端启用的功能", async () => {
    const { request } = respond([
      JSON.stringify({
        vision: true,
        stt: false,
        tts: true,
        thinking: true,
        quiz: true,
        visual: false,
        board_view: true,
        ask_student: true,
        learning: true,
        board_glance: true,
        bank: true,
        embedding: true,
        suggest: true,
        assist: true,
      }),
    ]);
    expect(await fetchCapabilities(request)).toEqual({
      vision: true,
      stt: false,
      tts: true,
      thinking: true,
      quiz: true,
      visual: false,
      boardView: true,
      askStudent: true,
      learning: true,
      boardGlance: true,
      bank: true,
      embedding: true,
      suggest: true,
      assist: true,
    });
  });

  it("后端返回错误或不可达时视为没有任何功能", async () => {
    const unauthorized = respond(["{}", { status: 401 }]);
    expect(await fetchCapabilities(unauthorized.request)).toEqual(NO_CAPABILITIES);

    const down = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await fetchCapabilities(down)).toEqual(NO_CAPABILITIES);
  });

  it("字段缺失或类型不对时按不支持处理", async () => {
    const { request } = respond([JSON.stringify({ vision: "yes" })]);
    expect(await fetchCapabilities(request)).toEqual(NO_CAPABILITIES);
  });
});

describe("boardGlance", () => {
  const image = "data:image/png;base64,QQ==";

  it("发送图片、问题和最近的对话，返回去掉空白的提示", async () => {
    const { request, calls } = respond([JSON.stringify({ note: " 第二步符号错了 " })]);
    expect(await boardGlance(image, "题目", "学生：题目\nAI：解答", request)).toBe("第二步符号错了");
    expect(calls[0].url).toContain("/board/glance");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      image,
      question: "题目",
      context: "学生：题目\nAI：解答",
    });
  });

  it("没有对话上下文时不带 context 字段", async () => {
    const { request, calls } = respond([JSON.stringify({ note: null })]);
    expect(await boardGlance(image, "题目", undefined, request)).toBeNull();
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ image, question: "题目" });
  });

  it("note 为 null 返回 null", async () => {
    const { request } = respond([JSON.stringify({ note: null })]);
    expect(await boardGlance(image, undefined, undefined, request)).toBeNull();
  });

  it("429 抛错，交给调用方吞掉", async () => {
    const { request } = respond([JSON.stringify({ detail: "太快了" }), { status: 429 }]);
    await expect(boardGlance(image, undefined, undefined, request)).rejects.toThrow("太快了");
  });
});

describe("fetchAssist", () => {
  it("发送提示请求并返回去掉空白的提示", async () => {
    const { request, calls } = respond([JSON.stringify({ hint: " 先想导数的定义 " })]);
    const hint = await fetchAssist(
      { trigger: "hint_request", level: 2, question: "求导", concept: "导数" },
      request,
    );
    expect(hint).toBe("先想导数的定义");
    expect(calls[0].url).toContain("/assist");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      trigger: "hint_request",
      level: 2,
      question: "求导",
      concept: "导数",
    });
  });

  it("hint 为 null 或空串时返回 null", async () => {
    const empty = respond([JSON.stringify({ hint: null })]);
    expect(await fetchAssist({ trigger: "stuck_question" }, empty.request)).toBeNull();
    const blank = respond([JSON.stringify({ hint: "   " })]);
    expect(await fetchAssist({ trigger: "stuck_question" }, blank.request)).toBeNull();
  });

  it("HTTP 错误交给调用方忽略", async () => {
    const { request } = respond([JSON.stringify({ detail: "太快了" }), { status: 429 }]);
    await expect(fetchAssist({ trigger: "hint_request" }, request)).rejects.toThrow("太快了");
  });
});

describe("transcribe", () => {
  it("直接以音频内容作为请求体上传，返回识别文字", async () => {
    const { request, calls } = respond([JSON.stringify({ text: "极限是什么" })]);
    const wav = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/wav" });

    expect(await transcribe(wav, request)).toBe("极限是什么");
    expect(calls[0].url).toBe("/stt");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.body).toBe(wav);
    expect(new Headers(calls[0].init?.headers).get("Content-Type")).toBe("audio/wav");
  });

  it("把后端给出的错误原因带给用户", async () => {
    const { request } = respond([
      JSON.stringify({ detail: "无法连接语音识别服务" }),
      { status: 502 },
    ]);
    await expect(transcribe(new Blob(["x"]), request)).rejects.toThrow("无法连接语音识别服务");
  });

  it("错误响应不是预期格式时给出通用提示", async () => {
    const { request } = respond(["gateway down", { status: 503 }]);
    await expect(transcribe(new Blob(["x"]), request)).rejects.toThrow("HTTP 503");
  });
});

describe("synthesize", () => {
  it("发送文本并返回音频字节流", async () => {
    const { request, calls } = respond([new Uint8Array([9, 9]), { headers: { "Content-Type": "audio/wav" } }]);

    const audio = await synthesize("你好", undefined, request);

    expect(new Uint8Array(await new Response(audio).arrayBuffer())).toEqual(new Uint8Array([9, 9]));
    expect(calls[0].url).toBe("/tts");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ text: "你好" });
  });

  it("后端没有配置朗读服务时抛出后端的提示", async () => {
    const { request } = respond([
      JSON.stringify({ detail: "后端没有配置语音合成服务" }),
      { status: 501 },
    ]);
    await expect(synthesize("你好", undefined, request)).rejects.toThrow("没有配置语音合成服务");
  });
});
