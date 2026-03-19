/**
 * MCP HTTP Gateway
 * 将 MCP Server 的 stdio 通信转换为 HTTP API
 * 这样浏览器/任何 HTTP 客户端都可以访问 MCP 功能
 */

import http from 'http';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const PORT = 8080;  // MCP Gateway 端口
const MCP_SERVER_PATH = '/root/.openclaw/workspace/mysql-mcp-server.js';

// MCP Server 进程
let mcpProcess = null;
let messageId = 0;
const pendingCallbacks = new Map();

// ============================================================================
// MCP 通信处理
// ============================================================================

function startMCPProcess() {
    console.log('[Gateway] 启动 MCP Server...');
    
    mcpProcess = spawn('node', [MCP_SERVER_PATH], {
        stdio: ['pipe', 'pipe', 'pipe']
    });
    
    // 读取 MCP Server 输出
    mcpProcess.stdout.on('data', (data) => {
        const message = JSON.parse(data.toString());
        console.log('[Gateway] 收到 MCP 响应:', message.id);
        
        // 调用对应的回调
        const callback = pendingCallbacks.get(message.id);
        if (callback) {
            callback(message);
            pendingCallbacks.delete(message.id);
        }
    });
    
    mcpProcess.stderr.on('data', (data) => {
        console.log('[MCP Log]', data.toString().trim());
    });
    
    mcpProcess.on('error', (err) => {
        console.error('[Gateway] MCP Server 错误:', err);
    });
    
    console.log('[Gateway] ✅ MCP Server 已启动');
}

// 发送消息到 MCP Server
function sendToMCP(method, params = {}) {
    return new Promise((resolve, reject) => {
        const id = ++messageId;
        const message = {
            jsonrpc: '2.0',
            id,
            method,
            params
        };
        
        // 设置超时
        const timeout = setTimeout(() => {
            pendingCallbacks.delete(id);
            reject(new Error('MCP 请求超时'));
        }, 30000);
        
        // 注册回调
        pendingCallbacks.set(id, (response) => {
            clearTimeout(timeout);
            if (response.error) {
                reject(new Error(response.error.message));
            } else {
                resolve(response.result);
            }
        });
        
        // 发送
        mcpProcess.stdin.write(JSON.stringify(message) + '\n');
        console.log('[Gateway] 发送 MCP 请求:', method, 'ID:', id);
    });
}

// 初始化 MCP 连接
async function initializeMCP() {
    const result = await sendToMCP('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: {
            name: 'http-gateway',
            version: '1.0.0'
        }
    });
    console.log('[Gateway] MCP 初始化成功:', result);
    // 跳过 notifications/initialized (某些 MCP 实现不支持)
    return result;
}

// ============================================================================
// HTTP API
// ============================================================================

const server = http.createServer(async (req, res) => {
    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    
    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }
    
    console.log(`[HTTP] ${req.method} ${req.url}`);
    
    // 路由处理
    try {
        if (req.url === '/api/list-tools' && req.method === 'GET') {
            const tools = await sendToMCP('tools/list');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(tools, null, 2));
            return;
        }
        
        if (req.url === '/api/call-tool' && req.method === 'POST') {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', async () => {
                const { name, arguments: args } = JSON.parse(body);
                const result = await sendToMCP('tools/call', { name, arguments: args });
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(result, null, 2));
            });
            return;
        }
        
        if (req.url === '/api/chat' && req.method === 'POST') {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', async () => {
                const { message } = JSON.parse(body);
                const response = await processChat(message);
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ response }, null, 2));
            });
            return;
        }
        
        if (req.url === '/api/status') {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ 
                status: 'ok', 
                mcp: mcpProcess ? 'connected' : 'disconnected',
                timestamp: new Date().toISOString()
            }));
            return;
        }
        
        // 静态文件
        if (req.url === '/' || req.url === '/index.html') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(fs.readFileSync('/root/.openclaw/workspace/mcp-client.html', 'utf-8'));
            return;
        }
        
        res.writeHead(404);
        res.end('Not Found');
    } catch (error) {
        console.error('[HTTP Error]', error);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: error.message }));
    }
});

