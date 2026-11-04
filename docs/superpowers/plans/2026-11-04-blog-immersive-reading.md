# 博客沉浸式阅读（Immersive Reading）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在博客文章详情页（仅 `BlogPostPage`）实现禅意沉浸阅读：下滚后收起站点 chrome，只保留标题、精简元信息与正文；滚回顶部或 Esc 退出，无持久化、无退出按钮、不改排版。

**Architecture:** Approach A——薄 hook `useImmersiveReading` 在文章页挂载 scroll + Esc 监听，向 `document.documentElement` 切换 class `immersive-reading`；视觉隐藏与三栏→单栏布局全部写在 `src/css/reading.css`；在已 swizzle 的 `BlogPostPage` 内调用 hook。`reading-site` 仍由 Layout 按路径包裹，与本 class 并存。

**Tech Stack:** Docusaurus 3.10.2、React 19、TypeScript、现有 `reading.css` / `custom.css` blog grid、pnpm；**无** vitest/jest（`package.json` 无单测 runner）——以浏览器手动验收清单为准，不引入新测试框架。

## Global Constraints

- 仅博客**文章详情页**（`blog-post-page` / `BlogPostPage`）；列表页与其他路由不进入该模式
- 进入阈值 ≈ **120px**；退出阈值 ≈ **40px**（滞回）或 **Esc**
- **无** `localStorage`；刷新 / 换文一律从普通状态开始
- **无**退出按钮；仅滚回顶部 + Esc
- **不是** Reader Mode：不增大字号、不改行高、不重排排版（YAGNI）
- 不改动 `/`、`/apps` 等现有 path-based Navbar/Footer 隐藏逻辑（`src/theme/Navbar`、`src/theme/Footer`）
- `immersive-reading` 与 `reading-site` 并存；主要样式落在 `reading.css`
- a11y：隐藏区域用 `display: none`（等价于从可访问性树移除）；**无** focus trap；Esc 仅退出沉浸，不引入 dialog 语义
- image-zoom（`docusaurus-plugin-image-zoom`）进入沉浸后仍可用
- 阈值名 / class 固定：`immersive-reading`、`useImmersiveReading`、`IMMERSIVE_ENTER_PX=120`、`IMMERSIVE_EXIT_PX=40`

---

## File Map（创建 / 修改）

| 路径 | 职责 |
|------|------|
| **Create** `src/hooks/useImmersiveReading.ts` | 滚动阈值、Esc（含 latch，避免立刻再进入）、unmount 清理 class + listeners；导出常量 |
| **Modify** `src/theme/BlogPostPage/index.tsx` | 在 `BlogPostPageContent` 调用 `useImmersiveReading()` |
| **Modify** `src/css/reading.css` | `html.immersive-reading.blog-post-page …` 隐藏 chrome + 单栏 ~760px 居中；不改字号/行高 |

不修改：`src/theme/Navbar`、`src/theme/Footer`、`src/theme/Layout`、`src/css/custom.css`（除非验收发现 grid 选择器 specificity 不够——优先在 `reading.css` 用更高优先级覆盖）。

### DOM 选择器依据（Docusaurus 3.10.2 + 本仓库）

| Chrome | 稳定选择器 |
|--------|------------|
| Navbar | `.navbar`、`.theme-layout-navbar` |
| 移动端 hamburger / sidebar | `.navbar__toggle`、`.navbar-sidebar` |
| BlogSidebar（桌面） | `.blog-wrapper > .container > .row > aside`（theme：`aside.col.col--3`） |
| TOC 列 | `.blog-wrapper > .container > .row > .col.col--2` |
| Site Footer | `.footer`、`.theme-layout-footer` |
| Giscus | `#giscus-host`（本仓库 `GiscusComment`） |
| Paginator | `main .pagination-nav`（`BlogPostPaginator` → `nav.pagination-nav`） |
| BackToTop | `.theme-back-to-top-button` |
| 文章 footer（tags + edit） | `article footer`（或 `.theme-blog-footer-tags-row` / `.theme-blog-footer-edit-meta-row`） |
| Authors | `article header > .margin-top--md.margin-bottom--sm`（Authors 外层；**勿**用单独的 `.margin-vert--md`，那是日期/时长 Info） |
| 保留 | `article header` 标题 + Info（日期/阅读时长）、`.markdown` 正文 |
| 现有 grid | `custom.css`：`.blog-wrapper > .container > .row:not([class~="blog-tags__page"])` 三栏；沉浸时在 `reading.css` 覆盖为单栏 |

