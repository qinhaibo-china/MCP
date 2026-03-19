/**
 * 服务器列表配置
 * 定义可以访问的 MySQL 服务器
 */

export const SERVER_LIST = [
    {
        id: 'local',
        name: '本地服务器',
        host: '127.0.0.1',
        ip: '172.26.113.96',
        role: 'primary',
        enabled: true
    },
    {
        id: 'client1',
        name: 'CLIENT-1',
        host: '172.19.33.19',
        ip: '172.19.33.19',
        role: 'replica',
        enabled: true
    }
];

/**
 * 检查 IP 是否在允许列表中
 */
export function isIpAllowed(ip) {
    return SERVER_LIST.some(server => 
        server.enabled && (server.ip === ip || server.host === ip)
    );
}

/**
 * 获取服务器信息
 */
export function getServerById(id) {
    return SERVER_LIST.find(s => s.id === id);
}

/**
 * 获取服务器信息 by IP
 */
export function getServerByIp(ip) {
    return SERVER_LIST.find(s => s.ip === ip || s.host === ip);
}

/**
 * 获取所有启用的服务器
 */
export function getEnabledServers() {
    return SERVER_LIST.filter(s => s.enabled);
}

/**
 * 格式化服务器显示名
 */
export function formatServerName(server) {
    if (typeof server === 'string') {
        const s = getServerByIp(server);
        if (s) return `${s.name} (${s.ip})`;
        return server;
    }
    return `${server.name} (${server.ip})`;
}
