---
name: qa-data-before-ui
description: Execute complex B2B workflow tests using Data-Before-UI prep, case chaining, and a persistent Run Ledger. Use when testing multi-step forms, approvals, or cross-system orders.
---

# Data-Before-UI 与一单多用测试流程

## 何时使用

- 测试对象包含多角色审批、表单草稿态/终态流转或跨系统单据；
- 单条回归超过 5 个步骤，容易因为上下文压缩丢失前序单号。

## 执行顺序

1. **开工先读台账**：检查当前目录是否已有 `ledger.json`。已有未完成运行直接从 `runnable` 续跑，不要重新造数。
2. **先查只读库锁定数据**：在打开浏览器前，用只读 SQL 或选项接口确认测试账号、客户状态、余额、审批人配置全部满足条件，写入台账 `seed`。
3. **规划一单多用链**：同一张单据上，先排可逆步骤（只读筛选、暂存编辑、字段边界拦截），再排不可逆步骤（提交审批、驳回、作废）。
4. **分三层留证**：每一步结束同时记录 UI 展示、关键 API 响应状态/字段、数据库落库行；缺哪层记为 `passed_partial`，后续补齐后再升级为 `passed`。
5. **收尾复盘**：把本次新发现的定位器问题、业务边界口径、常用查数 SQL 补写进项目知识库，不存凭据和个人敏感信息。

## 禁止事项

- 禁止在浏览器里反复点弹窗盲试客户和商品组合；
- 禁止在下游用例尚未消费完单号前提前推动终态或删除草稿；
- 禁止在证据缺失时直接标记用例通过。
