#!/usr/bin/env python3
'''Unit tests for server.py hardening (standard library only).

Run from the repo root:  python3 -m unittest discover -s tests -v
Covers what the socket-level integration test cannot reach deterministically:
slow-reader send timeout/kick, send-buffer cap, origin checks, the token
bucket, heartbeat expiry, and concurrent joins racing for the last seat.
'''
import asyncio
import importlib.util
import json
import struct
import sys
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('lobby_server', ROOT / 'server.py')
server = importlib.util.module_from_spec(spec)
sys.modules['lobby_server'] = server
spec.loader.exec_module(server)


class FakeTransport:
    def __init__(self, buffered=0):
        self.buffered = buffered

    def get_write_buffer_size(self):
        return self.buffered


class FakeWriter:
    '''StreamWriter stand-in. drain() hangs forever when hang=True.'''

    def __init__(self, hang=False, buffered=0):
        self.hang = hang
        self.transport = FakeTransport(buffered)
        self.writes = []
        self.closed = False

    def write(self, data):
        self.writes.append(data)

    async def drain(self):
        if self.hang:
            await asyncio.Event().wait()

    def close(self):
        self.closed = True

    def messages(self):
        out = []
        for frame in self.writes:
            if frame[0] & 0x0F != 0x1:
                continue
            length = frame[1] & 0x7F
            offset = 2
            if length == 126:
                length = struct.unpack('!H', frame[2:4])[0]
                offset = 4
            elif length == 127:
                length = struct.unpack('!Q', frame[2:10])[0]
                offset = 10
            out.append(json.loads(frame[offset:offset + length].decode('utf-8')))
        return out

    def opcodes(self):
        return [frame[0] & 0x0F for frame in self.writes]


def make_conn(name, hang=False, buffered=0):
    conn = server.Conn(None, FakeWriter(hang=hang, buffered=buffered))
    conn.name = name
    server.CONNS[conn.id] = conn
    return conn


def make_room(host, game='chess', max_players=2):
    room = {'id': 'room01', 'name': 't', 'game': game, 'max_players': max_players,
            'members': [host], 'host': host.id, 'created_at': 0}
    server.ROOMS[room['id']] = room
    host.room = room['id']
    return room


