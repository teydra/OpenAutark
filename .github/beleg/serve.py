"""Answers github.com for the emulator app: the update feed and the offered APK, nothing else.
Usage: serve.py <workdir with feed.json, new.apk, cert/> <logfile>"""
import http.server
import pathlib
import ssl
import sys
import time

work = pathlib.Path(sys.argv[1])
logfile = sys.argv[2]
FEED = '/teydra/OpenAutark/releases/latest/download/latest-android.json'


def log(text):
    with open(logfile, 'a') as f:
        f.write(f"{time.strftime('%H:%M:%S', time.gmtime())}Z {text}\n")


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        host = (self.headers.get('host') or '').split(':')[0]
        body, kind = None, 'text/plain'
        if host == 'github.com' and self.path == FEED:
            body, kind = (work / 'feed.json').read_bytes(), 'application/json'
        elif host == 'github.com' and self.path.startswith('/teydra/OpenAutark/releases/download/') and self.path.endswith('/autark-android.apk'):
            body, kind = (work / 'new.apk').read_bytes(), 'application/vnd.android.package-archive'
        status = 200 if body is not None else 404
        body = body if body is not None else b'not here'
        self.send_response(status)
        self.send_header('content-type', kind)
        self.send_header('content-length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)
        log(f'{self.command} {host}{self.path} -> {status}, {len(body)} B')

    def log_message(self, *args):
        pass


context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(work / 'cert' / 'server.crt', work / 'cert' / 'server.key')
server = http.server.ThreadingHTTPServer(('127.0.0.1', 8443), Handler)
server.socket = context.wrap_socket(server.socket, server_side=True)
log('listening on 127.0.0.1:8443')
server.serve_forever()
