/**
 * MySQL MCP Server - 复制监控功能补丁
 * 
 * 使用方法:
 * 1. 将此文件内容追加到 mysql-mcp-server.js 的 PerformanceTools 模块之后
 * 2. 在 allTools 合并处添加 ...ReplicationTools
 * 3. 重启 MCP Server
 */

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

                // 连接信息
                lines.push('【主库连接】');
                lines.push(`  主库主机：   ${slave.Master_Host || 'N/A'}`);
                lines.push(`  主库端口：   ${slave.Master_Port || 'N/A'}`);
                lines.push(`  主库用户：   ${slave.Master_User || 'N/A'}`);
                lines.push(`  主库日志文件：${slave.Master_Log_File || 'N/A'}`);
                lines.push(`  读取位置：   ${slave.Read_Master_Log_Pos || 'N/A'}`);
                lines.push('');

                // 线程状态
                lines.push('【线程状态】');
                const ioThreadStatus = slave.Slave_IO_Running === 'Yes' ? '✅' : '❌';
                const sqlThreadStatus = slave.Slave_SQL_Running === 'Yes' ? '✅' : '❌';
                lines.push(`  IO 线程：     ${ioThreadStatus} ${slave.Slave_IO_Running || 'N/A'}`);
                lines.push(`  SQL 线程：    ${sqlThreadStatus} ${slave.Slave_SQL_Running || 'N/A'}`);
                lines.push(`  IO 线程 ID:   ${slave.Slave_IO_Thread_ID || 'N/A'}`);
                lines.push(`  SQL 线程 ID:  ${slave.Slave_SQL_Thread_ID || 'N/A'}`);
                lines.push('');

                // 延迟信息
                lines.push('【复制延迟】');
                const secondsBehind = slave.Seconds_Behind_Master;
                const delayStatus = secondsBehind === null ? '⚠️' : secondsBehind > 60 ? '⚠️' : '✅';
                lines.push(`  延迟时间：   ${delayStatus} ${secondsBehind !== null ? secondsBehind + ' 秒' : 'NULL (可能未运行)'}`);
                lines.push(`  最后错误：   ${slave.Last_Error || '无'}`);
                lines.push(`  最后 IO 错误：${slave.Last_IO_Error || '无'}`);
                lines.push(`  最后 SQL 错误：${slave.Last_SQL_Error || '无'}`);
                lines.push('');

                // 执行位置
                lines.push('【执行位置】');
                lines.push(`  中继日志：   ${slave.Relay_Master_Log_File || 'N/A'}`);
                lines.push(`  执行位置：   ${slave.Exec_Master_Log_Pos || 'N/A'}`);
                lines.push(`  中继日志文件：${slave.Relay_Log_File || 'N/A'}`);
                lines.push(`  中继日志位置：${slave.Relay_Log_Pos || 'N/A'}`);
                lines.push('');

                // 复制格式
                lines.push('【复制配置】');
                lines.push(`  复制格式：   ${slave.SQL_Mode || 'N/A'}`);
                lines.push(`  GTID 模式：   ${slave.Using_Gtid === 'Yes' ? '启用' : '禁用'}`);
                if (slave.Using_Gtid === 'Yes') {
                    lines.push(`  GTID 位置：   ${slave.Gtid_Slave_Pos || 'N/A'}`);
                }
                lines.push('');

                // 健康状态总结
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
        description: '获取复制延迟的详细信息，包括历史延迟趋势',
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

                // 当前延迟
                lines.push('【当前延迟】');
                if (secondsBehind === null) {
                    lines.push(`  延迟：⚠️ NULL (复制线程可能未运行)`);
                } else if (secondsBehind <= threshold) {
                    lines.push(`  延迟：✅ ${secondsBehind} 秒 (正常)`);
                } else {
                    lines.push(`  延迟：❌ ${secondsBehind} 秒 (超过阈值 ${threshold} 秒)`);
                }
                lines.push('');

                // 位置差异
                lines.push('【位置差异】');
                const readPos = parseInt(slave.Read_Master_Log_Pos) || 0;
                const execPos = parseInt(slave.Exec_Master_Log_Pos) || 0;
                const positionDiff = readPos - execPos;
                lines.push(`  读取位置：   ${readPos}`);
                lines.push(`  执行位置：   ${execPos}`);
                lines.push(`  位置差异：   ${positionDiff} bytes`);
                lines.push('');

                // 建议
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

                // 如果有 GTID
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

// 导出模块 (在文件末尾修改 allTools 合并处)
// 找到这一行并修改:
// const allTools = { ...ConnectionTools, ...QueryTools, ...PerformanceTools };
// 改为:
// const allTools = { ...ConnectionTools, ...QueryTools, ...PerformanceTools, ...ReplicationTools };
