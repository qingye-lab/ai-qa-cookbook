---
name: qa-platform-writeback
description: Safely sync test execution results and bug tickets to test management or issue tracking platforms using two-phase preview -> commit.
---

# 测试平台回写与提单安全规范

## 触发条件

- 需要批量回写测试计划执行状态和备注；
- 需要向缺陷平台新建、更新或关闭缺陷单。

## 强制步骤

1. **只读确认目标**：先通过列表/搜索接口确认目标计划 ID、用例 ID 或同名缺陷是否存在；按名称命中多个候选时立即停止并询问用户，不默认取第一项。
2. **先 Preview 再 Commit**：所有写操作先调用 `mode: "preview"`，把变更摘要（原值 -> 目标值）展示给用户；返回 `noop: true` 时跳过写入。
3. **参数不变**：拿到 `confirmToken` 并在用户确认后，用完全一致的参数调用 `mode: "commit"`。
4. **回读核对**：commit 返回 `VERIFY_FAILED` 或 `TIMEOUT_INDETERMINATE` 时，不报告成功、不盲目重试，先用只读接口核查平台实际状态。
5. **批量部分失败**：错误包含 `details.partial` 时，先汇报已写入项，只对 `failedAt` 起的剩余项重新走 preview -> commit。
