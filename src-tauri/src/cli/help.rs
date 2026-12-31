pub const HELP: &str = "\
用法  autoshutdown-cli <命令> [参数]

从命令行管理 AutoShutdown 的本机电源任务和远控设置。

命令
  schedule            创建倒计时或定时电源任务
  status              查询当前电源任务
  cancel              取消待执行的电源任务
  remote              管理本机的远控连接和服务端地址

选项
  -h, --help          显示帮助。可在任意子命令后添加 --help
  -V, --version       显示版本号

示例
  autoshutdown-cli schedule shutdown --in 1h30m
  autoshutdown-cli status --json
  autoshutdown-cli remote server --help";

pub(super) const SCHEDULE: &str = "\
用法  autoshutdown-cli schedule <动作> (--in <时长> | --at <时间>) [选项]

创建本机电源任务。后台未运行时会静默启动。

动作
  shutdown            关机
  restart             重启
  sleep               睡眠
  hibernate           休眠

选项
  --in <时长>         从现在开始倒计时，例如 1h30m 或 45s
  --at <时间>         在指定时间执行。支持当天 HH:MM[:SS]、本地日期时间
                      和带时区偏移的 ISO 8601 时间。含空格的日期时间须加引号
  --force --yes       强制关机或重启。两个选项必须一起使用，可能丢失未保存的数据
  --skip-when-fullscreen  到期时如果有全屏应用，跳过本次任务
  --notify            显示任务创建成功的桌面通知
  --json              以 JSON 输出结果
  -h, --help          显示此帮助

示例
  autoshutdown-cli schedule shutdown --in 1h30m --notify
  autoshutdown-cli schedule restart --at 23:30 --skip-when-fullscreen";

pub(super) const STATUS: &str = "\
用法  autoshutdown-cli status [选项]

查询本机电源任务，显示动作、计划执行时间及任务 ID。后台未运行时会报告已停止。

选项
  --json              以 JSON 输出状态和任务详情
  -h, --help          显示此帮助

示例
  autoshutdown-cli status --json";

pub(super) const CANCEL: &str = "\
用法  autoshutdown-cli cancel [选项]

取消本机待执行的电源任务。省略任务 ID 时取消当前待执行任务。

选项
  --id <任务ID>       仅取消指定任务。可先用 status 查询 ID
  --notify            显示取消成功的桌面通知
  --json              以 JSON 输出结果
  -h, --help          显示此帮助

示例
  autoshutdown-cli cancel --notify";

pub(super) const REMOTE: &str = "\
用法  autoshutdown-cli remote <命令> [参数]

管理本机远控。需要时会静默启动桌面后台。

命令
  status              查询当前配置、远控开关和连接状态
  enable              启用本机远控
  disable             关闭本机远控
  server              查询或管理远控服务端地址
  pair                生成配对码，查看或处理待确认请求
  controllers         查看、改名或撤销已授权浏览器

选项
  --json              加在命令末尾，以 JSON 输出结果
  -h, --help          显示此帮助。可在具体命令后查看详细说明

示例
  autoshutdown-cli remote status --json
  autoshutdown-cli remote server --help";

pub(super) const REMOTE_STATUS: &str = "\
用法  autoshutdown-cli remote status [选项]

显示本机远控开关、连接状态和服务端地址。启用后可能需要等待连接建立。

选项
  --json              以 JSON 输出配置、开关、连接状态和地址
  -h, --help          显示此帮助";

pub(super) const REMOTE_ENABLE: &str = "\
用法  autoshutdown-cli remote enable [选项]

启用本机远控并尝试连接已配置的服务端。请先用 remote server set 设置地址，
再用 remote status 查看连接是否建立。

选项
  --json              以 JSON 输出结果
  -h, --help          显示此帮助";

pub(super) const REMOTE_DISABLE: &str = "\
用法  autoshutdown-cli remote disable [选项]

关闭本机远控并断开连接，保留服务端地址和已有配对授权。

选项
  --json              以 JSON 输出结果
  -h, --help          显示此帮助";

pub(super) const REMOTE_SERVER: &str = "\
用法  autoshutdown-cli remote server [命令] [参数]

省略命令时显示当前服务端地址。

命令
  set <地址>          验证并保存远控服务端地址
  clear               清除服务端地址并关闭本机远控

选项
  --json              加在命令末尾，以 JSON 输出结果
  -h, --help          显示此帮助

示例
  autoshutdown-cli remote server
  autoshutdown-cli remote server set --help";

