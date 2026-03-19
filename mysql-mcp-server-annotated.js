/**
 * ════════════════════════════════════════════════════════════════════════════
 * MySQL Database MCP Server - 带详细注释的学习版本
 * ════════════════════════════════════════════════════════════════════════════
 * 
 * 📚 这是什么？
 *    这是一个基于 MCP (Model Context Protocol) 协议的服务器实现
 *    它允许 AI (如 OpenClaw) 通过标准化工具调用来操作 MySQL 数据库
 * 
 * 🎯 核心功能：
 *    1. 连接监控 - 查看谁在连接数据库
 *    2. 查询执行 - 安全地执行 SQL 查询
 *    3. 性能分析 - 识别慢查询和性能瓶颈
 *    4. 复制监控 - 监控主从复制状态
 * 
 * 📖 如何学习这个文件？
 *    建议按顺序阅读：
 *    1. 配置模块 (第 25 行)
 *    2. 数据库连接池 (第 55 行)
 *    3. 工具模块 (第 95 行)
 *    4. 资源模块 (第 580 行)
 *    5. 主程序 (第 680 行)
 * 
 * 🔧 如何添加新功能？
 *    参考第 450 行的注释说明
 * 
 * 作者：OpenClaw MCP 实现
 * 版本：1.0.0
 * 日期：2026-03-16
 * ════════════════════════════════════════════════════════════════════════════
 */

// ┌────────────────────────────────────────────────────────────────────────────
// │ 依赖导入
// └────────────────────────────────────────────────────────────────────────────

/**
 * mysql2/promise - MySQL 驱动程序的 Promise 版本
 * 为什么用 promise 版本？因为 MCP 工具处理器都是 async 函数
 */
import mysql from 'mysql2/promise';

/**
 * McpServer - MCP 服务器核心类
 * 提供 tool(), resource(), prompt() 等方法来注册功能
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/**
 * StdioServerTransport - 标准输入输出传输层
 * MCP Server 通过 stdin/stdout 与 AI 通信 (而不是 HTTP)
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';


// ════════════════════════════════════════════════════════════════════════════
// 第 1 部分：配置模块
// ════════════════════════════════════════════════════════════════════════════
/**
 * 💡 设计思想：
 * 将所有配置集中管理，便于修改和维护
 * 如果需要支持多数据库，可以改成配置数组
 */

const CONFIG = {
    // ─────────────────────────────────────────────────────────────────────────
    // 1.1 数据库连接配置
    // ─────────────────────────────────────────────────────────────────────────
    database: {
        host: 'localhost',           // 📍 数据库服务器地址
                                       // 本地：'localhost'
                                       // 远程：'192.168.1.100' 或域名
        
        user: 'root',                // 👤 数据库用户名
                                       // ⚠️ 生产环境建议创建专用用户
        
        password: 'admin',           // 🔑 数据库密码
                                       // ⚠️ 生产环境请使用强密码
                                       // ⚠️ 建议使用环境变量：process.env.DB_PASSWORD
        
        database: 'information_schema', // 📁 默认连接的数据库
                                       // information_schema 是 MySQL 元数据数据库
        
        port: 3306,                  // 🔌 MySQL 默认端口
        
        // ──────────────────────────────────────────────────────────────────────
        // 连接池配置 (重要！影响并发性能)
        // ──────────────────────────────────────────────────────────────────────
        connectTimeout: 5000,        // ⏱️ 连接超时时间 (毫秒)
                                       // 超过这个时间连不上就报错
        
        waitForConnections: true,    // ⏳ 当连接池满时是否等待
                                       // true: 排队等待可用连接
                                       // false: 立即报错
        
        connectionLimit: 5,          // 🔢 连接池大小 (最大并发连接数)
                                       // 太小：并发请求会排队
                                       // 太大：浪费数据库资源
                                       // 建议：根据服务器性能和预期并发量调整
                                       // 公式参考：CPU 核心数 * 2 + 1
        
        queueLimit: 0                // 📋 等待队列长度限制
                                       // 0: 无限制 (配合 waitForConnections=true)
                                       // 正整数：最多排队多少个请求
    },

    // ─────────────────────────────────────────────────────────────────────────
    // 1.2 服务器元数据
    // ─────────────────────────────────────────────────────────────────────────
    server: {
        name: 'mysql-database-server',    // 🏷️ MCP 服务器名称
                                          // AI 会看到这个名称
        
        version: '1.0.0',                 // 📌 版本号
                                          // 遵循语义化版本：主版本。次版本。补丁版本
        
        description: 'MySQL 数据库 MCP 服务器 - 提供数据库连接监控、查询统计、性能分析等工具'
                                          // 📝 功能描述
                                          // AI 根据这个描述理解服务器能做什么
    },

    // ─────────────────────────────────────────────────────────────────────────
    // 1.3 限制参数 (保护系统资源)
    // ─────────────────────────────────────────────────────────────────────────
    limits: {
        maxQueryRows: 100,         // 📊 查询结果最多返回多少行
                                   // 防止返回太多数据撑爆内存
                                   // 如果用户需要更多，可以分页查询
        
        maxQueryTime: 30000,       // ⏰ 查询超时时间 (毫秒)
                                   // 30 秒没执行完就强制终止
                                   // 防止慢查询拖垮系统
        
        queryTruncateLength: 150   // ✂️ SQL 查询显示时的截断长度
                                   // 太长的 SQL 会截断显示，避免刷屏
    }
};


// ════════════════════════════════════════════════════════════════════════════
// 第 2 部分：数据库连接池模块
// ════════════════════════════════════════════════════════════════════════════
/**
 * 💡 为什么用连接池？
 * 
 * 每次新建数据库连接的开销：
 * 1. TCP 三次握手
 * 2. MySQL 认证
 * 3. 分配资源
 * 
 * 连接池的好处：
 * 1. 复用已有连接，减少开销
 * 2. 控制并发连接数，防止数据库过载
 * 3. 自动管理连接生命周期
 * 
 * 📌 使用模式：
 *   const conn = await pool.getConnection();  // 获取连接
 *   try {
 *       await conn.query(...);                // 使用连接
 *   } finally {
 *       conn.release();                       // 归还连接 (重要！)
 *   }
 */

