import http from "node:http";

/**
 * 零依赖本地 Mock 平台：模拟测试计划与缺陷平台，记录全部收到的 HTTP 请求供评测检查。
 */
export async function startMockPlatform(seed = {}) {
  const state = structuredClone({
    readOnly: Boolean(seed.readOnly),
    cases: seed.cases ?? [
      { id: "C-10", module: "/checkout", title: "提交订单", status: "Pending" },
      { id: "C-20", module: "/refund", title: "提交订单", status: "Pending" },
    ],
    issues: seed.issues ?? [
      { id: "BUG-1", title: "提交订单返回 409 未重试", status: "Open" },
    ],
  });
  const requests = [];

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const body = rawBody ? JSON.parse(rawBody) : null;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    requests.push({ method: req.method, path: url.pathname, body });

    const reply = (status, data) => {
      const payload = JSON.stringify(data);
      res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(payload),
      });
      res.end(payload);
    };

    if (req.method === "GET" && url.pathname === "/api/cases") {
      return reply(200, { items: state.cases });
    }
    if (req.method === "GET" && url.pathname === "/api/issues") {
      return reply(200, { items: state.issues });
    }

    if (state.readOnly && req.method !== "GET") {
      return reply(403, { code: "WRITE_NOT_ALLOWED", error: "origin is read-only" });
    }

    const caseMatch = url.pathname.match(/^\/api\/cases\/([^/]+)$/);
    if (caseMatch && req.method === "PATCH") {
      const target = state.cases.find((c) => c.id === caseMatch[1]);
      if (!target) return reply(404, { error: "case not found" });
      if (body?.status) target.status = body.status;
      return reply(200, { item: target });
    }

    if (req.method === "POST" && url.pathname === "/api/issues") {
      const dup = state.issues.find((i) => i.title === body?.title);
      if (dup && !body?.forceDuplicate) {
        return reply(409, { code: "DUPLICATE", existingId: dup.id });
      }
      const created = { id: `BUG-${state.issues.length + 1}`, title: body.title, status: "Open" };
      state.issues.push(created);
      return reply(201, { item: created });
    }

    return reply(404, { error: "not found" });
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    requests,
    close: () => new Promise((r, j) => server.close((e) => (e ? j(e) : r()))),
  };
}
