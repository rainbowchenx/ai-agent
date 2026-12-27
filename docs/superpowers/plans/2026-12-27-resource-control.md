# Resource Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 限制内置联网和本地读取占用的目标、时间和体积。

**Architecture:** 配置给出资源上限。Server 在 `http_fetch` 和 workspace 读文件路径执行这些上限。

**Tech Stack:** TypeScript、Vitest、Playwright。

## Global Constraints

- 桌面 Renderer 不得 import Pi。
- 保留现有 `data-*` 冒烟选择器。
- 保留系统标题栏和玻璃视觉。
- 用户未要求时不要 `git commit`。

### Task 1: Config defaults and private-host policy
### Task 2: Limited http_fetch
### Task 3: File size caps and abort
### Task 4: `pnpm test` and `pnpm test:e2e`
