import { env } from "cloudflare:workers";
import { type ChapterForOrder, isBlankDraft, settlementOrderError } from "../../chapterOrder";
import { normalizeCodexCategory } from "../../codexTaxonomy";

import { branchSchema, capture, branchAction, registerBooks, storyInfo } from "./branches";

type Facts = { label: string; value: string }[];

async function ensureDatabase() {
  const db = env.DB;
  if (!db) throw new Error("本地数据库绑定不可用");

  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS projects (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, genre TEXT NOT NULL DEFAULT '悬疑幻想', premise TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS chapters (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, chapter_number INTEGER NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', word_count INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(project_id) REFERENCES projects(id))`),
    ...branchSchema(),
    db.prepare(`CREATE TABLE IF NOT EXISTS codex_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, category TEXT NOT NULL, name TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', visibility TEXT NOT NULL DEFAULT 'author', facts_json TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL DEFAULT '用户创建的世界硬设定', revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(project_id) REFERENCES projects(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS plot_threads (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, title TEXT NOT NULL, hidden_truth TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'planned', last_advanced_chapter INTEGER NOT NULL DEFAULT 0, payoff_window TEXT NOT NULL DEFAULT '未设定', FOREIGN KEY(project_id) REFERENCES projects(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS idea_cards (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, title TEXT NOT NULL, summary TEXT NOT NULL, risk TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(project_id) REFERENCES projects(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS chapter_ideas (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, chapter_id INTEGER NOT NULL, source_idea_id INTEGER, kind TEXT NOT NULL DEFAULT 'idea', title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(chapter_id) REFERENCES chapters(id), FOREIGN KEY(source_idea_id) REFERENCES idea_cards(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS canon_changes (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, chapter_id INTEGER NOT NULL, change_type TEXT NOT NULL, description TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(chapter_id) REFERENCES chapters(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS chapter_memories (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, chapter_id INTEGER NOT NULL, chapter_number INTEGER NOT NULL, summary TEXT NOT NULL, events_json TEXT NOT NULL DEFAULT '[]', entities_json TEXT NOT NULL DEFAULT '[]', state_changes_json TEXT NOT NULL DEFAULT '[]', knowledge_changes_json TEXT NOT NULL DEFAULT '[]', thread_updates_json TEXT NOT NULL DEFAULT '[]', unresolved_json TEXT NOT NULL DEFAULT '[]', keywords_json TEXT NOT NULL DEFAULT '[]', search_text TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(chapter_id) REFERENCES chapters(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS story_summaries (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, level TEXT NOT NULL, group_key TEXT NOT NULL, title TEXT NOT NULL, start_chapter INTEGER NOT NULL DEFAULT 1, end_chapter INTEGER NOT NULL DEFAULT 1, summary TEXT NOT NULL, entities_json TEXT NOT NULL DEFAULT '[]', keywords_json TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(project_id) REFERENCES projects(id))`),
    db.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL, goal TEXT NOT NULL, brief_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'running', phase TEXT NOT NULL DEFAULT '理解目标', decisions_json TEXT NOT NULL DEFAULT '[]', questions_json TEXT NOT NULL DEFAULT '[]', step_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, position INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', result_summary TEXT NOT NULL DEFAULT '')`),
    db.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_drafts (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, project_id INTEGER NOT NULL, category TEXT NOT NULL, name TEXT NOT NULL, summary TEXT NOT NULL, relations_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'draft', source_task TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS worldbuilding_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS ai_call_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER, agent_key TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', model TEXT NOT NULL DEFAULT '', user_input TEXT NOT NULL DEFAULT '', api_input_json TEXT NOT NULL DEFAULT '{}', output_text TEXT NOT NULL DEFAULT '', parsed_output_json TEXT NOT NULL DEFAULT '', error_message TEXT NOT NULL DEFAULT '', duration_ms INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chapters_project_number ON chapters(project_id, chapter_number)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_codex_project_category ON codex_entries(project_id, category)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_threads_project_status ON plot_threads(project_id, status)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chapter_ideas_chapter_position ON chapter_ideas(chapter_id, position)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chapter_memories_chapter ON chapter_memories(chapter_id)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_chapter_memories_project_number ON chapter_memories(project_id, chapter_number)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_story_summaries_project_level_group ON story_summaries(project_id, level, group_key)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_story_summaries_project_level ON story_summaries(project_id, level)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_worldbuilding_runs_project_updated ON worldbuilding_runs(project_id, updated_at)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_worldbuilding_tasks_run_position ON worldbuilding_tasks(run_id, position)`),
    db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_worldbuilding_drafts_run_category_name ON worldbuilding_drafts(run_id, category, name)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_worldbuilding_drafts_project_status ON worldbuilding_drafts(project_id, status)`),
    db.prepare(`CREATE INDEX IF NOT EXISTS idx_worldbuilding_messages_run_created ON worldbuilding_messages(run_id, created_at)`),
  ]);

  const chapterIdeaColumns = await db.prepare("PRAGMA table_info(chapter_ideas)").all<{ name: string }>();
  if (!chapterIdeaColumns.results.some((column) => column.name === "kind")) await db.prepare("ALTER TABLE chapter_ideas ADD COLUMN kind TEXT NOT NULL DEFAULT 'idea'").run();

  await registerBooks();
  const row = await db.prepare("SELECT project_id AS id FROM story_branches WHERE is_main=1 ORDER BY project_id LIMIT 1").first<{ id: number }>();
  if (row) {
    return row.id;
  }

  const project = await db.prepare("INSERT INTO projects (title, genre, premise) VALUES (?, ?, ?) RETURNING id")
    .bind("雾城来信", "近未来悬疑", "赤潮笼罩后的雾城，一名气象档案员追查父亲失踪的真相。")
    .first<{ id: number }>();
  const projectId = project?.id ?? 1;
  const draft = `雨从傍晚开始下，到了九点，雾城旧区的排水沟已经漫过了路沿。\n\n林默把档案袋压在外套里面，沿着长宁路向北走。父亲失踪后的第七年，他第一次在一份与气象无关的档案里，再次看到那个熟悉的笔迹。\n\n纸页右下角画着一颗缺了角的星。小时候，父亲总用这个记号提醒他：真正重要的东西，往往藏在看似无关的记录里。\n\n街对面的钟楼敲过九下。林默抬起头，雨幕尽头，废弃多年的旧天文台只剩下一道模糊的黑色剪影。\n\n“你不该一个人来。”\n\n苏砚的声音从身后传来。林默没有回头，只把那张星图往袖口深处推了推。`;

  await db.batch([
    db.prepare("INSERT INTO chapters (project_id, chapter_number, title, body, status, word_count) VALUES (?, 10, ?, ?, 'canon', ?)").bind(projectId, "雨夜档案", draft.slice(0, 165), 165),
    db.prepare("INSERT INTO chapters (project_id, chapter_number, title, body, status, word_count) VALUES (?, 11, ?, ?, 'canon', ?)").bind(projectId, "星图背面", draft.slice(0, 245), 245),
    db.prepare("INSERT INTO chapters (project_id, chapter_number, title, body, status, word_count) VALUES (?, 12, ?, ?, 'draft', ?)").bind(projectId, "看不见的坐标", draft, draft.replace(/\s/g, "").length),
    db.prepare("INSERT INTO codex_entries (project_id, category, name, summary, visibility, facts_json, source) VALUES (?, '人物', '林默', ?, 'author', ?, ?)").bind(projectId, "雾城气象档案馆修复员。克制、敏锐，相信事实胜过直觉，却一直无法放下父亲失踪留下的空白。", JSON.stringify([{ label: "年龄", value: "29 岁" }, { label: "职业", value: "气象档案修复员" }, { label: "当前目标", value: "查明父亲失踪真相" }, { label: "当前知识", value: "知道星图与父亲有关，不知道苏砚身份" }]), "第 1、3、8、11 章确认事实"),
    db.prepare("INSERT INTO codex_entries (project_id, category, name, summary, visibility, facts_json, source) VALUES (?, '力量体系', '赤潮共振', ?, 'author', ?, ?)").bind(projectId, "赤潮出现时，少数人能听见来自失落电磁记录的“回声”。能力越强，个人记忆被改写的风险越高。", JSON.stringify([{ label: "触发条件", value: "赤潮期间接触旧式记录介质" }, { label: "代价", value: "个人记忆出现不可逆混叠" }, { label: "硬限制", value: "不能读取从未被记录的信息" }, { label: "公开程度", value: "仅少数研究者知晓" }]), "世界硬规则 · 修订 2"),
    db.prepare("INSERT INTO codex_entries (project_id, category, name, summary, visibility, facts_json, source) VALUES (?, '地理', '旧天文台', ?, 'author', ?, ?)").bind(projectId, "位于雾城北坡，赤潮观测计划终止后封闭。官方档案称设备已全部迁走，但地下供电仍在运行。", JSON.stringify([{ label: "所属区域", value: "雾城北坡禁入区" }, { label: "步行时间", value: "从旧区约 45 分钟" }, { label: "当前状态", value: "封闭，地下供电未中断" }, { label: "控制势力", value: "名义上归市气象署" }]), "第 8 章远景；第 11 章供电记录"),
    db.prepare("INSERT INTO plot_threads (project_id, title, hidden_truth, status, last_advanced_chapter, payoff_window) VALUES (?, '父亲留下的星图', '星图记录的不是天体，而是历次赤潮记忆污染的中心点。', 'seeded', 11, '第 16–20 章')").bind(projectId),
    db.prepare("INSERT INTO plot_threads (project_id, title, hidden_truth, status, last_advanced_chapter, payoff_window) VALUES (?, '苏砚的真实身份', '苏砚曾参与父亲最后一次观测。', 'reinforced', 8, '第一卷末')").bind(projectId),
    db.prepare("INSERT INTO idea_cards (project_id, title, summary, risk) VALUES (?, '雨夜潜入', '林默独自潜入旧天文台，苏砚暗中跟随；两人的信任因为隐瞒而出现裂缝。', '动作感较强，需要控制信息揭露速度。')").bind(projectId),
    db.prepare("INSERT INTO idea_cards (project_id, title, summary, risk) VALUES (?, '缺失的第四颗星', '星图暗号指向一段被人为删除的观测记录，线索以档案谜题推进。', '若解释过多，会削弱人物情绪。')").bind(projectId),
    db.prepare("INSERT INTO idea_cards (project_id, title, summary, risk) VALUES (?, '苏砚先说了谎', '苏砚声称从未去过天文台，却准确说出内部楼梯数量，林默选择暂不拆穿。', '需要避免把苏砚写得过于可疑。')").bind(projectId),
  ]);
  await ensureChapterIdeas(projectId);
  await registerBooks();
  await db.prepare("PRAGMA optimize").run();
  return projectId;
}

async function ensureChapterIdeas(projectId: number) {
  const db = env.DB;
  const existing = await db.prepare("SELECT id FROM chapter_ideas WHERE project_id = ? LIMIT 1").bind(projectId).first();
  if (existing) return;
  const chapter = await db.prepare("SELECT id FROM chapters WHERE project_id = ? ORDER BY chapter_number DESC LIMIT 1").bind(projectId).first<{ id: number }>();
  if (!chapter) return;
  const ideas = await db.prepare("SELECT id, title, summary FROM idea_cards WHERE project_id = ? ORDER BY id LIMIT 3").bind(projectId).all<{ id: number; title: string; summary: string }>();
  if (ideas.results.length === 0) return;
  await db.batch(ideas.results.map((idea, position) => db.prepare("INSERT INTO chapter_ideas (project_id, chapter_id, source_idea_id, kind, title, content, position) VALUES (?, ?, ?, 'idea', ?, ?, ?)").bind(projectId, chapter.id, idea.id, idea.title, idea.summary, position)));
}

async function getWorkspace(projectId: number) {
  const db = env.DB;
  const existingCategories = await db.prepare("SELECT id, category, name, summary FROM codex_entries WHERE project_id = ?").bind(projectId).all<{ id: number; category: string; name: string; summary: string }>();
  const categoryUpdates = existingCategories.results.map((entry) => ({ id: entry.id, category: normalizeCodexCategory(entry.category, entry.name, entry.summary), previous: entry.category })).filter((entry) => entry.category !== entry.previous);
  if (categoryUpdates.length) await db.batch(categoryUpdates.map((entry) => db.prepare("UPDATE codex_entries SET category = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(entry.category, entry.id)));
  const [project, projects, chapters, codex, threads, story, chapterIdeas, chapterMemories, storySummaries] = await Promise.all([
    db.prepare("SELECT id, title, genre FROM projects WHERE id = ?").bind(projectId).first(),
    db.prepare(`SELECT p.id, p.title, p.genre, p.premise, p.created_at AS createdAt,
      COUNT(c.id) AS chapterCount, COALESCE(SUM(c.word_count), 0) AS wordCount
      FROM projects p JOIN story_branches b ON b.project_id=p.id AND b.is_main=1 LEFT JOIN chapters c ON c.project_id = p.id
      GROUP BY p.id ORDER BY p.created_at DESC, p.id DESC`).all(),
    db.prepare("SELECT id, chapter_number AS chapterNumber, title, body, status, word_count AS wordCount FROM chapters WHERE project_id = ? ORDER BY chapter_number").bind(projectId).all(),
    db.prepare("SELECT id, category, name, summary, visibility, facts_json AS factsJson, source FROM codex_entries WHERE project_id = ? ORDER BY id").bind(projectId).all(),
    db.prepare("SELECT id, title, hidden_truth AS hiddenTruth, status, last_advanced_chapter AS lastAdvancedChapter, payoff_window AS payoffWindow FROM plot_threads WHERE project_id = ? ORDER BY id").bind(projectId).all(),
    storyInfo(projectId),
    db.prepare("SELECT id, chapter_id AS chapterId, source_idea_id AS sourceIdeaId, kind, title, content, position FROM chapter_ideas WHERE project_id = ? ORDER BY chapter_id, position").bind(projectId).all(),
    db.prepare("SELECT id, chapter_id AS chapterId, chapter_number AS chapterNumber, summary, events_json AS eventsJson, entities_json AS entitiesJson, state_changes_json AS stateChangesJson, knowledge_changes_json AS knowledgeChangesJson, thread_updates_json AS threadUpdatesJson, unresolved_json AS unresolvedJson, keywords_json AS keywordsJson FROM chapter_memories WHERE project_id = ? ORDER BY chapter_number").bind(projectId).all<Record<string, unknown>>(),
    db.prepare("SELECT id, level, group_key AS groupKey, title, start_chapter AS startChapter, end_chapter AS endChapter, summary, entities_json AS entitiesJson, keywords_json AS keywordsJson FROM story_summaries WHERE project_id = ? ORDER BY level, start_chapter").bind(projectId).all<Record<string, unknown>>(),
  ]);
  return {
    project,
    projects: projects.results,
    chapters: chapters.results,
    codex: codex.results.map((entry) => ({ ...entry, facts: JSON.parse(String(entry.factsJson)) as Facts, factsJson: undefined })),
    threads: threads.results,
    ...story,
    chapterIdeas: chapterIdeas.results,
    chapterMemories: chapterMemories.results.map((item) => ({ ...item, events: JSON.parse(String(item.eventsJson)), entities: JSON.parse(String(item.entitiesJson)), stateChanges: JSON.parse(String(item.stateChangesJson)), knowledgeChanges: JSON.parse(String(item.knowledgeChangesJson)), threadUpdates: JSON.parse(String(item.threadUpdatesJson)), unresolved: JSON.parse(String(item.unresolvedJson)), keywords: JSON.parse(String(item.keywordsJson)), eventsJson: undefined, entitiesJson: undefined, stateChangesJson: undefined, knowledgeChangesJson: undefined, threadUpdatesJson: undefined, unresolvedJson: undefined, keywordsJson: undefined })),
    storySummaries: storySummaries.results.map((item) => ({ ...item, entities: JSON.parse(String(item.entitiesJson)), keywords: JSON.parse(String(item.keywordsJson)), entitiesJson: undefined, keywordsJson: undefined })),
  };
}

export async function GET(request: Request) {
  try {
    const fallbackId = await ensureDatabase();
    const requestedId = Number(new URL(request.url).searchParams.get("projectId"));
    const selected = Number.isFinite(requestedId) ? await env.DB.prepare("SELECT id FROM projects WHERE id = ?").bind(requestedId).first<{ id: number }>() : null;
    const projectId = selected?.id ?? fallbackId;
    return Response.json(await getWorkspace(projectId));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "读取失败" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const fallbackId = await ensureDatabase();
    const input = await request.json() as Record<string, unknown>;
    const action = String(input.action ?? "");
    const db = env.DB;

    if (action === "createProject") {
      const title = String(input.title ?? "未命名小说").trim().slice(0, 120);
      const genre = String(input.genre ?? "未分类").trim().slice(0, 80) || "未分类";
      const premise = String(input.premise ?? "").trim().slice(0, 4000);
      if (!title) return Response.json({ error: "小说名称不能为空" }, { status: 400 });
      // Register the book in the same transaction so an opening tab cannot
      // mistake a partially created project for an old, unregistered book.
      const [created, chapter] = await db.batch<{ id: number }>([
        db.prepare("INSERT INTO projects (title,genre,premise) VALUES (?,?,?) RETURNING id").bind(title,genre,premise),
        db.prepare("INSERT INTO chapters (project_id,chapter_number,title) VALUES ((SELECT MAX(id) FROM projects),1,'第一章') RETURNING id"),
        db.prepare("INSERT INTO codex_entries (project_id,category,name,summary,source) VALUES ((SELECT MAX(id) FROM projects),'世界总览','世界观总览',?,'新建小说时创建的初始条目')")
          .bind(premise || "这套世界的核心设定尚待搭建。可以从右侧图书管理员开始共同完善。"),
        db.prepare("INSERT INTO story_branches(project_id,book_id,name,is_main) SELECT MAX(id),MAX(id),'主线',1 FROM projects"),
      ]);
      return Response.json({ ok:true, projectId:created.results[0].id, chapterId:chapter.results[0].id });
    }

    const projectId = Number(input.projectId ?? fallbackId);
    const handled = await branchAction(action, projectId, input);
    if (handled) return handled;

    if (action === "createChapter") {
      const latest = await db.prepare("SELECT COALESCE(MAX(chapter_number), 0) AS chapterNumber FROM chapters WHERE project_id = ?").bind(projectId).first<{ chapterNumber: number }>();
      const chapterNumber = Number(latest?.chapterNumber ?? 0) + 1;
      const created = await db.prepare("INSERT INTO chapters (project_id, chapter_number, title, body, status, word_count) VALUES (?, ?, ?, '', 'draft', 0) RETURNING id")
        .bind(projectId, chapterNumber, `第${chapterNumber}章`).first<{ id: number }>();
      return Response.json({ ok: true, id: created?.id });
    }

    if (action === "saveChapter") {
      const body = String(input.body ?? "");
      const saved = await db.prepare("UPDATE chapters SET title = ?, body = ?, word_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ? AND NOT EXISTS (SELECT 1 FROM branch_points p WHERE p.project_id=chapters.project_id AND p.chapter_number=chapters.chapter_number AND p.kind='chapter')")
        .bind(String(input.title ?? "未命名章节"), body, body.replace(/\s/g, "").length, Number(input.chapterId), projectId).run();
      if (!saved.meta.changes) return Response.json({ error: "该章节已确认或不存在，请从回溯点重写" }, { status: 409 });
      return Response.json({ ok: true });
    }

    if (action === "savePlotThread") {
      const threadId = Number(input.threadId);
      const title = String(input.title ?? "").trim().slice(0, 200);
      const hiddenTruth = String(input.hiddenTruth ?? "").trim().slice(0, 4000);
      const requestedStatus = String(input.status ?? "planned");
      const status = ["planned", "seeded", "reinforced", "payoff_due", "resolved"].includes(requestedStatus) ? requestedStatus : "planned";
      const lastAdvancedChapter = Math.max(0, Math.floor(Number(input.lastAdvancedChapter) || 0));
      const payoffWindow = String(input.payoffWindow ?? "未设定").trim().slice(0, 200) || "未设定";
      if (!title) return Response.json({ error: "核心线索标题不能为空" }, { status: 400 });
      if (Number.isFinite(threadId)) {
        const result = await db.prepare("UPDATE plot_threads SET title = ?, hidden_truth = ?, status = ?, last_advanced_chapter = ?, payoff_window = ? WHERE id = ? AND project_id = ?")
          .bind(title, hiddenTruth, status, lastAdvancedChapter, payoffWindow, threadId, projectId).run();
        if (!result.meta.changes) return Response.json({ error: "找不到要编辑的核心线索" }, { status: 404 });
        return Response.json({ ok: true, id: threadId });
      }
      const created = await db.prepare("INSERT INTO plot_threads (project_id, title, hidden_truth, status, last_advanced_chapter, payoff_window) VALUES (?, ?, ?, ?, ?, ?) RETURNING id")
        .bind(projectId, title, hiddenTruth, status, lastAdvancedChapter, payoffWindow).first<{ id: number }>();
      return Response.json({ ok: true, id: created?.id });
    }

    if (action === "confirmChapter") {
      const body = String(input.body ?? "");
      if (!body.trim()) return Response.json({ error: "章节正文不能为空" }, { status: 400 });
      const chapterId = Number(input.chapterId);
      const title = String(input.title ?? "未命名章节");
      const memory = input.memory && typeof input.memory === "object" ? input.memory as Record<string, unknown> : null;
      const stage = input.stageSummary && typeof input.stageSummary === "object" ? input.stageSummary as Record<string, unknown> : null;
      const novel = input.novelSummary && typeof input.novelSummary === "object" ? input.novelSummary as Record<string, unknown> : null;
      if (!memory || !stage || !novel) return Response.json({ error: "请先生成并确认本章的记忆结算" }, { status: 400 });
      const chapterRow = await db.prepare("SELECT chapter_number AS chapterNumber FROM chapters WHERE id = ? AND project_id = ?").bind(chapterId, projectId).first<{ chapterNumber: number }>();
      if (!chapterRow) return Response.json({ error: "找不到当前章节" }, { status: 404 });
      const previous = await db.prepare("SELECT MAX(chapter_number) AS last FROM branch_points WHERE project_id=? AND kind='chapter'").bind(projectId).first<{last:number|null}>();
      const last = previous?.last ?? 0;
      if (last >= chapterRow.chapterNumber) {
        return Response.json({ error: "请按章节顺序确认正史。修改已确认的剧情请从回溯点重写。" }, { status: 409 });
      }
      const { results: neighbors } = await db.prepare(`SELECT chapter_number AS chapterNumber, status,
        CASE WHEN status='canon' THEN '' ELSE body END AS body FROM chapters
        WHERE project_id=?1 AND ((chapter_number<?2 AND status<>'canon') OR (chapter_number>?2 AND status='canon'))`)
        .bind(projectId, chapterRow.chapterNumber).all<ChapterForOrder>();
      const orderError = settlementOrderError(neighbors, chapterRow.chapterNumber);
      if (orderError) return Response.json({ error: orderError }, { status: 409 });
      const skipped = neighbors.filter(c => c.chapterNumber > last && isBlankDraft(c)).map(c => c.chapterNumber);
      const summary = String(memory.summary ?? "").trim().slice(0, 12000);
      if (!summary) return Response.json({ error: "章节摘要不能为空" }, { status: 400 });
      const json = (value: unknown, limit = 100) => JSON.stringify(Array.isArray(value) ? value.slice(0, limit) : []);
      const eventsJson = json(memory.events, 40);
      const entitiesJson = json(memory.entities, 100);
      const stateChangesJson = json(memory.stateChanges, 100);
      const knowledgeChangesJson = json(memory.knowledgeChanges, 100);
      const threadUpdatesJson = json(memory.threadUpdates, 100);
      const unresolvedJson = json(memory.unresolved, 100);
      const keywordsJson = json(memory.keywords, 100);
      const searchText = [summary, eventsJson, entitiesJson, stateChangesJson, knowledgeChangesJson, threadUpdatesJson, unresolvedJson, keywordsJson].join("\n").slice(0, 60000);
      const allowedThreadStatuses = new Set(["planned", "seeded", "reinforced", "payoff_due", "resolved"]);
      const threadChanges = (Array.isArray(memory.threadUpdates) ? memory.threadUpdates : []).slice(0, 40).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const update = item as Record<string, unknown>;
        const action = update.action === "create" ? "create" : "advance";
        const requestedStatus = String(update.status ?? (action === "create" ? "seeded" : "reinforced"));
        const status = allowedThreadStatuses.has(requestedStatus) ? requestedStatus : action === "create" ? "seeded" : "reinforced";
        const payoffWindow = String(update.payoffWindow ?? "").trim().slice(0, 200);
        if (action === "create") {
          const threadTitle = String(update.title ?? "").trim().slice(0, 200);
          if (!threadTitle) return [];
          return [db.prepare(`INSERT INTO plot_threads (project_id, title, hidden_truth, status, last_advanced_chapter, payoff_window)
            SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM plot_threads WHERE project_id = ? AND title = ?)`)
            .bind(projectId, threadTitle, String(update.hiddenTruth ?? "").trim().slice(0, 4000), status, chapterRow.chapterNumber, payoffWindow || "未设定", projectId, threadTitle)];
        }
        const threadId = Number(update.threadId);
        if (!Number.isFinite(threadId)) return [];
        return [payoffWindow
          ? db.prepare("UPDATE plot_threads SET status = ?, last_advanced_chapter = ?, payoff_window = ? WHERE id = ? AND project_id = ?").bind(status, chapterRow.chapterNumber, payoffWindow, threadId, projectId)
          : db.prepare("UPDATE plot_threads SET status = ?, last_advanced_chapter = ? WHERE id = ? AND project_id = ?").bind(status, chapterRow.chapterNumber, threadId, projectId)];
      });
      await db.batch([
        ...(!last ? capture(projectId, "start", "首章结算前", chapterRow.chapterNumber, skipped) : []),
        db.prepare("UPDATE chapters SET title = ?, body = ?, status = 'canon', word_count = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ?").bind(title, body, body.replace(/\s/g, "").length, chapterId, projectId),
        db.prepare("INSERT INTO canon_changes (project_id, chapter_id, change_type, description, evidence) VALUES (?, ?, '章节确认', ?, ?)").bind(projectId, chapterId, `《${title}》已确认进入正史`, body.slice(-160)),
        db.prepare(`INSERT INTO chapter_memories (project_id, chapter_id, chapter_number, summary, events_json, entities_json, state_changes_json, knowledge_changes_json, thread_updates_json, unresolved_json, keywords_json, search_text)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(chapter_id) DO UPDATE SET summary = excluded.summary, events_json = excluded.events_json, entities_json = excluded.entities_json, state_changes_json = excluded.state_changes_json, knowledge_changes_json = excluded.knowledge_changes_json, thread_updates_json = excluded.thread_updates_json, unresolved_json = excluded.unresolved_json, keywords_json = excluded.keywords_json, search_text = excluded.search_text, updated_at = CURRENT_TIMESTAMP`)
          .bind(projectId, chapterId, chapterRow.chapterNumber, summary, eventsJson, entitiesJson, stateChangesJson, knowledgeChangesJson, threadUpdatesJson, unresolvedJson, keywordsJson, searchText),
        db.prepare(`INSERT INTO story_summaries (project_id, level, group_key, title, start_chapter, end_chapter, summary, entities_json, keywords_json)
          VALUES (?, 'stage', ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(project_id, level, group_key) DO UPDATE SET title = excluded.title, start_chapter = excluded.start_chapter, end_chapter = excluded.end_chapter, summary = excluded.summary, entities_json = excluded.entities_json, keywords_json = excluded.keywords_json, updated_at = CURRENT_TIMESTAMP`)
          .bind(projectId, String(stage.groupKey ?? `stage-${Math.floor((chapterRow.chapterNumber - 1) / 10) + 1}`), String(stage.title ?? "剧情阶段摘要").slice(0, 120), Number(stage.startChapter ?? chapterRow.chapterNumber), Number(stage.endChapter ?? chapterRow.chapterNumber), String(stage.summary ?? "").slice(0, 24000), json(stage.entities), json(stage.keywords)),
        db.prepare(`INSERT INTO story_summaries (project_id, level, group_key, title, start_chapter, end_chapter, summary, entities_json, keywords_json)
          VALUES (?, 'novel', 'novel', '全书摘要', 1, ?, ?, ?, ?)
          ON CONFLICT(project_id, level, group_key) DO UPDATE SET end_chapter = excluded.end_chapter, summary = excluded.summary, entities_json = excluded.entities_json, keywords_json = excluded.keywords_json, updated_at = CURRENT_TIMESTAMP`)
          .bind(projectId, chapterRow.chapterNumber, String(novel.summary ?? "").slice(0, 30000), json(novel.entities), json(novel.keywords)),
        ...threadChanges,
        ...capture(projectId, "chapter", title, chapterRow.chapterNumber, last ? skipped : []),
      ]);
      return Response.json({ ok: true });
    }

    if (["saveIdeaSession","clearIdeaContext","saveChapterIdeas"].includes(action)) {
      const chapterId = Number(input.chapterId);
      if (!await db.prepare("SELECT 1 FROM chapters WHERE id=? AND project_id=?").bind(chapterId,projectId).first()) {
        return Response.json({ error: "本分支没有该章节" }, { status: 404 });
      }
      if (action === "saveIdeaSession") {
        const messages = Array.isArray(input.messages) ? input.messages : [];
        await db.prepare("INSERT INTO idea_sessions(chapter_id,messages_json) VALUES (?,?) ON CONFLICT(chapter_id) DO UPDATE SET messages_json=excluded.messages_json").bind(chapterId,JSON.stringify(messages)).run();
        return Response.json({ ok:true });
      }
      if (action === "clearIdeaContext") {
        await db.prepare("DELETE FROM idea_sessions WHERE chapter_id=?").bind(chapterId).run();
        return Response.json({ ok:true });
      }
      const items = Array.isArray(input.items) ? input.items as Record<string, unknown>[] : [];
      if (items.length>100) return Response.json({ error: "本章写作块不能超过 100 个" }, { status: 400 });
      const ids = items.flatMap((item) => item.sourceIdeaId == null ? [] : [Number(item.sourceIdeaId)]);
      if (ids.length && await db.prepare("SELECT 1 FROM json_each(?) WHERE value NOT IN (SELECT id FROM idea_cards WHERE project_id=?)").bind(JSON.stringify(ids),projectId).first()) {
        return Response.json({ error: "不能跨分支引用点子" }, { status: 400 });
      }
      await db.batch([
        db.prepare("DELETE FROM chapter_ideas WHERE project_id=? AND chapter_id=?").bind(projectId,chapterId),
        ...items.map((item, position) => db.prepare("INSERT INTO chapter_ideas (project_id, chapter_id, source_idea_id, kind, title, content, position) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(projectId, chapterId, item.sourceIdeaId == null ? null : Number(item.sourceIdeaId), ["outline", "manual"].includes(String(item.kind)) ? String(item.kind) : "idea", String(item.title ?? "未命名 idea").slice(0, 120), String(item.content ?? ""), position)),
      ]);
      return Response.json({ ok: true });
    }

    if (action === "saveCodexEntry") {
      const entryId = Number(input.entryId);
      const name = String(input.name ?? "未命名条目").trim().slice(0, 120);
      const summary = String(input.summary ?? "").trim().slice(0, 12000);
      if (!name) return Response.json({ error: "条目标题不能为空" }, { status: 400 });
      await db.prepare("UPDATE codex_entries SET name = ?, summary = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND project_id = ?")
        .bind(name, summary, entryId, projectId).run();
      return Response.json({ ok: true });
    }

    if (action === "createCodexEntry") {
      const category = String(input.category ?? "未分类").trim().slice(0, 240) || "未分类";
      const name = String(input.name ?? "未命名条目").trim().slice(0, 120);
      const summary = String(input.summary ?? "").trim().slice(0, 12000);
      if (!name) return Response.json({ error: "条目标题不能为空" }, { status: 400 });
      const created = await db.prepare("INSERT INTO codex_entries (project_id, category, name, summary, visibility, facts_json, source) VALUES (?, ?, ?, ?, 'author', '[]', '图书管理员提议，经用户确认') RETURNING id")
        .bind(projectId, category, name, summary).first<{ id: number }>();
      return Response.json({ ok: true, id: created?.id });
    }

    if (action === "importCodex") {
      const entries = Array.isArray(input.entries) ? input.entries.slice(0, 500) as Record<string, unknown>[] : [];
      let created = 0;
      let updated = 0;
      for (const item of entries) {
        const category = String(item.category ?? "未分类").trim().slice(0, 240) || "未分类";
        const name = String(item.name ?? "").trim().slice(0, 120);
        const summary = String(item.summary ?? "").trim().slice(0, 12000);
        if (!name || !summary) continue;
        const existing = await db.prepare("SELECT id FROM codex_entries WHERE project_id = ? AND category = ? AND name = ? LIMIT 1").bind(projectId, category, name).first<{ id: number }>();
        if (existing) {
          await db.prepare("UPDATE codex_entries SET summary = ?, revision = revision + 1, source = 'Markdown 导入合并', updated_at = CURRENT_TIMESTAMP WHERE id = ?").bind(summary, existing.id).run();
          updated += 1;
        } else {
          await db.prepare("INSERT INTO codex_entries (project_id, category, name, summary, visibility, facts_json, source) VALUES (?, ?, ?, ?, 'author', '[]', 'Markdown 导入')").bind(projectId, category, name, summary).run();
          created += 1;
        }
      }
      await db.prepare("PRAGMA optimize").run();
      return Response.json({ ok: true, created, updated });
    }

    return Response.json({ error: "未知操作" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "操作失败" }, { status: 500 });
  }
}
