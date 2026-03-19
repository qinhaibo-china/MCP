/**
 * MCP Web UI Server
 * 简单的 Web 界面用于访问 MCP 功能
 */

import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createPool } from 'mysql2/promise';
import https from 'https';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 8080;
const HOST = '0.0.0.0';

// ============================================================================
// MySQL 数据库配置 - 请修改这里
// ============================================================================
const DB_CONFIG = {
    host: 'localhost',      // 数据库地址
    port: 3306,             // 数据库端口
    user: 'root',           // 数据库用户名
    password: 'admin',      // 数据库密码
    database: 'information_schema'  // 默认数据库
};

// ============================================================================
// 大模型配置 - DashScope (通义千问)
// ============================================================================
const LLM_CONFIG = {
    apiKey: process.env.DASHSCOPE_API_KEY || 'sk-default',  // 从环境变量获取
    model: 'qwen-plus',  // 通义千问模型
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1'
};

// 创建数据库连接池
let dbPool = null;
function getPool() {
    if (!dbPool) {
        dbPool = createPool(DB_CONFIG);
    }
    return dbPool;
}

// HTML 页面
const HTML_PAGE = `
<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>MCP Web UI</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #1a1a2e; color: #eee; padding: 20px; }
        .container { max-width: 1200px; margin: 0 auto; }
        h1 { color: #00d9ff; margin-bottom: 20px; }
        .card { background: #16213e; border-radius: 8px; padding: 20px; margin-bottom: 20px; }
        .card h2 { color: #00d9ff; margin-bottom: 15px; font-size: 1.2em; }
        button { background: #00d9ff; color: #1a1a2e; border: none; padding: 10px 20px; border-radius: 5px; cursor: pointer; margin: 5px; font-weight: bold; }
        button:hover { background: #00b8d4; }
        pre { background: #0f0f23; padding: 15px; border-radius: 5px; overflow-x: auto; white-space: pre-wrap; }
        .status { padding: 10px; border-radius: 5px; margin: 10px 0; }
        .status.ok { background: #00c853; color: #000; }
        .status.error { background: #ff5252; color: #fff; }
        input, textarea { width: 100%; padding: 10px; margin: 5px 0; border-radius: 5px; border: 1px solid #333; background: #0f0f23; color: #eee; }
        label { display: block; margin-top: 10px; color: #aaa; }
    </style>
</head>
<body>
    <div class="container">
        <h1>MCP Web UI</h1>
        
        <div class="card">
            <h2>服务器状态</h2>
            <div id="status" class="status ok">服务运行中</div>
            <p>监听端口：<strong>8080</strong></p>
            <p>绑定地址：<strong>0.0.0.0</strong></p>
        </div>

        <div class="card">
            <h2>MySQL 连接测试</h2>
            <button onclick="testConnection()">测试数据库连接</button>
            <pre id="dbResult">点击按钮测试...</pre>
        </div>

        <div class="card">
            <h2>SQL 查询</h2>
            <label>SQL 语句:</label>
            <textarea id="sqlQuery" rows="3" placeholder="SELECT * FROM information_schema.tables LIMIT 5"></textarea>
            <button onclick="executeQuery()">执行查询</button>
            <pre id="queryResult">等待执行...</pre>
        </div>

        <div class="card">
            <h2>可用工具</h2>
            <button onclick="listTools()">获取工具列表</button>
            <pre id="toolsResult">点击获取...</pre>
        </div>
    </div>

    <script>
        async function testConnection() {
            const result = document.getElementById('dbResult');
            result.textContent = '连接中...';
            try {
                const res = await fetch('/api/db/test', { method: 'POST' });
                const data = await res.json();
                result.textContent = JSON.stringify(data, null, 2);
            } catch (e) {
                result.textContent = '错误：' + e.message;
            }
        }

        async function executeQuery() {
            const query = document.getElementById('sqlQuery').value;
            const result = document.getElementById('queryResult');
            if (!query) { result.textContent = '请输入 SQL 语句'; return; }
            result.textContent = '执行中...';
            try {
                const res = await fetch('/api/db/query', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ query })
                });
                const data = await res.json();
                result.textContent = JSON.stringify(data, null, 2);
            } catch (e) {
                result.textContent = '错误：' + e.message;
            }
        }

        async function listTools() {
            const result = document.getElementById('toolsResult');
            result.textContent = '获取中...';
            try {
                const res = await fetch('/api/tools', { method: 'GET' });
                const data = await res.json();
                result.textContent = JSON.stringify(data, null, 2);
            } catch (e) {
                result.textContent = '错误：' + e.message;
            }
        }
    </script>
</body>
</html>
`;

