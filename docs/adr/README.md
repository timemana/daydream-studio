# 架构决策记录

ADR（Architecture Decision Record）用于记录会长期影响系统边界、数据模型或工作流的决定。它补充变更日志：变更日志回答“用户看到了什么变化”，ADR 回答“为什么这样设计”。

## 使用规则

1. 只有难以轻易回滚、影响多个模块或未来维护方式的决定才写 ADR。
2. 文件名使用递增编号，例如 `0002-memory-retrieval.md`。
3. 状态使用 `Proposed`、`Accepted`、`Superseded` 或 `Rejected`。
4. 已接受的 ADR 不直接改写历史；新决定推翻旧决定时，新建 ADR 并互相标注替代关系。
5. 每篇 ADR 至少包含背景、决定、后果三部分。

## 索引

- [0001：正史和核心线索采用审核后写入](0001-review-before-canon-write.md) — Accepted
- [0002：分支独立存储与章节回溯](0002-independent-branches.md) — Accepted
- [0003：空白草稿与章节结算](0003-blank-chapters.md) — Accepted

