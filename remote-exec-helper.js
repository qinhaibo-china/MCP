/**
 * 远程执行工具包装器
 * 支持本地和远程服务器操作
 */

import { exec } from 'child_process';
import { promisify } from 'util';
const execAsync = promisify(exec);

/**
 * 在指定服务器上执行命令
 * @param {string} host - 服务器地址 (local 或 IP)
 * @param {string} command - 要执行的命令
 * @returns {Promise<string>} - 命令输出
 */
export async function executeOnServer(host, command) {
    if (host === 'local' || host === '127.0.0.1' || host === 'localhost') {
        // 本地执行
        const { stdout } = await execAsync(command);
        return stdout;
    } else {
        // 远程执行 (通过 SSH)
        const { stdout } = await execAsync(`ssh -o StrictHostKeyChecking=no root@${host} "${command}"`);
        return stdout;
    }
}

/**
 * 获取服务器显示名称
 */
export function getServerName(host) {
    if (host === 'local' || host === '127.0.0.1') {
        return '本地服务器 (172.26.113.96)';
    } else if (host === '172.19.33.19') {
        return '远程服务器 (172.19.33.19)';
    } else if (host === 'all') {
        return '所有服务器';
    }
    return `服务器 (${host})`;
}

/**
 * 格式化日志行（带错误高亮）
 */
export function formatLogLine(line) {
    if (/\[Error\]|\[ERROR\]|Error:|error:|Aborted|Access denied/i.test(line)) {
        return `❌ ${line}`;
    } else if (/\[Warning\]|\[WARNING\]|Warning:/i.test(line)) {
        return `⚠️  ${line}`;
    } else if (/ready for connections|starting/i.test(line)) {
        return `✅ ${line}`;
    }
    return `   ${line}`;
}
