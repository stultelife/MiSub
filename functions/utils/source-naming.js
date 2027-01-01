import { extractNodeRegion, getRegionEmoji, REGION_EMOJI } from '../modules/utils/geo-utils.js';

const flagPattern = /[\u{1f1e6}-\u{1f1ff}]{2}/u;
const regionsByFlag = new Map(Object.entries(REGION_EMOJI).map(([region, flag]) => [flag, region]));
const cities =
    /北京|上海|天津|重庆|广州|深圳|佛山|东莞|珠海|中山|惠州|厦门|福州|泉州|杭州|宁波|温州|南京|苏州|无锡|常州|南通|扬州|合肥|武汉|长沙|成都|西安|郑州|济南|青岛|石家庄|保定|廊坊|太原|大连|沈阳|长春|哈尔滨|昆明|贵阳|南宁|南昌|海口|兰州|西宁|银川|呼和浩特|乌鲁木齐/;
const carrier = /三网|移动|联通|电信/g;

function detectRegion(label, flag) {
    const region = extractNodeRegion(label);
    if (region !== '其他') return region;
    if (flag && regionsByFlag.has(flag)) return regionsByFlag.get(flag);
    // The built-in table has a flag but no Latin aliases for some regions.
    const code = label.match(/(?:^|[^A-Za-z])([A-Z]{2})(?=[^A-Za-z]|$)/)?.[1];
    if (!code) return '';
    return regionsByFlag.get(
        String.fromCodePoint(...Array.from(code, (c) => c.charCodeAt(0) + 127397))
    );
}

function rateTag(label) {
    const rate = label.match(
        /(?:^|[^a-z0-9.])(?:(\d+(?:\.\d+)?)\s*(?:倍|[x×](?![a-z0-9]))|[x×]\s*(\d+(?:\.\d+)?)(?![a-z0-9]))/i
    );
    const value = Number(
        rate?.[1] ?? rate?.[2] ?? label.match(/倍率\s*[:：=]?\s*(\d+(?:\.\d+)?)/)?.[1]
    );
    return value > 0 && value !== 1 ? value + 'x' : '';
}

// A counter belongs to one ordered batch, never to a protocol or a Worker isolate.
export function createSourceNamer(settings = {}) {
    const counters = new Map();
    return (name, source, manual = false) => {
        if (!settings?.autoRenameBySource || !name || typeof name !== 'string') return name;
        const origin = typeof source === 'string' ? source.trim() : '';
        if (!origin || /:\/\/|[\r\n]/.test(origin) || name.includes('落地')) return name;
        if (manual) {
            if (origin === '落地') return '落地 ' + name;
            if (/^(?:导入 |默认$|未分组$|自建)/.test(origin)) return name;
        }
        // Strip the source before scanning for regions and carriers. In particular
        // a provider's own name may contain a carrier or country code.
        let label = name
            .replace(/(?:\+|%2b|%20)+/gi, ' ')
            .replace(flagPattern, '')
            .trim();
        if (label.startsWith(origin)) label = label.slice(origin.length).trim();
        const city = label.match(cities)?.[0];
        const isp = [...new Set(label.match(carrier) || [])].join(' ');
        let region = detectRegion(label, name.match(flagPattern)?.[0]);
        const domestic = city && (!region || region === '中国');
        if (domestic) region = '中国';
        if (!region) return name;
        const place = domestic ? city + isp : region;
        const key = JSON.stringify([origin, place]);
        const count = (counters.get(key) || 0) + 1;
        counters.set(key, count);
        return [
            settings.enableFlagEmoji !== false &&
                (region === '台湾' ? '🇼🇸' : getRegionEmoji(region)),
            origin,
            place,
            !domestic && isp,
            /ipv6/i.test(label) && 'IPv6',
            rateTag(label),
            String(count).padStart(2, '0'),
        ]
            .filter(Boolean)
            .join(' ');
    };
}
