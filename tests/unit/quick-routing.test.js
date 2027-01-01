import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { renderQuickRouting } from '../../functions/modules/subscription/quick-routing.js';
import { parseQuickDomains } from '../../functions/utils/quick-domains.js';
import { DNS_PROXY_GROUP } from '../../functions/modules/subscription/safe-dns.js';

const main = '🚀 默认代理';
const entry = '🔗 中继选择';
const exit = '🖥️ 落地选择';
const demo = ['狮城 01', '🇯🇵 自建 日本 IPv6 01', '加拿大 落地', '香港 01'];
const nodes = (labels) =>
    labels
        .map((name, i) => 'trojan://demo@node' + i + '.example.org:443#' + encodeURIComponent(name))
        .join('\n');

function profile(routing = {}, labels = demo, options = {}) {
    return yaml.load(
        renderQuickRouting(nodes(labels), { addFlagEmoji: false, ...options }, routing)
    );
}

function members(config, name) {
    return config['proxy-groups'].find((g) => g.name === name)?.proxies;
}

function verifyReferences(config) {
    const targets = new Set(['DIRECT', 'REJECT']);
    const edges = new Map();
    for (const item of [...config.proxies, ...config['proxy-groups']]) {
        expect(targets.has(item.name)).toBe(false);
        targets.add(item.name);
        edges.set(item.name, item.proxies || (item['dialer-proxy'] ? [item['dialer-proxy']] : []));
    }
    function walk(name, path) {
        expect(targets.has(name)).toBe(true);
        expect(path).not.toContain(name);
        for (const target of edges.get(name) || []) walk(target, [...path, name]);
    }
    for (const group of config['proxy-groups']) {
        expect(group.proxies.length).toBeGreaterThan(0);
        walk(group.name, []);
    }
}

describe('quick routing editor domains', () => {
    it('normalizes domains and rejects rule syntax and invalid hostnames', () => {
        const invalid = [
            'foo..example',
            'https://a.example',
            '192.0.2.1',
            'a.example:443',
            '-x.org',
            'a.b.',
            'MATCH',
            'REJECT',
            'a.com#x',
            'a'.repeat(64) + '.net',
        ];
        expect(
            parseQuickDomains(' Foo.Example ，*.foo.example\n*.DEMO.test\r\n' + invalid.join(','))
        ).toEqual({
            domains: ['foo.example', 'demo.test'],
            invalid,
        });
        expect(parseQuickDomains(null)).toEqual({ domains: [], invalid: [] });
    });
});

