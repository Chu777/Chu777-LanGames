#!/usr/bin/env python3
'''LAN Game Lobby server.

RFC 6455 WebSocket endpoint at /ws, HTTP static server for web/, a JSON room
listing at /api/rooms, plus the room dispatcher and relay. Pure standard library.

Port precedence: --port command-line argument, then LOBBY_PORT environment
variable, then the default 8776.

Hardening (LAN, zero-dependency, single file): room membership changes are
atomic under a lock, WebSocket upgrades with an Origin header must be
same-origin (no Origin is allowed for non-browser clients), each connection
is rate limited, the server sends WebSocket pings and drops connections that
stop answering, and a slow reader is kicked after a bounded send timeout
instead of stalling broadcasts. The tunables below can be overridden with
LOBBY_SEND_TIMEOUT, LOBBY_WS_PING_INTERVAL, LOBBY_WS_READ_TIMEOUT,
LOBBY_RATE_LIMIT and LOBBY_RATE_BURST environment variables (seconds, or
messages/second for the rate limit).
'''
import argparse
import asyncio
import base64
import hashlib
import json
import mimetypes
import os
import struct
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import unquote, urlsplit

HOST = os.environ.get('LOBBY_HOST', '0.0.0.0')
DEFAULT_PORT = 8776
PORT = DEFAULT_PORT
WEB_ROOT = (Path(__file__).resolve().parent / 'web').resolve()
WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
MAX_MESSAGE = 1 << 20
CRLF = '\r\n'


def _env_float(name, default, minimum):
    try:
        return max(minimum, float(os.environ.get(name, '')))
    except ValueError:
        return default


# A single send may block at most this long before the connection is kicked,
# so one slow reader cannot stall a broadcast to everyone else.
SEND_TIMEOUT = _env_float('LOBBY_SEND_TIMEOUT', 5.0, 0.05)
# Kick a connection whose unsent backlog grows past this many bytes.
MAX_SEND_BUFFER = 1 << 20
# Server pings every PING_INTERVAL; a connection with no frame at all for
# READ_TIMEOUT (browsers answer pings automatically) is half-open: drop it.
WS_PING_INTERVAL = _env_float('LOBBY_WS_PING_INTERVAL', 30.0, 0.05)
WS_READ_TIMEOUT = _env_float('LOBBY_WS_READ_TIMEOUT', 75.0, 0.1)
# Per-connection token bucket. Generous next to real gameplay (the fastest
# game relays ~10 messages/second); it only stops flooding.
RATE_LIMIT = _env_float('LOBBY_RATE_LIMIT', 60.0, 0.1)   # sustained msg/s
RATE_BURST = _env_float('LOBBY_RATE_BURST', 120.0, 1.0)  # burst allowance

GAMES = {
    'chess': '中国象棋',
    'gomoku': '五子棋',
    'doudizhu': '斗地主',
    'guandan': '掼蛋',
    'mahjong': '四人麻将',
    'tractor': '升级/拖拉机',
    'snake': '贪吃蛇',
    'tetris': '俄罗斯方块',
    'ludo': '飞行棋',
    'monopoly': '大富翁',
    'poetry_match': '诗词拼句竞速',
}
# Inclusive player-count range per game. A room's capacity must fall inside it.
GAME_MIN_PLAYERS = {
    'chess': 2, 'gomoku': 2, 'doudizhu': 3, 'guandan': 4,
    'mahjong': 4, 'tractor': 4, 'snake': 1, 'tetris': 1,
    'ludo': 2, 'monopoly': 2, 'poetry_match': 1,
}
GAME_MAX_PLAYERS = {
    'chess': 2, 'gomoku': 2, 'doudizhu': 3, 'guandan': 4,
    'mahjong': 4, 'tractor': 4, 'snake': 4, 'tetris': 4,
    'ludo': 4, 'monopoly': 4, 'poetry_match': 4,
}

CONNS = {}  # conn id -> Conn
ROOMS = {}  # room id -> room dict
# Serializes membership changes. Only ever held for synchronous check-and-
# mutate steps, never across a send, so a slow client cannot hold it up.
ROOM_LOCK = asyncio.Lock()


