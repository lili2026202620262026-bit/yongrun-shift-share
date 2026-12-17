"""仅用于演练。默认仅本机，临时库随进程退出回收。"""
import argparse
import ipaddress
import json
import mimetypes
import socket
import tempfile
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from api import init, request

ROOT = Path(__file__).resolve().parent.parent / "web"


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body, mime="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", mime+"; charset=utf-8")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlsplit(self.path).path
        if url == "/health":
            return self.reply(200,b'{"ok":true}')
        p = (ROOT / (url.lstrip("/") or "index.html")).resolve()
        if not p.is_relative_to(ROOT) or p.suffix not in (".js",".html",".css",".svg") or not p.is_file():
            return self.reply(404,b"{}")
        self.reply(200,p.read_bytes(),{".js":"text/javascript",".svg":"image/svg+xml"}.get(
            p.suffix,mimetypes.guess_type(p.name)[0] or "text/plain"))

    def do_POST(self):
        if self.path != "/api" or self.headers.get_content_type() != "application/json":
            return self.reply(400,b"{}")
        host = self.headers.get("Host")
        if self.headers.get('Origin') not in (None, 'http://'+str(host)):
            return self.reply(403,b"{}")
        try:
            n = int(self.headers.get("Content-Length","0"))
            if n<1 or n>300000:
                return self.reply(413,b"{}")
            payload = request(self.server.db,self.rfile.read(n).decode())
        except Exception:
            return self.reply(500,json.dumps(dict(ok=False,error="服务暂时不可用，请刷新重试")).encode())
        self.reply(200,payload.encode())

    def log_message(self,*args):
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=8877)
    parser.add_argument("--db",type=Path,help="可选，指定独立的持久演示库")
    parser.add_argument("--open",action="store_true")
    parser.add_argument("--lan",action="store_true",help="仅供可信局域网，允许同网设备使用模拟身份")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="yr-demo-") as tmp:
        with ThreadingHTTPServer(("0.0.0.0" if args.lan else "127.0.0.1",args.port),Handler) as http:
            http.db = str(args.db or (Path(tmp)/"demo.db"))
            init(http.db)
            url=f"http://127.0.0.1:{http.server_port}/"
            print("永润智配 · 用工调度演练  "+url,flush=True)
            if args.lan:
                for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
                    if ipaddress.ip_address(ip).is_private and not ip.startswith('127.'):
                        print(f"同网演示  http://{ip}:{http.server_port}/")
            print("仅限合成数据 · 按 Ctrl+C 结束",flush=True)
            if args.open:
                webbrowser.open(url)
            try:
                http.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__=="__main__":
    main()