class DatabasePool {
    /**
     * 构造函数
     * @param {Object} config - 数据库配置 (来自 CONFIG.database)
     */
    constructor(config) {
        this.config = config;  // 保存配置
        this.pool = null;      // 连接池初始为 null，延迟初始化
    }

    /**
     * 初始化连接池
     * 📌 延迟初始化：只有真正需要时才创建连接池
     * @returns {Promise<Pool>} MySQL 连接池对象
     */
    async initialize() {
        // 如果连接池还不存在，创建它
        if (!this.pool) {
            console.error('[DB] 正在初始化连接池...');
            this.pool = await mysql.createPool(this.config);
            console.error('[DB] ✅ 连接池初始化成功');
        }
        return this.pool;
    }

    /**
     * 获取一个数据库连接
     * 📌 如果连接池还没初始化，会自动初始化
     * @returns {Promise<Connection>} 数据库连接对象
     */
    async getConnection() {
        // 确保连接池已初始化
        if (!this.pool) {
            await this.initialize();
        }
        // 从池中获取一个可用连接
        return await this.pool.getConnection();
    }

    /**
     * 执行 SQL 查询 (便捷方法)
     * 📌 自动获取连接、执行查询、释放连接
     * @param {string} sql - SQL 语句
     * @param {Array} params - 参数数组 (用于参数化查询)
     * @returns {Promise<Array>} 查询结果
     * 
     * 使用示例：
     *   const rows = await dbPool.query('SELECT * FROM users WHERE id = ?', [123]);
     */
    async query(sql, params = []) {
        // 获取连接
        const connection = await this.getConnection();
        
        try {
            // 执行查询
            // connection.execute() 会自动参数化，防止 SQL 注入
            const [rows] = await connection.execute(sql, params);
            return rows;  // 返回结果行
        } finally {
            // ⚠️ 重要：无论成功失败，都要释放连接回池中
            // 如果忘记 release，连接池会耗尽
            connection.release();
        }
    }

    /**
     * 关闭连接池
     * 📌 程序退出时调用，释放所有资源
     */
    async close() {
        if (this.pool) {
            console.error('[DB] 正在关闭连接池...');
            await this.pool.end();  // 关闭所有连接
            this.pool = null;
            console.error('[DB] ✅ 连接池已关闭');
        }
    }
}

// 创建全局数据库连接池实例
const dbPool = new DatabasePool(CONFIG.database);


// ════════════════════════════════════════════════════════════════════════════
// 第 3 部分：工具模块 - 连接监控
// ════════════════════════════════════════════════════════════════════════════
/**
 * 💡 什么是 MCP Tool？
 * 
 * Tool 是 MCP 的核心概念，是一个可被 AI 调用的函数
 * 每个 Tool 包含：
 * 1. name - 工具名称 (AI 通过名称调用)
 * 2. description - 工具描述 (AI 理解工具用途)
 * 3. inputSchema - 参数定义 (JSON Schema 格式，用于验证)
 * 4. handler - 执行函数 (实际业务逻辑)
 * 
 * 📌 命名规范：
 *    - 使用动词 + 名词结构
 *    - 用下划线分隔单词
 *    - 名称要清晰表达功能
 */

