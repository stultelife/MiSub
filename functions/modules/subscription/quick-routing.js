import yaml from 'js-yaml';
import { isSelfHosted } from '../../utils/source-naming.js';
import { parseQuickDomains } from '../../utils/quick-domains.js';
import { isLocalProxyEndpoint } from '../../utils/node-utils.js';
import { normalizeWireGuardLocalAddresses, urlsToClashProxies } from '../../utils/url-to-clash.js';
import { GEOX_URLS } from './builtin-rules-provider.js';
import { DNS_PROXY_GROUP, resolveSafeDnsConfig } from './safe-dns.js';
import { DEFAULT_SNIFFER_CONFIG } from './sniffing-config.js';

const MAIN = '🚀 默认代理';
const ENTRY = '🔗 中继选择';
const EXIT = '🖥️ 落地选择';
const OTHER = '🌐 其他节点';
const REGIONS = new Map([
    ['香港', '🇭🇰 香港节点'],
    ['日本', '🇯🇵 日本节点'],
    ['新加坡', '🇸🇬 狮城节点'],
    ['美国', '🇺🇸 美国节点'],
    ['台湾', '🇹🇼 台湾节点'],
]);
const APPS = [
    ['apple-cn', '🍎 Apple'],
    ['category-ai-!cn', '🤖 ChatGPT'],
    ['github', '👨‍💻 GitHub'],
    ['youtube', '📹 YouTube'],
    ['google', '🍀 Google'],
    ['onedrive', '🐬 OneDrive'],
    ['microsoft', '🪟 Microsoft'],
    ['tiktok', '🎵 TikTok'],
    ['ookla-speedtest', '✈️ Speedtest'],
    ['telegram', '📲 Telegram'],
    ['netflix', '🎥 Netflix'],
    ['paypal', '💶 PayPal'],
];

// Match on connection settings, never on a user-editable display name alone.
// These keys remain local to the request and are not written into the YAML.
function proxyIdentity(proxy) {
    const connection = { ...proxy };
    delete connection.name;
    delete connection.metadata;
    return JSON.stringify(connection);
}

function batchExitKeys(nodes, options, mode) {
    const candidates = (nodes || []).filter(
        (node) =>
            node.group === '落地' ||
            node.manualBatch?.marked ||
            (mode === 'self' && (node.manualBatch?.id || isSelfHosted(node.group))) ||
            node.name?.includes('落地')
    );
    return new Set(
        urlsToClashProxies(
            candidates.map((node) => node.url),
            options
        ).map(proxyIdentity)
    );
}

function domainRules(routing) {
    const policies = new Map();
    for (const [input, target] of [
        [routing.rejectDomains, 'REJECT'],
        [routing.directDomains, 'DIRECT'],
        [routing.proxyDomains, MAIN],
    ]) {
        for (const domain of parseQuickDomains(input).domains) {
            if (!policies.has(domain)) policies.set(domain, target);
        }
    }
    return policies;
}

function smartDns(domains) {
    // IP-based DoH avoids requiring the proxy to resolve its own upstream.
    const dns = resolveSafeDnsConfig('', { proxyGroup: MAIN });
    const domestic = ['https://doh.pub/dns-query', 'https://dns.alidns.com/dns-query', '223.5.5.5'];
    const policy = {};
    for (const [domain, target] of domains) {
        if (target !== 'REJECT')
            policy['+.' + domain] = target === 'DIRECT' ? domestic : dns.nameserver;
    }
    return {
        ...dns,
        listen: '127.0.0.1:1053',
        'proxy-server-nameserver': domestic,
        'direct-nameserver': domestic,
        'nameserver-policy': {
            ...policy,
            'geosite:cn,private,apple': domestic,
            'geosite:geolocation-!cn': dns.nameserver,
        },
        'fake-ip-filter': [
            ...dns['fake-ip-filter'],
            '+.msftconnecttest.com',
            '+.msftncsi.com',
            'time.*.com',
            'ntp.*.com',
            '+.market.xiaomi.com',
            'geosite:cn',
        ],
    };
}

function inheritedDns(options, groups, proxies) {
    const dns = resolveSafeDnsConfig(options.customDnsOverride, {
        mode: options.dnsMode,
        proxyGroup: DNS_PROXY_GROUP,
        subscriptionDnsPolicies: options.subscriptionDnsPolicies,
    });
    const targets = new Set([
        'DIRECT',
        'REJECT',
        ...groups.map((g) => g.name),
        ...proxies.map((p) => p.name),
    ]);
    let needsGroup = false;
    // An inherited DNS override can refer to a policy from the old template.
    // Keep valid selectors and DoH options, redirect orphaned selectors to MAIN.
    function resolve(value) {
        if (Array.isArray(value)) return value.map(resolve);
        if (value && typeof value === 'object') {
            return Object.fromEntries(
                Object.entries(value).map(([key, item]) => [key, resolve(item)])
            );
        }
        if (typeof value !== 'string') return value;
        return value.replace(/#([^&#]+)/, (fragment, selector) => {
            if (
                targets.has(selector) ||
                selector.includes('=') ||
                ['h3', 'skip-cert-verify', 'disable-ipv6', 'disable-ipv4'].includes(selector)
            )
                return fragment;
            needsGroup = true;
            return '#' + DNS_PROXY_GROUP;
        });
    }
    const result = resolve(dns);
    // A custom listener from a router profile must stay local on a client.
    if (result.listen) {
        const port = Number(String(result.listen).match(/:(\d+)$/)?.[1]);
        result.listen = '127.0.0.1:' + (port > 0 && port <= 65535 ? port : 1053);
    }
    if (needsGroup) groups.push(select(DNS_PROXY_GROUP, [MAIN]));
    return result;
}

