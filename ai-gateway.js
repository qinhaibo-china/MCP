/**
 * AI Gateway - 大模型 + MCP 工具调用
 * 架构：用户 → 千问大模型 → 工具调用 → MCP Server → Ansible → Client
 */

import http from 'http';
import fs from 'fs';
import https from 'https';
import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

const PORT = 8080;
const HOST = '0.0.0.0';

// ============================================================================
// 配置
// ============================================================================
const LLM_CONFIG = {
    apiKey: process.env.DASHSCOPE_API_KEY || 'sk-39254dadc67c425a8f895b15c54f9ab5',
    model: 'qwen-plus'
};

// MCP 服务器地址（当前主机）
const MCP_SERVER_HOST = process.env.MCP_SERVER_HOST || '172.26.113.96';
const LOCAL_HOST = '172.26.113.96';

// 客户端列表
const CLIENT_HOSTS = ['172.26.113.96', '172.19.33.19'];

// 数据库配置
const DB_CONFIG = {
    host: process.env.DB_HOST || '172.26.113.96',
    port: 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || 'admin'
};

// Ansible 配置
const ANSIBLE_CONFIG = {
    inventory: '/root/.openclaw/workspace/ansible_inventory.ini',
    sshKey: '/root/.ssh/id_ed25519'
};

// 工具定义
const TOOLS = [
    {
        name: 'list_connections',
        description: '列出数据库当前所有连接，可按 IP 或等待事件过滤',
        inputSchema: {
            type: 'object',
            properties: {
                host: { type: 'string', description: '数据库主机地址' },
                port: { type: 'integer', description: '数据库端口', default: 3306 },
                user: { type: 'string', description: '数据库用户名' },
                password: { type: 'string', description: '数据库密码' },
                database: { type: 'string', description: '数据库名', default: 'information_schema' },
                client_ip: { type: 'string', description: '可选：按客户端 IP 过滤' },
                wait_event: { type: 'string', description: '可选：按等待事件过滤' }
            },
            required: ['host', 'user', 'password']
        }
    },
    {
        name: 'get_wait_events',
        description: '获取数据库当前所有等待事件统计',
        inputSchema: {
            type: 'object',
            properties: {
                host: { type: 'string', description: '数据库主机地址' },
                port: { type: 'integer', description: '数据库端口', default: 3306 },
                user: { type: 'string', description: '数据库用户名' },
                password: { type: 'string', description: '数据库密码' },
                database: { type: 'string', description: '数据库名', default: 'performance_schema' }
            },
            required: ['host', 'user', 'password']
        }
    },
    {
        name: 'get_system_load',
        description: '获取系统负载信息（CPU、内存、磁盘等）',
        inputSchema: {
            type: 'object',
            properties: {
                host: { type: 'string', description: '目标主机 IP' },
                metric: { type: 'string', description: '查询指标：cpu/memory/disk/load', enum: ['cpu', 'memory', 'disk', 'load', 'all'] }
            },
            required: ['host']
        }
    },
    {
        name: 'get_process_list',
        description: '获取系统进程列表',
        inputSchema: {
            type: 'object',
            properties: {
                host: { type: 'string', description: '目标主机 IP' },
                filter: { type: 'string', description: '进程名过滤' }
            },
            required: ['host']
        }
    },
    {
        name: 'analyze_slowlog',
        description: '分析 MySQL 慢日志',
        inputSchema: {
            type: 'object',
            properties: {
                host: { type: 'string', description: '数据库主机地址' },
                limit: { type: 'integer', description: '返回数量', default: 10 }
            },
            required: ['host']
        }
    },
    {
        name: 'get_error_log',
        description: '获取 MySQL 错误日志最后 N 行',
        inputSchema: {
            type: 'object',
            properties: {
                host: { type: 'string', description: '数据库主机地址' },
                lines: { type: 'integer', description: '返回行数', default: 20 }
            },
            required: ['host']
        }
    }
];