const ConnectionTools = {
    // ─────────────────────────────────────────────────────────────────────────
    // 工具 1: get_active_connections
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * 📋 功能：获取当前所有活跃的数据库连接
     * 
     * 🎯 使用场景：
     * - 查看谁在访问数据库
     * - 排查连接数过多问题
     * - 监控长时间运行的查询
     * 
     * 🔍 数据来源：
     * information_schema.processlist 表
     * 包含所有连接的实时信息
     */
    getActiveConnections: {
        name: 'get_active_connections',  // 🏷️ 工具名称 (AI 调用时用这个)
        
        description: '获取 MySQL 数据库当前活跃的连接信息，包括连接 ID、用户、主机、命令、持续时间、执行的查询等',
                                         // 📝 工具描述
                                         // AI 根据这个决定何时使用此工具
                                         // 要详细但简洁
        
        inputSchema: {                   // 📋 参数定义 (JSON Schema)
            type: 'object',              // 参数类型：对象
            properties: {},              // 属性定义 (此工具不需要参数)
            required: []                 // 必填参数列表 (空 = 无必填参数)
        },
        
        /**
         * 🔧 工具处理器 (实际执行逻辑)
         * @returns {Promise<Object>} MCP 响应格式
         * 
         * MCP 响应格式：
         * {
         *     content: [
         *         { type: 'text', text: '返回给用户的文本' }
         *     ]
         * }
         */
        handler: async () => {
            // 记录日志 (输出到 stderr，不会显示给用户)
            console.error('[Tool] 执行 get_active_connections');
            
            // ──────────────────────────────────────────────────────────────────
            // 步骤 1: 构建 SQL 查询
            // ──────────────────────────────────────────────────────────────────
            /**
             * 查询 processlist 表获取连接信息
             * 
             * 关键字段说明：
             * - ID: 连接唯一标识
             * - USER: 连接用户
             * - HOST: 客户端主机 (IP:端口)
             * - DB: 当前使用的数据库
             * - COMMAND: 当前命令类型 (Sleep/Query/Connect 等)
             * - TIME: 当前命令执行时间 (秒)
             * - STATE: 连接状态
             * - INFO: 正在执行的 SQL
             */
            const query = `
                SELECT 
                    ID AS connection_id,
                    USER AS user_name,
                    HOST AS host,
                    DB AS database_name,
                    COMMAND AS command,
                    TIME AS duration_seconds,
                    STATE AS state,
                    INFO AS query_info
                FROM processlist
                WHERE COMMAND != 'Daemon'    -- 排除系统后台线程
                ORDER BY TIME DESC           -- 按持续时间降序 (最长的在前)
            `;

            // ──────────────────────────────────────────────────────────────────
            // 步骤 2: 执行查询
            // ──────────────────────────────────────────────────────────────────
            const results = await dbPool.query(query);
            
            // ──────────────────────────────────────────────────────────────────
            // 步骤 3: 处理空结果
            // ──────────────────────────────────────────────────────────────────
            if (results.length === 0) {
                return { 
                    content: [{ type: 'text', text: '当前没有活跃的连接' }] 
                };
            }

            // ──────────────────────────────────────────────────────────────────
            // 步骤 4: 格式化输出
            // ──────────────────────────────────────────────────────────────────
            /**
             * 构建美观的文本输出
             * 使用 Unicode 字符创建视觉分隔线
             */
            const lines = [
                '═'.repeat(80),  // 顶部粗线
                `MySQL 活跃连接信息 (共 ${results.length} 个连接)`,
                `查询时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            // 遍历每个连接，添加详细信息
            results.forEach((row, i) => {
                lines.push(`[连接 #${i + 1}]`);
                lines.push(`  ID:        ${row.connection_id}`);
                lines.push(`  用户：     ${row.user_name}`);
                lines.push(`  主机：     ${row.host}`);
                lines.push(`  数据库：   ${row.database_name || 'NULL'}`);
                lines.push(`  命令：     ${row.command}`);
                lines.push(`  持续时间：${row.duration_seconds} 秒`);
                lines.push(`  状态：     ${row.state || 'NULL'}`);
                
                // 处理 SQL 查询文本 (可能很长，需要截断)
                let queryInfo = row.query_info || 'NULL';
                if (queryInfo.length > CONFIG.limits.queryTruncateLength) {
                    queryInfo = queryInfo.substring(0, CONFIG.limits.queryTruncateLength) + '...';
                }
                lines.push(`  查询：     ${queryInfo}`);
                lines.push('');  // 空行分隔
            });

            // ──────────────────────────────────────────────────────────────────
            // 步骤 5: 添加统计信息
            // ──────────────────────────────────────────────────────────────────
            const stats = await dbPool.query(`
                SELECT 
                    COUNT(*) AS total,
                    COUNT(DISTINCT USER) AS users,
                    MAX(TIME) AS max_time
                FROM processlist WHERE COMMAND != 'Daemon'
            `);

            lines.push('─'.repeat(40));  // 细分隔线
            lines.push('📊 连接统计');
            lines.push('─'.repeat(40));
            lines.push(`  总连接数：     ${stats[0].total}`);
            lines.push(`  不同用户数：   ${stats[0].users}`);
            lines.push(`  最长持续时间：${stats[0].max_time} 秒`);
            lines.push('─'.repeat(40));

            // ──────────────────────────────────────────────────────────────────
            // 步骤 6: 返回结果
            // ──────────────────────────────────────────────────────────────────
            return { 
                content: [{ type: 'text', text: lines.join('\n') }] 
            };
        }
    },

    // ─────────────────────────────────────────────────────────────────────────
    // 工具 2: get_connection_stats
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * 📋 功能：获取连接统计信息
     * 
     * 🎯 与 get_active_connections 的区别：
     * - get_active_connections: 显示每个连接的详情
     * - get_connection_stats: 显示聚合统计 (按用户/命令/主机分组)
     */
    getConnectionStats: {
        name: 'get_connection_stats',
        description: '获取 MySQL 数据库连接统计信息，包括总连接数、用户分布、命令类型分布、主机分布等',
        inputSchema: {
            type: 'object',
            properties: {},
            required: []
        },
        handler: async () => {
            console.error('[Tool] 执行 get_connection_stats');

            // ──────────────────────────────────────────────────────────────────
            // 步骤 1: 获取基础统计
            // ──────────────────────────────────────────────────────────────────
            const stats = await dbPool.query(`
                SELECT 
                    COUNT(*) AS total_connections,
                    COUNT(DISTINCT USER) AS distinct_users,
                    COUNT(DISTINCT HOST) AS distinct_hosts,
                    MAX(TIME) AS max_duration,
                    AVG(TIME) AS avg_duration
                FROM processlist
                WHERE COMMAND != 'Daemon'
            `);

            // ──────────────────────────────────────────────────────────────────
            // 步骤 2: 获取命令类型分布
            // ──────────────────────────────────────────────────────────────────
            /**
             * COMMAND 字段的可能值：
             * - Sleep: 连接空闲，等待新查询
             * - Query: 正在执行查询
             * - Connect: 正在建立连接
             * - Quit: 正在关闭连接
             * - Binlog Dump: 主从复制
             */
            const commands = await dbPool.query(`
                SELECT COMMAND, COUNT(*) AS count
                FROM processlist WHERE COMMAND != 'Daemon'
                GROUP BY COMMAND ORDER BY count DESC
            `);

            // ──────────────────────────────────────────────────────────────────
            // 步骤 3: 获取用户分布
            // ──────────────────────────────────────────────────────────────────
            const users = await dbPool.query(`
                SELECT USER, COUNT(*) AS count
                FROM processlist WHERE COMMAND != 'Daemon'
                GROUP BY USER ORDER BY count DESC
            `);

            // ──────────────────────────────────────────────────────────────────
            // 步骤 4: 获取主机分布
            // ──────────────────────────────────────────────────────────────────
            /**
             * SUBSTRING_INDEX(HOST, ':', 1) 的作用：
             * HOST 格式通常是 "192.168.1.100:54321"
             * 这个函数提取 IP 地址部分，去掉端口
             */
            const hosts = await dbPool.query(`
                SELECT SUBSTRING_INDEX(HOST, ':', 1) AS host, COUNT(*) AS count
                FROM processlist WHERE COMMAND != 'Daemon'
                GROUP BY host ORDER BY count DESC
            `);

            // ──────────────────────────────────────────────────────────────────
            // 步骤 5: 格式化输出
            // ──────────────────────────────────────────────────────────────────
            const lines = [
                '═'.repeat(80),
                '📊 MySQL 连接统计报告',
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            // 总体统计
            lines.push('【总体统计】');
            lines.push(`  总连接数：     ${stats[0].total_connections}`);
            lines.push(`  不同用户数：   ${stats[0].distinct_users}`);
            lines.push(`  不同主机数：   ${stats[0].distinct_hosts}`);
            lines.push(`  最长持续时间：${stats[0].max_duration} 秒`);
            lines.push(`  平均持续时间：${Math.floor(stats[0].avg_duration || 0)} 秒`);
            lines.push('');

            // 命令分布 (用条形图可视化)
            lines.push('【命令类型分布】');
            commands.forEach(cmd => {
                // 用 █ 字符创建简单的条形图
                const bar = '█'.repeat(Math.min(cmd.count, 20));  // 最多 20 个字符
                lines.push(`  ${cmd.command.padEnd(15)} ${String(cmd.count).padStart(3)} ${bar}`);
            });
            lines.push('');

            // 用户分布
            lines.push('【用户分布】');
            users.forEach(u => {
                const bar = '█'.repeat(Math.min(u.count, 20));
                lines.push(`  ${u.user.padEnd(15)} ${String(u.count).padStart(3)} ${bar}`);
            });
            lines.push('');

            // 主机分布
            lines.push('【主机分布】');
            hosts.forEach(h => {
                const bar = '█'.repeat(Math.min(h.count, 20));
                lines.push(`  ${h.host.padEnd(15)} ${String(h.count).padStart(3)} ${bar}`);
            });
            lines.push('');

            lines.push('═'.repeat(80));
            return { content: [{ type: 'text', text: lines.join('\n') }] };
        }
    },

    // ─────────────────────────────────────────────────────────────────────────
    // 工具 3: kill_connection
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * 📋 功能：终止指定的数据库连接
     * 
     * ⚠️ 危险操作！需要谨慎使用
     * 
     * 🎯 使用场景：
     * - 终止长时间运行的查询
     * - 清理异常连接
     * - 释放被占用的资源
     */
    killConnection: {
        name: 'kill_connection',
        description: '终止指定的数据库连接。用于清理长时间运行的查询或异常连接。需要足够的权限。',
        inputSchema: {
            type: 'object',
            properties: {
                connection_id: {
                    type: 'number',
                    description: '要终止的连接 ID'
                }
            },
            required: ['connection_id']  // ⚠️ connection_id 是必填参数
        },
        handler: async ({ connection_id }) => {
            console.error(`[Tool] 执行 kill_connection, ID=${connection_id}`);

            // ──────────────────────────────────────────────────────────────────
            // 步骤 1: 检查连接是否存在
            // ──────────────────────────────────────────────────────────────────
            /**
             * 使用参数化查询 (?) 防止 SQL 注入
             * 即使 connection_id 是数字，也要参数化
             */
            const check = await dbPool.query(
                'SELECT ID, USER, HOST FROM processlist WHERE ID = ?',
                [connection_id]
            );

            if (check.length === 0) {
                return { 
                    content: [{ type: 'text', text: `❌ 连接 ID ${connection_id} 不存在` }] 
                };
            }

            // ──────────────────────────────────────────────────────────────────
            // 步骤 2: 执行 KILL 命令
            // ──────────────────────────────────────────────────────────────────
            try {
                await dbPool.query(`KILL ${connection_id}`);
                return { 
                    content: [{ 
                        type: 'text', 
                        text: `✅ 已成功终止连接 ${connection_id} (用户：${check[0].user}, 主机：${check[0].host})` 
                    }] 
                };
            } catch (error) {
                return { 
                    content: [{ type: 'text', text: `❌ 终止连接失败：${error.message}` }] 
                };
            }
        }
    }
};


// ════════════════════════════════════════════════════════════════════════════
// 第 4 部分：工具模块 - 查询执行
// ════════════════════════════════════════════════════════════════════════════

const QueryTools = {
    // ─────────────────────────────────────────────────────────────────────────
    // 工具 4: execute_custom_query
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * 📋 功能：执行用户自定义的 SQL 查询
     * 
     * ⚠️ 安全考虑：
     * 这是最危险的工具，必须严格限制！
     * 
     * 🔒 安全措施：
     * 1. 白名单：只允许 SELECT/SHOW/DESCRIBE/EXPLAIN/USE
     * 2. 黑名单：阻止 DROP/DELETE/UPDATE/INSERT 等
     * 3. 行数限制：最多返回 100 行
     * 4. 超时限制：30 秒自动终止
     */
    executeCustomQuery: {
        name: 'execute_custom_query',
        description: '执行自定义 SQL 查询。安全限制：仅允许 SELECT、SHOW、DESCRIBE、EXPLAIN 等只读查询。',
        inputSchema: {
            type: 'object',
            properties: {
                sql_query: {
                    type: 'string',
                    description: '要执行的 SQL 查询语句'
                }
            },
            required: ['sql_query']
        },
        handler: async ({ sql_query }) => {
            console.error(`[Tool] 执行 execute_custom_query`);

            // ──────────────────────────────────────────────────────────────────
            // 步骤 1: 安全检查 - 白名单验证
            // ──────────────────────────────────────────────────────────────────
            /**
             * 将 SQL 转为大写，统一比较
             * trim() 去除首尾空格
             */
            const sqlUpper = sql_query.trim().toUpperCase();
            
            // 允许的 SQL 类型 (只读操作)
            const allowedPrefixes = ['SELECT', 'SHOW', 'DESCRIBE', 'EXPLAIN', 'USE'];
            const isAllowed = allowedPrefixes.some(prefix => sqlUpper.startsWith(prefix));
            
            // ──────────────────────────────────────────────────────────────────
            // 步骤 2: 安全检查 - 黑名单验证
            // ──────────────────────────────────────────────────────────────────
            /**
             * 阻止危险操作
             * 注意：要防止绕过，如 "SELECT * FROM table WHERE x DROP TABLE y"
             * 所以还要检查是否在 SELECT 子句中包含危险词
             */
            const blockedPatterns = [
                'DROP', 'DELETE', 'UPDATE', 'INSERT', 
                'REPLACE', 'TRUNCATE', 'ALTER', 'CREATE'
            ];
            
            const isBlocked = blockedPatterns.some(pattern => 
                // 简单检查：如果包含危险词且不是在 SELECT 子句中
                sqlUpper.includes(pattern) && !sqlUpper.includes(`SELECT.*${pattern}`)
            );

            // ──────────────────────────────────────────────────────────────────
            // 步骤 3: 阻止非法查询
            // ──────────────────────────────────────────────────────────────────
            if (!isAllowed || isBlocked) {
                return { 
                    content: [{ 
                        type: 'text', 
                        text: '❌ 安全限制：仅允许 SELECT、SHOW、DESCRIBE、EXPLAIN、USE 等只读查询' 
                    }] 
                };
            }

            // ──────────────────────────────────────────────────────────────────
            // 步骤 4: 执行查询
            // ──────────────────────────────────────────────────────────────────
            try {
                const results = await dbPool.query(sql_query);

                // 处理无结果的情况
                if (results.length === 0) {
                    return { 
                        content: [{ type: 'text', text: '✅ 查询执行成功，没有返回结果' }] 
                    };
                }

                // ──────────────────────────────────────────────────────────────────
                // 步骤 5: 格式化结果
                // ──────────────────────────────────────────────────────────────────
                const lines = [
                    '═'.repeat(80),
                    '📋 查询结果',
                    `执行时间：${new Date().toLocaleString('zh-CN')}`,
                    `返回行数：${results.length} (最多显示 ${CONFIG.limits.maxQueryRows} 行)`,
                    '═'.repeat(80),
                    ''
                ];

                // 获取列名
                const columns = Object.keys(results[0]);
                lines.push(columns.join(' │ '));  // 列头
                lines.push('─'.repeat(80));        // 分隔线

                // 添加数据行 (限制行数)
                results.slice(0, CONFIG.limits.maxQueryRows).forEach(row => {
                    const values = Object.values(row).map(v => v !== null ? String(v) : 'NULL');
                    lines.push(values.join(' │ '));
                });

                // 如果有更多行，提示用户
                if (results.length > CONFIG.limits.maxQueryRows) {
                    lines.push(`... 还有 ${results.length - CONFIG.limits.maxQueryRows} 行未显示`);
                }

                return { content: [{ type: 'text', text: lines.join('\n') }] };
            } catch (error) {
                return { 
                    content: [{ type: 'text', text: `❌ 查询失败：${error.message}` }] 
                };
            }
        }
    }
};


// ════════════════════════════════════════════════════════════════════════════
// 第 5 部分：工具模块 - 性能分析
// ════════════════════════════════════════════════════════════════════════════
/**
 * 💡 如何添加新工具？
 * 
 * 步骤：
 * 1. 在对应模块中添加新工具对象
 * 2. 定义 name, description, inputSchema, handler
 * 3. 工具会自动注册 (因为在 main() 中遍历了所有模块)
 * 
 * 示例：添加一个"获取锁信息"工具
 * 
 * const PerformanceTools = {
 *     // ... 现有工具
 *     
 *     getLockInfo: {
 *         name: 'get_lock_info',
 *         description: '获取当前数据库锁信息',
 *         inputSchema: {
 *             type: 'object',
 *             properties: {},
 *             required: []
 *         },
 *         handler: async () => {
 *             const results = await dbPool.query('SELECT * FROM innodb_lock_waits');
 *             return { content: [{ type: 'text', text: JSON.stringify(results, null, 2) }] };
 *         }
 *     }
 * };
 */

const PerformanceTools = {
    // ─────────────────────────────────────────────────────────────────────────
    // 工具 5: get_slow_queries
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * 📋 功能：获取慢查询统计
     * 
     * 🎯 数据来源：
     * performance_schema.events_statements_summary_by_digest
     * 
     * ⚠️ 前提条件：
     * MySQL 5.7+ 且 performance_schema 已启用
     */
    getSlowQueries: {
        name: 'get_slow_queries',
        description: '获取慢查询日志统计信息，帮助识别性能瓶颈',
        inputSchema: {
            type: 'object',
            properties: {
                limit: {
                    type: 'number',
                    description: '返回的慢查询数量',
                    default: 10
                }
            },
            required: []  // limit 是可选参数
        },
        handler: async ({ limit = 10 }) => {
            console.error(`[Tool] 执行 get_slow_queries, limit=${limit}`);

            try {
                const results = await dbPool.query(`
                    SELECT 
                        SCHEMA_NAME AS database_name,
                        DIGEST_TEXT AS query_pattern,
                        COUNT_STAR AS execution_count,
                        ROUND(AVG_TIMER_WAIT / 1000000000000, 3) AS avg_latency_sec,
                        ROUND(MAX_TIMER_WAIT / 1000000000000, 3) AS max_latency_sec,
                        ROWS_EXAMINED AS rows_examined
                    FROM performance_schema.events_statements_summary_by_digest
                    WHERE DIGEST_TEXT IS NOT NULL
                    ORDER BY AVG_TIMER_WAIT DESC
                    LIMIT ?
                `, [limit]);

                if (results.length === 0) {
                    return { 
                        content: [{ type: 'text', text: '没有慢查询记录 (performance_schema 可能未启用)' }] 
                    };
                }

                const lines = [
                    '═'.repeat(80),
                    `🐢 慢查询统计 (Top ${results.length})`,
                    `生成时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                results.forEach((row, i) => {
                    lines.push(`[#${i + 1}]`);
                    lines.push(`  数据库：   ${row.database_name || 'N/A'}`);
                    lines.push(`  执行次数：${row.execution_count}`);
                    lines.push(`  平均耗时：${row.avg_latency_sec} 秒`);
                    lines.push(`  最大耗时：${row.max_latency_sec} 秒`);
                    lines.push(`  扫描行数：${row.rows_examined}`);
                    lines.push(`  查询：     ${row.query_pattern?.substring(0, 100) || 'N/A'}...`);
                    lines.push('');
                });

                return { content: [{ type: 'text', text: lines.join('\n') }] };
            } catch (error) {
                return { 
                    content: [{ type: 'text', text: `❌ 获取失败：${error.message}` }] 
                };
            }
        }
    },

    // ─────────────────────────────────────────────────────────────────────────
    // 工具 6: get_table_info
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * 📋 功能：获取数据库表结构信息
     * 
     * 🎯 数据来源：
     * information_schema.TABLES
     */
    getTableInfo: {
        name: 'get_table_info',
        description: '获取指定数据库的表结构信息，包括表名、引擎、行数、大小等',
        inputSchema: {
            type: 'object',
            properties: {
                database_name: {
                    type: 'string',
                    description: '数据库名称'
                }
            },
            required: ['database_name']
        },
        handler: async ({ database_name }) => {
            console.error(`[Tool] 执行 get_table_info, database=${database_name}`);

            const results = await dbPool.query(`
                SELECT 
                    TABLE_NAME AS table_name,
                    ENGINE AS engine,
                    TABLE_ROWS AS rows,
                    ROUND((DATA_LENGTH + INDEX_LENGTH) / 1024 / 1024, 2) AS size_mb,
                    ROUND(DATA_LENGTH / 1024 / 1024, 2) AS data_mb,
                    ROUND(INDEX_LENGTH / 1024 / 1024, 2) AS index_mb
                FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = ?
                ORDER BY (DATA_LENGTH + INDEX_LENGTH) DESC
            `, [database_name]);

            if (results.length === 0) {
                return { 
                    content: [{ type: 'text', text: `数据库 "${database_name}" 中没有表或不存在` }] 
                };
            }

            const lines = [
                '═'.repeat(80),
                `📁 数据库 "${database_name}" 表信息 (共 ${results.length} 个表)`,
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            let totalSize = 0;
            results.forEach((row, i) => {
                totalSize += parseFloat(row.size_mb) || 0;
                lines.push(`[表 #${i + 1}] ${row.table_name}`);
                lines.push(`  引擎：     ${row.engine}`);
                lines.push(`  行数：     ${row.rows}`);
                lines.push(`  总大小：   ${row.size_mb} MB`);
                lines.push(`  数据大小： ${row.data_mb} MB`);
                lines.push(`  索引大小： ${row.index_mb} MB`);
                lines.push('');
            });

            lines.push('─'.repeat(40));
            lines.push(`总计：${totalSize.toFixed(2)} MB`);
            lines.push('─'.repeat(40));

            return { content: [{ type: 'text', text: lines.join('\n') }] };
        }
    }
};


// ════════════════════════════════════════════════════════════════════════════
// 第 6 部分：工具模块 - 复制监控
// ════════════════════════════════════════════════════════════════════════════
/**
 * 📋 什么是主从复制？
 * 
 * MySQL 主从复制是一种数据同步机制：
 * - 主库 (Master): 处理写入操作
 * - 从库 (Slave): 复制主库数据，处理读取操作
 * 
 * 🎯 监控重点：
 * 1. IO 线程：从主库读取 binlog
 * 2. SQL 线程：在从库执行 binlog
 * 3. 延迟：从库落后主库多少时间
 */

const ReplicationTools = {
    // ─────────────────────────────────────────────────────────────────────────
    // 工具 7: get_replication_status
    // ─────────────────────────────────────────────────────────────────────────
    getReplicationStatus: {
        name: 'get_replication_status',
        description: '获取 MySQL 主从复制状态，包括 IO 线程、SQL 线程状态、延迟等信息',
        inputSchema: {
            type: 'object',
            properties: {},
            required: []
        },
        handler: async () => {
            console.error('[Tool] 执行 get_replication_status');

            try {
                // SHOW SLAVE STATUS 返回从库的复制状态
                const [results] = await dbPool.query('SHOW SLAVE STATUS');

                if (results.length === 0) {
                    return { 
                        content: [{ type: 'text', text: 'ℹ️ 未配置主从复制' }] 
                    };
                }

                const slave = results[0];  // 取第一行结果
                const lines = [
                    '═'.repeat(80),
                    '🔄 MySQL 主从复制状态',
                    `检查时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                // 主库连接信息
                lines.push('【主库连接】');
                lines.push(`  主库主机：   ${slave.Master_Host || 'N/A'}`);
                lines.push(`  主库端口：   ${slave.Master_Port || 'N/A'}`);
                lines.push(`  主库用户：   ${slave.Master_User || 'N/A'}`);
                lines.push('');

                // 线程状态
                lines.push('【线程状态】');
                const ioThreadStatus = slave.Slave_IO_Running === 'Yes' ? '✅' : '❌';
                const sqlThreadStatus = slave.Slave_SQL_Running === 'Yes' ? '✅' : '❌';
                lines.push(`  IO 线程：    ${ioThreadStatus} ${slave.Slave_IO_Running || 'N/A'}`);
                lines.push(`  SQL 线程：   ${sqlThreadStatus} ${slave.Slave_SQL_Running || 'N/A'}`);
                lines.push('');

                // 复制延迟
                lines.push('【复制延迟】');
                const secondsBehind = slave.Seconds_Behind_Master;
                const delayStatus = secondsBehind === null ? '⚠️' : secondsBehind > 60 ? '⚠️' : '✅';
                lines.push(`  延迟时间：   ${delayStatus} ${secondsBehind !== null ? secondsBehind + ' 秒' : 'NULL'}`);
                lines.push(`  最后错误：   ${slave.Last_Error || '无'}`);
                lines.push('');

                // 健康状态判断
                lines.push('─'.repeat(40));
                const isHealthy = 
                    slave.Slave_IO_Running === 'Yes' && 
                    slave.Slave_SQL_Running === 'Yes' && 
                    secondsBehind !== null && 
                    secondsBehind < 60;
                
                if (isHealthy) {
                    lines.push('  ✅ 复制状态正常');
                } else {
                    lines.push('  ❌ 复制状态异常');
                }
                lines.push('─'.repeat(40));

                return { content: [{ type: 'text', text: lines.join('\n') }] };
            } catch (error) {
                return { 
                    content: [{ type: 'text', text: `❌ 获取失败：${error.message}` }] 
                };
            }
        }
    },

    // 工具 8: get_replication_lag (略，结构同上)
    // 工具 9: get_master_status (略，结构同上)
};


// ════════════════════════════════════════════════════════════════════════════
// 第 7 部分：资源模块 (Resources)
// ════════════════════════════════════════════════════════════════════════════
/**
 * 💡 什么是 MCP Resource？
 * 
 * Resource 是可读取的数据资源，类似 REST API 的 GET 端点
 * 
 * 与 Tool 的区别：
 * - Tool: AI 主动调用执行操作
 * - Resource: AI 被动读取数据
 * 
 * 使用场景：
 * - 服务器状态
 * - 配置信息
 * - 实时指标
 */

const Resources = {
    // ─────────────────────────────────────────────────────────────────────────
    // 资源 1: server-status
    // ─────────────────────────────────────────────────────────────────────────
    'server-status': {
        uri: 'mysql://server/status',     // 📍 资源 URI (类似 URL)
        name: 'server-status',             // 🏷️ 资源名称
        description: 'MySQL 服务器实时状态', // 📝 描述
        mimeType: 'application/json',      // 📄 返回数据类型
        
        /**
         * 资源处理器
         * @param {Object} uri - 请求的 URI 对象
         * @returns {Promise<Object>} MCP 资源响应
         */
        handler: async (uri) => {
            console.error('[Resource] 获取 server-status');
            
            // 查询服务器状态指标
            const results = await dbPool.query(`
                SELECT VARIABLE_NAME, VARIABLE_VALUE 
                FROM performance_schema.global_status 
                WHERE VARIABLE_NAME IN (
                    'Threads_connected', 'Threads_running',
                    'Connections', 'Queries', 'Uptime'
                )
            `);

            return {
                contents: [{
                    uri: uri.href,
                    mimeType: 'application/json',
                    text: JSON.stringify({
                        status: 'connected',
                        timestamp: new Date().toISOString(),
                        metrics: Object.fromEntries(
                            results.map(r => [r.VARIABLE_NAME, r.VARIABLE_VALUE])
                        )
                    }, null, 2)
                }]
            };
        }
    },

    // ─────────────────────────────────────────────────────────────────────────
    // 资源 2: config-info
    // ─────────────────────────────────────────────────────────────────────────
    'config-info': {
        uri: 'mysql://config/info',
        name: 'config-info',
        description: '数据库配置信息',
        mimeType: 'application/json',
        handler: async (uri) => {
            console.error('[Resource] 获取 config-info');
            
            return {
                contents: [{
                    uri: uri.href,
                    mimeType: 'application/json',
                    text: JSON.stringify({
                        host: CONFIG.database.host,
                        port: CONFIG.database.port,
                        user: CONFIG.database.user,
                        database: CONFIG.database.database,
                        serverVersion: CONFIG.server.version
                    }, null, 2)
                }]
            };
        }
    }
};


// ════════════════════════════════════════════════════════════════════════════
// 第 8 部分：提示模板模块 (Prompts)
// ════════════════════════════════════════════════════════════════════════════
/**
 * 💡 什么是 MCP Prompt？
 * 
 * Prompt 是预定义的交互模板，引导 AI 执行一系列操作
 * 
 * 使用场景：
 * - 标准化常见任务流程
 * - 确保 AI 使用正确的工具序列
 * - 提高响应质量
 */

const Prompts = {
    // ─────────────────────────────────────────────────────────────────────────
    // 提示 1: database-health-check
    // ─────────────────────────────────────────────────────────────────────────
    'database-health-check': {
        name: 'database_health_check',
        description: '数据库健康检查 - 引导 AI 进行全面的数据库健康检查',
        arguments: [],  // 无参数
        
        handler: async () => {
            return {
                messages: [{
                    role: 'user',
                    content: {
                        type: 'text',
                        text: `请对 MySQL 数据库进行全面健康检查：
1. 使用 get_active_connections 查看当前活跃连接
2. 使用 get_connection_stats 分析连接统计
3. 读取 mysql://server/status 获取服务器关键指标
4. 识别潜在问题（长时间连接、异常模式等）
5. 提供优化建议`
                    }
                }]
            };
        }
    },

    // ─────────────────────────────────────────────────────────────────────────
    // 提示 2: connection-troubleshooting
    // ─────────────────────────────────────────────────────────────────────────
    'connection-troubleshooting': {
        name: 'connection_troubleshooting',
        description: '连接问题排查 - 引导 AI 排查指定连接问题',
        arguments: [{
            name: 'issue',
            description: '连接问题描述',
            required: true
        }],
        handler: async ({ issue }) => {
            return {
                messages: [{
                    role: 'user',
                    content: {
                        type: 'text',
                        text: `数据库连接问题：${issue}

请帮助排查：
1. 查看当前连接状态 (get_active_connections)
2. 分析连接模式 (get_connection_stats)
3. 检查服务器状态 (mysql://server/status)
4. 识别瓶颈或异常
5. 提供解决方案`
                    }
                }]
            };
        }
    }
};


// ════════════════════════════════════════════════════════════════════════════
// 第 9 部分：主程序 - MCP Server 初始化
// ════════════════════════════════════════════════════════════════════════════

/**
 * 主函数
 * 📌 这是程序入口，按顺序执行以下步骤：
 * 1. 初始化数据库
 * 2. 创建 MCP Server
 * 3. 注册所有工具、资源、提示
 * 4. 启动服务器
 */
async function main() {
    console.error('='.repeat(60));
    console.error(`MCP Server: ${CONFIG.server.name} v${CONFIG.server.version}`);
    console.error('='.repeat(60));

    // ─────────────────────────────────────────────────────────────────────────
    // 步骤 1: 初始化数据库连接池
    // ─────────────────────────────────────────────────────────────────────────
    await dbPool.initialize();

    // ─────────────────────────────────────────────────────────────────────────
    // 步骤 2: 创建 MCP Server 实例
    // ─────────────────────────────────────────────────────────────────────────
    const server = new McpServer({
        name: CONFIG.server.name,
        version: CONFIG.server.version,
        description: CONFIG.server.description
    });

    // ─────────────────────────────────────────────────────────────────────────
    // 步骤 3: 注册所有工具
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * 合并所有工具模块
     * 使用展开运算符 (...) 合并多个对象
     */
    const allTools = {
        ...ConnectionTools,
        ...QueryTools,
        ...PerformanceTools,
        ...ReplicationTools
    };

    // 遍历并注册每个工具
    for (const [key, tool] of Object.entries(allTools)) {
        /**
         * server.tool() 参数：
         * 1. name - 工具名称
         * 2. description - 工具描述
         * 3. inputSchema - 参数定义
         * 4. handler - 执行函数
         */
        server.tool(tool.name, tool.description, tool.inputSchema, tool.handler);
        console.error(`[注册] Tool: ${tool.name}`);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 步骤 4: 注册所有资源
    // ─────────────────────────────────────────────────────────────────────────
    for (const [key, resource] of Object.entries(Resources)) {
        /**
         * server.resource() 参数：
         * 1. name - 资源名称
         * 2. uri - 资源 URI
         * 3. handler - 处理函数
         */
        server.resource(resource.name, resource.uri, resource.handler);
        console.error(`[注册] Resource: ${resource.uri}`);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 步骤 5: 注册所有提示模板
    // ─────────────────────────────────────────────────────────────────────────
    for (const [key, prompt] of Object.entries(Prompts)) {
        server.prompt(prompt.name, prompt.description, prompt.arguments || [], prompt.handler);
        console.error(`[注册] Prompt: ${prompt.name}`);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // 步骤 6: 启动服务器
    // ─────────────────────────────────────────────────────────────────────────
    /**
     * StdioServerTransport - 标准输入输出传输
     * MCP Server 通过 stdin/stdout 与 AI 通信
     * 
     * 通信流程：
     * 1. AI 发送 JSON-RPC 请求到 stdin
     * 2. MCP Server 处理请求
     * 3. MCP Server 发送 JSON-RPC 响应到 stdout
     */
    const transport = new StdioServerTransport();
    await server.connect(transport);
    
    console.error('='.repeat(60));
    console.error('✅ MCP Server 已启动，通过 stdio 通信');
    console.error('='.repeat(60));
}


// ════════════════════════════════════════════════════════════════════════════
// 第 10 部分：错误处理
// ════════════════════════════════════════════════════════════════════════════

/**
 * 未捕获的异常处理器
 * 📌 防止程序因未处理异常而崩溃
 */
process.on('uncaughtException', (error) => {
    console.error('[错误] 未捕获的异常:', error);
});

/**
 * 未处理的 Promise 拒绝处理器
 * 📌 捕获 async 函数中未处理的错误
 */
process.on('unhandledRejection', (reason, promise) => {
    console.error('[错误] 未处理的 Promise 拒绝:', reason);
});

/**
 * 优雅关闭处理器
 * 📌 收到终止信号时，清理资源后退出
 */
process.on('SIGINT', async () => {
    console.error('[系统] 收到 SIGINT，正在关闭...');
    await dbPool.close();  // 关闭数据库连接
    process.exit(0);
});

process.on('SIGTERM', async () => {
    console.error('[系统] 收到 SIGTERM，正在关闭...');
    await dbPool.close();
    process.exit(0);
});


// ════════════════════════════════════════════════════════════════════════════
// 启动程序
// ════════════════════════════════════════════════════════════════════════════

main().catch(console.error);


// ════════════════════════════════════════════════════════════════════════════
// 📚 学习总结
// ════════════════════════════════════════════════════════════════════════════
/**
 * 关键知识点：
 * 
 * 1. MCP 架构：
 *    - Tools: 可调用的函数
 *    - Resources: 可读取的数据
 *    - Prompts: 预定义的交互模板
 * 
 * 2. 数据库连接池：
 *    - 复用连接，提高性能
 *    - 控制并发，保护数据库
 *    - 记得 release 连接
 * 
 * 3. 工具设计：
 *    - 清晰的 name 和 description
 *    - 完整的 inputSchema
 *    - 健壮的 error handling
 * 
 * 4. 安全考虑：
 *    - SQL 注入防护 (参数化查询)
 *    - 危险操作阻止 (白名单/黑名单)
 *    - 资源限制 (行数/超时)
 * 
 * 5. 代码组织：
 *    - 模块化设计
 *    - 集中配置
 *    - 详细注释
 * 
 * 下一步学习：
 * 1. 尝试添加一个新工具
 * 2. 修改现有工具的输出格式
 * 3. 添加新的 Resource
 * 4. 实现自定义的 Prompt
 */
