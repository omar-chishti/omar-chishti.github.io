"""Local preview server that tells the browser never to cache.

Usage: python3 tools/preview.py [port]
Safari keeps modules from a plain http.server across reloads, so an edit can look as if it did nothing.
"""

import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args: object) -> None:
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8417
    root = Path(__file__).resolve().parent.parent
    ThreadingHTTPServer(("0.0.0.0", port), partial(Handler, directory=str(root))).serve_forever()
