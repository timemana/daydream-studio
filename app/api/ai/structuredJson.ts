export function extractJsonObject(raw: string, openTag = "", closeTag = "") {
  const taggedStart = openTag ? raw.indexOf(openTag) : -1;
  const source = taggedStart >= 0 ? raw.slice(taggedStart + openTag.length) : raw;
  const taggedEnd = closeTag ? source.indexOf(closeTag) : -1;
  const text = (taggedEnd >= 0 ? source.slice(0, taggedEnd) : source)
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = text.indexOf("{");
  if (start < 0) throw new Error("图书管理员的返回中没有找到 JSON 对象");
  let depth = 0; let inString = false; let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  throw new Error("图书管理员返回的 JSON 对象不完整，可能因输出长度限制被截断");
}
