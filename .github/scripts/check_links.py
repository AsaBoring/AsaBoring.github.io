#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""对构建产物 _site 做内部链接 / 资源 / SEO 产物的冒烟检查（CI 用）。

用法：python .github/scripts/check_links.py _site
"""
import json
import os
import posixpath
import re
import sys
from urllib.parse import unquote, urlsplit

SKIP_PREFIX = ("http://", "https://", "//", "mailto:", "tel:", "javascript:", "data:", "#", "")
ATTR_RE = re.compile(r"""(?:href|src)\s*=\s*["']([^"']+)["']""", re.I)


def strip_non_markup(html):
    html = re.sub(r"<!--.*?-->", "", html, flags=re.S)
    html = re.sub(r"<script\b[^>]*>.*?</script>", "", html, flags=re.S | re.I)
    html = re.sub(r"<style\b[^>]*>.*?</style>", "", html, flags=re.S | re.I)
    return html


def page_url(rel):
    rel = rel.replace("\\", "/")
    if rel.endswith("index.html"):
        d = rel[: -len("index.html")]
        return "/" + d if d else "/"
    return "/" + rel


def target_candidates(url_path):
    rel = url_path.lstrip("/")
    cands = []
    if rel == "":
        cands.append("index.html")
    else:
        cands.append(rel)
        if not rel.endswith("/"):
            cands.append(rel + "/index.html")
            cands.append(rel + ".html")
        else:
            cands.append(rel + "index.html")
    return cands


def main():
    site = sys.argv[1] if len(sys.argv) > 1 else "_site"
    if not os.path.isdir(site):
        print("ERROR site dir not found:", site)
        sys.exit(1)

    errors, checked = [], 0
    html_files = []
    for root, _, files in os.walk(site):
        for f in files:
            if f.endswith(".html"):
                html_files.append(os.path.relpath(os.path.join(root, f), site).replace("\\", "/"))

    for rel in sorted(html_files):
        url = page_url(rel)
        base_dir = url if url.endswith("/") else posixpath.dirname(url) + "/"
        html = strip_non_markup(open(os.path.join(site, rel), encoding="utf-8", errors="ignore").read())
        for val in ATTR_RE.findall(html):
            val = val.strip()
            if val.startswith(SKIP_PREFIX) or "{" in val or "}" in val:
                continue
            parts = urlsplit(val)
            path = unquote(parts.path or "")
            if not path:
                continue
            if path.startswith("/"):
                target = path
            else:
                target = posixpath.normpath(posixpath.join(base_dir, path))
                if not target.startswith("/"):
                    target = "/" + target
            checked += 1
            if not any(os.path.exists(os.path.join(site, c.lstrip("/"))) for c in target_candidates(target)):
                errors.append("%s -> %s" % (url, val))

    # SEO / 产物检查
    def need(relpath):
        p = os.path.join(site, relpath.lstrip("/"))
        if not os.path.exists(p):
            errors.append("缺少产物: %s" % relpath)
            return None
        return p

    sm = need("/sitemap.xml")
    sj = need("/search.json")
    feed = need("/feed.xml")
    need("/robots.txt")
    need("/offline.html")
    need("/sw.js")
    need("/favicon.ico")
    need("/css/icons.css")
    need("/js/app.js")

    posts = 0
    if sj:
        try:
            data = json.load(open(sj, encoding="utf-8"))
            posts = len(data)
            if posts < 1:
                errors.append("search.json 无文章")
            for item in data[:1]:
                for k in ("title", "url", "tags", "excerpt", "date"):
                    if k not in item:
                        errors.append("search.json 缺少字段 %s" % k)
        except Exception as e:
            errors.append("search.json 解析失败: %s" % e)

    if sm:
        locs = re.findall(r"<loc>([^<]+)</loc>", open(sm, encoding="utf-8").read())
        if len(locs) < posts:
            errors.append("sitemap URL 数 %d 少于文章数 %d" % (len(locs), posts))
        if any("offline.html" in u for u in locs):
            errors.append("sitemap 不应包含 offline.html")

    if feed:
        t = open(feed, encoding="utf-8").read()
        if "<rss" not in t:
            errors.append("feed.xml 不是 RSS")
        if "//feed.xml" in t or "github.io//" in t:
            errors.append("feed.xml 含双斜杠链接")

    for rel in ("index.html",):
        p = os.path.join(site, rel)
        if os.path.exists(p):
            h = open(p, encoding="utf-8", errors="ignore").read()
            m = re.search(r'<link rel="canonical" href="([^"]+)"', h)
            if not m:
                errors.append("首页缺少 canonical")
            elif "github.io//" in m.group(1):
                errors.append("首页 canonical 双斜杠: " + m.group(1))
            if '<html lang="zh-CN">' not in h:
                errors.append("首页 html lang 不是 zh-CN")
            for need_tag in ("og:image", "twitter:card", "application/rss+xml"):
                if need_tag not in h:
                    errors.append("首页缺少 %s" % need_tag)

    for e in errors[:40]:
        print("ERROR " + e)
    if len(errors) > 40:
        print("... 另有 %d 条错误" % (len(errors) - 40))
    print("checked %d html pages, %d internal refs, %d post(s), %d error(s)" % (len(html_files), checked, posts, len(errors)))
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
