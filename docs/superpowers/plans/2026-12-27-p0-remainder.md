# P0 Remainder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 补齐首轮真实资料试用前仍缺的 P0 能力。

**Architecture:** 会话旁路保存任务与中断状态。运行路由共享收尾。桌面展示中断、预算和故障下一步。

**Tech Stack:** TypeScript、Fastify、Vitest、Playwright。

## Global Constraints

- 桌面 Renderer 不得 import Pi。
- 保留现有 `data-*` 冒烟选择器。
- 保留系统标题栏和玻璃视觉。
- 用户未要求时不要 `git commit`。
