/**
 * MCP HTTP Gateway with AI Intent Recognition + Streaming
 * 使用 Qwen 大模型理解用户意图，自动路由到工具
 * 支持 SSE 流式响应，实时显示执行进度
 */

import http from 'http';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { isIpAllowed, getServerByIp, SERVER_LIST } from './server-list.js';

const PORT = 8080;
const MCP_SERVER_PATH = '/root/.openclaw/workspace/mysql-mcp-server.js';
const QWEN_API_KEY = 'sk-sp-639f04f5fc0e4f15a83ce15468e72a2c';
const QWEN_API_URL = 'https://coding.dashscope.aliyuncs.com/v1/chat/completions';
const QWEN_MODEL = 'qwen3.5-plus';

let mcpProcess = null;
let messageId = 0;
const pendingCallbacks = new Map();
let availableTools = [];

// ============================================================================
// Qwen API 调用 (支持流式)
// ============================================================================

async function callQwen(messages, tools = null, stream = false) {
    const body = {
        model: QWEN_MODEL,
        messages,
        temperature: 0.1,
        max_tokens: 2000,
        stream
    };
    
    if (tools) {
        body.tools = tools;
        body.tool_choice = 'auto';
    }
    
    const response = await fetch(QWEN_API_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${QWEN_API_KEY}`
        },
        body: JSON.stringify(body)
    });
    
    if (!response.ok) {
        const error = await response.text();
        throw new Error(`Qwen API error: ${response.status} - ${error}`);
    }
    
    if (stream) {
        return response.body; // 返回可读流
    }
    
    return await response.json();
}

// 解析 SSE 流 (Qwen/DashScope 格式)
async function * parseSSEStream(stream) {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        
        const chunk = decoder.decode(value, { stream: true });
        buffer += chunk;
        
        // 按行处理
        const lines = buffer.split('\n');
        buffer = lines.pop() || ''; // 保留最后一行可能不完整的
        
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith(':')) continue; // 跳过空行和注释
            
            if (trimmed.startsWith('data: ')) {
                const data = trimmed.slice(6);
                if (data === '[DONE]') return;
                try {
                    const parsed = JSON.parse(data);
                    yield parsed;
                } catch (e) {
                    console.log('[SSE Parse Error]', e, 'data:', data);
                }
            }
        }
    }
    
    // 处理剩余缓冲
    if (buffer.trim()) {
        const trimmed = buffer.trim();
        if (trimmed.startsWith('data: ')) {
            const data = trimmed.slice(6);
            if (data !== '[DONE]') {
                try {
                    yield JSON.parse(data);
                } catch {}
            }
        }
    }
}

// ============================================================================
// MCP 通信处理
// ============================================================================

function startMCPProcess() {
    console.log('[Gateway] 启动 MCP Server...');
    
    mcpProcess = spawn('node', [MCP_SERVER_PATH], {
        stdio: ['pipe', 'pipe', 'pipe']
    });
    
    mcpProcess.stdout.on('data', (data) => {
        const message = JSON.parse(data.toString());
        console.log('[Gateway] 收到 MCP 响应:', message.id);
        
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

function sendToMCP(method, params = {}) {
    return new Promise((resolve, reject) => {
        const id = ++messageId;
        const message = {
            jsonrpc: '2.0',
            id,
            method,
            params
        };
        
        const timeout = setTimeout(() => {
            pendingCallbacks.delete(id);
            reject(new Error('MCP 请求超时'));
        }, 30000);
        
        pendingCallbacks.set(id, (response) => {
            clearTimeout(timeout);
            if (response.error) {
                reject(new Error(response.error.message));
            } else {
                resolve(response.result);
            }
        });
        
        mcpProcess.stdin.write(JSON.stringify(message) + '\n');
        console.log('[Gateway] 发送 MCP 请求:', method, 'ID:', id);
    });
}

async function initializeMCP() {
    const result = await sendToMCP('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: {
            name: 'http-gateway',
            version: '2.1.0-streaming'
        }
    });
    console.log('[Gateway] MCP 初始化成功:', result);
    return result;
}

// ============================================================================
// AI 意图识别
// ============================================================================

async function processChatWithAI(message, sendEvent) {
    console.log('[AI] 处理用户输入:', message);
    
    // 发送开始事件
    if (sendEvent) {
        sendEvent('start', { message });
    }
    
    // 前置检查：检测用户是否提到了远程 IP/主机
    const ipPattern = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
    
    const hasIP = ipPattern.test(message);
    const matchedIP = message.match(ipPattern)?.[0];
    
    // 检查 IP 是否在允许列表中
    const isAllowed = matchedIP ? isIpAllowed(matchedIP) : true;
    
    console.log('[Check] hasIP:', hasIP, 'matchedIP:', matchedIP, 'isAllowed:', isAllowed, 'message:', message);
    
    // 如果 IP 不在允许列表中，拦截
    if (hasIP && !isAllowed) {
        const allowedServers = SERVER_LIST.filter(s => s.enabled);
        
        const reply = `⚠️ 无法访问该服务器

服务器 **${matchedIP}** 不在允许访问的列表中。

**我可以访问的服务器：**
${allowedServers.map(s => `• ${s.name} (${s.ip})`).join('\n')}

**我可以帮你：**
• 查看上述服务器的负载情况
• 监控上述服务器的数据库
• 分析上述服务器的性能

如需添加新服务器，请编辑 \`server-list.js\` 配置文件。`;
        
        if (sendEvent) {
            sendEvent('message', { content: reply });
        }
        return reply;
    }
    
    // 第一步：让大模型分析意图并选择工具
    const systemPrompt = `你是一个 MySQL 数据库智能助手。你有以下工具可用：

${JSON.stringify(availableTools, null, 2)}

⚠️ 重要限制：
- 所有工具只能访问**本地服务器** (localhost/127.0.0.1)
- 无法访问远程服务器或指定 IP 的机器
- 如果用户提到远程 IP/主机名，必须直接说明无法访问，不要调用工具

请分析用户的问题，决定需要调用哪些工具。规则：
1. 如果问题需要多个工具（如"负载情况"需要连接数 + 慢查询），可以调用多个
2. 如果不需要工具（如打招呼），直接回复
3. 如果用户提到远程 IP/主机名，直接回复无法访问，不要调用工具
4. 如果问题超出能力范围（如访问其他服务器），直接说明限制
3. 只调用与问题相关的工具，不要多余调用
4. 参数要根据用户输入合理推断

用 JSON 格式回复：
{
  "thought": "你的思考过程",
  "tools_to_call": [
    {"name": "工具名", "arguments": {...}}
  ],
  "direct_reply": "如果不需要工具，直接回复的内容"
}`;

    try {
        if (sendEvent) sendEvent('thinking', { stage: '分析意图' });
        
        const response = await callQwen([
            { role: 'system', content: systemPrompt },
            { role: 'user', content: message }
        ]);
        
        const content = response.choices[0].message.content;
        console.log('[AI] 大模型分析:', content);
        
        if (sendEvent) sendEvent('thinking_result', { content });
        
        // 解析大模型的决策
        let decision;
        try {
            decision = JSON.parse(content);
        } catch {
            if (sendEvent) sendEvent('message', { content });
            return content;
        }
        
        // 如果有直接回复，返回
        if (decision.direct_reply) {
            if (sendEvent) sendEvent('message', { content: decision.direct_reply });
            return decision.direct_reply;
        }
        
        // 执行工具调用
        if (decision.tools_to_call && decision.tools_to_call.length > 0) {
            const results = [];
            
            if (sendEvent) {
                sendEvent('tools_start', { 
                    count: decision.tools_to_call.length,
                    tools: decision.tools_to_call.map(t => t.name)
                });
            }
            
            // 并行执行所有工具调用，每个工具单独发送进度
            const promises = decision.tools_to_call.map(async (toolCall, index) => {
                console.log('[AI] 调用工具:', toolCall.name, toolCall.arguments);
                
                if (sendEvent) {
                    sendEvent('tool_call', { 
                        index,
                        name: toolCall.name, 
                        arguments: toolCall.arguments,
                        status: 'started'
                    });
                }
                
                const startTime = Date.now();
                
                try {
                    const result = await sendToMCP('tools/call', {
                        name: toolCall.name,
                        arguments: toolCall.arguments || {}
                    });
                    
                    const duration = Date.now() - startTime;
                    const data = extractText(result);
                    
                    if (sendEvent) {
                        sendEvent('tool_result', { 
                            index,
                            name: toolCall.name,
                            success: true,
                            duration,
                            preview: data.substring(0, 200) + (data.length > 200 ? '...' : '')
                        });
                    }
                    
                    return {
                        tool: toolCall.name,
                        success: true,
                        data
                    };
                } catch (err) {
                    if (sendEvent) {
                        sendEvent('tool_result', { 
                            index,
                            name: toolCall.name,
                            success: false,
                            error: err.message
                        });
                    }
                    
                    return {
                        tool: toolCall.name,
                        success: false,
                        error: err.message
                    };
                }
            });
            
            const toolResults = await Promise.all(promises);
            
            if (sendEvent) {
                sendEvent('tools_complete', { 
                    count: toolResults.length,
                    success: toolResults.filter(r => r.success).length,
                    failed: toolResults.filter(r => !r.success).length
                });
            }
            
            // 第二步：让大模型总结结果 (流式)
            if (sendEvent) sendEvent('summarizing', { stage: '生成回复' });
            
            const summaryPrompt = `用户问题：${message}

工具执行结果：
${JSON.stringify(toolResults, null, 2)}

请用自然语言总结结果，回答用户的问题。如果是数据，用清晰的格式展示。`;

            // 使用流式响应
            const stream = await callQwen([
                { role: 'system', content: '你是一个专业的数据库助手，用清晰、简洁的中文回答用户问题。' },
                { role: 'user', content: summaryPrompt }
            ], null, true);
            
            let fullContent = '';
            let firstChunk = true;
            
            for await (const chunk of parseSSEStream(stream)) {
                // Qwen 格式：delta.content 或 delta.reasoning_content
                const delta = chunk.choices?.[0]?.delta?.content || 
                             chunk.choices?.[0]?.delta?.reasoning_content || 
                             '';
                if (delta) {
                    fullContent += delta;
                    if (sendEvent) {
                        sendEvent('stream_chunk', { 
                            delta,
                            isFirst: firstChunk
                        });
                        firstChunk = false;
                    }
                }
            }
            
            if (sendEvent) sendEvent('complete', { content: fullContent });
            
            return fullContent;
        }
        
        const reply = decision.thought || '我没有理解你的问题，请换个方式问我。';
        if (sendEvent) sendEvent('message', { content: reply });
        return reply;
        
    } catch (err) {
        console.error('[AI] 错误:', err);
        const errorReply = `AI 处理出错：${err.message}\n\n你可以直接问我具体的数据库问题，比如：
- 当前有多少连接？
- 有没有慢查询？
- 数据库负载高吗？`;
        if (sendEvent) sendEvent('error', { error: err.message, reply: errorReply });
        return errorReply;
    }
}

