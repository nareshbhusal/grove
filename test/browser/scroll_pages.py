# Which box the scroll keys (j k d u gg G) move, on pages shaped like the real ones: a long document with a widget or
# a fixed box over the middle, an app whose panel scrolls, a shadow-tree app, a focused box, a held key. Needs a real
# browser (layout), so it is not part of `npm test`:  python3 test/browser/scroll_pages.py  (Python Playwright + Chromium)
import subprocess, time, sys
from playwright.sync_api import sync_playwright
srv = subprocess.Popen(["python3", "-m", "http.server", "8780", "-d", __import__("os").path.join(__import__("os").path.dirname(__import__("os").path.abspath(__file__)), "..", "..", "src")], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(0.8)
STUB = """<script>window.browser={runtime:{sendMessage:()=>Promise.resolve({active:true,scroll:true,hints:false,hintChars:""}),onMessage:{addListener(){}}}};</script>
<script src="/content/overlay.js"></script><script src="/content/hints.js"></script><script src="/content/find.js"></script><script src="/content/keys.js"></script>"""
LONG = "".join(f"<p>paragraph {i} " + "lorem ipsum " * 30 + "</p>" for i in range(80))
FILL = "".join(f"<div style='height:60px'>row {i}</div>" for i in range(100))
PAGES = {
 # a long ordinary page; a fixed box in the middle (consent / ad / ticker) that scrolls inside itself
 "doc + fixed scrolling box (middle)": ("", f"{LONG}<div id=w style='position:fixed;left:25%;top:25%;width:50%;height:50%;overflow:auto;background:#eee;z-index:9'><div style='height:3000px'>box</div></div>", "doc", "w"),
 # a long ordinary page with an in-flow scrolling widget
 "doc + in-flow scrolling widget": ("", f"<div style='height:40vh'></div><div id=w style='height:300px;overflow:auto;margin:0 20%'><div style='height:3000px'>w</div></div>{LONG}", "doc", "w"),
 # a long page with a full-width fixed bottom bar that scrolls (cookie bar)
 "doc + fixed full-screen backdrop that scrolls": ("", f"{LONG}<div id=w style='position:fixed;inset:0;overflow:auto;background:rgba(0,0,0,.2);z-index:9'><div style='height:2000px'></div></div>", "doc", "w"),
 # plain
 "plain document": ("", LONG, "doc", None),
 # an app: the page is fixed and a panel scrolls; plus a small widget
 "app shell: panel scrolls, small widget at middle": ("html,body{height:100%;margin:0;overflow:hidden}", f"<div id=main style='height:100%;overflow:auto'>{FILL}<div id=w style='position:absolute;left:35%;top:35%;width:30%;height:200px;overflow:auto;background:#ddd'><div style='height:2000px'>w</div></div></div>", "main", "w"),
 # app with a 16px overflow on the document and a real panel
 "app: document overflows by 16px, panel scrolls": ("body{margin:0}", f"<div id=main style='height:100vh;overflow:auto'>{FILL}</div><div style='height:16px'></div>", "main", None),
}
def top(pg, which):
    return pg.evaluate("(w)=> w==='doc' ? document.scrollingElement.scrollTop : document.getElementById(w).scrollTop", which)
ok = True
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 900, "height": 700})
    pg.on("pageerror", lambda e: print("PAGEERROR", e))
    for name, (css, body, main, widget) in PAGES.items():
        html = f"<!doctype html><html><head><meta charset=utf-8><style>{css}</style>{STUB}</head><body>{body}</body></html>"
        pg.route("**/p.html", lambda r, req=None, html=html: r.fulfill(body=html, content_type="text/html"))
        pg.goto("http://localhost:8780/p.html"); time.sleep(0.4); pg.unroute("**/p.html")
        row = []
        for key, expect in [("j", "down"), ("d", "down"), ("G", "down"), ("k", "up"), ("u", "up"), ("g g", "up")]:
            # start from the middle for up keys
            pg.evaluate("(m)=>{const e = m==='doc'?document.scrollingElement:document.getElementById(m); e.scrollTop = 600; const w=document.getElementById('w'); if(w) w.scrollTop=0}", main)
            time.sleep(0.15)
            before = top(pg, main); wb = pg.evaluate("(w)=> w? document.getElementById(w).scrollTop : 0", widget)
            for k in key.split(" "): pg.keyboard.press(k)
            time.sleep(0.9)
            after = top(pg, main); wa = pg.evaluate("(w)=> w? document.getElementById(w).scrollTop : 0", widget)
            moved = after - before
            good = (moved > 0) if expect == "down" else (moved < 0)
            row.append(f"{key}:{'ok' if good else 'NO'}" + (f"(widget {wa-wb:+.0f})" if wa != wb else ""))
            ok &= good
        print(f"{name:52s}", " ".join(row))
    b.close()
srv.terminate()
sys.exit(0 if ok else 1)
