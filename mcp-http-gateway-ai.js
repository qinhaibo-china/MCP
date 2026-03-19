/**
 * MCP HTTP Gateway with AI Intent Recognition
 * 使用 Qwen 大模型理解用户意图，自动路由到工具
 */

import http from 'http';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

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
// Qwen API 调用
// ============================================================================

async function callQwen(messages, tools = null) {
    const body = {
        model: QWEN_MODEL,
        messages,
        temperature: 0.1,
        max_tokens: 2000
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
    
    return await response.json();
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
            version: '2.0.0-ai'
        }
    });
    console.log('[Gateway] MCP 初始化成功:', result);
    return result;
}

// ============================================================================
// AI 意图识别
// ============================================================================

function formatToolsForLLM(tools) {
    return tools.map(t => ({
        type: 'function',
        function: {
            name: t.name,
            description: t.description,
            parameters: {
                type: 'object',
                properties: t.inputSchema?.properties || {},
                required: t.inputSchema?.required || []
            }
        }
    }));
}

async function processChatWithAI(message) {
    console.log('[AI] 处理用户输入:', message);
    
    // 第一步：让大模型分析意图并选择工具
    const systemPrompt = `你是一个 MySQL 数据库智能助手。你有以下工具可用：

${JSON.stringify(availableTools, null, 2)}

请分析用户的问题，决定需要调用哪些工具。规则：
1. 如果问题需要多个工具（如"负载情况"需要连接数 + 慢查询），可以调用多个
2. 如果不需要工具（如打招呼），直接回复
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
        const response = await callQwen([
            { role: 'system', content: systemPrompt },
            { role: 'user', content: message }
        ]);
        
        const content = response.choices[0].message.content;
        console.log('[AI] 大模型分析:', content);
        
        // 解析大模型的决策
        let decision;
        try {
            decision = JSON.parse(content);
        } catch {
            // 如果不是 JSON，直接返回
            return content;
        }
        
        // 如果有直接回复，返回
        if (decision.direct_reply) {
            return decision.direct_reply;
        }
        
        // 执行工具调用
        if (decision.tools_to_call && decision.tools_to_call.length > 0) {
            const results = [];
            
            // 并行执行所有工具调用
            const promises = decision.tools_to_call.map(async (toolCall) => {
                console.log('[AI] 调用工具:', toolCall.name, toolCall.arguments);
                try {
                    const result = await sendToMCP('tools/call', {
                        name: toolCall.name,
                        arguments: toolCall.arguments || {}
                    });
                    return {
                        tool: toolCall.name,
                        success: true,
                        data: extractText(result)
                    };
                } catch (err) {
                    return {
                        tool: toolCall.name,
                        success: false,
                        error: err.message
                    };
                }
            });
            
            const toolResults = await Promise.all(promises);
            
            // 第二步：让大模型总结结果
            const summaryPrompt = `用户问题：${message}

工具执行结果：
${JSON.stringify(toolResults, null, 2)}

请用自然语言总结结果，回答用户的问题。如果是数据，用清晰的格式展示。`;

            const summaryResponse = await callQwen([
                { role: 'system', content: '你是一个专业的数据库助手，用清晰、简洁的中文回答用户问题。' },
                { role: 'user', content: summaryPrompt }
            ]);
            
            return summaryResponse.choices[0].message.content;
        }
        
        return decision.thought || '我没有理解你的问题，请换个方式问我。';
        
    } catch (err) {
        console.error('[AI] 错误:', err);
        return `AI 处理出错：${err.message}\n\n你可以直接问我具体的数据库问题，比如：
- 当前有多少连接？
- 有没有慢查询？
- 数据库负载高吗？`;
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
                const response = await processChatWithAI(message);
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
                timestamp: new Date().toISOString()
            }));
            return;
        }
        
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
// 启动
// ============================================================================

async function main() {
    console.log('═'.repeat(60));
    console.log('MCP HTTP Gateway v2.0 - AI Powered');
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