pub(super) const REMOTE_SERVER_SET: &str = "\
用法  autoshutdown-cli remote server set <地址> [选项]

验证并保存远控服务端地址。地址实际更改后会关闭本机远控，请按需重新启用。

参数
  <地址>              域名、域名加端口，或 HTTPS / WSS 地址。省略协议时默认使用 WSS
                      可填写服务根地址或 /device 地址

选项
  --json              以 JSON 输出结果
  -h, --help          显示此帮助

示例
  autoshutdown-cli remote server set remote.example.com
  autoshutdown-cli remote server set remote.example.com:8443";

pub(super) const REMOTE_SERVER_CLEAR: &str = "\
用法  autoshutdown-cli remote server clear [选项]

清除本机保存的服务端地址，关闭远控并断开连接，保留已有配对授权。

选项
  --json              以 JSON 输出结果
  -h, --help          显示此帮助";

pub(super) const PAIR: &str = "\
用法  autoshutdown-cli remote pair <命令> [参数]

管理浏览器与本机的配对。操作前需要启用远控并连接服务端。

命令
  interactive         在终端生成 PIN、等待请求并确认
  open                生成新的配对 PIN 和链接
  pending             列出待确认的配对请求
  approve <请求ID>    批准指定请求
  reject <请求ID>     拒绝指定请求

选项
  --json              加在命令末尾，以 JSON 输出结果
  -h, --help          显示此帮助";

pub(super) const PAIR_INTERACTIVE: &str = "\
用法  autoshutdown-cli remote pair interactive

生成本次会话的 PIN 和链接。浏览器提交 PIN 后，在同一个终端批准或拒绝请求。
需要支持配对会话的服务端版本。按 Ctrl+C 可退出，未使用的 PIN 会按原有效期过期。

选项
  -h, --help          显示此帮助";

pub(super) const PAIR_OPEN: &str = "\
用法  autoshutdown-cli remote pair open [选项]

生成 8 位 PIN 和配对链接，有效期 120 秒。新 PIN 会使本机此前的 PIN 失效。

选项
  --json              以 JSON 输出 PIN、链接和有效期
  -h, --help          显示此帮助";

pub(super) const PAIR_PENDING: &str = "\
用法  autoshutdown-cli remote pair pending [选项]

列出本机待确认的配对请求、浏览器标识和剩余有效时间。

选项
  --json              以 JSON 输出请求列表
  -h, --help          显示此帮助";

pub(super) const PAIR_APPROVE: &str = "\
用法  autoshutdown-cli remote pair approve <请求ID> [选项]

批准指定的待确认配对请求。使用 remote pair pending 查询请求 ID。

选项
  --json              以 JSON 输出批准结果
  -h, --help          显示此帮助";

pub(super) const PAIR_REJECT: &str = "\
用法  autoshutdown-cli remote pair reject <请求ID> [选项]

拒绝指定的待确认配对请求。使用 remote pair pending 查询请求 ID。

选项
  --json              以 JSON 输出拒绝结果
  -h, --help          显示此帮助";

pub(super) const CONTROLLERS: &str = "\
用法  autoshutdown-cli remote controllers <命令> [参数]

管理已授权控制本机的浏览器。

命令
  list                   列出浏览器 ID、标识与别名
  rename <浏览器ID> <别名>  修改浏览器别名
  revoke <浏览器ID>      撤销指定浏览器的控制权限

选项
  --json                加在命令末尾，以 JSON 输出结果
  -h, --help            显示此帮助";

pub(super) const CONTROLLERS_LIST: &str = "\
用法  autoshutdown-cli remote controllers list [选项]

列出已授权浏览器的 ID、标识与别名。

选项
  --json              以 JSON 输出浏览器列表
  -h, --help          显示此帮助";

pub(super) const CONTROLLERS_RENAME: &str = "\
用法  autoshutdown-cli remote controllers rename <浏览器ID> <别名> [选项]

修改指定浏览器的别名，最多 40 个字符。请用 controllers list 查询 ID。
别名含空格时请加引号。传入空字符串可清除别名。

选项
  --json              以 JSON 输出更新后的别名
  -h, --help          显示此帮助";

pub(super) const CONTROLLERS_REVOKE: &str = "\
用法  autoshutdown-cli remote controllers revoke <浏览器ID> [选项]

撤销指定浏览器的控制权限。请用 controllers list 查询 ID。
已经下发到本机的电源任务会继续执行。

选项
  --json              以 JSON 输出撤销结果
  -h, --help          显示此帮助";