function select(name, proxies) {
    return { name, type: 'select', proxies: proxies.length ? proxies : ['REJECT'] };
}

// Avoid name collisions between imported labels, groups and generated copies.
function uniqueNames() {
    const used = new Set([
        'DIRECT',
        'REJECT',
        'GLOBAL',
        'PASS',
        'COMPATIBLE',
        'REJECT-DROP',
        MAIN,
        ENTRY,
        EXIT,
        DNS_PROXY_GROUP,
        OTHER,
        ...REGIONS.values(),
        ...APPS.map(([, name]) => name),
    ]);
    const next = new Map();
    return (base) => {
        let name = base;
        let index = next.get(base) || 2;
        while (used.has(name)) name = base + ' (' + index++ + ')';
        used.add(name);
        next.set(base, index);
        return name;
    };
}

/**
 * Build a complete Mihomo profile from the scoped node list. No remote
 * template, rule subscription, or per-node lookup is needed in the Worker.
 */
export function renderQuickRouting(nodeList, options = {}, routing = {}) {
    const urls = String(nodeList || '')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
    const unique = uniqueNames();
    const chain = routing.chain === 'marked' || routing.chain === 'self';
    const apps = routing.mode !== 'basic';
    const batchExits = chain
        ? batchExitKeys(options.manualBatchNodes, options, routing.chain)
        : null;
    const buckets = new Map([...REGIONS.values(), OTHER].map((group) => [group, []]));
    const proxies = [];
    const exits = [];

    for (const { metadata, ...node } of urlsToClashProxies(urls, options)) {
        const proxy = normalizeWireGuardLocalAddresses(node);
        proxy.name = unique(
            String(proxy.name || '节点')
                .replace(/[\p{Cc}]/gu, ' ')
                .trim() || '节点'
        );
        proxies.push(proxy);
        // Preserve informational nodes, but never select them for forwarding.
        if (isLocalProxyEndpoint(proxy)) continue;
        if (
            chain &&
            ((batchExits.size && batchExits.has(proxyIdentity(node))) ||
                proxy.name.includes('落地') ||
                (routing.chain === 'self' &&
                    /(?:^|[^\p{L}\p{N}])自建(?![\p{L}\p{N}])/u.test(proxy.name)))
        ) {
            exits.push(proxy);
        } else if (!chain || !proxy['dialer-proxy']) {
            const region = REGIONS.get(metadata?.region) || OTHER;
            buckets.get(region).push(proxy.name);
        }
    }

    const regions = [...buckets]
        .filter(([, names]) => names.length)
        .map(([region, names]) => select(region, names));
    const regionNames = regions.map((g) => g.name);
    const choices = chain ? [EXIT, ...regionNames] : regionNames;
    const groups = [select(MAIN, choices)];
    if (chain) {
        // Only original, independent nodes can be entries. If either side is
        // missing, fail closed instead of switching to DIRECT or a single hop.
        const copies = regionNames.length
            ? exits.map((proxy) => ({
                  ...proxy,
                  name: unique('经中继｜' + proxy.name),
                  'dialer-proxy': ENTRY,
              }))
            : [];
        proxies.push(...copies);
        groups.push(
            select(ENTRY, regionNames),
            select(
                EXIT,
                copies.map((proxy) => proxy.name)
            )
        );
    }
    groups.push(...regions);

    const domains = domainRules(routing);
    const rules = [...domains].map(([domain, target]) => 'DOMAIN-SUFFIX,' + domain + ',' + target);
    rules.push('GEOSITE,private,DIRECT', 'GEOIP,private,DIRECT,no-resolve');
    if (apps) {
        for (const [category, group] of APPS) {
            groups.push(select(group, [MAIN, ...choices, 'DIRECT']));
            rules.push('GEOSITE,' + category + ',' + group);
        }
    }
    rules.push(
        'GEOSITE,cn,DIRECT',
        'GEOSITE,geolocation-!cn,' + MAIN,
        'GEOIP,CN,DIRECT',
        'MATCH,' + MAIN
    );
    // An incomplete chain must not fall back to inherited, unbound foreign DNS.
    const incomplete = chain && (!regionNames.length || !exits.length);
    const dns =
        routing.dns === 'inherit' && !incomplete
            ? inheritedDns(options, groups, proxies)
            : smartDns(domains);
    return yaml.dump(
        {
            'mixed-port': 7890,
            'allow-lan': false,
            'bind-address': '127.0.0.1',
            mode: 'rule',
            'log-level': 'info',
            'geox-url': GEOX_URLS,
            sniffer: DEFAULT_SNIFFER_CONFIG,
            dns,
            proxies,
            'proxy-groups': groups,
            profile: { 'store-selected': true, 'subscription-url': options.managedConfigUrl || '' },
            rules,
        },
        { noRefs: true, lineWidth: -1 }
    );
}
