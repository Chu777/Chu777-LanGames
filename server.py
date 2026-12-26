#!/usr/bin/env python3
'''LAN Game Lobby server.

RFC 6455 WebSocket endpoint at /ws, HTTP static server for web/, a JSON room
listing at /api/rooms, plus the room dispatcher and relay. Pure standard library.

Port precedence: --port command-line argument, then LOBBY_PORT environment
variable, then the default 8776.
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


class Conn:
    def __init__(self, reader, writer):
        self.reader = reader
        self.writer = writer
        self.id = uuid.uuid4().hex[:8]
        self.name = 'guest-' + self.id[:4]
        self.room = None
        self.closed = False

    async def send_frame(self, opcode, payload=b''):
        if self.closed:
            return
        n = len(payload)
        if n < 126:
            header = struct.pack('!BB', 0x80 | opcode, n)
        elif n < 65536:
            header = struct.pack('!BBH', 0x80 | opcode, 126, n)
        else:
            header = struct.pack('!BBQ', 0x80 | opcode, 127, n)
        try:
            self.writer.write(header + payload)
            await self.writer.drain()
        except (ConnectionError, OSError):
            self.closed = True

    async def send_json(self, obj):
        await self.send_frame(0x1, json.dumps(obj, separators=(',', ':')).encode('utf-8'))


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
        'host': room['host'],
        'created_at': room['created_at'],
    }


def room_payload(room):
    return {**public_room(room), 'members': [{'id': c.id, 'name': c.name} for c in room['members']]}


async def send_all(obj):
    await asyncio.gather(*(c.send_json(obj) for c in list(CONNS.values())))


async def broadcast_rooms():
    await send_all({'type': 'rooms', 'rooms': [public_room(r) for r in ROOMS.values()]})


async def send_error(conn, text):
    await conn.send_json({'type': 'error', 'message': text})


async def leave_current_room(conn):
    room = ROOMS.get(conn.room) if conn.room else None
    conn.room = None
    if room is None or conn not in room['members']:
        return
    room['members'].remove(conn)
    if not room['members']:
        ROOMS.pop(room['id'], None)
    else:
        if room['host'] == conn.id:
            room['host'] = room['members'][0].id
        await asyncio.gather(*(m.send_json({'type': 'player_left', 'id': conn.id}) for m in room['members']))
        await asyncio.gather(*(m.send_json({'type': 'room_updated', 'room': room_payload(room)}) for m in room['members']))
    await broadcast_rooms()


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
        room = {
            'id': uuid.uuid4().hex[:6], 'name': name, 'game': game,
            'max_players': max_players, 'members': [conn], 'host': conn.id,
            'created_at': int(time.time()),
        }
        ROOMS[room['id']] = room
        conn.room = room['id']
        await conn.send_json({'type': 'room_joined', 'room': room_payload(room), 'you': conn.id})
        await broadcast_rooms()
    elif kind == 'join_room':
        room = ROOMS.get(str(msg.get('room_id', '')))
        if room is None:
            return await send_error(conn, 'room not found')
        if conn.room != room['id']:
            if len(room['members']) >= room['max_players']:
                return await send_error(conn, 'room is full')
            await leave_current_room(conn)
            room['members'].append(conn)
            conn.room = room['id']
            await asyncio.gather(*(m.send_json({'type': 'room_updated', 'room': room_payload(room)})
                                   for m in room['members'] if m is not conn))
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
        target = msg.get('to')
        if target is not None:
            # Private relay: deliver only to one other member, e.g. a card hand.
            dest = next((m for m in room['members'] if m.id == str(target) and m is not conn), None)
            if dest is None:
                return await send_error(conn, 'target not in room')
            await dest.send_json(frame)
        else:
            await asyncio.gather(*(m.send_json(frame) for m in room['members'] if m is not conn))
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


async def ws_session(reader, writer, headers):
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
    try:
        while True:
            fin, opcode, payload = await read_frame(reader)
            if opcode == 0x8:
                await conn.send_frame(0x8, payload[:2])
                break
            if opcode == 0x9:
                await conn.send_frame(0xA, payload)
                continue
            if opcode == 0xA:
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
    except (asyncio.IncompleteReadError, ConnectionError, ValueError):
        pass
    finally:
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
