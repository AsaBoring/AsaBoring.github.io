---
layout: post
title: 离群设备过滤：馈线定位范围计算的算法与实现
date: 2026-12-20 10:00:00.000000000 +08:00
author:     "Asa"
header-img: "img/post-bg-alibaba.jpg"
redirect_from:
  - /2026/12/20/smart-ticket-topo/
tags:
    - GIS
    - 算法
    - 电网拓扑
    - C++
---

## 问题：一条馈线的定位范围为什么"框住了半个城市"

图形服务里有个很常用的功能：给一条馈线的标识，返回一个范围让前端飞去定位（`fitBounds`）。范围通常由该馈线所有设备的坐标外接矩形（bbox）得到。逻辑很直白，但上线后经常出现一个现象：**某条馈线定位后，地图缩到几十分之一，范围里还夹着相邻的好几条馈线**。

把设备坐标逐个打出来，原因也很直白：这条馈线上有一两台设备的坐标离群很远——线路主体在某个 2 km 见方的区域内，某台开关的坐标却在 50 km 外。外接矩形被这一个点拉成了 50 km × 50 km，视觉上"框住了半个城市"。

这类坐标错误的来源不少：台账导入时经纬度填错、投影带号混用、本地坐标与经纬度混用、批量变更时漏改了一台设备。数据侧最终要修，但图形服务不能等数据全对才可用，所以需要一个**能在查询时把离群设备挑出来、且不误伤正常设备**的过滤算法。

这篇给出该算法的完整设计与 C++ 实现：为什么不能用均值 + 3σ、局部邻接判据怎么定义、阈值怎么定、范围怎么按"走向"计算，以及可写成单元测试的数值用例。

## 一、先看两种错误解法

### 1. 直接按外接矩形定位（现状）

外接矩形对极端点完全敏感。一个离群点就能把范围放大成千百倍，没有讨论价值。

### 2. "均值 ± 3σ"剔除

直觉做法：对坐标做统计，落在 `均值 ± 3σ` 之外的判为离群。问题在于**均值和标准差本身会被离群点污染**——一个极端值就能把均值拉过去、把 σ 撑大，最后离群点反而落在 3σ 之内，正常点却可能被判离群。这就是统计学里的 **masking / swamping** 效应。

用一组真实量级的数值说明。7 台设备的横坐标（单位：米）：

```text
1000, 1010, 990, 1005, 995, 1000, 50000
```

其中前 6 个集中在 1000 附近（正常设备），最后一个 50000 是坐标错误的设备（偏差 49 km）。

| 统计量 | 计算 | 结果 |
| --- | --- | --- |
| 均值 | 56000 / 7 | 8000 |
| 总体标准差 σ | √(294,000,250 / 7) | ≈ 17146 |
| 3σ 阈值 | 3 × 17146 | ≈ 51438 |
| 离群点偏差 | 50000 − 8000 | 42000 |

离群点的偏差 **42000 < 阈值 51438**，按"均值 ± 3σ"它会被判为正常点——**离群点成功把自己藏了起来**。而均值被它从 1000 拉到了 8000，正常点全部落在下侧之外。

换成基于中位数的稳健统计（下一节）再算一遍：

| 量 | 计算 | 结果 |
| --- | --- | --- |
| 中位数 | 排序后第 4 个 | 1000 |
| 绝对偏差 | 0, 10, 5, 0, 5, 10, 49000 | — |
| MAD（偏差的中位数） | 排序后第 4 个：0,0,5,5,10,10,49000 | 5 |
| 稳健尺度 σ̂ = 1.4826 × MAD | — | ≈ 7.41 |
| 阈值（3σ̂） | — | ≈ 22.2 |
| 离群点偏差 | \|50000 − 1000\| | 49000 ≫ 22.2 → **判为离群** |
| 正常点最大偏差 | 10 | < 22.2 → 保留 |

同一组数据，两种方法结论相反。原因是**中位数的崩溃点（breakdown point）是 50%**：不超过一半的数据被污染，中位数不受影响；而均值的崩溃点是 0，一个异常值就能把它带偏。

### 3. 纯几何聚类

也有人会想用 k-means 或 DBSCAN 按距离聚簇、丢掉小簇。但馈线不是"坐标聚在一起的一坨点"：一条 10 km 的山区线路本身就稀疏散开，两端设备的间距可能几公里；而相邻的两条馈线在城区可能只隔几十米。纯几何聚类会把相邻馈线并进来、把长线路的远端丢出去，两种错都会犯。

