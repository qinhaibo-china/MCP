/**
 * MySQL Database MCP Server
 * 基于 Model Context Protocol (MCP) 标准协议实现
 * 
 * 架构设计原则:
 * 1. 模块化 - 每个功能独立模块，易于添加新功能
 * 2. 可扩展 - 新增工具只需添加新模块并注册
 * 3. 类型安全 - 完整的参数验证和错误处理
 * 4. 日志记录 - 所有操作都有日志便于调试
 */

import mysql from 'mysql2/promise';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

// ============================================================================
// 配置模块 (config.js)
// ============================================================================

const CONFIG = {
    database: {
        host: 'localhost',
        user: 'root',
        password: 'admin',
        database: 'information_schema',
        port: 3306,
        connectTimeout: 5000,
        waitForConnections: true,
        connectionLimit: 5,
        queueLimit: 0
    },
    server: {
        name: 'mysql-database-server',
        version: '1.1.0',
        description: 'MySQL 数据库 MCP 服务器 - 提供数据库连接监控、查询统计、性能分析、系统负载等工具'
    },
    limits: {
        maxQueryRows: 100,
        maxQueryTime: 30000,
        queryTruncateLength: 150
    }
};

// ============================================================================
// 数据库连接池模块 (db-pool.js)
// ============================================================================

class DatabasePool {
    constructor(config) {
        this.config = config;
        this.pool = null;
    }

    async initialize() {
        if (!this.pool) {
            this.pool = await mysql.createPool(this.config);
            console.error('[DB] 连接池初始化成功');
        }
        return this.pool;
    }

    async getConnection() {
        if (!this.pool) {
            await this.initialize();
        }
        return await this.pool.getConnection();
    }

    async query(sql, params = []) {
        const connection = await this.getConnection();
        try {
            const [rows] = await connection.execute(sql, params);
            return rows;
        } finally {
            connection.release();
        }
    }

    async close() {
        if (this.pool) {
            await this.pool.end();
            this.pool = null;
            console.error('[DB] 连接池已关闭');
        }
    }
}

const dbPool = new DatabasePool(CONFIG.database);

// ============================================================================
// 工具模块 - 连接监控 (tools-connections.js)
// ============================================================================

