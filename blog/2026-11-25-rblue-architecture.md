---
slug: rblue-architecture
title: rblue 的设计与架构
date: 2026-11-25
description: rblue 以 rblue-api 为唯一 Rust 契约：后端只做适配，UniFFI 与 rblue-c 两套绑定互不共用；Flutter 走 dart:ffi + ffigen。
tags: [Bluetooth, BLE, Rust, Flutter, Architecture]
author: Arce
author_title: 独立开发者
author_url: "https://github.com/charles0122"
author_image_url: "https://avatars.githubusercontent.com/u/70085736?v=4"
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

rblue 是一套 Rust 优先的跨平台 BLE 库，发音 “R-blue”。它把 Windows、macOS、Linux、iOS、Android、Web Bluetooth 和 HarmonyOS 收在同一组异步 trait 上，范围先做 Central（GATT client）。GATT server 和广播是下一阶段的事。

契约只存在于 `rblue-api`。平台后端做适配，不另发明一套 API。对 Kotlin / Swift 和 Flutter / C 是两套绑定，不要画成一条线。仓库在 [`rblue-rs/rblue`](https://github.com/rblue-rs/rblue)。

<!-- truncate -->

:::note
聚合 crate `rblue` 在 [crates.io](https://crates.io/crates/rblue) 上是 `0.0.1` 占名发布，说明仍写着「unified API is in design」。这篇文章讲的是当前设计，不是稳定版说明书。
:::

![Kotlin / Swift 走 rblue-ffi（UniFFI），Flutter 与其他 C 调用方走 rblue-c；两套绑定在聚合 crate rblue 会合，再落到 rblue-api，然后分到各平台后端与 mock。](./img/2026-11-25-rblue-architecture/layers.png)

*图 1. UniFFI 轨道和 C ABI 轨道互不经过对方，只在聚合 crate 会合。`rblue-api` 是唯一契约面。WinRT / CoreBluetooth / BlueZ / Android 是对 `rblue-rs/btleplug` 的薄封装；Web 走 `web-sys`；HarmonyOS 走 `rblue-driver`（`napi` 是可选特性）。*

## rblue-api 是唯一契约面

`rblue-api` 必须保持纯 Rust：没有平台 crate，没有异步运行时，没有 FFI 依赖。流用 `futures::stream::BoxStream`，桌面和移动用 tokio，Web 用 `wasm-bindgen-futures`，都可以接同一组 trait。`serde` 是可选 feature，给 FFI 和 driver 协议用；默认构建不打开。

对外表面是 `Adapter` / `Peripheral` 以及 GATT 相关类型。`initialize`、扫描、连接、服务发现、读写、订阅、通知都在这组 trait 上。部分方法有默认实现，能力不足时返回 `Error::Unsupported`，例如未覆盖的 `connect_with` 选项、`set_powered`、`request_mtu`、`set_connection_priority`、`unpair`。

同一 crate 里还有一层可组合的增值逻辑，仍然不依赖具体后端：

| 模块 | 作用 |
|---|---|
| `ConnectionSupervisor` | 应用层重连：指数退避、Android GATT 133、熔断、按过滤条件在 RPA 轮转后重连 |
| `GattOpQueue` | 每条连接一条操作队列 |
| `ServiceCache` | 可选的服务缓存 |
| `ScanDebouncer` | 扫描去抖 |
| `SessionRestorer` | 会话恢复 |

这些逻辑的宿主是 Rust。导出到哪一层绑定，要看那一层的门面，不能从模块存在直接推断 FFI 已经露出。

## 后端只做适配

四个桌面 / 移动后端是对 [rblue-rs/btleplug](https://github.com/rblue-rs/btleplug) 的薄封装。shell 把 fork 的 `Central` / `Peripheral` 映到 `rblue-api`。缺陷改在 shell 里，不靠改 fork 内部来“先修掉”。

| crate | 平台 | 实现要点 |
|---|---|---|
| `rblue-winrt` | Windows 10 1809+ | WinRT，薄封装 |
| `rblue-corebluetooth` | macOS / iOS | CoreBluetooth，薄封装 |
| `rblue-bluez` | Linux（非 OHOS） | BlueZ / D-Bus，薄封装 |
| `rblue-android` | Android API 24+ | JNI + droidplug 辅助类，薄封装 |
| `rblue-web` | `wasm32` | Web Bluetooth，`web-sys` |
| `rblue-ohos` | HarmonyOS | `rblue-driver` 协议；`napi` feature 默认关闭 |
| `rblue-mock` | 任意目标 | 进程内后端，可脚本化广播、注入断连和错误 |

`rblue` 聚合 crate 用 feature 选择后端：`mock`、`winrt`、`corebluetooth`、`bluez`、`android`、`web`、`ohos`。默认 feature 是 `mock`，所以无硬件的测试和 doctest 可以直接跑。`platform` 模块先按目标 OS 选已启用的原生后端；否则退到 `mock`，再退到显式打开的非原生 feature。没有启用任何后端时直接 `compile_error`。

Android 的初始化顺序是硬约束。必须在第一次 adapter 操作之前，在能看到应用 `ClassLoader` 的已附加线程上调用 `Java_com.rblue.RblueNative.nativeInit`（内部是 `rblue_android::init`）。调用可重复。不能从 `static` 初始化器里调。符号必须从宿主实际加载的那份 cdylib 里导出——`rblue-c` 的 `crate-type` 是 `cdylib` + `staticlib`，JNI 入口就定义在这份 `librblue_c.so` 里，避免链接器丢掉未引用符号。

## 两套绑定不要画成一条线

Kotlin / Swift 走 `rblue-ffi`（UniFFI 0.32，library mode，无 UDL）。`cargo xtask bind-kotlin` / `bind-swift` 生成 `bindings/kotlin` 和 `bindings/swift` 里的代码，不要手改。Android 示例吃 Kotlin 绑定加 `.so`，iOS 示例吃 Swift 绑定加 XCFramework。复杂类型以 `rblue-api` 的 serde JSON（snake_case）过边界，字节和标量走原生类型，事件通过 `EventSink` 回调推给宿主。

Flutter 不走 UniFFI，也不走 Pigeon、MethodChannel 上的 GATT，或 `flutter_rust_bridge`。路线定在自建 `rblue-c` + ffigen，以免和 Android / iOS 示例计划耦合，并留下一个可供其他 C 调用方使用的表面。控制面是消息传递，不是几十个类型化 `extern` 函数。

![RblueClient 经 ffigen 绑定调用 rblue_request，请求立即返回；rblue-c 在私有 tokio 上分派，回调经 NativeCallable.listener 回到 Dart。Android 的 MethodChannel 只做 JNI 初始化和权限，不进入 rblue_request。](./img/2026-11-25-rblue-architecture/c-abi.png)

*图 2. BLE 操作只走 dart:ffi。`rblue_request` 立即返回，结果和事件在 Rust worker 线程回调。Android 的 MethodChannel 是旁边那条虚线，不承载 GATT。字符串要先拷贝再 `rblue_free_string`；默认 payload 只在回调期间有效；句柄要先 `rblue_shutdown`、排空，再 `rblue_free`。*

```c title="bindings/c/include/rblue.h（节选）"
RblueHandle* rblue_new(void);
int32_t rblue_request(RblueHandle* handle,
                      uint64_t req_id,
                      const char* method,
                      const char* params_json,
                      const uint8_t* payload, size_t payload_len);
int32_t rblue_shutdown(RblueHandle* handle,
                       uint64_t* response_count,
                       uint64_t* event_count);
void rblue_free(RblueHandle* handle);
```

Dart 侧由 `RblueClient` 把 `req_id` 对到 `Completer`，并把 adapter 事件、GATT 通知、监督器事件做成 broadcast `Stream`。创建客户端时会先走 `RbluePluginChannel.initialize()`：仅 Android 会在 MethodChannel `rblue_flutter` 上调用 `initialize`，进而执行 `nativeInit`。Apple 和 Windows 上这个方法是空操作。运行时 BLE 权限请求同样只在 Android 上走这条通道。

两套门面的方法面并不一样。`rblue-c` 更宽；`rblue-ffi` 没有下面这些入口。

<Tabs>
<TabItem value="c" label="rblue-c 方法" default>

`backend_version`、`capabilities`、`initialize`、`state`、`set_powered`、`start_scan`、`stop_scan`、`peripherals`、`system_connected_peripherals`、`connect`（含 `auto_connect` / `mtu` 参数）、`auto_connect` / `unwatch`（监督器）、`disconnect`、`pair`、`unpair`、`discover_services`、`read`、`write`（含 `allow_long_write`）、`subscribe`、`unsubscribe`、`rssi`、`mtu`、`request_mtu`、`max_write_len`、`is_connected`、`set_connection_priority`。

</TabItem>
<TabItem value="uniffi" label="rblue-ffi 方法">

`new`、`initialize`、`capabilities`、`adapter_id`、`backend_version`、`start_scan`、`stop_scan`、`connect`（只接受 `device_json`）、`disconnect`、`discover_services`、`read`、`write`、`max_write_len`、`subscribe`、`unsubscribe`、`name`、`is_connected`、`rssi`、`mtu`、`pair`、`unpair`、`request_device`、`set_event_sink`。

没有 `set_powered`、`request_mtu`、`auto_connect` / `unwatch`、`system_connected_peripherals`、`set_connection_priority`。`connect` 也不接受平台 `auto_connect` 或 `mtu` 选项。

</TabItem>
</Tabs>

`rblue_flutter` 是实验性插件，在示例里以 path 依赖使用。它声明的平台是 Android（`arm64-v8a`、`armeabi-v7a`、`x86_64`）、iOS、macOS 和 Windows。不声明 Linux、Web 和 HarmonyOS。BLE 操作走 dart:ffi，不把 GATT 放上 MethodChannel。

## 能力位、错误与两条重连路径

![CapabilitySet 与统一 Error 停在后端边界；ConnectOptions.auto_connect 与 SupervisorHandle.auto_connect 是两条互不替代的路径；write 超长返回 InvalidLength。](./img/2026-11-25-rblue-architecture/boundary.png)

*图 3. 缺少的能力位应降级。`Unsupported` 是预期缺口，`Platform { code }` 保留原始状态码。平台 `auto_connect` 和监督器 `auto_connect` 不要混用。写入默认拒绝超长负载。*

能力位由各后端自己报告。`GattServer` 和 `Advertise` 没有后端声明，它们还没有进入这一阶段。

| 能力 | WinRT | CoreBluetooth | BlueZ | Android | Web | OHOS | mock |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| `ActiveScan` | 是 | 是 | 是 | 是 | — | 是 | 全部 |
| `GattClient` | 是 | 是 | 是 | 是 | 是 | 是 | 全部 |
| `MtuQuery` | 是 | — | 是 | 是 | — | 是 | 全部 |
| `MtuNegotiation` | — | — | — | 是 | — | 是 | 全部 |
| `RssiDuringConnection` | — | 是 | — | 是 | — | — | 全部 |
| `Pairing` | — | — | 是 | 是 | — | — | 全部 |
| `BackgroundScan` | 是 | — | 是 | — | — | — | 全部 |
| `AdapterPowerControl` | — | — | 是 | — | — | — | 全部 |
| `SystemConnectedPeripherals` | — | 是 | 是 | 是 | — | — | 全部 |
| `ConnectionPriority` | 是 | — | — | 是 | — | — | 全部 |
| `RequestDevicePicker` | — | — | — | — | 是 | — | 全部 |
| `AutoConnect` | — | — | — | — | — | — | 全部\* |

mock 的 `capabilities()` 返回 `CapabilitySet::all()`。这不表示它实现了所有对应方法。

错误在后端边界映射进 `rblue_api::Error`。原始 `HRESULT`、`NSError`、D-Bus、JNI 类型不得泄漏。需要保留的数字码走 `Error::Platform { code, message }`，例如 Android GATT 133；监督器按这个原始码处理，后端不能把它降成 `Error::Backend`。`Error::Unsupported { platform, feature }` 是预期的能力缺口，调用方应当降级，而不是当成实现 bug。

两条重连路径名字相近，不是同一件事：

- `ConnectOptions.auto_connect` 是平台 / 协议栈的后台连接标志，经 `Peripheral::connect_with` 进入。C ABI 的 `connect` 带同名参数。它不是监督器。
- `SupervisorHandle::auto_connect` 是应用层监督器，负责退避、GATT 133、熔断，以及按广告过滤在地址轮转后重新找到设备。C ABI 用独立的 `auto_connect` / `unwatch` 方法导出它；`RblueClient` 也区分 `connect(..., autoConnect:)` 和 `autoConnect` / `unwatch`。

:::caution
平台 `auto_connect = true` 目前会被拒绝。Android、mock、OHOS 的 `connect_with` 直接返回 `Error::Unsupported { feature: "auto_connect" }`；trait 默认实现也会拒绝非默认选项。Android 的能力表没有声明 `Capability::AutoConnect`。不要把这两条路径当成已经可以互相替代。
:::

写入语义是统一的。`Peripheral::write` 在负载超过 `max_write_len` 时返回 `Error::InvalidLength`，不截断（这是对 CoreBluetooth 原生静默截断的收敛），也不暗中分片。只有 `write_with` 且 `allow_long_write = true` 时，才按当时的 `max_write_len` 顺序分片；每片前会重新查询 MTU，失败不回滚已经写出的块。

配对在 Android 和 Linux 上走平台接口（`createBond` / `removeBond`，以及 BlueZ 的 `Pair` / `RemoveDevice`），并声明 `Capability::Pairing`。Apple、Windows 和 Web 没有这个位，`pair` / `unpair` 返回 `Unsupported`；这些平台上的绑定往往发生在访问加密特征时。

## 还没有进入这一阶段的部分

统一 API、增值层、mock 和六个平台后端已经能构建，原生与 Flutter 的 Android / iOS 示例也在跑绑定和打包。下面这些明确还没有做，或只做到了设计边界：

- GATT server 与广播
- 描述符读写
- 签字的商店分发包装，以及 HarmonyOS 的 HAR / npm 发布
- 官方的真机测试矩阵

`rblue-ohos` 的 `napi` feature 默认关闭。TypeScript / ArkTS 绑定命令在工具链里，包装项目还没有作为仓库的一部分提供。

代码以仓库为准：[https://github.com/rblue-rs/rblue](https://github.com/rblue-rs/rblue)。双许可 MIT 或 Apache-2.0。
