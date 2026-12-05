#!/usr/bin/env python3
"""Build offline.html: the converter as one file that works without a network."""
import base64, hashlib, pathlib, re

here = pathlib.Path(__file__).parent

def build():
    page = (here / 'index.html').read_text()
    hashes = []
    for name in ('convert.js', 'app.js'):
        js = (here / name).read_text()
        assert '</script' not in js.lower() and '<!--' not in js, name
        body = '\n' + js
        hashes.append("'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'")
        tag = f'<script src="{name}"></script>'
        assert page.count(tag) == 1, name
        page = page.replace(tag, f'<script>{body}</script>')
    assert page.count("script-src 'self'") == 1
    page = page.replace("script-src 'self'", 'script-src ' + ' '.join(hashes))
    page = re.sub(r'<li><a href="offline\.html".*?</li>\n', '', page)
    # Relative links would be dead in a downloaded copy.
    return re.sub(r'href="(?!https:)([\w.-]+\.html)"', r'href="https://claudelaptop650-ctrl.github.io/bank-csv-converter/\1"', page)

if __name__ == '__main__':
    (here / 'offline.html').write_text(build())
