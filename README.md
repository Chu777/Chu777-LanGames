# Chu777-LanGames：局域网独立对战大厅

纯离线局域网游戏大厅。单个 Python 进程同时提供网页界面、RFC 6455 WebSocket 端点、房间调度与游戏消息中继，无需联网即可在同一局域网内的设备之间开局对战，适合家庭、宿舍、教室与线下聚会等场景。

## 一、核心架构原则

### 1. 零外部依赖

- 服务端仅使用 Python 3.12+ 标准库（asyncio、json、hashlib、struct 等），手写 RFC 6455 WebSocket 协议。
- 前端仅使用原生 HTML5 Canvas 与原生 JavaScript，不引入任何前端框架或构建工具。
- 无需 pip install，无需 npm install，无需任何第三方包。

### 2. 离线优先，局域网即插即用

- 所有静态资源位于 web/ 目录内，由服务端直接提供，不依赖 CDN 或外网字体。
- 服务端监听 0.0.0.0，同一局域网内的手机、平板与电脑均可通过浏览器访问。
- 无需互联网出口，接入同一路由器即可开局。

### 3. 轻量低资源占用

- 单进程、单文件服务端，房间与消息只保存在内存中，不写数据库。
- 单条 WebSocket 消息与单帧上限均为 1 MB，超限即断开连接。

### 4. 解耦的游戏引擎架构

- 每个游戏的规则逻辑与界面分离：规则引擎为独立的纯逻辑文件，界面脚本只负责渲染与消息收发。
- 已解耦的引擎文件包括 web/games/doudizhu/doudizhu_engine.js、web/games/tractor/tractor_engine.js、web/games/guandan/guandan_engine.js，以及麻将逻辑位于 web/games/mahjong/mahjong.js。
- 诗词拼句竞速采用同样的分离方式：诗库 web/games/poetry_match/poems.js，规则引擎 web/games/poetry_match/poetry_engine.js，界面 web/games/poetry_match/poetry_match.js。
- 牌类游戏的手牌通过私密消息单独发送给每位玩家，避免信息泄露。

### 5. 宿主权威与防死锁设计

- 房间首位成员为房主；房主离开时，房主身份自动移交给剩余成员中的第一位。
- 房间人数达到上限后拒绝新成员加入（返回 room is full）。
- 房间内所有成员离开后，房间立即销毁并同步更新大厅列表。
- 连接断开时，服务端自动将其移出所在房间，并通知其余成员，防止房间因掉线玩家而永久卡住。
- HTTP 请求头读取设有 10 秒超时，防止半开连接长期占用资源。

各游戏的回合超时、托管与判负细则，以各游戏页面内的“玩法说明”为准（见下文第三节）。

## 二、快速开始

### 环境要求

- Python 3.12 或更高版本（低于 3.12 会输出警告，但仍可尝试运行）。
- 任意现代浏览器（Chrome、Edge、Safari、Firefox 等）。

### 方式一：使用启动脚本（推荐）

    ./start.sh

start.sh 会自动识别本机局域网 IP（macOS 与 Linux），并在终端打印访问地址，例如：

    Local:   http://127.0.0.1:8776
    Network: http://192.168.1.20:8776

### 方式二：直接使用 Python 启动

    python3 server.py
    python3 server.py --port 9000

server.py 支持 --port 命令行参数。端口的优先级为：--port 参数，其次环境变量 LOBBY_PORT，最后默认值 8776。

    LOBBY_PORT=9000 python3 server.py    # 使用环境变量
    python3 server.py --port 9000        # 命令行参数优先于环境变量

### 局域网访问

1. 在服务器（运行 server.py 的设备）上查询局域网 IP，例如 macOS 使用 ipconfig getifaddr en0，Linux 使用 hostname -I。
2. 其他设备连接同一局域网后，在浏览器中访问 http://<本机局域网IP>:8776，例如 http://192.168.1.20:8776。
3. 若无法访问，请检查服务器操作系统防火墙是否放行所用端口（默认 8776）。

### 端口配置

