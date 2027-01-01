// 系统保留路径列表，这些路径会与前端路由或后端 API 冲突
export const RESERVED_PATHS = [
    'settings',
    'login',
    'groups',
    'nodes',
    'subscriptions',
    'dashboard',
    'api',
    'explore',
    'sub',
    'cron',
    'assets',
    '@vite',
    'public',
    'profile',
    'offline',
    'logout',
    'auth_debug',
    'auth_check',
    'data',
    'kv_test',
    'clients',
    'system',
    'github',
    'telegram',
    'test_notification',
    'misubs',
    'node_count',
    'fetch_external_url',
    'batch_update_nodes',
    'subscription_nodes',
    'debug_subscription',
    'preview',
];

export const getPathSegment = (value) => value.replace(/^\/+/, '').split('/')[0].toLowerCase();

// Tokens are literal path segments. In particular '&' and '+' are not
// query separators here. Avoid characters rewritten by the URL serializer.
export function hasInvalidTokenChars(value) {
    return (
        typeof value !== 'string' ||
        value === ':' ||
        value === '.' ||
        value === '..' ||
        !/^[a-zA-Z0-9._~!$&'()*+,;=:@-]+$/.test(value)
    );
}

export function isStableToken(value) {
    return (
        !hasInvalidTokenChars(value) &&
        value !== 'auto' &&
        !RESERVED_PATHS.includes(getPathSegment(value))
    );
}
