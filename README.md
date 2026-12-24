# Chu777-LanGames: LAN Game Lobby

A zero-dependency LAN game lobby. One Python 3.12 process serves the web UI, a
RFC 6455 WebSocket endpoint, a room dispatcher, and a message relay for games.

## Run

    ./start.sh

start.sh detects the LAN IP on macOS and Linux and prints the access URL, for
example http://192.168.1.20:8776. Set LOBBY_PORT to change the port.

## Layout

- server.py: WebSocket, HTTP, rooms, relay (standard library only)
- start.sh: LAN IP detection and launch
- web/index.html, web/lobby.css, web/lobby.js: lobby UI
- web/sdk.js: GameBus, the unified game bus SDK
- web/games/<game>/: chess (complete Xiangqi rules), gomoku (complete), snake and tetris (playable), doudizhu, guandan, mahjong, tractor (state machines and procedural rendering starters)

## Protocol (JSON over WebSocket at /ws)

Client to server: hello {name}, list_rooms, create_room {game, name, max_players}, join_room {room_id}, leave_room, relay {data}.

Server to client: welcome, rooms {rooms}, room_joined {room, you}, room_updated {room}, player_left {id}, relay {from, data}, error {message}.

Room relay delivers any data payload to the other members of the room, so each game defines its own message types.
