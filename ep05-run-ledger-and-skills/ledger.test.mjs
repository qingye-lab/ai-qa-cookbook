import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addSteps,
  appendEvidence,
  completeStep,
  createLedger,
  loadLedger,
  saveLedger,
  startStep,
  summarize,
} from "./ledger.mjs";

describe("ep05-run-ledger-and-skills", () => {
  it("拒绝不可逆步骤排在同数据的可逆步骤之前，以及未产出的消费依赖", () => {
    const l1 = createLedger({ runId: "r1", title: "顺序校验", seed: { customerId: "CUST-01" } });
    assert.throws(
      () =>
        addSteps(l1, [
          { id: "S1", title: "提交审批", reversible: false, consumes: ["orderId"] },
        ]),
      { code: "LEDGER_INVARIANT" },
    );

    const l2 = createLedger({ runId: "r2", title: "可逆顺序", seed: { orderId: "ORD-01" } });
    assert.throws(
      () =>
        addSteps(l2, [
          { id: "S1", title: "提交审批", reversible: false, consumes: ["orderId"] },
          { id: "S2", title: "草稿编辑校验", reversible: true, consumes: ["orderId"] },
        ]),
      { code: "LEDGER_INVARIANT" },
    );
  });

  it("三层证据不全记为 passed_partial，补齐证据后自动升级为 passed", () => {
    const l = createLedger({ runId: "r3", title: "三层证据", seed: { customerId: "CUST-01" } });
    addSteps(l, [
      { id: "S1", title: "创建草稿单", reversible: false, consumes: ["customerId"], produces: ["orderId"] },
    ]);
    startStep(l, "S1");
    const s1 = completeStep(l, "S1", {
      outcome: "passed",
      outputs: { orderId: "ORD-9001" },
      evidence: { ui: ["screenshot/s1.png"], api: ["POST /api/orders -> 201"] },
    });
    assert.equal(s1.status, "passed_partial");
    assert.deepEqual(s1.missingEvidence, ["db"]);

    appendEvidence(l, "S1", { db: ["SELECT status FROM orders WHERE id='ORD-9001' -> draft"] });
    assert.equal(s1.status, "passed");
    assert.deepEqual(s1.missingEvidence, []);
  });

  it("上游造数步骤失败时，下游消费步骤传递性标记为 blocked", () => {
    const l = createLedger({ runId: "r4", title: "传递阻塞", seed: { customerId: "CUST-01" } });
    addSteps(l, [
      { id: "S1", title: "建草稿单", reversible: false, consumes: ["customerId"], produces: ["orderId"] },
      { id: "S2", title: "草稿边界校验", reversible: true, consumes: ["orderId"] },
      { id: "S3", title: "提交审批", reversible: false, consumes: ["orderId"], produces: ["approvalId"] },
      { id: "S4", title: "审批后只读校验", reversible: true, consumes: ["approvalId"], afterIrreversible: true },
    ]);

    startStep(l, "S1");
    completeStep(l, "S1", { outcome: "failed", note: "客户余额不足" });

    const sum = summarize(l);
    assert.equal(sum.counts.failed, 1);
    assert.equal(sum.counts.blocked, 3);
    assert.deepEqual(
      sum.blocked.map((b) => b.id),
      ["S2", "S3", "S4"],
    );
    assert.equal(sum.done, true);
  });

  it("落盘后新会话读取台账，直接从 runnable 断点续跑", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ledger-demo-"));
    const file = join(dir, "ledger.json");
    try {
      const l = createLedger({ runId: "r5", title: "断点续跑", seed: { customerId: "CUST-01" } });
      addSteps(l, [
        { id: "S1", title: "建草稿单", reversible: false, consumes: ["customerId"], produces: ["orderId"] },
        { id: "S2", title: "草稿编辑检查", reversible: true, consumes: ["orderId"] },
        { id: "S3", title: "提交审批", reversible: false, consumes: ["orderId"] },
      ]);
      startStep(l, "S1");
      completeStep(l, "S1", {
        outcome: "passed",
        outputs: { orderId: "ORD-7788" },
        evidence: { ui: ["ui.png"], api: ["201"], db: ["row=draft"] },
      });
      await saveLedger(file, l);

      // 模拟上下文压缩或重启新会话后恢复
      const resumed = await loadLedger(file);
      assert.equal(resumed.data.orderId, "ORD-7788");
      assert.deepEqual(summarize(resumed).runnable, ["S2"]);
      // S3 是不可逆步骤，必须等前面的可逆步骤 S2 完成
      assert.throws(() => startStep(resumed, "S3"), { code: "STEP_BLOCKED" });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
