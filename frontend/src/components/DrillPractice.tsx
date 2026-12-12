import { BulbOutlined, RightOutlined } from "@ant-design/icons";
import { Alert, Button, Input } from "antd";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { clearSubmittedDrafts, useDrillDraft } from "../hooks/useDrillDraft";
import {
  CONFIDENCE, type Confidence, type Drill, type DrillRound, type DrillSeed, recentDrills,
  reflectionQuestion, removeDrill, resultLabel, sendDrill,
} from "../lib/drills";
import { DrillPlan } from "./DrillPlan";
import { DeleteButton } from "./LearningControls";
import { LoadingBlock } from "./Loading";
import { Markdown } from "./Markdown";
import "../styles/drill.css";

interface PracticeProps {
  seed: DrillSeed;
  onChanged: () => void;
  onExcerptUsed: (topic: string) => void;
  onBack: () => void;
  onChat: (topic: string) => void;
}

function Evidence({ round, index, expand }: { round: DrillRound; index: number; expand: boolean }) {
  const attempt = round.attempt;
  if (!attempt || !round.feedback || round.answer === undefined) return null;
  return (
    <section className="drill-evidence">
      <h3>{index === 0 ? "回忆题" : "迁移题"} · {resultLabel(round)}</h3>
      <small>{attempt.confidence && `自评 ${CONFIDENCE[attempt.confidence]} · `}{Math.round(attempt.elapsed_ms / 1000)} 秒 · 提示 {attempt.level} 次 · 改答 {attempt.changes} 次</small>
      <Markdown final>{`${round.feedback.pattern === "证据不足" ? "" : `${round.feedback.pattern} · `}${round.feedback.feedback}`}</Markdown>
      <details open={expand}>
        <summary>查看题目与解析</summary>
        <Markdown final>{round.question}</Markdown>
        <Markdown final>{`我选了 ${round.options[attempt.choice]}\n\n正确选项为 ${round.options[round.answer]}`}</Markdown>
        {round.reasoning && <p>我的思路 · {round.reasoning}</p>}
        <Markdown final>{round.explanation ?? ""}</Markdown>
      </details>
    </section>
  );
}

interface RoundProps {
  drill: Drill;
  busy: boolean;
  allowSelfReview: boolean;
  offline: boolean;
  submit: (route: string, body: unknown) => void;
}

function Question({ drill, busy, submit, allowSelfReview, offline }: RoundProps) {
  const number = drill.rounds.length;
  const round = drill.rounds[number - 1];
  const path = `/${drill.id}/${number}`;
  const { draft, setDraft, reason, editReason, elapsed } = useDrillDraft(path, round.options.length, !round.attempt && !busy);
  const { choice, changes, level, confidence } = draft;
  return (
    <section className="drill-question">
      <small>第 {number} / 2 题 · {number === 1 ? "主动回忆" : "换个情境"} · 自编</small>
      <Markdown final>{round.question}</Markdown>
      {round.attempt ? (
        <>
          <Markdown final>{`你选了 ${round.options[round.attempt.choice]}`}</Markdown>
          <strong>{reflectionQuestion(round)}</strong>
          <Input.TextArea value={reason} disabled={busy} maxLength={600} aria-label="我的解题思路"
            autoSize={{ minRows: 2, maxRows: 6 }} placeholder="写出关键一步，AI 会根据这一步反馈。也可以留空。"
            onChange={(event) => editReason(event.target.value)} />
          {(!offline || drill.demo) && <Button type="primary" disabled={busy} onClick={() => submit(`${path}/reflect`, { reasoning: reason })}>
            {number === 1 ? "看反馈，练迁移" : "查看学习报告"}
          </Button>}
          {allowSelfReview && !drill.demo && <section className="drill-hint">
            <p>{offline ? "当前使用离线模型，可暂停等 AI 恢复。" : "可以重试，也可以直接看解析。"}选择结束会保存思路，{number === 1 ? "不再出第二题" : "跳过 AI 总结"}。</p>
            <Button disabled={busy} onClick={() => submit(`${path}/finish`, { reasoning: reason })}>结束并看解析</Button>
          </section>}
        </>
      ) : (
        <>
          <div className="drill-options" role="group" aria-label="单选题">
            {round.options.map((option, i) => (
              <button type="button" key={i} disabled={busy} aria-pressed={choice === i} onClick={() => {
                const changed = choice !== undefined && choice !== i;
                setDraft({ ...draft, choice: i, changes: changed ? Math.min(10000, changes + 1) : changes,
                  confidence: changed ? undefined : confidence });
              }}>
                <b>{"ABCDE"[i]}</b><Markdown final>{option}</Markdown>
              </button>
            ))}
          </div>
          {round.hints.slice(0, level).map((hint, i) => (
            <div className="drill-hint" key={i}><Markdown final>{hint}</Markdown></div>
          ))}
          <div className="drill-confidence" role="group" aria-label="作答把握度（选填）">
            <small>有多大把握？选填</small>
            {(Object.keys(CONFIDENCE) as Confidence[]).map((value) => (
              <button type="button" key={value} aria-pressed={confidence === value} disabled={busy}
                onClick={() => setDraft({ ...draft, confidence: confidence === value ? undefined : value })}>
                {CONFIDENCE[value]}
              </button>
            ))}
          </div>
          <div className="drill-actions">
            {level < 2 && <Button type="text" disabled={busy} icon={<BulbOutlined />} onClick={() => {
              setDraft({ ...draft, level: level + 1 });
            }}>{level ? "再具体一点" : "给我提示"}</Button>}
            <Button type="primary" disabled={busy || choice === undefined} onClick={() => submit(`${path}/answer`, {
              choice, changes, level, confidence, elapsed_ms: Math.round(elapsed()),
            })}>提交答案</Button>
          </div>
        </>
      )}
    </section>
  );
}