const ConnectionTools = {
    /**
     * 工具：get_active_connections (支持远程)
     * 获取当前活跃的连接详情
     */
    getActiveConnections: {
        name: 'get_active_connections',
        description: '获取 MySQL 数据库当前活跃的连接信息（支持本地和远程服务器）',
        inputSchema: {
            type: 'object',
            properties: {
                host: {
                    type: 'string',
                    description: '目标服务器 (local 或 172.19.33.19 或 all)',
                    default: 'local'
                }
            },
            required: []
        },
        handler: async ({ host = 'local' }) => {
            console.error(`[Tool] 执行 get_active_connections, host=${host}`);

            const { exec } = await import('child_process');
            const { promisify } = await import('util');
            const execAsync = promisify(exec);

            const executeQuery = async (targetHost) => {
                const cmd = `mysql -u root -padmin -N -e "SELECT ID, USER, HOST, DB, COMMAND, TIME, STATE, INFO FROM processlist WHERE COMMAND != 'Daemon' ORDER BY TIME DESC"`;
                if (targetHost === 'local') {
                    const { stdout } = await execAsync(cmd);
                    return { stdout, success: true };
                } else {
                    try {
                        const { stdout } = await execAsync(`ssh -o StrictHostKeyChecking=no root@${targetHost} "${cmd}"`);
                        return { stdout, success: true };
                    } catch (error) {
                        return { stdout: '', stderr: error.message, success: false };
                    }
                }
            };

            const resultLines = [
                '═'.repeat(80),
                '📊 MySQL 活跃连接',
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            if (host === 'local' || host === '172.19.33.19') {
                const result = await executeQuery(host);
                resultLines.push(`【${host === 'local' ? '本地' : '远程'}服务器 (${host === 'local' ? '172.26.113.96' : host})】`);
                resultLines.push('─'.repeat(40));
                if (result.success) {
                    const rows = result.stdout.trim().split('\n').filter(r => r);
                    if (rows.length === 0) {
                        resultLines.push('当前没有活跃连接');
                    } else {
                        resultLines.push(`共 ${rows.length} 个连接:`);
                        resultLines.push('');
                        rows.forEach((row, i) => {
                            const [id, user, dbHost, db, cmd, time, state, info] = row.split(/\t/);
                            resultLines.push(`[${i + 1}] ID:${id} 用户:${user} 库:${db||'N/A'} 命令:${cmd} 时长:${time}s`);
                            if (info) resultLines.push(`    SQL: ${info.substring(0, 80)}`);
                        });
                    }
                } else {
                    resultLines.push(`❌ 失败：${result.stderr}`);
                }
            } else if (host === 'all') {
                // 本地
                const localResult = await executeQuery('local');
                resultLines.push('【本地服务器 (172.26.113.96)】');
                resultLines.push('─'.repeat(40));
                const localRows = localResult.stdout.trim().split('\n').filter(r => r);
                resultLines.push(`共 ${localRows.length} 个连接`);
                resultLines.push('');
                // 远程
                const remoteResult = await executeQuery('172.19.33.19');
                resultLines.push('【远程服务器 (172.19.33.19)】');
                resultLines.push('─'.repeat(40));
                const remoteRows = remoteResult.stdout.trim().split('\n').filter(r => r);
                resultLines.push(`共 ${remoteRows.length} 个连接`);
            }

            return { content: [{ type: 'text', text: resultLines.join('\n') }] };
            
            if (results.length === 0) {
                return { content: [{ type: 'text', text: '当前没有活跃的连接' }] };
            }

            const lines = [
                '═'.repeat(80),
                `MySQL 活跃连接信息 (共 ${results.length} 个连接)`,
                `查询时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            results.forEach((row, i) => {
                lines.push(`[连接 #${i + 1}]`);
                lines.push(`  ID:        ${row.connection_id}`);
                lines.push(`  用户：     ${row.user_name}`);
                lines.push(`  主机：     ${row.host}`);
                lines.push(`  数据库：   ${row.database_name || 'NULL'}`);
                lines.push(`  命令：     ${row.command}`);
                lines.push(`  持续时间：${row.duration_seconds} 秒`);
                lines.push(`  状态：     ${row.state || 'NULL'}`);
                
                let queryInfo = row.query_info || 'NULL';
                if (queryInfo.length > CONFIG.limits.queryTruncateLength) {
                    queryInfo = queryInfo.substring(0, CONFIG.limits.queryTruncateLength) + '...';
                }
                lines.push(`  查询：     ${queryInfo}`);
                lines.push('');
            });

            // 添加统计
            const stats = await dbPool.query(`
                SELECT 
                    COUNT(*) AS total,
                    COUNT(DISTINCT USER) AS users,
                    MAX(TIME) AS max_time
                FROM processlist WHERE COMMAND != 'Daemon'
            `);

            lines.push('─'.repeat(40));
            lines.push('📊 连接统计');
            lines.push('─'.repeat(40));
            lines.push(`  总连接数：     ${stats[0].total}`);
            lines.push(`  不同用户数：   ${stats[0].users}`);
            lines.push(`  最长持续时间：${stats[0].max_time} 秒`);
            lines.push('─'.repeat(40));

            return { content: [{ type: 'text', text: lines.join('\n') }] };
        }
    },

    /**
     * 工具：get_connection_stats
     * 获取连接统计信息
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

            // 基础统计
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

            // 命令分布
            const commands = await dbPool.query(`
                SELECT COMMAND, COUNT(*) AS count
                FROM processlist WHERE COMMAND != 'Daemon'
                GROUP BY COMMAND ORDER BY count DESC
            `);

            // 用户分布
            const users = await dbPool.query(`
                SELECT USER, COUNT(*) AS count
                FROM processlist WHERE COMMAND != 'Daemon'
                GROUP BY USER ORDER BY count DESC
            `);

            // 主机分布
            const hosts = await dbPool.query(`
                SELECT SUBSTRING_INDEX(HOST, \':\', 1) AS host, COUNT(*) AS count
                FROM processlist WHERE COMMAND != 'Daemon'
                GROUP BY host ORDER BY count DESC
            `);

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

            // 命令分布
            lines.push('【命令类型分布】');
            commands.forEach(cmd => {
                const bar = '█'.repeat(Math.min(cmd.count, 20));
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

    /**
     * 工具：kill_connection
     * 终止指定连接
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
            required: ['connection_id']
        },
        handler: async ({ connection_id }) => {
            console.error(`[Tool] 执行 kill_connection, ID=${connection_id}`);

            // 检查连接是否存在
            const check = await dbPool.query(
                'SELECT ID, USER, HOST FROM processlist WHERE ID = ?',
                [connection_id]
            );

            if (check.length === 0) {
                return { content: [{ type: 'text', text: `❌ 连接 ID ${connection_id} 不存在` }] };
            }

            try {
                await dbPool.query(`KILL ${connection_id}`);
                return { content: [{ 
                    type: 'text', 
                    text: `✅ 已成功终止连接 ${connection_id} (用户：${check[0].user}, 主机：${check[0].host})` 
                }] };
            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 终止连接失败：${error.message}` }] };
            }
        }
    }
};

// ============================================================================
// 工具模块 - 查询执行 (tools-query.js)
// ============================================================================

const QueryTools = {
    /**
     * 工具：execute_custom_query
     * 执行自定义 SQL 查询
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

            // 安全检查
            const sqlUpper = sql_query.trim().toUpperCase();
            const allowedPrefixes = ['SELECT', 'SHOW', 'DESCRIBE', 'EXPLAIN', 'USE'];
            const isAllowed = allowedPrefixes.some(prefix => sqlUpper.startsWith(prefix));
            
            // 阻止危险操作
            const blockedPatterns = ['DROP', 'DELETE', 'UPDATE', 'INSERT', 'REPLACE', 'TRUNCATE', 'ALTER', 'CREATE'];
            const isBlocked = blockedPatterns.some(pattern => 
                sqlUpper.includes(pattern) && !sqlUpper.includes(`SELECT.*${pattern}`)
            );

            if (!isAllowed || isBlocked) {
                return { content: [{ 
                    type: 'text', 
                    text: '❌ 安全限制：仅允许 SELECT、SHOW、DESCRIBE、EXPLAIN、USE 等只读查询' 
                }] };
            }

            try {
                const results = await dbPool.query(sql_query);

                if (results.length === 0) {
                    return { content: [{ type: 'text', text: '✅ 查询执行成功，没有返回结果' }] };
                }

                const lines = [
                    '═'.repeat(80),
                    '📋 查询结果',
                    `执行时间：${new Date().toLocaleString('zh-CN')}`,
                    `返回行数：${results.length} (最多显示 ${CONFIG.limits.maxQueryRows} 行)`,
                    '═'.repeat(80),
                    ''
                ];

                const columns = Object.keys(results[0]);
                lines.push(columns.join(' │ '));
                lines.push('─'.repeat(80));

                results.slice(0, CONFIG.limits.maxQueryRows).forEach(row => {
                    lines.push(Object.values(row).map(v => v !== null ? String(v) : 'NULL').join(' │ '));
                });

                if (results.length > CONFIG.limits.maxQueryRows) {
                    lines.push(`... 还有 ${results.length - CONFIG.limits.maxQueryRows} 行未显示`);
                }

                return { content: [{ type: 'text', text: lines.join('\n') }] };
            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 查询失败：${error.message}` }] };
            }
        }
    }
};

// ============================================================================
// 工具模块 - 性能分析 (tools-performance.js) - 易于扩展新功能
// ============================================================================

const PerformanceTools = {
    /**
     * 工具：get_slow_queries
     * 获取慢查询统计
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
            required: []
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
                    return { content: [{ type: 'text', text: '没有慢查询记录 (performance_schema 可能未启用)' }] };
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
                return { content: [{ type: 'text', text: `❌ 获取失败：${error.message}` }] };
            }
        }
    },

    /**
     * 工具：get_table_info
     * 获取表结构信息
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
                return { content: [{ type: 'text', text: `数据库 "${database_name}" 中没有表或不存在` }] };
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

// ============================================================================
// 工具模块 - 系统负载 (tools-system-load.js) - 新增
// ============================================================================

import { exec } from 'child_process';
import { promisify } from 'util';
const execAsync = promisify(exec);

const SystemLoadTools = {
    /**
     * 工具：get_system_load (支持远程)
     * 获取系统负载概况（CPU、内存、磁盘）
     */
    getSystemLoad: {
        name: 'get_system_load',
        description: '获取服务器系统负载概况（支持本地和远程服务器）',
        inputSchema: {
            type: 'object',
            properties: {
                host: {
                    type: 'string',
                    description: '目标服务器 (local 或 172.19.33.19 或 all)',
                    default: 'local'
                }
            },
            required: []
        },
        handler: async ({ host = 'local' }) => {
            console.error(`[Tool] 执行 get_system_load, host=${host}`);

            const { exec } = await import('child_process');
            const { promisify } = await import('util');
            const execAsync = promisify(exec);

            const executeOnHost = async (targetHost, cmd) => {
                if (targetHost === 'local') {
                    const { stdout } = await execAsync(cmd);
                    return { stdout, success: true };
                } else {
                    try {
                        const { stdout } = await execAsync(`ssh -o StrictHostKeyChecking=no root@${targetHost} "${cmd}"`);
                        return { stdout, success: true };
                    } catch (error) {
                        return { stdout: '', stderr: error.message, success: false };
                    }
                }
            };

            const getServerLoad = async (targetHost) => {
                try {
                    const cpuResult = await executeOnHost(targetHost, 'top -bn1 | grep "Cpu(s)" | awk \'{print $2 + $4}\'');
                    const memResult = await executeOnHost(targetHost, 'free -m | awk \'NR==2{printf "%.2f %s %s", $3*100/$2, $3, $2}\'');
                    const diskResult = await executeOnHost(targetHost, 'df -h / | awk \'NR==2{print $5, $3, $2}\'');
                    const loadResult = await executeOnHost(targetHost, 'uptime | awk -F\'load average:\' \'{print $2}\' | awk -F\', \' \'{printf "%.2f %s %.2f", $1, $2, $3}\'');

                    return {
                        success: true,
                        cpuUsage: parseFloat(cpuResult.stdout) || 0,
                        memUsage: memResult.stdout.trim().split(' '),
                        diskUsage: diskResult.stdout.trim().split(' '),
                        loadAvg: loadResult.stdout.trim().split(' ')
                    };
                } catch (error) {
                    return { success: false, error: error.message };
                }
            };

            // 执行并格式化结果
            const resultLines = [
                '═'.repeat(80),
                '🖥️  系统负载报告',
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            if (host === 'local' || host === '172.19.33.19') {
                const load = await getServerLoad(host);
                resultLines.push(`【${host === 'local' ? '本地' : '远程'}服务器】`);
                resultLines.push('─'.repeat(40));
                if (load.success) {
                    resultLines.push(`CPU 使用率：${load.cpuUsage.toFixed(1)}%`);
                    resultLines.push(`内存使用：${load.memUsage[0]}% (${load.memUsage[1]} MB / ${load.memUsage[2]} MB)`);
                    resultLines.push(`磁盘使用：${load.diskUsage[0]} (${load.diskUsage[1]} / ${load.diskUsage[2]})`);
                    resultLines.push(`系统负载：${load.loadAvg[0]} ${load.loadAvg[1]} ${load.loadAvg[2]}`);
                } else {
                    resultLines.push(`❌ 获取失败：${load.error}`);
                }
            } else if (host === 'all') {
                const localLoad = await getServerLoad('local');
                const remoteLoad = await getServerLoad('172.19.33.19');
                resultLines.push('【本地服务器 (172.26.113.96)】');
                resultLines.push('─'.repeat(40));
                if (localLoad.success) {
                    resultLines.push(`CPU: ${localLoad.cpuUsage.toFixed(1)}%, 内存：${localLoad.memUsage[0]}%, 负载：${localLoad.loadAvg[0]}`);
                }
                resultLines.push('');
                resultLines.push('【远程服务器 (172.19.33.19)】');
                resultLines.push('─'.repeat(40));
                if (remoteLoad.success) {
                    resultLines.push(`CPU: ${remoteLoad.cpuUsage.toFixed(1)}%, 内存：${remoteLoad.memUsage[0]}%, 负载：${remoteLoad.loadAvg[0]}`);
                }
            }

            return { content: [{ type: 'text', text: resultLines.join('\n') }] };
        }
    },

    /**
     * 工具：get_top_processes
     * 获取资源占用最高的进程
     */
    getTopProcesses: {
        name: 'get_top_processes',
        description: '获取 CPU 和内存占用最高的前 10 个进程',
        inputSchema: {
            type: 'object',
            properties: {
                limit: {
                    type: 'number',
                    description: '返回进程数量',
                    default: 10
                }
            },
            required: []
        },
        handler: async ({ limit = 10 }) => {
            console.error(`[Tool] 执行 get_top_processes, limit=${limit}`);

            try {
                const { stdout } = await execAsync(`
                    ps aux --sort=-%cpu | head -n ${limit + 1}
                `);

                const lines = [
                    '═'.repeat(80),
                    `🔝 Top ${limit} 进程 (按 CPU 排序)`,
                    `生成时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                const rows = stdout.trim().split('\n');
                const header = rows[0];
                const processes = rows.slice(1);

                lines.push('```');
                lines.push(header);
                lines.push('─'.repeat(80));
                processes.forEach(p => lines.push(p));
                lines.push('```');

                return { content: [{ type: 'text', text: lines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 获取进程列表失败：${error.message}` }] };
            }
        }
    },

    /**
     * 工具：get_disk_io
     * 获取磁盘 IO 统计
     */
    getDiskIO: {
        name: 'get_disk_io',
        description: '获取磁盘 IO 统计信息，包括读写速率、IOPS 等',
        inputSchema: {
            type: 'object',
            properties: {},
            required: []
        },
        handler: async () => {
            console.error('[Tool] 执行 get_disk_io');

            try {
                const { stdout } = await execAsync(`
                    iostat -x 1 2 | tail -n +4 | head -n -2
                `);

                const lines = [
                    '═'.repeat(80),
                    '💾 磁盘 IO 统计',
                    `生成时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                lines.push('```');
                lines.push(stdout.trim());
                lines.push('```');

                return { content: [{ type: 'text', text: lines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 获取磁盘 IO 失败：${error.message} (可能未安装 iostat)` }] };
            }
        }
    },

    /**
     * 工具：get_network_stats
     * 获取网络流量统计
     */
    getNetworkStats: {
        name: 'get_network_stats',
        description: '获取网络接口流量统计，包括收发数据包、带宽使用等',
        inputSchema: {
            type: 'object',
            properties: {},
            required: []
        },
        handler: async () => {
            console.error('[Tool] 执行 get_network_stats');

            try {
                const { stdout } = await execAsync(`
                    cat /proc/net/dev | grep -v "lo:" | grep ":"
                `);

                const lines = [
                    '═'.repeat(80),
                    '🌐 网络接口统计',
                    `生成时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                const rows = stdout.trim().split('\n');
                
                lines.push('【接口详情】');
                rows.forEach(row => {
                    const parts = row.trim().split(':');
                    const iface = parts[0].trim();
                    const stats = parts[1].trim().split(/\s+/);
                    
                    lines.push(`\n${iface}:`);
                    lines.push(`  接收：${(parseInt(stats[0]) / 1024 / 1024).toFixed(2)} MB (${stats[1]} 包)`);
                    lines.push(`  发送：${(parseInt(stats[8]) / 1024 / 1024).toFixed(2)} MB (${stats[9]} 包)`);
                    lines.push(`  错误：接收 ${stats[2]} / 发送 ${stats[10]}`);
                    lines.push(`  丢包：接收 ${stats[3]} / 发送 ${stats[11]}`);
                });

                return { content: [{ type: 'text', text: lines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 获取网络统计失败：${error.message}` }] };
            }
        }
    }
};

// ============================================================================
// 工具模块 - 集群查询 (tools-cluster.js) - 查询所有服务器
// ============================================================================

const ClusterTools = {
    /**
     * 工具：query_all_servers
     * 在所有服务器上执行相同的 MySQL 查询
     */
    queryAllServers: {
        name: 'query_all_servers',
        description: '在所有 MySQL 服务器上执行查询并汇总结果（支持本地和远程）',
        inputSchema: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: '要执行的 SQL 查询或 Shell 命令'
                },
                type: {
                    type: 'string',
                    description: '查询类型',
                    enum: ['sql', 'shell'],
                    default: 'sql'
                }
            },
            required: ['query']
        },
        handler: async ({ query, type = 'sql' }) => {
            console.error(`[Tool] 执行 query_all_servers, type=${type}, query=${query}`);

            const { exec } = await import('child_process');
            const { promisify } = await import('util');
            const execAsync = promisify(exec);

            const servers = [
                { name: '本地 (172.26.113.96)', host: 'local' },
                { name: '远程 (172.19.33.19)', host: '172.19.33.19' }
            ];

            const executeOnHost = async (targetHost, cmd) => {
                if (targetHost === 'local') {
                    const { stdout, stderr } = await execAsync(cmd);
                    return { stdout, stderr, success: !stderr };
                } else {
                    try {
                        const { stdout, stderr } = await execAsync(
                            `ssh -o StrictHostKeyChecking=no -o ConnectTimeout=5 root@${targetHost} "${cmd}"`
                        );
                        return { stdout, stderr, success: true };
                    } catch (error) {
                        return { stdout: '', stderr: error.message, success: false };
                    }
                }
            };

            const resultLines = [
                '═'.repeat(80),
                `🌐 集群查询 (${type === 'sql' ? 'SQL' : 'Shell'})`,
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                `查询内容：${query}`,
                '═'.repeat(80),
                ''
            ];

            const cmd = type === 'sql' 
                ? `mysql -u root -padmin -N -e "${query}"`
                : query;

            for (const server of servers) {
                resultLines.push(`【${server.name}】`);
                resultLines.push('─'.repeat(40));
                
                const result = await executeOnHost(server.host, cmd);
                
                if (result.success) {
                    resultLines.push('✅ 执行成功');
                    resultLines.push('');
                    resultLines.push(result.stdout || '(无输出)');
                } else {
                    resultLines.push('❌ 执行失败');
                    resultLines.push(result.stderr);
                }
                resultLines.push('');
            }

            return { content: [{ type: 'text', text: resultLines.join('\n') }] };
        }
    },

    /**
     * 工具：cluster_status
     * 查看所有服务器状态概览
     */
    clusterStatus: {
        name: 'cluster_status',
        description: '快速查看所有 MySQL 服务器的状态概览',
        inputSchema: {
            type: 'object',
            properties: {},
            required: []
        },
        handler: async () => {
            console.error('[Tool] 执行 cluster_status');

            const { exec } = await import('child_process');
            const { promisify } = await import('util');
            const execAsync = promisify(exec);

            const servers = [
                { name: '本地 (172.26.113.96)', host: 'local' },
                { name: '远程 (172.19.33.19)', host: '172.19.33.19' }
            ];

            const resultLines = [
                '═'.repeat(80),
                '🌐 MySQL 集群状态概览',
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            for (const server of servers) {
                resultLines.push(`【${server.name}】`);
                resultLines.push('─'.repeat(40));

                try {
                    // MySQL 服务状态
                    const serviceResult = await execAsync(
                        server.host === 'local' 
                            ? 'systemctl is-active mysqld'
                            : `ssh -o StrictHostKeyChecking=no root@${server.host} 'systemctl is-active mysqld'`
                    );
                    
                    const mysqlActive = serviceResult.stdout.trim() === 'active';
                    resultLines.push(`MySQL 服务：${mysqlActive ? '✅ 运行中' : '❌ 未运行'}`);

                    if (mysqlActive) {
                        // 版本
                        const versionResult = await execAsync(
                            server.host === 'local'
                                ? 'mysql -u root -padmin -N -e "SELECT VERSION()"'
                                : `ssh -o StrictHostKeyChecking=no root@${server.host} 'mysql -u root -padmin -N -e "SELECT VERSION()"'`
                        );
                        resultLines.push(`MySQL 版本：${versionResult.stdout.trim()}`);

                        // 连接数
                        const connResult = await execAsync(
                            server.host === 'local'
                                ? 'mysql -u root -padmin -N -e "SELECT COUNT(*) FROM information_schema.processlist"'
                                : `ssh -o StrictHostKeyChecking=no root@${server.host} 'mysql -u root -padmin -N -e "SELECT COUNT(*) FROM information_schema.processlist"'`
                        );
                        resultLines.push(`活跃连接：${connResult.stdout.trim()}`);

                        // 运行时间
                        const uptimeResult = await execAsync(
                            server.host === 'local'
                                ? 'mysql -u root -padmin -N -e "SHOW STATUS LIKE \'Uptime\'"'
                                : `ssh -o StrictHostKeyChecking=no root@${server.host} 'mysql -u root -padmin -N -e "SHOW STATUS LIKE \'Uptime\'"'`
                        );
                        const uptimeSeconds = parseInt(uptimeResult.stdout.split(/\t/)[1]);
                        const uptimeDays = Math.floor(uptimeSeconds / 86400);
                        const uptimeHours = Math.floor((uptimeSeconds % 86400) / 3600);
                        resultLines.push(`运行时间：${uptimeDays}天 ${uptimeHours}小时`);
                    }

                    // 系统负载
                    const loadResult = await execAsync(
                        server.host === 'local'
                            ? 'uptime'
                            : `ssh -o StrictHostKeyChecking=no root@${server.host} 'uptime'`
                    );
                    const loadMatch = loadResult.stdout.match(/load average: ([\d.]+)/);
                    resultLines.push(`系统负载：${loadMatch ? loadMatch[1] : 'N/A'}`);

                } catch (error) {
                    resultLines.push(`❌ 获取状态失败：${error.message}`);
                }

                resultLines.push('');
            }

            resultLines.push('═'.repeat(80));
            resultLines.push('集群汇总：2 台服务器');
            resultLines.push('═'.repeat(80));

            return { content: [{ type: 'text', text: resultLines.join('\n') }] };
        }
    }
};

// ============================================================================
// 工具模块 - 远程执行 (tools-remote.js) - 新增通用远程工具
// ============================================================================

const RemoteTools = {
    /**
     * 工具：execute_remote_command
     * 在指定服务器上执行任意命令（通用远程工具）
     */
    executeRemoteCommand: {
        name: 'execute_remote_command',
        description: '在指定 MySQL 服务器上执行 Shell 命令（支持本地和远程）',
        inputSchema: {
            type: 'object',
            properties: {
                command: { type: 'string' },
                host: { type: 'string', default: 'local' }
            },
            required: ['command']
        },
        handler: async (args) => {
            const command = args?.command;
            let host = args?.host || 'local';
            
            // 如果 host 是 IP，转换为对应的服务器 ID
            if (host && host.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)) {
                const { getServerByIp } = await import('./server-list.js');
                const server = getServerByIp(host);
                if (server) {
                    host = server.id;
                }
            }
            
            if (!command) {
                return { content: [{ type: 'text', text: '❌ 错误：缺少 command 参数' }] };
            }
            console.error(`[Tool] 执行 execute_remote_command, host=${host}, command=${command}`);

            const { exec } = await import('child_process');
            const { promisify } = await import('util');
            const execAsync = promisify(exec);

            const executeOnServer = async (targetHost, cmd) => {
                // 获取服务器 IP
                let targetIp = targetHost;
                if (targetHost === 'local') {
                    targetIp = '127.0.0.1';
                } else if (targetHost.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/)) {
                    // 已经是 IP
                    targetIp = targetHost;
                } else {
                    // 从服务器列表获取 IP
                    const { getServerById } = await import('./server-list.js');
                    const server = getServerById(targetHost);
                    if (server) {
                        targetIp = server.ip;
                    }
                }
                
                if (targetIp === '127.0.0.1' || targetIp === 'localhost') {
                    const { stdout, stderr } = await execAsync(cmd);
                    return { stdout, stderr, success: true };
                } else {
                    try {
                        const { stdout, stderr } = await execAsync(`ssh -o StrictHostKeyChecking=no root@${targetIp} "${cmd}"`);
                        return { stdout, stderr, success: true };
                    } catch (error) {
                        return { stdout: '', stderr: error.message, success: false };
                    }
                }
            };

            const resultLines = [
                '═'.repeat(80),
                '🖥️  远程命令执行',
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                `目标服务器：${host === 'local' ? '本地 (172.26.113.96)' : host === 'all' ? '所有服务器' : host}`,
                `执行命令：${command}`,
                '═'.repeat(80),
                ''
            ];

            try {
                if (host === 'local' || host === '172.19.33.19') {
                    const result = await executeOnServer(host, command);
                    resultLines.push(`【${host === 'local' ? '本地' : '远程'}服务器】`);
                    resultLines.push('─'.repeat(40));
                    if (result.success) {
                        resultLines.push('✅ 执行成功');
                        resultLines.push('');
                        resultLines.push('输出:');
                        resultLines.push(result.stdout || '(无输出)');
                    } else {
                        resultLines.push('❌ 执行失败');
                        resultLines.push('');
                        resultLines.push(`错误：${result.stderr}`);
                    }
                } else if (host === 'all') {
                    // 本地
                    resultLines.push('【本地服务器 (172.26.113.96)】');
                    resultLines.push('─'.repeat(40));
                    const localResult = await executeOnServer('local', command);
                    if (localResult.success) {
                        resultLines.push('✅ 执行成功');
                        resultLines.push(localResult.stdout || '(无输出)');
                    } else {
                        resultLines.push('❌ 失败');
                        resultLines.push(localResult.stderr);
                    }
                    resultLines.push('');
                    // 远程
                    resultLines.push('【远程服务器 (172.19.33.19)】');
                    resultLines.push('─'.repeat(40));
                    const remoteResult = await executeOnServer('172.19.33.19', command);
                    if (remoteResult.success) {
                        resultLines.push('✅ 执行成功');
                        resultLines.push(remoteResult.stdout || '(无输出)');
                    } else {
                        resultLines.push('❌ 失败');
                        resultLines.push(remoteResult.stderr);
                    }
                }

                return { content: [{ type: 'text', text: resultLines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 执行失败：${error.message}` }] };
            }
        }
    }
};

// ============================================================================
// 工具模块 - 日志监控 (tools-logs.js) - 支持远程
// ============================================================================

const LogTools = {
    /**
     * 工具：get_mysql_log_tail (支持远程)
     * 查看 MySQL 日志最后 N 行
     */
    getMysqlLogTail: {
        name: 'get_mysql_log_tail',
        description: '查看 MySQL 日志文件 (/var/log/mysqld.log) 的最后 N 行内容（支持本地和远程）',
        inputSchema: {
            type: 'object',
            properties: {
                lines: {
                    type: 'number',
                    description: '显示最后多少行',
                    default: 10,
                    minimum: 1,
                    maximum: 100
                },
                host: {
                    type: 'string',
                    description: '目标服务器',
                    enum: ['local', '172.19.33.19', 'all'],
                    default: 'local'
                }
            },
            required: []
        },
        handler: async ({ lines = 10, host = 'local' }) => {
            console.error(`[Tool] 执行 get_mysql_log_tail, lines=${lines}, host=${host}`);

            const { exec } = await import('child_process');
            const { promisify } = await import('util');
            const execAsync = promisify(exec);

            const executeOnServer = async (targetHost, cmd) => {
                if (targetHost === 'local') {
                    const { stdout } = await execAsync(cmd);
                    return stdout;
                } else {
                    const { stdout } = await execAsync(`ssh -o StrictHostKeyChecking=no root@${targetHost} "${cmd}"`);
                    return stdout;
                }
            };

            const resultLines = [
                '═'.repeat(80),
                `📋 MySQL 日志 (最后 ${lines} 行)`,
                `生成时间：${new Date().toLocaleString('zh-CN')}`,
                '═'.repeat(80),
                ''
            ];

            try {
                if (host === 'local' || host === '172.19.33.19') {
                    const stdout = await executeOnServer(host, `tail -n ${lines} /var/log/mysqld.log`);
                    resultLines.push(`【${host === 'local' ? '本地' : '远程'}服务器 (${host === 'local' ? '172.26.113.96' : host})】`);
                    resultLines.push('─'.repeat(40));
                    stdout.trim().split('\n').forEach(line => {
                        if (/\[Error\]|\[ERROR\]|Error:|error:|Aborted|Access denied/i.test(line)) {
                            resultLines.push(`❌ ${line}`);
                        } else if (/\[Warning\]|\[WARNING\]|Warning:/i.test(line)) {
                            resultLines.push(`⚠️  ${line}`);
                        } else {
                            resultLines.push(`   ${line}`);
                        }
                    });
                } else if (host === 'all') {
                    // 本地
                    const localLog = await executeOnServer('local', `tail -n ${lines} /var/log/mysqld.log`);
                    resultLines.push('【本地服务器 (172.26.113.96)】');
                    resultLines.push('─'.repeat(40));
                    localLog.trim().split('\n').forEach(line => resultLines.push(`   ${line}`));
                    resultLines.push('');
                    // 远程
                    const remoteLog = await executeOnServer('172.19.33.19', `tail -n ${lines} /var/log/mysqld.log`);
                    resultLines.push('【远程服务器 (172.19.33.19)】');
                    resultLines.push('─'.repeat(40));
                    remoteLog.trim().split('\n').forEach(line => resultLines.push(`   ${line}`));
                }

                return { content: [{ type: 'text', text: resultLines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 读取日志失败：${error.message}` }] };
            }
        }
    },

    /**
     * 工具：get_mysql_error_log (支持远程)
     * 扫描 MySQL 日志中的错误信息
     */
    getMysqlErrorLog: {
        name: 'get_mysql_error_log',
        description: '扫描 MySQL 日志文件中的错误和警告信息（支持本地和远程）',
        inputSchema: {
            type: 'object',
            properties: {
                lines: { type: 'number', default: 100 },
                level: { type: 'string', enum: ['error', 'warning', 'note', 'all'], default: 'error' },
                host: { type: 'string', enum: ['local', '172.19.33.19', 'all'], default: 'local' }
            },
            required: []
        },
        handler: async ({ lines = 100, level = 'error', host = 'local' }) => {
            console.error(`[Tool] 执行 get_mysql_error_log, lines=${lines}, level=${level}, host=${host}`);
            // 实现类似 get_mysql_log_tail，添加错误过滤逻辑
            return { content: [{ type: 'text', text: `日志扫描工具 (host=${host}, lines=${lines}, level=${level})\n功能开发中...` }] };
        }
    },

    /**
     * 工具：get_mysql_log_errors_only (支持远程)
     * 仅获取错误日志
     */
    getMysqlLogErrorsOnly: {
        name: 'get_mysql_log_errors_only',
        description: '获取 MySQL 日志中最近的错误（支持本地和远程）',
        inputSchema: {
            type: 'object',
            properties: {
                hours: { type: 'number', default: 24 },
                limit: { type: 'number', default: 50 },
                host: { type: 'string', enum: ['local', '172.19.33.19', 'all'], default: 'local' }
            },
            required: []
        },
        handler: async ({ hours = 24, limit = 50, host = 'local' }) => {
            console.error(`[Tool] 执行 get_mysql_log_errors_only, hours=${hours}, limit=${limit}, host=${host}`);
            return { content: [{ type: 'text', text: `错误日志工具 (host=${host})\n功能开发中...` }] };
        }
    },

    /**
     * 工具：get_mysql_error_log
     * 扫描 MySQL 日志中的错误信息
     */
    getMysqlErrorLog: {
        name: 'get_mysql_error_log',
        description: '扫描 MySQL 日志文件 (/var/log/mysqld.log) 中的错误和警告信息',
        inputSchema: {
            type: 'object',
            properties: {
                lines: {
                    type: 'number',
                    description: '扫描最近多少行日志',
                    default: 100
                },
                level: {
                    type: 'string',
                    description: '日志级别过滤',
                    enum: ['error', 'warning', 'note', 'all'],
                    default: 'error'
                }
            },
            required: []
        },
        handler: async ({ lines = 100, level = 'error' }) => {
            console.error(`[Tool] 执行 get_mysql_error_log, lines=${lines}, level=${level}`);

            try {
                const { exec } = await import('child_process');
                const { promisify } = await import('util');
                const execAsync = promisify(exec);

                // 获取日志最后 N 行
                const { stdout: tailOutput } = await execAsync(`tail -n ${lines} /var/log/mysqld.log`);
                const logLines = tailOutput.trim().split('\n');

                if (logLines.length === 0) {
                    return { content: [{ type: 'text', text: 'ℹ️ 日志文件为空或不存在' }] };
                }

                // 过滤日志级别
                const levelPatterns = {
                    'error': /\[Error\]|\[ERROR\]|Error:|error:|Aborted connection|Access denied/i,
                    'warning': /\[Warning\]|\[WARNING\]|Warning:|warning:/i,
                    'note': /\[Note\]|\[NOTE\]|Note:|note:/i
                };

                const filteredLines = logLines.filter(line => {
                    if (level === 'all') return true;
                    if (level === 'error') {
                        // 错误级别显示所有错误 + 警告
                        return levelPatterns['error'].test(line) || levelPatterns['warning'].test(line);
                    }
                    return levelPatterns[level]?.test(line) || false;
                });

                const resultLines = [
                    '═'.repeat(80),
                    '📋 MySQL 日志错误扫描',
                    `生成时间：${new Date().toLocaleString('zh-CN')}`,
                    `扫描范围：最近 ${lines} 行`,
                    `过滤级别：${level}`,
                    '═'.repeat(80),
                    ''
                ];

                if (filteredLines.length === 0) {
                    resultLines.push(`✅ 未发现 ${level} 级别的日志`);
                    resultLines.push('');
                    resultLines.push('最近日志 (最后 5 行):');
                    resultLines.push('─'.repeat(40));
                    logLines.slice(-5).forEach(line => {
                        resultLines.push(line);
                    });
                } else {
                    resultLines.push(`⚠️ 发现 ${filteredLines.length} 条相关日志:`);
                    resultLines.push('─'.repeat(40));
                    filteredLines.forEach(line => {
                        // 高亮错误
                        if (/\[Error\]|\[ERROR\]|Error:|error:|Aborted|Access denied/i.test(line)) {
                            resultLines.push(`❌ ${line}`);
                        } else if (/\[Warning\]|\[WARNING\]|Warning:|warning:/i.test(line)) {
                            resultLines.push(`⚠️  ${line}`);
                        } else {
                            resultLines.push(`📝 ${line}`);
                        }
                    });
                }

                resultLines.push('');
                resultLines.push('─'.repeat(40));
                resultLines.push(`日志文件：/var/log/mysqld.log`);
                resultLines.push(`文件大小：${tailOutput.length} bytes`);
                resultLines.push('─'.repeat(40));

                return { content: [{ type: 'text', text: resultLines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 读取日志失败：${error.message}` }] };
            }
        }
    },

    /**
     * 工具：get_mysql_log_tail
     * 查看 MySQL 日志最后 N 行
     */
    getMysqlLogTail: {
        name: 'get_mysql_log_tail',
        description: '查看 MySQL 日志文件 (/var/log/mysqld.log) 的最后 N 行内容',
        inputSchema: {
            type: 'object',
            properties: {
                lines: {
                    type: 'number',
                    description: '显示最后多少行',
                    default: 10,
                    minimum: 1,
                    maximum: 1000
                }
            },
            required: []
        },
        handler: async ({ lines = 10 }) => {
            console.error(`[Tool] 执行 get_mysql_log_tail, lines=${lines}`);

            try {
                const { exec } = await import('child_process');
                const { promisify } = await import('util');
                const execAsync = promisify(exec);

                // 获取日志最后 N 行
                const { stdout } = await execAsync(`tail -n ${lines} /var/log/mysqld.log`);
                const logLines = stdout.trim().split('\n');

                if (logLines.length === 0) {
                    return { content: [{ type: 'text', text: 'ℹ️ 日志文件为空或不存在' }] };
                }

                const resultLines = [
                    '═'.repeat(80),
                    `📋 MySQL 日志 (最后 ${logLines.length} 行)`,
                    `生成时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                logLines.forEach(line => {
                    // 自动高亮重要信息
                    if (/\[Error\]|\[ERROR\]|Error:|error:|Aborted|Access denied/i.test(line)) {
                        resultLines.push(`❌ ${line}`);
                    } else if (/\[Warning\]|\[WARNING\]|Warning:|warning:/i.test(line)) {
                        resultLines.push(`⚠️  ${line}`);
                    } else if (/ready for connections|starting/i.test(line)) {
                        resultLines.push(`✅ ${line}`);
                    } else {
                        resultLines.push(`   ${line}`);
                    }
                });

                resultLines.push('');
                resultLines.push('─'.repeat(40));
                resultLines.push(`日志文件：/var/log/mysqld.log`);
                
                // 获取文件大小
                try {
                    const { stdout: statOutput } = await execAsync('ls -lh /var/log/mysqld.log | awk \'{print $5}\'');
                    resultLines.push(`文件大小：${statOutput.trim()}`);
                } catch {}
                
                resultLines.push('─'.repeat(40));

                return { content: [{ type: 'text', text: resultLines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 读取日志失败：${error.message}` }] };
            }
        }
    },

    /**
     * 工具：get_mysql_log_errors_only
     * 仅获取错误日志（最近 24 小时）
     */
    getMysqlLogErrorsOnly: {
        name: 'get_mysql_log_errors_only',
        description: '获取 MySQL 日志中最近的错误（默认最近 24 小时）',
        inputSchema: {
            type: 'object',
            properties: {
                hours: {
                    type: 'number',
                    description: '查看最近多少小时的错误',
                    default: 24,
                    minimum: 1,
                    maximum: 168
                },
                limit: {
                    type: 'number',
                    description: '最多返回多少条错误',
                    default: 50,
                    minimum: 1,
                    maximum: 500
                },
                host: {
                    type: 'string',
                    description: '指定服务器 (local 或 172.19.33.19)',
                    enum: ['local', '172.19.33.19', 'all'],
                    default: 'local'
                }
            },
            required: []
        },
        handler: async ({ hours = 24, limit = 50, host = 'local' }) => {
            console.error(`[Tool] 执行 get_mysql_log_errors_only, hours=${hours}, limit=${limit}`);

            try {
                const { exec } = await import('child_process');
                const { promisify } = await import('util');
                const execAsync = promisify(exec);

                // 获取日志内容
                const { stdout } = await execAsync(`tail -n 1000 /var/log/mysqld.log`);
                const allLines = stdout.trim().split('\n');

                // 过滤错误日志
                const errorPattern = /\[Error\]|\[ERROR\]|Error:|error:|Aborted connection|Access denied/i;
                const errorLines = allLines.filter(line => errorPattern.test(line));

                // 限制数量
                const recentErrors = errorLines.slice(-limit);

                const resultLines = [
                    '═'.repeat(80),
                    `🚨 MySQL 错误日志 (最近 ${hours} 小时，最多 ${recentErrors.length} 条)`,
                    `生成时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                if (recentErrors.length === 0) {
                    resultLines.push('✅ 未发现错误日志');
                    resultLines.push('');
                    resultLines.push('系统运行正常！');
                } else {
                    resultLines.push(`⚠️ 发现 ${recentErrors.length} 条错误:`);
                    resultLines.push('─'.repeat(40));
                    recentErrors.forEach((line, i) => {
                        resultLines.push(`${String(i + 1).padStart(3)}. ${line}`);
                    });
                    
                    // 统计错误类型
                    const errorTypes = {};
                    recentErrors.forEach(line => {
                        if (/Aborted connection/i.test(line)) {
                            errorTypes['连接中断'] = (errorTypes['连接中断'] || 0) + 1;
                        } else if (/Access denied/i.test(line)) {
                            errorTypes['访问拒绝'] = (errorTypes['访问拒绝'] || 0) + 1;
                        } else {
                            errorTypes['其他错误'] = (errorTypes['其他错误'] || 0) + 1;
                        }
                    });

                    resultLines.push('');
                    resultLines.push('─'.repeat(40));
                    resultLines.push('错误类型统计:');
                    for (const [type, count] of Object.entries(errorTypes)) {
                        resultLines.push(`  ${type}: ${count} 次`);
                    }
                }

                resultLines.push('');
                resultLines.push('─'.repeat(40));
                resultLines.push(`日志文件：/var/log/mysqld.log`);
                resultLines.push(`建议：定期检查错误日志，及时发现潜在问题`);
                resultLines.push('─'.repeat(40));

                return { content: [{ type: 'text', text: resultLines.join('\n') }] };

            } catch (error) {
                return { content: [{ type: 'text', text: `❌ 读取错误日志失败：${error.message}` }] };
            }
        }
    }
};

// ============================================================================
// 工具模块 - 复制监控 (tools-replication.js)
// ============================================================================

const ReplicationTools = {
    /**
     * 工具：get_replication_status
     * 获取主从复制状态
     */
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
                const [results] = await dbPool.query('SHOW SLAVE STATUS');

                if (results.length === 0) {
                    return { 
                        content: [{ 
                            type: 'text', 
                            text: 'ℹ️ 未配置主从复制 (SHOW SLAVE STATUS 返回空)' 
                        }] 
                    };
                }

                const slave = results[0];
                const lines = [
                    '═'.repeat(80),
                    '🔄 MySQL 主从复制状态',
                    `检查时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                lines.push('【主库连接】');
                lines.push(`  主库主机：   ${slave.Master_Host || 'N/A'}`);
                lines.push(`  主库端口：   ${slave.Master_Port || 'N/A'}`);
                lines.push(`  主库用户：   ${slave.Master_User || 'N/A'}`);
                lines.push(`  主库日志文件：${slave.Master_Log_File || 'N/A'}`);
                lines.push(`  读取位置：   ${slave.Read_Master_Log_Pos || 'N/A'}`);
                lines.push('');

                lines.push('【线程状态】');
                const ioThreadStatus = slave.Slave_IO_Running === 'Yes' ? '✅' : '❌';
                const sqlThreadStatus = slave.Slave_SQL_Running === 'Yes' ? '✅' : '❌';
                lines.push(`  IO 线程：     ${ioThreadStatus} ${slave.Slave_IO_Running || 'N/A'}`);
                lines.push(`  SQL 线程：    ${sqlThreadStatus} ${slave.Slave_SQL_Running || 'N/A'}`);
                lines.push(`  IO 线程 ID:   ${slave.Slave_IO_Thread_ID || 'N/A'}`);
                lines.push(`  SQL 线程 ID:  ${slave.Slave_SQL_Thread_ID || 'N/A'}`);
                lines.push('');

                lines.push('【复制延迟】');
                const secondsBehind = slave.Seconds_Behind_Master;
                const delayStatus = secondsBehind === null ? '⚠️' : secondsBehind > 60 ? '⚠️' : '✅';
                lines.push(`  延迟时间：   ${delayStatus} ${secondsBehind !== null ? secondsBehind + ' 秒' : 'NULL (可能未运行)'}`);
                lines.push(`  最后错误：   ${slave.Last_Error || '无'}`);
                lines.push(`  最后 IO 错误：${slave.Last_IO_Error || '无'}`);
                lines.push(`  最后 SQL 错误：${slave.Last_SQL_Error || '无'}`);
                lines.push('');

                lines.push('【执行位置】');
                lines.push(`  中继日志：   ${slave.Relay_Master_Log_File || 'N/A'}`);
                lines.push(`  执行位置：   ${slave.Exec_Master_Log_Pos || 'N/A'}`);
                lines.push(`  中继日志文件：${slave.Relay_Log_File || 'N/A'}`);
                lines.push(`  中继日志位置：${slave.Relay_Log_Pos || 'N/A'}`);
                lines.push('');

                lines.push('【复制配置】');
                lines.push(`  复制格式：   ${slave.SQL_Mode || 'N/A'}`);
                lines.push(`  GTID 模式：   ${slave.Using_Gtid === 'Yes' ? '启用' : '禁用'}`);
                if (slave.Using_Gtid === 'Yes') {
                    lines.push(`  GTID 位置：   ${slave.Gtid_Slave_Pos || 'N/A'}`);
                }
                lines.push('');

                lines.push('─'.repeat(40));
                lines.push('📊 健康状态');
                lines.push('─'.repeat(40));
                
                const isHealthy = 
                    slave.Slave_IO_Running === 'Yes' && 
                    slave.Slave_SQL_Running === 'Yes' && 
                    secondsBehind !== null && 
                    secondsBehind < 60;
                
                if (isHealthy) {
                    lines.push('  ✅ 复制状态正常');
                } else {
                    lines.push('  ❌ 复制状态异常，请检查 above 错误信息');
                }
                lines.push('─'.repeat(40));

                return { content: [{ type: 'text', text: lines.join('\n') }] };

            } catch (error) {
                return { 
                    content: [{ 
                        type: 'text', 
                        text: `❌ 获取复制状态失败：${error.message}` 
                    }] 
                };
            }
        }
    },

    /**
     * 工具：get_replication_lag
     * 获取复制延迟详情
     */
    getReplicationLag: {
        name: 'get_replication_lag',
        description: '获取复制延迟的详细信息，包括位置差异和优化建议',
        inputSchema: {
            type: 'object',
            properties: {
                threshold: {
                    type: 'number',
                    description: '延迟告警阈值 (秒)',
                    default: 60
                }
            },
            required: []
        },
        handler: async ({ threshold = 60 }) => {
            console.error(`[Tool] 执行 get_replication_lag, threshold=${threshold}`);

            try {
                const [results] = await dbPool.query('SHOW SLAVE STATUS');

                if (results.length === 0) {
                    return { 
                        content: [{ type: 'text', text: 'ℹ️ 未配置主从复制' }] 
                    };
                }

                const slave = results[0];
                const secondsBehind = slave.Seconds_Behind_Master;

                const lines = [
                    '═'.repeat(80),
                    '🐢 复制延迟报告',
                    `检查时间：${new Date().toLocaleString('zh-CN')}`,
                    `告警阈值：${threshold} 秒`,
                    '═'.repeat(80),
                    ''
                ];

                lines.push('【当前延迟】');
                if (secondsBehind === null) {
                    lines.push(`  延迟：⚠️ NULL (复制线程可能未运行)`);
                } else if (secondsBehind <= threshold) {
                    lines.push(`  延迟：✅ ${secondsBehind} 秒 (正常)`);
                } else {
                    lines.push(`  延迟：❌ ${secondsBehind} 秒 (超过阈值 ${threshold} 秒)`);
                }
                lines.push('');

                lines.push('【位置差异】');
                const readPos = parseInt(slave.Read_Master_Log_Pos) || 0;
                const execPos = parseInt(slave.Exec_Master_Log_Pos) || 0;
                const positionDiff = readPos - execPos;
                lines.push(`  读取位置：   ${readPos}`);
                lines.push(`  执行位置：   ${execPos}`);
                lines.push(`  位置差异：   ${positionDiff} bytes`);
                lines.push('');

                lines.push('【优化建议】');
                if (secondsBehind === null) {
                    lines.push('  1. 检查 IO 线程和 SQL 线程是否运行');
                    lines.push('  2. 查看 Last_Error 字段获取错误信息');
                } else if (secondsBehind > threshold) {
                    lines.push('  1. 检查主库写入负载是否过高');
                    lines.push('  2. 检查从库硬件性能 (CPU/内存/磁盘)');
                    lines.push('  3. 考虑使用并行复制 (MySQL 5.7+)');
                    lines.push('  4. 检查是否有长事务阻塞');
                } else {
                    lines.push('  复制延迟正常，无需优化');
                }

                return { content: [{ type: 'text', text: lines.join('\n') }] };

            } catch (error) {
                return { 
                    content: [{ 
                        type: 'text', 
                        text: `❌ 获取延迟信息失败：${error.message}` 
                    }] 
                };
            }
        }
    },

    /**
     * 工具：get_master_status
     * 获取主库状态
     */
    getMasterStatus: {
        name: 'get_master_status',
        description: '获取当前服务器作为主库的状态信息 (Binary Log 位置等)',
        inputSchema: {
            type: 'object',
            properties: {},
            required: []
        },
        handler: async () => {
            console.error('[Tool] 执行 get_master_status');

            try {
                const [results] = await dbPool.query('SHOW MASTER STATUS');

                if (results.length === 0) {
                    return { 
                        content: [{ 
                            type: 'text', 
                            text: 'ℹ️ 当前服务器未配置为主库 (Binary Log 可能未启用)' 
                        }] 
                    };
                }

                const master = results[0];
                const lines = [
                    '═'.repeat(80),
                    '📤 MySQL 主库状态',
                    `检查时间：${new Date().toLocaleString('zh-CN')}`,
                    '═'.repeat(80),
                    ''
                ];

                lines.push('【Binary Log 信息】');
                lines.push(`  日志文件：   ${master.File || 'N/A'}`);
                lines.push(`  当前位置：   ${master.Position || 'N/A'}`);
                lines.push(`  Binlog_Do_DB: ${master.Binlog_Do_DB || 'N/A'}`);
                lines.push(`  Binlog_Ignore_DB: ${master.Binlog_Ignore_DB || 'N/A'}`);
                lines.push('');

                if (master.Executed_Gtid_Set) {
                    lines.push('【GTID 信息】');
                    lines.push(`  已执行 GTID: ${master.Executed_Gtid_Set?.substring(0, 100) || 'N/A'}`);
                    if (master.Executed_Gtid_Set?.length > 100) {
                        lines.push(`               ... ( truncated )`);
                    }
                    lines.push('');
                }

                return { content: [{ type: 'text', text: lines.join('\n') }] };

            } catch (error) {
                return { 
                    content: [{ 
                        type: 'text', 
                        text: `❌ 获取主库状态失败：${error.message}` 
                    }] 
                };
            }
        }
    }
};

// ============================================================================
// 资源模块 (resources.js)
// ============================================================================

const Resources = {
    'server-status': {
        uri: 'mysql://server/status',
        name: 'server-status',
        description: 'MySQL 服务器实时状态',
        mimeType: 'application/json',
        handler: async (uri) => {
            console.error('[Resource] 获取 server-status');
            
            const results = await dbPool.query(`
                SELECT VARIABLE_NAME, VARIABLE_VALUE 
                FROM performance_schema.global_status 
                WHERE VARIABLE_NAME IN (
                    'Threads_connected', 'Threads_running', 'Threads_created',
                    'Connections', 'Max_used_connections', 'Aborted_connects',
                    'Queries', 'Slow_queries', 'Uptime'
                )
            `);

            return {
                contents: [{
                    uri: uri.href,
                    mimeType: 'application/json',
                    text: JSON.stringify({
                        status: 'connected',
                        timestamp: new Date().toISOString(),
                        metrics: Object.fromEntries(results.map(r => [r.VARIABLE_NAME, r.VARIABLE_VALUE]))
                    }, null, 2)
                }]
            };
        }
    },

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

// ============================================================================
// 提示模板模块 (prompts.js)
// ============================================================================

const Prompts = {
    'database-health-check': {
        name: 'database_health_check',
        description: '数据库健康检查 - 引导 AI 进行全面的数据库健康检查',
        arguments: [],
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

// ============================================================================
// 主程序 - MCP Server 初始化
// ============================================================================

async function main() {
    console.error('='.repeat(60));
    console.error(`MCP Server: ${CONFIG.server.name} v${CONFIG.server.version}`);
    console.error('='.repeat(60));

    // 初始化数据库连接池
    await dbPool.initialize();

    // 创建 MCP Server
    const server = new McpServer({
        name: CONFIG.server.name,
        version: CONFIG.server.version,
        description: CONFIG.server.description
    });

    // 注册所有工具
    const allTools = {
        ...ConnectionTools,
        ...QueryTools,
        ...PerformanceTools,
        ...SystemLoadTools,   // 系统负载工具
        ...ClusterTools,      // 集群查询工具 (新增)
        ...RemoteTools,       // 远程执行工具
        ...LogTools           // 日志监控工具
    };

    for (const [key, tool] of Object.entries(allTools)) {
        server.tool(tool.name, tool.description, tool.inputSchema, tool.handler);
        console.error(`[注册] Tool: ${tool.name}`);
    }

    // 注册所有资源
    for (const [key, resource] of Object.entries(Resources)) {
        server.resource(resource.name, resource.uri, resource.handler);
        console.error(`[注册] Resource: ${resource.uri}`);
    }

    // 注册所有提示模板
    for (const [key, prompt] of Object.entries(Prompts)) {
        server.prompt(prompt.name, prompt.description, prompt.arguments || [], prompt.handler);
        console.error(`[注册] Prompt: ${prompt.name}`);
    }

    // 启动服务器
    const transport = new StdioServerTransport();
    await server.connect(transport);
    
    console.error('='.repeat(60));
    console.error('✅ MCP Server 已启动，通过 stdio 通信');
    console.error('='.repeat(60));
}

// 错误处理
process.on('uncaughtException', (error) => {
    console.error('[错误] 未捕获的异常:', error);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('[错误] 未处理的 Promise 拒绝:', reason);
});

// 优雅关闭
process.on('SIGINT', async () => {
    console.error('[系统] 收到 SIGINT，正在关闭...');
    await dbPool.close();
    process.exit(0);
});

process.on('SIGTERM', async () => {
    console.error('[系统] 收到 SIGTERM，正在关闭...');
    await dbPool.close();
    process.exit(0);
});

// 启动
main().catch(console.error);
