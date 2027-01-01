import {
    extractNodeRegion,
    getRegionEmoji,
    getRegionKeywords,
    REGION_EMOJI,
} from '../modules/utils/geo-utils.js';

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

// File names and timestamps identify an import batch, not a source.
// All these batches share the same numbering within each region.
export function isSelfHosted(group) {
    return !group || /^(?:导入(?:\s|$)|默认$|未分组$|自建|落地$)/.test(group);
}

function selfHostedTags(label, region, city) {
    let detail = label.replace(carrier, ' ').replace(/落地/g, ' ');
    if (city) detail = detail.replace(city, ' ');
    // Remove full aliases first. Match Latin codes as whole words so that a
    // country code inside a custom label does not change the label.
    const aliases = [...getRegionKeywords(region), region].sort((a, b) => b.length - a.length);
    for (const alias of aliases) {
        if (!alias || !detail.toLowerCase().includes(alias.toLowerCase())) continue;
        if (/^[a-z ]+$/i.test(alias)) {
            detail = detail.replace(
                new RegExp('(^|[^A-Za-z])' + alias + '(?![A-Za-z])', 'gi'),
                '$1 '
            );
        } else {
            detail = detail.replaceAll(alias, ' ');
        }
    }
    // Keep meaningful custom labels, but normalize the common shorthand for
    // IP versions and avoid duplicating old sequence numbers and rate tags.
    const tags = detail
        .replace(
            /(^|[^a-z0-9.])(?:(?:倍率\s*[:：=]?|[x×])\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:倍|[x×]))(?![a-z0-9])/gi,
            '$1 '
        )
        .replace(/(^|[^a-z0-9])(?:ip[-_ ]*)?v([46])(?![a-z0-9])/gi, '$1IPv$2')
        .split(/[\s|｜_\-:：/·()[\]{}]+/u)
        .filter((tag) => tag && !/^\d+$/.test(tag));
    return [...new Set(tags)].join(' ');
}

// A counter belongs to one ordered batch, never to a protocol or a Worker isolate.
export function createSourceNamer(settings = {}) {
    const counters = new Map();
    return (name, source, manual = false) => {
        if (!settings?.autoRenameBySource || !name || typeof name !== 'string') return name;
        const group = typeof source === 'string' ? source.trim() : '';
        if (manual && group === '原名') return name;
        const selfHosted = manual && isSelfHosted(group);
        const origin = selfHosted ? '自建' : group;
        const exit = name.includes('落地') || (manual && group === '落地');
        if (!origin || /:\/\/|[\r\n]/.test(origin) || (exit && !selfHosted)) return name;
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
        if (!region) return exit && !name.includes('落地') ? '落地 ' + name : name;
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
            selfHosted
                ? selfHostedTags(label, region, domestic ? city : '')
                : /ipv6/i.test(label) && 'IPv6',
            exit && '落地',
            rateTag(label),
            String(count).padStart(2, '0'),
        ]
            .filter(Boolean)
            .join(' ');
    };
}
