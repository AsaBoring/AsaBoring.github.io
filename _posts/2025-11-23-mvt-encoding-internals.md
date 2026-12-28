---
layout: post
title: 深入 MVT：varint、zigzag 与矢量瓦片的二进制编码
date: 2025-11-23 10:00:00.000000000 +08:00
author:     "Asa"
header-img: "img/post-bg-alibaba.jpg"
tags:
    - GIS
    - 矢量切片
    - MVT
    - Protobuf
---

## 一份瓦片到底长什么样

Mapbox Vector Tile（MVT）是 Protobuf 定义的一套规范：一个瓦片是一个 `Tile` 消息，里面若干 `Layer`；每个 `Layer` 有名字、`extent`（默认 4096）、一个去重的 `keys` 与 `values` 表，以及一组 `Feature`；每个 `Feature` 有 id、属性标签 `tags`、几何类型和几何指令流 `geometry`。

结构本身很朴素，真正决定实现质量的是三件事：**Protobuf 的 varint 与长度前缀怎么写、zigzag 为什么必须用、几何指令流里游标怎么走**。把这三点弄明白，自己写一个不依赖任何地理库的 MVT 写出器并不难；反过来，只要有一处没对上，表现就是解码失败、坐标乱飞、或者多边形被填成实心。

## 一、Protobuf 的线格式

Protobuf 编码里每个字段都是"标签（tag）+ 值"。标签是一个 varint，值为 `(field_number << 3) | wire_type`。MVT 用到两种 wire type：

| wire type | 含义 | 用于 |
| --- | --- | --- |
| 0 | varint | 整型、枚举、布尔 |
| 2 | 长度前缀 + 字节 | 字符串、子消息、packed 重复字段 |

`Layer.features`、`Feature.tags`、`Feature.geometry`、`Layer.keys`、`Layer.values` 都是 packed 重复字段，即一个 length-delimited 块里连续放多个值，而不是给每个元素各写一个标签——这样省空间，但要求写入方**先知道整块的长度**。

### varint 与 zigzag

varint 是 7 位一组、低位在前、最高位作续位：

```text
300  →  0xAC 0x02      // 1010 1100 低 7 位 0101100 | 续位1，再 0000010
4096 →  0x80 0x20
```

小数（0~127）只占 1 字节，这是瓦片能小的主要原因。但 varint 对负数不友好：补码下的 -1 是 `0xFFFFFFFF`，编出来 5 个字节。zigzag 映射把所有整数重排成"小绝对值的数编码仍短"：

```cpp
static inline uint32_t ZigZag(int32_t n) {
    return ((uint32_t)n << 1) ^ (uint32_t)(n >> 31);
}
//  0 → 0,  1 → 2,  -1 → 1,  2 → 4,  -2 → 3, ...
```

经纬度、片内坐标里大量出现的是"相邻点的差值"，正负交替且很小，用 zigzag 后基本都在一个字节内。

```cpp
// 写 varint（支持到 64 位）
static inline void PutVarint(std::string& out, uint64_t v) {
    while (v >= 0x80) { out.push_back((char)((v & 0x7F) | 0x80)); v >>= 7; }
    out.push_back((char)v);
}
```

## 二、几何指令流：命令整数 + 参数

`Feature.geometry` 是一个 `uint32` 序列，严格交替使用：

```text
[命令整数] [可选参数...]  [命令整数] [可选参数...] ...
```

命令整数 = `(command_id) | (count << 3)`：

| 命令 | id | 参数个数 |
| --- | --- | --- |
| MoveTo | 1 | 每点 2 个（dx, dy） |
| LineTo | 2 | 每点 2 个（dx, dy） |
| ClosePath | 7 | 0（且 count 恒为 1） |

两个容易写错的点：

1. **参数是增量，不是绝对坐标**。有一个全局游标 `(cx, cy)`，初始为 `(0, 0)`；每个参数对是相对游标的变化量，读完立刻更新游标。MoveTo 也一样是增量，写第二个环时游标停在上一环结束处。
2. **参数用 zigzag 编码**。所以"移动 -3, +7"写出来是 `zz(-3)=5`、`zz(7)=14`。

### 手算一段折线

一条从 `(10, 10)` 到 `(25, 15)` 的线：

| 步骤 | 命令 | 参数 | 序列值 |
| --- | --- | --- | --- |
| MoveTo 1 点 | `1 \| (1<<3)` = 9 | `zz(10)=20, zz(10)=20` | `9, 20, 20` |
| LineTo 1 点 | `2 \| (1<<3)` = 10 | `zz(15)=30, zz(5)=10` | `10, 30, 10` |

最终 `geometry = [9, 20, 20, 10, 30, 10]`。解码时反过来：读 9，`id=9&7=1`、`count=9>>3=1`，读一对参数除以 2 加回游标，得到起点；再读 10，得到第二个点。

一条有 3 个点的线会写成 `MoveTo(1)` + `LineTo(2)`，即 `9` 加一个参数对，再来 `10|(2<<3)=18` 加两组参数对。**同一个命令的连续点必须合并进 count**，逐点写 `LineTo(1)` 也是合法字节，但体积更大。

### 多边形与绕向

