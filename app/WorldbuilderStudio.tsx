"use client";

import { useEffect, useMemo, useState } from "react";
import { partialJsonString, readAgentResponse } from "./aiStream";

type Task = { id: number; position: number; title: string; description: string; status: "pending" | "in_progress" | "completed"; resultSummary: string };
type Draft = { id: number; operation: "create" | "update"; targetEntryId: number | null; category: string; name: string; summary: string; relations: string[]; impact: string; status: "draft" | "committed" | "discarded"; sourceTask: string };
type Message = { id: number; role: "agent" | "user" | "system"; content: string; createdAt: string };
type Run = { id: number; projectId: number; goal: string; status: "running" | "waiting_user" | "checkpoint" | "paused" | "completed"; phase: string; decisions: string[]; questions: string[]; stepCount: number; tasks: Task[]; drafts: Draft[]; messages: Message[] };

export function WorldbuilderStudio({ projectId, projectTitle, onClose, onCodexChanged }: { projectId: number; projectTitle: string; onClose: () => void; onCodexChanged: () => void }) {
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [stepPreview, setStepPreview] = useState("");
  const [autoRun, setAutoRun] = useState(true);
  const [autoSteps, setAutoSteps] = useState(0);
  const [error, setError] = useState("");
  const [goal, setGoal] = useState(`为《${projectTitle}》从零建立一套能够支撑长篇小说创作的完整世界观，并形成结构清晰、互相一致的世界百科。`);
  const [tone, setTone] = useState("");
  const [scale, setScale] = useState("长篇系列");
  const [autonomy, setAutonomy] = useState("除高影响设定外，由图书管理员自主决定");
  const [message, setMessage] = useState("");
  const [selectedDrafts, setSelectedDrafts] = useState<number[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<number | null>(null);

  async function request(body: Record<string, unknown>) {
    const response = await fetch("/api/worldbuilding", { method: "POST", headers: { "content-type": "application/json", accept: "application/x-ndjson" }, body: JSON.stringify(body) });
    const result = await readAgentResponse<{ run?: Run; error?: string; committed?: number }>(response, (raw) => setStepPreview(partialJsonString(raw, "message")));
    if (!response.ok || !result.run) throw new Error(result.error ?? "世界构建任务操作失败");
    setRun(result.run); return result;
  }

  useEffect(() => {
    let live = true;
    fetch(`/api/worldbuilding?projectId=${projectId}`).then(async (response) => { const result = await response.json() as { run?: Run | null; error?: string }; if (!response.ok) throw new Error(result.error ?? "读取失败"); if (live) setRun(result.run ?? null); }).catch((caught) => { if (live) setError(caught instanceof Error ? caught.message : "读取失败"); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [projectId]);

  useEffect(() => {
    if (!run) return;
    const draftIds = run.drafts.filter((draft) => draft.status === "draft").map((draft) => draft.id);
    setSelectedDrafts((current) => current.filter((id) => draftIds.includes(id)).concat(draftIds.filter((id) => !current.includes(id))));
    setActiveDraftId((current) => current && run.drafts.some((draft) => draft.id === current) ? current : draftIds[0] ?? run.drafts[0]?.id ?? null);
  }, [run?.drafts]);

  async function step(userMessage = "") {
    if (!run || working) return;
    setWorking(true); setStepPreview(""); setError("");
    try { await request({ action: "step", runId: run.id, message: userMessage }); setMessage(""); setAutoSteps((value) => value + 1); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "执行失败"); setAutoRun(false); }
    finally { setWorking(false); setStepPreview(""); }
  }

  useEffect(() => {
    if (!run || !autoRun || working || run.status !== "running" || autoSteps >= 5) return;
    const timer = window.setTimeout(() => void step(), 450);
    return () => window.clearTimeout(timer);
  }, [run?.id, run?.stepCount, run?.status, autoRun, working, autoSteps]);

  async function start() {
    if (!goal.trim() || working) return;
    setWorking(true); setError("");
    try { const result = await request({ action: "start", projectId, goal, brief: { tone, scale, autonomy } }); setRun(result.run ?? null); setAutoSteps(0); setAutoRun(true); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "启动失败"); }
    finally { setWorking(false); }
  }

  async function simple(action: "pause" | "resume") {
    if (!run || working) return; setWorking(true); setError("");
    try { await request({ action, runId: run.id }); if (action === "resume") { setAutoSteps(0); setAutoRun(true); } }
    catch (caught) { setError(caught instanceof Error ? caught.message : "操作失败"); }
    finally { setWorking(false); }
  }

  async function commit() {
    if (!run || selectedDrafts.length === 0 || working) return; setWorking(true); setError("");
    try { await request({ action: "authorizeCommit", runId: run.id, draftIds: selectedDrafts, userAuthorized: true }); onCodexChanged(); setAutoSteps(0); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "写入百科失败"); }
    finally { setWorking(false); }
  }

  async function saveDraft(draft: Draft) {
    if (!run || working) return; setWorking(true);
    try { await request({ action: "updateDraft", runId: run.id, draftId: draft.id, category: draft.category, name: draft.name, summary: draft.summary, impact: draft.impact }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "保存草稿失败"); }
    finally { setWorking(false); }
  }

  const activeDraft = run?.drafts.find((draft) => draft.id === activeDraftId) ?? null;
  const progress = useMemo(() => { if (!run?.tasks.length) return 0; return Math.round(run.tasks.filter((task) => task.status === "completed").length / run.tasks.length * 100); }, [run?.tasks]);

  return <div className="worldbuilder-backdrop"><section className="worldbuilder" role="dialog" aria-modal="true" aria-labelledby="worldbuilder-title">
    <header className="worldbuilder-head"><div><span className="worldbuilder-mark">馆</span><span><small>WORLD LIBRARIAN AGENT</small><h2 id="worldbuilder-title">《{projectTitle}》百科任务</h2></span></div><div className="worldbuilder-head-actions">{run && <><label className="auto-run"><input type="checkbox" checked={autoRun} onChange={(event) => { setAutoRun(event.target.checked); setAutoSteps(0); }} />自动执行</label>{run.status === "running" ? <button onClick={() => void simple("pause")}>暂停</button> : run.status === "paused" ? <button onClick={() => void simple("resume")}>继续</button> : null}</>}<button aria-label="关闭世界构建工作台" onClick={onClose}>×</button></div></header>
    {error && <div className="worldbuilder-error">{error}<button onClick={() => setError("")}>×</button></div>}
    {loading ? <div className="worldbuilder-loading">正在读取世界构建任务…</div> : !run ? <div className="worldbuilder-start"><div><span className="start-kicker">NEW WORLD MISSION</span><h3>把一个想法发展成可写长篇的世界</h3><p>图书管理员会制定计划、自动执行设计任务、发现缺口并建立百科草稿，只在高影响选择和阶段检查点暂停。</p></div><label><span>最终目标</span><textarea value={goal} onChange={(event) => setGoal(event.target.value)} /></label><div className="worldbuilder-brief"><label><span>气质与风格</span><input value={tone} onChange={(event) => setTone(event.target.value)} placeholder="例如：冷峻、浪漫、黑色幽默；可留空" /></label><label><span>故事规模</span><select value={scale} onChange={(event) => setScale(event.target.value)}><option>单部长篇</option><option>长篇系列</option><option>多时代史诗</option><option>聚焦单一城市</option></select></label><label><span>自主程度</span><select value={autonomy} onChange={(event) => setAutonomy(event.target.value)}><option>除高影响设定外，由图书管理员自主决定</option><option>每个阶段都让我确认</option><option>尽量自主完成，只在冲突时询问</option></select></label></div><button className="worldbuilder-start-button" disabled={!goal.trim() || working} onClick={() => void start()}>{working ? "正在建立任务…" : "启动世界构建 Agent"}</button></div> : <div className="worldbuilder-grid">
      <aside className="world-plan"><div className="mission-status"><span>{run.phase}</span><b>{progress}%</b></div><div className="mission-progress"><i style={{ width: `${progress}%` }} /></div><div className="world-column-title"><strong>构建计划</strong><small>{run.tasks.filter((task) => task.status === "completed").length}/{run.tasks.length}</small></div>{run.tasks.length ? run.tasks.map((task) => <article className={`world-task ${task.status}`} key={task.id}><span>{task.status === "completed" ? "✓" : task.status === "in_progress" ? "→" : task.position + 1}</span><div><strong>{task.title}</strong><p>{task.description}</p>{task.resultSummary && <small>{task.resultSummary}</small>}</div></article>) : <div className="world-empty">Agent 将在第一步生成完整计划。</div>}<div className="decision-list"><strong>已记录决定</strong>{run.decisions.slice(-8).map((decision, index) => <p key={index}>· {decision}</p>)}</div></aside>
      <main className="world-agent"><div className="agent-run-head"><div><span className={`run-status ${run.status}`} />{run.status === "running" ? working ? "正在执行下一步" : autoSteps >= 5 ? "已完成一轮自动执行" : "自动执行中" : run.status === "waiting_user" ? "等待你的决定" : run.status === "checkpoint" ? "阶段检查点" : run.status === "completed" ? "世界构建完成" : "已暂停"}</div><small>第 {run.stepCount} 步 · 所有调用写入日志</small></div><div className="world-messages">{run.messages.map((item) => <div className={`world-message ${item.role}`} key={item.id}><span>{item.role === "agent" ? "馆" : item.role === "user" ? "你" : "记"}</span><p>{item.content}</p></div>)}{working && <div className="world-message agent thinking"><span>馆</span><p>{stepPreview || "正在检查当前计划、草稿依赖和下一项完成标准…"}</p></div>}</div>{run.questions.length > 0 && <div className="agent-questions"><strong>需要你决定</strong>{run.questions.map((question, index) => <p key={index}>{index + 1}. {question}</p>)}</div>}<div className="world-agent-composer"><textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder={run.status === "waiting_user" ? "回答上面的问题…" : "补充约束、调整方向，或告诉图书管理员下一步重点…"} /><div><span>{autoRun ? "自动模式开启" : "手动模式"}</span><button disabled={working || (!message.trim() && run.status !== "running")} onClick={() => { setAutoSteps(0); void step(message); }}>{message.trim() ? "发送并继续" : "执行下一步"}</button></div></div>{autoSteps >= 5 && run.status === "running" && <button className="continue-batch" onClick={() => { setAutoSteps(0); setAutoRun(true); }}>继续自动执行 5 步</button>}</main>
      <aside className="world-drafts"><div className="world-column-title"><strong>百科草稿</strong><small>{run.drafts.filter((draft) => draft.status === "draft").length} 待确认</small></div><div className="draft-list">{run.drafts.map((draft) => <button className={`${draft.id === activeDraftId ? "active" : ""} ${draft.status}`} key={draft.id} onClick={() => setActiveDraftId(draft.id)}><input type="checkbox" checked={selectedDrafts.includes(draft.id)} disabled={draft.status !== "draft"} onClick={(event) => event.stopPropagation()} onChange={() => setSelectedDrafts((ids) => ids.includes(draft.id) ? ids.filter((id) => id !== draft.id) : [...ids, draft.id])} /><span><small>{draft.operation === "update" ? "修改" : "新增"} · {draft.category}</small><b>{draft.name}</b></span>{draft.status === "committed" && <i>已入库</i>}</button>)}</div>{activeDraft ? <div className="draft-editor"><label><span>目录</span><input value={activeDraft.category} disabled={activeDraft.status !== "draft"} onChange={(event) => setRun({ ...run, drafts: run.drafts.map((draft) => draft.id === activeDraft.id ? { ...draft, category: event.target.value } : draft) })} /></label><label><span>标题</span><input value={activeDraft.name} disabled={activeDraft.status !== "draft"} onChange={(event) => setRun({ ...run, drafts: run.drafts.map((draft) => draft.id === activeDraft.id ? { ...draft, name: event.target.value } : draft) })} /></label><label><span>内容</span><textarea value={activeDraft.summary} disabled={activeDraft.status !== "draft"} onChange={(event) => setRun({ ...run, drafts: run.drafts.map((draft) => draft.id === activeDraft.id ? { ...draft, summary: event.target.value } : draft) })} /></label>{activeDraft.impact && <div className="draft-relations"><span>影响分析</span><p>{activeDraft.impact}</p></div>}{activeDraft.relations.length > 0 && <div className="draft-relations"><span>依赖与关系</span>{activeDraft.relations.map((relation, index) => <p key={index}>{relation}</p>)}</div>}{activeDraft.status === "draft" && <button className="save-draft" disabled={working} onClick={() => void saveDraft(activeDraft)}>保存草稿修改</button>}</div> : <div className="world-empty">执行任务后，百科草稿会出现在这里。</div>}<div className="draft-commit"><span>{run.status === "checkpoint" ? "Agent 已到达阶段检查点" : "可随时授权图书管理员写入选中条目"}</span><button disabled={working || selectedDrafts.length === 0} onClick={() => void commit()}>同意并授权写入 {selectedDrafts.length} 项</button></div></aside>
    </div>}
  </section></div>;
}
