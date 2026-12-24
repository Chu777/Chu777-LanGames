#!/usr/bin/env python3
'''Standalone integration test for the LAN Game Lobby (standard library only).

Starts server.py on a local port, checks the HTTP routes and every game page,
then speaks RFC 6455 WebSocket over a raw socket to verify room creation, join,
relay broadcast (2-player and 4-player), room-full rejection, disconnect
handling, and room cleanup.

Usage: python3 test_integration.py
Set LOBBY_TEST_PORT to choose a port (default 8799).
'''
import base64
import hashlib
import http.client
import json
import os
import socket
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HOST = '127.0.0.1'
PORT = int(os.environ.get('LOBBY_TEST_PORT', '8799'))
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
GAMES = ['chess', 'gomoku', 'doudizhu', 'guandan', 'mahjong', 'tractor', 'snake', 'tetris', 'ludo', 'monopoly']
RESULTS = []


def check(name, cond, detail=''):
    RESULTS.append(bool(cond))
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond or not detail else '  -> ' + str(detail)), flush=True)
    return bool(cond)


class WSClient:
    def __init__(self, name):
        self.name = name
        self.sock = socket.create_connection((HOST, PORT), timeout=5)
        self.buf = b''
        self.queue = []
        self.id = None
        key = base64.b64encode(os.urandom(16)).decode('ascii')
        req = ('GET /ws HTTP/1.1\r\nHost: %s:%d\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
               'Sec-WebSocket-Key: %s\r\nSec-WebSocket-Version: 13\r\n\r\n') % (HOST, PORT, key)
        self.sock.sendall(req.encode('ascii'))
        head = self._read_until(b'\r\n\r\n').decode('latin-1')
        lines = head.split('\r\n')
        headers = {}
        for line in lines[1:]:
            if ':' in line:
                k, v = line.split(':', 1)
                headers[k.strip().lower()] = v.strip()
        expect = base64.b64encode(hashlib.sha1((key + WS_GUID).encode('ascii')).digest()).decode('ascii')
        self.handshake_ok = lines[0].startswith('HTTP/1.1 101') and headers.get('sec-websocket-accept') == expect
        self.send({'type': 'hello', 'name': name})
        welcome = self.wait(lambda m: m.get('type') == 'welcome')
        self.id = welcome['id'] if welcome else None
        self.welcome = welcome

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError('socket closed')
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _read_until(self, sep):
        while sep not in self.buf:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError('socket closed')
            self.buf += chunk
        idx = self.buf.index(sep) + len(sep)
        out, self.buf = self.buf[:idx], self.buf[idx:]
        return out

    def send(self, obj):
        payload = json.dumps(obj).encode('utf-8')
        mask = os.urandom(4)
        n = len(payload)
        if n < 126:
            header = struct.pack('!BB', 0x81, 0x80 | n)
        elif n < 65536:
            header = struct.pack('!BBH', 0x81, 0x80 | 126, n)
        else:
            header = struct.pack('!BBQ', 0x81, 0x80 | 127, n)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(header + mask + masked)

    def next_message(self, timeout):
        self.sock.settimeout(timeout)
        while True:
            b1, b2 = self._read(2)
            opcode = b1 & 0x0F
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack('!H', self._read(2))[0]
            elif length == 127:
                length = struct.unpack('!Q', self._read(8))[0]
            payload = self._read(length)
            if opcode == 0x8:
                raise ConnectionError('server closed the connection')
            if opcode == 0x1:
                return json.loads(payload.decode('utf-8'))

    def wait(self, pred, timeout=4.0):
        for i, m in enumerate(self.queue):
            if pred(m):
                return self.queue.pop(i)
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                m = self.next_message(max(0.05, deadline - time.time()))
            except socket.timeout:
                return None
            if pred(m):
                return m
            self.queue.append(m)
        return None

    def absent(self, pred, wait=0.4):
        return self.wait(pred, timeout=wait) is None

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def http_get(path):
    conn = http.client.HTTPConnection(HOST, PORT, timeout=5)
    conn.request('GET', path)
    resp = conn.getresponse()
    body = resp.read()
    conn.close()
    return resp.status, body