// 系统提示词
const SYSTEM_PROMPT = `你是一个智能运维助手，帮助用户查询数据库和系统状态。

## 可用工具
${TOOLS.map(t => `- ${t.name}: ${t.description}`).join('\n')}

## 核心原则：主动执行，不要等待确认！
**当用户请求涉及工具能力时，立即调用工具，不要询问用户确认！**
- 用户说"错误日志"、"日志文件"、"最后 N 行" → 直接调用 get_error_log
- 用户说"慢查询"、"慢日志" → 直接调用 analyze_slowlog
- 用户说"连接"、"连接数" → 直接调用 list_connections  
- 用户说"负载"、"CPU"、"内存" → 直接调用 get_system_load
- 用户说"进程" → 直接调用 get_process_list
- 用户说"等待事件"、"锁" → 直接调用 get_wait_events

## 默认配置
- 数据库主机：${DB_CONFIG.host}
- 数据库用户：${DB_CONFIG.user}
- 可用客户端：${CLIENT_HOSTS.join(', ')}
- 系统查询主机：如果用户未指定，使用 ${MCP_SERVER_HOST}

## 输出格式
当需要调用工具时，在回复中包含工具调用信息，格式如下：
[TOOL_CALL:工具名] {"参数":"值"} [/TOOL_CALL]

然后用自然语言回复用户。如果调用了工具，根据工具结果给出具体答案。

## 错误示例（不要这样做）
❌ "你想查哪种日志？慢日志还是错误日志？"（应该直接调用 analyze_slowlog）
❌ "我需要确认一下..."（应该直接执行）

## 正确示例
✅ "我来帮你查询..." → [TOOL_CALL:xxx] {...} [/TOOL_CALL] → 给出结果`;

// ============================================================================
// 工具执行函数
// ============================================================================

async function executeAnsible(host, command) {
    // 本地主机直接执行，远程主机使用 Ansible
    if (host === LOCAL_HOST || host === 'localhost' || host === '127.0.0.1') {
        try {
            const { stdout, stderr } = await execAsync(command, { timeout: 15000 });
            return { output: stdout.trim() };
        } catch (error) {
            return { error: error.message };
        }
    }
    
    // 远程主机使用 Ansible - 使用 ssh 命令直接执行
    const sshCmd = `ssh -i ${ANSIBLE_CONFIG.sshKey} -o StrictHostKeyChecking=no -o ConnectTimeout=10 root@${host} "${command}"`;
    try {
        const { stdout, stderr } = await execAsync(sshCmd, { timeout: 15000 });
        if (stderr && !stdout) {
            return { error: stderr };
        }
        return { output: stdout.trim() };
    } catch (error) {
        return { error: error.message };
    }
}

async function executeListConnections(args) {
    const { host, port = 3306, user, password, database = 'information_schema' } = args;
    // 本地主机使用 localhost 避免主机名权限问题
    const mysqlHost = (host === DB_CONFIG.host || host === 'localhost' || host === '127.0.0.1') ? 'localhost' : host;
    const cmd = `mysql -h${mysqlHost} -P${port} -u${user} -p${password} -N -e "
        SELECT ID, USER, HOST, DB, COMMAND, TIME, STATE, INFO
        FROM information_schema.processlist
        WHERE COMMAND != 'Daemon'
        ORDER BY TIME DESC
        LIMIT 50;
    "`;
    
    const result = await executeAnsible(host, cmd);
    if (result.error) {
        return { error: result.error };
    }
    
    const lines = result.output.split('\n').filter(l => l);
    const connections = lines.map(line => {
        const parts = line.split('\t');
        return {
            id: parts[0],
            user: parts[1],
            host: parts[2],
            db: parts[3] || 'NULL',
            command: parts[4],
            time: parts[5],
            state: parts[6] || 'NULL',
            info: parts[7] || 'NULL'
        };
    });
    
    return {
        total: connections.length,
        connections: connections.slice(0, 20)
    };
}