| 配置项 | 说明 | 默认值 |
| --- | --- | --- |
| --port | server.py 命令行参数，优先级最高 | 无 |
| LOBBY_PORT | 服务监听端口环境变量，由 server.py 读取 | 8776 |
| LOBBY_HOST | 服务监听地址，由 server.py 读取 | 0.0.0.0 |
| PYTHON | start.sh 使用的 Python 解释器命令 | python3 |

示例：更换为 9000 端口启动

    LOBBY_PORT=9000 ./start.sh

### 运行测试

    python3 test_integration.py

测试脚本会在本地临时端口启动 server.py，检查 HTTP 路由与全部游戏页面，并通过原始套接字以 RFC 6455 协议验证双人与四人建房、加入、中继广播、房间满员拒绝、断线处理与房间清理。仅使用标准库。

## 三、支持的游戏与功能矩阵

| 游戏 | 目录 | 人数 | 说明 |
| --- | --- | --- | --- |
| 中国象棋 | web/games/chess | 2 人 | 完整象棋走法规则 |
| 五子棋 | web/games/gomoku | 2 人 | 15×15 棋盘，暂未实现禁手 |
| 斗地主 | web/games/doudizhu | 3 人 | 牌型与压牌规则，规则引擎为 doudizhu_engine.js |
| 掼蛋 | web/games/guandan | 4 人 | 房主权威联机（手牌私发）或单机机器人，出牌与名次规则，规则引擎为 guandan_engine.js |
| 四人麻将（广东麻将鸡平胡） | web/games/mahjong | 4 人 | 发牌、摸打、吃碰杠、3n+2 胡牌判定 |
| 升级 / 拖拉机 | web/games/tractor | 4 人 | 出牌与牌型比较，规则引擎为 tractor_engine.js |
| 飞行棋（Ludo） | web/games/ludo | 2 至 4 人 | 起飞、跳板、撞机回航、精准进终点 |
| 大富翁 | web/games/monopoly | 2 至 4 人 | 投骰走格、买地建房、租金、机遇命运、入狱、破产判定 |
| 贪吃蛇 | web/games/snake | 1 至 4 人 | 单人模式与多人同屏对战 |
| 俄罗斯方块 | web/games/tetris | 1 至 4 人 | 单人模式与多人对战 |
| 诗词拼句竞速 | web/games/poetry_match | 1 至 4 人 | 随机诗句拼字竞速，规则引擎为 poetry_engine.js，诗库为 poems.js |

### 各游戏玩法要点

各游戏页面右上角“玩法说明”按钮可查看完整说明，规则文本位于 web/games/rules.js。

- 中国象棋：帅不照面、将军与将死判负、困毙判负；随时可认输，悔棋需对方同意。
- 五子棋：15×15 棋盘，黑方先手，横竖斜连五获胜；求和与悔棋均需对方同意。每步限时 30 秒，超时判负。
- 斗地主：地主 17 张加 3 张底牌，支持单张、对子、三张、三带一、三带对、顺子、连对、飞机、炸弹与王炸；炸弹可压非炸弹牌型，王炸可压一切。
- 掼蛋：两副牌 108 张，每人 27 张，对家为队友；从大厅建房为 4 人联机（房主权威、手牌私发），直接打开页面为单机机器人对局。红桃级牌为逢人配（不可进贡）；同花顺相当于 5 张炸弹（大于普通 5 张炸弹、小于 6 张及以上炸弹），王炸最大；双下时末游贡头游、三游贡二游，出完者最后一手无人压过时对家接风。
- 四人麻将（广东麻将鸡平胡）：136 张牌，只能吃上家的牌；胡 > 碰或杠 > 吃 的优先级；支持过水不碰与过水不胡的限制。
- 升级 / 拖拉机：两副牌 108 张，每人 25 张，四人对家分两队；支持单张、对子与连对出牌比较。
- 飞行棋：每方 4 架飞机，掷 6 点起飞，掷 6 或完成一架飞机后可再掷一次；踩跳板近道飞越，撞到对方飞机则对方回航。
- 大富翁：初始资金 $1500，经过起点得 $200；同色全部地产可使租金翻倍，每块地最多 4 栋房屋；现金为负且无法补足即破产，最后一名未破产者获胜。
- 贪吃蛇：方向键或 WASD 控制，每食物 10 分。多人模式下，蛇头撞到任何蛇身（包括自己）即死亡，死亡后蛇身转化为食物；最后存活的一条蛇获胜。
- 俄罗斯方块：一次消 1、2、3、4 行分别得 100、300、500、800 分，每消 10 行升一级。
- 诗词拼句竞速：诗句由房间种子自动抽取，无需房主选题。短诗（如绝句、小令，全文不超过 60 字）整首作为一局；长篇诗词与词则随机截取 30 至 50 字的连续节选。盘面为 3 或 4 层的随机麻将式牌阵，上方为诗句空格，按原诗顺序填入；点击未被遮挡的牌，若为下一个需要的字则直接填入，否则进入底部暂存区（最多 7 张）。暂存区中的牌会在轮到其字时自动填入。卡住时可撤销或洗牌。房间内所有人使用同一种子，诗句与牌阵完全一致，先拼完者获胜。