export function DrillPractice({ seed, onChanged, onBack, onChat, onExcerptUsed }: PracticeProps) {
  const [topic, setTopic] = useState(seed.topic?.slice(0, 30) ?? "");
  const [more, setMore] = useState(false);
  const [items, setItems] = useState<Drill[]>();
  const [offline, setOffline] = useState(false);
  const [current, setCurrent] = useState<Drill>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const controller = useRef<AbortController>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    if (current) clearSubmittedDrafts(current);
    if (heading.current) {
      heading.current.focus({ preventScroll: true });
      const body = heading.current.closest(".study-panel-body");
      if (body) body.scrollTop = 0;
    }
  }, [current]);

  useEffect(() => {
    const request = new AbortController();
    void recentDrills(request.signal, 0, seed.resumeId).then((result) => {
      if (request.signal.aborted) return;
      if (seed.resumeId) {
        const resumed = result.items.find((d) => d.id === seed.resumeId);
        if (resumed) setCurrent(resumed);
        else setError("这次练习已不在列表中，请从其他记录继续。");
      }
      setItems(result.items);
      setMore(result.has_more);
      setOffline(result.offline);
    }).catch(() => {
      if (!request.signal.aborted) setError("暂时无法读取短练记录，请检查连接或更新后端。");
    });
    return () => { request.abort(); controller.current?.abort(); };
  }, [revision, seed.resumeId]);

  async function loadMore() {
    if (controller.current || !items) return;
    const request = new AbortController();
    controller.current = request;
    setBusy("正在读取更早的记录");
    setError("");
    try {
      const result = await recentDrills(request.signal, items.length, seed.resumeId);
      setMore(result.has_more);
      setItems((list = []) => [...list, ...result.items.filter((d) => !list.some((old) => old.id === d.id))]);
    } catch {
      if (!request.signal.aborted) setError("未能读取更早的记录，请重试");
    } finally {
      controller.current = undefined;
      setBusy("");
    }
  }

  async function submit(route: string, body: unknown) {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setError("");
    setBusy(route.endsWith("finish") ? "正在保存自主复盘" : route.endsWith("answer") ? "正在保存作答" : route ? "正在分析你的思路" : "正在准备回忆题");
    try {
      const drill = await sendDrill(route, body, request.signal);
      if (request.signal.aborted) return;
      setCurrent(drill);
      if (!route && seed.excerpt && !drill.demo) {
        setTopic(drill.topic);
        onExcerptUsed(drill.topic);
      }
      setItems((list) => [drill, ...(list ?? []).filter((d) => d.id !== drill.id)]);
      if (route.endsWith("answer") && !drill.demo) onChanged();
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "未能完成，请重试");
    } finally {
      controller.current = undefined;
      setBusy("");
    }
  }

  const active = current && !current.next_step;
  const history = (items ?? []).filter((d) => !d.next_step);
  const reports = (items ?? []).filter((d) => d.next_step);
  function rows(list: Drill[], title: string) {
    if (!list.length) return null;
    return <section className="drill-history">
      <h3>{title}</h3>
      {list.map((d) => <div key={d.id}>
        <button type="button" disabled={!!busy} onClick={() => { setCurrent(d); setError(""); }}>
          <span>{d.demo && "示例 · "}{d.topic}
            <small>{new Date(d.started).toLocaleDateString()} · {d.next_step || `第 ${d.rounds.length} 题${d.rounds[d.rounds.length - 1]?.attempt ? " · 待复盘" : " · 待作答"}`}</small>
          </span><RightOutlined />
        </button>
        <DeleteButton label={`删除短练 ${d.topic}`} title="移除短练和报告？作答记录和错题会保留。"
          onConfirm={() => void removeDrill(d.id).then(() => {
            clearSubmittedDrafts(d, true);
            setItems((all) => all?.filter((x) => x.id !== d.id));
          })
            .catch(() => setError("未能删除短练，请重试"))} />
      </div>)}
    </section>;
  }

  return <div className="drill">
    <div className="drill-actions">
      <h2 tabIndex={-1} ref={heading}>{current ? active ? current.topic : "学习报告" : "AI 短练"}</h2>
      <Button type="text" disabled={!!busy} onClick={() => {
        if (!current) onBack();
        else { setCurrent(undefined); setError(""); }
      }}>{current ? active ? "暂停练习" : "返回短练" : "返回学情"}</Button>
    </div>
    {current ? <>
      <small>{!active && `${current.topic} · `}{current.demo ? "离线示例 · 固定反馈，不计入学情" : current.source}</small>
      {current.rounds.map((round, i) => <Evidence round={round} index={i} key={i}
        expand={!!current.self_review && i === current.rounds.length - 1} />)}
      {active ? <Question drill={current} key={`${current.id}/${current.version}`} busy={!!busy} submit={submit}
        offline={offline} allowSelfReview={offline || !!error} /> : (
        <section className="drill-hint drill-next">
          <h3>下一次</h3>
          <Markdown final>{current.next_step}</Markdown>
          {!current.demo && <DrillPlan key={current.id} report={current} onChanged={onChanged} />}
          {!current.demo && !offline && <Button disabled={!!busy} onClick={() => void submit("", {
            topic: current.topic, source: "根据上次作答再练",
          })}>换题再练这个考点</Button>}
        </section>
      )}
    </> : <>
      {!items && !error && <LoadingBlock label="正在读取短练记录" />}
      {items && <>
        {rows(history, "继续练习")}
        <section className="drill-start">
          <h3>回忆一道，再换个情境练一次</h3>
          {offline ? <>
            <p>当前使用离线模型。试练「百分比变化」可体验完整流程，成绩不计入学情。连接 AI 后可按考点和摘录出题。</p>
            <Button type="primary" disabled={!!busy} onClick={() => void submit("", { demo: true })}>试用示例短练</Button>
          </> : <>
            {seed.excerpt ? <>
              <strong>{seed.source}</strong><blockquote>{seed.excerpt}</blockquote>
              <small>开始后仅将选段和来源交给 AI 出题。练习结束后，学习库移除选段，保留题目、思路和报告。</small>
            </> : <>
              {seed.source && topic === seed.topic && <small>{seed.source}</small>}
              <Input maxLength={30} disabled={!!busy} aria-label="短练考点" placeholder="输入一个考点，如洛必达法则"
                value={topic} onChange={(event) => setTopic(event.target.value)} />
            </>}
            <Button type="primary" disabled={!!busy || !(topic.trim() || seed.excerpt)} onClick={() => void submit("", {
              topic: topic.trim(), excerpt: seed.excerpt, source: seed.excerpt || topic === seed.topic ? seed.source : "自选考点",
            })}>开始两题短练</Button>
          </>}
        </section>
        {rows(reports, "最近报告")}
        {more && <Button disabled={!!busy} onClick={() => void loadMore()}>查看更早的记录</Button>}
      </>}
      {(!seed.excerpt || (!items && error)) && <Button type="link" disabled={!!busy} onClick={() => onChat(topic.trim())}>
        {seed.excerpt ? "将摘录发送到对话出题" : "在对话里逐个复习"}
      </Button>}
    </>}
    {busy && <LoadingBlock label={busy} />}
    {error && <Alert type="error" title={error} action={!items && <Button onClick={() => {
      setError(""); setRevision(revision + 1);
    }}>重试</Button>} />}
  </div>;
}