多边形用 `MoveTo` 起点 + `LineTo` 其余点 + `ClosePath` 收尾，`ClosePath` 的命令整数是 `7 | (1<<3) = 15`，不跟参数。规范对绕向有明确约定：

- 在瓦片坐标系（原点左上、y 轴向下）里，**外环顺时针（clockwise）、内环逆时针**；
- 一个多面可以由多个环起始的 `MoveTo` 组成，每个环自己带 `ClosePath`；
- 环的起点不重复写，闭合由 `ClosePath` 隐含完成。

实现上最稳的办法是对环求有符号面积判断绕向：

```cpp
// 片内坐标 y 向下时，shoelace 正负与视觉绕向相反，按规范取正负号即可
double SignedArea2(const std::vector<Pt>& ring) {
    double s = 0;
    for (size_t i = 0, n = ring.size(); i < n; ++i) {
        const Pt& a = ring[i];
        const Pt& b = ring[(i + 1) % n];
        s += (double)a.x * b.y - (double)b.x * a.y;
    }
    return s;   // >0 / <0 对应两个方向
}
```

绕向写反的后果是下游按填充规则把"外环"当成"洞"，或者反过来把洞填满——这与前面讲过的凹区域填充异常是同一件事的二进制层表现。

## 三、属性：keys/values 去重表

Feature 的属性不是自描述的，而是**两张表的下标对**：

```text
Layer.keys    = ["voltage", "state", "symbol_key"]
Layer.values  = [Value(10), Value(1), Value("1031:000:0403:10:1")]
Feature.tags  = [0, 0,  1, 1,  2, 2]      // key_idx, val_idx, key_idx, val_idx ...
```

`Value` 是 `oneof`，支持 `string_value / float_value / double_value / int_value / uint_value / sint_value / bool_value`。选择哪一档要按值域来：电压这种小整数用 `int_value`（不 zigzag，负数会占 5 字节，负数请用 `sint_value`）；浮点的分辨率先想清楚用 `float` 是否够；状态这种 0/1 用 `bool_value` 最省。

去重表的实现通常是一个 `unordered_map<string, uint32_t>` 加一个 `vector`，写入时"查不到就追加"。**整张 layer 共用一份表**，跨 feature 重复属性只存一次，所以像 `voltage=10` 这种高频值，最终只有一份。

## 四、最小写出器

不依赖 libprotobuf 也能写，因为 MVT 的消息结构非常小。关键点是 packed 字段要**先写进临时缓冲，再把它作为长度前缀块拼进去**：

```cpp
// 简化示意：把 packed uint32 写成一个 length-delimited 字段
static void PutPacked(std::string& layer, int field, const std::vector<uint32_t>& vals) {
    std::string tmp;
    for (uint32_t v : vals) PutVarint(tmp, v);
    PutVarint(layer, (uint64_t)((field << 3) | 2));   // 字段号 + wire type 2
    PutVarint(layer, tmp.size());
    layer += tmp;
}

// 把各层拼成瓦片：Tile.layers 是 field 3，重复消息
void Tile::Serialize(std::string& out) const {
    for (const auto& layerBytes : layers) {
        PutVarint(out, (3u << 3) | 2);
        PutVarint(out, layerBytes.size());
        out += layerBytes;
    }
}
```

Layer 的字段号是：`version=15`（必须为 2）、`name=1`、`feature=2`、`keys=3`、`values=4`、`extent=5`。Feature 的字段号是：`id=1`、`tags=2`、`type=3`、`geometry=4`。写的时候逐字段对照，一个字段号写错，整片就解不出来。

## 五、写出过程中的四个常见错误

1. **忘了 length 前缀**。packed 块没有长度，解码端会把下一个字段的标签也当成数据读。
2. **坐标溢出**。参数是 `int32` 经 zigzag 后写 varint；若取整后超范围没 clamp，极大的负值会编成很长的 varint，或者被截断成错误的数。规范层面只要求坐标在 `[0, extent]`，但为 buffer 允许略超，**超出 buffer 的一律先 clamp**。
3. **游标没延续**。写完一个环的 `ClosePath` 之后写下一个环的 `MoveTo`，地增量仍相对上一环的末尾游标——如果把游标重归零，第二个环就整体平移到左上角。
4. **绕向没重排**。求差、裁剪得到的新环必须重新按规范排序/定向，不能沿用原顶点顺序。

## 六、怎么验证自己写对了

- **单测断字节**：对上文那段折线断言 `geometry == {9,20,20,10,30,10}`，比"渲染出来看着对"可靠得多；
- **用参考实现解码**：拿 `vector-tile` 或 `vt2geojson` 解一遍，再反序列化成 GeoJSON 比对顶点；
- **对照 `protoc --decode`**：用官方 `.proto` 做结构级解码，字段号一目了然；
- **边界用例**：只有一个点的线、环点数少于 3 的多边形（非法，应丢弃）、跨 buffer 的长线、带洞的面。

## 小结

MVT 的复杂度不在概念，几乎全部在细节：**varint 的续位、zigzag 的正负、命令整数的位布局、地增量的游标、packed 块的长度前缀、环的绕向**。这六处都对了，写出来的瓦片就和任何标准客户端兼容；错一处，表现都不一样，而且往往要到渲染阶段才暴露。所以写出器一定要配单测，用字节序列锁住行为。
