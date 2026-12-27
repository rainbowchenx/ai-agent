# Apple 风格玻璃 UI — 设计规格

**日期：** 2026-12-26  
**状态：** 已审阅，可实施  
**范围：** `apps/desktop` 现有页面与后续新增页面的视觉材质、窗口底板与回退策略。  
**不做：** 换组件库、WebGL 液态折射、自定义壁纸、隐藏系统标题栏、改业务协议。

---

## 1. 目标与非目标

### 1.1 目标

1. 把桌面工作台做成 **macOS 桌面风格**：侧栏与面板使用克制毛玻璃，字号与间距接近系统设置 / 访达。
2. 窗口底板走 **系统材质**：Windows 11 22H2+ 用 Mica；macOS 用 Vibrancy；透出桌面壁纸。
3. 现有工作台、设置、记忆三页共用同一套材质。后续新增页面、弹层与渲染表面必须复用这套约定。
4. 保留现有信息架构、交互、主题切换（浅色 / 深色 / 跟随系统）和全部 `data-*` 冒烟选择器。

### 1.2 非目标

| 不做 | 理由 |
|------|------|
| 引入 SheenUI / HeroUI / Mantine 等整库 | 与现有 Radix + Tailwind + 自写 CSS 叠两套体系 |
| iOS 26 式整页液态折射、WebGL 透镜 | 已选定克制的 macOS 桌面风格 |
| 自定义图片 / 视频壁纸 | 底板交给系统材质 |
| 隐藏系统标题栏、自绘窗口按钮 | 先保证稳定与可测 |
| 改会话、权限、Trace、MCP、记忆业务逻辑 | 本次只改 UI 材质与窗口底板 |
| 重做导航信息架构 | 壳层结构保持不变 |

### 1.3 成功判据

工作台、设置、记忆在浅色与深色下都呈现同一套玻璃层次；支持系统材质的机器能透出桌面；不支持或用户要求降低透明度时自动回退为可读的实色界面；现有单测与 Electron 冒烟继续通过。

---

## 2. 已确认决策

| 项 | 决策 |
|----|------|
| 风格 | macOS 桌面，不是 iOS 液态玻璃 |
| 窗口底板 | 系统材质（Windows Mica / macOS Vibrancy） |
| 标题栏 | 保留系统标题栏 |
| 落地方式 | 自建材质 token 与玻璃层，不换组件库 |
| 折射 | 只保留很轻的边缘高光，不做背景扭曲 |
| 默认主题 | 维持现状：默认深色，可切浅色 / 跟随系统 |

---

## 3. 材质分层

页面背景改为透明，让系统材质从窗口透出。界面按四层绘制，新页面也必须按这四层套：

| 层 | 用途 | 材质 |
|----|------|------|
| L0 底板 | 窗口内容区之后 | 系统 Mica / Vibrancy；不可用时为实色 `--background` |
| L1 壳层玻璃 | 左侧导航、顶栏、会话列表、对话外壳、Trace、设置分区导航、记忆导航 | 半透明 + `backdrop-filter` 模糊 + 细边缘高光 |
| L2 浮层玻璃 | 弹窗、下拉、权限确认卡、菜单 | 比 L1 更不透明，保证控件可读 |
| L3 内容实底 | 对话正文、代码、工具结果、表单输入、长文本、设置卡片内部 | 偏实心底，避免字糊在壁纸上 |

约束：

- 玻璃后面必须有可模糊的内容。系统材质不可用时，L0 回退实色，L1/L2 仍保留半透明层次，但不再假装能透出桌面。
- 对话正文、代码块、输入框、设置表单不得做成高透明玻璃。
- 选中导航不再使用整块实心品牌蓝；改为浅填充 + 文字 / 图标强调。
- 语义色（成功、错误、权限拒绝）继续使用现有 token，不另起品牌色。

---

## 4. 视觉 token

在现有 `:root` / `.dark` 颜色体系上增加玻璃变量，浅色与深色各一套：

