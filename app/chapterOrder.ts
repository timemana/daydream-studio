export type ChapterForOrder = { chapterNumber: number; status: string; body: string };

export function isBlankDraft(chapter: ChapterForOrder) {
  return chapter.status === "draft" && !chapter.body.trim();
}

// The editor and the final write must agree, including on full-width spaces.
export function settlementOrderError(chapters: ChapterForOrder[], current: number) {
  const pending = chapters
    .filter(c => c.chapterNumber < current && c.status !== "canon" && !isBlankDraft(c))
    .map(c => c.chapterNumber)
    .sort((a, b) => a - b);
  if (pending.length) {
    return `请先确认第 ${pending.join("、")} 章的草稿，再结算第 ${current} 章。`;
  }
  if (chapters.some(c => c.chapterNumber > current && c.status === "canon")) {
    return "本章之后已有正史，无法精确还原当时的百科和线索。可以从现有存档开启分支。";
  }
  return "";
}
