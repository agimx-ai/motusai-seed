# MotusAI Seed 工作台编程助手插件

让 **Codex / Claude Code / Cursor** 直接依托 MotusAI Seed 桌面端的企业登录态、Edge 数据源、Managed Collections / Cloud Functions 与 esbuild + Tailwind 实时预览沙箱开发工作台微应用。

## 推荐方式：Seed 客户端一键接入

1. 启动并登录 **MotusAI Seed**。
2. 打开 **设置 → 集成**。
3. 点击 **「外部编程助手接入 → 一键配置 Codex」**：
   - 自动开启本机回环 MCP 端点 `http://127.0.0.1:43127/mcp/workbench`（默认关闭，仅本机回环访问）；
   - 自动写入 `~/.codex/config.toml` 的 `[mcp_servers.motusai_seed_workbench]`；
   - 自动安装/更新 `seed-workbench-dev` Skill 到 `~/.agents/skills/seed-workbench-dev` 与 `~/.codex/skills/seed-workbench-dev`。

## 手动接入（Claude Code / Cursor / Codex）

### Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.motusai_seed_workbench]
url = "http://127.0.0.1:43127/mcp/workbench"
```

### Claude Code / Cursor (`.mcp.json`)

```json
{
  "mcpServers": {
    "motusai_seed_workbench": {
      "type": "http",
      "url": "http://127.0.0.1:43127/mcp/workbench"
    }
  }
}
```