**关键判断：馈线是一张拓扑图，设备之间的"连接关系"比"坐标距离"更本质。** 离群设备的特征不是"离中心远"，而是"离它拓扑上的邻居都很远"。这引出下面的局部判据。

## 二、数据模型与坐标预处理

### 输入

- 设备集合 `S`：每台设备有 id、坐标 `(x, y)`、是否存在坐标（部分设备可能无坐标）；
- 拓扑邻接表 `Adj`：`Adj[i]` 为与设备 `i` 有直接连接关系的设备集合（由馈线归属、开关-线路连接关系等得到）。

### 坐标先投影到米制平面

统计距离必须用米，不能直接拿经纬度算：经度 1° 对应的实际距离随纬度收缩（约为 `111.32 km × cos φ`）。对于一条馈线这种小范围（几十公里内）的数据，用等距圆柱近似投影即可：

```text
x = R · cos(φ₀) · (λ − λ₀)
y = R · (φ − φ₀)          （λ、φ 用弧度；R = 6378137 m；φ₀ 取该馈线设备纬度中位数）
```

如果需要和瓦片/墨卡托保持一致，也可以直接投影到 Web 墨卡托再乘 `cos(φ₀)` 还原地面距离。**关键是邻接距离、阈值、硬上限必须统一在同一米制系下**，否则参数无法解释。

## 三、算法设计

### 核心量：局部邻接距离 `l_i`

对每台有坐标的设备 `i`，定义：

```text
l_i = min_{ j ∈ Adj[i] } d(i, j)
```

`d` 为米制平面欧氏距离。取**邻居中的最小距离**而不是中位数或均值，是有意的：

- 用均值/中位数时，一个坏邻居会把正常设备的分数也拉高（链式传播），导致"离群点旁边的正常设备陪绑"；
- 取最小值后，正常设备只要还有一个正常邻居，`l_i` 就仍是正常量级；而坏设备与**所有**邻居都很远，`l_i` 依然极大。

### 阈值：中位数 + MAD 自适应 + 两条护栏

对全部 `l_i` 做稳健统计：

```text
M   = median(l)
MAD = median(|l_i − M|)
σ̂   = 1.4826 × MAD
T   = max( M + k·σ̂ ,  T_min )        k = 3.0，T_min = 50 m
```

单靠统计阈值不够，再加两条护栏：

1. **硬上限 `T_hard = 2000 m`**：`l_i > T_hard` 直接判为错误坐标。现实里配网相邻设备间距极少超过 2 km，这条对"亏数据/错坐标"零容忍；
2. **相对倍率 `R = 3`**：如果设备 `i` 的 `l_i` 大，但它的每个邻居 `j` 也都有差不多大的 `l_j`（`min_{j∈Adj[i]} l_j ≥ l_i / R`），说明这是"一段真实的较长线路"而不是孤立离群点，**不剔除**。

最终判定：

```text
is_outlier(i) = (l_i > T) 且 ( l_i > T_hard  或  l_i > R · min_{j∈Adj[i]} l_j )
```

第二条处理"最长的一段合法跨距"。设想一段 1 km 的骨干线两端各接一台负荷设备、其余边都是 100 m：两端设备的 `l_i = 1000 > T`，但它们互相是邻居、`l` 都是 1000，`min l_j = 1000 ≥ 1000/3`，于是不判离群；而一台坐标飞到 50 km 的开关，它与邻居的 `l` 差距悬殊，直接触发 `T_hard` 并满足倍率条件，被剔除。

### 迭代与保护

- 按"从大到小"每轮标记离群并删除，**最多迭代 3 轮**，直到某轮无新增剔除；删除后再重算其他设备的 `l`（某个设备的唯一坏邻居被删掉后，`l_i` 会变小，所以迭代是有意义的）；
- 若设备无边（孤立点）或所有邻居均无坐标，不参与统计，记为"无法判定"，保留并输出待人工核对清单；
- **最小保留约束**：若剩余设备数小于 `max(2, 30% × 有效设备数)`，认为数据或拓扑异常，放弃过滤并返回原集合 + 告警，避免把整条馈线剔空。

### 无拓扑数据时的退化模式

