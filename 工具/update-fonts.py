#!/usr/bin/env python3
"""重新生成字体。只包含界面用到的字，所以改了界面文字后要再运行一次：python3 工具/update-fonts.py"""
import base64, pathlib, re, urllib.parse, urllib.request

root = pathlib.Path(__file__).resolve().parent.parent / 'public'
html = (root / 'index.html').read_text(encoding='utf-8')
# 注释里的字不会显示，去掉；字太多时字体服务会不按这些字裁剪
shown = re.sub(r'/\* .*?\*/|<!--.*?-->', '', re.sub(r'base64,[A-Za-z0-9+/=]+', '', html), flags=re.S)
ascii_ = ''.join(map(chr, range(32, 127)))
cjk = ''.join(sorted(set(re.findall(r'[\u00a5\u00b7\u2010-\u2027\u2212\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]', shown))))
UA = {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'}

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()

for family, name, text in [('ZCOOL KuaiLe', 'zcool-kuaile', ascii_ + cjk), ('Fredoka:wght@500..600', 'fredoka', ascii_ + '¥−€£₩฿₫₱₹₺₽≈')]:
    css = get('https://fonts.googleapis.com/css2?' + urllib.parse.urlencode({'family': family, 'text': text})).decode()
    urls = re.findall(r'url\((https://fonts\.gstatic\.com/[^)]+)\)', css)
    assert len(urls) == 1, css
    data = get(urls[0])
    assert data[:4] == b'wOF2', '不是 woff2 字体'
    (root / 'fonts' / f'{name}.woff2').write_bytes(data)
    # 字体直接嵌进网页，双击打开 index.html 时也能显示
    page = (root / 'index.html').read_text(encoding='utf-8')
    page, n = re.subn(r'(font-family:"' + family.split(':')[0] + r'";src:url\()[^)]+', lambda m: m[1] + 'data:font/woff2;base64,' + base64.b64encode(data).decode(), page)
    assert n == 1
    (root / 'index.html').write_text(page, encoding='utf-8')
    print(name, len(data) // 1024, 'KB')
