import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { startLabServer } from "./server.mjs";
import { matchCodeExact, submitWithRetry409 } from "./helpers/antd-helpers.mjs";

describe("ep01-antd-pitfalls-lab", () => {
  let lab;

  before(async () => {
    lab = await startLabServer({
      port: 0,
      faults: { busyAttempts: 2, warehouseDelayMs: 50 },
    });
  });

  after(async () => {
    await lab.close();
  });

  it("首页 HTML 包含隐藏测量行与 Toast 容器陷阱结构", async () => {
    const res = await fetch(`${lab.url}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /class="ant-table-measure-row"/);
    assert.match(html, /class="ant-message"/);
  });

  it("前端脚本保留旧弹窗 DOM 与旧下拉面板 DOM（复现幽灵节点坑）", async () => {
    const res = await fetch(`${lab.url}/app.js`);
    assert.equal(res.status, 200);
    const js = await res.text();
    assert.match(js, /root\.classList\.add\("hidden"\)/);
    assert.match(js, /ant-select-dropdown-hidden/);
  });

  it("仓库搜索同时返回 11024 上海仓（排第一）与 1024 北京仓，验证精确边界匹配不误选", async () => {
    const res = await fetch(`${lab.url}/api/warehouses?q=1024`);
    assert.equal(res.status, 200);
    const { items } = await res.json();
    const names = items.map((w) => w.name);

    // 模拟盲选首项会误选中 11024 上海仓
    assert.equal(names[0], "11024 上海仓");
    assert.ok(names.includes("1024 北京仓"));

    // 使用边界正则精确匹配，命中 1024 北京仓
    assert.equal(matchCodeExact(names, "1024"), "1024 北京仓");
  });

  it("提交审批前 2 次触发 409 防重锁，带回读的退避重试在第 3 次成功", async () => {
    lab.reset();

    // 直接请求 1 次必然撞 409
    const naiveRes = await fetch(`${lab.url}/api/orders/ORD-0001/submit`, { method: "POST" });
    assert.equal(naiveRes.status, 409);
    assert.equal(naiveRes.headers.get("retry-after"), "1");

    // 重置后走 submitWithRetry409，前 2 次 409 后第 3 次成功
    lab.reset();
    const result = await submitWithRetry409(lab.url, "ORD-0001", {
      maxAttempts: 4,
      baseDelayMs: 10,
    });
    assert.equal(result.ok, true);
    assert.equal(result.attempt, 3);
    assert.equal(result.body.item.status, "pending_approval");
  });

  it("新建草稿订单后可编辑并查回最新状态", async () => {
    lab.reset();
    const createRes = await fetch(`${lab.url}/api/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customer: "华东测试客户", warehouse: "1024 北京仓", amount: 2500 }),
    });
    assert.equal(createRes.status, 201);
    const { item } = await createRes.json();
    assert.equal(item.id, "ORD-0003");
    assert.equal(item.status, "draft");

    const editRes = await fetch(`${lab.url}/api/orders/${item.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount: 2999 }),
    });
    assert.equal(editRes.status, 200);
    const updated = await editRes.json();
    assert.equal(updated.item.amount, 2999);
  });
});
