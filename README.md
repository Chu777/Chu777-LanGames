# Chu777-LanGames: LAN Game Lobby

A zero-dependency LAN game lobby. One Python 3.12 process serves the web UI, a
RFC 6455 WebSocket endpoint, a room dispatcher, and a message relay for games.

## Run

    ./start.sh

start.sh detects the LAN IP on macOS and Linux and prints the access URL, for
example http://192.168.1.20:8776. Set LOBBY_PORT to change the port.

## Test

    python3 test_integration.py

The test starts server.py on a local port, checks the HTTP routes and every
game page, then speaks RFC 6455 over a raw socket to verify 2-player and
4-player room creation, join, relay broadcast, room-full rejection, disconnect
handling, and room cleanup. It uses only the standard library.

## Games (10)

- chess: Chinese Chess (2 players, complete Xiangqi rules)
- gomoku: Gomoku (2 players, complete)
- doudizhu: Dou Dizhu (3 players)
- guandan: Guandan (4 players)
- mahjong: Mahjong (4 players)
- tractor: Tractor (4 players)
- snake: Snake (up to 8 players, playable)
- tetris: Tetris (up to 8 players, playable)
- ludo: Aeroplane Chess / 飞行棋 (2 to 4 players). Four colored bases, a 6 is needed to take off, a 6 or a finished plane rolls again, same-color jump pads, a shortcut fly-across, and crashes send opponents back to the hangar.
- monopoly: Monopoly / 大富翁 (2 to 4 players). Dice state machine, tile ownership, rent with color-set doubling, house building with even-build rule, and bankruptcy with house liquidation.

## Layout

- server.py: WebSocket, HTTP, rooms, relay (standard library only)
- start.sh: LAN IP detection and launch
- test_integration.py: standalone RFC 6455 integration test (standard library only)
- web/index.html, web/lobby.css, web/lobby.js: lobby UI
- web/sdk.js: GameBus, the unified game bus SDK
- web/games/shared.css: shared game page styles
- web/games/<game>/: one folder per game with index.html and a game script

## Protocol (JSON over WebSocket at /ws)

Client to server: hello {name}, list_rooms, create_room {game, name, max_players}, join_room {room_id}, leave_room, relay {data}.

Server to client: welcome, rooms {rooms}, room_joined {room, you}, room_updated {room}, player_left {id}, relay {from, data}, error {message}.

Room relay delivers any data payload to the other members of the room, so each game defines its own message types. A relay message with a `to` member id is delivered only to that member; card games use it to send each player their private hand. Ludo and Monopoly send a single message type, sync {state}, from the seat whose turn it was, and peers accept it only from that player or the room host.