对于只有坐标、没有邻接关系的设备列表，退化为"全局稳健距离"：

```text
m = (median(x), median(y))
r_i = √((x_i − m_x)² + (y_i − m_y)²)
对 r 序列同样做 median + MAD 判定
```

不再分别对 x、y 做阈值——那会漏掉"两个方向都偏一些、欧氏距离已很大"的对角线离群点。退化模式只用于没有拓扑的场合，有拓扑时一律用局部邻接判据。

## 四、过滤之后：按"走向"计算定位范围

剔除离群设备后，剩下的是线路主体。此时直接取外接矩形仍然偏大：一条从西南到东北的斜向线路，外接矩形的面积可能是线路本身覆盖带的几倍，框里大部分是空白。

需求里写的是"按照设备集群的走向计算范围"。实现用 **主成分方向上的带状包络**：

1. 对保留设备坐标求均值中心 `(m_x, m_y)`，以及协方差 `s_xx, s_yy, s_xy`；
2. 主轴方向角 `θ = 0.5 · atan2(2·s_xy, s_xx − s_yy)`，主方向 `u = (cosθ, sinθ)`，法向 `v = (−sinθ, cosθ)`；
3. 把每个点投影到 `(u, v)`：`p_u = (p − m)·u`，`p_v = (p − m)·v`；
4. 在 `u` 方向取 2%–98% 分位（去掉两端个别边缘点），`v` 方向取全范围，各向外扩 `margin = 100 m`；
5. 四个角点还原回平面坐标 `c = m + u_u·p_u + u_v·p_v`，得到带状四边形；返回其外接矩形（给 `fitBounds`）以及四边形顶点（给精确裁剪）。

```cpp
struct Range { double minx, miny, maxx, maxy; std::vector<Pt> poly; };

Range ComputeStripRange(const std::vector<Pt>& pts, double margin) {
    const size_t n = pts.size();
    double mx = 0, my = 0;
    for (auto& p : pts) { mx += p.x; my += p.y; }
    mx /= n; my /= n;

    double sxx = 0, syy = 0, sxy = 0;
    for (auto& p : pts) {
        double dx = p.x - mx, dy = p.y - my;
        sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    double theta = 0.5 * std::atan2(2.0 * sxy, sxx - syy);
    double ux = std::cos(theta), uy = std::sin(theta);
    double vx = -uy, vy = ux;

    std::vector<double> us, vs;
    for (auto& p : pts) {
        double dx = p.x - mx, dy = p.y - my;
        us.push_back(dx * ux + dy * uy);
        vs.push_back(dx * vx + dy * vy);
    }
    std::sort(us.begin(), us.end());
    std::sort(vs.begin(), vs.end());
    auto quantile = [](const std::vector<double>& v, double q) {
        size_t idx = (size_t)std::floor(q * (v.size() - 1));
        return v[idx];
    };
    double ulo = quantile(us, 0.02) - margin, uhi = quantile(us, 0.98) + margin;
    double vlo = quantile(vs, 0.00) - margin, vhi = quantile(vs, 1.00) + margin;

    Range r{1e300, 1e300, -1e300, -1e300, {}};
    double cu[4] = {ulo, ulo, uhi, uhi}, cv[4] = {vlo, vhi, vhi, vlo};
    for (int i = 0; i < 4; ++i) {
        Pt p{ mx + cu[i] * ux + cv[i] * vx, my + cu[i] * uy + cv[i] * vy };
        r.poly.push_back(p);
        r.minx = std::min(r.minx, p.x); r.maxx = std::max(r.maxx, p.x);
        r.miny = std::min(r.miny, p.y); r.maxy = std::max(r.maxy, p.y);
    }
    return r;
}
```

主轴方向不需要单位化向量之外的正交化——`u` 与 `v` 由同一个 `θ` 得出，天然正交。当点集退化成一条直线时 `s_xx − s_yy` 与 `s_xy` 仍能给出正确方向；`s_xx = s_yy` 且 `s_xy = 0`（各向同性）时 `atan2(0, 0)` 返回 0，退化为水平带，行为可接受。

## 五、实现：过滤主流程

