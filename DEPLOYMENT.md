# Buddy 单机升级与数据恢复

## 首次部署

使用一个应用进程独占一份 SQLite 数据库。启动时应用会接管上个进程中断的会话和复盘任务。多副本同时挂载同一份数据库会误判活跃会话。

1. 复制 `.env.example` 为 `.env`，设置非默认家庭密码（至少 6 位）、四位数字家长 PIN 和独立的 `SESSION_SECRET`（至少 32 个字符，可用 `openssl rand -hex 32` 生成）。限制文件权限为 `600`。
2. 仓库 Compose 固定使用生产模式，挂载 `./data` 到 `/app/data`，数据库为 `buddy.db`，上传目录为 `uploads`。其他部署文件也要核对这三项。使用 HTTPS，反向代理保留原始 Host，转发 WebSocket 升级请求和 SSE。生产登录 Cookie 带 Secure 属性。
3. 运行 `docker compose config --quiet` 和 `docker compose up -d --build buddy`。核对 `/api/health`、登录、角色头像、文字对话与家长看板。需要语音时在实际设备上验证麦克风、打断和播放。

## 从旧版迁移

**在完成备份和校验前保留原容器，避免执行 down、删除、强制重建或发布脚本。** 旧环境可能将数据写入容器内部的 `/app/apps/server/data`。先核实真实路径，即使宿主机已有 `data/buddy.db` 也要确认里面的内容。以下命令适用于本仓库的 Compose 服务名和单机 Linux 主机。

### 1. 定位并备份

在项目根目录使用 Bash 执行。先让所有设备结束聊天，在维护窗口暂停写入。下列命令会停止原容器，保留其文件系统。若服务已停止，可从原部署文件和挂载记录取得路径，再从停止的容器复制。不要输出全部环境变量。

```bash
set -eu
umask 077
cid=$(docker compose ps -q buddy)
test -n "$cid"
docker inspect --format '{{range .Mounts}}{{println .Source "->" .Destination}}{{end}}' "$cid"
db=$(docker exec "$cid" node -p 'require("path").resolve(process.env.DATABASE_PATH || "data/buddy.db")')
uploads=$(docker exec "$cid" node -p 'require("path").resolve(process.env.UPLOADS_DIR || "data/uploads")')
printf 'DB %s\nUploads %s\n' "$db" "$uploads"
docker exec "$cid" test -s "$db"
backup=$(mktemp -d "$HOME/buddy-backup.XXXXXXXX")
printf 'Backup %s\n' "$backup"
docker inspect --format '{{.Image}}' "$cid" > "$backup/image-id"
cp .env docker-compose.yml "$backup/"
docker stop --time 60 "$cid"
mkdir -p "$backup/source" "$backup/ready/uploads"
docker cp "$cid:$(dirname "$db")/." "$backup/source/"
docker cp "$cid:$uploads/." "$backup/ready/uploads/"
```

复制整个数据库目录能一并保留 SQLite 的 WAL 文件。校验时使用副本生成独立备份，保留原始副本和独立备份。确认下面输出的档案、会话和卡片数量与最近使用情况一致。若路径或数量不对，停止迁移并用 `docker start "$cid"` 恢复原服务。

```bash
python3 - "$backup/source/$(basename "$db")" "$backup/ready/buddy.db" <<'PY'
import pathlib, sqlite3, sys
source = pathlib.Path(sys.argv[1])
assert source.is_file() and source.stat().st_size > 0
with sqlite3.connect(source.as_uri() + '?mode=ro', uri=True) as old, sqlite3.connect(sys.argv[2]) as new:
    old.backup(new)
    assert new.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
    assert not new.execute('PRAGMA foreign_key_check').fetchall()
    for table in ('children', 'sessions', 'messages', 'exploration_cards'):
        print(table, new.execute('SELECT count(*) FROM ' + table).fetchone()[0])
PY
```

### 2. 切换到持久化目录

先把备份复制到另一处受保护的存储。保留原镜像、原部署配置与原目录。若宿主机目录还有其他内容，逐项核对后再切换，避免合并不同数据库的 WAL。下例用于 `./data` 仅存 Buddy 数据的情况。

```bash
stamp=$(date +%Y%m%d-%H%M%S)
if [ -e data ]; then mv data "data.previous-$stamp"; fi
cp -a "$backup/ready" ./data
docker compose config --quiet
docker compose up -d --build buddy
```

启动会自动迁移数据库结构。登录状态需重新验证。数据库中已有的密码和 PIN 默认保留，若仍用默认值请在旧版控制台提前修改。仅在确需重置时临时设置 `FORCE_SYNC_CREDENTIALS=true`，重置后移除。检查历史档案、最近聊天摘要、头像、卡片、时区与复盘进度。中断的复盘会重新处理，可能产生模型调用费用。

### 3. 回滚

停止新服务，另存升级后产生的数据。恢复升级前镜像和对应部署配置，将未升级的 `$backup/ready` 复制到一个空的数据目录，确保原版本也从该挂载路径读取数据库与头像。核对数量后再开放访问。回滚到旧快照不会包含切换之后的新对话。避免让旧程序直接写入已迁移的数据库。

## 日常维护

- 定期备份 SQLite 与整个上传目录，定期在隔离环境演练恢复。配置 JSON 不包含完整历史及图片文件，默认也不包含模型、语音和 MCP 设置。完整迁移导出含明文凭据，不能发到公开渠道。
- 家长调试采集最多持续 15 分钟，重启后关闭。复盘连续失败 4 次后可在家长看板手动重试。新增、变更或导入的 MCP 工具须在控制台勾选并保存。
- 本地验证可依次运行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm test`、`pnpm build`、`docker build -t buddy:check .` 和 `scripts/check-image.sh buddy:check`。镜像检查使用隔离网络和临时卷，结束后仅移除本次创建的卷。
