import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  genre: text("genre").notNull().default("悬疑幻想"),
  premise: text("premise").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const chapters = sqliteTable("chapters", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  chapterNumber: integer("chapter_number").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  status: text("status", { enum: ["draft", "canon", "stale"] }).notNull().default("draft"),
  wordCount: integer("word_count").notNull().default(0),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("idx_chapters_project_number").on(table.projectId, table.chapterNumber)]);

// Each branch has its own project. bookId groups siblings and is not a parent reference.
export const storyBranches = sqliteTable("story_branches", {
  projectId: integer("project_id").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  bookId: integer("book_id").notNull(),
  name: text("name").notNull(),
  note: text("note").notNull().default(""),
  origin: text("origin").notNull().default(""),
  isMain: integer("is_main").notNull().default(0),
}, (t) => [uniqueIndex("idx_branch_name").on(t.bookId, t.name),
  uniqueIndex("idx_book_main").on(t.bookId).where(sql`is_main = 1`)]);

export const branchPoints = sqliteTable("branch_points", {
  projectId: integer("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  kind: text("kind").notNull(),
  chapterNumber: integer("chapter_number").notNull(),
  label: text("label").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (t) => [primaryKey({ columns: [t.projectId, t.seq] }),
  uniqueIndex("idx_point_chapter").on(t.projectId, t.chapterNumber).where(sql`kind = 'chapter'`)]);

export const pointRecords = sqliteTable("point_records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  kind: text("kind").notNull(),
  chapterNumber: integer("chapter_number").notNull().default(0),
  payload: text("payload").notNull(),
}, (t) => [index("idx_point_records").on(t.projectId, t.seq, t.kind)]);

export const ideaSessions = sqliteTable("idea_sessions", {
  chapterId: integer("chapter_id").primaryKey().references(() => chapters.id, { onDelete: "cascade" }),
  messagesJson: text("messages_json").notNull().default("[]"),
  candidatesJson: text("candidates_json").notNull().default("[]"),
});

export const codexEntries = sqliteTable("codex_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  category: text("category").notNull(),
  name: text("name").notNull(),
  summary: text("summary").notNull().default(""),
  visibility: text("visibility").notNull().default("author"),
  factsJson: text("facts_json").notNull().default("[]"),
  source: text("source").notNull().default("用户创建的世界硬设定"),
  revision: integer("revision").notNull().default(1),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("idx_codex_project_category").on(table.projectId, table.category)]);

export const plotThreads = sqliteTable("plot_threads", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  title: text("title").notNull(),
  hiddenTruth: text("hidden_truth").notNull().default(""),
  status: text("status").notNull().default("planned"),
  lastAdvancedChapter: integer("last_advanced_chapter").notNull().default(0),
  payoffWindow: text("payoff_window").notNull().default("未设定"),
}, (table) => [index("idx_threads_project_status").on(table.projectId, table.status)]);

export const ideaCards = sqliteTable("idea_cards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  title: text("title").notNull(),
  summary: text("summary").notNull(),
  risk: text("risk").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const chapterIdeas = sqliteTable("chapter_ideas", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  chapterId: integer("chapter_id").notNull().references(() => chapters.id),
  sourceIdeaId: integer("source_idea_id").references(() => ideaCards.id),
  kind: text("kind", { enum: ["outline", "idea", "manual"] }).notNull().default("idea"),
  title: text("title").notNull(),
  content: text("content").notNull().default(""),
  position: integer("position").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [uniqueIndex("idx_chapter_ideas_chapter_position").on(table.chapterId, table.position)]);

export const canonChanges = sqliteTable("canon_changes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  chapterId: integer("chapter_id").notNull().references(() => chapters.id),
  changeType: text("change_type").notNull(),
  description: text("description").notNull(),
  evidence: text("evidence").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const chapterMemories = sqliteTable("chapter_memories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  chapterId: integer("chapter_id").notNull().references(() => chapters.id),
  chapterNumber: integer("chapter_number").notNull(),
  summary: text("summary").notNull(),
  eventsJson: text("events_json").notNull().default("[]"),
  entitiesJson: text("entities_json").notNull().default("[]"),
  stateChangesJson: text("state_changes_json").notNull().default("[]"),
  knowledgeChangesJson: text("knowledge_changes_json").notNull().default("[]"),
  threadUpdatesJson: text("thread_updates_json").notNull().default("[]"),
  unresolvedJson: text("unresolved_json").notNull().default("[]"),
  keywordsJson: text("keywords_json").notNull().default("[]"),
  searchText: text("search_text").notNull().default(""),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("idx_chapter_memories_chapter").on(table.chapterId),
  index("idx_chapter_memories_project_number").on(table.projectId, table.chapterNumber),
]);

export const storySummaries = sqliteTable("story_summaries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  level: text("level", { enum: ["stage", "novel"] }).notNull(),
  groupKey: text("group_key").notNull(),
  title: text("title").notNull(),
  startChapter: integer("start_chapter").notNull().default(1),
  endChapter: integer("end_chapter").notNull().default(1),
  summary: text("summary").notNull(),
  entitiesJson: text("entities_json").notNull().default("[]"),
  keywordsJson: text("keywords_json").notNull().default("[]"),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("idx_story_summaries_project_level_group").on(table.projectId, table.level, table.groupKey),
  index("idx_story_summaries_project_level").on(table.projectId, table.level),
]);