class Conn:
    def __init__(self, reader, writer):
        self.reader = reader
        self.writer = writer
        self.id = uuid.uuid4().hex[:8]
        self.name = 'guest-' + self.id[:4]
        self.room = None
        self.closed = False
        self.last_seen = time.monotonic()  # last frame received (heartbeat)
        self._tokens = RATE_BURST
        self._tokens_at = self.last_seen
        self._rate_error_at = 0.0

    def close(self):
        '''Mark closed and close the transport; the session loop then runs
        the usual room cleanup. Safe to call more than once.'''
        if self.closed:
            return
        self.closed = True
        CONNS.pop(self.id, None)
        try:
            self.writer.close()
        except (ConnectionError, OSError):
            pass

    def allow_message(self, now=None):
        '''Token-bucket rate limit: True if this frame may be processed.'''
        now = time.monotonic() if now is None else now
        self._tokens = min(RATE_BURST, self._tokens + (now - self._tokens_at) * RATE_LIMIT)
        self._tokens_at = now
        if self._tokens < 1.0:
            return False
        self._tokens -= 1.0
        return True

    async def send_frame(self, opcode, payload=b''):
        '''Send one frame; return False (and kick the connection) if the
        reader is too slow, so broadcasts never wait on it indefinitely.'''
        if self.closed:
            return False
        transport = getattr(self.writer, 'transport', None)
        buffered = transport.get_write_buffer_size() if transport is not None else 0
        if buffered > MAX_SEND_BUFFER:
            self.close()
            return False
        n = len(payload)
        if n < 126:
            header = struct.pack('!BB', 0x80 | opcode, n)
        elif n < 65536:
            header = struct.pack('!BBH', 0x80 | opcode, 126, n)
        else:
            header = struct.pack('!BBQ', 0x80 | opcode, 127, n)
        try:
            self.writer.write(header + payload)
            await asyncio.wait_for(self.writer.drain(), SEND_TIMEOUT)
        except (asyncio.TimeoutError, ConnectionError, OSError):
            self.close()
            return False
        return True

    async def send_json(self, obj):
        return await self.send_frame(0x1, json.dumps(obj, separators=(',', ':')).encode('utf-8'))


