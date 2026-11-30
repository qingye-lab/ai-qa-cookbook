#!/usr/bin/env node
/**
 * Minimal stdio JSON-RPC 2.0 MCP server demonstrating guarded read/write tools.
 * Zero third-party dependencies (Node.js 22+).
 */
import readline from "node:readline";
import { assertOriginAllowed, ConfirmRegistry, GuardError, redactValue, runWrite } from "./guardrails.mjs";

const ORIGIN = "http://test-ms.internal";
const config = {
  origins: {
    [ORIGIN]: { access: "write" },
    "https://prod-ms.internal": { access: "write" }, // still blocked by denyWritePatterns
    "http://readonly-ms.internal": { access: "read" },
  },
  denyWritePatterns: ["prod", "www", "live"],
};

const store = new Map([
  ["C-101", { id: "C-101", title: "登录成功", status: "Pending", remark: "" }],
  ["C-102", { id: "C-102", title: "错密码拦截", status: "Passed", remark: "已验证" }],
]);

const confirm = new ConfirmRegistry();

const TOOLS = [
  {
    name: "get_case",
    description: "Read one test case by id. Read-only.",
    annotations: { readOnlyHint: true, destructiveHint: false },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["origin", "caseId"],
      properties: {
        origin: { type: "string" },
        caseId: { type: "string" },
      },
    },
  },
  {
    name: "update_case_status",
    description: "Update a test case status using two-phase preview -> commit with read-back verification.",
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["origin", "caseId", "status", "mode"],
      properties: {
        origin: { type: "string" },
        caseId: { type: "string" },
        status: { type: "string", enum: ["Passed", "Failed", "Blocked"] },
        remark: { type: "string" },
        mode: { type: "string", enum: ["preview", "commit"] },
        confirmToken: { type: "string" },
      },
    },
  },
];

async function handleToolCall(name, args) {
  if (name === "get_case") {
    assertOriginAllowed(config, args.origin, "read");
    const rec = store.get(args.caseId);
    if (!rec) throw new GuardError("NOT_FOUND", `Case ${args.caseId} not found`);
    return { ok: true, data: rec };
  }

  if (name === "update_case_status") {
    const rec = store.get(args.caseId);
    if (!rec) throw new GuardError("NOT_FOUND", `Case ${args.caseId} not found`);
    const payload = { caseId: args.caseId, status: args.status, remark: args.remark ?? "" };
    return runWrite(
      { cfg: config, confirm, auditFile: process.env.QA_AUDIT_FILE },
      {
        tool: "update_case_status",
        origin: args.origin,
        payload,
        expected: { status: args.status, remark: args.remark ?? "" },
        readCurrent: async () => ({ status: rec.status, remark: rec.remark }),
        apply: async () => {
          rec.status = args.status;
          rec.remark = args.remark ?? "";
        },
        readBack: async () => ({ status: rec.status, remark: rec.remark }),
      },
      { mode: args.mode, confirmToken: args.confirmToken },
    );
  }

  throw new GuardError("UNKNOWN_TOOL", `Unknown tool: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = msg;
  if (method?.startsWith("notifications/")) return;

  let reply;
  if (method === "initialize") {
    reply = {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "mcp-write-guardrails-demo", version: "1.0.0" },
      },
    };
  } else if (method === "tools/list") {
    reply = { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  } else if (method === "tools/call") {
    try {
      const result = await handleToolCall(params.name, params.arguments ?? {});
      reply = {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(redactValue(result)) }] },
      };
    } catch (err) {
      reply = {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                ok: false,
                code: err instanceof GuardError ? err.code : "INTERNAL_ERROR",
                message: err.message,
                details: err instanceof GuardError ? err.details : undefined,
              }),
            },
          ],
        },
      };
    }
  } else {
    reply = { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
  }

  process.stdout.write(`${JSON.stringify(reply)}\n`);
});
