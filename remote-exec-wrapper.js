/**
 * 通用远程执行包装器
 * 为所有工具提供本地/远程执行能力
 */

import { exec } from 'child_process';
import { promisify } from 'util';
const execAsync = promisify(exec);

// 服务器列表
export const SERVERS = {
    'local': '172.26.113.96',
    'client1': '172.19.33.19'
};

/**
 * 在指定服务器执行命令
 */
export async function execOnHost(host, command) {
    if (host === 'local' || host === '127.0.0.1') {
        const { stdout, stderr } = await execAsync(command);
        return { stdout, stderr, success: !stderr };
    } else {
        try {
            const { stdout, stderr } = await execAsync(
                `ssh -o StrictHostKeyChecking=no -o ConnectTimeout=5 root@${host} "${command}"`
            );
            return { stdout, stderr, success: true };
        } catch (error) {
            return { stdout: '', stderr: error.message, success: false };
        }
    }
}

/**
 * 获取服务器显示名
 */
export function getServerLabel(host) {
    if (host === 'local') return '本地 (172.26.113.96)';
    if (host === '172.19.33.19') return '远程 (172.19.33.19)';
    return host;
}

/**
 * 格式化多服务器结果
 */
export function formatMultiServerResults(results) {
    const lines = [];
    for (const [host, result] of Object.entries(results)) {
        lines.push(`【${getServerLabel(host)}】`);
        lines.push('─'.repeat(40));
        if (result.success) {
            lines.push('✅ 成功');
            lines.push(result.stdout || '(无输出)');
        } else {
            lines.push('❌ 失败');
            lines.push(result.stderr);
        }
        lines.push('');
    }
    return lines.join('\n');
}
