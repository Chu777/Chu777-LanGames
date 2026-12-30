/* GameBus: unified game bus SDK for the LAN Game Lobby.
 * Wraps the /ws WebSocket with auto-reconnect, room rejoin, and relay helpers.
 */
(function (global) {
  'use strict';

  class GameBus {
    constructor(opts = {}) {
      this.url = opts.url || (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
      this.name = opts.name || localStorage.getItem('lobby.name') || 'player-' + Math.random().toString(36).slice(2, 6);
      this.roomId = opts.roomId || null;
      this.createOpts = opts.create || null;
      this.playerId = null;
      this.ws = null;
      this.handlers = {};
      this.queue = [];
      this.backoff = 1000;
    }

    static fromLocation(game) {
      const q = new URLSearchParams(location.search);
      const create = q.has('create') ? {
        game: game,
        name: q.get('name') || '',
        max_players: Number(q.get('max')) || undefined,
        options: game === 'mahjong' ? { variant: q.get('variant') || 'guangdong', ling: Number(q.get('ling')) || 1 } : undefined,
      } : null;
      return new GameBus({ roomId: q.get('room'), create: create });
    }

    on(type, fn) {
      (this.handlers[type] = this.handlers[type] || []).push(fn);
      return this;
    }

    emit(type, msg) {
      (this.handlers[type] || []).forEach((fn) => fn(msg));
    }

    connect() {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(this.url);
        this.ws = ws;
        let opened = false;
        ws.onopen = () => {
          opened = true;
          this.backoff = 1000;
          this.raw({ type: 'hello', name: this.name });
          if (this.createOpts) {
            this.raw(Object.assign({ type: 'create_room' }, this.createOpts));
            this.createOpts = null;
          } else if (this.roomId) {
            this.raw({ type: 'join_room', room_id: this.roomId });
          }
          this.flush();
          this.emit('open', {});
          resolve(this);
        };
        ws.onmessage = (ev) => {
          let msg;
          try { msg = JSON.parse(ev.data); } catch (e) { return; }
          if (msg.type === 'welcome') this.playerId = msg.id;
          if (msg.type === 'room_joined') this.roomId = msg.room.id;
          if (msg.type === 'room_left') this.roomId = null;
          this.emit(msg.type, msg);
          this.emit('*', msg);
        };
        ws.onclose = () => {
          this.emit('close', {});
          setTimeout(() => this.connect().catch(() => {}), this.backoff);
          this.backoff = Math.min(this.backoff * 2, 10000);
        };
        ws.onerror = () => {
          if (!opened) reject(new Error('connection failed'));
        };
      });
    }

    raw(obj) {
      const text = JSON.stringify(obj);
      if (this.ws && this.ws.readyState === 1) this.ws.send(text);
      else this.queue.push(text);
    }

    flush() {
      while (this.queue.length && this.ws && this.ws.readyState === 1) this.ws.send(this.queue.shift());
    }

    listRooms() { this.raw({ type: 'list_rooms' }); }
    createRoom(opts) { this.raw(Object.assign({ type: 'create_room' }, opts)); }
    joinRoom(roomId) { this.raw({ type: 'join_room', room_id: roomId }); }
    leaveRoom() { this.raw({ type: 'leave_room' }); }
    send(data) { this.raw({ type: 'relay', data: data }); }
  }

  global.GameBus = GameBus;
})(window);