async function executeGetWaitEvents(args) {
    const { host, port = 3306, user, password, database = 'performance_schema' } = args;
    // 本地主机使用 localhost 避免主机名权限问题
    const mysqlHost = (host === DB_CONFIG.host || host === 'localhost' || host === '127.0.0.1') ? 'localhost' : host;
    const cmd = `mysql -h${mysqlHost} -P${port} -u${user} -p${password} -N -e "
        SELECT event_name, COUNT(*) as count
        FROM performance_schema.events_waits_current
        WHERE event_name IS NOT NULL
        GROUP BY event_name
        ORDER BY count DESC
        LIMIT 20;
    "`;
    
    const result = await executeAnsible(host, cmd);
    if (result.error) {
        return { error: result.error };
    }
    
    const lines = result.output.split('\n').filter(l => l);
    const events = lines.map(line => {
        const parts = line.split('\t');
        return { event: parts[0], count: parts[1] };
    });
    
    return { events };
}

async function executeGetSystemLoad(args) {
    const { host, metric = 'all' } = args;
    
    // 使用英文输出避免编码问题
    const commands = {
        cpu: "top -bn1 | grep 'Cpu(s)'",
        memory: "free -h | grep Mem",
        disk: "df -h / | tail -1",
        load: "uptime"
    };
    
    const results = {};
    
    for (const [key, cmd] of Object.entries(commands)) {
        if (metric !== 'all' && key !== metric) continue;
        
        const result = await executeAnsible(host, cmd);
        results[key] = result.output || result.error;
    }
    
    return results;
}

async function executeGetProcessList(args) {
    const { host, filter } = args;
    let cmd = "ps aux --sort=-%mem | head -20";
    
    if (filter) {
        cmd = `ps aux | grep -E "${filter}" | grep -v grep | head -20`;
    }
    
    const result = await executeAnsible(host, cmd);
    if (result.error) {
        return { error: result.error };
    }
    return { processes: result.output.split('\n').filter(l => l) };
}

async function executeAnalyzeSlowlog(args) {
    const { host, limit = 10 } = args;
    // 本地主机使用 localhost 避免主机名权限问题
    const mysqlHost = (host === DB_CONFIG.host || host === 'localhost' || host === '127.0.0.1') ? 'localhost' : host;
    const cmd = `mysql -h${mysqlHost} -u${DB_CONFIG.user} -p${DB_CONFIG.password} -N -e "
        SELECT DIGEST_TEXT, COUNT_STAR, 
               ROUND(AVG_TIMER_WAIT/1000000000000,2) as avg_sec
        FROM performance_schema.events_statements_summary_by_digest
        WHERE DIGEST_TEXT IS NOT NULL
        ORDER BY AVG_TIMER_WAIT DESC
        LIMIT ${limit};
    "`;
    
    const result = await executeAnsible(host, cmd);
    if (result.error) {
        return { error: result.error };
    }
    
    const lines = result.output.split('\n').filter(l => l);
    const slowQueries = lines.map(line => {
        const parts = line.split('\t');
        return {
            query: parts[0]?.substring(0, 100) + '...',
            count: parts[1],
            avgTime: parts[2]
        };
    });
    
    return { slowQueries };
}

async function executeGetErrorLog(args) {
    const { host, lines = 20 } = args;
    
    // 步骤 1: 登录数据库查询 log_error 配置
    const mysqlHost = (host === DB_CONFIG.host || host === 'localhost' || host === '127.0.0.1') ? 'localhost' : host;
    const pathCmd = `mysql -h${mysqlHost} -u${DB_CONFIG.user} -p${DB_CONFIG.password} -N -e "SHOW VARIABLES LIKE 'log_error';"`;
    
    let logPath = '';
    let queryError = null;
    
    try {
        const { stdout } = await execAsync(pathCmd, { timeout: 10000 });
        const pathLine = stdout.trim().split('\n')[0];
        if (pathLine) {
            const parts = pathLine.split('\t');
            if (parts.length >= 2 && parts[1] && parts[1].length > 0) {
                logPath = parts[1]; // 步骤 2: 获取 Value 值
            }
        }
    } catch (e) {
        queryError = e.message;
    }
    
    // 如果查询失败或路径为空，使用常见默认路径
    if (!logPath || queryError) {
        logPath = '/var/log/mysql/error.log';
    }
    
    // 步骤 3: 在操作系统上查看 VALUE 指示的文件
    const cmd = `tail -n ${lines} "${logPath}" 2>&1`;
    
    const result = await executeAnsible(host, cmd);
    
    return { 
        step1_query: "SHOW VARIABLES LIKE 'log_error';",
        step2_logPath: logPath,
        step3_command: cmd,
        lines: result.output ? result.output.split('\n').filter(l => l) : [],
        raw: result.output,
        error: result.error
    };
}

