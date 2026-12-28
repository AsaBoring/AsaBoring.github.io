---
layout: post
title: 麒麟与统信 UOS 下的 C++ 服务编译部署，以及一次内存泄漏排查
date: 2025-05-11 10:00:00.000000000 +08:00
author:     "Asa"
header-img: "img/post-bg-alibaba.jpg"
tags:
    - Linux
    - 国产化
    - C++
    - 内存泄漏
---

## 背景：从 Windows 到信创平台

业务上有一条硬性要求：核心服务要能在国产化平台上跑，主要是**麒麟（Kylin）**和**统信 UOS**。两套系统都是 Linux 内核、GCC 工具链，源码理论上不用大改就能编。实际做下来，比"重新编一遍"要多得多的工作：编译告警变错误、链接找不到库、运行时动态库加载失败、打包之后换台机器又起不来。

下面分两部分记：把一套 Windows 上跑的 C++ 服务迁到麒麟和 UOS 时踩过的坑；以及在 UOS 上排查一次 1G 级内存泄漏的过程。

## 一、编译：三个平台三套问题

### 1. Windows（MSVC）

Windows 侧的问题集中在头文件与类型定义，这类问题在 MSVC 下很好定位：报错位置准，修得也快。

### 2. 麒麟上的两类失败

麒麟环境编译有两种失败，先是**编译失败**，后是**运行失败**。

编译失败多出自 GCC 比 MSVC 严格的部分：

- 隐式类型转换被拒（指针转整型、有符号与无符号混算）；
- 用了非标准扩展（变长数组、`__int64`、某些 `#pragma`）；
- 模板里依赖名缺 `typename`、`using` 声明缺失；
- 头文件不再传递性包含（某个 `#include` 在 MSVC 标准库里被间接包含，GCC 下没有）。

运行失败则多半是加载阶段的问题，见下一节。

### 3. UOS：编译通过之后的动态库问题

UOS 上的典型报错是：

```text
error while loading shared libraries: libxxx.so: cannot open shared object file
```

追下去有两种原因：

- **依赖库缺失**：编译时链接到的 so，目标机上没有；
- **运行时搜索路径没生效**：`LD_LIBRARY_PATH`、`/etc/ld.so.conf.d/` 的配置在打包后没被带上，或者相对路径在换目录后失效。

除此之外，还有两个平台层面的问题需要提前知道：

**ABI 开关不一致。** GCC 5 之后 `std::string` 等标准库类的 ABI 有两套实现，由 `_GLIBCXX_USE_CXX11_ABI` 控制。若业务代码用新 ABI，而某个第三方库用老 ABI 编的，链接时会报缺符号，如 `undefined reference to std::__cxx11::basic_string...`。处理办法是统一 ABI 开关，或者只对某个库做隔离。

**glibc 版本不兼容。** 在高版本机器的系统上编出来的程序，拿到低版本机器上会报 `GLIBC_2.29 not found` 之类。可以先确认，再决定方案：

```bash
# 查看程序依赖的库与所需的 GLIBC 符号版本
readelf -V ./my_service | grep GLIBC_
objdump -T ./my_service | grep GLIBC

# 查看某个 so 依赖了谁
ldd ./my_service

# 运行时调试动态库加载，看它到底从哪个目录找的
LD_DEBUG=libs ./my_service 2>&1 | head -40
```

方案有两种：在**版本最低的目标环境同款机器上编译**（最省事，也最稳），或者把 libstdc++ 静态链接（`-static-libstdc++ -static-libgcc`），减少对系统运行时的依赖。

## 二、链接与加载：为什么 `legacy.so` 起不来

自测环境里出现过 `legacy.so` 加载失败的问题，报错含糊。拆开来看有几层原因：

1. **依赖库缺失**：`legacy.so` 本身有依赖，`ldd legacy.so` 里有一两行 `not found`；把对应库放在可执行文件能找到的位置解决。
2. **`dlopen` 的时机**：如果 `.so` 里有 `__attribute__((constructor))` 做初始化，而 `dlopen` 时它依赖的那个库还没加载（或者加载顺序不对），构造函数执行失败，整个加载返回空指针。所以：**用前的 `dlopen` 加 `RTLD_NOW` 立即解析符号**，错误能在加载点暴露出来，而不是留到第一次调用；初始化逻辑尽量不要放在构造函数里。
3. **运行路径**：可执行文件、`.so`、配置文件把一个相对目录结构铺开之后，动态链接器只看 `DT_RUNPATH`、`LD_LIBRARY_PATH` 与系统路径。用 `patchelf` 把运行路径写成相对可执行文件的：

```bash
patchelf --set-rpath '$ORIGIN/../lib' ./bin/my_service
```

**SSL 路径与重编。** 安全传输相关库不是默认装的，要自己编，并且**指定安装前缀到业务目录**：

```bash
./config --prefix=/app/<product>/deps/openssl --openssldir=/app/<product>/deps/ssl \
         shared no-tests
mkdir -p /app/<product>/deps/openssl
make -j && make install_sw
```

