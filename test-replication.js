#!/usr/bin/env node
/**
 * MySQL 复制监控功能测试
 */

import mysql from 'mysql2/promise';

const DB_CONFIG = {
    host: 'localhost',
    user: 'root',
    password: 'admin',
    database: 'information_schema',
    port: 3306,
    connectTimeout: 5000
};

async function testReplicationStatus() {
    console.log('\n═══════════════════════════════════════════════════════════');
    console.log('🧪 测试：复制状态监控');
    console.log('═══════════════════════════════════════════════════════════\n');

    const conn = await mysql.createConnection(DB_CONFIG);

    try {
        // 测试 1: SHOW SLAVE STATUS
        console.log('【测试 1】SHOW SLAVE STATUS');
        const [slaveResults] = await conn.execute('SHOW SLAVE STATUS');
        
        if (slaveResults.length === 0) {
            console.log('  ℹ️ 未配置主从复制');
        } else {
            const slave = slaveResults[0];
            console.log(`  主库主机：${slave.Master_Host || 'N/A'}`);
            console.log(`  IO 线程：${slave.Slave_IO_Running || 'N/A'}`);
            console.log(`  SQL 线程：${slave.Slave_SQL_Running || 'N/A'}`);
            console.log(`  延迟：${slave.Seconds_Behind_Master !== null ? slave.Seconds_Behind_Master + ' 秒' : 'NULL'}`);
        }
        console.log('  ✅ 测试通过\n');

        // 测试 2: SHOW MASTER STATUS
        console.log('【测试 2】SHOW MASTER STATUS');
        const [masterResults] = await conn.execute('SHOW MASTER STATUS');
        
        if (masterResults.length === 0) {
            console.log('  ℹ️ 未配置为主库 (Binary Log 可能未启用)');
        } else {
            const master = masterResults[0];
            console.log(`  Binlog 文件：${master.File || 'N/A'}`);
            console.log(`  位置：${master.Position || 'N/A'}`);
        }
        console.log('  ✅ 测试通过\n');

        // 测试 3: 复制相关变量
        console.log('【测试 3】复制配置变量');
        const [vars] = await conn.execute(`
            SHOW VARIABLES LIKE '%replication%'
        `);
        console.log(`  找到 ${vars.length} 个复制相关变量`);
        vars.slice(0, 5).forEach(v => {
            console.log(`    ${v.Variable_name}: ${v.Value}`);
        });
        console.log('  ✅ 测试通过\n');

    } catch (error) {
        console.log(`  ❌ 测试失败：${error.message}\n`);
    } finally {
        await conn.end();
    }
}

async function main() {
    console.log('\n███████████████████████████████████████████████████████████');
    console.log('█  MySQL 复制监控功能测试');
    console.log('███████████████████████████████████████████████████████████');
    console.log(`开始时间：${new Date().toLocaleString('zh-CN')}`);

    await testReplicationStatus();

    console.log('███████████████████████████████████████████████████████████');
    console.log('█  测试完成');
    console.log('███████████████████████████████████████████████████████████');
    console.log(`结束时间：${new Date().toLocaleString('zh-CN')}\n`);
}

main().catch(console.error);