| Token | 含义 |
|-------|------|
| `--glass-blur` | 壳层模糊半径，建议 20–28px |
| `--glass-saturate` | 背景饱和度，建议 160–180% |
| `--glass-bg` | L1 表面色，带透明度 |
| `--glass-bg-strong` | L2 表面色，透明度更低 |
| `--glass-border` | 1px 边缘，浅色偏白、深色偏白的低透明度 |
| `--glass-highlight` | 顶部或内侧很轻的高光 |
| `--glass-shadow` | 浮层投影 |
| `--content-bg` | L3 内容实底 |
| `--window-fallback-bg` | 系统材质不可用时的窗口底色，等于当前 `--background` |

字体继续使用现有 `--font-sans` / `--font-mono`。本次不引入商业字体文件；若系统提供 `Segoe UI Variable` / `SF Pro Text`，可作为 `system-ui` 回退链的一部分，但不把缺少 Apple 字体当作失败。

圆角维持现有大圆角体系（`--radius-md` / `--radius-lg`），控件高度与焦点环保持可点、可见。

---

## 5. 页面映射

布局与信息架构不变。

### 5.1 壳层

- `.app-shell` 背景透明。
- `.sidebar` 改为通高 L1 玻璃。
- `.nav-item.active` 改为浅填充强调，不再整块 `--sidebar-primary` 实心底配白字。
- `.topbar` 与记忆页工具条统一为 L1 玻璃，模糊参数与侧栏一致。

### 5.2 工作台

- 会话列表、对话区、Trace 做成相邻 L1 玻璃板，板间用细缝或弱分割，不再靠大块实色切开。
- 用户气泡可轻微透明；助手正文、工具卡、权限卡使用 L3。
- 输入区为底部 L1 玻璃条；`[data-composer-input]` 本身保持 L3 实底。
- Trace 打开时仍不得挡住发送按钮；现有窄屏 Trace 避让规则保留。

### 5.3 设置

- 设置页顶栏、分区导航为 L1。
- `.section-card` 外壳可为 L1 或 L2；卡片内输入、开关、列表为 L3。
- 主题选项、Provider 卡片、MCP 行保持现有结构与 `data-settings-*` 选择器。

### 5.4 记忆

- 页头与树导航为 L1。
- 记忆详情、搜索结果正文为 L3。
- 现有树节点 `data-kind` 与页面可达性保持不变。

### 5.5 通用控件

- `Button`、`Input`、开关、`Dialog`、`Sheet` 继续用现有组件。
- 弹层遮罩可半透明，对话框本体用 L2。
- 禁用、错误、成功状态不因玻璃化而降低对比。

---

## 6. 窗口与平台

### 6.1 主进程

`createWindow()` 按平台设置：

- **Windows：** 仅当 `process.platform === "win32"` 且 `os.release()` 的第三段 build 号 `>= 22621`（Windows 11 22H2；本机当前为 `10.0.26200`）时，设置 `backgroundMaterial: "mica"`，`backgroundColor: "#00000000"`。禁止同时设置 `transparent: true`，否则 Mica 会失效。`os.release()` 解析失败时按不支持处理。
- **macOS：** `vibrancy: "under-window"`，`visualEffectState: "followWindow"`，`backgroundColor: "#00000000"`。
- **其他平台或系统版本不支持：** 不设置系统材质，使用 `--window-fallback-bg`。
- 创建窗口时若材质选项抛错，捕获后按 `none` 重建，保证窗口仍能打开。

标题栏保持系统默认，不设 `frame: false`，不设 `titleBarStyle: "hidden"`。

主题从深色切到浅色、或跟随系统变化时，必须同步 `nativeTheme.themeSource` 为 `dark` / `light` / `system`，让 Mica / Vibrancy 与应用主题一致。页面 token 仍由现有 `applyTheme()` 切换 `.dark` / `.light`。应用默认主题为深色，主进程启动时先把 `nativeTheme.themeSource` 设为 `dark`，渲染进程 hydrate 后再按用户偏好覆盖。

### 6.2 渲染进程

- `html` 初始标记 `data-window-material="none"`，避免材质探测完成前闪透明。
- 系统材质可用时，`html`、`body`、`#root`、`.app-shell` 背景透明。
- 系统材质不可用时，保持 `data-window-material="none"`，CSS 改用实色 L0。
- 通过 preload / IPC 暴露只读 `getWindowMaterial()` 与可写 `setNativeTheme(mode)`；渲染进程不直接调用 Electron 窗口 API。

