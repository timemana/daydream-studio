import test from "node:test";
import assert from "node:assert/strict";
import { workspace } from "./application.mjs";

const settlement = (chapterId, title, threadUpdates=[]) => ({
  chapterId, title, body: title+"正文", memory: { summary:title, threadUpdates },
  stageSummary:{ summary:title+"阶段" }, novelSummary:{ summary:title+"全书" },
});

test("fork, rewrite and re-fork survive deletion of the original project and preserve thread history", async () => {
  const { db, get, post } = await workspace();
  const legacy = await get();
  assert.deepEqual(legacy.points.map(p=>p.kind), ["upgrade"]);
  const {projectId:book,chapterId:first} = await post(0,"createProject",{ title:"石头" });
  const entryId = (await get(book)).codex[0].id;
  const edit = (summary) => post(book,"saveCodexEntry",{entryId,name:"天空",summary});
  await edit("蓝");
  const {id:threadId} = await post(book,"savePlotThread",{ title:"星图",status:"planned" });
  await post(book,"saveChapterIdeas",{chapterId:first,items:[{kind:"outline",title:"一",content:"一的脉络"}]});
  await post(book,"confirmChapter",settlement(first,"一",[{action:"advance",threadId,status:"seeded"}]));
  const {id:second} = await post(book,"createChapter");
  await edit("绿");
  await post(book,"confirmChapter",settlement(second,"二",[{action:"advance",threadId,status:"resolved"},{action:"create",title:"新线索"}]));
  await edit("红");
  const source = await get(book);
  const [two,one] = source.points;
  assert.equal(source.threads.length,2);
  await assert.rejects(post(book,"confirmChapter",settlement(second,"重复")));
  await assert.rejects(post(book,"saveChapter",{chapterId:first,body:"替换"}));
  const fork = async (id,seq,mode,name) => get((await post(id,"forkBranch",{seq,mode,name})).projectId);
  const a = await fork(book,two.seq,"rewrite","改二");
  assert.deepEqual(a.chapters.map(c=>[c.status,c.body]),[["canon","一正文"],["draft","二正文"]]);
  assert.equal(a.threads.length,1);
  assert.equal(a.threads[0].status,"seeded");
  assert.notEqual(a.threads[0].id,threadId);
  assert.equal(a.chapterMemories[0].threadUpdates[0].threadId,a.threads[0].id);
  assert.equal(a.chapterIdeas[0].content,"一的脉络");
  assert.equal(a.codex[0].summary,"蓝");
  assert.deepEqual(a.storySummaries.map(s=>s.summary),["一全书","一阶段"]);
  assert.equal(a.chapterMemories.length,1);
  assert.equal(a.points.length,1);
  const b = await fork(book,two.seq,"continue","续写");
  assert.equal(b.chapters.at(-1).chapterNumber,3);
  assert.equal(b.codex[0].summary,"绿");
  assert.equal(b.threads[0].status,"resolved");
  assert.equal((await get(book)).codex[0].summary,"红");
  await post(a.project.id,"setMain");
  await post(book,"deleteBranch");
  const c = await fork(a.project.id,one.seq,"rewrite","重来");
  assert.equal(c.chapters.length,1);
  assert.equal(c.chapters[0].status,"draft");
  assert.equal(c.threads[0].status,"planned");
  assert.equal(c.storySummaries.length,0);
  await post(c.project.id,"confirmChapter",settlement(c.chapters[0].id,"新版"));
  assert.equal((await get(a.project.id)).chapters[0].body,"一正文");
  const d = await fork(b.project.id,two.seq,"continue","再续");
  assert.equal(d.chapterMemories[0].threadUpdates[0].threadId,d.threads[0].id);
  await post(d.project.id,"deleteProject");
  assert.equal((await get()).projects.length,1);
  assert.deepEqual(db.sql.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("named saves preserve drafts and blocks, not live changes, and failed checkpoint rolls back settlement", async () => {
  const { db, get, post } = await workspace();
  const {projectId:id,chapterId} = await post(0,"createProject",{title:"存档测试"});
  await post(id,"saveChapter",{chapterId,title:"草稿",body:"旧正文"});
  await post(id,"savePoint",{label:"第一次"});
  await post(id,"saveChapter",{chapterId,title:"草稿",body:"新正文"});
  const {projectId:copy} = await post(id,"forkBranch",{seq:1,mode:"restore",name:"复制"});
  assert.equal((await get(copy)).chapters[0].body,"旧正文");
  await assert.rejects(post(copy,"saveChapterIdeas",{chapterId,items:[]}));
  db.sql.exec("CREATE TRIGGER fail BEFORE INSERT ON point_records WHEN NEW.kind='chapter_memories' BEGIN SELECT RAISE(ABORT,'fail'); END");
  await assert.rejects(post(id,"confirmChapter",settlement(chapterId,"不能写入")));
  const after = await get(id);
  assert.equal(after.points.length,1);
  assert.equal(after.chapters[0].body,"新正文");
  assert.equal(after.chapterMemories.length,0);
});

test("legacy upgrade is idempotent, preserves manuscripts, and captures the correct first rewrite boundary", async () => {
  const { get, post, db } = await workspace();
  const original = await get();
  const id = original.project.id;
  const baseline = original.points[0];
  assert.equal((await get(id)).points.length,1);
  const old = original.chapters.slice(0,-1);
  const draft = original.chapters.at(-1);
  const originalCards = original.chapterIdeas.map(i=>i.content);
  await post(id,"confirmChapter",settlement(draft.id,"最后一章"));
  const point = (await get(id)).points[0];
  const rewrite = await post(id,"forkBranch",{seq:point.seq,mode:"rewrite",name:"旧书重写"});
  const branch = await get(rewrite.projectId);
  assert.deepEqual(branch.chapters.slice(0,-1).map(c=>c.body),old.map(c=>c.body));
  assert.equal(branch.chapters.at(-1).body,"最后一章正文");
  assert.equal(branch.chapterMemories.length,0);
  assert.equal(branch.points.length,0);
  assert.equal(branch.threads.length,original.threads.length);
  const copy = await post(id,"forkBranch",{seq:baseline.seq,mode:"restore",name:"升级前"});
  const before = await get(copy.projectId);
  assert.deepEqual(before.chapters.map(c=>c.body),original.chapters.map(c=>c.body));
  assert.deepEqual(before.chapterIdeas.map(i=>i.content),originalCards);
  assert.ok(before.chapterIdeas.every(i=>i.sourceIdeaId===null));
  assert.equal(before.chapters.at(-1).status,"draft");
  assert.equal(before.codex.length,original.codex.length);
  assert.equal(before.projects.length,1);
  await post(copy.projectId,"editBranch",{name:"保留",note:"旧稿"});
  await post(copy.projectId,"setMain");
  assert.equal((await get()).project.id,copy.projectId);
  await assert.rejects(post(copy.projectId,"deleteBranch"),/主线/);
  await post(id,"deleteBranch");
  assert.ok((await get(copy.projectId)).branches.some(b=>b.name==="保留"&&b.note==="旧稿"));
  assert.deepEqual(db.sql.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("each automatic point only snapshots its own chapter and a manual point also restores in-progress work",async()=>{
  const {get,post,db}=await workspace();
  const {projectId:id,chapterId}=await post(0,"createProject",{title:"长篇"});
  let current=chapterId;
  for (let n=1;n<=12;n++) {
    await post(id,"confirmChapter",settlement(current,"章节"+n));
    current=(await post(id,"createChapter")).id;
  }
  assert.equal(db.sql.prepare("SELECT COUNT(*) AS n FROM point_records WHERE project_id=? AND kind='chapters'").get(id).n,12);
  await post(id,"saveChapter",{chapterId:current,body:"存档草稿"});
  await post(id,"savePoint",{label:"手动"});
  const {points}=await get(id);
  const copy=await post(id,"forkBranch",{seq:points[0].seq,mode:"restore",name:"恢复"});
  const branch=await get(copy.projectId);
  assert.equal(branch.chapters.length,13);
  assert.equal(branch.chapters.at(-1).body,"存档草稿");
  assert.equal(branch.chapterMemories.length,12);
  const fromCopiedPoint=await post(copy.projectId,"forkBranch",{seq:points[2].seq,mode:"rewrite",name:"回到十一"});
  const rewritten=await get(fromCopiedPoint.projectId);
  assert.equal(rewritten.chapters.length,11);
  assert.equal(rewritten.chapterMemories.length,10);
  assert.equal(rewritten.storySummaries.find(s=>s.level==="novel").summary,"章节10全书");
});

test("first checkpoint skips legacy blanks 38 and 48 but keeps their numbers on both forks of 57", async () => {
  const { db, get, post } = await workspace();
  const { projectId: id } = await post(0, "createProject", { title: "旧书空白章" });
  db.sql.prepare("UPDATE chapters SET status='canon', body='第一章' WHERE project_id=?").run(id);
  const insert = db.sql.prepare("INSERT INTO chapters(project_id,chapter_number,title,body,status) VALUES (?,?,?,?,?)");
  const blanks = [38, 48];
  for (let n = 2; n <= 57; n++) {
    const body = n === 38 ? "" : n === 48 ? " \n\t　" : "正文" + n;
    insert.run(id, n, "章" + n, body, blanks.includes(n) || n === 57 ? "draft" : "canon");
  }
  db.sql.prepare(`INSERT INTO chapter_memories(project_id,chapter_id,chapter_number,summary)
    SELECT project_id,id,chapter_number,title FROM chapters WHERE project_id=? AND status='canon'`).run(id);
  await post(id, "savePoint", { label: "确认前" });
  const before = await get(id);
  const current = before.chapters.at(-1);
  await assert.rejects(post(id, "confirmChapter", settlement(before.chapters[37].id, "补写")), /之后已有正史/);
  await post(id, "confirmChapter", settlement(current.id, "章57"));
  const after = await get(id);
  assert.deepEqual(after.chapters.slice(0, 56), before.chapters.slice(0, 56));
  assert.deepEqual(after.points.filter(p => p.kind === "chapter").map(p => p.chapterNumber), [57]);
  for (const mode of ["continue", "rewrite"]) {
    const copy = await post(id, "forkBranch", { seq: after.points[0].seq, mode, name: mode });
    const branch = await get(copy.projectId);
    assert.deepEqual(branch.chapters.map(c => c.chapterNumber), Array.from({length: mode === "rewrite" ? 57 : 58}, (_, i) => i + 1));
    assert.deepEqual(branch.chapters.filter(c => !c.body.trim() && c.chapterNumber < 57).map(c => c.chapterNumber), blanks);
    assert.deepEqual(branch.chapters.filter(c => c.status === "draft").map(c => c.chapterNumber),
      [...blanks, mode === "rewrite" ? 57 : 58]);
    assert.equal(branch.chapterMemories.length, mode === "rewrite" ? 54 : 55);
    assert.ok(!branch.chapterMemories.some(m => blanks.includes(m.chapterNumber)));
  }
});

test("blank chapters between checkpoints keep their own blocks exactly once, including on rewrite", async () => {
  const { get, post } = await workspace();
  const { projectId: id, chapterId } = await post(0, "createProject", { title: "中间留白" });
  await post(id, "confirmChapter", settlement(chapterId, "一"));
  const { id: gap } = await post(id, "createChapter");
  const { id: third } = await post(id, "createChapter");
  const block = (chapterId, content) => post(id, "saveChapterIdeas", { chapterId, items: [{ kind: "manual", title: "想法", content }] });
  await block(gap, "留白时的想法");
  await block(third, "第三章想法");
  await post(id, "confirmChapter", settlement(third, "三"));
  const seq = (await get(id)).points[0].seq;
  await block(gap, "后来修改");
  const { id: fourth } = await post(id, "createChapter");
  await post(id, "confirmChapter", settlement(fourth, "四"));
  const last = (await get(id)).points[0].seq;
  for (const [point, mode] of [[seq, "rewrite"], [last, "continue"]]) {
    const copy = await post(id, "forkBranch", { seq: point, mode, name: mode });
    const branch = await get(copy.projectId);
    assert.deepEqual(branch.chapters.map(c => c.chapterNumber), mode === "rewrite" ? [1,2,3] : [1,2,3,4,5]);
    assert.equal(branch.chapters[1].status, "draft");
    assert.deepEqual(branch.chapterIdeas.filter(i => i.chapterId === branch.chapters[1].id).map(i => i.content), ["留白时的想法"]);
    if (mode === "rewrite") {
      assert.equal(branch.chapterIdeas.length, 1);
      assert.equal(branch.chapters[2].body, "三正文");
      await post(copy.projectId, "confirmChapter", settlement(branch.chapters[2].id, "新三"));
    }
  }
});

test("settlement identifies only earlier drafts with text and refuses a blank target", async () => {
  const { db, get, post } = await workspace();
  const { projectId: id, chapterId } = await post(0, "createProject", { title: "草稿顺序" });
  await post(id, "createChapter");
  const { id: third } = await post(id, "createChapter");
  const { id: fourth } = await post(id, "createChapter");
  db.sql.prepare("UPDATE chapters SET body='仍有正文' WHERE id IN (?,?)").run(chapterId, third);
  await assert.rejects(post(id, "confirmChapter", settlement(fourth, "四")), /请先确认第 1、3 章的草稿/);
  await assert.rejects(post(id, "confirmChapter", { ...settlement(chapterId, "一"), body: "\t　 \n" }), /正文不能为空/);
  const unchanged = await get(id);
  assert.equal(unchanged.points.length, 0);
  assert.equal(unchanged.chapterMemories.length, 0);
  assert.ok(unchanged.chapters.every(c => c.status === "draft"));
});

test("idea, author and settlement receive only the selected branch's earlier canon", async () => {
  const calls = [];
  const { get, post, load } = await workspace(async (_, options) => {
    const messages = JSON.parse(options.body).messages;
    calls.push(JSON.stringify(messages));
    const content = messages[0].content.includes("正史结算") ? JSON.stringify(settlement(0,"新结算")) : "新路线";
    return Response.json({choices:[{message:{content}}]});
  });
  const {projectId:old, chapterId:first} = await post(0,"createProject",{title:"时光",premise:"初始百科"});
  const settings = await load("app/api/settings/route.ts");
  await settings.POST(new Request("http://localhost/api/settings",{method:"POST",body:JSON.stringify({
    defaultModel:"test",baseUrl:"http://localhost/test",agents:{idea:{stream:false},author:{stream:false},librarian:{stream:false}},
  })}));
  await post(old,"confirmChapter",settlement(first,"共同起点"));
  const {id:second}=await post(old,"createChapter");
  await post(old,"saveCodexEntry",{entryId:(await get(old)).codex[0].id,name:"未来词条",summary:"未来百科"});
  await post(old,"confirmChapter",settlement(second,"未来记忆",[{action:"create",title:"未来线索"}]));
  const seq = (await get(old)).points.at(-1).seq;
  const {projectId} = await post(old,"forkBranch",{seq,mode:"continue",name:"新路线"});
  const chapterId = (await get(projectId)).chapters.at(-1).id;
  await post(projectId,"saveChapterIdeas",{chapterId,items:[{kind:"manual",title:"新点子",content:"新剧情"}]});
  for (const role of ["idea","author","settlement"]) {
    const api = await load("app/api/ai/"+role+"/route.ts");
    const result = await api.POST(new Request("http://localhost/api/ai/"+role,{method:"POST",body:JSON.stringify({
      projectId,chapterId,title:"新的章节",body:"新的正文",message:"请讨论",currentBody:"新的正文",
    })}));
    const output = await result.text();
    assert.ok(result.ok,output);
    assert.doesNotMatch(output,/"type":"error"/);
  }
  assert.equal(calls.length,3);
  for (const prompt of calls) {
    assert.match(prompt,/共同起点/);
    assert.match(prompt,/初始百科/);
    assert.doesNotMatch(prompt,/未来百科|未来记忆|未来词条|未来线索/);
  }
});