---

### Task 1: `useImmersiveReading` hook

**Files:**
- Create: `src/hooks/useImmersiveReading.ts`
- Test: 无自动化 runner——用纯函数可推理 + 浏览器清单（Task 4）

**Interfaces:**
- Consumes: 浏览器 `window` / `document.documentElement`（仅 client `useEffect`）
- Produces:
  - `IMMERSIVE_READING_CLASS: 'immersive-reading'`
  - `IMMERSIVE_ENTER_PX: 120`
  - `IMMERSIVE_EXIT_PX: 40`
  - `computeImmersiveReadingTransition(scrollY, isImmersive, escLatched) => { nextImmersive: boolean; nextEscLatched: boolean }`
  - `useImmersiveReading(): void`

- [ ] **Step 1: 创建 hook 文件（含纯 transition 函数 + effect）**

创建 `src/hooks/useImmersiveReading.ts`：

```ts
import {useEffect} from 'react';

/** html class toggled while immersive reading is active */
export const IMMERSIVE_READING_CLASS = 'immersive-reading';

/** scrollY above this → enter immersive */
export const IMMERSIVE_ENTER_PX = 120;

/** scrollY at or below this → exit immersive (hysteresis vs enter) */
export const IMMERSIVE_EXIT_PX = 40;

/**
 * Pure transition for scroll + Esc-latch.
 * Esc sets escLatched=true and forces exit; latch clears only after scrollY <= EXIT,
 * so a still-scrolled page does not instantly re-enter on the next scroll event.
 */
export function computeImmersiveReadingTransition(
  scrollY: number,
  isImmersive: boolean,
  escLatched: boolean,
): {nextImmersive: boolean; nextEscLatched: boolean} {
  if (scrollY <= IMMERSIVE_EXIT_PX) {
    return {nextImmersive: false, nextEscLatched: false};
  }
  if (escLatched) {
    return {nextImmersive: false, nextEscLatched: true};
  }
  if (scrollY > IMMERSIVE_ENTER_PX) {
    return {nextImmersive: true, nextEscLatched: false};
  }
  // between EXIT and ENTER: keep current immersive bit
  return {nextImmersive: isImmersive, nextEscLatched: false};
}

function getScrollY(): number {
  return window.scrollY || document.documentElement.scrollTop || 0;
}

function setImmersiveClass(active: boolean): void {
  document.documentElement.classList.toggle(IMMERSIVE_READING_CLASS, active);
}

/**
 * Blog post page only: caller must mount this solely inside BlogPostPage.
 * No localStorage. Cleans listeners + class on unmount.
 */
export function useImmersiveReading(): void {
  useEffect(() => {
    let isImmersive = false;
    let escLatched = false;

    const apply = (): void => {
      const {nextImmersive, nextEscLatched} = computeImmersiveReadingTransition(
        getScrollY(),
        isImmersive,
        escLatched,
      );
      isImmersive = nextImmersive;
      escLatched = nextEscLatched;
      setImmersiveClass(isImmersive);
    };

    const onScroll = (): void => {
      apply();
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      escLatched = true;
      isImmersive = false;
      setImmersiveClass(false);
    };

    apply();
    window.addEventListener('scroll', onScroll, {passive: true});
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('keydown', onKeyDown);
      document.documentElement.classList.remove(IMMERSIVE_READING_CLASS);
    };
  }, []);
}
```

- [ ] **Step 2: 静态核对 transition 真值表（无测试框架）**

在注释或实现者本地用纸笔/REPL 确认（期望）：

| scrollY | isImmersive | escLatched | nextImmersive | nextEscLatched |
|--------:|:-----------:|:----------:|:-------------:|:--------------:|
| 0 | false | false | false | false |
| 200 | false | false | true | false |
| 80 | true | false | true | false |
| 40 | true | false | false | false |
| 200 | true | true | false | true |
| 40 | false | true | false | false |
| 200 | false | false | true | false |

Expected: 与上表一致；Esc 后保持退出直到 `scrollY <= 40`。

- [ ] **Step 3: Commit**