describe('quick Mihomo routing', () => {
    it('offers local app policies without remote rule subscriptions', () => {
        const result = profile();
        expect(result['rule-providers']).toBeUndefined();
        expect(result.proxies).toHaveLength(4);
        expect(result.proxies.some((p) => p.metadata || p['dialer-proxy'])).toBe(false);
        expect(members(result, entry)).toBeUndefined();
        expect(members(result, '🇸🇬 狮城节点')).toEqual(['狮城 01']);
        expect(members(result, '🌐 其他节点')).toEqual(['加拿大 落地']);
        expect(result.rules).toContain('GEOSITE,category-ai-!cn,🤖 ChatGPT');
        expect(result.rules).toContain('GEOSITE,telegram,📲 Telegram');
        expect(result.rules.indexOf('GEOSITE,youtube,📹 YouTube')).toBeLessThan(
            result.rules.indexOf('GEOSITE,google,🍀 Google')
        );
        expect(result.rules.at(-1)).toBe('MATCH,' + main);
        expect(result.dns).toMatchObject({
            enable: true,
            listen: '127.0.0.1:1053',
            'respect-rules': true,
            'enhanced-mode': 'fake-ip',
        });
        expect(result.dns.nameserver.every((r) => r.endsWith('#' + main))).toBe(true);
        expect(result.dns['proxy-server-nameserver'].some((r) => r.includes('#'))).toBe(false);
        verifyReferences(result);
    });

    it('applies validated overrides before general rules with consistent smart DNS', () => {
        const result = profile({
            mode: 'basic',
            rejectDomains: 'deny.test, deny.test',
            directDomains: 'local.example,deny.test,*.intranet.test',
            proxyDomains: 'proxy.example,local.example, MATCH,REJECT',
        });
        expect(result.rules.slice(0, 4)).toEqual([
            'DOMAIN-SUFFIX,deny.test,REJECT',
            'DOMAIN-SUFFIX,local.example,DIRECT',
            'DOMAIN-SUFFIX,intranet.test,DIRECT',
            'DOMAIN-SUFFIX,proxy.example,' + main,
        ]);
        expect(result.rules).not.toContain('MATCH,REJECT');
        expect(members(result, '🤖 ChatGPT')).toBeUndefined();
        expect(result.dns['nameserver-policy']['+.local.example']).toEqual(
            result.dns['direct-nameserver']
        );
        expect(result.dns['nameserver-policy']['+.proxy.example']).toEqual(result.dns.nameserver);
        verifyReferences(result);
    });

    it('routes marked and self-hosted exits through original non-exit entries only', () => {
        const result = profile({ chain: 'self' }, [...demo, '非自建 01', '自建线路 02']);
        expect(members(result, main)[0]).toBe(exit);
        expect(members(result, exit)).toEqual(['经中继｜' + demo[1], '经中继｜' + demo[2]]);
        expect(
            members(result, entry)
                .flatMap((g) => members(result, g))
                .sort()
        ).toEqual(['狮城 01', '香港 01', '非自建 01', '自建线路 02'].sort());
        expect(result.proxies.find((p) => p.name === demo[1])['dialer-proxy']).toBeUndefined();
        expect(result.proxies.filter((p) => p['dialer-proxy'] === entry)).toHaveLength(2);
        verifyReferences(result);
        const marked = profile({ chain: 'marked' });
        expect(members(marked, exit)).toEqual(['经中继｜' + demo[2]]);
        expect(members(marked, '🇯🇵 日本节点')).toEqual([demo[1]]);
        verifyReferences(marked);
    });

    it('keeps unmarked manual nodes in their regions when the last tagged exit disappears', () => {
        const labels = ['自建 香港 01', '自建 美国 01', '狮城'];
        const result = profile({ chain: 'marked' }, labels, {
            manualBatchNodes: [
                { url: nodes(labels).split('\n')[0], group: '自建', manualBatch: { id: 'test' } },
            ],
        });
        expect(members(result, main)).toEqual(['🇭🇰 香港节点', '🇸🇬 狮城节点', '🇺🇸 美国节点']);
        expect(members(result, '🇭🇰 香港节点')).toEqual([labels[0]]);
        expect(members(result, '🇺🇸 美国节点')).toEqual([labels[1]]);
        expect(members(result, exit)).toEqual(['REJECT']);
        expect(result['proxy-groups'].every((g) => !g.proxies.includes(exit))).toBe(true);
        expect(result.proxies).toHaveLength(3);
        verifyReferences(result);
    });

    it.each([
        ['exit only', ['落地 美国']],
        ['neither', []],
    ])('fails closed with %s', (_, labels) => {
        const result = profile({ chain: 'marked', dns: 'inherit' }, labels, {
            customDnsOverride: 'enable: true\nnameserver: [192.0.2.53]',
        });
        expect(members(result, main)).toEqual(['REJECT']);
        expect(members(result, exit)).toEqual(['REJECT']);
        expect(result.dns.nameserver.every((r) => r.endsWith('#' + main))).toBe(true);
        expect(result.proxies.some((p) => p['dialer-proxy'])).toBe(false);
        verifyReferences(result);
    });

    it('keeps global resolvers and replaces unknown policy references', () => {
        const result = profile({ dns: 'inherit' }, demo, {
            customDnsOverride:
                'dns:\n  enable: true\n  listen: 0.0.0.0:5353\n  nameserver: ["https://resolver.example/dns-query#old-policy&h3", "https://test.example/dns-query#h3"]',
        });
        expect(result.dns.listen).toBe('127.0.0.1:5353');
        expect(result.dns.nameserver).toEqual([
            'https://resolver.example/dns-query#' + DNS_PROXY_GROUP + '&h3',
            'https://test.example/dns-query#h3',
        ]);
        expect(members(result, DNS_PROXY_GROUP)).toEqual([main]);
        const standard = profile({ dns: 'inherit' });
        expect(members(standard, DNS_PROXY_GROUP)).toEqual([main]);
        verifyReferences(result);
    });

    it('avoids collisions in imported, reserved and copied names', () => {
        const result = profile({ chain: 'marked' }, [
            main,
            'DIRECT',
            'US 非出口',
            'JP 落地',
            'JP 落地',
            '经中继｜JP 落地',
        ]);
        verifyReferences(result);
    });
});
