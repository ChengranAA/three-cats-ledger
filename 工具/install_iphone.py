"""从这台 Mac 把记账本装到同一 Wi-Fi 下的 iPhone，不经过任何外部网站。

http://<本机名>.local:8080   只提供安装引导和证书
https://<本机名>.local:8443  记账本（离线和加密功能要求 HTTPS）
"""
import http.server, pathlib, shutil, socket, ssl, subprocess, sys, tempfile, threading, time

ROOT = pathlib.Path(__file__).resolve().parent.parent  # 项目文件夹
PUBLIC, STORE = ROOT / 'public', ROOT / '.https'
HTTP, HTTPS = 8080, 8443
CA, CERT, KEY, HOST = (STORE / n for n in ('ca.crt', 'server.crt', 'server.key', 'host.txt'))


def openssl(*args):
    return subprocess.run(['/usr/bin/openssl', *map(str, args)], capture_output=True, text=True)


def make_certs(host):
    """临时根证书只签这一个本机名，签完就丢弃它的私钥，之后谁也不能再用它签别的网站。"""
    shutil.rmtree(STORE, ignore_errors=True)
    STORE.mkdir(mode=0o700)

    def run(*args):
        r = openssl(*args)
        if r.returncode:
            shutil.rmtree(STORE, ignore_errors=True)
            sys.exit('生成证书失败：\n' + r.stderr)

    with tempfile.TemporaryDirectory() as d:
        tmp = pathlib.Path(d)
        cnf = tmp / 'c.cnf'
        cnf.write_text(f'''[req]
distinguished_name=dn
prompt=no
[dn]
CN=Three Cats Ledger
[ca]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign
subjectKeyIdentifier=hash
nameConstraints=critical,permitted;DNS:{host},excluded;IP:0.0.0.0/0.0.0.0,excluded;IP:::/::
[leaf]
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:{host}
''')
        run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', 820, '-config', cnf,
            '-extensions', 'ca', '-keyout', tmp / 'ca.key', '-out', CA)
        run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-config', cnf,
            '-subj', f'/CN={host}', '-keyout', KEY, '-out', tmp / 's.csr')
        run('x509', '-req', '-sha256', '-days', 820, '-in', tmp / 's.csr', '-CA', CA, '-CAkey', tmp / 'ca.key',
            '-set_serial', int(time.time()), '-extfile', cnf, '-extensions', 'leaf', '-out', CERT)
    KEY.chmod(0o600)
    HOST.write_text(host)


def guide(host):
    return f'''<!DOCTYPE html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>安装三只猫记账本</title><style>body{{margin:0;background:#eaf5ea;color:#2d3b45;font:17px/1.6 "PingFang SC",sans-serif}}main{{max-width:520px;margin:auto;padding:28px 20px 60px}}
img{{width:96px;border-radius:22px}}h1{{font-size:28px;line-height:1.2;margin:12px 0}}li{{margin:0 0 20px}}ol{{padding-left:24px}}a{{display:inline-block;margin-top:8px;padding:11px 20px;border-radius:22px;background:#d9482b;color:#fff;text-decoration:none;font-weight:600}}</style>
<main><img src="/icon.png" alt=""><h1>把三只猫装到 iPhone</h1><p>请用 Safari 打开这个页面，按顺序做完 5 步。</p><ol>
<li>下载证书，弹出提示时点“允许”。<br><a href="/ca.crt">下载证书</a></li>
<li>打开“设置”，点顶部的“已下载描述文件”，再点“安装”。</li>
<li>到“设置 → 通用 → 关于本机 → 证书信任设置”，打开 <b>Three Cats Ledger</b> 的开关。</li>
<li>打开记账本，点分享按钮，再点“添加到主屏幕”。<br><a href="https://{host}:{HTTPS}/">打开记账本</a></li>
<li><b>从主屏幕图标打开一次</b>，点右上角的橘猫齿轮，等出现“断网也能用”。看到后就装好了，Mac 上的安装工具可以关掉。</li></ol>
<p>这张证书只对 {host} 有效，不能用来冒充别的网站。</p></main></html>'''.encode()


class App(http.server.SimpleHTTPRequestHandler):
    timeout = 30

    def __init__(self, *a):
        super().__init__(*a, directory=str(PUBLIC))

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)

    def log_message(self, *a):
        pass


class Guide(http.server.BaseHTTPRequestHandler):
    timeout = 30

    def do_GET(self):
        files = {'/': ('text/html; charset=utf-8', lambda: guide(HOST.read_text())),
                 '/ca.crt': ('application/x-x509-ca-cert', CA.read_bytes),
                 '/icon.png': ('image/png', (PUBLIC / 'icon-192.png').read_bytes)}
        if self.path not in files:
            return self.send_error(404)
        kind, read = files[self.path]
        body = read()
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        if self.path == '/ca.crt':
            print('  iPhone 已下载证书', flush=True)

    def log_message(self, *a):
        pass


class Server(http.server.ThreadingHTTPServer):
    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], OSError):  # 手机断开连接、还没信任证书都属正常
            super().handle_error(request, client_address)


def main():
    name = subprocess.run(['scutil', '--get', 'LocalHostName'], capture_output=True, text=True).stdout.strip()
    if not name:
        sys.exit('读不到本机名，请到“系统设置 → 通用 → 共享”里设置“本地主机名”')
    host = name.lower() + '.local'
    ready = all(p.exists() for p in (CA, CERT, KEY, HOST))
    if ready and HOST.read_text() != host:
        print(f'注意：Mac 的本机名从 {HOST.read_text()} 变成了 {host}，网址也变了，要重新安装。\n'
              '请先确认 iPhone 上的账已经备份到云端，或导出了文件。')
        if input('继续并生成新证书？输入 y：').strip().lower() != 'y':
            return
        ready = False
    if ready and openssl('x509', '-checkend', 604800, '-noout', '-in', CERT).returncode:
        print('证书快到期了，已换新的，iPhone 上要重新安装并信任一次。账单不受影响。')
        ready = False
    if not ready:
        make_certs(host)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(CERT, KEY)
    try:
        web, app = Server(('::', HTTP), Guide), Server(('::', HTTPS), App)
    except OSError as e:
        sys.exit(f'端口 {HTTP} 或 {HTTPS} 被占用，可能安装工具已经开着了（{e}）')
    app.socket = ctx.wrap_socket(app.socket, server_side=True, do_handshake_on_connect=False)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    print(f'''
三只猫安装工具已启动

  iPhone 连上和 Mac 相同的 Wi-Fi，用 Safari 打开：

      http://{host}:{HTTP}

  如果 Mac 询问是否允许接受网络连接，请点“允许”。
  装好后按 Control+C 停止。
''', flush=True)
    try:
        app.serve_forever()
    except KeyboardInterrupt:
        print('\n已停止')


if __name__ == '__main__':
    main()