```bash
git add src/hooks/useImmersiveReading.ts
git commit -m "feat(blog): add useImmersiveReading hook"
```

---

### Task 2: 接入 `BlogPostPage`

**Files:**
- Modify: `src/theme/BlogPostPage/index.tsx`

**Interfaces:**
- Consumes: `useImmersiveReading` from `@site/src/hooks/useImmersiveReading`
- Produces: 文章页 mount 时启用沉浸行为；离开文章页随 `BlogPostPageContent` unmount 清理

- [ ] **Step 1: 在 `BlogPostPageContent` 顶部调用 hook**

修改 `src/theme/BlogPostPage/index.tsx`：在既有 import 区增加：

```tsx
import {useImmersiveReading} from '@site/src/hooks/useImmersiveReading';
```

并在 `BlogPostPageContent` 函数体**最前**（其他 hooks 旁）加入：

```tsx
  useImmersiveReading();
```

完整目标形态（保留其余逻辑不变）：

```tsx
import React, {type ReactNode} from 'react';
import clsx from 'clsx';
import {HtmlClassNameProvider, ThemeClassNames} from '@docusaurus/theme-common';
import {
  BlogPostProvider,
  useBlogPost,
} from '@docusaurus/plugin-content-blog/client';
import BlogLayout from '@theme/BlogLayout';
import BlogPostItem from '@theme/BlogPostItem';
import BlogPostPaginator from '@theme/BlogPostPaginator';
import BlogPostPageMetadata from '@theme/BlogPostPage/Metadata';
import BlogPostPageStructuredData from '@theme/BlogPostPage/StructuredData';
import TOC from '@theme/TOC';
import ContentVisibility from '@theme/ContentVisibility';
import type {Props} from '@theme/BlogPostPage';
import type {BlogSidebar} from '@docusaurus/plugin-content-blog';
import GiscusComment from '@site/src/components/GiscusComment';
import BackToTopButton from '@theme/BackToTopButton';
import {useImmersiveReading} from '@site/src/hooks/useImmersiveReading';

function BlogPostPageContent({
  sidebar,
  children,
}: {
  sidebar: BlogSidebar;
  children: ReactNode;
}): ReactNode {
  useImmersiveReading();
  const {metadata, toc} = useBlogPost();
  const {nextItem, prevItem, frontMatter} = metadata;
  const {
    hide_table_of_contents: hideTableOfContents,
    toc_min_heading_level: tocMinHeadingLevel,
    toc_max_heading_level: tocMaxHeadingLevel,
  } = frontMatter;
  return (
    <BlogLayout
      sidebar={sidebar}
      toc={
        !hideTableOfContents && toc.length > 0 ? (
          <TOC
            toc={toc}
            minHeadingLevel={tocMinHeadingLevel}
            maxHeadingLevel={tocMaxHeadingLevel}
          />
        ) : undefined
      }>
      <ContentVisibility metadata={metadata} />

      <BlogPostItem>{children}</BlogPostItem>

      {(nextItem || prevItem) && (
        <BlogPostPaginator nextItem={nextItem} prevItem={prevItem} />
      )}
      <GiscusComment />
      <BackToTopButton />
    </BlogLayout>
  );
}

export default function BlogPostPage(props: Props): ReactNode {
  const BlogPostContent = props.content;
  return (
    <BlogPostProvider content={props.content} isBlogPostPage>
      <HtmlClassNameProvider
        className={clsx(
          ThemeClassNames.wrapper.blogPages,
          ThemeClassNames.page.blogPostPage,
        )}>
        <BlogPostPageMetadata />
        <BlogPostPageStructuredData />
        <BlogPostPageContent sidebar={props.sidebar}>
          <BlogPostContent />
        </BlogPostPageContent>
      </HtmlClassNameProvider>
    </BlogPostProvider>
  );
}
```

注意：hook **只**放在 `BlogPostPageContent`（受 `isBlogPostPage` 的 provider 包裹的文章页），不要放到 Layout 或列表页。

- [ ] **Step 2: 类型检查**

Run: `pnpm typecheck`  
Expected: 无与本改动相关的 TS 错误（exit 0，或仅有既有无关错误）。

- [ ] **Step 3: Commit**

```bash
git add src/theme/BlogPostPage/index.tsx
git commit -m "feat(blog): wire useImmersiveReading into BlogPostPage"
```