---

## 7. 回退与无障碍

| 条件 | 行为 |
|------|------|
| Windows 10、旧版 Windows 11、Linux、材质 API 失败 | L0 实色；L1/L2 可保留较弱半透明，但文字对比按实色背景核算 |
| `prefers-reduced-transparency: reduce` | 所有玻璃改为实色表面，关闭 `backdrop-filter` |
| `prefers-contrast: more` 或 Windows 高对比 | 实色表面 + 更强边框 |
| `prefers-reduced-motion: reduce` | 去掉非必要过渡，保留状态切换 |

玻璃表面上的正文对比度以 WCAG AA 为目标（正文至少 4.5:1）。达不到时提高 L3 不透明度，而不是继续加大模糊。

---

## 8. 后续页面约定

新增页面、抽屉、对话框必须：

1. 放在透明壳层内，不得再把整页涂成不透明 `--background`。
2. 导航与工具条用 L1，浮层用 L2，正文与表单用 L3。
3. 复用同一组玻璃 token，不在页面里写死另一套模糊半径或透明度。
4. 保留可访问名称与现有风格的 `data-*` 钩子，便于冒烟测试。

---

## 9. 实现落点

| 位置 | 变更 |
|------|------|
| `apps/desktop/electron/main/index.ts` | 按平台设置窗口材质与背景色 |
| `apps/desktop/electron/main/window-material.ts` | 纯函数：解析材质方案与窗口 chrome 选项 |
| `apps/desktop/electron/preload/index.ts` 与 `index.d.ts` | 增加 `getWindowMaterial()` 与 `setNativeTheme()` |
| `apps/desktop/src/styles.css` | 玻璃 token、四层材质、回退与无障碍媒体查询；权限卡改为 token，不再写死深色 |
| `apps/desktop/src/stores/ui-store.ts` | hydrate 后写入 `data-window-material`，主题变化时同步 `nativeTheme` |
| `apps/desktop/index.html` | 初始 `data-window-material="none"` |
| 壳层与页面组件 | 只补材质类名，不改数据流 |
| `apps/desktop/src/components/ui/*` | 弹层与输入改为 L2 / L3 |

业务包 `packages/server`、`packages/shared` 不因本次换肤而改协议。

---

## 10. 测试

- 现有 `pnpm test` 必须继续通过。
- 现有 `pnpm test:e2e` 必须继续通过：启动、设置导航、新建会话、发送、`read_file`、`ask_all` 允许 / 拒绝、Trace、MCP、记忆页。
- 为主进程材质选择补单测：Windows 返回 mica 方案、macOS 返回 vibrancy 方案、不支持时返回 none；并断言 Windows 方案不含 `transparent: true`。
- 为减少透明度补 CSS 或渲染检查：媒体查询生效后表面不再依赖模糊。
- 手工检查：Windows 11 上看 Mica 是否透出桌面；浅色 / 深色下侧栏、对话、设置、弹窗文字是否可读。

---

## 11. 风险

| 风险 | 处理 |
|------|------|
| Windows 上 `transparent: true` 破坏 Mica | 规格禁止该组合 |
| 嵌套 `backdrop-filter` 导致子层模糊失效 | 只给最外层壳（侧栏、顶栏、面板、设置分区）加模糊；面板内部的输入条、卡片、输入框不再二次模糊 |
| 权限卡与部分控件写死深色，浅色主题不可读 | 权限卡改走现有语义 token / L3 实底 |
| 应用默认深色而系统为浅色，Mica 色调错位 | 启动与主题切换时同步 `nativeTheme.themeSource` |
| 流式输出时长列表反复模糊造成卡顿 | 模糊只加在壳层容器，不给每条消息单独加重模糊 |
| E2E 因对比或遮挡失败 | 不改 `data-*`，Trace 避让规则保持 |
| 系统材质在部分 Windows 版本静默无效 | 探测失败则走实色 L0，页面仍可用 |