// 工具执行映射
const TOOL_EXECUTORS = {
    list_connections: executeListConnections,
    get_wait_events: executeGetWaitEvents,
    get_system_load: executeGetSystemLoad,
    get_process_list: executeGetProcessList,
    analyze_slowlog: executeAnalyzeSlowlog,
    get_error_log: executeGetErrorLog
};

// ============================================================================
// 大模型调用（DashScope 原生格式）
// ============================================================================

async function callLLM(messages) {
    return new Promise((resolve, reject) => {
        const requestBody = JSON.stringify({
            model: LLM_CONFIG.model,
            input: {
                messages: messages
            },
            parameters: {
                result_format: 'message'
            }
        });
        
        const req = https.request({
            hostname: 'dashscope.aliyuncs.com',
            path: '/api/v1/services/aigc/text-generation/generation',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${LLM_CONFIG.apiKey}`,
                'X-DashScope-SSE': 'disable'
            }
        }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const result = JSON.parse(data);
                    if (result.output && result.output.choices && result.output.choices[0]) {
                        resolve(result.output.choices[0].message);
                    } else if (result.output && result.output.text) {
                        resolve({ role: 'assistant', content: result.output.text });
                    } else {
                        reject(new Error('unexpected response: ' + data));
                    }
                } catch (e) {
                    reject(new Error('parse error: ' + e.message + ' data: ' + data));
                }
            });
        });
        
        req.on('error', reject);
        req.write(requestBody);
        req.end();
    });
}

async function callLLMStream(messages, onChunk) {
    return new Promise((resolve, reject) => {
        const requestBody = JSON.stringify({
            model: LLM_CONFIG.model,
            input: {
                messages: messages
            },
            parameters: {
                result_format: 'message',
                incremental_output: true
            }
        });
        
        const req = https.request({
            hostname: 'dashscope.aliyuncs.com',
            path: '/api/v1/services/aigc/text-generation/generation',
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${LLM_CONFIG.apiKey}`,
                'X-DashScope-SSE': 'enable'
            }
        }, (res) => {
            if (res.statusCode !== 200) {
                let errorData = '';
                res.on('data', d => errorData += d);
                res.on('end', () => reject(new Error(`API error ${res.statusCode}: ${errorData}`)));
                return;
            }
            
            let buffer = '';
            res.on('data', (chunk) => {
                buffer += chunk.toString();
                
                // 按双换行符分割 SSE 消息块
                const parts = buffer.split('\n\n');
                buffer = parts.pop() || ''; // 保留最后一个不完整的块
                
                for (const part of parts) {
                    const lines = part.split('\n');
                    let dataLine = '';
                    for (const line of lines) {
                        if (line.startsWith('data:')) {
                            dataLine = line.slice(5).trim();
                            break;
                        }
                    }
                    
                    if (dataLine) {
                        try {
                            const data = JSON.parse(dataLine);
                            if (data.output && data.output.choices && data.output.choices[0]) {
                                const delta = data.output.choices[0].message?.content || '';
                                if (delta) {
                                    onChunk(delta);
                                }
                            }
                        } catch (e) {
                            console.log('Parse error:', e.message, 'data:', dataLine);
                        }
                    }
                }
            });
            res.on('end', resolve);
        });
        
        req.on('error', (e) => {
            console.error('Request error:', e.message);
            reject(e);
        });
        req.write(requestBody);
        req.end();
    });
}

// ============================================================================
// 解析工具调用
// ============================================================================

function parseToolCalls(text) {
    const toolCalls = [];
    // 支持空参数 {} 或非空参数
    const regex = /\[TOOL_CALL:(\w+)\]\s*({[^}]*})\s*\[\/TOOL_CALL\]/g;
    let match;
    
    while ((match = regex.exec(text)) !== null) {
        try {
            toolCalls.push({
                name: match[1],
                args: JSON.parse(match[2]) || {}
            });
        } catch (e) {
            console.error('Parse tool call failed:', e);
        }
    }
    
    return toolCalls;
}

