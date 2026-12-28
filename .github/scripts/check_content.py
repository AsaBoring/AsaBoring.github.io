#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""内容与配置静态检查（CI 与本地均可运行）。

检查项：
  1. _posts/*.md 的 front matter：layout=post、title/date/author/tags 齐备
  2. 文件名日期与 front matter date 一致（URL 由 date 决定，不一致会造成 404）
  3. header-img 指向的图片存在
  4. _config.yml 关键配置：url 无尾斜杠、plugins 含 jekyll-paginate/jekyll-sitemap、exclude 覆盖构建文件
  5. robots.txt 存在且声明 sitemap
退出码非 0 表示有错误。
"""
import glob
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
errors, warnings = [], []


def read(rel):
    return open(os.path.join(ROOT, rel), encoding="utf-8").read()


def parse_front_matter(text):
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n", text, re.S)
    if not m:
        return None
    fm, tags, in_tags = {}, [], False
    for line in m.group(1).split("\n"):
        if line.startswith("tags:"):
            in_tags = True
            continue
        if in_tags:
            if line.startswith("    - "):
                tags.append(line[6:].strip())
                continue
            in_tags = False
        if ":" in line and not line.startswith(" ") and not line.startswith("\t"):
            k, v = line.split(":", 1)
            fm[k.strip()] = v.strip().strip('"').strip("'")
    fm["tags"] = tags
    return fm


def check_posts():
    posts = sorted(glob.glob(os.path.join(ROOT, "_posts", "*.md")))
    if not posts:
        errors.append("_posts 为空")
        return 0
    for path in posts:
        name = os.path.basename(path)
        m = re.match(r"^(\d{4})-(\d{2})-(\d{2})-(.+)\.md$", name)
        if not m:
            errors.append("%s: 文件名应为 YYYY-MM-DD-slug.md" % name)
            continue
        file_date = "%s-%s-%s" % (m.group(1), m.group(2), m.group(3))
        fm = parse_front_matter(open(path, encoding="utf-8").read())
        if fm is None:
            errors.append("%s: 缺少 front matter" % name)
            continue
        if fm.get("layout") != "post":
            errors.append("%s: layout 应为 post（当前 %r）" % (name, fm.get("layout")))
        if not fm.get("title"):
            errors.append("%s: 缺少 title" % name)
        if not fm.get("author"):
            errors.append("%s: 缺少 author" % name)
        if not fm.get("date"):
            errors.append("%s: 缺少 date" % name)
        elif fm["date"][:10] != file_date:
            errors.append("%s: date %s 与文件名日期 %s 不一致（URL 会按 date 生成）" % (name, fm["date"][:10], file_date))
        if not fm.get("tags"):
            errors.append("%s: tags 为空" % name)
        for t in fm.get("tags", []):
            if t != t.strip() or len(t) > 24 or (t.endswith("++") and t != "C++"):
                warnings.append("%s: 可疑标签 %r（疑似笔误）" % (name, t))
        himg = fm.get("header-img")
        if himg and not os.path.exists(os.path.join(ROOT, himg.lstrip("/"))):
            errors.append("%s: header-img 不存在: %s" % (name, himg))
    return len(posts)


def check_config():
    cfg = read("_config.yml")
    m = re.search(r'^url:\s*["\']?([^"\'\s#]+)', cfg, re.M)
    if not m:
        errors.append("_config.yml: 缺少 url")
    elif m.group(1).endswith("/"):
        errors.append("_config.yml: url 末尾不要带斜杠（会造成 canonical/feed 双斜杠）")
    pm = re.search(r"^plugins:\s*\[([^\]]*)\]", cfg, re.M)
    plugins = [p.strip() for p in (pm.group(1).split(",") if pm else [])]
    for need in ("jekyll-paginate", "jekyll-sitemap"):
        if need not in plugins:
            errors.append("_config.yml: plugins 缺少 %s" % need)
    em = re.search(r"^exclude:\s*\[([^\]]*)\]", cfg, re.M)
    excludes = [p.strip().strip('"\'') for p in (em.group(1).split(",") if em else [])]
    for need in ("package-lock.json", "Rakefile", "Gemfile"):
        if need not in excludes:
            errors.append("_config.yml: exclude 缺少 %s（构建文件会被公开访问）" % need)
    if re.search(r"^future:\s*true", cfg, re.M):
        warnings.append("_config.yml: future: true 会让未来日期的文章立即发布，注意提交草稿风险")


def check_robots():
    p = os.path.join(ROOT, "robots.txt")
    if not os.path.exists(p):
        errors.append("缺少 robots.txt")
        return
    t = open(p, encoding="utf-8").read()
    if "sitemap.xml" not in t.lower():
        errors.append("robots.txt: 未声明 Sitemap")
    for f in ("offline.html", "404.html"):
        if f not in t and f == "offline.html":
            warnings.append("robots.txt: 未 Disallow /%s" % f)


def main():
    n = check_posts()
    check_config()
    check_robots()
    for w in warnings:
        print("WARN  " + w)
    for e in errors:
        print("ERROR " + e)
    print("checked %d posts, %d error(s), %d warning(s)" % (n, len(errors), len(warnings)))
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
