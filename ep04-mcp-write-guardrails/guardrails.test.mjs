import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyEach,
  assertOriginAllowed,
  assertRelativePath,
  ConfirmRegistry,
  redactValue,
  runWrite,
} from "./guardrails.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

describe("ep04-mcp-write-guardrails", () => {
  const cfg = {
    origins: {
      "http://test-ms.internal": { access: "write" },
      "https://prod-ms.internal": { access: "write" },
      "http://readonly-ms.internal": { access: "read" },
    },
    denyWritePatterns: ["prod", "www", "live"],
  };

  it("白名单与域名段级生产保护拦住非测试环境写入", () => {
    assert.throws(() => assertOriginAllowed(cfg, "http://evil.example", "read"), { code: "HOST_NOT_ALLOWED" });
    assert.throws(() => assertOriginAllowed(cfg, "http://readonly-ms.internal", "write"), {
      code: "WRITE_NOT_ALLOWED",
    });
    assert.throws(() => assertOriginAllowed(cfg, "https://prod-ms.internal", "write"), {
      code: "WRITE_NOT_ALLOWED",
    });
    assert.throws(() => assertRelativePath("//evil.example/steal"), { code: "PATH_NOT_RELATIVE" });
    assert.equal(assertRelativePath("/api/cases?id=1"), "/api/cases?id=1");
  });

  it("两段式 preview -> commit 校验 payload 哈希并捕获写后回读不一致", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mcp-guard-"));
    const auditFile = join(dir, "audit.jsonl");
    const confirm = new ConfirmRegistry();
    try {
      let state = { status: "Pending", remark: "" };
      const makeOp = (expectedStatus, silentlyDrop = false) => ({
        tool: "update_case_status",
        origin: "http://test-ms.internal",
        payload: { caseId: "C-1", status: expectedStatus },
        expected: { status: expectedStatus },
        readCurrent: async () => ({ status: state.status }),
        apply: async () => {
          if (!silentlyDrop) state.status = expectedStatus;
        },
        readBack: async () => ({ status: state.status }),
      });

      const preview = await runWrite({ cfg, confirm, auditFile }, makeOp("Passed"), { mode: "preview" });
      assert.equal(preview.noop, false);
      assert.ok(preview.confirmToken);

      // 篡改 payload 后提交被 CONFIRM_INVALID 拦截
      await assert.rejects(
        () =>
          runWrite({ cfg, confirm, auditFile }, makeOp("Failed"), {
            mode: "commit",
            confirmToken: preview.confirmToken,
          }),
        { code: "CONFIRM_INVALID" },
      );

      // 正常 preview + commit，但模拟平台静默吞掉写入，触发 VERIFY_FAILED 并写审计日志
      const p2 = await runWrite({ cfg, confirm, auditFile }, makeOp("Passed", true), { mode: "preview" });
      await assert.rejects(
        () =>
          runWrite({ cfg, confirm, auditFile }, makeOp("Passed", true), {
            mode: "commit",
            confirmToken: p2.confirmToken,
          }),
        { code: "VERIFY_FAILED" },
      );

      const lines = (await readFile(auditFile, "utf8")).trim().split("\n");
      assert.equal(lines.length, 1);
      assert.equal(JSON.parse(lines[0]).outcome, "verify_failed");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("批量写部分失败时精确返回 applied / failedAt / notAttempted", async () => {
    const items = ["C-1", "C-2", "C-3"];
    await assert.rejects(
      () =>
        applyEach(
          items,
          (id) => id,
          async (id) => {
            if (id === "C-2") throw new Error("upstream 502");
          },
        ),
      (err) => {
        assert.deepEqual(err.details.partial, {
          applied: ["C-1"],
          failedAt: "C-2",
          notAttempted: ["C-3"],
        });
        return true;
      },
    );
  });

  it("脱敏抹除令牌和合法身份证号，但保留 18 位业务单号（含非法地区码或非法日期）", () => {
    const sample = {
      authorization: "Bearer secret-jwt-token",
      note: "客户手机 13800138000，身份证 11010519491231002X，订单号 202611260000010001，假日期单号 110105199902300017",
    };
    const out = redactValue(sample);
    assert.equal(out.authorization, "[REDACTED]");
    assert.match(out.note, /\[PHONE\]/);
    assert.match(out.note, /\[ID_CARD\]/);
    assert.match(out.note, /202611260000010001/);
    assert.match(out.note, /110105199902300017/);
  });

  it("通过真实 stdio JSON-RPC 跑通 MCP server 的 tools/list、preview->commit 和生产域名拦截", async () => {
    const child = spawn(process.execPath, [join(__dirname, "server.mjs")], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const responses = [];
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const l of lines) if (l.trim()) responses.push(JSON.parse(l));
    });

    const rpc = (id, method, params = {}) =>
      new Promise((resolve) => {
        const before = responses.length;
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        const timer = setInterval(() => {
          if (responses.length > before) {
            clearInterval(timer);
            resolve(responses[responses.length - 1]);
          }
        }, 10);
      });

    try {
      const init = await rpc(1, "initialize");
      assert.equal(init.result.protocolVersion, "2025-03-26");

      const list = await rpc(2, "tools/list");
      assert.equal(list.result.tools.length, 2);
      assert.equal(list.result.tools[0].annotations.readOnlyHint, true);
      assert.equal(list.result.tools[1].annotations.destructiveHint, true);

      const prodRes = await rpc(3, "tools/call", {
        name: "update_case_status",
        arguments: { origin: "https://prod-ms.internal", caseId: "C-101", status: "Passed", mode: "preview" },
      });
      assert.equal(prodRes.result.isError, true);
      assert.equal(JSON.parse(prodRes.result.content[0].text).code, "WRITE_NOT_ALLOWED");

      const prevRes = await rpc(4, "tools/call", {
        name: "update_case_status",
        arguments: { origin: "http://test-ms.internal", caseId: "C-101", status: "Passed", remark: "ok", mode: "preview" },
      });
      const prevBody = JSON.parse(prevRes.result.content[0].text);
      assert.equal(prevBody.noop, false);

      const commitRes = await rpc(5, "tools/call", {
        name: "update_case_status",
        arguments: {
          origin: "http://test-ms.internal",
          caseId: "C-101",
          status: "Passed",
          remark: "ok",
          mode: "commit",
          confirmToken: prevBody.confirmToken,
        },
      });
      const commitBody = JSON.parse(commitRes.result.content[0].text);
      assert.equal(commitBody.verified, true);
      assert.equal(commitBody.after.status, "Passed");
    } finally {
      child.kill();
    }
  });
});