const server = http.createServer((req, res) => {
    const timestamp = new Date().toISOString();
    console.log('[' + timestamp + '] ' + req.method + ' ' + req.url);

    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    // 路由
    if (req.url === '/web-ui.html' || req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(HTML_PAGE);
        return;
    }
    
    if (req.url === '/chat-ui.html' || req.url === '/chat') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync('/root/.openclaw/workspace/streaming-client.html', 'utf-8'));
        return;
    }

    if (req.url === '/api/db/test' && req.method === 'POST') {
        testDatabaseConnection(res);
        return;
    }

    if (req.url === '/api/db/query' && req.method === 'POST') {
        let body = '';
        req.on('data', chunk => { body += chunk; });
        req.on('end', () => {
            try {
                const { query } = JSON.parse(body);
                executeQuery(res, query);
            } catch (e) {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Invalid JSON' }, null, 2));
            }
        });
        return;
    }

    if (req.url === '/api/tools') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            tools: [
                { name: 'get_active_connections', description: '获取活跃连接' },
                { name: 'get_connection_stats', description: '获取连接统计' }
            ]
        }, null, 2));
        return;
    }

    if (req.url === '/api/status') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() }));
        return;
    }

    if (req.url === '/api/chat' && req.method === 'POST') {
        handleChat(req, res);
        return;
    }

    if (req.url === '/api/chat/stream' && req.method === 'POST') {
        handleChatStream(req, res);
        return;
    }

    res.writeHead(404);
    res.end('Not Found');
});

// 数据库连接测试
async function testDatabaseConnection(res) {
    try {
        const pool = getPool();
        const connection = await pool.getConnection();
        await connection.ping();
        connection.release();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'success',
            message: '数据库连接成功',
            config: {
                host: DB_CONFIG.host,
                port: DB_CONFIG.port,
                user: DB_CONFIG.user,
                database: DB_CONFIG.database
            }
        }, null, 2));
    } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'error',
            message: error.message
        }, null, 2));
    }
}

// 执行 SQL 查询
async function executeQuery(res, query) {
    try {
        const pool = getPool();
        const [rows] = await pool.query(query);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'success',
            rows: rows
        }, null, 2));
    } catch (error) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            status: 'error',
            message: error.message
        }, null, 2));
    }
}

// 聊天处理
async function handleChat(req, res) {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
        try {
            const { message } = JSON.parse(body);
            const response = await processMessage(message);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ response }));
        } catch (e) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: e.message }));
        }
    });
}

// 处理用户消息
async function processMessage(message) {
    const pool = getPool();
    const msgLower = message.toLowerCase();
    
    // 查看连接
    if (msgLower.includes('连接') && (msgLower.includes('查看') || msgLower.includes('当前'))) {
        const results = await pool.query(`
            SELECT ID, USER, HOST, DB, COMMAND, TIME, STATE, INFO
            FROM information_schema.processlist
            WHERE COMMAND != 'Daemon'
            ORDER BY TIME DESC
        `);
        if (results.length === 0) return '当前没有活跃连接';
        
        let text = `📊 当前活跃连接 (共 ${results.length} 个)\n\n`;
        results.forEach((row, i) => {
            text += `[${i+1}] ID:${row.ID} | ${row.USER}@${row.HOST} | ${row.COMMAND} | ${row.TIME}s\n`;
        });
        return text;
    }
    
    // 连接统计
    if (msgLower.includes('统计')) {
        const stats = await pool.query(`
            SELECT COUNT(*) as total, COUNT(DISTINCT USER) as users,
                   COUNT(DISTINCT HOST) as hosts, MAX(TIME) as max_time
            FROM information_schema.processlist WHERE COMMAND != 'Daemon'
        `);
        return `📈 连接统计:\n• 总连接：${stats[0].total}\n• 用户数：${stats[0].users}\n• 主机数：${stats[0].hosts}\n• 最长：${stats[0].max_time}s`;
    }
    
    // 慢查询
    if (msgLower.includes('慢查询')) {
        try {
            const results = await pool.query(`
                SELECT DIGEST_TEXT, COUNT_STAR, 
                       ROUND(AVG_TIMER_WAIT/1000000000000,2) as avg_sec
                FROM performance_schema.events_statements_summary_by_digest
                WHERE DIGEST_TEXT IS NOT NULL
                ORDER BY AVG_TIMER_WAIT DESC LIMIT 5
            `);
            if (results.length === 0) return '没有慢查询记录';
            let text = '🐢 Top 5 慢查询:\n\n';
            results.forEach((row, i) => {
                text += `[${i+1}] ${row.avg_sec}s | ${row.COUNT_STAR}次\n`;
            });
            return text;
        } catch (e) {
            return 'performance_schema 可能未启用';
        }
    }
    
    // 显示数据库
    if (msgLower.includes('database') || msgLower.includes('数据库')) {
        const results = await pool.query('SHOW DATABASES');
        return '📁 数据库列表:\n' + results.map(r => `• ${r.Database}`).join('\n');
    }
    
    // 执行 SQL
    if (msgLower.startsWith('执行 sql') || msgLower.startsWith('select') || msgLower.startsWith('show')) {
        let sql = message;
        if (sql.toLowerCase().startsWith('执行 sql:')) {
            sql = sql.substring(7).trim();
        }
        try {
            const [rows] = await pool.query(sql);
            if (Array.isArray(rows) && rows.length > 0) {
                let text = '✅ 查询结果:\n\n```\n';
                text += Object.keys(rows[0]).join(' | ') + '\n';
                text += '---\n';
                rows.slice(0, 20).forEach(row => {
                    text += Object.values(row).join(' | ') + '\n';
                });
                text += '```';
                if (rows.length > 20) text += `\n(显示 20/${rows.length} 行)`;
                return text;
            }
            return '✅ 执行成功';
        } catch (e) {
            return `❌ SQL 错误：${e.message}`;
        }
    }
    
    // 表结构
    if (msgLower.includes('表结构') || msgLower.includes('show tables')) {
        const results = await pool.query('SHOW TABLES FROM information_schema');
        return '📋 表列表:\n' + results.map(r => `• ${Object.values(r)[0]}`).join('\n');
    }
    
    // 默认回复
    return `我不太理解 "${message}"\n\n我可以帮你:\n• 查看当前数据库连接\n• 显示连接统计\n• 查看慢查询\n• 执行 SQL 查询\n• 显示数据库/表列表`;
}

