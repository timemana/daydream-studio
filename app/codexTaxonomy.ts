export const CODEX_ROOTS = ["世界总览", "核心概念", "人物", "势力与组织", "地理", "历史与时间线", "力量体系"] as const;
export type CodexRoot = typeof CODEX_ROOTS[number];

export const CODEX_ROOT_ICONS: Record<CodexRoot, string> = {
  世界总览: "界", 核心概念: "核", 人物: "人", 势力与组织: "势", 地理: "地",
  历史与时间线: "史", 力量体系: "力",
};

function segments(value: string) {
  return value.split(/\s*(?:\/|＞|>|\\)\s*/).map((part) => part.trim()).filter(Boolean);
}

export function normalizeCodexCategory(category: string, name = "", summary = "") {
  const parts = segments(category || "");
  const originalRoot = parts[0] || "";
  const rest = parts.slice(1);
  const content = `${category}\n${name}\n${summary}`;
  let root: CodexRoot;
  let defaultBranch = "";

  if (originalRoot === "社会与文化") {
    root = /阶层|制度|组织|政治|经济|宗教机构/.test(content) ? "势力与组织" : "世界总览";
    defaultBranch = root === "势力与组织" ? "社会结构" : "社会与文化";
  }
  else if (originalRoot === "科技与物品") {
    root = /物品|装备|器物|武器|道具|遗物/.test(`${name}\n${summary}`) ? "核心概念" : "力量体系";
    defaultBranch = root === "核心概念" ? "关键物品" : "科技体系";
  }
  else if (originalRoot === "物种与生态") { root = "地理"; defaultBranch = "物种与生态"; }
  else if ((CODEX_ROOTS as readonly string[]).includes(originalRoot)) root = originalRoot as CodexRoot;
  else if (/人物|角色|主角|配角/.test(originalRoot)) { root = "人物"; defaultBranch = originalRoot === "人物" ? "" : originalRoot; }
  else if (/势力|组织|教会|阵营|国家机构/.test(originalRoot)) { root = "势力与组织"; defaultBranch = originalRoot; }
  else if (/地理|空间|国家|地区|城市|地点/.test(originalRoot)) { root = "地理"; defaultBranch = originalRoot; }
  else if (/历史|时间|年代|纪元/.test(originalRoot)) { root = "历史与时间线"; defaultBranch = originalRoot === "历史与时间线" ? "" : originalRoot; }
  else if (/力量|魔法|能力|超凡|修炼/.test(originalRoot) && !/科技/.test(originalRoot)) { root = "力量体系"; defaultBranch = originalRoot === "力量体系" ? "" : originalRoot; }
  else if (/科技|能源|技术|机械|蒸汽/.test(originalRoot)) { root = "力量体系"; defaultBranch = "科技体系"; }
  else if (/物品|装备|器物|武器|道具|遗物/.test(originalRoot)) { root = "核心概念"; defaultBranch = "关键物品"; }
  else if (/社会|阶层|制度|经济|政治/.test(originalRoot)) { root = "势力与组织"; defaultBranch = "社会结构"; }
  else if (/文化|习俗|生活/.test(originalRoot)) { root = "世界总览"; defaultBranch = "社会与文化"; }
  else if (/种族|物种|生态|生物/.test(originalRoot)) { root = "地理"; defaultBranch = "物种与生态"; }
  else if (/核心|法则|基调|主题|概念|机制/.test(originalRoot)) { root = "核心概念"; defaultBranch = originalRoot === "核心概念" ? "" : originalRoot; }
  else if (/总览|世界观/.test(originalRoot)) { root = "世界总览"; defaultBranch = originalRoot === "世界总览" ? "" : originalRoot; }
  else if (/人物|勇者|主角|角色/.test(content)) root = "人物";
  else if (/教会|王室|财团|联盟|组织|势力|阵营/.test(content)) root = "势力与组织";
  else if (/帝国|城邦|首都|废土|裂隙|地区|城市|地理/.test(content)) root = "地理";
  else if (/魔法|契约|能力|力量体系/.test(content)) root = "力量体系";
  else if (/科技|蒸汽|机械|技术|能源|装置/.test(content)) { root = "力量体系"; defaultBranch = "科技体系"; }
  else if (/物品|装备|器物|武器|道具|遗物/.test(content)) { root = "核心概念"; defaultBranch = "关键物品"; }
  else if (/历史|战争|纪元|时间线/.test(content)) root = "历史与时间线";
  else if (/阶层|劳工|制度|政治|经济/.test(content)) { root = "势力与组织"; defaultBranch = "社会结构"; }
  else if (/习俗|文化|社会生活/.test(content)) { root = "世界总览"; defaultBranch = "社会与文化"; }
  else if (/物种|生态|生物|种族/.test(content)) { root = "地理"; defaultBranch = "物种与生态"; }
  else root = "核心概念";

  if (originalRoot === "力量体系与科技") {
    root = "力量体系";
    defaultBranch = /魔法|神术|契约|超凡|能力体系/.test(name) ? "" : "科技体系";
  }
  if (originalRoot === "核心势力与社会阶层") {
    root = "势力与组织";
    defaultBranch = /阶层|劳工|底层|社会/.test(`${name}\n${summary}`) ? "社会阶层" : "核心势力";
  }
  if (originalRoot === "地理空间与国家") { root = "地理"; defaultBranch = "国家与地区"; }
  if (originalRoot === "主要人物") { root = "人物"; defaultBranch = "主要人物"; }
  if (originalRoot === "核心设定") { root = "核心概念"; defaultBranch = "核心设定"; }

  if (originalRoot === "世界总览" && /核心设定|底层法则|核心机制|核心概念/.test(rest[0] || "")) root = "核心概念";
  if (originalRoot === "力量体系" && /科技|蒸汽|机械|技术|能源|装置/.test(name)) { defaultBranch = "科技体系"; }
  if (root === "人物" && /关系网|人物关系|关系图谱/.test(name)) { rest.length = 0; defaultBranch = "人物关系"; }

  const path = [root, ...(rest.length ? rest : defaultBranch && defaultBranch !== root ? [defaultBranch] : [])];
  return [...new Set(path)].join(" / ");
}