function extractText(result) {
    if (result && result.content && Array.isArray(result.content)) {
        return result.content.map(c => c.text).join('\n');
    }
    return JSON.stringify(result, null, 2);
}

// ============================================================================
// HTTP API
// ============================================================================

const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    
    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }
    
    console.log(`[HTTP] ${req.method} ${req.url}`);
    
    try {
        if (req.url === '/api/list-tools' && req.method === 'GET') {
            const tools = await sendToMCP('tools/list');
            availableTools = tools.tools || [];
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
        
        // SSE 流式聊天接口
        if (req.url === '/api/chat/stream' && req.method === 'POST') {
            console.log('[HTTP] 进入流式接口');
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', async () => {
                console.log('[HTTP] 收到消息:', body);
                const { message } = JSON.parse(body);
                
                // 确保使用最新的工具列表
                if (availableTools.length === 0) {
                    try {
                        const tools = await sendToMCP('tools/list');
                        availableTools = tools.tools || [];
                    } catch (err) {
                        console.error('[HTTP] 刷新工具列表失败:', err);
                    }
                }
                
                // 设置 SSE 响应头
                res.writeHead(200, {
                    'Content-Type': 'text/event-stream',
                    'Cache-Control': 'no-cache',
                    'Connection': 'keep-alive',
                    'X-Accel-Buffering': 'no'
                });
                
                // SSE 发送函数
                const sendEvent = (type, data) => {
                    const event = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
                    res.write(event);
                };
                
                // 处理聊天 (流式)
                await processChatWithAI(message, sendEvent);
                
                res.end();
            });
            return;
        }
        
        // 普通聊天接口 (保持兼容)
        if (req.url === '/api/chat' && req.method === 'POST') {
            let body = '';
            req.on('data', chunk => { body += chunk; });
            req.on('end', async () => {
                const { message } = JSON.parse(body);
                // 确保使用最新的工具列表
                if (availableTools.length === 0) {
                    try {
                        const tools = await sendToMCP('tools/list');
                        availableTools = tools.tools || [];
                    } catch (err) {
                        console.error('[HTTP] 刷新工具列表失败:', err);
                    }
                }
                const response = await processChatWithAI(message, null);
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
                ai: 'enabled',
                streaming: 'supported',
                timestamp: new Date().toISOString()
            }));
            return;
        }
        
        if (req.url === '/' || req.url === '/index.html') {
            console.log('[HTTP] 请求根路径，读取 streaming-client.html');
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            // 默认返回流式 AI 交互页面
            try {
                const content = fs.readFileSync('/root/.openclaw/workspace/streaming-client.html', 'utf-8');
                console.log('[HTTP] 文件读取成功，长度:', content.length);
                res.end(content);
            } catch (err) {
                console.error('[HTTP] 文件读取失败:', err.message);
                res.end('<h1>MCP AI Gateway</h1><p>流式响应已启用</p><p>API: <a href="/api/status">/api/status</a> | <a href="/api/list-tools">/api/list-tools</a></p><p>聊天接口：<code>POST /api/chat/stream</code></p>');
            }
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
// 启动
// ============================================================================

async function main() {
    console.log('═'.repeat(60));
    console.log('MCP HTTP Gateway v2.1 - AI Powered + Streaming');
    console.log('═'.repeat(60));
    
    startMCPProcess();
    await new Promise(r => setTimeout(r, 1000));
    
    await initializeMCP();
    
    // 预加载工具列表
    try {
        const tools = await sendToMCP('tools/list');
        availableTools = tools.tools || [];
        console.log('[Gateway] 已加载', availableTools.length, '个工具');
    } catch (err) {
        console.error('[Gateway] 加载工具失败:', err);
    }
    
    server.listen(PORT, '127.0.0.1', () => {
        console.log('═'.repeat(60));
        console.log(`✅ HTTP Gateway 已启动`);
        console.log(`访问地址：http://localhost:${PORT}`);
        console.log(`AI 意图识别：已启用 (Qwen)`);
        console.log(`流式响应：支持 (/api/chat/stream)`);
        console.log('═'.repeat(60));
    });
}

process.on('SIGINT', async () => {
    console.log('\n[Gateway] 正在关闭...');
    if (mcpProcess) {
        mcpProcess.kill();
    }
    server.close();
    process.exit(0);
});

main().catch(console.error);
