# ep05 · 运行台账（Run Ledger）与可复用 SKILL 模板

零依赖 Node.js 22+ 演示包，用约 160 行代码落地两个解决 AI 长链路测试失忆的核心组件：

1. **`ledger.mjs`（运行台账）**：
   - 校验消费数据必须由 `seed` 或前置步骤产出；
   - 校验同一单据上“可逆步骤在前、不可逆在后”（`afterIrreversible: true` 例外）；
   - 上游造数失败时，下游消费步骤传递性标记 `blocked`；
   - 校验 UI / API / DB 三层证据，缺失记为 `passed_partial`，补齐后自动升级 `passed`；
   - 持久化为 `ledger.json`，上下文压缩或重启新会话后直接从 `runnable` 断点续跑。
2. **`templates/`（2 份可直接复制改写的 `SKILL.md`）**：
   - `data-before-ui-skill.md`：先查数后点页面 + 一单多用规划；
   - `two-phase-write-skill.md`：测试平台回写与提单的两段式确认纪律。

## 运行

```bash
node --test
```