编完之后的链接也要带上对应路径：`-Wl,-rpath,'$ORIGIN/../deps/openssl/lib'`。否则在开发机上跑得通，进测试机就找不到库。另一个细节是升级时要整体重编：**Nginx/OpenResty 一类可执行程序升级后，原有模块必须按新版本重新编译**，二进制接口不对会直接起不来。

## 三、部署：打包与启动自检

编译通过之后，真正耗时的是"把一套能在目标机启动的环境打出来"。

**目录约定**。所有依赖、配置、模型都按安装目录放，不依赖系统全局安装：

```text
/app/<product>/
├── bin/      可执行文件与启动脚本
├── lib/      自研动态库
├── deps/     第三方库（自编的 openssl、国密库等）
├── etc/      配置
├── data/     模型与静态数据
└── logs/
```

**启动脚本要自检**。一次服务启动直接失败、日志里没有任何业务报错，最后查出来是**机器内存不足**，进程在模型加载阶段被系统杀掉了。这类失败在容器里很常见，进程自己来不及写日志。所以启动脚本要先做几项检查：

```bash
#!/usr/bin/env bash
set -euo pipefail
APP=/app/<product>

# 1. 依赖库是否齐全
ldd "$APP/bin/my_service" | grep -q "not found" && { echo "missing libraries"; exit 1; }

# 2. 内存是否够用（按业务经验给阈值）
avail=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
[ "$avail" -lt 1024 ] && { echo "insufficient memory: ${avail}MB"; exit 1; }

# 3. 端口是否被占用
# 4. 关键目录可写
exec "$APP/bin/my_service" -c "$APP/etc/service.conf"
```

被 OOM 杀掉之后要能查到证据：`dmesg -T | grep -i -E 'oom|killed process'`，或者容器退出码 137。

## 四、内存泄漏：1G 的"数据通道"

问题在 UOS 自测环境里发现：**数据通道的内存占用持续上涨**，一天下来涨了将近 1G。进程不崩，但照这个速度迟早 OOM。

### 先判断是不是真的泄漏

不是所有"内存上涨"都叫泄漏。两种常见误判：分配器向系统申请了内存之后不归还（进程空闲时 RSS 仍高），以及缓存池按需增长到上限后稳定。判断方法是**固定负载跑多轮**：每轮结束打一次常驻内存（RSS），看曲线。

- 若每轮结束后回落到同一水平，只是缓存池，不是泄漏；
- 若每轮结束仍线性上升，是真泄漏。

```bash
# 看常驻内存与各段占用
grep VmRSS /proc/$PID/status
cat /proc/$PID/smaps_rollup | head
```

### 定位到哪一段

数据通道有读取、解码、写入几条路径，在路径上分段打点：统计"分配次数 − 释放次数"的差值。差值单调增加的那一段就是泄漏点。也可以用工具加速：带地址消毒器和泄漏检测跑一轮（`-fsanitize=address`，退出时看 LSan 报告），或在测试环境用 valgrind 的 massif 做堆剖析——它慢，但能把分配点直接列出来。

### 这次的原因

最终定位在数据通道的缓冲管理上：每条消息进来时按消息长度分配缓冲区，**正常路径走完会释放，但异常路径直接返回，缓冲区挂住了**。数据量一大，堆上堆满了没人管的缓冲。

这类泄漏有一个非常典型的特征：**上涨速率与异常消息的数量成正比**。所以如果发现某个环境涨得特别快，先去统计那段时间的异常日志条数，往往能印证。

修复上做了两件事：一是异常分支统一走 RAII 释放（用作用域守卫或智能指针，避免手写释放让 early return 绕过）；二是缓冲区池化，按固定档位复用，减少碎片。

## 五、可复用的经验

| 阶段 | 容易踩的坑 | 处理 |
| --- | --- | --- |
| 编译 | GCC 严格检查、非标准扩展、传递性包含消失 | 统一 C++ 标准与警告级别，把告警当错误 |
| ABI | 标准库 ABI 开关不一致 | 统一开关，第三方库按同一 ABI 重编 |
| 链接 | 依赖库版本与路径不匹配 | `ldd` / `readelf -V` / `LD_DEBUG=libs` 定位；`patchelf` 写 rpath |
| 部署 | glibc 版本、目录结构、启动脚本 | 在最低版本机器上编译；依赖随包带；脚本做自检 |
| 启动 | 内存不足静默失败 | 启动前查内存；`dmesg` 查 OOM |
| 运行 | 异常分支没释放缓冲 | 长稳压测、分段打点、RAII 释放 |

国产化迁移最容易低估的是**打包与部署**，不是编译。源码改十几处就编过了，但要让它在目标机上一次启动成功，要解决依赖、路径、版本、配置一整套问题。把启动脚本做成自检式的、把依赖全部随包带齐，后面每换一台机器部署都能省下大量时间。
