# AI Gateway - 完整部署文档

## 备份时间戳
20260319_105137

## 系统架构

```
用户 → AI 对话页面 → 千问大模型 → 工具调用 → Ansible/SSH → 客户端
                                            ↓
                                      172.26.113.96 (本地)
                                      172.19.33.19 (远程)
```

## 文件清单

| 文件 | 说明 | 必需 |
|------|------|------|
| `ai-gateway.js` | 后端服务 - 集成千问大模型 + 工具调用 | ✅ |
| `ai-chat.html` | 前端页面 - AI 对话界面 | ✅ |
| `ansible_inventory.ini` | Ansible 主机配置 | ✅ |
| `test-ai-gateway.sh` | 测试脚本 | ⭕ |

## 环境要求

- Node.js >= 18
- MySQL 客户端 (用于数据库工具)
- SSH 免密配置 (用于远程主机)
- Ansible (可选，已改用直接 SSH)

## 安装步骤

### 1. 安装 Node.js 依赖
```bash
cd /root/.openclaw/workspace/ai-gateway-complete_20260319_105137
npm install mysql2
```

### 2. 配置环境变量
```bash
export DASHSCOPE_API_KEY=sk-39254dadc67c425a8f895b15c54f9ab5
export MCP_SERVER_HOST=172.26.113.96
export DB_HOST=172.26.113.96
export DB_USER=root
export DB_PASSWORD=admin
```

### 3. 配置 SSH 免密
```bash
# 确保可以免密登录远程主机
ssh-copy-id root@172.19.33.19
```

### 4. 启动服务
```bash
node ai-gateway.js
```

### 5. 访问页面
打开浏览器访问：http://<服务器IP>:8080/chat

## 可用工具

1. `list_connections` - 数据库连接查询
2. `get_wait_events` - 等待事件统计
3. `get_system_load` - 系统负载（CPU/内存/磁盘）
4. `get_process_list` - 进程列表
5. `analyze_slowlog` - 慢查询分析
6. `get_error_log` - 错误日志查询

## 配置说明

### 数据库配置
- 主机：172.26.113.96
- 端口：3306
- 用户：root
- 密码：在 ai-gateway.js 中配置

### 客户端列表
- 172.26.113.96 (本地，使用 localhost 连接)
- 172.19.33.19 (远程，使用 SSH)

### 大模型配置
- 服务商：DashScope (通义千问)
- 模型：qwen-plus
- API Key: sk-39254dadc67c425a8f895b15c54f9ab5

## 示例对话

- "查看数据库当前连接数"
- "查看 172.19.33.19 的负载"
- "查看慢日志"
- "查看数据库错误日志最后 10 行"
- "系统负载高吗"
- "有哪些慢查询"

## 故障排查

### 端口被占用
```bash
lsof -ti:8080 | xargs kill -9
```

### 数据库连接失败
检查 MySQL 用户权限：
```sql
GRANT ALL PRIVILEGES ON *.* TO 'root'@'localhost' IDENTIFIED BY 'admin';
FLUSH PRIVILEGES;
```

### SSH 连接失败
检查免密配置：
```bash
ssh -i /root/.ssh/id_ed25519 root@172.19.33.19 "uptime"
```

## 备份说明

本备份包含运行此功能所需的全部代码和配置文件。
备份时间：20260319_105137
备份位置：/root/.openclaw/workspace/ai-gateway-complete_20260319_105137
