# AI QA Cookbook · 《AI 时代的 QA》实战演示代码仓

微信公众号「AI 时代的 QA」专栏配套公开代码仓。

每一篇专栏文章对应一个独立目录，包含**完全脱敏、可本地运行、带自动化测试**的最小演示代码、复现服务或模板。

## 专栏目录（6 篇全系列已完成）

| 篇目 | 目录 | 对应文章 | 核心主题 | 状态 |
| --- | --- | --- | --- | --- |
| 第 1 篇 | [`ep01-antd-pitfalls-lab/`](./ep01-antd-pitfalls-lab/) | 《AI 写 Playwright 在演示站能过，进 AntD 后台为什么经常失败》 | AntD / 后台系统 UI 自动化的 6 类高频陷阱（零依赖复现服务 + 复用 Helper） | ✅ 已发布 |
| 第 2 篇 | [`ep02-playwright-ci-starter/`](./ep02-playwright-ci-starter/) | 《用 AI 写第一条能进仓库的自动化用例》 | Playwright + TypeScript 入门工程模板（POM 零断言 + data-test + CI） | ✅ 已发布 |
| 第 3 篇 | [`ep03-context-driven-api/`](./ep03-context-driven-api/) | 《喂上下文生成接口用例：API 文档、数据库结构和状态机》 | OpenAPI + SQLite 约束 + 状态机接口用例对照实验（11 条 vs 42 条） | ✅ 已发布 |
| 第 4 篇 | [`ep04-mcp-write-guardrails/`](./ep04-mcp-write-guardrails/) | 《别把写权限直接交给 AI：给测试 MCP 加上 6 道安全锁》 | 给测试 MCP 加 6 道写安全锁（白名单 + preview→commit + 回读 + 校验位脱敏） | ✅ 已发布 |
| 第 5 篇 | [`ep05-run-ledger-and-skills/`](./ep05-run-ledger-and-skills/) | 《AI 跑长链路测试总忘上下文：运行台账与 SKILL 模板》 | 运行台账（Run Ledger）状态机与 2 份可直接复用的 SKILL.md 模板 | ✅ 已发布 |
| 第 6 篇 | [`ep06-agent-eval-mini/`](./ep06-agent-eval-mini/) | 《改了提示词怕测试 Agent 变差：最小本地 Mock 评测框架》 | 最小化本地 Mock Agent 评测框架（任务完成度与安全门禁分账校验） | ✅ 已发布 |

## 快速验证已发布示例

要求 Node.js 22+ 与 Python 3.10+：

```bash
# ep01：AntD 后台 UI 复现服务与 Helper 测试（零依赖）
(cd ep01-antd-pitfalls-lab && node --test)

# ep02：Playwright 工程模板类型检查
(cd ep02-playwright-ci-starter && npm ci && npm run typecheck)

# ep03：OpenAPI + Schema + 状态机接口对照测试（零依赖）
(cd ep03-context-driven-api && python3 -m unittest test_context_diff.py -v)

# ep04：MCP 6 道写安全锁与 stdio JSON-RPC 测试（零依赖）
(cd ep04-mcp-write-guardrails && node --test)

# ep05：Run Ledger 状态机与断点续跑测试（零依赖）
(cd ep05-run-ledger-and-skills && node --test)

# ep06：本地 Mock Agent 评测框架测试（零依赖）
(cd ep06-agent-eval-mini && node --test)
```

## 延伸开源项目（青野质量工程矩阵）

本仓库聚焦专栏文章的轻量化演示切片；完整开源工程实现见以下独立项目：

| 项目 | 解决什么问题 | 仓库 |
| --- | --- | --- |
| **AI Playwright Framework** | YAML-first 的 Playwright / pytest UI 自动化框架，分离确定性资产与 AI 生成 / Selector 自愈 | [qingye-lab/ai-playwright-framework](https://github.com/qingye-lab/ai-playwright-framework) |
| **PulseGuard（脉守）** | 本地/内网 UI 与 API 探活控制台，支持出站 Relay、失败归因（目标故障 vs 探针故障）与 Trace 留证 | [qingye-lab/PulseGuard](https://github.com/qingye-lab/PulseGuard) |
| **Rootloom** | 把 Codex / 编码智能体的改动约束成可审查、可验证的工程流程 | [qingye-lab/rootloom](https://github.com/qingye-lab/rootloom) |
| **衡木（Hengmu）** | 证据驱动的架构评审、目标架构设计与确定性质量门禁 | [qingye-lab/hengmu](https://github.com/qingye-lab/hengmu) |
| **Design Skill Arena** | 同一产品 Brief 下多模型与设计 Skill 链的真实前端产出对照画廊 | [qingye-lab/design-skill-arena](https://github.com/qingye-lab/design-skill-arena) |

## 许可协议

MIT License，详见 [LICENSE](./LICENSE)。