---

### Task 3: `reading.css` 隐藏 chrome + 单栏布局

**Files:**
- Modify: `src/css/reading.css`（文件末尾追加；**不要**改现有 `reading-site` 主题变量与路径隐藏）

**Interfaces:**
- Consumes: `html.immersive-reading` + Docusaurus/`HtmlClassNameProvider` 提供的 `blog-post-page` / `blog-wrapper`
- Produces: 沉浸时 chrome 不可见；正文列约 760px 居中；字号/行高规则零改动

- [ ] **Step 1: 在 `reading.css` 末尾追加沉浸样式**

追加以下完整块（不要改文件前部任何 `reading-site` 规则）：

```css
/* -------------------------------------------------------------------------
   Immersive reading (blog post pages only)
   Toggled via html.immersive-reading from useImmersiveReading.
   display:none removes chrome from a11y tree (no focus trap / no exit button).
   Do NOT change font-size / line-height here (zen, not reader-mode).
   ------------------------------------------------------------------------- */

html.immersive-reading.blog-post-page .navbar,
html.immersive-reading.blog-post-page .theme-layout-navbar,
html.immersive-reading.blog-post-page .navbar__toggle,
html.immersive-reading.blog-post-page .navbar-sidebar,
html.immersive-reading.blog-post-page .footer,
html.immersive-reading.blog-post-page .theme-layout-footer,
html.immersive-reading.blog-post-page .theme-back-to-top-button,
html.immersive-reading.blog-post-page #giscus-host,
html.immersive-reading.blog-post-page main .pagination-nav,
html.immersive-reading.blog-post-page article footer,
html.immersive-reading.blog-post-page .theme-blog-footer-tags-row,
html.immersive-reading.blog-post-page .theme-blog-footer-edit-meta-row,
html.immersive-reading.blog-post-page article header > .margin-top--md.margin-bottom--sm,
html.immersive-reading.blog-post-page .blog-wrapper > .container > .row > aside,
html.immersive-reading.blog-post-page .blog-wrapper > .container > .row > .col.col--2 {
  display: none !important;
}

/* Collapse custom.css 3-column blog grid → single centered column (~760px) */
html.immersive-reading.blog-post-page .blog-wrapper > .container {
  width: auto;
  max-width: 760px;
  margin-inline: auto;
}

html.immersive-reading.blog-post-page .blog-wrapper > .container > .row:not([class~='blog-tags__page']) {
  display: block;
  grid-template-areas: none;
  grid-template-columns: none;
  grid-template-rows: none;
}

html.immersive-reading.blog-post-page .blog-wrapper > .container > .row > main.col,
html.immersive-reading.blog-post-page .blog-wrapper > .container > .row > .col {
  max-width: 760px;
  width: 100%;
  margin-inline: auto;
  padding-inline: 1rem;
}

@media (max-width: 996px) {
  html.immersive-reading.blog-post-page .navbar__toggle,
  html.immersive-reading.blog-post-page .navbar-sidebar {
    display: none !important;
  }
}
```

说明：
- Authors 用 `article header > .margin-top--md.margin-bottom--sm`，避免误伤 Info 的 `margin-vert--md`
- 标题 + 日期/时长 + `.markdown` **无**任何 font-size/line-height 覆盖
- 移动端 hamburger / `navbar-sidebar`（含 secondary menu 容器）一并隐藏

- [ ] **Step 2: 确认未改 Navbar/Footer wrapper 逻辑**

Run: `git diff -- src/theme/Navbar src/theme/Footer src/theme/Layout`  
Expected: 空（无改动）。

- [ ] **Step 3: Commit**

```bash
git add src/css/reading.css
git commit -m "feat(blog): immersive-reading chrome hide and single-column CSS"
```

---

### Task 4: 浏览器手动验收（覆盖全部验收标准）

**Files:**
- 无代码改动（若验收失败，回到 Task 1–3 修，再补 commit）

**Interfaces:**
- Consumes: 本地 `pnpm start` 后的文章页 / 列表页 / `/` / `/apps`
- Produces: 验收通过记录（实现者在 PR/commit message 或对话中勾选）

- [ ] **Step 1: 启动开发服务器**

Run: `pnpm start`  
Expected: 本地站点可打开（默认 `http://localhost:3000`）。