```cpp
struct Device {
    int id;
    Pt  p;                 // 已投影到米制平面
    bool hasCoord;
    std::vector<int> nbr;  // 拓扑邻居（下标）
};

struct FilterResult {
    std::vector<int> keep;      // 保留的设备 id
    std::vector<int> removed;   // 剔除的设备 id
    std::vector<int> review;    // 无法判定的设备 id（孤点/无坐标）
    bool aborted = false;
};

static double Median(std::vector<double> v) {
    if (v.empty()) return 0.0;
    size_t n = v.size(), mid = n / 2;
    std::nth_element(v.begin(), v.begin() + mid, v.end());
    double hi = v[mid];
    if (n % 2) return hi;
    double lo = *std::max_element(v.begin(), v.begin() + mid);
    return 0.5 * (lo + hi);
}

FilterResult FilterOutliers(std::vector<Device>& devs,
                            double k = 3.0, double tMin = 50.0,
                            double tHard = 2000.0, double ratio = 3.0,
                            int maxIter = 3) {
    const int n = (int)devs.size();
    std::vector<uint8_t> alive(n, 1), bad(n, 0);
    int activeCnt = 0;
    for (auto& d : devs) if (d.hasCoord) ++activeCnt;

    for (int it = 0; it < maxIter; ++it) {
        // 1) 每台存活设备：l_i = 邻居中最小距离
        std::vector<double> l(n, -1.0);
        std::vector<double> all, allMinNbr;
        for (int i = 0; i < n; ++i) {
            if (!alive[i] || !devs[i].hasCoord) continue;
            double best = 1e300, nbrMin = 1e300;
            for (int j : devs[i].nbr) {
                if (!alive[j] || !devs[j].hasCoord) continue;
                double d = std::hypot(devs[i].p.x - devs[j].p.x, devs[i].p.y - devs[j].p.y);
                best = std::min(best, d);
                if (l[j] >= 0) nbrMin = std::min(nbrMin, l[j]);   // 上一轮/上一台已算出的 l_j
            }
            if (best < 1e299) { l[i] = best; all.push_back(best); }
        }
        if (all.size() < 4) break;                                  // 样本太少，不做统计
        double med = Median(all);
        std::vector<double> dev;
        dev.reserve(all.size());
        for (double x : all) dev.push_back(std::fabs(x - med));
        double mad = Median(dev);
        double T = std::max(med + k * 1.4826 * mad, tMin);

        // 2) 判定（注意倍率条件依赖邻居的 l，需在 l 算完后统一做）
        int newly = 0;
        std::vector<int> cand;
        for (int i = 0; i < n; ++i) if (l[i] >= 0 && l[i] > T) cand.push_back(i);
        for (int i : cand) {
            double lminNbr = 1e300;
            bool hasNbr = false;
            for (int j : devs[i].nbr) {
                if (l[j] >= 0) { lminNbr = std::min(lminNbr, l[j]); hasNbr = true; }
            }
            bool byHard = l[i] > tHard;
            bool byRatio = hasNbr && (l[i] > ratio * lminNbr);
            if (byHard || byRatio) { bad[i] = 1; alive[i] = 0; ++newly; }
        }
        if (!newly) break;
    }

    FilterResult res;
    int kept = 0;
    for (int i = 0; i < n; ++i) {
        if (!devs[i].hasCoord) { res.review.push_back(devs[i].id); continue; }
        if (bad[i]) res.removed.push_back(devs[i].id);
        else { res.keep.push_back(devs[i].id); ++kept; }
    }
    // 3) 保护：剔除后剩余过少则整体放弃
    if (activeCnt > 0 && kept < std::max(2, (int)(0.3 * activeCnt))) {
        res.aborted = true;
        res.keep.clear(); res.removed.clear();
        for (auto& d : devs) if (d.hasCoord) res.keep.push_back(d.id);
    }
    return res;
}
```

上面这段代码里有两点实现细节值得说明：

1. **`l_j` 的缓存**：第一遍循环里 `l[j]` 可能还没算出来（取决于遍历顺序），所以倍率条件放到第二遍统一判断，否则结果会随设备顺序变化——这类"顺序相关 bug"在并发下极难复现，必须一开始就避免；
2. **`T = max(M + k·σ̂, T_min)`** 中的 `T_min` 防止簇内所有设备紧贴（`MAD = 0`）时阈值退化成 `M` 本身，把一个 20 米的正常误差误杀。

## 六、复杂度与性能

设设备数为 `n`、拓扑边数为 `m`（邻接表总长度 `2m`）：