def unmask(data, mask):
    n = len(data)
    if n == 0:
        return b''
    key = (mask * (n // 4 + 1))[:n]
    return (int.from_bytes(data, 'big') ^ int.from_bytes(key, 'big')).to_bytes(n, 'big')


async def read_frame(reader):
    b1, b2 = await reader.readexactly(2)
    fin = bool(b1 & 0x80)
    opcode = b1 & 0x0F
    masked = bool(b2 & 0x80)
    length = b2 & 0x7F
    if length == 126:
        length = struct.unpack('!H', await reader.readexactly(2))[0]
    elif length == 127:
        length = struct.unpack('!Q', await reader.readexactly(8))[0]
    if length > MAX_MESSAGE:
        raise ValueError('frame too large')
    if not masked:
        raise ValueError('client frames must be masked')
    mask = await reader.readexactly(4)
    payload = unmask(await reader.readexactly(length), mask)
    return fin, opcode, payload


def public_room(room):
    return {
        'id': room['id'],
        'name': room['name'],
        'game': room['game'],
        'game_name': GAMES[room['game']],
        'min_players': GAME_MIN_PLAYERS[room['game']],
        'max_players': room['max_players'],
        'count': len(room['members']),
        'options': room.get('options'),
        'host': room['host'],
        'created_at': room['created_at'],
    }


def room_payload(room):
    return {**public_room(room), 'members': [{'id': c.id, 'name': c.name} for c in room['members']]}


def origin_allowed(headers):
    '''Same-origin check for the WebSocket upgrade.

    Browsers always send Origin on a WebSocket handshake, so a cross-site
    page cannot open a socket to this lobby (CSWSH). Non-browser clients
    send no Origin and are allowed, keeping scripts and tests working.
    '''
    origin = headers.get('origin')
    if origin is None:
        return True
    parts = urlsplit(origin.strip())
    host = headers.get('host', '').strip().lower()
    return (parts.scheme in ('http', 'https') and bool(host)
            and parts.netloc.lower() == host)


async def send_many(conns, obj):
    '''Send to many connections concurrently. Each send is bounded by
    SEND_TIMEOUT and kicks its own slow reader, so the slowest member
    delays the group by at most SEND_TIMEOUT, never indefinitely.'''
    targets = [c for c in conns if not c.closed]
    if targets:
        await asyncio.gather(*(c.send_json(obj) for c in targets),
                               return_exceptions=True)


async def send_all(obj):
    await send_many(list(CONNS.values()), obj)


async def broadcast_rooms():
    await send_all({'type': 'rooms', 'rooms': [public_room(r) for r in list(ROOMS.values())]})


async def send_error(conn, text):
    await conn.send_json({'type': 'error', 'message': text})


def _detach_from_room(conn):
    '''Synchronously remove conn from its room. Caller must hold ROOM_LOCK.

    Returns (room, remaining_members) if conn was a member, else (None, []).
    An emptied room is deleted and host passes to the first remaining member.
    Notifications are the caller's job, after releasing the lock.
    '''
    room = ROOMS.get(conn.room) if conn.room else None
    conn.room = None
    if room is None or conn not in room['members']:
        return None, []
    room['members'].remove(conn)
    remaining = list(room['members'])
    if not remaining:
        ROOMS.pop(room['id'], None)
    elif room['host'] == conn.id:
        room['host'] = remaining[0].id
    return room, remaining


async def _notify_left(conn, room, remaining):
    if room is None:
        return
    if remaining:
        await send_many(remaining, {'type': 'player_left', 'id': conn.id})
        await send_many(remaining, {'type': 'room_updated', 'room': room_payload(room)})
    await broadcast_rooms()


async def leave_current_room(conn):
    async with ROOM_LOCK:
        room, remaining = _detach_from_room(conn)
    await _notify_left(conn, room, remaining)


async def dispatch(conn, msg):
    kind = msg.get('type')
    if kind == 'hello':
        name = str(msg.get('name') or '').strip()[:24]
        if name:
            conn.name = name
        await conn.send_json({'type': 'welcome', 'id': conn.id, 'name': conn.name,
                              'games': GAMES, 'min_players': GAME_MIN_PLAYERS,
                              'max_players': GAME_MAX_PLAYERS})
        await conn.send_json({'type': 'rooms', 'rooms': [public_room(r) for r in ROOMS.values()]})
    elif kind == 'list_rooms':
        await conn.send_json({'type': 'rooms', 'rooms': [public_room(r) for r in ROOMS.values()]})
    elif kind == 'create_room':
        game = msg.get('game')
        if game not in GAMES:
            return await send_error(conn, 'unknown game')
        low, high = GAME_MIN_PLAYERS[game], GAME_MAX_PLAYERS[game]
        try:
            requested = int(msg.get('max_players') or high)
        except (TypeError, ValueError):
            requested = high
        # Clamp the requested capacity into the game's legal range.
        max_players = max(low, min(high, requested))
        await leave_current_room(conn)
        name = str(msg.get('name') or '').strip()[:40] or ('%s table' % conn.name)
        # MJ-04总包: 麻将玩法/令数创建房间时定死，存房间上同步四家，之后不可改。
        options = None
        if game == 'mahjong':
            raw = msg.get('options') if isinstance(msg.get('options'), dict) else {}
            options = {
                'variant': 'sichuan' if raw.get('variant') == 'sichuan' else 'guangdong',
                'ling': 2 if raw.get('ling') == 2 else 1,
            }
        room = {
            'id': uuid.uuid4().hex[:6], 'name': name, 'game': game,
            'max_players': max_players, 'members': [conn], 'host': conn.id,
            'options': options,
            'created_at': int(time.time()),
        }
        async with ROOM_LOCK:
            while room['id'] in ROOMS:  # 6 hex chars can collide
                room['id'] = uuid.uuid4().hex[:6]
            ROOMS[room['id']] = room
            conn.room = room['id']
        await conn.send_json({'type': 'room_joined', 'room': room_payload(room), 'you': conn.id})
        await broadcast_rooms()
    elif kind == 'join_room':
        room_id = str(msg.get('room_id', ''))
        # Check capacity, leave the old room and take the seat atomically:
        # no await between the full-check and the append, so concurrent
        # joiners cannot all pass the check and overfill the room.
        async with ROOM_LOCK:
            room = ROOMS.get(room_id)
            if room is None:
                outcome = 'room not found'
                old_room, old_remaining, others = None, [], []
            elif conn.room == room['id'] and conn in room['members']:
                outcome = 'already in'
                old_room, old_remaining, others = None, [], []
            elif len(room['members']) >= room['max_players']:
                outcome = 'room is full'
                old_room, old_remaining, others = None, [], []
            else:
                outcome = 'joined'
                old_room, old_remaining = _detach_from_room(conn)
                room['members'].append(conn)
                conn.room = room['id']
                others = [m for m in room['members'] if m is not conn]
        if outcome in ('room not found', 'room is full'):
            return await send_error(conn, outcome)
        if outcome == 'joined':
            await _notify_left(conn, old_room, old_remaining)
            await send_many(others, {'type': 'room_updated', 'room': room_payload(room)})
            await broadcast_rooms()
        await conn.send_json({'type': 'room_joined', 'room': room_payload(room), 'you': conn.id})
    elif kind == 'leave_room':
        await leave_current_room(conn)
        await conn.send_json({'type': 'room_left'})
    elif kind == 'relay':
        room = ROOMS.get(conn.room) if conn.room else None
        if room is None:
            return await send_error(conn, 'not in a room')
        frame = {'type': 'relay', 'from': {'id': conn.id, 'name': conn.name}, 'data': msg.get('data')}
        members = list(room['members'])  # snapshot: membership may change mid-send
        target = msg.get('to')
        if target is not None:
            # Private relay: deliver only to one other member, e.g. a card hand.
            dest = next((m for m in members if m.id == str(target) and m is not conn), None)
            if dest is None:
                return await send_error(conn, 'target not in room')
            await dest.send_json(frame)
        else:
            await send_many([m for m in members if m is not conn], frame)
    elif kind == 'ping':
        await conn.send_json({'type': 'pong'})
    else:
        await send_error(conn, 'unknown message type')


async def handle_text(conn, raw):
    try:
        msg = json.loads(raw.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return await send_error(conn, 'invalid JSON')
    if not isinstance(msg, dict):
        return await send_error(conn, 'expected a JSON object')
    await dispatch(conn, msg)


async def heartbeat(conn):
    '''Ping periodically; drop the connection if no frame (pong included)
    has arrived within WS_READ_TIMEOUT, i.e. the peer is half-open.'''
    while not conn.closed:
        await asyncio.sleep(WS_PING_INTERVAL)
        if conn.closed:
            return
        if time.monotonic() - conn.last_seen > WS_READ_TIMEOUT:
            conn.close()
            return
        await conn.send_frame(0x9)


async def ws_session(reader, writer, headers):
    if not origin_allowed(headers):
        writer.write(b'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')
        await writer.drain()
        return
    key = headers.get('sec-websocket-key', '')
    if not key or headers.get('sec-websocket-version') != '13':
        writer.write(b'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n')
        await writer.drain()
        return
    accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode('ascii')).digest()).decode('ascii')
    writer.write(('HTTP/1.1 101 Switching Protocols' + CRLF + 'Upgrade: websocket' + CRLF
                  + 'Connection: Upgrade' + CRLF + 'Sec-WebSocket-Accept: ' + accept + CRLF + CRLF).encode('ascii'))
    await writer.drain()
    conn = Conn(reader, writer)
    CONNS[conn.id] = conn
    buf = bytearray()
    buf_op = 0
    ping_task = asyncio.create_task(heartbeat(conn))
    try:
        while not conn.closed:
            # Bound each frame read as well: a peer trickling a partial
            # frame forever is dropped instead of pinning the session.
            fin, opcode, payload = await asyncio.wait_for(
                read_frame(reader), WS_READ_TIMEOUT)
            conn.last_seen = time.monotonic()
            if opcode == 0x8:
                await conn.send_frame(0x8, payload[:2])
                break
            if opcode == 0xA:  # pong: heartbeat satisfied, never rate limited
                continue
            if not conn.allow_message():
                # Drop the excess frame (and any partial message it belonged
                # to); tell the client at most once a second so the error
                # itself cannot become a flood.
                buf = bytearray()
                buf_op = 0
                now = time.monotonic()
                if now - conn._rate_error_at >= 1.0:
                    conn._rate_error_at = now
                    await send_error(conn, 'rate limit exceeded')
                continue
            if opcode == 0x9:
                await conn.send_frame(0xA, payload)
                continue
            if opcode in (0x0, 0x1, 0x2):
                if opcode != 0x0:
                    buf = bytearray()
                    buf_op = opcode
                buf.extend(payload)
                if len(buf) > MAX_MESSAGE:
                    break
                if fin:
                    message = bytes(buf)
                    buf = bytearray()
                    if buf_op == 0x1:
                        await handle_text(conn, message)
    except (asyncio.IncompleteReadError, asyncio.TimeoutError,
            ConnectionError, ValueError):
        pass
    finally:
        ping_task.cancel()
        await leave_current_room(conn)
        CONNS.pop(conn.id, None)
        conn.closed = True
        writer.close()


async def send_http(writer, status, body, ctype='text/plain; charset=utf-8', head_only=False):
    reasons = {200: 'OK', 400: 'Bad Request', 404: 'Not Found', 405: 'Method Not Allowed'}
    head = 'HTTP/1.1 %d %s%s' % (status, reasons.get(status, 'OK'), CRLF)
    head += 'Content-Type: %s%s' % (ctype, CRLF)
    head += 'Content-Length: %d%s' % (len(body), CRLF)
    head += 'Cache-Control: no-store' + CRLF + 'Connection: close' + CRLF + CRLF
    writer.write(head.encode('latin-1') + (b'' if head_only else body))
    await writer.drain()


async def serve_static(writer, path, head_only):
    if path == '/api/rooms':
        body = json.dumps({'rooms': [public_room(r) for r in ROOMS.values()]}).encode('utf-8')
        return await send_http(writer, 200, body, 'application/json; charset=utf-8', head_only)
    rel = unquote(path).lstrip('/') or 'index.html'
    if rel.endswith('/'):
        rel += 'index.html'
    target = (WEB_ROOT / rel).resolve()
    if not target.is_relative_to(WEB_ROOT) or not target.is_file():
        return await send_http(writer, 404, b'Not found', head_only=head_only)
    ctype = mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
    if ctype.startswith('text/') or ctype in ('application/javascript', 'application/json'):
        ctype += '; charset=utf-8'
    await send_http(writer, 200, target.read_bytes(), ctype, head_only)


async def handle_client(reader, writer):
    try:
        head = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), timeout=10)
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, ConnectionError):
        writer.close()
        return
    lines = head.decode('latin-1').split(CRLF)
    try:
        method, target, _version = lines[0].split(' ', 2)
    except ValueError:
        writer.close()
        return
    headers = {}
    for line in lines[1:]:
        if ':' in line:
            k, v = line.split(':', 1)
            headers[k.strip().lower()] = v.strip()
    path = urlsplit(target).path
    try:
        if headers.get('upgrade', '').lower() == 'websocket' and path == '/ws':
            await ws_session(reader, writer, headers)
            return
        if method not in ('GET', 'HEAD'):
            await send_http(writer, 405, b'Method not allowed', head_only=False)
        else:
            await serve_static(writer, path, method == 'HEAD')
    except (ConnectionError, OSError):
        pass
    finally:
        writer.close()


def resolve_port(argv=None):
    '''Port precedence: --port argument, then LOBBY_PORT env var, then 8776.'''
    parser = argparse.ArgumentParser(description='LAN Game Lobby server')
    parser.add_argument('--port', type=int, default=None,
                        help='listen port (overrides LOBBY_PORT; default 8776)')
    args = parser.parse_args(argv)
    if args.port is not None:
        return args.port
    return int(os.environ.get('LOBBY_PORT', str(DEFAULT_PORT)))


async def main():
    server = await asyncio.start_server(handle_client, HOST, PORT)
    print('LAN Game Lobby listening on %s:%d' % (HOST, PORT), flush=True)
    async with server:
        await server.serve_forever()


if __name__ == '__main__':
    if sys.version_info < (3, 12):
        print('warning: Python 3.12+ recommended', file=sys.stderr)
    PORT = resolve_port()
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
