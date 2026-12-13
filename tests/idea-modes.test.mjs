import test from "node:test";
import assert from "node:assert/strict";
import { workspace } from "./application.mjs";

for (const stream of [true,false]) {
  test(`discussion, candidates and outline stay independent and retain early decisions (stream=${stream})`, async () => {
    let output;
    const calls = [];
    const { get, post, load } = await workspace(async (_, options) => {
      const payload = JSON.parse(options.body);
      calls.push(payload);
      assert.equal(payload.stream, stream);
      if (!stream) return Response.json({choices:[{message:{content:output}}]});
      const chunks = [...output].map(content=>"data: "+JSON.stringify({choices:[{delta:{content}}]})+"\n\n");
      return new Response(chunks.join("")+"data: [DONE]\n\n",{headers:{"content-type":"text/event-stream"}});
    });
    const { projectId, chapterId } = await post(0,"createProject",{title:"测试"});
    const settings = await load("app/api/settings/route.ts");
    await settings.POST(new Request("http://localhost/api/settings",{method:"POST",body:JSON.stringify({
      baseUrl:"http://localhost/test",defaultModel:"test",agents:{idea:{stream}},
    })}));
    const endpoint = await load("app/api/ai/idea/route.ts");
    const { readAgentResponse } = await load("app/aiStream.ts");
    async function ask(mode,conversation=[],message="") {
      return readAgentResponse(await endpoint.POST(new Request("http://localhost/api/ai/idea",{
        method:"POST",headers:{accept:"application/x-ndjson"},
        body:JSON.stringify({projectId,chapterId,mode,message,conversation}),
      })));
    }
    const history = Array.from({length:12},(_,i)=>({role:i%2?"ai":"user",text:i?"讨论"+i:"主角不要离开城堡",pinned:i===0}));
    const block = {kind:"outline",title:"旧纲",content:"旧方向"};
    await post(projectId,"saveChapterIdeas",{chapterId,items:[block]});
    output = '留在城堡更好。<IDEAS_JSON>{"ideas":[{"summary":"不应提取"}],"outline":{"objective":"不要覆盖"}}</IDEAS_JSON>';
    const reply = await ask("chat",history,"我想再考虑一下");
    assert.equal(reply.reply,"留在城堡更好。");
    assert.equal(reply.outline,null);
    assert.equal(reply.ideas.length,0);
    const session = (await get(projectId)).sessions[chapterId];
    assert.equal(session.messages.length,14);
    assert.equal(session.messages[0].pinned,true);
    assert.deepEqual(session.candidates,[]);
    output = '{"ideas":[{"title":"沙漏","summary":"钟声倒转"}],"outline":{"objective":"不该出现"}}';
    const result = await ask("ideas",session.messages);
    assert.equal(result.ideas[0].title,"沙漏");
    assert.equal(result.outline,null);
    output = '{"outline":{"title":"城堡","objective":"寻找沙漏","beats":["停在门前"]}}';
    const outline = await ask("outline",session.messages);
    assert.match(outline.outline.content,/寻找沙漏/);
    assert.ok(calls[2].messages.some(m=>m.content.includes("【作者标记重点】主角不要离开城堡")));
    assert.ok(calls[2].messages.some(m=>m.content.includes("旧方向")));
    assert.match(calls[0].messages[0].content,/自由讨论/);
    output = "没有给出结构化内容";
    await assert.rejects(ask("outline",session.messages),/原脉络已保留/);
    const current = await get(projectId);
    assert.equal(current.sessions[chapterId].messages.length,14);
    assert.equal(current.sessions[chapterId].candidates.length,1);
    assert.equal(current.chapterIdeas[0].content,"旧方向");
    const {id:other} = await post(projectId,"createChapter");
    await post(projectId,"saveIdeaSession",{chapterId:other,messages:[{role:"user",text:"第二章"}]});
    await post(projectId,"clearIdeaContext",{chapterId});
    const after = await get(projectId);
    assert.equal(after.sessions[chapterId],undefined);
    assert.equal(after.sessions[other].messages[0].text,"第二章");
    assert.equal(after.chapterIdeas.length,1);
    const long = Array.from({length:30},(_,i)=>({role:"user",content:"前".repeat(3000)+i,pinned:i===0}));
    const compact = endpoint.discussionContext(long);
    assert.ok(compact[0].content.endsWith(long[0].content));
    assert.ok(compact[1].content.length<3000);
    assert.equal(compact.at(-1).content,long.at(-1).content);
  });
}
