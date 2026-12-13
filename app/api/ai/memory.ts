import { env } from "cloudflare:workers";

type MemoryRow = {
  chapterId: number; chapterNumber: number; summary: string; eventsJson: string;
  entitiesJson: string; stateChangesJson: string; knowledgeChangesJson: string;
  threadUpdatesJson: string; unresolvedJson: string; keywordsJson: string; searchText: string;
};

type SummaryRow = {
  level: "stage" | "novel"; groupKey: string; title: string; startChapter: number;
  endChapter: number; summary: string; entitiesJson: string; keywordsJson: string;
};

function parseList(value: string) {
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
}

function normalized(value: string) { return value.toLowerCase().replace(/\s+/g, "").replace(/[^\p{L}\p{N}]/gu, ""); }

function bigrams(value: string) {
  const text = normalized(value).slice(0, 12000);
  const result = new Set<string>();
  for (let index = 0; index < text.length - 1; index += 1) result.add(text.slice(index, index + 2));
  return result;
}

function relevance(query: string, text: string, terms: unknown[]) {
  const cleanQuery = normalized(query);
  let score = 0;
  for (const term of terms) {
    const clean = normalized(String(term));
    if (clean.length >= 2 && cleanQuery.includes(clean)) score += Math.min(18, 5 + clean.length * 1.5);
  }
  const queryPairs = bigrams(query);
  const textPairs = bigrams(text);
  let overlap = 0;
  for (const pair of queryPairs) if (textPairs.has(pair)) overlap += 1;
  if (queryPairs.size && textPairs.size) score += overlap / Math.sqrt(queryPairs.size * textPairs.size) * 30;
  return score;
}

export async function loadMemoryContext(projectId: number, query: string, excludeChapterIds: number[] = [], limit = 12) {
  const [memoryRows, summaryRows] = await Promise.all([
    env.DB.prepare(`SELECT chapter_id AS chapterId, chapter_number AS chapterNumber, summary, events_json AS eventsJson,
      entities_json AS entitiesJson, state_changes_json AS stateChangesJson, knowledge_changes_json AS knowledgeChangesJson,
      thread_updates_json AS threadUpdatesJson, unresolved_json AS unresolvedJson, keywords_json AS keywordsJson, search_text AS searchText
      FROM chapter_memories WHERE project_id = ? ORDER BY chapter_number DESC LIMIT 600`).bind(projectId).all<MemoryRow>(),
    env.DB.prepare(`SELECT level, group_key AS groupKey, title, start_chapter AS startChapter, end_chapter AS endChapter,
      summary, entities_json AS entitiesJson, keywords_json AS keywordsJson FROM story_summaries
      WHERE project_id = ? ORDER BY start_chapter`).bind(projectId).all<SummaryRow>(),
  ]);
  const excluded = new Set(excludeChapterIds);
  const ranked = memoryRows.results
    .filter((row) => !excluded.has(Number(row.chapterId)))
    .map((row) => {
      const entities = parseList(row.entitiesJson); const keywords = parseList(row.keywordsJson);
      const matchedTerms = [...entities, ...keywords].map(String).filter((term) => normalized(term).length >= 2 && normalized(query).includes(normalized(term))).slice(0, 20);
      return { row, entities, keywords, matchedTerms, score: relevance(query, row.searchText || row.summary, [...entities, ...keywords]) };
    })
    .sort((a, b) => b.score - a.score || Number(b.row.chapterNumber) - Number(a.row.chapterNumber));
  const chosen = ranked.filter((item) => item.score >= 1.5).slice(0, limit);
  if (chosen.length < Math.min(4, limit)) {
    for (const item of ranked) {
      if (chosen.includes(item)) continue;
      chosen.push(item);
      if (chosen.length >= Math.min(4, limit)) break;
    }
  }
  const memories = chosen.map(({ row, entities, keywords, matchedTerms, score }) => ({
    chapterId: Number(row.chapterId), chapterNumber: Number(row.chapterNumber), summary: row.summary,
    events: parseList(row.eventsJson), entities, stateChanges: parseList(row.stateChangesJson),
    knowledgeChanges: parseList(row.knowledgeChangesJson), threadUpdates: parseList(row.threadUpdatesJson),
    unresolved: parseList(row.unresolvedJson), keywords, retrievalReason: matchedTerms.length ? `命中实体/关键词：${matchedTerms.join("、")}` : "文本关联或近期记忆补位", relevanceScore: Number(score.toFixed(2)),
  }));
  const novel = summaryRows.results.filter((item) => item.level === "novel");
  const stages = summaryRows.results.filter((item) => item.level === "stage")
    .map((item) => ({ item, score: relevance(query, `${item.title}\n${item.summary}`, [...parseList(item.entitiesJson), ...parseList(item.keywordsJson)]) }))
    .sort((a, b) => b.score - a.score || Number(b.item.endChapter) - Number(a.item.endChapter))
    .slice(0, 6).map(({ item, score }) => ({ ...item, entities: parseList(item.entitiesJson), keywords: parseList(item.keywordsJson), relevanceScore: Number(score.toFixed(2)), entitiesJson: undefined, keywordsJson: undefined }));
  return { hierarchy: [...novel.map((item) => ({ ...item, entities: parseList(item.entitiesJson), keywords: parseList(item.keywordsJson), entitiesJson: undefined, keywordsJson: undefined })), ...stages], memories };
}
