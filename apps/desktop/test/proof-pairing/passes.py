# Can one side of the pairing proof reach the other by the address the internet sees? Run once in each namespace, at the
# same time, with the same empty folder:   passes.py <folder> <own name> <other name>
# Both sides stand behind the one public address of the CI machine, so a direct connection needs a network that passes
# packets back to itself. Not every CI machine has one, and there no app could connect the two.
# Owns: the answer yes, no or not known (no STUN answer). Never: prints an address.
import os
import socket
import struct
import sys
import time

folder, me, other = sys.argv[1:4]
COOKIE = 0x2112A442


def mapped(sock):
    """The address and port a STUN server sees this socket at."""
    for host, port in (("stun.cloudflare.com", 3478), ("stun.l.google.com", 19302)):
        for _ in range(3):
            asked = os.urandom(12)
            try:
                server = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_DGRAM)[0][4]
                sock.settimeout(1.5)
                sock.sendto(struct.pack("!HHI", 1, 0, COOKIE) + asked, server)
                data = sock.recvfrom(2048)[0]
            except OSError:
                continue
            if len(data) < 20 or data[8:20] != asked:
                continue
            at = 20
            while at + 4 <= len(data):
                kind, size = struct.unpack("!HH", data[at:at + 4])
                if kind == 0x20 and size >= 8:
                    port_seen, address = struct.unpack("!HI", data[at + 6:at + 12])
                    return socket.inet_ntoa(struct.pack("!I", address ^ COOKIE)), port_seen ^ (COOKIE >> 16)
                at += 4 + size + (-size % 4)
    return None


sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
sock.bind(("0.0.0.0", 0))
mine = mapped(sock)
with open(os.path.join(folder, me + ".part"), "w") as file:
    file.write("%s %d" % mine if mine else "none")
os.rename(os.path.join(folder, me + ".part"), os.path.join(folder, me))

theirs, until = None, time.time() + 25
while theirs is None and time.time() < until:
    try:
        with open(os.path.join(folder, other)) as file:
            theirs = file.read().split()
    except FileNotFoundError:
        time.sleep(0.1)
if not mine or not theirs or len(theirs) != 2:
    print("not known")
    sys.exit()

heard, until = False, time.time() + 8
sock.settimeout(0.2)
while time.time() < until:  # to the end, so that the other side hears this one too
    try:
        sock.sendto(b"proof-" + me.encode(), (theirs[0], int(theirs[1])))
        heard = sock.recvfrom(2048)[0] == b"proof-" + other.encode() or heard
    except OSError:
        pass
print("yes" if heard else "no")
