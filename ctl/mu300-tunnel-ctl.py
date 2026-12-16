#!/usr/bin/python3
"""Tiny loopback endpoint: the portal calls it through the tunnel to ask for an immediate sync.
A raw socket HTTP server is used because the minimal Python build has no idna codec, which
http.server pulls in via socket.getfqdn()."""
import socket
import subprocess

PORT = 13401


def main():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", PORT))
    srv.listen(16)
    while True:
        conn, _ = srv.accept()
        try:
            data = conn.recv(2048)
            if data.startswith(b"GET /sync"):
                subprocess.Popen(["/opt/mu300/bin/mu300-tunnel", "sync"],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                body = b'{"ok":1}'
                head = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n" % len(body)
                conn.sendall(head + body)
            else:
                conn.sendall(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        except OSError:
            pass
        finally:
            conn.close()


if __name__ == "__main__":
    main()
