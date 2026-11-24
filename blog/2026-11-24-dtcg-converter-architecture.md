---
slug: dtcg-converter-architecture
title: dtcg-converter 的设计与架构
date: 2026-11-24
description: 菱织（dtcg-converter）以 Design Tokens Format 2025.10 为唯一中间格式：adapter 只写合规 DTCG，语义只在 dtcg-core，emitter 只序列化已解析 IR。
tags: [Design Tokens, Flutter, Architecture]
author: Arce
author_title: 独立开发者
author_url: "https://github.com/charles0122"
author_image_url: "https://avatars.githubusercontent.com/u/70085736?v=4"
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

菱织（`dtcg-converter`）是一套 TypeScript + pnpm monorepo。它只承认一份中间格式：[Design Tokens Format 2025.10](https://www.designtokens.org/tr/2025.10/format/)。

Adapter 只写合规 DTCG。转换语义只存在于 `@dtcg-converter/dtcg-core`。emitter 只序列化已经解析好的 IR，不再做第二遍解析。

Figma 插件、CLI、MCP 都是同一核心的宿主，不是流水线的根。OpenDesign 不能复用 Figma 插件，要单独的插件和 adapter。

<!-- truncate -->

:::note
2025.10 是 Final Community Group Report，不是 W3C Recommendation。
:::

![Figma 插件经 adapter-figma、OpenDesign 插件经 adapter-opendesign（占位）写入 DTCG 2025.10；CLI 和 MCP 直接消费已导出的 DTCG。dtcg-core 解析为 IR 后交给 codegen-flutter、codegen-css（占位）或 diff。](./img/2026-11-24-dtcg-converter-architecture/pipeline.png)

*图 1. 每个设计工具走自己的插件和 adapter，不能互相消费；CLI 和 MCP 直接读写已导出的 DTCG。设计工具的差异停在 adapter，目标平台的差异停在 emitter，语义只在 core。虚线是尚未实现的占位。*

OpenDesign 必须走自己的 `@dtcg-converter/opendesign-plugin` 和 `adapter-opendesign`（目前都是占位），不能加载 Figma 插件。已经导出的合规 2025.10 文档或轴包，CLI 和 MCP 可以直接消费，不必经过任何一个设计工具插件。

把流水线挂在 Figma 插件下，CLI 和 MCP 就得再写一套解析；反过来，没有 Figma 的路径又会变成插件的附属物。应用消费的是生成代码，不在 Dart / Swift / Kotlin 里移植解析器。别名展开、类型诊断、rem 到逻辑像素都在 core 做完，生成结果里不残留 `{ref}`。Flutter 侧只把已规范化的 IR 写成字面量；`duration` 的 ms/s 到 microseconds 发生在序列化时。

## 占位不会假装完成

包按角色切开。下面是仓库里的包、各自的职责，以及是否已经接线。

| 包 | 角色 | 状态 |
| --- | --- | --- |
| `@dtcg-converter/dtcg-core` | 唯一解析与语义 | 已实现 |
| `@dtcg-converter/adapter-sdk`、`emitter-sdk` | 纯契约，无宿主依赖 | 已实现 |
| `@dtcg-converter/adapter-figma` | Variables → strict 2025.10 | 已实现 |
| `@dtcg-converter/adapter-opendesign` | OpenDesign adapter | 占位 |
| `@dtcg-converter/codegen-flutter` | IR → Dart（`widgets`） | 已实现 |
| `@dtcg-converter/codegen-css` | CSS 生成 | 占位 |
| `@dtcg-converter/diff` | 按稳定 ID 比较快照 | 已实现 |
| `@dtcg-converter/cli` | 本地 validate / build / diff | 已实现 |
| `@dtcg-converter/mcp` | 内存工具宿主 | 已实现 |
| `@dtcg-converter/figma-plugin` | Figma 宿主 | 已实现 |
| `@dtcg-converter/opendesign-plugin` | OpenDesign 宿主 | 占位 |

`material`、`cupertino`、`custom` 是 Flutter emitter 里编译有效的失败槽，不是独立包。`@dtcg-converter/mcp` 已提供 `createToolHost()`，但没有实现 stdio / HTTP 传输。

:::caution
占位会显式失败：`OPENDESIGN_ADAPTER_NOT_IMPLEMENTED`、`CSS_NOT_IMPLEMENTED`、`FLUTTER_UNSUPPORTED_IN_DESIGN_SYSTEM`。CLI 能解析 `--target css` 或 `--design-system material`，不代表对应生成器已经可用；即使提供 `mapping` 也不会假装完成。
:::

## 解析只发生一次

入口是 `parseAndResolve(document, { rootFontSize })`，定义在 `packages/dtcg-core/src/parse.ts`。

`rootFontSize` 默认 16。`rem` 只在这里换算成与平台无关的逻辑像素。

```ts title="调用约定：先 parseAndResolve，再把 IR 交给 emitter"
import { parseAndResolve } from '@dtcg-converter/dtcg-core';
import { generateFlutter } from '@dtcg-converter/codegen-flutter';

const resolved = parseAndResolve(document, { rootFontSize: 16 });
if (!resolved.diagnostics.some(d => d.severity === 'error')) {
  const output = generateFlutter(
    { light: resolved.tokens },
    { designSystem: 'widgets' },
  );
  // output.files: { path, content }[]；emitter 自己不写磁盘
}
```

:::caution
更改 rem 基准必须在 core 的参数或配置里做。Emitter 的同名选项只校验与 IR `normalization.rootFontSize` 一致；不匹配则返回 `FLUTTER_CORE_OPTION_REQUIRED`，不会静默重算。
:::

`ResolvedToken` 同时保留：

- `value`：已解析的 DTCG 值
- `normalized`：core 算出的目标无关数值（颜色是 ARGB，dimension / number 是数，字重是数字）
- `sourcePointer`、`references`、`$description` / `$deprecated` / `$extensions`

未知 `$extensions` 原样留在 `ResolveResult.source` 与 token IR 里，不会自动脱敏，也不会改写成非标准 `$type`。

Core 对 13 种标准类型做基础结构校验：`color`、`dimension`、`fontFamily`、`fontWeight`、`duration`、`cubicBezier`、`number`、`strokeStyle`、`border`、`transition`、`shadow`、`gradient`、`typography`。不接受 `string` / `boolean` 作为标准 token type。引用只支持 `{path.to.token}` 和本地 JSON Pointer `$ref`（含数组索引、`~0` / `~1`），不加载外部 URL。`$extends` 指向组；本地覆盖替换整个 token，而不是复合字段里的单项。

颜色是首期严格 sRGB profile：其他 `colorSpace` 报 `DTCG_UNSUPPORTED_COLOR_SPACE`，`none` 组件报 `DTCG_UNSUPPORTED_COLOR_COMPONENT`，不钳制、不猜测。这不是对 2025.10 全部颜色空间的完整实现。

包契约在 `@dtcg-converter/adapter-sdk` 与 `@dtcg-converter/emitter-sdk`：

```ts title="adapter-sdk 与 emitter-sdk"
interface DesignToolAdapter<Input, Options = Record<string, never>> {
  readonly id: string;
  toDtcg(input: Input, options: Options): AdapterResult;
}

interface TokenEmitter<Options> {
  readonly target: string;
  generate(themes: Record<string, ResolvedToken[]>, options: Options): EmitResult;
}
```

Emitter 只返回 `{ path, content }[]`，不写磁盘。I/O、路径穿越检查、覆盖策略由宿主负责。

## 两条生成路径不能混用

从设计稿到 Flutter，仓库里已经接线的是两条互不替代的路径。CLI `build` 只走主题文档；轴包的 Dart 生成是库 API，Figma 插件本身只导出 DTCG。

![左侧：主题文档经 CLI build 生成 3 个 g.dart。右侧：Figma 快照导出轴包 ZIP 后，可做默认组合诊断、生成 4 个 g.dart，或对照已发布基线做 diff。两条路径不要混用。](./img/2026-11-24-dtcg-converter-architecture/two-paths.png)

*图 2. 左路是主题文档，右路是轴包。默认 mode 组合只用于检查，不是第二份源。*

:::caution
不要把两条路径混在一起。不要把按默认 mode 组合出来的单文档当作轴包的源，也不要用它做 diff：某个 mode 里的改值，或被删掉的 mode，会被掩盖掉。
:::

<Tabs groupId="generation-paths">
  <TabItem value="themes" label="主题文档 + CLI build" default>

`tokens.build.json` 列出 light / dark 等主题文件，`pnpm dtcg-converter build --config tokens.build.json` 对每个文档跑 `parseAndResolve`，再调用 `generateFlutter`。默认 `designSystem: 'widgets'`，生成三个文件：

- `app_tokens.g.dart`：`AppTokens`（默认类名）+ `copyWith` / `lerp`
- `token_themes.g.dart`：各主题常量；light / dark 的字段集合和类型必须一致，否则 `THEME_SHAPE_MISMATCH`
- `tokens_scope.g.dart`：`Tokens extends InheritedWidget`，`Tokens.of(context)`

```json title="tokens.build.json"
{
  "themes": {
    "light": "tests/fixtures/dtcg202510/light.tokens.json",
    "dark": "tests/fixtures/dtcg202510/dark.tokens.json"
  },
  "target": "flutter",
  "designSystem": "widgets",
  "rootFontSize": 16,
  "outDir": "examples/flutter_token_demo/lib/design_tokens"
}
```

配置里的路径相对配置文件，不是 shell 当前目录。一次 build 只选一个 `designSystem`。有诊断错误不写文件；宿主只覆盖发射器返回的 `*.g.dart`，不删旧文件，不覆盖手写 `tokens.dart`。

  </TabItem>
  <TabItem value="axes" label="Figma 轴包">

`@dtcg-converter/adapter-figma` 的 `figmaStrictAdapter`（`id: 'figma'`）把同步的 native Variables snapshot 写成 strict 2025.10。`toDtcgAxisPackage` 为每个集合的每个 mode 各写一份只含该顶层组的文档，外加 `manifest.json`。这份 manifest 是项目约定（`format: "2025.10"`、`packageVersion: 1`、`axisFilesAreSourceOfTruth: true`），不是 DTCG 标准新增的 mode 字段。

跨集合别名写成 `{Collection.group.path}`，不把目标值烘焙进当前文件。身份写在 `$extensions['org.dtcg-converter.identity'].id`，用 Figma 原生 Variables / Style ID，不从路径推导。Dark 文件里不会出现 Brand 组，也不会把默认品牌色烘焙进去。

`composeAxes(pkg, selections)` 按轴合并文档，不内联 alias。随后必须再跑 `parseAndResolve`。单独打开一份轴文件时，跨集合 alias 解析失败是预期行为，不因此禁止下载；只有默认组合的 core error 或包结构无法生成才会阻断导出。默认组合只用于检查，不是第二份源。

轴包的 Dart 生成走 `generateFlutterFromAxisPackage`，得到四个文件：`app_tokens.g.dart`、`token_modes.g.dart`、`token_themes.g.dart`、`tokens_scope.g.dart`。CLI `build` 目前没有轴包子命令；Figma 插件当前只导出 DTCG 轴包，没有 Dart 开关。

```ts title="按轴包生成 Dart（库 API，不是 CLI build）"
import { generateFlutterFromAxisPackage } from '@dtcg-converter/codegen-flutter';
const output = generateFlutterFromAxisPackage(pkg, { designSystem: 'widgets' });
// output.files；有诊断错误时 files 为空，由宿主决定是否写盘
```

  </TabItem>
</Tabs>

### Adapter 在边界上停住

COLOR 走 `{colorSpace:"srgb",components,alpha}`，不是 HEX。FLOAT 按 scope 分成 `fontWeight` / `number`（透明度 0–1）/ `dimension`（px）。TIMING、EASING 分别落到 `duration`（毫秒）和 `cubicBezier`。

本地 Text Style → `typography`（只含五项标准字段：`fontFamily`、`fontSize`、`fontWeight`、`letterSpacing`、`lineHeight`），Effect Style → `shadow`（`DROP_SHADOW` / `INNER_SHADOW`），Paint Style → `color` / `gradient`，作为轴包 `shared` 文档合并。渐变方向和类型只进 `$extensions['org.dtcg-converter.gradient']`，不进标准 `$value`。

明确不做：extended collections；从 Variables 自动组装 typography / border / shadow 复合类型；`STRING` / `BOOLEAN` 非标准类型（省略并诊断，不伪造）；`LAYER_BLUR` / `BACKGROUND_BLUR`、AUTO `lineHeight`，以及 IMAGE / VIDEO / PATTERN / SHADER 与多层填充的其余层。Grid Style、Custom Animation Style 不导出。

兼容导出仍基于未改动的 TokensBrücke v3.25.0 source snapshot（`plugins/figma-plugin/upstream/`，commit `a83366fd656f07ac00f9d015f838ac32938017c1`，SHA-256 锁定，不是 git submodule），供现有测试保留 `getTokens`。插件首页、检查、预览和下载走轴包路径，不走兼容导出。

`@dtcg-converter/adapter-opendesign` 与 `@dtcg-converter/opendesign-plugin` 是显式占位，`toDtcg` 返回 `OPENDESIGN_ADAPTER_NOT_IMPLEMENTED`，没有可加载的插件 bundle。

### widgets 已实现，其余是失败槽

`generateFlutter` 默认 `designSystem: 'widgets'`。只导入 `dart:ui` / `package:flutter/widgets.dart`，没有 `ThemeExtension`，不引入 Material / Cupertino。

类型映射以 `packages/emitters/flutter/src/values.ts` 为准：

| DTCG `$type` | Dart | 说明 |
| --- | --- | --- |
| `color` | `Color` | |
| `dimension` / `number` | `double` | dimension 保持数值，不擅自变成 `EdgeInsets` / `BorderRadius` |
| `fontFamily` | `List<String>` | 字体文件由应用提供 |
| `fontWeight` | `FontWeight` | 静态 profile 只输出 `w100`…`w900`，其他合法字重报 `FLUTTER_UNSUPPORTED_VALUE`，不近似 |
| `typography` | `TextStyle` | 五项写入 `TextStyle`（`lineHeight` 对应 `height`） |
| `duration` | `Duration` | |
| `cubicBezier` | `Cubic` | |
| `shadow` | `List<AppShadow>` | 含 inset |
| `gradient` | `Gradient` | 线性 `LinearGradient`，径向 / 菱形 `RadialGradient`，角度 `SweepGradient` |

`strokeStyle` / `border` / `transition` 等其余标准类型报 `FLUTTER_UNSUPPORTED_TYPE`。

命名是可选层，只改 Flutter 标识符，不改 DTCG 键、alias、稳定 ID 或 `selectedPaths`。无配置或 `preset: "legacy"` 走原路径转写；`preset: "camelCase"` 可加 `separators` 与按完整路径匹配的 `rules`。冲突直接失败，不加遍历序号后缀。`pnpm dtcg-converter build --config … --preview-names` 只预览命名，不写生成文件。

## 应用直接调用 AppTokens.compose

`generateFlutterFromAxisPackage`（`packages/emitters/flutter/src/profiles/typed-axes.ts`）不先调用 `composeAxes` 再当成单文档发射，而是在生成期对每个多 mode 轴展开选择，检查全部引用边、类型和可行循环，输出带 mode 枚举的工厂方法。依赖连通分量超过 256 种本地 mode 组合会报 `FLUTTER_MODE_COMPLEXITY_LIMIT`。单 mode 轴不出现在工厂参数里。生成结果没有运行时 `resolve()`、没有 `dynamic` 映射、没有按遇到顺序编号的私有符号；私有常量名的哈希来自路径 / 轴 / mode 身份，不来自值或遍历顺序。

![轴包在生成期做成依赖计划，产出 ColorThemeMode、FontThemeMode 与 AppTokens.compose；应用直接调用，没有运行时 resolve。](./img/2026-11-24-dtcg-converter-architecture/compose.png)

*图 3. 组合发生在生成期。两个轴独立组合，默认值来自 manifest 的 `defaultModeId`。*

一个真实轴包导出（`examples/export-514-typed-stable-20261123`）的调用面是：

```dart title="examples/export-514-typed-stable-20261123"
enum ColorThemeMode { light, dark, halloween, the_lord_of_the_rings }
enum FontThemeMode { ios_ch, ios_eng, android_ch, android_eng }

factory AppTokens.compose({
  ColorThemeMode colorTheme = ColorThemeMode.light,
  FontThemeMode fontTheme = FontThemeMode.ios_ch,
}) { /* 生成期已展开全部 mode 与引用边 */ }

final tokens = AppTokens.compose(
  colorTheme: ColorThemeMode.dark,
  fontTheme: FontThemeMode.ios_ch,
);
```

CLI `build` 目前只接受普通主题文档，没有轴包子命令，也没有 Flutter 运行时主题加载器。Figma 插件当前只导出 DTCG 轴包，没有 Dart 开关。

## 变更检查认稳定 ID

`@dtcg-converter/diff` 比较的是已发布完整快照与当前快照。身份必须是 `$extensions['org.dtcg-converter.identity'].id`；缺失或重复都阻断。单文档用 `compareSnapshots`，轴包用 `compareAxisPackages`（轴 ID + mode ID + token ID，共享样式按 group）。按默认组合后的单文档做 diff，会把某个 mode 里的改值或被删掉的 mode 掩盖掉。

删除、重命名、换类型、旧路径被新 ID 占用、删除已发布的 axis / mode，都需要绑定 `baselineRevision` 的显式 decision。删除、换类型、路径重用、axis / mode 删除还要求 `confirmed: true`。同类型改值、新增 token、新增 mode 会列入 changes，但不单独阻断。`publishable === false` 时 CLI 退出码为 1。没有历史路径墓碑，不做 registry 或 Candidate 状态机；diff 不联网拉基线。

```bash title="pnpm dtcg-converter validate | build | diff"
pnpm dtcg-converter validate tests/fixtures/dtcg202510/light.tokens.json
pnpm dtcg-converter build --config tokens.build.json
pnpm dtcg-converter diff releases/baseline candidate/ --decisions decisions.json
```

仓库根脚本 `pnpm dtcg-converter` 调用 `packages/cli/dist/main.js`（包 bin 名同样是 `dtcg-converter`）。CLI 只读写本地文件，不访问 Figma 或远程服务。docs 里的 CI `token-diff` 工作流是示例，仓库里还没有把它接到默认门禁。

## 三个宿主共用同一套包

<Tabs groupId="hosts">
  <TabItem value="figma" label="Figma 插件" default>

Figma 宿主包名 `@dtcg-converter/figma-plugin`。它复用 TokensBrücke 的读取 / JSON 预览，加上 strict 2025.10 轴包导出、默认组合诊断、命名 Profile，以及 Output 里对照「上次发布」的破坏性确认。

基线存在插件 `clientStorage`，不是团队共享仓库；下载 ZIP 可带 `provenance.json` 和已确认的 `decisions.json` 给 CLI 用。`networkAccess.allowedDomains` 为 `none`：不写设计稿，不上传，不推服务器（UI 上的推送入口是禁用的）。manifest 使用本地开发 ID `org.dtcg-converter.figma-plugin`，不是 Community 发布 ID。

  </TabItem>
  <TabItem value="cli" label="CLI">

`@dtcg-converter/cli` 提供 `validate`、`build`、`diff`，只读写本地文件，不访问 Figma 或远程服务。配置路径相对配置文件，一次 build 只选一个 `designSystem`。有诊断错误不写文件；宿主只覆盖发射器返回的 `*.g.dart`，不删旧文件，不覆盖手写 `tokens.dart`。

  </TabItem>
  <TabItem value="mcp" label="MCP">

`@dtcg-converter/mcp` 提供 `createToolHost()`：`validate` / `get_token` / `list_tokens` / `to_dtcg` / `build` / `diff` 共用 core。`to_dtcg` 需要注册 adapter；`diff` 调用 `@dtcg-converter/diff`。

没有实现 MCP stdio / HTTP 传输，也没有读取 Figma 文件的 MCP 包装。它是内存分发器，不是可直接接入客户端的完整服务。

  </TabItem>
</Tabs>

:::info
还需要记住这些边界：core 是首期 sRGB profile，不是规范认证；Flutter / Dart SDK 未在仓库主声明的开发环境中锁定，单测是 TypeScript 与 Dart 文本 golden，不等同于全仓 Dart 编译验收；插件的自动化覆盖 sandbox 与浏览器 UI，仓库明确写了尚未在 Figma Development 导入界面做完点击验收；本仓库当前没有配置 `git remote`。
:::
