import { useCallback, useEffect, useRef, useState } from "react";

import { synthesize } from "../lib/api";
import { SentencePlayer } from "../lib/player";
import { splitSentences, toSpeakable } from "../lib/speech";

export interface SpeakerState {
  /** 正在朗读（或等待合成）的消息 id。 */
  id: string;
  phase: "loading" | "playing";
}

export function useSpeaker(onError: (message: string) => void) {
  const playerRef = useRef<SentencePlayer | null>(null);
  const runRef = useRef(0);
  const [state, setState] = useState<SpeakerState | null>(null);

  useEffect(() => () => playerRef.current?.stop(), []);

  const ensurePlayer = useCallback((): SentencePlayer => {
    playerRef.current ??= new SentencePlayer((text, signal) => synthesize(text, signal));
    return playerRef.current;
  }, []);

  /** 在用户手势（点击发送、按键）里提前解锁播放器，自动朗读时才不会被浏览器拦截。 */
  const prime = useCallback(() => {
    ensurePlayer().prime();
  }, [ensurePlayer]);

  const stop = useCallback(() => {
    runRef.current += 1;
    playerRef.current?.stop();
    setState(null);
  }, []);

  const speak = useCallback(
    (id: string, markdown: string) => {
      const sentences = splitSentences(toSpeakable(markdown));
      if (sentences.length === 0) {
        onError("这条回答里没有可以朗读的文字");
        return;
      }
      // play() 必须在点击的同步流程里调用（iPad 对自动播放的限制），所以播放器和计数都在这里同步创建。
      const player = ensurePlayer();
      const run = ++runRef.current;
      setState({ id, phase: "loading" });
      player
        .play(sentences, () => {
          if (runRef.current === run) setState({ id, phase: "playing" });
        })
        .catch((error: unknown) => {
          if (runRef.current === run) onError(error instanceof Error ? error.message : "朗读失败");
        })
        .finally(() => {
          if (runRef.current === run) setState(null);
        });
    },
    [ensurePlayer, onError],
  );

  return { state, speak, stop, prime };
}