// ============================================================================
// 聊天处理
// ============================================================================

async function processChat(message) {
    const msgLower = message.toLowerCase();
    
    // 负载/压力检查 - 综合判断
    if (msgLower.includes('负载') || msgLower.includes('负荷') || msgLower.includes('压力') || 
        (msgLower.includes('高不高') && (msgLower.includes('数据库') || msgLower.includes('db')))) {
        // 同时获取连接数和慢查询来判断负载
        const [connections, slowQueries] = await Promise.all([
            sendToMCP('tools/call', { name: 'get_active_connections', arguments: {} }),
            sendToMCP('tools/call', { name: 'get_slow_queries', arguments: { limit: 5 } })
        ]);
        let response = '=== 数据库负载情况 ===\n\n';
        response += extractText(connections) + '\n\n';
        response += '=== 慢查询 (最近 5 条) ===\n' + extractText(slowQueries);
        return response;
    }
    
    // 连接检查 - 更宽松的匹配
    if (msgLower.includes('连接') && (msgLower.includes('查看') || msgLower.includes('当前') || 
        msgLower.includes('活跃') || msgLower.includes('多少') || msgLower.includes('数'))) {
        const result = await sendToMCP('tools/call', { 
            name: 'get_active_connections', 
            arguments: {} 
        });
        return extractText(result);
    }
    
    if (msgLower.includes('统计')) {
        const result = await sendToMCP('tools/call', { 
            name: 'get_connection_stats', 
            arguments: {} 
        });
        return extractText(result);
    }
    
    if (msgLower.includes('慢查询')) {
        const result = await sendToMCP('tools/call', { 
            name: 'get_slow_queries', 
            arguments: { limit: 10 } 
        });
        return extractText(result);
    }
    
    if (msgLower.includes('表信息') || msgLower.includes('表结构')) {
        const result = await sendToMCP('tools/call', { 
            name: 'get_table_info', 
            arguments: { database_name: 'information_schema' } 
        });
        return extractText(result);
    }
    
    // 执行 SQL
    if (msgLower.startsWith('执行 sql') || msgLower.includes('select') || msgLower.includes('show')) {
        let sql = message;
        if (sql.toLowerCase().startsWith('执行 sql:')) {
            sql = sql.substring(7).trim();
        }
        const result = await sendToMCP('tools/call', { 
            name: 'execute_custom_query', 
            arguments: { sql_query: sql } 
        });
        return extractText(result);
    }
    
    // 默认回复
    return `我不太理解 "${message}"\n\n我可以帮你：
• 查看当前数据库连接
• 显示连接统计
• 查看慢查询
• 获取表信息
• 执行 SQL 查询

直接告诉我你想做什么即可。`;
}

function extractText(result) {
    if (result && result.content && Array.isArray(result.content)) {
        return result.content.map(c => c.text).join('\n');
    }
    return JSON.stringify(result, null, 2);
}

// ============================================================================
// 启动
// ============================================================================

async function main() {
    console.log('═'.repeat(60));
    console.log('MCP HTTP Gateway');
    console.log('═'.repeat(60));
    
    // 启动 MCP Server
    startMCPProcess();
    await new Promise(r => setTimeout(r, 1000));
    
    // 初始化 MCP
    await initializeMCP();
    
    // 启动 HTTP 服务
    server.listen(PORT, '127.0.0.1', () => {
        console.log('═'.repeat(60));
        console.log(`✅ HTTP Gateway 已启动`);
        console.log(`访问地址：http://localhost:${PORT}`);
        console.log(`API 文档：http://localhost:${PORT}/api/list-tools`);
        console.log('═'.repeat(60));
    });
}

// 优雅关闭
process.on('SIGINT', async () => {
    console.log('\n[Gateway] 正在关闭...');
    if (mcpProcess) {
        mcpProcess.kill();
    }
    server.close();
    process.exit(0);
});

main().catch(console.error);
