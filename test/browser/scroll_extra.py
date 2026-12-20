# The same, for the cases that need focus, a held key or a shadow tree. See scroll_pages.py.
import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen(["python3", "-m", "http.server", "8781", "-d", __import__("os").path.join(__import__("os").path.dirname(__import__("os").path.abspath(__file__)), "..", "..", "src")], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
STUB = """<script>window.browser={runtime:{sendMessage:()=>Promise.resolve({active:true,scroll:true,hints:false,hintChars:""}),onMessage:{addListener(){}}}};</script>
<script src="/content/overlay.js"></script><script src="/content/hints.js"></script><script src="/content/find.js"></script><script src="/content/keys.js"></script>"""
LONG = "".join(f"<p>paragraph {i} " + "lorem ipsum " * 30 + "</p>" for i in range(80))
FILL = "".join(f"<div style='height:60px'>row {i}</div>" for i in range(100))
def page(pg, css, body):
    html = f"<!doctype html><html><head><meta charset=utf-8><style>{css}</style>{STUB}</head><body>{body}</body></html>"
    pg.route("**/p.html", lambda r, req=None: r.fulfill(body=html, content_type="text/html"))
    pg.goto("http://localhost:8781/p.html"); time.sleep(0.4); pg.unroute("**/p.html")
ok = True
def check(name, cond):
    global ok; ok &= bool(cond); print(("ok  " if cond else "FAIL"), name)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 900, "height": 700})
    pg.on("pageerror", lambda e: print("PAGEERROR", e))
    W = "<div id=w style='position:fixed;left:25%;top:25%;width:50%;height:50%;overflow:auto;background:#eee;z-index:9'><button id=btn>focus me</button><div style='height:3000px'>box</div></div>"
    page(pg, "", LONG + W)
    pg.evaluate("document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight"); time.sleep(0.3)
    pg.keyboard.press("j"); time.sleep(0.6)
    check("at the end of the page, j does not hop into a widget", pg.evaluate("document.getElementById('w').scrollTop") == 0)
    pg.evaluate("document.scrollingElement.scrollTop = 0"); pg.focus("#btn"); time.sleep(0.2)
    pg.keyboard.press("j"); time.sleep(0.6)
    check("focus inside a box: it is the box that scrolls (as the browser's keys do)", pg.evaluate("document.getElementById('w').scrollTop") > 0 and pg.evaluate("document.scrollingElement.scrollTop") == 0)
    # held key
    page(pg, "", LONG + W)
    pg.keyboard.down("j")
    for _ in range(12): pg.keyboard.down("j"); time.sleep(0.03)
    pg.keyboard.up("j"); time.sleep(0.5)
    check("a held j keeps moving the page", pg.evaluate("document.scrollingElement.scrollTop") > 300 and pg.evaluate("document.getElementById('w').scrollTop") == 0)
    # shadow app
    page(pg, "html,body{height:100%;margin:0;overflow:hidden}", """<div id=host style='height:100%'></div><script>
      const r = document.getElementById('host').attachShadow({mode:'open'});
      r.innerHTML = "<div id=main style='height:100vh;overflow:auto'>" + "%s" + "</div><div id=tiny style='position:fixed;left:40%;top:40%;width:20%;height:120px;overflow:auto'><div style='height:900px'>t</div></div>";
    </script>""".replace("%s", FILL.replace('"', "'")))
    time.sleep(0.3)
    pg.keyboard.press("d"); time.sleep(0.9)
    moved = pg.evaluate("document.getElementById('host').shadowRoot.getElementById('main').scrollTop")
    tiny = pg.evaluate("document.getElementById('host').shadowRoot.getElementById('tiny').scrollTop")
    check("an app whose panel is inside a shadow tree: the panel scrolls, not the small box", moved > 0 and tiny == 0)
    b.close()
srv.terminate(); sys.exit(0 if ok else 1)
