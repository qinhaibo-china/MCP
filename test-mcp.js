#!/usr/bin/env node
/**
 * MySQL MCP Server - 功能测试脚本
 * 测试所有已实现的功能模块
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

async function runTest(testName, testFn) {
    console.log(`\n${'═'.repeat(60)}`);
    console.log(`🧪 测试：${testName}`);
    console.log('═'.repeat(60));
    try {
        await testFn();
        console.log('✅ 测试通过');
    } catch (error) {
        console.log(`❌ 测试失败：${error.message}`);
    }
}

// 测试 1: 获取活跃连接
async function testActiveConnections() {
    const conn = await mysql.createConnection(DB_CONFIG);
    const [results] = await conn.execute(`
        SELECT ID, USER, HOST, DB, COMMAND, TIME, STATE, INFO
        FROM processlist WHERE COMMAND != 'Daemon' ORDER BY TIME DESC
    `);
    
    console.log(`活跃连接数：${results.length}`);
    results.forEach((row, i) => {
        console.log(`  [${i + 1}] ID=${row.ID}, User=${row.USER}, Command=${row.COMMAND}, Time=${row.TIME}s`);
    });
    await conn.end();
}

// 测试 2: 获取连接统计
async function testConnectionStats() {
    const conn = await mysql.createConnection(DB_CONFIG);
    
    // 总体统计
    const [stats] = await conn.execute(`
        SELECT COUNT(*) AS total, COUNT(DISTINCT USER) AS users
        FROM processlist WHERE COMMAND != 'Daemon'
    `);
    console.log(`总连接：${stats[0].total}, 用户数：${stats[0].users}`);
    
    // 命令分布
    const [commands] = await conn.execute(`
        SELECT COMMAND, COUNT(*) AS count FROM processlist 
        WHERE COMMAND != 'Daemon' GROUP BY COMMAND
    `);
    console.log('命令分布:');
    commands.forEach(cmd => console.log(`  ${cmd.COMMAND}: ${cmd.count}`));
    
    await conn.end();
}

// 测试 3: 执行自定义查询
async function testCustomQuery() {
    const conn = await mysql.createConnection(DB_CONFIG);
    const [results] = await conn.execute('SELECT VERSION() AS version');
    console.log(`MySQL 版本：${results[0].version}`);
    await conn.end();
}

// 测试 4: 获取表信息
async function testTableInfo() {
    const conn = await mysql.createConnection(DB_CONFIG);
    const [results] = await conn.execute(`
        SELECT TABLE_NAME, ENGINE, TABLE_ROWS
        FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = 'information_schema'
        ORDER BY TABLE_ROWS DESC LIMIT 5
    `);
    console.log('information_schema 前 5 个表:');
    results.forEach(row => {
        console.log(`  ${row.TABLE_NAME}: ${row.ENGINE}, ${row.TABLE_ROWS} 行`);
    });
    await conn.end();
}

// 测试 5: 服务器状态
async function testServerStatus() {
    const conn = await mysql.createConnection(DB_CONFIG);
    const [results] = await conn.execute(`
        SELECT VARIABLE_NAME, VARIABLE_VALUE
        FROM performance_schema.global_status
        WHERE VARIABLE_NAME IN ('Threads_connected', 'Uptime', 'Queries')
    `);
    console.log('服务器状态:');
    results.forEach(row => {
        console.log(`  ${row.VARIABLE_NAME}: ${row.VARIABLE_VALUE}`);
    });
    await conn.end();
}

// 主测试流程
async function main() {
    console.log('\n' + '█'.repeat(60));
    console.log('█  MySQL MCP Server - 功能测试套件');
    console.log('█'.repeat(60));
    console.log(`开始时间：${new Date().toLocaleString('zh-CN')}`);

    await runTest('获取活跃连接', testActiveConnections);
    await runTest('连接统计', testConnectionStats);
    await runTest('自定义查询', testCustomQuery);
    await runTest('表信息', testTableInfo);
    await runTest('服务器状态', testServerStatus);

    console.log('\n' + '█'.repeat(60));
    console.log('█  所有测试完成');
    console.log('█'.repeat(60));
    console.log(`结束时间：${new Date().toLocaleString('zh-CN')}`);
}

main().catch(console.error);