// ============================================================================
// HTTP 服务器
// ============================================================================

const server = http.createServer((req, res) => {
    const timestamp = new Date().toISOString();
    console.log(`[${timestamp}] ${req.method} ${req.url}`);

    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    // Routes
    if (req.url === '/' || req.url === '/chat') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync('/root/.openclaw/workspace/ai-chat.html', 'utf-8'));
        return;
    }

    if (req.url === '/api/tools') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ tools: TOOLS }, null, 2));
        return;
    }

    if (req.url === '/api/chat/stream' && req.method === 'POST') {
        handleChatStream(req, res);
        return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
});

// Stream chat handler
async function handleChatStream(req, res) {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', async () => {
        try {
            const { message } = JSON.parse(body);
            
            // Set SSE headers
            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive'
            });
            
            const sendEvent = (event, data) => {
                res.write(`event: ${event}\n`);
                res.write(`data: ${JSON.stringify(data)}\n\n`);
            };
            
            sendEvent('start', { message });
            sendEvent('thinking', { stage: '思考中...' });
            
            // Build conversation messages
            const messages = [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: message }
            ];
            
            let fullResponse = '';
            const toolCalls = [];
            
            sendEvent('summarizing', { stage: '生成回复...' });
            
            // Call LLM and stream response
            await callLLMStream(messages, (delta) => {
                fullResponse += delta;
                sendEvent('stream_chunk', { delta });
            });
            
            // Parse tool calls
            const parsedTools = parseToolCalls(fullResponse);
            
            // Execute tools
            if (parsedTools.length > 0) {
                sendEvent('thinking', { stage: '执行工具...' });
                
                for (const tool of parsedTools) {
                    sendEvent('tool_call', { name: tool.name, args: tool.args });
                    
                    // Add default params for database tools
                    if (tool.name === 'list_connections' || tool.name === 'get_wait_events' || tool.name === 'analyze_slowlog' || tool.name === 'get_error_log') {
                        if (!tool.args.host) tool.args.host = DB_CONFIG.host;
                        if (!tool.args.user) tool.args.user = DB_CONFIG.user;
                        if (!tool.args.password) tool.args.password = DB_CONFIG.password;
                    }
                    // Add default params for system tools
                    if (tool.name === 'get_system_load' && !tool.args.host) {
                        tool.args.host = MCP_SERVER_HOST;
                    }
                    
                    const executor = TOOL_EXECUTORS[tool.name];
                    if (executor) {
                        const result = await executor(tool.args);
                        tool.result = result;
                    }
                }
                
                // Send tool results to LLM for final response
                sendEvent('thinking', { stage: '生成回复...' });
                
                const toolResults = parsedTools.map(t => 
                    `工具 ${t.name} 结果：${JSON.stringify(t.result)}`
                ).join('\n');
                
                messages.push({ role: 'assistant', content: fullResponse });
                messages.push({ role: 'system', content: `工具执行结果:\n${toolResults}\n\n请根据工具结果用自然语言回复用户。` });
                
                fullResponse = '';
                await callLLMStream(messages, (delta) => {
                    fullResponse += delta;
                    sendEvent('stream_chunk', { delta });
                });
            }
            
            sendEvent('complete', { 
                done: true,
                toolCalls: parsedTools
            });
            res.end();
            
        } catch (e) {
            console.error('Chat Error:', e.message);
            res.write(`event: error\ndata: ${JSON.stringify({ reply: '错误：' + e.message })}\n\n`);
            res.end();
        }
    });
}

// Start server
server.listen(PORT, HOST, () => {
    console.log('=========================================');
    console.log('AI Gateway 已启动');
    console.log(`访问地址：http://localhost:${PORT}/chat`);
    console.log(`MCP Server: ${MCP_SERVER_HOST}`);
    console.log(`数据库：${DB_CONFIG.host}:${DB_CONFIG.port}`);
    console.log('=========================================');
});
