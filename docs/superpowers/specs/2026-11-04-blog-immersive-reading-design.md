# 博客沉浸式阅读（Immersive Reading）设计规格

**日期:** 2026-11-04  
**范围:** arce.top 博客文章页（blog post pages only）  
**状态:** 已批准设计；尚未实现（spec only）  
**方法:** Approach A（页面级 hook + CSS class）

---

## 1. 目标

在博客**文章详情页**提供禅意（Zen）沉浸阅读体验：下滚后收起站点 chrome，只保留标题、精简元信息与正文，便于专注阅读。

- **不是**浏览器 Reader Mode：不放大字号、不改行高、不重排排版。
- **仅**作用于单篇博客文章页；列表页、其他路由不进入该模式。

---

## 2. 进入 / 退出

| 行为 | 规则 |
|------|------|
| 作用页面 | 仅 `BlogPostPage`（blog-post-page）；**不含**博客列表 |
| 进入 | 向下滚动超过约 **120px** → 在 `html` 上添加 class `immersive-reading` |
| 退出 | 滚回顶部附近（约 **40px**）**或** 按下 **Esc** → 移除 class |
| 持久化 | **无** `localStorage`；刷新或打开新文章一律从普通状态开始 |
| 退出控件 | **无**退出按钮；仅「滚回顶部」+ Esc |

---

## 3. Immersive 时隐藏 / 保留

### 3.1 隐藏（chrome）

进入 `immersive-reading` 后隐藏：

- Navbar
- BlogSidebar（近期文章）
- TOC（目录）
- Footer
- Giscus（评论）
- BlogPostPaginator（上一篇 / 下一篇）
- BackToTop
- 文章 footer（tags + edit）
- Authors block（作者块）

### 3.2 保留

- 标题
- 日期 / 阅读时长等**精简元信息**（minimal meta）
- Markdown 正文

### 3.3 布局与交互

- 三栏 grid **塌缩为单栏**；正文仍约 **760px** 居中
- **不**增大字号 / 行高（zen，非 reader-mode）
- **image-zoom** 继续可用

---

## 4. 实现方案（Approach A）

### 4.1 行为逻辑

- 在已 swizzle 的 `src/theme/BlogPostPage/index.tsx` 内（或抽一层 thin hook）挂载 **scroll + Esc** 监听
- **仅**在文章页 mount / unmount；离开文章页必须清理监听与 class
- 使用 `document.documentElement.classList` 切换 `immersive-reading`
- 与现有 `reading-site` class **并存**（`reading-site` 仍由 Layout 在 `/blog`、`/project` 等路径包裹）

### 4.2 样式

- 主要写在 `src/css/reading.css`：
  - `html.immersive-reading … { display: none; }` 覆盖上述 chrome
  - 覆盖主栏 grid，实现单栏居中（~760px）
- **不要**改动现有基于路径的 Navbar / Footer 隐藏逻辑（`/`、`/apps` 等保持原样）
- **移动端：** 同一 class 同时隐藏 hamburger / secondary menu 等 chrome

### 4.3 无障碍（A11y）

- 对被隐藏区域设置 `aria-hidden`（或等价手段，使辅助技术跳过）
- **无** focus trap（不是 modal）
- Esc 仅用于退出沉浸模式，不引入对话框语义

---

## 5. 代码库上下文（探索结论）

| 项 | 说明 |
|----|------|
| 框架 | Docusaurus **3.10.2** |
| 文章页 | `BlogPostPage` 已 swizzle：`src/theme/BlogPostPage/index.tsx` |
| reading-site | Layout wrap：`/blog` 与 `/project` |
| 样式 | `reading.css` + `custom.css` 中的 blog grid |

---

## 6. 非目标（Out of scope）

- 不实现本功能于本提交；本文档仅为设计规格
- 不持久化沉浸状态
- 不提供显式「退出沉浸」按钮
- 不改变列表页、首页、`/apps` 等路径的现有 chrome 行为
- 不做 Reader Mode 式排版增强（字号 / 行高 / 主题皮肤切换等）

---

## 7. 验收标准（实现阶段参考）

1. 仅在博客文章页：滚过 ~120px 后 `html` 带 `immersive-reading`；滚回 ~40px 或 Esc 后移除。
2. 列表页及其他路由不会出现该 class / 行为。
3. Immersive 下第 3.1 节 chrome 均不可见；标题 + minimal meta + 正文可见且约 760px 居中。
4. 字号 / 行高与进入前一致；image-zoom 仍可用。
5. 刷新或换文后为普通状态；无 localStorage。
6. 移动端 hamburger / secondary chrome 同样被隐藏。
7. 隐藏区域对 a11y 合理处理；无 focus trap。
8. `/`、`/apps` 等原有 path-based Navbar/Footer 隐藏逻辑不变。

---

## 8. 建议实现顺序（供后续 planning，非本任务）

1. Thin hook：`useImmersiveReading`（阈值、阈值、Esc、cleanup）
2. 接入 `BlogPostPage`
3. `reading.css` 选择器与 grid 覆盖
4. 手动验证桌面 / 移动 + Esc + 刷新
5. 快速 a11y 抽查（aria-hidden、焦点仍可落在正文链接）
