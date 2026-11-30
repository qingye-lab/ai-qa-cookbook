# ep04 · 给测试 MCP 加 6 道写安全锁

零依赖 Node.js 22+ 演示包，展示如何把企业测试平台的写工具（如用例结果回写、缺陷提单）安全暴露给 AI Agent：

1. **白名单 + 生产域名段熔断**：`prod`、`www`、`live` 命中任意域名段即禁止写，即使配置写了 `write`；同源相对路径防令牌带出白名单。
2. **两段式写入（`preview -> commit`）**：`confirmToken` 单次有效、10 分钟过期、绑定 payload 哈希；无变化直接返回 `noop: true`。
3. **写后强制回读校验**：commit 后重新读出字段比对，平台静默丢弃或改写字段直接报 `VERIFY_FAILED`。
4. **批量部分失败精确报告**：`applyEach` 返回 `details.partial = { applied, failedAt, notAttempted }`，避免整批重发。
5. **ISO 7064 校验位脱敏**：抹除令牌、手机号、邮箱和合法身份证号，但保留内嵌日期的 18 位业务单号。
6. **脱敏 JSONL 审计日志**与完整 MCP 工具 `annotations` / `additionalProperties: false` 声明。

## 运行

```bash
node --test
```
