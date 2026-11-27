# ep01 · AntD / 后台系统 UI 自动化踩坑靶场

零依赖（纯 Node.js 22+ 内置模块，无需 `npm install`），30 秒本地启动，专门用来复现和验证企业级 B2B 后台系统的 6 类高频 UI 自动化陷阱。

## 复现的 6 类陷阱

| # | 陷阱 | 页面/接口里怎么触发 | 正确解法（见 `helpers/antd-helpers.mjs`） |
| --- | --- | --- | --- |
| 1 | 隐藏测量行 | 表格 `tbody` 首行是 `tr.ant-table-measure-row[aria-hidden="true"]` | 只选 `tr.ant-table-row[data-row-key]`，禁止 `tbody tr:first-child` |
| 2 | 残留旧弹窗 | 关闭弹窗只加 `.hidden`（`display:none`），不移除 DOM | `getVisibleModal()` 过滤 `:not(.hidden)` 且取 `.last()` |
| 3 | 残留异步下拉 + 子串误选 | 搜索 `1024` 异步返回 `11024 上海仓`（排第 1）和 `1024 北京仓` | `selectAntdOptionExact()` / `matchCodeExact()` 边界精确匹配 |
| 4 | 3 秒自动销毁的 Toast | `.ant-message-notice` 3 秒后从 DOM 移除 | `installToastRecorder()` 初始化注入 `MutationObserver` 持久化录制 |
| 5 | 短暂禁用 + 409 防重锁 | 提交按钮禁用 1.5s，且 `POST /api/orders/:id/submit` 前 2 次回 409 | `submitWithRetry409()` 带回读校验的有上限退避重试 |
| 6 | SPA 编辑态不改 URL | 点击编辑打开草稿态弹窗，`location.href` 始终不变 | 等待目标视图特征 DOM，不要 `waitForURL` |

## 快速开始

```bash
# 运行零依赖自动化校验（验证接口契约、409 重试、1024/11024 精确匹配与 DOM 结构）
node --test

# 启动本地靶场页面，在浏览器或 Playwright 中实操
node server.mjs
# 打开 http://127.0.0.1:4173
```