export const providerSettings = sqliteTable("provider_settings", {
  id: integer("id").primaryKey(),
  provider: text("provider").notNull().default("OpenAI 兼容接口"),
  baseUrl: text("base_url").notNull().default(""),
  apiKey: text("api_key").notNull().default(""),
  defaultModel: text("default_model").notNull().default(""),
  ideaModel: text("idea_model").notNull().default(""),
  authorModel: text("author_model").notNull().default(""),
  librarianModel: text("librarian_model").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const worldbuildingRuns = sqliteTable("worldbuilding_runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull().references(() => projects.id),
  goal: text("goal").notNull(),
  briefJson: text("brief_json").notNull().default("{}"),
  status: text("status", { enum: ["running", "waiting_user", "checkpoint", "paused", "completed"] }).notNull().default("running"),
  phase: text("phase").notNull().default("理解目标"),
  decisionsJson: text("decisions_json").notNull().default("[]"),
  questionsJson: text("questions_json").notNull().default("[]"),
  stepCount: integer("step_count").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("idx_worldbuilding_runs_project_updated").on(table.projectId, table.updatedAt)]);

export const worldbuildingTasks = sqliteTable("worldbuilding_tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  runId: integer("run_id").notNull().references(() => worldbuildingRuns.id),
  position: integer("position").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  status: text("status", { enum: ["pending", "in_progress", "completed"] }).notNull().default("pending"),
  resultSummary: text("result_summary").notNull().default(""),
}, (table) => [uniqueIndex("idx_worldbuilding_tasks_run_position").on(table.runId, table.position)]);

export const worldbuildingDrafts = sqliteTable("worldbuilding_drafts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  runId: integer("run_id").notNull().references(() => worldbuildingRuns.id),
  projectId: integer("project_id").notNull().references(() => projects.id),
  operation: text("operation", { enum: ["create", "update"] }).notNull().default("create"),
  targetEntryId: integer("target_entry_id").references(() => codexEntries.id),
  category: text("category").notNull(),
  name: text("name").notNull(),
  summary: text("summary").notNull(),
  relationsJson: text("relations_json").notNull().default("[]"),
  impact: text("impact").notNull().default(""),
  status: text("status", { enum: ["draft", "committed", "discarded"] }).notNull().default("draft"),
  sourceTask: text("source_task").notNull().default(""),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [
  uniqueIndex("idx_worldbuilding_drafts_run_category_name").on(table.runId, table.category, table.name),
  index("idx_worldbuilding_drafts_project_status").on(table.projectId, table.status),
]);

export const worldbuildingMessages = sqliteTable("worldbuilding_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  runId: integer("run_id").notNull().references(() => worldbuildingRuns.id),
  role: text("role", { enum: ["agent", "user", "system"] }).notNull(),
  content: text("content").notNull(),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("idx_worldbuilding_messages_run_created").on(table.runId, table.createdAt)]);

export const agentSettings = sqliteTable("agent_settings", {
  agentKey: text("agent_key").primaryKey(),
  systemPrompt: text("system_prompt").notNull(),
  temperature: real("temperature").notNull().default(0.7),
  reasoningEffort: text("reasoning_effort").notNull().default("medium"),
  maxOutputTokens: integer("max_output_tokens").notNull().default(4096),
  stream: integer("stream", { mode: "boolean" }).notNull().default(true),
  updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const aiCallLogs = sqliteTable("ai_call_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").references(() => projects.id),
  agentKey: text("agent_key", { enum: ["idea", "author", "librarian"] }).notNull(),
  status: text("status", { enum: ["running", "success", "error"] }).notNull().default("running"),
  model: text("model").notNull().default(""),
  userInput: text("user_input").notNull().default(""),
  apiInputJson: text("api_input_json").notNull().default("{}"),
  outputText: text("output_text").notNull().default(""),
  parsedOutputJson: text("parsed_output_json").notNull().default(""),
  errorMessage: text("error_message").notNull().default(""),
  durationMs: integer("duration_ms").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => [index("idx_ai_call_logs_project_created").on(table.projectId, table.createdAt)]);
