#!/usr/bin/env python3
"""Serve the Xert Training Dashboard on localhost.

Serves index.html at / and at /callback (the Xert OAuth redirect),
so the sign-in flow works with no install. Python 3 standard library only.

Usage:
    python3 serve.py [port]     # default 8000
Then open http://localhost:8000 and click Connect to Xert.
"""
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        # Xert sends the browser back to /callback after sign-in.
        # Serve the app there too, so it can complete the sign-in.
        if urlparse(self.path).path in ("/callback", "/callback/"):
            self.path = "/index.html"
        return super().do_GET()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as httpd:
        print("Xert Training Dashboard at http://localhost:%d" % PORT)
        print("Open that address, then click Connect to Xert.")
        httpd.serve_forever()