server.listen(PORT, HOST, () => {
    console.log('=========================================');
    console.log('MCP Web UI Server 已启动');
    console.log('访问地址：http://localhost:' + PORT + '/web-ui.html');
    console.log('数据库配置：' + DB_CONFIG.host + ':' + DB_CONFIG.port);
    console.log('=========================================');
});

// 调用大模型 API (DashScope 兼容 OpenAI 格式)
async function callLLMStream(messages, onChunk) {
    return new Promise((resolve, reject) => {
        const requestBody = JSON.stringify({
            model: LLM_CONFIG.model,
            messages: messages,
            stream: true
        });
        
        const req = https.request({
            hostname: 'dashscope.aliyuncs.com',
            path: '/compatible-mode/v1/chat/completions',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${LLM_CONFIG.apiKey}`
            }
        }, (res) => {
            res.on('data', (chunk) => {
                const lines = chunk.toString().split('\n');
                for (const line of lines) {
                    if (line.startsWith('data: ') && line !== 'data: [DONE]') {
                        try {
                            const data = JSON.parse(line.slice(6));
                            const delta = data.choices?.[0]?.delta?.content || '';
                            if (delta) onChunk(delta);
                        } catch (e) {}
                    }
                }
            });
            res.on('end', resolve);
        });
        
        req.on('error', reject);
        req.write(requestBody);
        req.end();
    });
}

// 流式聊天处理 - 调用大模型
async function handleChatStream(req, res) {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
        try {
            const { message } = JSON.parse(body);
            
            // 设置 SSE 响应头
            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive'
            });
            
            const sendEvent = (event, data) => {
                res.write(`event: ${event}\n`);
                res.write(`data: ${JSON.stringify(data)}\n\n`);
            };
            
            // 发送开始事件
            sendEvent('start', { message });
            sendEvent('thinking', { stage: '思考中...' });
            
            // 构建对话消息
            const messages = [
                { role: 'system', content: '你是一个有用的 AI 助手，用简洁友好的中文回复。' },
                { role: 'user', content: message }
            ];
            
            sendEvent('summarizing', { stage: '生成回复...' });
            
            // 调用大模型并流式返回
            await callLLMStream(messages, (delta) => {
                sendEvent('stream_chunk', { delta });
            });
            
            // 发送完成事件
            sendEvent('complete', { done: true });
            res.end();
            
        } catch (e) {
            console.error('LLM Error:', e.message);
            res.write(`event: error\ndata: ${JSON.stringify({ reply: '大模型调用失败：' + e.message })}\n\n`);
            res.end();
        }
    });
}