- [ ] **Step 2: 文章页进入 / 退出（验收 1、5）**

1. 打开任意长博客文章（`/blog/...`，html 应有 `blog-post-page` + `reading-site`）。
2. 刷新后 DevTools：`document.documentElement.classList.contains('immersive-reading') === false`；确认无 `localStorage` 键写入沉浸状态。
3. 向下滚动超过约 120px → `immersive-reading` 出现。
4. 滚回顶部（`scrollY ≤ ~40`）→ class 移除。
5. 再次下滚进入后按 **Esc** → class 立即移除；在仍处于页面中部时轻微滚动 **不应**立刻重新进入；滚回顶部后再下滚可再次进入。
6. 换另一篇文章或刷新 → 始终从普通状态开始。

- [ ] **Step 3: 列表与其他路由无行为（验收 2、8）**

1. `/blog` 列表页：滚动再远也不应出现 `immersive-reading`。
2. `/`、`/apps`：Navbar/Footer 仍按既有 wrapper 隐藏；不应出现 `immersive-reading`；既有 path 逻辑未被破坏。

- [ ] **Step 4: Chrome 隐藏与保留 + 布局（验收 3、4、6）**

在文章页进入沉浸后目视 / DevTools：

| 应不可见 | 选择器抽查 |
|----------|------------|
| Navbar / hamburger | `.navbar`、`.navbar__toggle` |
| BlogSidebar | `aside` 近期文章 |
| TOC | `.col.col--2` / 目录 |
| Footer | `.footer` |
| Giscus | `#giscus-host` |
| Paginator | `.pagination-nav` |
| BackToTop | `.theme-back-to-top-button` |
| tags/edit footer | `article footer` |
| Authors | header 作者块 |

应可见：标题、日期/阅读时长、正文。主栏约 **760px** 居中。  
字号/行高与进入前一致（对比 computed `font-size` / `line-height` on `.markdown p`）。  
点击正文图片：image-zoom 仍可放大。  
窄视口（≤996px）：hamburger / navbar-sidebar 同样隐藏。

- [ ] **Step 5: a11y 抽查（验收 7）**

1. 沉浸时 chrome 为 `display: none`（辅助技术跳过）；**无** focus trap——Tab 仍可落在正文链接。
2. Esc 退出沉浸，不出现 dialog/modal 语义。
3. 离开文章页（点到列表）：`immersive-reading` 被清理，无残留 listener 导致其他页误加 class。

- [ ] **Step 6: 若全部通过则无需额外 commit；若有 CSS/hook 修复则单独 commit**

示例修复 commit（仅在需要时）：

```bash
git add src/hooks/useImmersiveReading.ts src/css/reading.css src/theme/BlogPostPage/index.tsx
git commit -m "fix(blog): immersive reading acceptance tweaks"
```

---

## Spec Coverage（实现前自检）

| 验收标准 | 对应任务 |
|----------|----------|
| 1. 文章页 ~120 进入 / ~40 或 Esc 退出 | Task 1 + 2 + 4.2 |
| 2. 列表及其他路由无 class/行为 | Task 2（仅 BlogPostPage）+ 4.3 |
| 3. 3.1 chrome 隐藏；标题+meta+正文 ~760 居中 | Task 3 + 4.4 |
| 4. 字号/行高不变；image-zoom 可用 | Task 3（无 typography）+ 4.4 |
| 5. 刷新/换文普通状态；无 localStorage | Task 1 + 4.2 |
| 6. 移动端 hamburger / secondary chrome 隐藏 | Task 3 + 4.4 |
| 7. a11y：display:none；无 focus trap | Task 3 + 4.5 |
| 8. `/`、`/apps` path-based 隐藏不变 | Task 3 Step 2 + 4.3 |

非目标（不实现）：localStorage、退出按钮、Reader Mode 排版、列表页沉浸。

---

## Self-Review Notes

- 无 TBD/TODO 占位；hook / BlogPostPage / CSS 均为完整代码块。
- Esc latch 与滞回阈值写清，避免「Esc 后立刻被 scroll 加回 class」。
- Authors 选择器避开 Info 的 `margin-vert--md`。
- 未引入 vitest/jest；验收为手动清单 + transition 真值表。
- 未改 Navbar/Footer/Layout path 逻辑。