| 步骤 | 复杂度 | 说明 |
| --- | --- | --- |
| 坐标投影 | O(n) | 逐点三角函数 |
| 每轮 `l_i` 计算 | O(n + m) | 每个邻接表项访问一次 |
| 中位数 / MAD | O(n) ~ O(n log n) | `nth_element` 平均线性 |
| 迭代（≤3 轮） | O(n + m) | 通常第一轮后即收敛 |
| 带状范围 | O(n log n) | 两次排序 |
| 合计 | 约 O(n log n) | 单条馈线 n 在 10²~10³ 量级，耗时可忽略 |

内存上只需 `l`、`alive/bad` 位标记与两份待排序向量，无图遍历队列的额外开销。与"每次定位都翻一遍设备库"相比，这个算法只做常数次线性扫描，工程上完全可以放在请求路径里同步执行。

## 七、测试用例（可直接写成单测）

| 用例 | 输入要点 | 预期 |
| --- | --- | --- |
| 正常长馈线 | 20 台链式连接，相邻 200 m，全长约 4 km | 全部保留（相对倍率保护生效） |
| 单点离群 | 上述基础上某台末端设备坐标改为 +50 km | 仅该设备剔除；邻居 `l` 仍正常 |
| 长跨距合法段 | 两端设备相距 1 km、其余 100 m，拓扑相连 | 全部保留（两端 `l` 相同，不满足倍率条件） |
| 坐标飘到 (0,0) | 一台设备经纬度被写成空值 0 | 触发 `l_i > T_hard`，剔除 |
| 两个相邻设备同时偏 | 一对相连设备同时偏移 3 km | 至少一台被 `T_hard` 剔除；另一台在下一轮 `l` 回落后被剔除 |
| 孤立设备（无邻接） | 坐标正常但无拓扑边 | 进 review 清单，不剔除 |
| 保护阈值 | 90% 设备被标离群 | `aborted = true`，返回原集合并告警 |

"长跨距合法段"是整个设计的把关用例：很多朴素实现会把它误判成离群，导致线路末端设备被剪掉、定位范围偏小。

## 八、输出物与工程落点

算法不是"悄悄把设备删掉"，而是产出三类结果，分别对应不同消费方：

| 输出 | 去向 |
| --- | --- |
| `keep` 设备集合 | 前端定位范围计算（带状包络 + bbox） |
| `removed` 设备 id + 离群分数 `l_i` | 数据治理清单，按设备导出，供台账修正参考 |
| `review` 无坐标/孤立设备 | 人工核对清单；这些设备不参与过滤统计 |
| `aborted` 告警 | 说明拓扑或坐标数据有系统性问题，需人工介入 |

线上使用时我们把它挂在"馈线定位范围"的接口里：先取该馈线设备与邻接表 → 投影 → 过滤 → 用 `keep` 算带状包络 → 返回 bbox 与顶点。同时在返回里带上 `removedCount`，前端可在调试模式下提示"有 N 台设备因坐标异常未纳入范围"。

## 九、局限与后续

- **参数有场景依赖**：`T_hard`、`T_min`、倍率 `R` 是按中压配网的量级取的，换到高压输网（相邻杆塔间距数百米到公里级）需要重新标定，建议做成馈线级别/电压等级的配置项；
- **拓扑依赖**：局部判据依赖准确的邻接表。若拓扑关系本身缺失（如某些台区），只能退化到全局稳健距离，准确率会下降；
- **只能发现，不能修复**：坐标错误的设备被剔除后，若线路在该设备处形成断点，展示上会有缺口——这是数据问题，算法不做坐标插值/纠偏；
- **半结构化异常**：坐标只偏了几十米、刚好混在正常间距里的设备，从几何上不可判别，需要在数据侧做拓扑-几何一致性核查。

## 小结

整件事的关键转折是把问题从"离中心很远"重述为"**离拓扑邻居都很远**"：前者会把长线路的远端和相邻馈线全卷进来，后者恰恰是坐标错误的本质特征。落地成代码就是三步：局部邻接最小距离 `l_i` + 中位数/MAD 自适应阈值 + 硬上限与相对倍率两条护栏；出结果后再用主轴方向的带状包络算定位范围。算法复杂度 O(n log n)，参数不超过五个，且每个参数都有明确的物理含义和对应测试用例。
