"use client";

import { useState } from "react";

export type StoryBranch = { projectId: number; name: string; note: string; origin: string; isMain: number; chapterNumber: number };
export type StoryPoint = { seq: number; kind: "chapter" | "manual" | "upgrade"; chapterNumber: number; label: string; createdAt: string };
type Props = {
  branches: StoryBranch[];
  current: StoryBranch;
  points: StoryPoint[];
  initialPoint?: StoryPoint;
  close: () => void;
  run: (action: string, payload?: Record<string, unknown>) => Promise<void>;
};
type Page = "list" | "points" | "fork" | "save" | "edit" | "delete";
type Mode = "rewrite" | "continue" | "restore";

function pointLabel(p: StoryPoint) {
  if (p.kind !== "chapter") return p.label;
  const title = p.label.trim();
  const number = `第 ${p.chapterNumber} 章`;
  return !title || title.replace(/\s/g, "") === `第${p.chapterNumber}章` ? number : `${number} · ${title}`;
}

export function BranchDialog({ branches, current, points, initialPoint, close, run }: Props) {
  const [page, setPage] = useState<Page>(initialPoint ? "fork" : "list");
  const [point, setPoint] = useState(initialPoint);
  const [mode, setMode] = useState<Mode>("rewrite");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = { list:"故事分支", points:"回溯点", fork:"开启新分支", save:"手动存档", edit:"编辑分支", delete:"删除当前分支？" };
  const home = page === "list" || page === "points";
  const n = point?.chapterNumber ?? 0;
  function go(next: Page) {
    setName(next === "edit" ? current.name : "");
    setNote(next === "edit" ? current.note : "");
    setError(""); setPage(next);
  }
  async function submit(action: string, payload?: Record<string, unknown>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await run(action, payload); close(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "操作失败"); }
    finally { setBusy(false); }
  }
  return <div className="settings-backdrop" role="presentation" onMouseDown={(e) => { if (!busy && e.target === e.currentTarget) close(); }}>
    <section className="project-dialog branch-dialog" role="dialog" aria-modal="true" aria-labelledby="branch-title">
      <header><div><span className="settings-mark">↶</span><span><h2 id="branch-title">{title[page]}</h2>
        <p>当前分支 · {current.name} / 第 {current.chapterNumber} 章</p></span></div>
        <button aria-label="关闭分支管理" disabled={busy} onClick={close}>×</button>
      </header>
      {home && <nav className="settings-tabs">
        <button className={page === "list" ? "active" : ""} disabled={busy} onClick={() => go("list")}>全部分支 · {branches.length}</button>
        <button className={page === "points" ? "active" : ""} disabled={busy} onClick={() => go("points")}>回溯点 · {points.length}</button>
      </nav>}
      <div className="branch-scroll">
        {page === "list" && <>
          {branches.map((b) => <button key={b.projectId} className={`branch-row ${current.projectId === b.projectId ? "selected" : ""}`}
            disabled={busy || current.projectId === b.projectId} onClick={() => void submit("switch", { projectId:b.projectId })}>
            <span><strong>{b.name}</strong>{!!b.isMain && b.name !== "主线" && <em>主线</em>}<small>第 {b.chapterNumber} 章{b.origin ? ` · 来自 ${b.origin}` : ""}</small>{b.note && <small>{b.note}</small>}</span>
            <b>{current.projectId === b.projectId ? "当前" : "切换"}</b>
          </button>)}
          <div className="branch-tools">
            <button disabled={busy} onClick={() => go("edit")}>编辑名称和备注</button>
            {!current.isMain && <><button disabled={busy} onClick={() => void submit("setMain")}>设为主线</button>
              <button disabled={busy} onClick={() => go("delete")}>删除当前分支</button></>}
          </div>
        </>}
        {page === "points" && <>
          <p>确认章节后自动存档。旧章节没有历史快照时，只能从已有存档分支。</p>
          {!points.length && <p>暂无回溯点。可以先为当前作品手动存档。</p>}
          {points.map((p) => <button className="branch-row" key={p.seq} disabled={busy} onClick={() => {
            setPoint(p); setMode(p.kind === "chapter" ? "rewrite" : "restore"); go("fork");
          }}>
            <span><strong>{pointLabel(p)}</strong>
            <small>{p.kind === "chapter" ? "正史" : p.kind === "manual" ? "手动存档" : "旧版资料"} · {new Date(p.createdAt.replace(" ","T")+"Z").toLocaleString("zh-CN")}</small></span><b>新建分支 ›</b>
          </button>)}
        </>}
        {page === "fork" && point && <>
          <strong>{pointLabel(point)}</strong>
          {point.kind === "chapter" ? <div className="fork-options">
            <button aria-pressed={mode === "rewrite"} onClick={() => setMode("rewrite")}>重写本章</button>
            <button aria-pressed={mode === "continue"} onClick={() => setMode("continue")}>从章末续写</button>
          </div> : null}
          <p>{mode === "rewrite" ? `恢复第 ${n} 章之前的正史，保留本章原文作为草稿。` :
            mode === "continue" ? `保留截至第 ${n} 章的正史，从第 ${n+1} 章开始。` : "恢复该存档中的正文、草稿、百科、线索和记忆。"}原分支保留，对话和日志不复制。</p>
        </>}
        {page === "delete" && <p>将永久删除「{current.name}」的正文、对话、回溯点及调用日志。其他分支不受影响。</p>}
        {page === "save" && <p>保存当前正文、草稿、写作块和已写入的百科、线索与记忆。对话与日志留在原分支。</p>}
        {(page === "edit" || page === "fork" || page === "save") && <div className="project-form">
          <label><span>{page === "save" ? "存档名" : "分支名"}</span><input value={name} onChange={e => setName(e.target.value)}
            maxLength={page === "save" ? 80 : 48} placeholder={page === "save" ? "例如，第一卷设定完成" : "例如，苏砚提前坦白"} /></label>
          {page !== "save" && <label><span>备注（可选）</span><textarea value={note} maxLength={300} onChange={e => setNote(e.target.value)} /></label>}
        </div>}
        {error && <p className="branch-error" role="alert">{error}</p>}
      </div>
      <footer>
        {home ? <>
          <button className="secondary-button" disabled={busy} onClick={() => go("save")}>手动存档</button>
          {page === "list" && <button className="primary-button" disabled={busy} onClick={() => go("points")}>从回溯点新建分支</button>}
        </> : <>
          <button className="secondary-button" disabled={busy} onClick={() => go(page === "fork" ? "points" : "list")}>返回</button>
          <button className={page === "delete" ? "danger-button" : "primary-button"} disabled={busy || (page !== "delete" && !name.trim())}
            onClick={() => void submit(page === "fork" ? "forkBranch" : page === "save" ? "savePoint" : page === "edit" ? "editBranch" : "deleteBranch",
              { mode, name, note, seq:point?.seq, label:name })}>
            {busy ? "处理中…" : page === "delete" ? "确认永久删除" : page === "fork" ? "创建并进入" : "保存"}
          </button>
        </>}
      </footer>
    </section>
  </div>;
}
