# ep03 · 喂上下文生成接口用例：OpenAPI + Schema + 状态机

零外部依赖（纯 Python 3 标准库 + SQLite），演示同一个订单 API 在两套上下文下的用例覆盖差异：

- **集合 A（只看需求文档）**：11 条用例，在带缺陷的 `--buggy` 服务上也能全部通过（漏掉 `amount=0.005` 和 `PAID -> DELIVERED`）。
- **集合 B（补齐 OpenAPI + `schema.sql` + `rules.yaml`）**：42 条用例，额外覆盖 14 条接口字段边界、2 条库约束（外键 422 / 唯一键 409）和 15 条状态机流转，能直接拦住 `--buggy` 服务的两处缺陷。
- **数据三道关**：12 条候选测试数据先过 SQLite 约束筛掉 8 条，再过 API 校验筛出库层与接口层口径不一致的 2 条（`0.005` 和 `BAD`）。

## 运行

```bash
python3 -m unittest test_context_diff.py -v

# 单独启动服务（可配合 Schemathesis 跑属性测试）
python3 server.py --port 8765
# schemathesis run openapi.yaml --url http://127.0.0.1:8765 --max-examples 50
```
