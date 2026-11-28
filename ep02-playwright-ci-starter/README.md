# ep02 · Playwright + TypeScript 入门工程模板

配套《AI 时代的 QA》专栏文章：演示如何把 AI 生成的单条脚本改造成可进仓库、可接 CI 的工程化测试集。

## 工程约定

- **POM 与断言分离**：`tests/pages/` 只放定位器和页面动作，**不包含任何 `expect()`**；所有业务断言留在 `tests/*.spec.ts`。
- **告别 CSS 类名**：在 `playwright.config.ts` 中配置 `testIdAttribute: 'data-test'`，全部使用 `getByRole` / `getByPlaceholder` / `getByTestId`。
- **凭据外置**：账号密码走 `.env`（本地）或 GitHub Actions `secrets`（CI），绝不硬编码进仓库。

## 快速运行

```bash
cp .env.example .env
npm install
npm run typecheck
npx playwright install chromium
npm test
```

## 延伸阅读

如果你的团队需要更完整的 **YAML 确定性测试资产 + 智能 Selector 恢复 + 运行时 Agent 探索** 框架，可以参考开源项目：[qingye-lab/ai-playwright-framework](https://github.com/qingye-lab/ai-playwright-framework)。
