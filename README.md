# Asa's Blog

白帝（侯晓瑶）的个人技术博客：C++、GIS 与电网图形、算法与工程实践。
线上地址：<https://asaboring.github.io/>

基于 Jekyll 的静态站点，托管在 GitHub Pages（分支 `master` 推送后自动构建）。

## 技术栈

- **站点生成**：Jekyll 3.10（GitHub Pages 默认工具链）、kramdown、Rouge 代码高亮、`jekyll-paginate`、`jekyll-sitemap`、`jekyll-redirect-from`
- **前端**：无框架、原生 JavaScript（`js/app.js`），无 jQuery
- **样式**：Bootstrap 3.4 栅格（`css/bootstrap.min.css`）+ 主题样式（`less/` → `css/hux-blog.min.css`）+ 图标（`css/icons.css` + 内联 SVG，无 Font Awesome）
- **图片**：`img/` 下按文章分目录；头像 / favicon / 文章头图均做过压缩
- **PWA**：`sw.js`（应用外壳预缓存 + 运行时 stale-while-revalidate）+ `pwa/manifest.json`
- **CI**：GitHub Actions（见 `.github/workflows/ci.yml`）

## 目录结构

```
.
├── _config.yml            # 站点配置（url、plugins、exclude、侧栏、分析统计等）
├── _posts/                # 文章：YYYY-MM-DD-slug.md；layout 统一为 post
├── _layouts/              # default / page / post
├── _includes/             # head / footer / nav / search / sns-links / svg-sprite / ads ...
├── index.html             # 首页（分页，每页 10 篇）
├── archive.html           # 归档与标签筛选（前端按 data-tags 过滤）
├── about.html             # 关于（中英双语）
├── 404.html / offline.html
├── feed.xml               # RSS（10 条，摘要）
├── search.json            # 搜索索引（title/subtitle/tags/excerpt/url/date）
├── robots.txt             # 指向 sitemap
├── js/                    # app.js / archive.js / anchor.min.js / simple-jekyll-search / snackbar / sw-registration
├── css/                   # bootstrap.min.css / hux-blog.min.css / icons.css
├── less/                  # 主题样式源码（sidebar / highlight / search / snackbar ...）
├── img/                   # 站点图片与文章配图
├── pwa/                   # manifest.json 与图标
├── .github/               # CI 工作流与检查脚本
├── sw.js                  # Service Worker
└── Gemfile / package.json
```

## 写一篇文章

在 `_posts/` 新建 `YYYY-MM-DD-slug.md`，front matter 必须包含：

```yaml
---
layout: post
title: 标题
date: 2026-12-20 10:00:00.000000000 +08:00
author: "Asa"
header-img: "img/post-bg-alibaba.jpg"
tags:
    - C++
    - GIS
---
```

约定：

- 文件名日期必须与 `date` 一致（URL 由 `date` 决定，不一致会造成 404；CI 会拦）。
- 若修改了旧文日期或 slug，用 `redirect_from:` 保留旧地址（插件 `jekyll-redirect-from`）。
- 代码块请标注语言（```` ```cpp ```` / `sql` / `bash` …），否则 Rouge 不高亮。
- 文章头图使用 `img/post-bg-alibaba.jpg`；分享图（`og:image`）会自动取 `header-img`。

## 本地开发

需要 Ruby + Jekyll（生产环境用 GitHub Pages 自带工具链）：

```bash
bundle install
bundle exec jekyll serve          # http://localhost:4000
```

样式修改（可选，需 Node）：

```bash
npm install
npm run build:css                 # less/hux-blog.less -> css/hux-blog.min.css
npm run watch:css
```

内容与配置检查：

```bash
python .github/scripts/check_content.py      # front matter / 日期 / 配置 / robots
python .github/scripts/check_links.py _site  # 构建后内部链接、sitemap、feed、search.json
```

## 构建与发布

- 推送 `master` 后由 GitHub Pages 自动构建并发布；约 1 分钟生效。
- CI（`.github/workflows/ci.yml`）在两个 job 中运行：
  1. `check_content.py`：文章字段、日期、文件名、`_config.yml` 关键配置、`robots.txt`；
  2. `actions/jekyll-build-pages@v1` 构建 `_site` 后执行 `check_links.py`：内部链接 / 资源 / sitemap / feed / search.json。
- 专题数据：`sitemap.xml` 由插件生成；`search.json` 由 Liquid 模板生成。

## 设计要点

- **布局只有一套文章链路**：所有文章 `layout: post`（目录、评论、上下篇、`article:*`、JSON-LD 都由它提供）。
- **搜索懒加载**：`simple-jekyll-search.min.js` 与 `search.json` 在首次打开搜索框时才请求。
- **广告按需**：AdSense 仅在首页/关于页侧栏、进入视口时加载；文章页不加载。
- **图标**：`_includes/svg-sprite.html` 内置 9 个 symbol（搜索、下拉、RSS、X、微博、知乎、Facebook、GitHub、LinkedIn），`css/icons.css` 提供样式。
- **Service Worker**：预缓存仅 7 项（首页、离线页、3 个 CSS、2 个 JS）；缓存名带版本；只拦截同源 GET。

## 许可

主题基于 [Hux Blog](https://github.com/Huxpro/huxpro.github.io)（Apache-2.0），见 `LICENSE`；站点文章版权归作者所有。
