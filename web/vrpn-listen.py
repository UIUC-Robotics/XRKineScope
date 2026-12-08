import base64
import select
import socket
import struct
import sys
import time

# 24 bytes. Motive reads the log-mode digit at index 18, two spaces after the version.
# One space leaves a NUL there, and Motive closes the socket before any pose.
COOKIE = b"vrpn: ver. 07.39  0" + bytes(5)
POS_HEADER = 24


def recvn(sock, count):
    buf = bytearray()
    while len(buf) < count:
        chunk = sock.recv(count - len(buf))
        if not chunk:
            raise ConnectionError("closed")
        buf += chunk
    return bytes(buf)


def pack(sender, kind, payload):
    pad = (8 - (len(payload) % 8)) % 8
    declared = POS_HEADER + len(payload)
    header = struct.pack("!IIIIII", declared, 0, 0, sender & 0xFFFFFFFF, kind & 0xFFFFFFFF, 0)
    return header + payload + bytes(pad)


def take_one(buf):
    if len(buf) < POS_HEADER:
        return None, buf
    declared = int.from_bytes(buf[0:4], "big")
    if declared < POS_HEADER or declared > 1_000_000:
        raise RuntimeError("bad length")
    payload = declared - POS_HEADER
    need = POS_HEADER + payload + (8 - payload % 8) % 8
    if len(buf) < need:
        return None, buf
    return bytes(buf[:need]), buf[need:]


def emit(message):
    sys.stdout.buffer.write(base64.b64encode(message) + b"\n")
    sys.stdout.buffer.flush()


def run(host, port):
    tcp = socket.create_connection((host, port), 5)
    tcp.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    cookie = recvn(tcp, 24)
    if not (cookie.startswith(b"vrpn: ver. 07.") or cookie.startswith(b"vrpn:ver.07.")):
        raise RuntimeError(f"bad cookie {cookie[:16]!r}")
    tcp.sendall(COOKIE)
    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    udp.bind(("0.0.0.0", 0))
    udp_port = udp.getsockname()[1]
    ip = tcp.getsockname()[0].encode() + b"\0"
    tcp.sendall(pack(udp_port, -3, ip))
    print(f"connected {host}:{port}", file=sys.stderr, flush=True)
    pending = bytearray()
    try:
        while True:
            readable, _, _ = select.select([tcp, udp], [], [], 1)
            for sock in readable:
                if sock is udp:
                    data, _ = udp.recvfrom(65535)
                    rest = data
                    while True:
                        message, rest = take_one(rest)
                        if message is None:
                            break
                        emit(message)
                    continue
                chunk = tcp.recv(65535)
                if not chunk:
                    raise ConnectionError("closed")
                pending += chunk
                while True:
                    message, pending = take_one(pending)
                    if message is None:
                        break
                    emit(message)
    finally:
        tcp.close()
        udp.close()


def main():
    host, port = sys.argv[1], int(sys.argv[2])
    last = None
    while True:
        try:
            run(host, port)
            last = None
        except Exception as error:
            text = str(error)
            if text != last:
                print(text, file=sys.stderr, flush=True)
                last = text
            time.sleep(2)


if __name__ == "__main__":
    main()
