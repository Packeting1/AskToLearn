import { useCallback, useEffect, useRef, useState } from "react";

import { synthesize } from "../lib/api";
import { SentencePlayer } from "../lib/player";
import { SpeechStream } from "../lib/speechStream";

export interface SpeakerState {
  /** 正在朗读（或等待合成）的消息 id。 */
  id: string;
  phase: "loading" | "playing";
}

/**
 * 朗读一段回答。回答还在生成时用 `begin` → `push` → `end` 边生成边读：
 * 每凑够一句就送去合成，第一句不用等整段写完。
 */
export function useSpeaker(onError: (message: string) => void) {
  const playerRef = useRef<SentencePlayer | null>(null);
  const streamRef = useRef<SpeechStream | null>(null);
  const runRef = useRef(0);
  const [state, setState] = useState<SpeakerState | null>(null);

  useEffect(() => () => playerRef.current?.close(), []);

  const ensurePlayer = useCallback((): SentencePlayer => {
    playerRef.current ??= new SentencePlayer((text, signal) => synthesize(text, signal));
    return playerRef.current;
  }, []);

  /** 在用户手势（点击发送、按键）里提前解锁播放器，自动朗读时才不会被浏览器拦截。 */
  const prime = useCallback(() => {
    ensurePlayer().prime();
  }, [ensurePlayer]);

  /** 本地变速，1 为原速。 */
  const setRate = useCallback(
    (rate: number) => {
      ensurePlayer().setRate(rate);
    },
    [ensurePlayer],
  );

  const stop = useCallback(() => {
    runRef.current += 1;
    streamRef.current = null;
    playerRef.current?.stop();
    setState(null);
  }, []);

  /** 开始一轮朗读；之后用 push 追加文字、end 收尾。 */
  const begin = useCallback(
    (id: string) => {
      const player = ensurePlayer();
      const run = ++runRef.current;
      streamRef.current = new SpeechStream();
      setState({ id, phase: "loading" });
      player.begin(() => {
        if (runRef.current === run) setState({ id, phase: "playing" });
      });
    },
    [ensurePlayer],
  );

  /** 追加新生成的文字；够一句就送去合成。 */
  const push = useCallback((delta: string) => {
    const stream = streamRef.current;
    if (!stream) return;
    const sentences = stream.push(delta);
    if (sentences.length > 0) playerRef.current?.enqueue(sentences);
  }, []);

  /** 没有更多文字了：剩下的照读，播完清空状态。 */
  const end = useCallback(() => {
    const stream = streamRef.current;
    const player = playerRef.current;
    const run = runRef.current;
    streamRef.current = null;
    if (!stream || !player) return;
    player.enqueue(stream.flush());
    void player
      .finish()
      .catch((error: unknown) => {
        if (runRef.current === run) onError(error instanceof Error ? error.message : "朗读失败");
      })
      .finally(() => {
        if (runRef.current === run) setState(null);
      });
  }, [onError]);

  /** 整段朗读（已经生成完的回答）。 */
  const speak = useCallback(
    (id: string, markdown: string) => {
      begin(id);
      push(markdown);
      end();
    },
    [begin, push, end],
  );

  return { state, speak, begin, push, end, stop, prime, setRate };
}
