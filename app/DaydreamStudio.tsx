"use client";

import { type ChangeEvent, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { BranchDialog, type StoryBranch, type StoryPoint } from "./BranchDialog";
import { isBlankDraft, settlementOrderError } from "./chapterOrder";
import { WorldbuilderStudio } from "./WorldbuilderStudio";
import { partialJsonString, readAgentResponse } from "./aiStream";
import { CODEX_ROOTS, CODEX_ROOT_ICONS } from "./codexTaxonomy";

type Chapter = { id: number; chapterNumber: number; title: string; body: string; status: "draft" | "canon"; wordCount: number };
type CodexEntry = { id: number; category: string; name: string; summary: string; visibility: string; facts: { label: string; value: string }[]; source: string };
type PlotThread = { id: number; title: string; hiddenTruth: string; status: string; lastAdvancedChapter: number; payoffWindow: string };
type ThreadUpdate = { action: "advance" | "create"; threadId: number | null; title: string; hiddenTruth: string; status: string; payoffWindow: string; note: string };
type ThreadEditor = Omit<PlotThread, "id"> & { id: number | null };
type Idea = { id: number; title: string; summary: string; risk: string };
type ChapterIdea = { id: number; chapterId: number; sourceIdeaId: number | null; kind: "outline" | "idea" | "manual"; title: string; content: string; position: number };
type ChapterOutlineResult = { title: string; content: string };
type MemoryEvent = { actors: string[]; action: string; object: string; result: string; location: string; importance: "high" | "medium" | "low"; evidence: string };
type ChapterMemory = { id?: number; chapterId: number; chapterNumber: number; summary: string; events: MemoryEvent[]; entities: string[]; stateChanges: string[]; knowledgeChanges: string[]; threadUpdates: ThreadUpdate[]; unresolved: string[]; keywords: string[] };
type StorySummary = { id?: number; level?: "stage" | "novel"; groupKey?: string; title?: string; startChapter?: number; endChapter?: number; summary: string; entities: string[]; keywords: string[] };
type SettlementDraft = { chapterId: number; chapterNumber: number; memory: ChapterMemory; stageSummary: StorySummary; novelSummary: StorySummary };
type ProjectSummary = { id: number; title: string; genre: string; premise: string; chapterCount: number; wordCount: number; createdAt: string };
type Workspace = { project: { id: number; title: string; genre: string }; projects: ProjectSummary[]; chapters: Chapter[]; codex: CodexEntry[]; threads: PlotThread[]; sessions: Record<number, { messages: ChatItem[]; candidates: Idea[] }>; branches: StoryBranch[]; points: StoryPoint[]; chapterIdeas: ChapterIdea[]; chapterMemories: ChapterMemory[]; storySummaries: StorySummary[] };
type ImportEntry = { category: string; name: string; summary: string };
type WorldTask = { id: number; position: number; title: string; description: string; status: "pending" | "in_progress" | "completed"; resultSummary: string };
type WorldDraft = { id: number; operation: "create" | "update"; targetEntryId: number | null; category: string; name: string; summary: string; relations: string[]; impact: string; status: "draft" | "committed" | "discarded"; sourceTask: string };
type WorldMessage = { id: number; role: "user" | "agent" | "system"; content: string; createdAt: string };
type WorldRun = { id: number; projectId: number; goal: string; brief: Record<string, unknown>; status: "running" | "waiting_user" | "checkpoint" | "paused" | "completed"; phase: string; decisions: string[]; questions: string[]; stepCount: number; tasks: WorldTask[]; drafts: WorldDraft[]; messages: WorldMessage[] };
type ChatItem = { role: "ai" | "user"; text: string; pinned?: boolean };
type FontSize = "small" | "medium" | "large";
type IdeaMode = "chat" | "outline" | "ideas";
type ChatEdit = { scope: "idea" | "librarian"; index: number; text: string };
type AgentKey = "idea" | "author" | "librarian";
type AgentConfig = { systemPrompt: string; temperature: number; reasoningEffort: "off" | "low" | "medium" | "high"; maxOutputTokens: number; stream: boolean };
type AiCallLog = { id: number; agentKey: AgentKey; status: "running" | "success" | "error"; model: string; userInput: string; apiInputJson: string; outputText: string; parsedOutputJson: string; errorMessage: string; durationMs: number; createdAt: string };
type AuthorContextPreview = { model: string; maxOutputTokens: number; estimatedInputTokens: number; contextChars: number; sections: { key: string; label: string; chars: number; items: number }[] };
type AiSettings = {
  provider: string; baseUrl: string; defaultModel: string; ideaModel: string;
  authorModel: string; librarianModel: string; hasApiKey: boolean; apiKeyHint: string;
  agents: Record<AgentKey, AgentConfig>;
};

const defaultAgentConfigs: Record<AgentKey, AgentConfig> = {
  idea: { systemPrompt: "你是点子王，一位擅长长篇小说策划的创意伙伴。你的任务是与作者讨论本章可能的写法，提出多个彼此有明显差异的 idea，并说明冲突、人物变化、伏笔推进、优点与风险。你可以读取世界百科和正史，但不能擅自修改它们。不要替作者做最终决定。", temperature: 1, reasoningEffort: "medium", maxOutputTokens: 4096, stream: true },
  author: { systemPrompt: "你是作者 AI，负责依据用户确认的有序写作块、章节写作要求和编译后的正史上下文撰写小说正文。优先遵循本章脉络中的事件顺序、人物行动、转折与章末落点，再吸收后续 idea 块的局部创意。严格遵守世界硬规则、人物知识边界和 POV，不得擅自回收未选中的伏笔，不得把草稿推断写成既定事实。优先写具体场景、动作、感官和潜台词，避免解释性总结。", temperature: 0.8, reasoningEffort: "high", maxOutputTokens: 8192, stream: true },
  librarian: { systemPrompt: "你是目标驱动的世界百科图书管理员 Agent，负责读取、构建和维护小说世界设定。你会根据任务规模制定计划，主动核对百科、正史记忆与伏笔，产生可审核的多词条变更草稿。你可以在用户明确授权后将草稿写入正式百科；未获得授权前不得写入。", temperature: 0.3, reasoningEffort: "high", maxOutputTokens: 4096, stream: true },
};
const agentMeta: Record<AgentKey, { label: string; mark: string; description: string }> = {
  idea: { label: "点子王", mark: "点", description: "情节讨论与候选 ideas" },
  author: { label: "作者 AI", mark: "作", description: "正文生成与修缮" },
  librarian: { label: "图书管理员", mark: "馆", description: "百科维护与一致性检查" },
};

const emptyAiSettings: AiSettings = { provider: "OpenAI 兼容接口", baseUrl: "", defaultModel: "", ideaModel: "", authorModel: "", librarianModel: "", hasApiKey: false, apiKeyHint: "", agents: defaultAgentConfigs };
const threadStatusOptions = [["planned", "计划"], ["seeded", "已埋"], ["reinforced", "已强化"], ["payoff_due", "待回收"], ["resolved", "已回收"]] as const;
const threadStatusLabel = (status: string) => threadStatusOptions.find(([value]) => value === status)?.[1] ?? status;

function parseCodexMarkdown(markdown: string): ImportEntry[] {
  const entries: ImportEntry[] = [];
  const path: string[] = [];
  let current: { category: string; name: string; content: string[] } | null = null;
  const finish = () => {
    if (!current) return;
    const summary = current.content.join("\n").trim();
    if (summary) entries.push({ category: current.category || "未分类", name: current.name, summary });
  };
  for (const line of markdown.replace(/\r/g, "").split("\n")) {
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (match) {
      finish();
      const level = match[1].length;
      const name = match[2].trim();
      path.splice(level - 1);
      path[level - 1] = name;
      current = { category: path.slice(0, -1).join(" / ") || "未分类", name, content: [] };
    } else if (current) current.content.push(line);
  }
  finish();
  return entries;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

export function DaydreamStudio() {
  const [data, setData] = useState<Workspace | null>(null);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState("");
  const [newProjectGenre, setNewProjectGenre] = useState("");
  const [newProjectPremise, setNewProjectPremise] = useState("");
  const [projectCreating, setProjectCreating] = useState(false);
  const [projectAction, setProjectAction] = useState<"rename" | "delete" | null>(null);
  const [projectActionTitle, setProjectActionTitle] = useState("");
  const [projectActionBusy, setProjectActionBusy] = useState(false);
  const [error, setError] = useState("");
  const [activeChapterId, setActiveChapterId] = useState<number | null>(null);
  const [activeCodexId, setActiveCodexId] = useState<number | null>(null);
  const [expandedCodexRoots, setExpandedCodexRoots] = useState<Set<string>>(() => new Set(["世界总览"]));
  const [tab, setTab] = useState<"ideas" | "context" | "settle">("ideas");
  const [message, setMessage] = useState("");
  const [fontSize, setFontSize] = useState<FontSize>(() => {
    try {
      const size = localStorage.getItem("daydream.fontSize");
      return size === "small" || size === "large" ? size : "medium";
    } catch { return "medium"; }
  });
  const [branchDialog, setBranchDialog] = useState<StoryPoint | "list" | null>(null);
  const draftEdits = useRef(new Map<number, Chapter>());
  const codexEdits = useRef(new Map<number, CodexEntry>());
  const ideasSaving = useRef<Promise<unknown>>(Promise.resolve());
  const workspaceVersion = useRef(0);
  const contextVersion = useRef(0);
  const [navigating, setNavigating] = useState(false);
  const [chapterIdeas, setChapterIdeas] = useState<ChapterIdea[]>([]);
  const [draggingIdeaId, setDraggingIdeaId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [settlementGenerating, setSettlementGenerating] = useState(false);
  const [settlementPreview, setSettlementPreview] = useState("");
  const [settlementDraft, setSettlementDraft] = useState<SettlementDraft | null>(null);
  const [threadEditor, setThreadEditor] = useState<ThreadEditor | null>(null);
  const [threadSaving, setThreadSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [authorMode, setAuthorMode] = useState<"replace" | "append">("replace");
  const [authorError, setAuthorError] = useState("");
  const [authorContext, setAuthorContext] = useState<AuthorContextPreview | null>(null);
  const [lastAuthorRequest, setLastAuthorRequest] = useState<{ mode: "replace" | "append"; instruction: string; baseBody: string } | null>(null);
  const authorAbortRef = useRef<AbortController | null>(null);
  const [authorInstruction, setAuthorInstruction] = useState("");
  const [repairOpen, setRepairOpen] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [repairInstruction, setRepairInstruction] = useState("");
  const [librarianTab, setLibrarianTab] = useState<"chat" | "changes" | "transfer">("chat");
  const [librarianMessage, setLibrarianMessage] = useState("");
  const [worldbuilderOpen, setWorldbuilderOpen] = useState(false);
  const [librarianGenerating, setLibrarianGenerating] = useState(false);
  const librarianAbortRef = useRef<AbortController | null>(null);
  const [librarianChat, setLibrarianChat] = useState<ChatItem[]>([
    { role: "ai", text: "我是这套世界百科的图书管理员。可以陪你从零搭建世界、补充人物，也可以在修改既有设定前检查影响。所有变更都要经过你确认。" },
  ]);
  const [worldRun, setWorldRun] = useState<WorldRun | null>(null);
  const [chatEdit, setChatEdit] = useState<ChatEdit | null>(null);
  const [importEntries, setImportEntries] = useState<ImportEntry[]>([]);
  const [importFileName, setImportFileName] = useState("");
  const [codexSaving, setCodexSaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiSettings>(emptyAiSettings);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [connectionState, setConnectionState] = useState<{ kind: "idle" | "success" | "error"; message: string }>({ kind: "idle", message: "" });
  const [settingsSection, setSettingsSection] = useState<"appearance" | "connection" | "agents" | "logs">("appearance");
  const [activeAgent, setActiveAgent] = useState<AgentKey>("idea");
  const [ideaMode, setIdeaMode] = useState<IdeaMode | null>(null);
  const ideaGenerating = ideaMode !== null;
  const [ideaContextClearing, setIdeaContextClearing] = useState(false);
  const [aiLogs, setAiLogs] = useState<AiCallLog[]>([]);
  const [activeLogId, setActiveLogId] = useState<number | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const discussionEnd = useRef<HTMLDivElement>(null);
  const [chatProgress, setChatProgress] = useState<ChatItem[] | null>(null);
  const [ideaNotice, setIdeaNotice] = useState("");
  const navigatingBlocked = navigating || generating || repairing || saving || settlementGenerating || ideaGenerating || ideaContextClearing || librarianGenerating || codexSaving;

  function selectSize(size: FontSize) {
    setFontSize(size);
    try { localStorage.setItem("daydream.fontSize", size); } catch { setError("无法保存字号偏好，本次设置仅在当前页面生效"); }
  }

  async function flushDrafts() {
    if (codexEdits.current.size) {
      const entry = [...codexEdits.current.values()][0];
      throw new Error(`请先保存百科「${entry.name}」的修改。`);
    }
    await ideasSaving.current;
    for (const [id, item] of draftEdits.current) {
      await post("saveChapter", { chapterId:id, title:item.title, body:item.body });
      if (draftEdits.current.get(id) === item) draftEdits.current.delete(id);
    }
  }
  async function runBranch(action: string, payload: Record<string, unknown> = {}) {
    await flushDrafts();
    const result = action === "switch" ? payload : await post(action, payload) as { projectId?:number; nextProjectId?:number };
    const target = Number(result.nextProjectId ?? result.projectId ?? data?.project.id);
    await load(target, target !== data?.project.id);
  }

  async function load(projectId?: number, resetSelection = false) {
    try {
      const targetId = projectId ?? data?.project.id;
      const version = ++workspaceVersion.current;
      const response = await fetch(targetId ? `/api/workspace?projectId=${targetId}` : "/api/workspace");
      if (!response.ok) throw new Error("无法读取本地作品");
      const workspace = await response.json() as Workspace;
      if (version !== workspaceVersion.current) return;
      if (!resetSelection) {
        workspace.chapters = workspace.chapters.map((c) => draftEdits.current.get(c.id) ?? c);
        workspace.codex = workspace.codex.map((entry) => codexEdits.current.get(entry.id) ?? entry);
      }
      try { localStorage.setItem("daydream.project", String(workspace.project.id)); } catch { /* No browser storage. */ }
      setData(workspace);
      setChapterIdeas(workspace.chapterIdeas);
      if (resetSelection) {
        setActiveChapterId(workspace.chapters.at(-1)?.id ?? null);
        setActiveCodexId(null);
        setLibrarianTab("chat"); setTab("ideas");
        setSettlementDraft(null);
        draftEdits.current.clear(); codexEdits.current.clear();
        setChatProgress(null); setMessage(""); setChatEdit(null); setIdeaNotice("");
        setImportEntries([]); setImportFileName(""); setAiLogs([]); setActiveLogId(null);
        setRepairOpen(false); setRepairInstruction(""); setLastAuthorRequest(null); setAuthorError("");
        setAuthorInstruction(""); setAuthorContext(null); setLibrarianMessage("");
        setLibrarianChat([{ role: "ai", text: `我是《${workspace.project.title}》的世界百科图书管理员。可以从零搭建世界，也可以检查和修订已有设定；所有变更都需要你确认。` }]);
        setWorldRun(null);
      } else setActiveChapterId((current) => current ?? workspace.chapters.at(-1)?.id ?? null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "载入失败");
    }
  }

  const openWorkspace = useEffectEvent(() => {
    let projectId = 0;
    try { projectId = Number(localStorage.getItem("daydream.project")); } catch { /* Keep defaults. */ }
    void load(projectId || undefined, true); void loadAiSettings();
  });
  useEffect(() => { openWorkspace(); }, []);
  useEffect(() => { if (activeChapterId) void loadAuthorContext(activeChapterId); }, [activeChapterId]);
  useEffect(() => { if (data?.project.id) void loadWorldRun(data.project.id); }, [data?.project.id]);

  const chapter = data?.chapters.find((item) => item.id === activeChapterId) ?? data?.chapters.at(-1);
  const currentBranch = data?.branches.find((b) => b.projectId === data.project.id);
  const point = data?.points.find((p) => p.kind === "chapter" && p.chapterNumber === chapter?.chapterNumber);
  const legacyWithLaterCanon = chapter?.status === "canon" && !point && data?.chapters.some((c) => c.status === "canon" && c.chapterNumber > chapter.chapterNumber);
  const session = chapter && data?.sessions[chapter.id];
  const chat = chatProgress ?? session?.messages ?? [];
  const candidates = session?.candidates ?? [];
  const codexEntry = data?.codex.find((item) => item.id === activeCodexId) ?? null;
  const wordCount = useMemo(() => chapter?.body.replace(/\s/g, "").length ?? 0, [chapter?.body]);
  const modelChoices = useMemo(() => [...new Set([
    ...availableModels,
    aiSettings.defaultModel,
    aiSettings.ideaModel,
    aiSettings.authorModel,
    aiSettings.librarianModel,
  ].filter(Boolean))].sort((a, b) => a.localeCompare(b)), [availableModels, aiSettings.defaultModel, aiSettings.ideaModel, aiSettings.authorModel, aiSettings.librarianModel]);
  const currentChapterIdeas = chapterIdeas.filter((idea) => idea.chapterId === chapter?.id).sort((a, b) => a.position - b.position);
  const savedChapterMemory = data?.chapterMemories.find((memory) => memory.chapterId === chapter?.id) ?? null;
  const pendingWorldDrafts = worldRun?.drafts.filter((draft) => draft.status === "draft") ?? [];
  const selectedThreadHistory = useMemo(() => {
    if (!threadEditor?.id) return [];
    return (data?.chapterMemories ?? []).flatMap((memory) => (Array.isArray(memory.threadUpdates) ? memory.threadUpdates : [])
      .filter((update): update is ThreadUpdate => Boolean(update) && typeof update === "object" && update.action === "advance" && update.threadId === threadEditor.id)
      .map((update) => ({ chapterNumber: memory.chapterNumber, status: update.status, note: update.note })))
      .sort((a, b) => b.chapterNumber - a.chapterNumber);
  }, [data?.chapterMemories, threadEditor?.id]);
  const codexTree = useMemo(() => CODEX_ROOTS.map((root) => {
    const entries = (data?.codex ?? []).filter((entry) => entry.category.split(" / ")[0] === root);
    const categories = [...new Set(entries.map((entry) => entry.category))].sort((a, b) => a.localeCompare(b, "zh-CN"));
    return { root, entries, categories };
  }), [data?.codex]);

  function updateChapter(patch: Partial<Chapter>) {
    if (!data || !chapter) return;
    const next = { ...chapter, ...patch };
    draftEdits.current.set(chapter.id, next);
    setSettlementDraft(null);
    setData((d) => d && ({ ...d, chapters:d.chapters.map((item) => item.id === chapter.id ? next : item) }));
  }

  function updateCodexEntry(patch: Partial<CodexEntry>) {
    if (!data || !codexEntry) return;
    const next = { ...codexEntry, ...patch };
    codexEdits.current.set(next.id, next);
    setData((d) => d && ({ ...d, codex:d.codex.map((entry) => entry.id === next.id ? next : entry) }));
  }

  async function saveCodexEntry() {
    if (!codexEntry) return;
    setCodexSaving(true);
    try {
      await post("saveCodexEntry", { entryId: codexEntry.id, name: codexEntry.name, summary: codexEntry.summary });
      if (codexEdits.current.get(codexEntry.id) === codexEntry) codexEdits.current.delete(codexEntry.id);
    } catch { setError("百科保存失败，请重试"); } finally { setCodexSaving(false); }
  }

  function openNewThread() {
    setThreadEditor({ id: null, title: "", hiddenTruth: "", status: "planned", lastAdvancedChapter: 0, payoffWindow: "未设定" });
  }

  async function savePlotThread() {
    if (!threadEditor?.title.trim() || threadSaving) return;
    setThreadSaving(true); setError("");
    try {
      await post("savePlotThread", { threadId: threadEditor.id ?? undefined, title: threadEditor.title, hiddenTruth: threadEditor.hiddenTruth, status: threadEditor.status, lastAdvancedChapter: threadEditor.lastAdvancedChapter, payoffWindow: threadEditor.payoffWindow });
      setThreadEditor(null);
      await load(data?.project.id);
      if (activeChapterId) await loadAuthorContext(activeChapterId);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "核心线索保存失败"); }
    finally { setThreadSaving(false); }
  }

  function exportCodex() {
    if (!data) return;
    const markdown = data.codex.map((entry) => {
      const headings = entry.category.split(" / ").map((part, index) => `${"#".repeat(Math.min(index + 1, 6))} ${part}`).join("\n\n");
      const level = Math.min(entry.category.split(" / ").length + 1, 6);
      const facts = entry.facts.length ? `\n\n${entry.facts.map((fact) => `- ${fact.label}：${fact.value}`).join("\n")}` : "";
      return `${headings}\n\n${"#".repeat(level)} ${entry.name}\n\n${entry.summary}${facts}`;
    }).join("\n\n---\n\n");
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${data.project.title}-${currentBranch?.name}-世界百科.md`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function downloadManuscript(format: "txt" | "md") {
    if (!data) return;
    const content = format === "txt"
      ? [`《${data.project.title}》`, `类型：${data.project.genre}`, "", ...data.chapters.flatMap((item) => [`第${item.chapterNumber}章 ${item.title}`, "", item.body, "", ""] )].join("\n")
      : [`# ${data.project.title}`, `> 类型：${data.project.genre}`, "", ...data.chapters.flatMap((item) => [`## 第${item.chapterNumber}章 ${item.title}`, "", item.body, ""] )].join("\n");
    const blob = new Blob([`\uFEFF${content}`], { type: format === "txt" ? "text/plain;charset=utf-8" : "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url;
    anchor.download = `${[data.project.title,currentBranch?.name].join("-").replace(/[\\/:*?"<>|]/g, "-")}.${format}`; anchor.click(); URL.revokeObjectURL(url); setProjectMenuOpen(false);
  }

  function printManuscriptPdf() {
    if (!data) return;
    const popup = window.open("", "_blank");
    if (!popup) { setError("浏览器阻止了打印窗口，请允许弹出窗口后重试"); return; }
    popup.opener = null;
    const chapters = data.chapters.map((item) => `<article><h2>第${item.chapterNumber}章&emsp;${escapeHtml(item.title)}</h2>${escapeHtml(item.body).split(/\n{2,}/).map((paragraph) => `<p>${paragraph.replace(/\n/g, "<br>")}</p>`).join("")}</article>`).join("");
    popup.document.open();
    popup.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(data.project.title)}</title><style>@page{size:A4;margin:22mm 20mm 24mm}*{box-sizing:border-box}body{margin:0;color:#211d19;font-family:"Noto Serif SC","Source Han Serif SC","Songti SC",SimSun,serif;font-size:12pt;line-height:1.9}.cover{height:240mm;display:grid;place-content:center;text-align:center;page-break-after:always}.cover h1{font-size:30pt;letter-spacing:.12em;margin:0 0 18mm}.cover p{color:#766b61}article{page-break-before:always}article:first-of-type{page-break-before:auto}h2{text-align:center;font-size:20pt;margin:0 0 16mm;letter-spacing:.08em}p{margin:0 0 .9em;text-indent:2em;orphans:2;widows:2}</style></head><body><section class="cover"><h1>${escapeHtml(data.project.title)}</h1><p>${escapeHtml(data.project.genre)} · 共 ${data.chapters.length} 章</p></section>${chapters}<script>window.addEventListener('load',()=>setTimeout(()=>window.print(),250));</script></body></html>`);
    popup.document.close(); setProjectMenuOpen(false);
  }

  async function switchProject(projectId: number) {
    setProjectMenuOpen(false); setError(""); setNavigating(true);
    try { await flushDrafts(); await load(projectId, true); }
    catch (caught) { setError(caught instanceof Error ? caught.message : "切换失败"); }
    finally { setNavigating(false); }
  }

  async function createProject() {
    if (!newProjectTitle.trim() || projectCreating) return;
    setProjectCreating(true);
    try {
      await flushDrafts();
      const response = await fetch("/api/workspace", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "createProject", title: newProjectTitle, genre: newProjectGenre, premise: newProjectPremise }) });
      if (!response.ok) throw new Error((await response.json() as { error?: string }).error ?? "新建小说失败");
      const result = await response.json() as { projectId: number };
      setNewProjectOpen(false); setNewProjectTitle(""); setNewProjectGenre(""); setNewProjectPremise("");
      await load(result.projectId, true);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "新建小说失败"); }
    finally { setProjectCreating(false); }
  }

  async function renameProject() {
    if (!data || !projectActionTitle.trim() || projectActionBusy || navigatingBlocked) return;
    setProjectActionBusy(true); setError("");
    try {
      const response = await fetch("/api/workspace", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "renameProject", projectId: data.project.id, title: projectActionTitle }) });
      if (!response.ok) throw new Error((await response.json() as { error?: string }).error ?? "小说更名失败");
      setProjectAction(null);
      await load(data.project.id);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "小说更名失败"); }
    finally { setProjectActionBusy(false); }
  }

  async function deleteProject() {
    if (!data || projectActionBusy || navigatingBlocked) return;
    setProjectActionBusy(true); setError("");
    try {
      const response = await fetch("/api/workspace", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "deleteProject", projectId: data.project.id }) });
      const result = await response.json() as { error?: string; nextProjectId?: number };
      if (!response.ok || !result.nextProjectId) throw new Error(result.error ?? "删除小说失败");
      setProjectAction(null);
      await load(result.nextProjectId, true);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "删除小说失败"); }
    finally { setProjectActionBusy(false); }
  }

  async function createChapter() {
    setNavigating(true);
    try {
      await flushDrafts();
      const result = await post("createChapter") as { id?: number };
      await load(); if (result.id) selectChapter(result.id);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "新建章节失败"); }
    finally { setNavigating(false); }
  }

  function selectChapter(id:number) {
    setActiveCodexId(null); setActiveChapterId(id);
    if (activeChapterId === id) return;
    setSettlementDraft(null); setChatEdit(null); setMessage(""); setIdeaNotice(""); setChatProgress(null);
    setLastAuthorRequest(null); setAuthorInstruction(""); setAuthorError(""); setRepairOpen(false); setRepairInstruction("");
    setTab("ideas");
  }

  async function selectImportFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setImportEntries(parseCodexMarkdown(await file.text()));
  }

  async function applyImport() {
    if (importEntries.length === 0) return;
    await post("importCodex", { entries: importEntries });
    setImportEntries([]);
    setImportFileName("");
    await load();
  }

  async function worldRequest(body: Record<string, unknown>, signal?: AbortSignal, onText?: (text: string) => void) {
    const response = await fetch("/api/worldbuilding", { method: "POST", headers: { "content-type": "application/json", accept: "application/x-ndjson" }, body: JSON.stringify(body), signal });
    const result = await readAgentResponse<{ run?: WorldRun | null; error?: string }>(response, onText);
    if (!response.ok || !result.run) throw new Error(result.error ?? "世界构建 Agent 操作失败");
    return result.run;
  }

  async function loadWorldRun(projectId: number) {
    try {
      const version = workspaceVersion.current;
      const response = await fetch(`/api/worldbuilding?projectId=${projectId}`);
      const result = await response.json() as { run?: WorldRun | null; error?: string };
      if (!response.ok) throw new Error(result.error ?? "无法读取世界构建任务");
      if (workspaceVersion.current === version) setWorldRun(result.run ?? null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "无法读取世界构建任务"); }
  }

  async function advanceWorldRun(initial: WorldRun, message: string, signal: AbortSignal) {
    let current = initial;
    let visible = "";
    if (current.status === "paused") current = await worldRequest({ action: "resume", runId: current.id }, signal);
    for (let index = 0; index < 5; index += 1) {
      const previousMessageIds = new Set(current.messages.map((item) => item.id));
      const completedText = visible;
      current = await worldRequest({ action: "step", runId: current.id, message: index === 0 ? message : "" }, signal, (raw) => {
        const message = partialJsonString(raw, "message");
        if (message) setLibrarianChat((items) => items.map((item, itemIndex) => itemIndex === items.length - 1 ? { ...item, text: [completedText, message].filter(Boolean).join("\n\n") } : item));
      });
      const additions = current.messages.filter((item) => item.role === "agent" && !previousMessageIds.has(item.id)).map((item) => item.content);
      if (additions.length) visible = [visible, ...additions].filter(Boolean).join("\n\n");
      setWorldRun(current);
      setLibrarianChat((items) => items.map((item, itemIndex) => itemIndex === items.length - 1 ? { ...item, text: visible } : item));
      if (current.status !== "running") break;
    }
    return current;
  }

  async function askLibrarian(inputOverride?: string, historyOverride?: ChatItem[], forceNew = false) {
    const clean = (inputOverride ?? librarianMessage).trim();
    if (!clean || librarianGenerating) return;
    const history = historyOverride ?? librarianChat;
    const conversation = history.slice(-8);
    setLibrarianChat([...history, { role: "user", text: clean }, { role: "ai", text: "" }]);
    setLibrarianMessage("");
    setChatEdit(null);
    setLibrarianGenerating(true);
    const controller = new AbortController();
    librarianAbortRef.current = controller;
    try {
      const activeRun = !forceNew && worldRun && (worldRun.status !== "completed" || pendingWorldDrafts.length > 0) ? worldRun : null;
      if (activeRun) {
        await advanceWorldRun(activeRun, clean, controller.signal);
        return;
      }
      const started = await worldRequest({ action: "start", projectId: data?.project.id, goal: clean, brief: { kind: "librarian", activeEntryId: codexEntry?.id ?? null, conversation } }, controller.signal);
      setWorldRun(started);
      const finished = await advanceWorldRun(started, "", controller.signal);
      if (finished.drafts.some((draft) => draft.status === "draft")) setLibrarianTab("changes");
    } catch (caught) {
      const message = controller.signal.aborted ? "已停止生成。" : `调用失败：${caught instanceof Error ? caught.message : "未知错误"}`;
      setLibrarianChat((items) => items.map((item, index) => index === items.length - 1 ? { ...item, text: message } : item));
    } finally { librarianAbortRef.current = null; setLibrarianGenerating(false); }
  }

  async function updateWorldDraft(draftId: number, patch: Partial<WorldDraft>) {
    if (!worldRun) return;
    const draft = worldRun.drafts.find((item) => item.id === draftId); if (!draft) return;
    setWorldRun(await worldRequest({ action: "updateDraft", runId: worldRun.id, draftId, name: patch.name ?? draft.name, summary: patch.summary ?? draft.summary, category: patch.category ?? draft.category, impact: patch.impact ?? draft.impact }));
  }

  async function discardWorldDraft(draftId: number) {
    if (!worldRun) return;
    setWorldRun(await worldRequest({ action: "discardDraft", runId: worldRun.id, draftId }));
  }

  async function commitWorldDraft(draftId: number) {
    if (!worldRun) return;
    setWorldRun(await worldRequest({ action: "authorizeCommit", runId: worldRun.id, draftIds: [draftId], userAuthorized: true }));
    await load(data?.project.id);
  }

  async function commitAllWorldDrafts() {
    if (!worldRun || pendingWorldDrafts.length === 0) return;
    setWorldRun(await worldRequest({ action: "authorizeCommit", runId: worldRun.id, draftIds: pendingWorldDrafts.map((draft) => draft.id), userAuthorized: true }));
    await load(data?.project.id);
  }

  async function toggleWorldRun() {
    if (!worldRun) return;
    setWorldRun(await worldRequest({ action: worldRun.status === "paused" ? "resume" : "pause", runId: worldRun.id }));
  }

  function updateChapterIdea(ideaId: number, patch: Partial<ChapterIdea>) {
    setChapterIdeas((items) => items.map((idea) => idea.id === ideaId ? { ...idea, ...patch } : idea));
  }

  function persistCurrentIdeas(items: ChapterIdea[]) {
    if (!chapter) return;
    const normalized = items.map((idea, position) => ({ ...idea, position }));
    setChapterIdeas((all) => [...all.filter((idea) => idea.chapterId !== chapter.id), ...normalized]);
    const saved = ideasSaving.current.catch(() => undefined).then(() => post("saveChapterIdeas", {
      chapterId: chapter.id, items: normalized.map(({ sourceIdeaId, kind, title, content }) => ({ sourceIdeaId, kind, title, content })),
    }));
    ideasSaving.current = saved;
    void saved.catch((error) => setError(error.message || "写作块保存失败"));
    return saved;
  }

  function toggleCandidateIdea(idea: Idea) {
    if (!chapter) return;
    const existing = currentChapterIdeas.find((item) => item.sourceIdeaId === idea.id);
    if (existing) {
      persistCurrentIdeas(currentChapterIdeas.filter((item) => item.id !== existing.id));
      return;
    }
    persistCurrentIdeas([...currentChapterIdeas, { id: -Date.now(), chapterId: chapter.id, sourceIdeaId: idea.id, kind: "idea", title: idea.title, content: idea.summary, position: currentChapterIdeas.length }]);
  }

  function addManualIdea() {
    if (!chapter) return;
    persistCurrentIdeas([...currentChapterIdeas, { id: -Date.now(), chapterId: chapter.id, sourceIdeaId: null, kind: "manual", title: "新 idea", content: "写下这个 idea 在本章中具体要怎样发生…", position: currentChapterIdeas.length }]);
  }

  function dropChapterIdea(targetId: number) {
    if (draggingIdeaId == null || draggingIdeaId === targetId) return;
    const from = currentChapterIdeas.findIndex((idea) => idea.id === draggingIdeaId);
    const to = currentChapterIdeas.findIndex((idea) => idea.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...currentChapterIdeas];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDraggingIdeaId(null);
    persistCurrentIdeas(next);
  }

  async function loadAuthorContext(chapterId: number) {
    const version = ++contextVersion.current;
    try {
      const response = await fetch(`/api/ai/author?chapterId=${chapterId}`);
      const preview = response.ok ? await response.json() as AuthorContextPreview : null;
      if (version === contextVersion.current) setAuthorContext(preview);
    } catch { if (version === contextVersion.current) setAuthorContext(null); }
  }

  function stopAuthor() { authorAbortRef.current?.abort(); }

  async function runAuthor(mode: "replace" | "append" | "repair", instruction: string, baseOverride?: string) {
    const isRepair = mode === "repair";
    if (!chapter || saving || settlementGenerating || chapter.status === "canon" || (!isRepair && currentChapterIdeas.length === 0) || generating || repairing) return false;
    const baseBody = baseOverride ?? chapter.body;
    if (!isRepair) setLastAuthorRequest({ mode, instruction, baseBody });
    setAuthorError("");
    if (isRepair) setRepairing(true); else setGenerating(true);
    const abortController = new AbortController();
    authorAbortRef.current = abortController;
    const prefix = mode === "append" && baseBody.trim() ? `${baseBody.trimEnd()}\n\n` : "";
    let generated = "";
    let streamError = "";
    try {
      await ideasSaving.current;
      const response = await fetch("/api/ai/author", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chapterId: chapter.id, instruction, mode, currentBody: baseBody }), signal: abortController.signal });
      if (!response.ok) throw new Error((await response.json() as { error?: string }).error ?? "作者 AI 调用失败");
      if (!response.body) throw new Error("模型没有返回响应流");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as { type: string; text?: string; error?: string; context?: AuthorContextPreview };
          if (event.type === "meta" && event.context) setAuthorContext({ ...event.context, model: aiSettings.authorModel || aiSettings.defaultModel || "当前模型" });
          if (event.type === "delta" && event.text) {
            generated += event.text;
            updateChapter({ body: `${prefix}${generated}` });
          }
          if (event.type === "error") streamError = event.error ?? "作者 AI 调用失败";
        }
      }
      if (streamError) throw new Error(streamError);
      if (!generated.trim()) throw new Error("作者 AI 没有返回正文");
      return true;
    } catch (caught) {
      if (abortController.signal.aborted) setAuthorError("已停止生成，当前已生成内容予以保留。");
      else setAuthorError(caught instanceof Error ? caught.message : "作者 AI 调用失败");
      return false;
    } finally {
      authorAbortRef.current = null;
      if (isRepair) setRepairing(false); else setGenerating(false);
    }
  }

  async function generateDraft() {
    await runAuthor(authorMode, authorInstruction);
  }

  async function retryAuthorDraft() {
    if (!lastAuthorRequest) return;
    await runAuthor(lastAuthorRequest.mode, lastAuthorRequest.instruction, lastAuthorRequest.baseBody);
  }

  async function repairChapter() {
    if (!repairInstruction.trim()) return;
    const success = await runAuthor("repair", repairInstruction);
    if (success) { setRepairOpen(false); setRepairInstruction(""); }
  }

  async function post(action: string, payload: Record<string, unknown> = {}) {
    const response = await fetch("/api/workspace", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, projectId: data?.project.id, ...payload }) });
    if (!response.ok) throw new Error((await response.json() as { error?: string }).error ?? "操作失败");
    return response.json();
  }

  async function loadAiSettings() {
    try {
      const response = await fetch("/api/settings");
      if (response.ok) setAiSettings(await response.json() as AiSettings);
    } catch { /* The writing workspace remains usable without an AI provider. */ }
  }

  async function loadAiLogs() {
    setLogsLoading(true);
    try {
      const response = await fetch(`/api/logs?limit=50${data?.project.id ? `&projectId=${data.project.id}` : ""}`);
      if (!response.ok) throw new Error("无法读取调用日志");
      const result = await response.json() as { logs: AiCallLog[] };
      setAiLogs(result.logs);
      setActiveLogId((current) => current ?? result.logs[0]?.id ?? null);
    } catch (caught) {
      setConnectionState({ kind: "error", message: caught instanceof Error ? caught.message : "读取日志失败" });
    } finally { setLogsLoading(false); }
  }

  async function settingsRequest(action: "save" | "test") {
    setSettingsSaving(true);
    setConnectionState({ kind: "idle", message: "" });
    try {
      const response = await fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...aiSettings, apiKey: apiKeyInput }) });
      const result = await response.json() as { error?: string; message?: string; settings?: AiSettings; models?: string[] };
      if (!response.ok) throw new Error(result.error ?? "设置操作失败");
      if (action === "test") setAvailableModels(result.models ?? []);
      if (action === "save" && result.settings) {
        setAiSettings(result.settings);
        setApiKeyInput("");
        setConnectionState({ kind: "success", message: "设置已保存在本地" });
      } else setConnectionState({ kind: "success", message: result.message ?? "连接成功" });
    } catch (caught) {
      setConnectionState({ kind: "error", message: caught instanceof Error ? caught.message : "操作失败" });
    } finally { setSettingsSaving(false); }
  }

  function updateAgentConfig(patch: Partial<AgentConfig>) {
    setAiSettings((settings) => ({ ...settings, agents: { ...settings.agents, [activeAgent]: { ...settings.agents[activeAgent], ...patch } } }));
  }

  async function saveChapter() {
    if (!chapter) return;
    setSaving(true);
    try {
      await post("saveChapter", { chapterId: chapter.id, title: chapter.title, body: chapter.body });
      if (draftEdits.current.get(chapter.id) === chapter) draftEdits.current.delete(chapter.id);
      setTimeout(() => setSaving(false), 350);
    } catch (caught) { setSaving(false); setError(caught instanceof Error ? caught.message : "保存失败"); }
  }

  async function prepareSettlement() {
    if (!chapter || generating || repairing || settlementGenerating) return;
    const orderError = settlementOrderError(data?.chapters ?? [], chapter.chapterNumber);
    if (orderError) { setError(orderError); return; }
    if (!chapter.body.trim()) { setError("章节正文不能为空"); return; }
    setSettlementGenerating(true); setSettlementPreview(""); setError(""); setTab("settle");
    try {
      const response = await fetch("/api/ai/settlement", { method: "POST", headers: { "content-type": "application/json", accept: "application/x-ndjson" }, body: JSON.stringify({ projectId: data?.project.id, chapterId: chapter.id, title: chapter.title, body: chapter.body }) });
      const result = await readAgentResponse<{ draft?: SettlementDraft; error?: string }>(response, (raw) => setSettlementPreview(partialJsonString(raw, "summary")));
      if (!response.ok || !result.draft) throw new Error(result.error ?? "图书管理员没有生成记忆结算");
      setSettlementDraft(result.draft);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "记忆结算失败"); }
    finally { setSettlementGenerating(false); }
  }

  async function confirmChapter() {
    if (!chapter || !settlementDraft || settlementDraft.chapterId !== chapter.id) return;
    setSaving(true); setError("");
    try {
      await flushDrafts();
      await post("confirmChapter", { chapterId: chapter.id, title: chapter.title, body: chapter.body, memory: settlementDraft.memory, stageSummary: settlementDraft.stageSummary, novelSummary: settlementDraft.novelSummary });
      draftEdits.current.delete(chapter.id);
      setSettlementDraft(null);
      await load(); setTab("settle");
    } catch (caught) { setError(caught instanceof Error ? caught.message : "确认失败"); }
    finally { setSaving(false); }
  }

  function updateSettlementThread(index: number, patch: Partial<ThreadUpdate>) {
    if (!settlementDraft) return;
    const threadUpdates = [...settlementDraft.memory.threadUpdates];
    threadUpdates[index] = { ...threadUpdates[index], ...patch };
    setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, threadUpdates } });
  }

  function removeSettlementThread(index: number) {
    if (!settlementDraft) return;
    setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, threadUpdates: settlementDraft.memory.threadUpdates.filter((_, itemIndex) => itemIndex !== index) } });
  }

  function updateSession(messages: ChatItem[], cards: Idea[]) {
    if (!chapter) return;
    setData((d) => d && ({...d, sessions:{...d.sessions, [chapter.id]:{messages, candidates:cards}}}));
  }

  async function generateIdeas(inputOverride?: string, historyOverride?: ChatItem[], mode: IdeaMode = "chat") {
    const clean = (inputOverride ?? message).trim();
    const history = historyOverride ?? chat;
    if (!chapter || ideaGenerating || ideaContextClearing || navigating || (mode === "chat" ? !clean : !history.length)) return;
    const question: ChatItem = {role:"user",text:clean};
    const streaming = (text:string) => {
      setChatProgress([...history,question,{role:"ai",text}]);
      if (text.length === 0) requestAnimationFrame(() => discussionEnd.current?.scrollIntoView({block:"nearest"}));
    };
    if (mode === "chat") { streaming(""); setMessage(""); }
    setChatEdit(null); setIdeaMode(mode); setIdeaNotice(""); setError("");
    try {
      await ideasSaving.current;
      const response = await fetch("/api/ai/idea", {
        method:"POST", headers:{"content-type":"application/json",accept:"application/x-ndjson"},
        body: JSON.stringify({projectId:data?.project.id,chapterId:chapter.id,currentBody:chapter.body,currentTitle:chapter.title, mode, message:mode === "chat" ? clean : "", conversation:history}),
      });
      const result = await readAgentResponse<{outline?:ChapterOutlineResult; ideas?:Idea[]; reply?:string}>(response, mode === "chat" ? streaming : undefined);
      if (mode === "chat" && result.reply) {
        updateSession([...history,question,{role:"ai",text:result.reply}], candidates);
      } else if (mode === "ideas" && result.ideas) {
        updateSession(history,result.ideas);
      } else if (mode === "outline" && result.outline) {
        const old = currentChapterIdeas.find((item) => item.kind === "outline");
        const block: ChapterIdea = { id:old?.id ?? -Date.now(), chapterId:chapter.id, sourceIdeaId:null, kind:"outline",
          title:result.outline.title, content:result.outline.content, position:0 };
        try {
          await persistCurrentIdeas([block,...currentChapterIdeas.filter((item) => item.kind !== "outline")]);
        } catch (error) {
          setChapterIdeas((items) => [...items.filter((item) => item.chapterId !== chapter.id),...currentChapterIdeas]);
          ideasSaving.current = Promise.resolve();
          throw error;
        }
        setIdeaNotice("已更新本章写作台中的脉络");
        void loadAuthorContext(chapter.id);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "生成失败");
      if (mode === "chat") setMessage((current) => current || clean);
    } finally {
      setIdeaMode(null); setChatProgress(null);
      requestAnimationFrame(() => discussionEnd.current?.scrollIntoView({block:"nearest"}));
    }
  }

  async function pinMessage(index:number) {
    const messages = chat.map((item,i) => i === index ? {...item,pinned:!item.pinned} : item);
    setIdeaContextClearing(true);
    try {
      await post("saveIdeaSession",{chapterId:chapter?.id,messages});
      updateSession(messages,candidates);
    } catch { setError("标记保存失败，请重试"); }
    finally { setIdeaContextClearing(false); }
  }

  async function clearIdeaContext() {
    if (ideaGenerating || ideaContextClearing || !chapter) return;
    setIdeaContextClearing(true);
    try {
      await post("clearIdeaContext",{chapterId:chapter.id});
      updateSession([],[]);
      setMessage(""); setIdeaNotice(""); setChatEdit(null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "清除点子王上下文失败"); }
    finally { setIdeaContextClearing(false); }
  }

  function beginChatEdit(scope: ChatEdit["scope"], index: number, text: string) {
    setChatEdit({ scope, index, text });
  }

  function submitChatEdit() {
    if (!chatEdit?.text.trim()) return;
    if (chatEdit.scope === "idea") void generateIdeas(chatEdit.text, chat.slice(0, chatEdit.index));
    else void askLibrarian(chatEdit.text, librarianChat.slice(0, chatEdit.index), true);
  }

  function retryChatReply(scope: ChatEdit["scope"], aiIndex: number) {
    const items = scope === "idea" ? chat : librarianChat;
    let userIndex = aiIndex - 1;
    while (userIndex >= 0 && items[userIndex].role !== "user") userIndex -= 1;
    if (userIndex < 0) return;
    const input = items[userIndex].text;
    if (scope === "idea") void generateIdeas(input, items.slice(0, userIndex));
    else void askLibrarian(input, items.slice(0, userIndex), true);
  }

  if (error && !data) return <div className="error-state">{error}<button className="quiet-button" onClick={() => { setError(""); void load(); }}>重试</button></div>;
  if (!data || !chapter || !currentBranch) return <div className="loading">正在打开你的故事世界…</div>;

  return (
    <main className="app-shell" data-font={fontSize}>
      <header className="topbar">
        <div className="brand"><div className="brand-mark">梦</div><h1>白日梦</h1></div>
        <div className="project-switcher"><button disabled={navigatingBlocked} className={`book-switch ${projectMenuOpen ? "active" : ""}`} onClick={() => setProjectMenuOpen((open) => !open)}><span>作品</span><strong>《{data.project.title}》</strong><span>⌄</span></button>{projectMenuOpen && <div className="project-menu"><div className="project-menu-head"><strong>小说项目</strong><span>{data.projects.length} 本</span></div><div className="project-list">{data.projects.map((project) => <button key={project.id} className={data.branches.some((b) => b.projectId === project.id) ? "active" : ""} disabled={navigatingBlocked} onClick={() => void switchProject(data.branches.some((b) => b.projectId === project.id) ? data.project.id : project.id)}><span><b>《{project.title}》</b><small>{project.genre || "未分类"} · {project.chapterCount} 章 · {Number(project.wordCount).toLocaleString()} 字</small></span>{data.branches.some((b) => b.projectId === project.id) && <i>当前</i>}</button>)}</div><button className="new-project-button" disabled={navigatingBlocked} onClick={() => { setProjectMenuOpen(false); setNewProjectOpen(true); }}>＋ 新建小说</button><div className="project-manage"><span>管理当前小说</span><div><button onClick={() => { setProjectMenuOpen(false); setProjectActionTitle(data.project.title); setProjectAction("rename"); }}>更名</button><button className="danger" disabled={navigatingBlocked || data.projects.length <= 1} title={data.projects.length <= 1 ? "至少需要保留一本小说" : ""} onClick={() => { setProjectMenuOpen(false); setProjectAction("delete"); }}>删除</button></div></div><div className="project-export"><span>导出当前分支 · {currentBranch.name}</span><div><button onClick={() => downloadManuscript("txt")}>TXT</button><button onClick={() => downloadManuscript("md")}>Markdown</button><button onClick={printManuscriptPdf}>PDF / 打印</button></div></div></div>}</div>
        <button className="branch-switch" disabled={navigatingBlocked} onClick={() => {setProjectMenuOpen(false); setBranchDialog("list");}} aria-label={`分支与回溯 · ${currentBranch.name}`}>
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="5" cy="4" r="2"/><circle cx="5" cy="16" r="2"/><circle cx="15" cy="5" r="2"/><path d="M5 6v8m0 0c0-5 10 0 10-7"/></svg>
          <strong>{currentBranch.name}</strong>⌄
        </button>
        <div className="top-spacer" />
        <button className={`status-pill status-button ${aiSettings.hasApiKey ? "configured" : ""}`} onClick={() => {setSettingsSection("connection"); setSettingsOpen(true);}}>{aiSettings.hasApiKey ? `${aiSettings.provider} · 已配置` : "AI 未配置"}</button>
        <button className="quiet-button" onClick={() => setActiveCodexId(data.codex[0]?.id ?? null)}>世界百科</button>
        <button className="quiet-button settings-trigger" onClick={() => {setSettingsSection("appearance"); setSettingsOpen(true);}}>设置</button>
      </header>
      {error && <div className="workspace-error" role="alert"><span>{error}</span><button aria-label="关闭错误提示" onClick={() => setError("")}>×</button></div>}

      <div className="workspace">
        <aside className="sidebar">
          <div className="section-label">WORLD CODEX</div>
          {codexTree.map(({ root, entries, categories }) => <div className="codex-tree-group" key={root}><button className={`tree-button codex-root ${expandedCodexRoots.has(root) ? "expanded" : ""}`} onClick={() => { setExpandedCodexRoots((current) => { const next = new Set(current); if (next.has(root)) next.delete(root); else next.add(root); return next; }); if (entries[0]) setActiveCodexId(entries[0].id); }}><span>{CODEX_ROOT_ICONS[root]}</span>{root}<span className="count">{entries.length}</span><i>{expandedCodexRoots.has(root) ? "⌄" : "›"}</i></button>{expandedCodexRoots.has(root) && categories.map((category) => { const categoryEntries = entries.filter((entry) => entry.category === category); const subpath = category.split(" / ").slice(1); return <div className="codex-category-group" key={category}>{subpath.length > 0 && <div className="codex-branch" style={{ paddingLeft: `${22 + Math.max(0, subpath.length - 1) * 12}px` }}><span>└</span>{subpath.join(" / ")}</div>}{categoryEntries.map((entry) => <button key={entry.id} className={`tree-button codex-leaf ${activeCodexId === entry.id ? "active" : ""}`} style={{ paddingLeft: `${28 + subpath.length * 12}px` }} onClick={() => setActiveCodexId(entry.id)}><span className="tree-dot" />{entry.name}</button>)}</div>; })}</div>)}

          <div className="section-label section-label-action"><span>STORY THREADS</span><button aria-label="添加核心线索" title="添加核心线索" onClick={openNewThread}>＋</button></div>
          {data.threads.map((thread) => <button key={thread.id} className="tree-button ledger-item" title={thread.lastAdvancedChapter > 0 ? `最近在第 ${thread.lastAdvancedChapter} 章推进` : "尚未在正文中推进"} onClick={() => setThreadEditor({ ...thread })}><span>⌁</span><span>{thread.title}</span><span className="count">{threadStatusLabel(thread.status)}{thread.lastAdvancedChapter > 0 ? ` · ${thread.lastAdvancedChapter}章` : ""}</span></button>)}
          {data.threads.length === 0 && <button className="tree-button thread-empty" onClick={openNewThread}><span>＋</span>添加第一条核心线索</button>}

          <div className="section-label">MANUSCRIPT</div>
          {data.chapters.map((item) => {
            const checkpoint = data.points.find((p) => p.kind === "chapter" && p.chapterNumber === item.chapterNumber);
            return <div className="chapter-row" key={item.id}>
              <button disabled={navigatingBlocked} className={`tree-button ${!activeCodexId && activeChapterId === item.id ? "active" : ""}`} onClick={() => selectChapter(item.id)}>
                <span>{String(item.chapterNumber).padStart(2, "0")}</span>{item.title}
                {isBlankDraft(item) ? <span className="chapter-empty" title="结算后续章节时会自动跳过">空白</span>
                  : <span className={`chapter-state ${item.status}`} />}
              </button>
              {checkpoint && <button className="point-link" disabled={navigatingBlocked} aria-label={`回溯第 ${item.chapterNumber} 章`} title="重写本章或从章末续写" onClick={() => setBranchDialog(checkpoint)}>↶</button>}
            </div>;
          })}
          <button className="tree-button" disabled={navigatingBlocked} onClick={() => void createChapter()}><span>＋</span>新建章节</button>

          <div className="sidebar-footer"><strong>{data.chapters.reduce((sum, item) => sum + (item.body?.replace(/\s/g, "").length ?? item.wordCount), 0).toLocaleString()}</strong><span>全书字数 · {data.chapters.length} 章</span></div>
        </aside>

        <section className="editor-area">
          {codexEntry ? (
            <article className="codex-page">
              <div className="codex-page-top"><div className="breadcrumb">世界百科 / {codexEntry.category}</div><span>《{data.project.title}》百科 · 当前版本</span></div>
              <div className="codex-icon">{codexEntry.name.slice(0, 1)}</div>
              <input className="codex-title-input" aria-label="百科条目标题" value={codexEntry.name} onChange={(event) => updateCodexEntry({ name: event.target.value })} />
              <div className="codex-entry-meta"><span className="canon-badge">已确认正史</span><button className="secondary-button codex-save" onClick={() => void saveCodexEntry()}>{codexSaving ? "保存中…" : "保存修改"}</button></div>
              <textarea className="codex-summary-editor" aria-label="百科条目内容" value={codexEntry.summary} onChange={(event) => updateCodexEntry({ summary: event.target.value })} />
              <div className="fact-grid">{codexEntry.facts.map((fact) => <div className="fact-card" key={fact.label}><label>{fact.label}</label><strong>{fact.value}</strong></div>)}</div>
              <div className="source-card"><h3>来源证据</h3><p>{codexEntry.source}</p></div>
            </article>
          ) : (
            <div className="editor-wrap">
              <div className="breadcrumb">正文 / {data.project.title} / 第 {chapter.chapterNumber} 章</div>
              <section className="author-console" aria-label="作者 AI 写作台">
                <div className="author-console-head">
                  <div><span className="author-avatar">作</span><span><strong>作者 AI</strong><small>本章写作台 · 按下列顺序使用脉络和点子</small></span></div>
                  <div className="author-head-actions"><button className="context-link" onClick={() => { void loadAuthorContext(chapter.id); setTab("context"); }}><span className={authorContext ? "context-ready" : "context-pending"} />{authorContext ? "上下文已编译 · 查看" : "编译上下文"}</button></div>
                </div>
                <div className="used-ideas-head"><span>本章脉络与点子</span><small>{currentChapterIdeas.length} 个块 · 拖动决定输入顺序</small></div>
                <fieldset className="used-ideas" disabled={ideaMode === "outline"}>
                  {currentChapterIdeas.map((idea, index) => (
                    <article className={`used-idea ${idea.kind === "outline" ? "outline" : ""} ${draggingIdeaId === idea.id ? "dragging" : ""}`} key={idea.id} draggable={ideaMode !== "outline"} onDragStart={() => setDraggingIdeaId(idea.id)} onDragEnd={() => setDraggingIdeaId(null)} onDragOver={(event) => event.preventDefault()} onDrop={() => dropChapterIdea(idea.id)}>
                      <div className="used-idea-top"><span className="drag-grip" title="拖动排序">⠿</span><span className="idea-order">{idea.kind === "outline" ? "纲" : String(index + 1).padStart(2, "0")}</span><div><button aria-label={`删除 ${idea.title}`} onClick={() => persistCurrentIdeas(currentChapterIdeas.filter((item) => item.id !== idea.id))}>×</button></div></div>
                      <input aria-label="Idea 标题" value={idea.title} onChange={(event) => updateChapterIdea(idea.id, { title: event.target.value })} onBlur={() => persistCurrentIdeas(currentChapterIdeas)} />
                      <textarea aria-label="Idea 内容" value={idea.content} onChange={(event) => updateChapterIdea(idea.id, { content: event.target.value })} onBlur={() => persistCurrentIdeas(currentChapterIdeas)} />
                    </article>
                  ))}
                  <button className="empty-idea" onClick={addManualIdea}>＋ 手动添加一个 idea 块</button>
                </fieldset>
                <div className="author-prompt-row">
                  <div className="author-prompt-main"><textarea aria-label="给作者 AI 的写作要求" value={authorInstruction} onChange={(event) => setAuthorInstruction(event.target.value)} placeholder="补充本章的语气、节奏或必须遵守的要求…" /><div className="author-generation-options"><div className="generation-mode" aria-label="正文写入方式"><button className={authorMode === "replace" ? "active" : ""} onClick={() => setAuthorMode("replace")}>替换整章</button><button className={authorMode === "append" ? "active" : ""} onClick={() => setAuthorMode("append")}>接在正文后</button></div>{lastAuthorRequest && !generating && <button className="retry-generation" onClick={() => void retryAuthorDraft()}>重新生成上一次</button>}</div></div>
                  <button className={`generate-button ${generating ? "stop" : ""}`} disabled={saving || settlementGenerating || ideaMode === "outline" || chapter.status === "canon" || (!generating && currentChapterIdeas.length === 0)} onClick={() => generating ? stopAuthor() : void generateDraft()}><span>{generating ? "停止生成" : "生成正文"}</span><small>{generating ? "保留已经生成的部分" : `${currentChapterIdeas.length} 个写作块 · ${authorMode === "replace" ? "替换" : "追加"}`}</small></button>
                </div>
                {authorError && <div className="author-error"><span>{authorError}</span><button onClick={() => setAuthorError("")}>×</button></div>}
              </section>
              <div className="chapter-meta chapter-meta-after-console"><span className={chapter.status === "canon" ? "canon-badge" : "draft-badge"}>{chapter.status === "canon" ? "正史" : "草稿"}</span><span className="status-pill">当前分支 · {currentBranch.name}</span></div>
              <input className="chapter-title" readOnly={!!point || saving || settlementGenerating} aria-label="章节标题" value={chapter.title} onChange={(event) => updateChapter({ title: event.target.value })} />
              <div className="editor-toolbar"><button className="toolbar-button"><b>B</b></button><button className="toolbar-button"><i>I</i></button><button className="toolbar-button">“</button><span className="toolbar-divider" /><button className={`toolbar-button repair-trigger ${repairOpen ? "active" : ""}`} onClick={() => setRepairOpen((open) => !open)}>修缮</button><span className="word-count">{wordCount.toLocaleString()} 字</span></div>
              {repairOpen && <div className="repair-panel"><div><strong>修缮当前章节</strong><span>告诉作者 AI 想怎样修改正文</span></div><textarea aria-label="修缮提示词" value={repairInstruction} onChange={(event) => setRepairInstruction(event.target.value)} placeholder="例如：精简重复描写，增强林默发现坐标时的不安，但不要增加新设定…" /><button className={`repair-submit ${repairing ? "stop" : ""}`} disabled={(!repairInstruction.trim() && !repairing) || chapter.status === "canon"} onClick={() => repairing ? stopAuthor() : void repairChapter()}>{repairing ? "停止修缮" : "修缮正文"}</button><button className="repair-close" aria-label="关闭修缮" disabled={repairing} onClick={() => setRepairOpen(false)}>×</button></div>}
              <textarea className="prose-editor" readOnly={!!point || saving || settlementGenerating} aria-label="章节正文" value={chapter.body} onChange={(event) => updateChapter({ body: event.target.value })} />
              <div className="editor-actions">{point ? <button className="secondary-button" disabled={navigatingBlocked} onClick={() => setBranchDialog(point)}>回溯与分支</button> : <button className="secondary-button" onClick={() => void saveChapter()}>{saving ? "保存中…" : "保存草稿"}</button>}<button className="primary-button" disabled={chapter.status === "canon" || saving || generating || repairing || settlementGenerating || ideaGenerating} onClick={() => void prepareSettlement()}>{chapter.status === "canon" ? "已进入正史" : settlementGenerating ? "图书管理员结算中…" : settlementDraft?.chapterId === chapter.id ? "重新生成记忆结算" : "确认本章并结算"}</button></div>
            </div>
          )}
        </section>

        <aside className="assistant-panel">
          {codexEntry ? <>
            <div className="panel-tabs librarian-tabs">
              {([['chat','图书管理员'],['changes','变更草稿'],['transfer','导入导出']] as const).map(([key,label]) => <button key={key} className={`panel-tab ${librarianTab === key ? "active" : ""}`} onClick={() => setLibrarianTab(key)}>{label}{key === "changes" && pendingWorldDrafts.length > 0 ? <i className="tab-notice" /> : null}</button>)}
            </div>
            <div className="panel-content">
              {librarianTab === "chat" && <>
                <div className="panel-kicker">WORLD LIBRARIAN</div><h2 className="panel-heading">维护这个世界的真相</h2><p className="panel-copy">图书管理员可以搭建设定、增加人物和分析修改影响，但不会未经确认写入百科。</p>
                {librarianChat.map((item, index) => <div className={`chat-bubble ${item.role} ${librarianGenerating && index === librarianChat.length - 1 ? "streaming" : ""}`} key={index}>{chatEdit?.scope === "librarian" && chatEdit.index === index ? <div className="chat-edit"><textarea aria-label="修改消息" value={chatEdit.text} onChange={(event) => setChatEdit({ ...chatEdit, text: event.target.value })} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") submitChatEdit(); }} /><div><span>重新发送后，后续对话将被替换</span><button onClick={() => setChatEdit(null)}>取消</button><button disabled={!chatEdit.text.trim()} onClick={submitChatEdit}>重新发送</button></div></div> : <><div className="chat-bubble-text">{item.text || "正在检查百科与正史…"}</div><div className="chat-message-actions">{item.role === "user" ? <button disabled={librarianGenerating} onClick={() => beginChatEdit("librarian", index, item.text)}>修改</button> : index > 0 && <button disabled={librarianGenerating} onClick={() => retryChatReply("librarian", index)}>↻ 重试</button>}</div></>}</div>)}
                {worldRun && (worldRun.status !== "completed" || pendingWorldDrafts.length > 0) && <div className="librarian-run-card"><div className="run-card-head"><span className={`run-state ${worldRun.status}`} /> <div><b>{worldRun.phase}</b><small>{worldRun.status === "running" ? "Agent 正在推进" : worldRun.status === "waiting_user" ? "等待你的决定" : worldRun.status === "checkpoint" ? "阶段检查点" : worldRun.status === "paused" ? "已暂停" : "任务已完成"}</small></div><em>{worldRun.tasks.filter((task) => task.status === "completed").length}/{worldRun.tasks.length || 1}</em></div><div className="run-progress"><i style={{ width: `${Math.round(worldRun.tasks.filter((task) => task.status === "completed").length / Math.max(1, worldRun.tasks.length) * 100)}%` }} /></div>{worldRun.questions.length > 0 && <div className="run-question">{worldRun.questions[0]}</div>}<div className="run-card-foot"><span>{pendingWorldDrafts.length} 项待确认草稿</span>{worldRun.status !== "completed" && <button onClick={() => void toggleWorldRun()}>{worldRun.status === "paused" ? "继续" : "暂停"}</button>}<button onClick={() => setWorldbuilderOpen(true)}>查看计划</button></div></div>}
              </>}
              {librarianTab === "changes" && <>
                <div className="panel-kicker">STAGED CHANGES</div><h2 className="panel-heading">待确认变更</h2><p className="panel-copy">确认后才会成为当前世界百科的新修订。</p>
                {pendingWorldDrafts.length > 0 ? <><div className="draft-batch-bar"><span>共 {pendingWorldDrafts.length} 项变更</span><button className="primary-button" onClick={() => void commitAllWorldDrafts()}>同意并授权全部写入</button></div><div className="world-draft-list">{pendingWorldDrafts.map((draft) => <div className="proposal-card world-draft-card" key={draft.id}><div className="proposal-kind">{draft.operation === "update" ? "修改词条" : "新增词条"} · {draft.sourceTask || worldRun?.phase}</div><label htmlFor={`draft-category-${draft.id}`}>目录</label><input id={`draft-category-${draft.id}`} value={draft.category} onChange={(event) => setWorldRun((run) => run ? { ...run, drafts: run.drafts.map((item) => item.id === draft.id ? { ...item, category: event.target.value } : item) } : run)} onBlur={(event) => void updateWorldDraft(draft.id, { category: event.target.value })} /><label htmlFor={`draft-name-${draft.id}`}>标题</label><input id={`draft-name-${draft.id}`} value={draft.name} onChange={(event) => setWorldRun((run) => run ? { ...run, drafts: run.drafts.map((item) => item.id === draft.id ? { ...item, name: event.target.value } : item) } : run)} onBlur={(event) => void updateWorldDraft(draft.id, { name: event.target.value })} /><label htmlFor={`draft-summary-${draft.id}`}>内容</label><textarea id={`draft-summary-${draft.id}`} value={draft.summary} onChange={(event) => setWorldRun((run) => run ? { ...run, drafts: run.drafts.map((item) => item.id === draft.id ? { ...item, summary: event.target.value } : item) } : run)} onBlur={(event) => void updateWorldDraft(draft.id, { summary: event.target.value })} />{draft.impact && <div className="proposal-impact"><b>影响分析</b>{draft.impact}</div>}{draft.relations.length > 0 && <div className="proposal-impact"><b>关联</b>{draft.relations.join("、")}</div>}<div className="proposal-actions"><button className="secondary-button" onClick={() => void discardWorldDraft(draft.id)}>放弃</button><button className="primary-button" onClick={() => void commitWorldDraft(draft.id)}>同意并授权写入</button></div></div>)}</div></> : <div className="empty-changes"><span>✓</span><strong>没有待确认变更</strong><p>和图书管理员讨论后，变更草稿会先出现在这里。</p></div>}
              </>}
              {librarianTab === "transfer" && <>
                <div className="panel-kicker">PORTABLE CODEX</div><h2 className="panel-heading">导入与导出</h2><p className="panel-copy">每条分支独立维护百科。导出 Markdown 作为版本快照或分享；导入时按目录和标题合并为新修订。</p>
                <div className="transfer-card"><span className="transfer-icon">↓</span><div><strong>导出当前百科</strong><p>通用 Markdown：任意级标题 + 内容</p></div><button onClick={exportCodex}>导出 .md</button></div>
                <label className="transfer-card import-card"><span className="transfer-icon">↑</span><div><strong>导入百科或共享设定</strong><p>{importFileName || "选择 .md 或 .txt 文件"}</p></div><input type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" onChange={(event) => void selectImportFile(event)} /><span className="file-pick">选择文件</span></label>
                {importFileName && <div className="import-preview"><div><strong>导入预览</strong><span>{importEntries.length} 个含正文的条目</span></div>{importEntries.slice(0, 4).map((entry, index) => <div className="import-row" key={`${entry.category}-${entry.name}-${index}`}><span>{entry.category}</span><b>{entry.name}</b></div>)}{importEntries.length > 4 && <small>以及另外 {importEntries.length - 4} 个条目</small>}<button className="primary-button" disabled={importEntries.length === 0} onClick={() => void applyImport()}>合并为百科新修订</button></div>}
                <div className="format-example"><strong>格式示例</strong><pre>{`# 人物\n\n## 林默\n\n雾城气象档案馆修复员……\n\n# 地理\n\n## 雾城\n\n终年被赤潮笼罩的城市……`}</pre></div>
              </>}
            </div>
            {librarianTab === "chat" && <div className="chat-composer"><textarea className="chat-input" aria-label="和图书管理员讨论" value={librarianMessage} onChange={(event) => setLibrarianMessage(event.target.value)} placeholder="讨论、修改设定，或直接交给我一个长期世界构建目标…" /><div className="composer-actions"><span className="demo-label">{aiSettings.librarianModel || aiSettings.defaultModel || "尚未配置模型"} · Agent 会判断任务规模</span><button className={`send-button ${librarianGenerating ? "stop" : ""}`} disabled={!librarianGenerating && !librarianMessage.trim()} onClick={() => librarianGenerating ? librarianAbortRef.current?.abort() : void askLibrarian()}>{librarianGenerating ? "停止" : "发送"}</button></div></div>}
          </> : <>
          <div className="panel-tabs">
            {([['ideas','点子王'],['context','写作上下文'],['settle','记忆结算']] as const).map(([key,label]) => <button key={key} className={`panel-tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}</button>)}
          </div>
          <div className="panel-content">
            {tab === "ideas" && <>
              <div className="idea-panel-head"><div className="panel-kicker">IDEA PARTNER</div><button className="clear-idea-context" disabled={ideaGenerating || ideaContextClearing || (chat.length === 0 && candidates.length === 0 && !message)} title="仅清除本章对话和候选点子，保留写作块与调用日志" onClick={() => void clearIdeaContext()}>{ideaContextClearing ? "清除中…" : "清除上下文"}</button></div><h2 className="panel-heading">先想清楚，再动笔</h2><p className="panel-copy">第 {chapter.chapterNumber} 章的讨论会自动保存。确定方向后，再生成脉络。</p>
              {chat.map((item, index) => <div className={`chat-bubble ${item.role} ${item.pinned ? "pinned" : ""} ${ideaMode === "chat" && index === chat.length - 1 ? "streaming" : ""}`} key={index}>{chatEdit?.scope === "idea" && chatEdit.index === index ? <div className="chat-edit"><textarea aria-label="修改消息" value={chatEdit.text} onChange={(event) => setChatEdit({ ...chatEdit, text: event.target.value })} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") submitChatEdit(); }} /><div><span>重新发送后，后续对话将被替换</span><button onClick={() => setChatEdit(null)}>取消</button><button disabled={!chatEdit.text.trim()} onClick={submitChatEdit}>重新发送</button></div></div> : <><div className="chat-bubble-text">{item.text || "正在思考…"}</div><div className="chat-message-actions">
                  <button aria-pressed={!!item.pinned} disabled={ideaGenerating || ideaContextClearing} onClick={() => void pinMessage(index)}>{item.pinned ? "★ 已标重点" : "☆ 标重点"}</button>
                  {item.role === "user" ? <button disabled={ideaGenerating} onClick={() => beginChatEdit("idea", index, item.text)}>修改</button> : index > 0 && <button disabled={ideaGenerating} onClick={() => retryChatReply("idea", index)}>↻ 重试</button>}</div></>}</div>)}
              <div className="chat-composer inline-composer">
                <textarea className="chat-input" aria-label="和点子王讨论" value={message} onChange={(event) => setMessage(event.target.value)}
                  placeholder="聊聊人物、冲突，或还没想好的剧情方向…" onKeyDown={(e) => {if ((e.ctrlKey || e.metaKey) && e.key === "Enter") void generateIdeas();}} />
                <div className="composer-actions"><span className="demo-label">{aiSettings.ideaModel || aiSettings.defaultModel || "尚未配置模型"}</span>
                  <button className="send-button" disabled={ideaGenerating || ideaContextClearing || !message.trim()} onClick={() => void generateIdeas()}>{ideaMode === "chat" ? "讨论中…" : "发送"}</button>
                </div>
              </div>
              <div className="idea-controls">
                <button className="secondary-button" disabled={!chat.length || ideaGenerating || ideaContextClearing || !!chatEdit} onClick={() => void generateIdeas(undefined, undefined, "ideas")}>{ideaMode === "ideas" ? "提炼中…" : "提炼候选点子"}</button>
                <button className="primary-button" disabled={!chat.length || ideaGenerating || ideaContextClearing || !!chatEdit}
                  title="根据本章已发送的讨论直接更新中栏脉络" onClick={() => void generateIdeas(undefined, undefined, "outline")}>{ideaMode === "outline" ? "生成中…" : "生成章节脉络"}</button>
              </div>
              {ideaNotice && <p className="idea-notice" role="status">{ideaNotice}</p>}
              <div ref={discussionEnd} />
              {candidates.length > 0 && <div className="idea-list-label"><span>候选点子</span><small>勾选后进入写作台</small></div>}
              {candidates.map((idea, index) => { const selected = currentChapterIdeas.some((item) => item.sourceIdeaId === idea.id); return <button aria-pressed={selected} disabled={ideaMode === "outline"} className={`idea-card ${selected ? "selected" : ""}`} key={idea.id} onClick={() => { if (ideaMode !== "outline") toggleCandidateIdea(idea); }}><div className="idea-title"><span className="idea-select">{selected ? "✓" : ""}</span><span className="idea-index">0{index + 1}</span>{idea.title}</div><p>{idea.summary}</p><p>风险：{idea.risk}</p></button>; })}
            </>}
            {tab === "context" && <>
              <div className="panel-kicker">CONTEXT COMPILER</div><h2 className="panel-heading">本章上下文包</h2><p className="panel-copy">展示作者 AI 实际请求中编译的资料类别、条目数与体量；完整原文可在调用日志查看。</p>
              {authorContext ? <><div className="context-block"><h4>本次预算估算</h4><div className="context-row"><span>输入上下文</span><span>约 {authorContext.estimatedInputTokens.toLocaleString()} tokens</span></div><div className="context-row"><span>最大输出</span><span>{authorContext.maxOutputTokens.toLocaleString()} tokens</span></div><div className="budget-bar"><i style={{width:`${Math.min(100, authorContext.estimatedInputTokens / Math.max(1, authorContext.estimatedInputTokens + authorContext.maxOutputTokens) * 100)}%`}} /></div></div><div className="context-block"><h4>实际注入</h4>{authorContext.sections.map((section) => <div className="context-row" key={section.key}><span>{section.label}</span><span>{section.items} 项 · {section.chars.toLocaleString()} 字符</span></div>)}</div><div className="context-block"><h4>调用模型</h4><div className="context-row"><span>作者 AI</span><span>{authorContext.model}</span></div><div className="context-row"><span>上下文总量</span><span>{authorContext.contextChars.toLocaleString()} 字符</span></div></div><div className="context-note"><span className="context-ready" />生成时会重新编译一次，因此最新的 idea 顺序和百科修订会自动生效。</div></> : <div className="context-empty"><span>正在等待可用的上下文</span><button className="secondary-button" onClick={() => void loadAuthorContext(chapter.id)}>重新编译</button></div>}
            </>}
            {tab === "settle" && <>
              <div className="panel-kicker">CANON MEMORY</div><h2 className="panel-heading">正史记忆结算</h2><p className="panel-copy">图书管理员提取“谁做了什么”，并同步更新章节、剧情阶段与全书三级摘要。审核后才会进入正史。</p>
              {settlementGenerating ? <div className="settlement-loading"><span>馆</span><strong>正在阅读本章并整理长期记忆…</strong><p>会核对百科、伏笔和已有分级摘要。</p>{settlementPreview && <p className="settlement-stream-preview">{settlementPreview}</p>}</div> : settlementDraft?.chapterId === chapter.id ? <div className="settlement-draft">
                <label><span>章节摘要</span><textarea value={settlementDraft.memory.summary} onChange={(event) => setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, summary: event.target.value } })} /></label>
                <div className="settlement-section-title"><strong>核心事件</strong><span>{settlementDraft.memory.events.length} 条</span></div>
                {settlementDraft.memory.events.map((memoryEvent, index) => <div className="memory-event" key={index}><div><input aria-label="行动者" value={memoryEvent.actors.join("、")} onChange={(event) => { const events = [...settlementDraft.memory.events]; events[index] = { ...memoryEvent, actors: event.target.value.split(/[、,，]/).map((item) => item.trim()).filter(Boolean) }; setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, events } }); }} /><select aria-label="重要程度" value={memoryEvent.importance} onChange={(event) => { const events = [...settlementDraft.memory.events]; events[index] = { ...memoryEvent, importance: event.target.value as MemoryEvent["importance"] }; setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, events } }); }}><option value="high">重要</option><option value="medium">一般</option><option value="low">次要</option></select></div><input aria-label="做了什么" value={memoryEvent.action} onChange={(event) => { const events = [...settlementDraft.memory.events]; events[index] = { ...memoryEvent, action: event.target.value }; setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, events } }); }} /><input aria-label="行动对象" value={memoryEvent.object} placeholder="行动对象" onChange={(event) => { const events = [...settlementDraft.memory.events]; events[index] = { ...memoryEvent, object: event.target.value }; setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, events } }); }} /><textarea aria-label="事件结果" value={memoryEvent.result} placeholder="事件造成的结果" onChange={(event) => { const events = [...settlementDraft.memory.events]; events[index] = { ...memoryEvent, result: event.target.value }; setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, events } }); }} /><small>{memoryEvent.location || "地点未标注"}{memoryEvent.evidence ? ` · 证据：${memoryEvent.evidence}` : ""}</small></div>)}
                <label><span>状态与知识变化（每行一条）</span><textarea value={[...settlementDraft.memory.stateChanges, ...settlementDraft.memory.knowledgeChanges].join("\n")} onChange={(event) => setSettlementDraft({ ...settlementDraft, memory: { ...settlementDraft.memory, stateChanges: event.target.value.split("\n").map((item) => item.trim()).filter(Boolean), knowledgeChanges: [] } })} /></label>
                <div className="settlement-section-title"><strong>核心线索更新</strong><span>{settlementDraft.memory.threadUpdates.length} 条 · 确认后同步台账</span></div>
                {settlementDraft.memory.threadUpdates.length === 0 ? <div className="thread-update-empty">本章没有识别到需要更新的核心线索。</div> : settlementDraft.memory.threadUpdates.map((update, index) => <div className="thread-update-card" key={`${update.action}-${update.threadId ?? "new"}-${index}`}>
                  <div className="thread-update-head"><strong>{update.action === "create" ? "新建核心线索" : `推进：${data.threads.find((thread) => thread.id === update.threadId)?.title || update.title || `线索 #${update.threadId}`}`}</strong><button aria-label="不应用这条线索更新" onClick={() => removeSettlementThread(index)}>移除</button></div>
                  {update.action === "create" && <><input aria-label="新线索标题" value={update.title} placeholder="核心线索标题" onChange={(event) => updateSettlementThread(index, { title: event.target.value })} /><textarea aria-label="新线索隐藏真相" value={update.hiddenTruth} placeholder="隐藏真相（仅供创作 AI 控制铺垫）" onChange={(event) => updateSettlementThread(index, { hiddenTruth: event.target.value })} /></>}
                  <div className="thread-update-fields"><label><span>更新后状态</span><select value={update.status} onChange={(event) => updateSettlementThread(index, { status: event.target.value })}>{threadStatusOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label><span>回收窗口</span><input value={update.payoffWindow} placeholder={update.action === "advance" ? "留空则保持不变" : "例如：第 16—20 章"} onChange={(event) => updateSettlementThread(index, { payoffWindow: event.target.value })} /></label></div>
                  <textarea aria-label="线索推进说明" value={update.note} placeholder="本章如何推进或埋下这条线索" onChange={(event) => updateSettlementThread(index, { note: event.target.value })} />
                </div>)}
                <label><span>{settlementDraft.stageSummary.title || "剧情阶段摘要"}</span><textarea value={settlementDraft.stageSummary.summary} onChange={(event) => setSettlementDraft({ ...settlementDraft, stageSummary: { ...settlementDraft.stageSummary, summary: event.target.value } })} /></label>
                <label><span>全书摘要</span><textarea value={settlementDraft.novelSummary.summary} onChange={(event) => setSettlementDraft({ ...settlementDraft, novelSummary: { ...settlementDraft.novelSummary, summary: event.target.value } })} /></label>
                <div className="settlement-actions"><button className="secondary-button" disabled={saving} onClick={() => setSettlementDraft(null)}>放弃草稿</button><button className="primary-button" disabled={navigatingBlocked || !settlementDraft.memory.summary.trim() || !settlementDraft.stageSummary.summary.trim() || !settlementDraft.novelSummary.summary.trim()} onClick={() => void confirmChapter()}>{saving ? "写入正史中…" : "确认记忆并进入正史"}</button></div>
              </div> : chapter.status === "canon" && savedChapterMemory ? <div className="saved-memory"><span className="memory-status">已进入长期记忆</span><h3>章节摘要</h3><p>{savedChapterMemory.summary}</p><h3>核心事件</h3>{savedChapterMemory.events.map((memoryEvent, index) => <div className="saved-event" key={index}><b>{memoryEvent.actors.join("、") || "未标注人物"}</b><span>{memoryEvent.action}{memoryEvent.object ? ` ${memoryEvent.object}` : ""}{memoryEvent.result ? `；${memoryEvent.result}` : ""}</span></div>)}{savedChapterMemory.threadUpdates.some((update) => update && typeof update === "object") && <><h3>核心线索更新</h3>{savedChapterMemory.threadUpdates.filter((update) => update && typeof update === "object").map((update, index) => <div className="saved-thread-update" key={`${update.threadId ?? "new"}-${index}`}><b>{update.action === "create" ? `新建：${update.title}` : data.threads.find((thread) => thread.id === update.threadId)?.title || `线索 #${update.threadId}`}</b><span>{threadStatusLabel(update.status)}{update.note ? ` · ${update.note}` : ""}</span></div>)}</>}</div> : <div className="settlement-empty"><span>忆</span><strong>{chapter.status === "canon" ? "本章尚无结构化记忆" : "先生成可审核的记忆结算"}</strong><p>{chapter.status === "canon" ? "旧版没有逐章快照。你可以从升级前存档创建独立分支。" : "正文不会在生成草稿时直接进入正史。"}</p>{legacyWithLaterCanon ? <button className="secondary-button" onClick={() => setBranchDialog("list")}>查看分支与存档</button> : <button className="primary-button" disabled={navigatingBlocked} onClick={() => void prepareSettlement()}>{chapter.status === "canon" ? "补录本章记忆" : "生成记忆结算"}</button>}</div>}
            </>}
          </div>
          </>}
        </aside>
      </div>
      {branchDialog && <BranchDialog current={currentBranch} branches={data.branches} points={data.points}
        initialPoint={branchDialog === "list" ? undefined : branchDialog} run={runBranch} close={() => setBranchDialog(null)} />}
      {settingsOpen && <div className="settings-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}>
        <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <header className="settings-head"><div><span className="settings-mark">Aa</span><span><h2 id="settings-title">设置</h2><p>调整工作台显示、模型连接和 AI 角色参数。</p></span></div><button aria-label="关闭设置" onClick={() => setSettingsOpen(false)}>×</button></header>
          <nav className="settings-tabs"><button className={settingsSection === "appearance" ? "active" : ""} onClick={() => setSettingsSection("appearance")}>外观</button><button className={settingsSection === "connection" ? "active" : ""} onClick={() => setSettingsSection("connection")}>连接与模型</button><button className={settingsSection === "agents" ? "active" : ""} onClick={() => setSettingsSection("agents")}>系统提示词与参数</button><button className={settingsSection === "logs" ? "active" : ""} onClick={() => { setSettingsSection("logs"); void loadAiLogs(); }}>调用日志</button></nav>
          <div className="settings-body">
            {settingsSection === "appearance" ? <div className="appearance-settings">
              <div className="settings-section-title"><span>整体字号</span><small>适用于所有作品和分支</small></div>
              <div className="font-sizes">{([["small","小","原字号"],["medium","中","默认"],["large","大","舒适阅读"]] as const).map(([size,label,desc]) =>
                <button key={size} aria-pressed={fontSize === size} onClick={() => selectSize(size)}><b>{label}</b><small>{desc}</small></button>)}</div>
              <div className="font-preview"><strong>正文预览</strong><p>雨从傍晚开始下。林默抬起头，雨幕尽头，旧天文台只剩下一道模糊的黑色剪影。</p>
              <div className="chat-bubble ai">让他先发现那颗缺了角的星，真相可以再等一章。</div></div>
            </div> : settingsSection === "connection" ? <>
              <div className="settings-section-title"><span>连接</span><small>密钥保存在本机数据库，页面不会再次返回原文</small></div>
              <div className="settings-grid two"><label><span>服务名称</span><input value={aiSettings.provider} onChange={(event) => setAiSettings({ ...aiSettings, provider: event.target.value })} placeholder="例如：OpenAI、DeepSeek、本地 Ollama" /></label><label><span>Base URL</span><input value={aiSettings.baseUrl} onChange={(event) => { setAiSettings({ ...aiSettings, baseUrl: event.target.value }); setAvailableModels([]); }} placeholder="https://example.com/v1" /></label></div>
              <label className="settings-field"><span>API Key</span><div className="key-input"><input type={showApiKey ? "text" : "password"} value={apiKeyInput} onChange={(event) => { setApiKeyInput(event.target.value); setAvailableModels([]); }} placeholder={aiSettings.hasApiKey ? `已保存 ${aiSettings.apiKeyHint} · 留空则保持不变` : "sk-…"} autoComplete="new-password" /><button onClick={() => setShowApiKey((show) => !show)}>{showApiKey ? "隐藏" : "显示"}</button></div></label>
              <div className="settings-section-title"><span>模型分配</span><small>{availableModels.length ? `已获取 ${availableModels.length} 个模型` : "请先测试连接以获取模型列表"}</small></div>
              <label className="settings-field"><span>默认模型</span><select value={aiSettings.defaultModel} disabled={!modelChoices.length} onChange={(event) => setAiSettings({ ...aiSettings, defaultModel: event.target.value })}><option value="">{modelChoices.length ? "请选择默认模型" : "尚未获取模型列表"}</option>{modelChoices.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>
              <div className="agent-models">
                <label><span className="agent-dot idea">点</span><span><b>点子王</b><small>讨论剧情、提炼点子与生成章节脉络</small></span><select value={aiSettings.ideaModel} disabled={!modelChoices.length} onChange={(event) => setAiSettings({ ...aiSettings, ideaModel: event.target.value })}><option value="">使用默认模型</option>{modelChoices.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>
                <label><span className="agent-dot author">作</span><span><b>作者 AI</b><small>正文生成与修缮</small></span><select value={aiSettings.authorModel} disabled={!modelChoices.length} onChange={(event) => setAiSettings({ ...aiSettings, authorModel: event.target.value })}><option value="">使用默认模型</option>{modelChoices.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>
                <label><span className="agent-dot librarian">馆</span><span><b>图书管理员</b><small>百科搭建与一致性检查</small></span><select value={aiSettings.librarianModel} disabled={!modelChoices.length} onChange={(event) => setAiSettings({ ...aiSettings, librarianModel: event.target.value })}><option value="">使用默认模型</option>{modelChoices.map((model) => <option key={model} value={model}>{model}</option>)}</select></label>
              </div>
            </> : settingsSection === "agents" ? <>
              <div className="agent-config-tabs">{(Object.keys(agentMeta) as AgentKey[]).map((key) => <button key={key} className={activeAgent === key ? "active" : ""} onClick={() => setActiveAgent(key)}><span className={`agent-dot ${key}`}>{agentMeta[key].mark}</span><span><b>{agentMeta[key].label}</b><small>{agentMeta[key].description}</small></span></button>)}</div>
              <div className="prompt-heading"><div><strong>系统提示词</strong><span>每次调用 {agentMeta[activeAgent].label} 时作为最高优先级指令发送</span></div><button onClick={() => updateAgentConfig(defaultAgentConfigs[activeAgent])}>恢复默认</button></div>
              <textarea className="system-prompt-editor" aria-label={`${agentMeta[activeAgent].label}系统提示词`} value={aiSettings.agents[activeAgent].systemPrompt} onChange={(event) => updateAgentConfig({ systemPrompt: event.target.value })} />
              <div className="parameter-grid">
                <label><span>温度 <i>{aiSettings.agents[activeAgent].temperature.toFixed(1)}</i></span><input type="range" min="0" max="2" step="0.1" value={aiSettings.agents[activeAgent].temperature} onChange={(event) => updateAgentConfig({ temperature: Number(event.target.value) })} /><small>越高越发散，越低越稳定</small></label>
                <label><span>思考强度</span><select value={aiSettings.agents[activeAgent].reasoningEffort} onChange={(event) => updateAgentConfig({ reasoningEffort: event.target.value as AgentConfig["reasoningEffort"] })}><option value="off">关闭</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select><small>仅在模型支持时生效</small></label>
                <label><span>最大返回长度</span><div className="token-input"><input type="number" min="256" max="65536" step="256" value={aiSettings.agents[activeAgent].maxOutputTokens} onChange={(event) => updateAgentConfig({ maxOutputTokens: Number(event.target.value) })} /><em>tokens</em></div><small>限制单次生成的最大输出</small></label>
                <div className="stream-setting"><span>流式传输</span><button role="switch" aria-label="流式传输" aria-checked={aiSettings.agents[activeAgent].stream} className={aiSettings.agents[activeAgent].stream ? "on" : ""} onClick={() => updateAgentConfig({ stream: !aiSettings.agents[activeAgent].stream })}><i /></button><small>生成过程中逐段显示内容</small></div>
              </div>
            </> : <div className="log-viewer">
              <div className="log-toolbar"><div><strong>AI 调用日志</strong><span>密钥与请求头不会被记录</span></div><button className="secondary-button" disabled={logsLoading} onClick={() => void loadAiLogs()}>{logsLoading ? "刷新中…" : "刷新"}</button></div>
              {aiLogs.length === 0 ? <div className="log-empty">{logsLoading ? "正在读取日志…" : "还没有 AI 调用记录。与点子王对话后会显示在这里。"}</div> : <div className="log-layout">
                <div className="log-list">{aiLogs.map((log) => <button key={log.id} className={activeLogId === log.id ? "active" : ""} onClick={() => setActiveLogId(log.id)}><span className={`log-status ${log.status}`} /><span><b>{agentMeta[log.agentKey]?.label ?? log.agentKey}</b><small>{log.model || "未知模型"} · {log.durationMs}ms</small></span><time>{log.createdAt}</time></button>)}</div>
                {(() => { const log = aiLogs.find((item) => item.id === activeLogId) ?? aiLogs[0]; return <div className="log-detail">
                  <div className="log-detail-head"><strong>调用 #{log.id}</strong><span className={`log-status-text ${log.status}`}>{log.status === "success" ? "成功" : log.status === "error" ? "失败" : "进行中"}</span></div>
                  <strong className="log-label">用户输入</strong><pre>{log.userInput || "（无）"}</pre>
                  <strong className="log-label">发送给 API 的输入</strong><pre>{log.apiInputJson || "{}"}</pre>
                  <strong className="log-label">AI 原始输出</strong><pre>{log.outputText || "（尚无输出）"}</pre>
                  {log.parsedOutputJson && <><strong className="log-label">解析结果</strong><pre>{log.parsedOutputJson}</pre></>}
                  {log.errorMessage && <><strong className="log-label">错误</strong><pre className="log-error">{log.errorMessage}</pre></>}
                </div>; })()}
              </div>}
            </div>}
            {connectionState.message && <div className={`connection-result ${connectionState.kind}`}>{connectionState.kind === "success" ? "✓" : "!"} {connectionState.message}</div>}
          </div>
          <footer className="settings-footer"><span>{settingsSection === "appearance" ? "切换后立即生效，偏好保存在本机浏览器。" : settingsSection === "connection" ? "模型列表仅在你点击按钮时从当前 API 获取。" : settingsSection === "agents" ? "提示词和参数会独立应用于当前角色。" : "日志仅保存在当前本地项目数据库中。"}</span><div>{settingsSection === "connection" && <button className="secondary-button" disabled={settingsSaving || !aiSettings.baseUrl} onClick={() => void settingsRequest("test")}>{availableModels.length ? "刷新模型列表" : "测试并获取模型"}</button>}{settingsSection === "appearance" ? <button className="primary-button" onClick={() => setSettingsOpen(false)}>完成</button> : settingsSection !== "logs" && <button className="primary-button" disabled={settingsSaving} onClick={() => void settingsRequest("save")}>{settingsSaving ? "处理中…" : "保存设置"}</button>}</div></footer>
        </section>
      </div>}
      {threadEditor && <div className="settings-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !threadSaving) setThreadEditor(null); }}><section className="project-dialog thread-dialog" role="dialog" aria-modal="true" aria-labelledby="thread-editor-title"><header><div><span className="settings-mark">⌁</span><span><h2 id="thread-editor-title">{threadEditor.id ? "编辑核心线索" : "添加核心线索"}</h2><p>核心线索会提供给点子王、作者 AI 和正史记忆结算。</p></span></div><button aria-label="关闭" disabled={threadSaving} onClick={() => setThreadEditor(null)}>×</button></header><div className="thread-dialog-body"><div className="project-form"><label><span>线索标题</span><input value={threadEditor.title} onChange={(event) => setThreadEditor({ ...threadEditor, title: event.target.value })} placeholder="例如：父亲留下的星图" /></label><label><span>隐藏真相</span><textarea value={threadEditor.hiddenTruth} onChange={(event) => setThreadEditor({ ...threadEditor, hiddenTruth: event.target.value })} placeholder="仅供创作 AI 控制铺垫，不会作为已发生事实写入正文" /></label><div className="thread-form-grid"><label><span>当前状态</span><select value={threadEditor.status} onChange={(event) => setThreadEditor({ ...threadEditor, status: event.target.value })}>{threadStatusOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label><label><span>最近推进章节</span><input type="number" min="0" value={threadEditor.lastAdvancedChapter} onChange={(event) => setThreadEditor({ ...threadEditor, lastAdvancedChapter: Math.max(0, Number(event.target.value) || 0) })} /></label></div><label><span>计划回收窗口</span><input value={threadEditor.payoffWindow} onChange={(event) => setThreadEditor({ ...threadEditor, payoffWindow: event.target.value })} placeholder="例如：第 16—20 章、第一卷末" /></label></div>{threadEditor.id && <section className="thread-history"><div><strong>推进历史</strong><span>{selectedThreadHistory.length} 次结算记录</span></div>{selectedThreadHistory.length ? selectedThreadHistory.map((item, index) => <article key={`${item.chapterNumber}-${index}`}><i>{item.chapterNumber}</i><p><b>第 {item.chapterNumber} 章 · {threadStatusLabel(item.status)}</b><span>{item.note || "本章确认推进了该线索"}</span></p></article>) : <p className="thread-history-empty">还没有章节推进记录。</p>}</section>}</div><footer><button className="secondary-button" disabled={threadSaving} onClick={() => setThreadEditor(null)}>取消</button><button className="primary-button" disabled={threadSaving || !threadEditor.title.trim()} onClick={() => void savePlotThread()}>{threadSaving ? "保存中…" : "保存核心线索"}</button></footer></section></div>}
      {newProjectOpen && <div className="settings-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setNewProjectOpen(false); }}><section className="project-dialog" role="dialog" aria-modal="true" aria-labelledby="new-project-title"><header><div><span className="settings-mark">新</span><span><h2 id="new-project-title">新建小说</h2><p>每本小说拥有独立的章节、百科、伏笔和 AI 上下文。</p></span></div><button aria-label="关闭" onClick={() => setNewProjectOpen(false)}>×</button></header><div className="project-form"><label><span>小说名称</span><input value={newProjectTitle} onChange={(event) => setNewProjectTitle(event.target.value)} placeholder="例如：月海失物招领处" /></label><label><span>类型</span><input value={newProjectGenre} onChange={(event) => setNewProjectGenre(event.target.value)} placeholder="例如：都市奇幻、历史悬疑" /></label><label><span>核心创意</span><textarea value={newProjectPremise} onChange={(event) => setNewProjectPremise(event.target.value)} placeholder="用一两句话描述故事的主角、世界和核心矛盾…" /></label></div><footer><button className="secondary-button" onClick={() => setNewProjectOpen(false)}>取消</button><button className="primary-button" disabled={!newProjectTitle.trim() || projectCreating} onClick={() => void createProject()}>{projectCreating ? "创建中…" : "创建并进入"}</button></footer></section></div>}
      {projectAction && <div className="settings-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !projectActionBusy) setProjectAction(null); }}><section className="project-dialog compact" role="dialog" aria-modal="true" aria-labelledby="project-action-title"><header><div><span className="settings-mark">{projectAction === "rename" ? "名" : "删"}</span><span><h2 id="project-action-title">{projectAction === "rename" ? "给小说更名" : "删除这本小说？"}</h2><p>{projectAction === "rename" ? "更名不会影响章节、百科或 AI 记录。" : "这项操作无法撤销，本书所有分支、存档及调用日志都会被删除。"}</p></span></div><button aria-label="关闭" disabled={projectActionBusy} onClick={() => setProjectAction(null)}>×</button></header>{projectAction === "rename" ? <div className="project-form"><label><span>新的小说名称</span><input value={projectActionTitle} onChange={(event) => setProjectActionTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void renameProject(); }} /></label></div> : <div className="delete-project-copy"><span>即将删除</span><strong>《{data.project.title}》</strong><p>{data.chapters.length} 个章节 · {data.codex.length} 个百科条目</p></div>}<footer><button className="secondary-button" disabled={projectActionBusy} onClick={() => setProjectAction(null)}>取消</button>{projectAction === "rename" ? <button className="primary-button" disabled={!projectActionTitle.trim() || projectActionBusy} onClick={() => void renameProject()}>{projectActionBusy ? "保存中…" : "保存名称"}</button> : <button className="danger-button" disabled={projectActionBusy} onClick={() => void deleteProject()}>{projectActionBusy ? "删除中…" : "确认永久删除"}</button>}</footer></section></div>}
      {worldbuilderOpen && <WorldbuilderStudio projectId={data.project.id} projectTitle={data.project.title} onClose={() => { setWorldbuilderOpen(false); void loadWorldRun(data.project.id); }} onCodexChanged={() => { void load(data.project.id); void loadWorldRun(data.project.id); }} />}
    </main>
  );
}
