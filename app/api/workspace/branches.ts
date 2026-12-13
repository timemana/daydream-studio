import { env } from "cloudflare:workers";

export function branchSchema() {
  const db = env.DB;
  return [
    db.prepare(`CREATE TABLE IF NOT EXISTS story_branches (project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      book_id INTEGER NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT '', is_main INTEGER NOT NULL DEFAULT 0)`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_branch_name ON story_branches(book_id, name)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_book_main ON story_branches(book_id) WHERE is_main = 1"),
    db.prepare(`CREATE TABLE IF NOT EXISTS branch_points (project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL, kind TEXT NOT NULL, chapter_number INTEGER NOT NULL, label TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(project_id, seq))`),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS idx_point_chapter ON branch_points(project_id, chapter_number) WHERE kind = 'chapter'"),
    db.prepare(`CREATE TABLE IF NOT EXISTS point_records (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL, kind TEXT NOT NULL, chapter_number INTEGER NOT NULL DEFAULT 0, payload TEXT NOT NULL)`),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_point_records ON point_records(project_id, seq, kind)"),
    db.prepare(`CREATE TABLE IF NOT EXISTS idea_sessions (chapter_id INTEGER PRIMARY KEY REFERENCES chapters(id) ON DELETE CASCADE,
      messages_json TEXT NOT NULL DEFAULT '[]', candidates_json TEXT NOT NULL DEFAULT '[]')`),
  ];
}

type PointKind = "upgrade" | "manual" | "start" | "chapter";
type Point = { seq: number; kind: PointKind; chapterNumber: number; label: string };
type Branch = { projectId: number; bookId: number; name: string; isMain: number };

// One record per entity keeps large manuscripts out of a single JSON value.
// Columns are fixed by this module, never supplied by the client.
const columns = {
  codex_entries: "category name summary visibility facts_json source revision updated_at",
  plot_threads: "title hidden_truth status last_advanced_chapter payoff_window",
  story_summaries: "level group_key title start_chapter end_chapter summary entities_json keywords_json updated_at",
  chapters: "chapter_number title body status word_count updated_at",
  chapter_ideas: "kind title content position created_at",
  chapter_memories: "chapter_number summary events_json entities_json state_changes_json knowledge_changes_json thread_updates_json unresolved_json keywords_json search_text created_at updated_at",
  canon_changes: "change_type description evidence created_at",
};
type Table = keyof typeof columns;
const tables = Object.keys(columns) as Table[];
const chapterChildren = new Set<Table>(["chapter_ideas", "chapter_memories", "canon_changes"]);

// Thread IDs are local to a project. The ledger is append-only, so store each
// advance by its position in the ledger and map it to the new ID on restore.
function mapThreads(source: string, project: string, restore: boolean) {
  const id = restore
    ? "(SELECT id FROM ledger WHERE slot = json_extract(j.value, '$.threadId'))"
    : "(SELECT slot FROM ledger WHERE id = json_extract(j.value, '$.threadId'))";
  return `(WITH ledger AS (SELECT id, row_number() OVER (ORDER BY id) AS slot FROM plot_threads WHERE project_id = ${project})
    SELECT json_group_array(CASE WHEN j.type = 'object' THEN
      CASE WHEN json_extract(j.value,'$.action') = 'advance' THEN json_set(j.value,'$.threadId',${id}) ELSE json(j.value) END
      ELSE j.value END) FROM json_each(${source}) j)`;
}

// Always include these statements in the same batch as the canon write.
export function capture(projectId: number, kind: PointKind, label: string, number = 0, skipped: number[] = []) {
  const db = env.DB;
  const point = db.prepare(`INSERT INTO branch_points(project_id, seq, kind, chapter_number, label)
    SELECT ?1, COALESCE(MAX(seq),0)+1, ?2, COALESCE(NULLIF(?3,0),
      (SELECT MAX(chapter_number) FROM chapters WHERE project_id=?1 ${kind === "start" ? "AND status='canon'" : ""}),0), ?4
    FROM branch_points WHERE project_id=?1`).bind(projectId, kind, number, label);
  const rows = tables.map((table) => {
    const child = chapterChildren.has(table);
    const c = child ? "c" : "t";
    const scoped = child || table === "chapters";
    const params: (number | string)[] = [projectId];
    let filter = "";
    if (scoped && (kind === "chapter" || kind === "start")) {
      params.push(number);
      const scope = kind === "chapter" ? `${c}.chapter_number=?2` : `${c}.status='canon' AND ${c}.chapter_number<?2`;
      // Blank drafts keep their place and writing blocks, never canon records.
      if (skipped.length && (table === "chapters" || table === "chapter_ideas")) {
        params.push(JSON.stringify(skipped));
        filter = ` AND ((${scope}) OR (${c}.status='draft' AND ${c}.chapter_number IN (SELECT value FROM json_each(?3))))`;
      } else {
        filter = ` AND ${scope}`;
      }
    }
    const fields = columns[table].split(" ").map((key) => {
      const value = key === "thread_updates_json" ? mapThreads("t.thread_updates_json", "?1", false) : `t.${key}`;
      return `'${key}', ${value}`;
    });
    return db.prepare(`INSERT INTO point_records(project_id, seq, kind, chapter_number, payload)
      SELECT ?1, (SELECT MAX(seq) FROM branch_points WHERE project_id=?1), '${table}', ${scoped ? c + ".chapter_number" : "0"},
        json_object(${fields.join(", ")})
      FROM ${table} t ${child ? "JOIN chapters c ON c.id=t.chapter_id" : ""}
      WHERE t.project_id=?1${filter} ORDER BY t.id`).bind(...params);
  });
  return [point, ...rows];
}

export async function registerBooks() {
  const db = env.DB;
  const missing = await db.prepare(`SELECT id FROM projects WHERE id NOT IN (SELECT project_id FROM story_branches)`).all<{ id: number }>();
  for (const { id } of missing.results) {
    try {
      await db.batch([
        db.prepare("INSERT INTO story_branches(project_id, book_id, name, is_main) VALUES (?, ?, '主线', 1)").bind(id, id),
        // Legacy candidate cards belonged to the whole project. Expose them only on the last chapter.
        db.prepare(`INSERT INTO idea_sessions(chapter_id, candidates_json)
          SELECT id, (SELECT json_group_array(json_object('id',id,'title',title,'summary',summary,'risk',risk))
          FROM (SELECT * FROM idea_cards WHERE project_id=?1 ORDER BY id DESC LIMIT 5))
          FROM chapters WHERE project_id=?1 ORDER BY chapter_number DESC LIMIT 1`).bind(id),
        ...capture(id, "upgrade", "升级前存档"),
      ]);
    } catch (error) {
      // Two tabs may open the same old book simultaneously.
      if (!await db.prepare("SELECT 1 FROM story_branches WHERE project_id=?").bind(id).first()) throw error;
    }
  }
}

export async function storyInfo(projectId: number) {
  const db = env.DB;
  const [branches, points, sessions] = await Promise.all([
    db.prepare(`SELECT b.project_id AS projectId, b.name, b.note, b.origin, b.is_main AS isMain,
      (SELECT MAX(chapter_number) FROM chapters WHERE project_id=b.project_id) AS chapterNumber
      FROM story_branches b WHERE book_id=(SELECT book_id FROM story_branches WHERE project_id=?)
      ORDER BY b.is_main DESC, b.project_id`).bind(projectId).all(),
    db.prepare(`SELECT seq, kind, chapter_number AS chapterNumber, label, created_at AS createdAt FROM branch_points
      WHERE project_id=? AND kind <> 'start' ORDER BY seq DESC`).bind(projectId).all(),
    db.prepare(`SELECT chapter_id AS chapterId, messages_json AS messages, candidates_json AS candidates FROM idea_sessions
      JOIN chapters ON chapters.id=chapter_id WHERE project_id=?`).bind(projectId).all<{chapterId:number; messages:string; candidates:string}>(),
  ]);
  return { branches: branches.results, points: points.results,
    sessions: Object.fromEntries(sessions.results.map((s) => [s.chapterId, { messages: JSON.parse(s.messages), candidates: JSON.parse(s.candidates) }])) };
}

function restoreRecords(table: Table, project: string, seq: number, full: boolean) {
  const child = chapterChildren.has(table);
  const scoped = child || table === "chapters";
  const keys = columns[table].split(" ");
  const values = keys.map((key) => {
    const value = `json_extract(r.payload,'$.${key}')`;
    return key === "thread_updates_json" ? mapThreads(value, project, true) : value;
  });
  // The initial checkpoint holds legacy canon. It and each new chapter
  // include any intervening blank drafts once. Named saves hold all drafts.
  const condition = scoped && !full
    ? `(p.kind='chapter' OR p.seq=(SELECT MAX(seq) FROM branch_points WHERE project_id=${project} AND kind='start'))`
    : "r.seq=?1";
  return env.DB.prepare(`INSERT INTO ${table}(project_id, ${child ? "chapter_id," : ""} ${keys.join(",")})
    SELECT ${project}, ${child ? "c.id," : ""} ${values.join(",")}
    FROM point_records r JOIN branch_points p ON p.project_id=r.project_id AND p.seq=r.seq
    ${child ? `JOIN chapters c ON c.project_id=r.project_id AND c.chapter_number=r.chapter_number` : ""}
    WHERE r.project_id=${project} AND r.kind='${table}' AND r.seq<=?1 AND ${condition}
    ORDER BY r.id`).bind(seq);
}

async function fork(branch: Branch, seq: number, mode: string, name: string, note: string) {
  const db = env.DB;
  const source = branch.projectId;
  const point = await db.prepare(`SELECT seq, kind, label, chapter_number AS chapterNumber FROM branch_points
    WHERE project_id=? AND seq=? AND kind<>'start'`).bind(source, seq).first<Point>();
  if (!point) throw new Error("找不到该分支的回溯点");
  const full = point.kind !== "chapter";
  if (full ? mode !== "restore" : !["continue", "rewrite"].includes(mode)) throw new Error("回溯方式无效");
  const rewrite = mode === "rewrite";
  const cutoff = rewrite ? (await db.prepare(`SELECT MAX(seq) AS seq FROM branch_points
    WHERE project_id=? AND seq<? AND kind IN ('chapter','start')`).bind(source, seq).first<{ seq:number }>())?.seq : seq;
  if (!cutoff) throw new Error("缺少章前存档，无法安全重写");
  const origin = `${branch.name} · ${full ? point.label : `第 ${point.chapterNumber} 章${rewrite ? "重写" : "后续写"}`}`;
  // In this atomic batch the new AUTOINCREMENT row is the highest project ID.
  // No source references survive the copy, including in inherited checkpoints.
  const next = "(SELECT MAX(id) FROM projects)";
  const batch = [
    db.prepare("INSERT INTO projects(title,genre,premise) SELECT title,genre,premise FROM projects WHERE id=? RETURNING id").bind(source),
    db.prepare(`INSERT INTO story_branches(project_id,book_id,name,note,origin) VALUES (${next},?,?,?,?)`).bind(branch.bookId, name, note, origin),
    db.prepare(`INSERT INTO branch_points(project_id,seq,kind,chapter_number,label,created_at)
      SELECT ${next},seq,kind,chapter_number,label,created_at FROM branch_points
      WHERE project_id=? AND seq<=? AND (kind IN ('chapter','start') OR seq=?)`).bind(source, cutoff, cutoff),
    db.prepare(`INSERT INTO point_records(project_id,seq,kind,chapter_number,payload)
      SELECT ${next},seq,kind,chapter_number,payload FROM point_records WHERE project_id=?
      AND seq IN (SELECT seq FROM branch_points WHERE project_id=${next}) ORDER BY id`).bind(source),
    ...tables.map((table) => restoreRecords(table, next, cutoff, full)),
  ];
  if (rewrite) {
    // This point includes blanks between the previous checkpoint and the
    // rewrite target. Only the target loses its existing writing blocks.
    batch.push(db.prepare(`INSERT INTO chapters(project_id,chapter_number,title,body,status,word_count)
      SELECT ${next},chapter_number,json_extract(payload,'$.title'),json_extract(payload,'$.body'),'draft',json_extract(payload,'$.word_count')
      FROM point_records WHERE project_id=? AND seq=? AND kind='chapters'`).bind(source, seq));
    const keys = columns.chapter_ideas.split(" ");
    batch.push(db.prepare(`INSERT INTO chapter_ideas(project_id,chapter_id,${keys.join(",")})
      SELECT ${next},c.id,${keys.map(key => `json_extract(r.payload,'$.${key}')`).join(",")}
      FROM point_records r JOIN chapters c ON c.project_id=${next} AND c.chapter_number=r.chapter_number
      WHERE r.project_id=? AND r.seq=? AND r.kind='chapter_ideas' AND r.chapter_number<? ORDER BY r.id`)
      .bind(source, seq, point.chapterNumber));
  } else if (!full) {
    batch.push(db.prepare(`INSERT INTO chapters(project_id,chapter_number,title) VALUES (${next},?,?)`)
      .bind(point.chapterNumber + 1, `第${point.chapterNumber + 1}章`));
  }
  const [created] = await db.batch(batch);
  return (created.results[0] as { id:number }).id;
}

export async function branchAction(action: string, projectId: number, input: Record<string, unknown>) {
  const db = env.DB;
  const branch = await db.prepare("SELECT project_id AS projectId,book_id AS bookId,name,is_main AS isMain FROM story_branches WHERE project_id=?")
    .bind(projectId).first<Branch>();
  if (!branch) return Response.json({ error: "作品或分支不存在，请刷新" }, { status: 404 });

  if (action === "savePoint") {
    const label = String(input.label ?? "").trim().slice(0, 80);
    if (!label) return Response.json({ error: "请输入存档名" }, { status: 400 });
    await db.batch(capture(projectId, "manual", label));
    return Response.json({ ok: true });
  }
  if (action === "forkBranch" || action === "editBranch") {
    const name = String(input.name ?? "").trim().slice(0, 48);
    const note = String(input.note ?? "").trim().slice(0, 300);
    if (!name || await db.prepare("SELECT 1 FROM story_branches WHERE book_id=? AND name=? AND project_id<>?")
      .bind(branch.bookId, name, action === "forkBranch" ? -1 : projectId).first()) {
      return Response.json({ error: "请填写尚未使用的分支名" }, { status: 400 });
    }
    if (action === "forkBranch") {
      return Response.json({ projectId: await fork(branch, Number(input.seq), String(input.mode), name, note) });
    }
    await db.prepare("UPDATE story_branches SET name=?, note=? WHERE project_id=?").bind(name, note, projectId).run();
    return Response.json({ projectId });
  }
  if (action === "setMain") {
    await db.batch([
      db.prepare(`UPDATE story_branches SET is_main=0,
        name=CASE WHEN name='主线' AND project_id<>?1 AND NOT EXISTS
          (SELECT 1 FROM story_branches WHERE book_id=?2 AND name='原主线') THEN '原主线' ELSE name END
        WHERE book_id=?2 AND is_main=1 AND EXISTS (SELECT 1 FROM story_branches WHERE project_id=?1)`).bind(projectId, branch.bookId),
      db.prepare("UPDATE story_branches SET is_main=1 WHERE project_id=?").bind(projectId),
    ]);
    return Response.json({ projectId });
  }
  if (action === "renameProject") {
    const title = String(input.title ?? "").trim().slice(0, 120);
    if (!title) return Response.json({ error: "小说名称不能为空" }, { status: 400 });
    await db.prepare("UPDATE projects SET title=? WHERE id IN (SELECT project_id FROM story_branches WHERE book_id=?)").bind(title, branch.bookId).run();
    return Response.json({ ok: true, projectId, title });
  }

  if (action === "deleteProject" || action === "deleteBranch") {
    const whole = action === "deleteProject";
    if (!whole && branch.isMain) return Response.json({ error: "请先指定另一条主线" }, { status: 400 });
    const next = await db.prepare("SELECT project_id AS id FROM story_branches WHERE is_main=1 AND book_id " + (whole ? "<>" : "=") + " ? ORDER BY project_id DESC LIMIT 1")
      .bind(branch.bookId).first<{ id: number }>();
    if (!next) return Response.json({ error: "至少需要保留一本小说" }, { status: 400 });
    const scope = whole ? "SELECT project_id FROM story_branches WHERE book_id=?" : "SELECT project_id FROM story_branches WHERE project_id=? AND is_main=0";
    const target = whole ? branch.bookId : projectId;
    const tables = ["worldbuilding_drafts","worldbuilding_runs","chapter_ideas","canon_changes","chapter_memories","story_summaries","ai_call_logs","plot_threads","codex_entries","idea_cards","chapters"];
    await db.batch([
      ...["worldbuilding_messages","worldbuilding_tasks"].map((table) => db.prepare("DELETE FROM "+table+" WHERE run_id IN (SELECT id FROM worldbuilding_runs WHERE project_id IN ("+scope+"))").bind(target)),
      ...tables.map((table) => db.prepare("DELETE FROM "+table+" WHERE project_id IN ("+scope+")").bind(target)),
      db.prepare("DELETE FROM projects WHERE id IN ("+scope+")").bind(target),
    ]);
    return Response.json({ ok: true, nextProjectId: next.id });
  }
  return null;
}
