# 资源控制 — 设计规格

**日期：** 2026-12-27  
**状态：** 已审阅，可实施  
**关联：** `docs/IMPORTANT-agent-client-roadmap.md` B04

**范围说明：** 约束内置联网和本地读取的目标、重定向、超时、响应字节和文件大小。取消后释放连接和文件句柄。  
**不做：** B05 凭据存储评估、B06 不可信内容标记、改 MCP 传输、改系统标题栏和玻璃视觉。

---

## 1. 目标

1. `http_fetch` 默认拒绝回环、内网、链路本地和云元数据地址。
2. 用户可在配置里显式允许本地模型和内部服务。
3. 重定向逐跳复查目标，超时和响应体有上限，模型不能把上限改得更大。
4. 超大文本文件只读限额内内容，并标为未完整阅读。
5. 停止运行时中止请求和文件读取。

---

## 2. 契约

配置可选字段，缺省即生效：

```yaml
resources:
  maxFileBytes: 1048576
  http:
    timeoutMs: 30000
    maxTimeoutMs: 60000
    maxResponseBytes: 262144
    maxRedirects: 3
    allowHosts: []
```

- `allowHosts` 接受 `host` 或 `host:port`。未列出的私网目标一律拒绝。
- 模型传入的 `timeoutMs` / `maxChars` 只能下调，不能超过配置上限。
- 供应商模型请求、OpenViking 和用户配置的 MCP 地址不走 `http_fetch` 策略。

---

## 3. 测试

- 未允许的 `127.0.0.1` 被拒绝；列入 `allowHosts` 后可访问。
- 重定向到私网目标被拒绝。
- 超限响应被截断，超时请求失败。
- 超过 `maxFileBytes` 的文件标记 `complete: false`。
- `pnpm test` 与 `pnpm test:e2e` 通过。