class ServerTestCase(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        server.CONNS.clear()
        server.ROOMS.clear()
        self._saved = {k: getattr(server, k) for k in
                       ('SEND_TIMEOUT', 'WS_PING_INTERVAL', 'WS_READ_TIMEOUT',
                        'RATE_LIMIT', 'RATE_BURST', 'MAX_SEND_BUFFER')}

    def tearDown(self):
        for k, v in self._saved.items():
            setattr(server, k, v)
        server.CONNS.clear()
        server.ROOMS.clear()


class OriginTest(ServerTestCase):
    def test_no_origin_allowed(self):
        self.assertTrue(server.origin_allowed({'host': '192.168.1.20:8776'}))

    def test_same_origin_allowed(self):
        self.assertTrue(server.origin_allowed(
            {'host': '192.168.1.20:8776', 'origin': 'http://192.168.1.20:8776'}))

    def test_cross_origin_rejected(self):
        self.assertFalse(server.origin_allowed(
            {'host': '192.168.1.20:8776', 'origin': 'http://evil.example'}))
        self.assertFalse(server.origin_allowed(
            {'host': '192.168.1.20:8776', 'origin': 'http://192.168.1.20:9999'}))

    def test_opaque_and_missing_host_rejected(self):
        self.assertFalse(server.origin_allowed(
            {'host': '192.168.1.20:8776', 'origin': 'null'}))
        self.assertFalse(server.origin_allowed({'origin': 'http://x.example'}))


class RateLimitTest(ServerTestCase):
    def test_burst_then_refill(self):
        server.RATE_LIMIT = 10.0
        server.RATE_BURST = 3.0
        conn = make_conn('a')
        conn._tokens = 3.0
        conn._tokens_at = 1000.0
        self.assertTrue(all(conn.allow_message(now=1000.0) for _ in range(3)))
        self.assertFalse(conn.allow_message(now=1000.0))
        self.assertFalse(conn.allow_message(now=1000.05))  # only 0.5 tokens
        self.assertTrue(conn.allow_message(now=1000.2))    # refilled past 1


class SlowClientTest(ServerTestCase):
    async def test_send_timeout_kicks_slow_reader(self):
        server.SEND_TIMEOUT = 0.05
        slow = make_conn('slow', hang=True)
        start = time.monotonic()
        ok = await slow.send_json({'type': 'relay', 'data': 1})
        self.assertFalse(ok)
        self.assertLess(time.monotonic() - start, 1.0)
        self.assertTrue(slow.closed)
        self.assertTrue(slow.writer.closed)
        self.assertNotIn(slow.id, server.CONNS)

    async def test_broadcast_not_blocked_by_slow_reader(self):
        server.SEND_TIMEOUT = 0.05
        slow = make_conn('slow', hang=True)
        fast = make_conn('fast')
        start = time.monotonic()
        await server.send_many([slow, fast], {'type': 'rooms', 'rooms': []})
        self.assertLess(time.monotonic() - start, 1.0)
        self.assertEqual(fast.writer.messages(), [{'type': 'rooms', 'rooms': []}])
        self.assertTrue(slow.closed)

    async def test_send_buffer_cap_kicks(self):
        conn = make_conn('backlogged', buffered=server.MAX_SEND_BUFFER + 1)
        self.assertFalse(await conn.send_json({'type': 'pong'}))
        self.assertTrue(conn.closed)
        self.assertEqual(conn.writer.writes, [])


class JoinRaceTest(ServerTestCase):
    async def test_concurrent_joins_never_overfill(self):
        host = make_conn('host')
        room = make_room(host, max_players=2)
        joiners = [make_conn('j%d' % i) for i in range(8)]
        await asyncio.gather(*(server.dispatch(c, {'type': 'join_room', 'room_id': room['id']})
                               for c in joiners))
        self.assertEqual(len(room['members']), 2)
        joined = [c for c in joiners
                  if any(m.get('type') == 'room_joined' for m in c.writer.messages())]
        full = [c for c in joiners
                if any(m.get('type') == 'error' and m.get('message') == 'room is full'
                       for m in c.writer.messages())]
        self.assertEqual(len(joined), 1)
        self.assertEqual(len(full), 7)

    async def test_join_leaves_old_room_and_transfers_host(self):
        old_host = make_conn('old-host')
        old_room = make_room(old_host, game='ludo', max_players=4)
        other = make_conn('other')
        old_room['members'].append(other)
        other.room = old_room['id']
        target_host = make_conn('target-host')
        target = {'id': 'room02', 'name': 't2', 'game': 'chess', 'max_players': 2,
                  'members': [target_host], 'host': target_host.id, 'created_at': 0}
        server.ROOMS[target['id']] = target
        target_host.room = target['id']

        await server.dispatch(old_host, {'type': 'join_room', 'room_id': 'room02'})
        self.assertEqual(old_room['members'], [other])
        self.assertEqual(old_room['host'], other.id)
        self.assertIn(old_host, target['members'])
        self.assertTrue(any(m.get('type') == 'player_left' and m.get('id') == old_host.id
                            for m in other.writer.messages()))

    async def test_rejoin_same_room_is_idempotent(self):
        host = make_conn('host')
        room = make_room(host)
        await server.dispatch(host, {'type': 'join_room', 'room_id': room['id']})
        self.assertEqual(room['members'], [host])
        self.assertTrue(any(m.get('type') == 'room_joined' for m in host.writer.messages()))


class HeartbeatTest(ServerTestCase):
    async def test_stale_connection_dropped(self):
        server.WS_PING_INTERVAL = 0.02
        server.WS_READ_TIMEOUT = 0.05
        conn = make_conn('stale')
        conn.last_seen = time.monotonic() - 10
        await asyncio.wait_for(server.heartbeat(conn), timeout=2)
        self.assertTrue(conn.closed)
        self.assertTrue(conn.writer.closed)

    async def test_fresh_connection_gets_ping(self):
        server.WS_PING_INTERVAL = 0.02
        server.WS_READ_TIMEOUT = 60.0
        conn = make_conn('fresh')
        task = asyncio.create_task(server.heartbeat(conn))
        await asyncio.sleep(0.07)
        task.cancel()
        self.assertIn(0x9, conn.writer.opcodes())
        self.assertFalse(conn.closed)


if __name__ == '__main__':
    unittest.main()
