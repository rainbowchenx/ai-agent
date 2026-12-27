# Report Workbench Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 让用户能切换结果、核对原文并导出同版报告。

**Architecture:** 桌面负责视图切换、预览和导出确认。Server 负责报告版本、导出净化和缺工具阻塞。

**Tech Stack:** TypeScript、Fastify、Electron IPC、Vitest、Playwright。

## Global Constraints

- 桌面 Renderer 不得 import Pi。
- 保留现有 `data-*` 冒烟选择器。
- 保留系统标题栏和玻璃视觉。
- 用户未要求时不要 `git commit`。

### Task 1: Workbench result view
### Task 2: Safe markdown, copy, export
### Task 3: Missing-tool block and regression
### Task 4: `pnpm test` and `pnpm test:e2e`
