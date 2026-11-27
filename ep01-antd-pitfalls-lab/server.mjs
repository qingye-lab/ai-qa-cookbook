import http from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

const WAREHOUSES = [
  { code: "11024", name: "11024 上海仓" },
  { code: "1024", name: "1024 北京仓" },
  { code: "2048", name: "2048 广州仓" },
];

function createInitialOrders() {
  return [
    {
      id: "ORD-0001",
      customer: "示例客户 A",
      warehouse: "1024 北京仓",
      amount: 1280,
      status: "draft",
      note: "草稿单，可编辑与提交审批",
    },
    {
      id: "ORD-0002",
      customer: "示例客户 B",
      warehouse: "11024 上海仓",
      amount: 3600,
      status: "approved",
      note: "已审批通过的只读单",
    },
  ];
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function startLabServer(options = {}) {
  const port = options.port ?? 0;
  const host = options.host ?? "127.0.0.1";
  const faults = {
    busyAttempts: options.faults?.busyAttempts ?? 2,
    warehouseDelayMs: options.faults?.warehouseDelayMs ?? 300,
  };

  let orders = createInitialOrders();
  let nextSeq = 3;
  const submitAttempts = new Map();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${host}`);
      const { pathname } = url;

      if (pathname === "/api/orders" && req.method === "GET") {
        return sendJson(res, 200, { items: orders });
      }

      if (pathname === "/api/warehouses" && req.method === "GET") {
        if (faults.warehouseDelayMs > 0) await sleep(faults.warehouseDelayMs);
        const q = (url.searchParams.get("q") ?? "").trim();
        const items = q ? WAREHOUSES.filter((w) => w.name.includes(q)) : WAREHOUSES;
        return sendJson(res, 200, { items });
      }

      if (pathname === "/api/orders" && req.method === "POST") {
        const body = await readJsonBody(req);
        if (!body.customer || !body.warehouse) {
          return sendJson(res, 400, { error: "customer and warehouse are required" });
        }
        const order = {
          id: `ORD-${String(nextSeq++).padStart(4, "0")}`,
          customer: String(body.customer),
          warehouse: String(body.warehouse),
          amount: Number(body.amount ?? 0),
          status: "draft",
          note: String(body.note ?? ""),
        };
        orders.push(order);
        return sendJson(res, 201, { item: order });
      }

      const orderMatch = pathname.match(/^\/api\/orders\/([^/]+)$/);
      if (orderMatch) {
        const id = decodeURIComponent(orderMatch[1]);
        const order = orders.find((o) => o.id === id);
        if (!order) return sendJson(res, 404, { error: "order not found" });

        if (req.method === "GET") {
          return sendJson(res, 200, { item: order });
        }
        if (req.method === "PUT") {
          if (order.status !== "draft") {
            return sendJson(res, 409, { error: "only draft orders can be edited" });
          }
          const body = await readJsonBody(req);
          if (body.customer !== undefined) order.customer = String(body.customer);
          if (body.warehouse !== undefined) order.warehouse = String(body.warehouse);
          if (body.amount !== undefined) order.amount = Number(body.amount);
          if (body.note !== undefined) order.note = String(body.note);
          return sendJson(res, 200, { item: order });
        }
      }

      const submitMatch = pathname.match(/^\/api\/orders\/([^/]+)\/submit$/);
      if (submitMatch && req.method === "POST") {
        const id = decodeURIComponent(submitMatch[1]);
        const order = orders.find((o) => o.id === id);
        if (!order) return sendJson(res, 404, { error: "order not found" });
        if (order.status !== "draft") {
          return sendJson(res, 409, { error: "order already submitted", status: order.status });
        }
        const count = (submitAttempts.get(id) ?? 0) + 1;
        submitAttempts.set(id, count);
        if (count <= faults.busyAttempts) {
          return sendJson(
            res,
            409,
            { error: "防重锁生效，系统处理中，请稍后重试", attempt: count },
            { "retry-after": "1" },
          );
        }
        order.status = "pending_approval";
        return sendJson(res, 200, { item: order, attempt: count });
      }

      const filePath = resolve(PUBLIC_DIR, pathname === "/" ? "index.html" : pathname.slice(1));
      if (!filePath.startsWith(PUBLIC_DIR)) {
        res.writeHead(403);
        return res.end("Forbidden");
      }
      const content = await readFile(filePath);
      const mime = MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
      res.writeHead(200, { "content-type": mime });
      return res.end(content);
    } catch (err) {
      return sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  await new Promise((resolveListen) => server.listen(port, host, resolveListen));
  const address = server.address();
  const url = `http://${host}:${address.port}`;

  return {
    url,
    reset() {
      orders = createInitialOrders();
      nextSeq = 3;
      submitAttempts.clear();
    },
    close() {
      return new Promise((resolveClose, rejectClose) =>
        server.close((err) => (err ? rejectClose(err) : resolveClose())),
      );
    },
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  const lab = await startLabServer({ port });
  console.log(`AntD Pitfalls Lab running at ${lab.url}`);
}