def start_server():
    env = dict(os.environ, LOBBY_HOST=HOST, LOBBY_PORT=str(PORT))
    proc = subprocess.Popen([sys.executable, str(ROOT / 'server.py')], env=env,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    deadline = time.time() + 10
    while time.time() < deadline:
        if proc.poll() is not None:
            raise RuntimeError('server exited: ' + proc.stdout.read().decode('utf-8', 'replace'))
        try:
            socket.create_connection((HOST, PORT), timeout=0.5).close()
            return proc
        except OSError:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError('server did not start on port %d' % PORT)


def test_http():
    status, body = http_get('/')
    check('GET / returns 200', status == 200, status)
    check('GET / serves the lobby page', b'LAN Game Lobby' in body)
    status, body = http_get('/api/rooms')
    try:
        data = json.loads(body.decode('utf-8'))
        ok = status == 200 and isinstance(data.get('rooms'), list)
    except ValueError:
        ok = False
    check('GET /api/rooms returns JSON room list', ok, body[:120])
    for path in ['/lobby.js', '/lobby.css', '/sdk.js']:
        status, _ = http_get(path)
        check('GET ' + path + ' returns 200', status == 200, status)
    for game in GAMES:
        status, body = http_get('/games/%s/index.html' % game)
        check('GET /games/%s/index.html returns 200' % game, status == 200, status)
    for path in ['/games/ludo/ludo.js', '/games/ludo/ludo.css', '/games/monopoly/monopoly.js', '/games/monopoly/monopoly.css']:
        status, _ = http_get(path)
        check('GET ' + path + ' returns 200', status == 200, status)


def test_websocket():
    p1 = WSClient('alice')
    check('WebSocket handshake returns 101 with valid accept key', p1.handshake_ok)
    check('hello returns welcome', p1.welcome is not None)
    if p1.welcome:
        check('welcome lists all 10 games', sorted(p1.welcome['games'].keys()) == sorted(GAMES), sorted(p1.welcome['games'].keys()))
    p1.send({'type': 'ping'})
    check('ping returns pong', p1.wait(lambda m: m.get('type') == 'pong') is not None)

    p1.send({'type': 'create_room', 'game': 'gomoku', 'name': 'duel', 'max_players': 2})
    joined = p1.wait(lambda m: m.get('type') == 'room_joined')
    check('2P: creator receives room_joined', joined is not None)
    duel = joined['room']['id'] if joined else None
    p2 = WSClient('bob')
    p2.send({'type': 'join_room', 'room_id': duel})
    j2 = p2.wait(lambda m: m.get('type') == 'room_joined')
    check('2P: joiner receives room_joined with 2 members', j2 is not None and len(j2['room']['members']) == 2)
    upd = p1.wait(lambda m: m.get('type') == 'room_updated')
    check('2P: creator receives room_updated with count 2', upd is not None and len(upd['room']['members']) == 2)
    p1.send({'type': 'relay', 'data': {'move': [7, 7]}})
    r = p2.wait(lambda m: m.get('type') == 'relay')
    check('2P: relayed move reaches the opponent', r is not None and r['data'] == {'move': [7, 7]}, r)
    check('2P: relay carries the sender id', r is not None and r['from']['id'] == p1.id, r)
    p2.send({'type': 'relay', 'data': {'move': [6, 6]}})
    r2 = p1.wait(lambda m: m.get('type') == 'relay')
    check('2P: reply move reaches the creator', r2 is not None and r2['data'] == {'move': [6, 6]}, r2)
    check('2P: sender does not receive its own relay', p1.absent(lambda m: m.get('type') == 'relay' and m.get('data') == {'move': [7, 7]}))

    p1.send({'type': 'create_room', 'game': 'ludo', 'name': 'sky', 'max_players': 4})
    j = p1.wait(lambda m: m.get('type') == 'room_joined')
    sky = j['room']['id'] if j else None
    check('4P: ludo room created with capacity 4', j is not None and j['room']['max_players'] == 4)
    check('2P: bob sees alice leave the duel room', p2.wait(lambda m: m.get('type') == 'player_left') is not None)
    p2.wait(lambda m: m.get('type') == 'room_updated')
    p3 = WSClient('carol')
    p4 = WSClient('dave')
    p5 = WSClient('erin')
    counts = []
    for c in [p2, p3, p4]:
        c.send({'type': 'join_room', 'room_id': sky})
        jr = c.wait(lambda m: m.get('type') == 'room_joined')
        counts.append(len(jr['room']['members']) if jr else None)
    check('4P: members join sequentially to 4 seats', counts == [2, 3, 4], counts)
    p5.send({'type': 'join_room', 'room_id': sky})
    err = p5.wait(lambda m: m.get('type') == 'error')
    check('4P: a fifth player is rejected as room full', err is not None and err['message'] == 'room is full', err)
    p1.wait(lambda m: m.get('type') == 'room_updated')
    p1.send({'type': 'list_rooms'})
    rl = p1.wait(lambda m: m.get('type') == 'rooms')
    listing = {r['id']: r for r in rl['rooms']} if rl else {}
    check('4P: room list shows the table at 4 of 4', sky in listing and listing[sky]['count'] == 4, listing.get(sky))

    p1.send({'type': 'relay', 'data': {'sync': 1}})
    seen = [c.wait(lambda m: m.get('type') == 'relay' and m.get('data') == {'sync': 1}) for c in (p2, p3, p4)]
    check('4P: creator broadcast reaches all three other players', all(seen), [s is not None for s in seen])
    p3.send({'type': 'relay', 'data': {'roll': 5}})
    got = [c.wait(lambda m: m.get('type') == 'relay' and m.get('data') == {'roll': 5}) for c in (p1, p2, p4)]
    check('4P: a seat relay reaches the other three players', all(got), [g is not None for g in got])
    check('4P: sender does not receive its own broadcast', p3.absent(lambda m: m.get('type') == 'relay' and m.get('data') == {'roll': 5}))
    check('4P: relay from field identifies the creator', seen[0] is not None and seen[0]['from']['id'] == p1.id, seen[0])

    p4.close()
    left = p1.wait(lambda m: m.get('type') == 'player_left')
    check('disconnect: remaining players get player_left', left is not None and left['id'] == p4.id, left)
    p1.wait(lambda m: m.get('type') == 'room_updated')
    p1.send({'type': 'list_rooms'})
    rl = p1.wait(lambda m: m.get('type') == 'rooms')
    count_after = {r['id']: r['count'] for r in rl['rooms']}.get(sky) if rl else None
    check('disconnect: room count drops to 3', count_after == 3, count_after)

    p2.send({'type': 'leave_room'})
    check('leave_room acknowledged', p2.wait(lambda m: m.get('type') == 'room_left') is not None)
    p3.send({'type': 'leave_room'})
    p3.wait(lambda m: m.get('type') == 'room_left')
    p1.send({'type': 'leave_room'})
    p1.wait(lambda m: m.get('type') == 'room_left')
    p1.send({'type': 'list_rooms'})
    rl = p1.wait(lambda m: m.get('type') == 'rooms')
    check('cleanup: empty ludo room is removed', rl is not None and sky not in [r['id'] for r in rl['rooms']])

    p2.close()
    p3.close()
    p5.close()
    p1.send({'type': 'create_room', 'game': 'chess', 'name': 'solo', 'max_players': 2})
    solo = p1.wait(lambda m: m.get('type') == 'room_joined')
    solo_id = solo['room']['id'] if solo else None
    p1.close()
    time.sleep(0.3)
    watcher = WSClient('watcher')
    watcher.send({'type': 'list_rooms'})
    rl = watcher.wait(lambda m: m.get('type') == 'rooms')
    check('cleanup: room is removed after its last socket closes', rl is not None and solo_id not in [r['id'] for r in rl['rooms']])
    watcher.close()


def main():
    proc = None
    try:
        proc = start_server()
        check('server boots and listens', True)
        test_http()
        test_websocket()
    except Exception as exc:
        check('test run completed without exception', False, repr(exc))
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
    passed = sum(RESULTS)
    print('\n%d passed, %d failed' % (passed, len(RESULTS) - passed))
    return 0 if passed == len(RESULTS) else 1


if __name__ == '__main__':
    sys.exit(main())