### 对战机制说明

- 中国象棋与五子棋（重赛换色）：一局结束后点击新对局，双方座位互换，即原红方变黑方、原黑方变红方（五子棋为黑白互换）。新对局仍由红方（象棋）或黑方（五子棋）先手，回合计时器重新绑定并同步给对手。
- 俄罗斯方块（多人攻防）：一次消 2 行发送 1 行垃圾行，消 3 行发送 2 行，消 4 行（Tetris）发送 4 行；垃圾行带随机空洞。收到的垃圾行在落到棋盘前，可被本地消行抵消或减少。玩家顶出棋盘即被淘汰并向房间广播，最后存活者获胜。
- 贪吃蛇（大逃杀）：见上文贪吃蛇玩法要点，淘汰与获胜规则相同。
- 诗词拼句竞速（LAN 竞速）：房主点击“新局”即随机生成种子并广播，所有成员据此得到相同的诗句与牌阵。各端实时广播 progress_update（已匹配字数、总字数、百分比、用时），先达到 100% 者广播 match_victory 并获胜。

## 四、协议概览（JSON over WebSocket，路径 /ws）

客户端发往服务端：

- hello {name}：设置昵称
- list_rooms：请求房间列表
- create_room {game, name, max_players}：创建房间，人数会被钳制在该游戏允许的范围内
- join_room {room_id}：加入房间
- leave_room：离开房间
- relay {data, to?}：向房间其他成员转发数据，带 to 时仅发送给指定成员
- ping：心跳

服务端发往客户端：

- welcome、rooms、room_joined、room_updated、room_left、player_left、relay {from, data}、pong、error {message}

飞行棋与大富翁使用单一消息类型 sync {state}，仅轮到的座位或房主可以发送，其他成员只接受来自这两者的同步消息。

诗词拼句竞速通过 relay 发送以下载荷：start {seed}（房主开局，成员据种子同步诗句与牌阵）、progress_update {matched, total, percent, elapsed_ms, status}（实时进度）、match_victory {winner}（首个完成者的胜利广播）。

## 五、目录结构

- server.py：WebSocket、HTTP 静态服务、房间与中继（仅标准库，支持 --port）
- start.sh：局域网 IP 检测与启动脚本
- test_integration.py：独立的 RFC 6455 集成测试（仅标准库）
- web/index.html、web/lobby.css、web/lobby.js：大厅界面
- web/sdk.js：GameBus 统一游戏总线 SDK
- web/games/shared.css：游戏页面公共样式
- web/games/rules.js：各游戏“玩法说明”弹窗
- web/games/cards.js、cardtable.js、cardtable.css、table.css、tiles.js：牌类与桌面共享组件
- web/games/<游戏名>/：每个游戏一个目录，包含 index.html 与游戏脚本及规则引擎
- web/games/poetry_match/：诗词拼句竞速（index.html、poems.js、poetry_engine.js、poetry_match.js）
