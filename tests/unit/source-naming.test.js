import { describe, expect, it, afterEach, vi } from 'vitest';
import { createSourceNamer } from '../../functions/utils/source-naming.js';
import { nameSubscriptionUrls } from '../../functions/services/source-naming.js';
import { extractNodeRegion, parseNodeInfo } from '../../functions/modules/utils/geo-utils.js';
import { StorageFactory, SettingsCache } from '../../functions/storage-adapter.js';
import { generateCombinedNodeList } from '../../functions/services/subscription-service.js';
import { handleProfileMode } from '../../functions/modules/subscription/profile-handler.js';
import { handleSingleSubscriptionMode } from '../../functions/modules/subscription/single-subscription.js';
import {
    buildNodeConfigFingerprint,
    refreshSubscriptionSnapshot,
} from '../../functions/services/node-persistence-service.js';

const config = {
    autoRenameBySource: true,
    enableNodePersistence: true,
    storageType: 'd1',
    autoUpdateInterval: 0,
};
const env = { MISUB_DB: {} };
const nameOf = (url) => parseNodeInfo(url).name;
const demo = (label, id, protocol = 'trojan') =>
    protocol +
    '://00000000-0000-4000-8000-' +
    String(id).padStart(12, '0') +
    '@host.example:443#' +
    encodeURIComponent(label);
const names = (text) => text.trim().split('\n').map(nameOf);
const mixed = Array.from({ length: 9 }, (_, i) => {
    const tag = ['Cloudflare', 'Reality', 'Hysteria'][Math.floor(i / 3)];
    return demo('US+美国+' + tag + '+' + ((i % 3) + 1), i, i < 6 ? 'vless' : 'hysteria2');
});
const expected = mixed.map((_, i) => '🇺🇸 示例甲 美国 0' + (i + 1));

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('naming by actual source', () => {
    it.each(['狮城', '獅城', 'SGP01', 'SG', 'Singapore', 'SIN', '星加坡'])(
        'recognises %s in core region matching',
        (alias) => {
            expect(extractNodeRegion(alias)).toBe('新加坡');
        }
    );

    it('shares one sequence across transports and retains all URI fields', () => {
        const urls = nameSubscriptionUrls([...mixed, mixed[0]], '示例甲', config);
        expect(urls.map(nameOf)).toEqual(expected);
        expect(urls.map((url) => url.split('#')[0])).toEqual(mixed.map((url) => url.split('#')[0]));
        expect(nameSubscriptionUrls(urls, '示例甲', config)).toEqual(urls);
        expect(nameSubscriptionUrls(mixed, '示例乙', config).map(nameOf)[0]).toBe(
            '🇺🇸 示例乙 美国 01'
        );
        expect(nameSubscriptionUrls(mixed, '示例甲', {})).toEqual(mixed);
    });

    it('keeps carrier, city, IPv6, rates, exits and unknown labels', () => {
        const rename = createSourceNamer(config);
        expect(rename('狮城 02', '移动示例')).toBe('🇸🇬 移动示例 新加坡 01');
        expect(rename('移动示例 SG+联通+IPv6+1.5倍', '移动示例')).toBe(
            '🇸🇬 移动示例 新加坡 联通 IPv6 1.5x 02'
        );
        expect(rename('保定联通', '示例')).toBe('🇨🇳 示例 保定联通 01');
        expect(rename('南京联通 03', '示例')).toBe('🇨🇳 示例 南京联通 01');
        expect(rename('澳洲 1x', '示例')).toBe('🇦🇺 示例 澳大利亚 01');
        expect(rename('TWN 01', '示例')).toBe('🇼🇸 示例 台湾 01');
        expect(rename('SG 电信 联通 倍率:2.5', '示例')).toBe('🇸🇬 示例 新加坡 电信 联通 2.5x 01');
        expect(rename('RUS', '示例')).toBe('🇷🇺 示例 俄罗斯 01');
        expect(rename('NG', '示例')).toBe('🇳🇬 示例 尼日利亚 01');
        expect(rename('🇩🇪 02', '示例')).toBe('🇩🇪 示例 德国 01');
        expect(rename('HK 家宽 落地', '示例')).toBe('HK 家宽 落地');
        expect(rename('custom', '示例')).toBe('custom');
        expect(rename('US foo', 'https://example.org/private')).toBe('US foo');
        expect(rename('US foo', '原名', true)).toBe('US foo');
        expect(rename('US foo', '自建', true)).toBe('🇺🇸 自建 美国 foo 01');
        expect(rename('US foo', '导入 nodes', true)).toBe('🇺🇸 自建 美国 foo 02');
        expect(rename('US foo', '落地', true)).toBe('🇺🇸 自建 美国 foo 落地 03');
    });

    it('numbers manual batches together and preserves address families, labels and exit markers', () => {
        const rename = createSourceNamer(config);
        expect(rename('JP-V4', '', true)).toBe('🇯🇵 自建 日本 IPv4 01');
        expect(rename('JP-v6', undefined, true)).toBe('🇯🇵 自建 日本 IPv6 02');
        expect(rename('JP-CloudEdge', '导入 03-23 08:30', true)).toBe('🇯🇵 自建 日本 CloudEdge 03');
        expect(rename('JP-Box2', '导入 demo', true)).toBe('🇯🇵 自建 日本 Box2 04');
        expect(rename('JP 原生 家宽 V6 02', '落地', true)).toBe(
            '🇯🇵 自建 日本 原生 家宽 IPv6 落地 05'
        );
        expect(rename('JP 落地 家宽', '落地', true)).toBe('🇯🇵 自建 日本 家宽 落地 06');
        expect(rename('SGP-IPv6-02', '自建', true)).toBe('🇸🇬 自建 新加坡 IPv6 01');
        expect(rename('unknown', '落地', true)).toBe('落地 unknown');
        expect(rename('unknown 落地', '', true)).toBe('unknown 落地');
        expect(rename('JP-Box2', '原名', true)).toBe('JP-Box2');
        expect(rename('JP-Box2', '示例丙', true)).toBe('🇯🇵 示例丙 日本 01');
        expect(createSourceNamer(config)('JP-Box2', '自建')).toBe('🇯🇵 自建 日本 01');
        const again = createSourceNamer(config);
        expect(again('🇯🇵 自建 日本 IPv4 01', '导入 demo', true)).toBe('🇯🇵 自建 日本 IPv4 01');
    });

    it('supports fragment protocols, VMess UTF-8 names and SSR remarks', () => {
        const protocols = [
            'vless',
            'trojan',
            'ss',
            'tuic',
            'hy2',
            'hysteria',
            'hysteria2',
            'anytls',
            'wireguard',
            'socks5',
            'snell',
            'naive+https',
            'http',
            'https',
        ];
        const urls = protocols.map((protocol, i) => demo('狮城', i, protocol));
        const encode = (s) => Buffer.from(s, 'utf8').toString('base64url');
        urls.push(
            'vmess://' + encode(JSON.stringify({ ps: '狮城', add: 'example.org', port: 443 }))
        );
        urls.push(
            'ssr://' +
                encode('example.org:443:origin:aes-128-gcm:plain:cHc/?remarks=' + encode('狮城'))
        );
        const renamed = nameSubscriptionUrls(urls, '示例', config);
        expect(renamed.map(nameOf)).toEqual(
            urls.map((_, i) => '🇸🇬 示例 新加坡 ' + String(i + 1).padStart(2, '0'))
        );
    });
});

describe('source naming integration', () => {
    const first = { id: 'a', url: 'https://a.example.com/sub', name: '示例甲', enabled: true };
    const second = { id: 'b', url: 'https://b.example.com/sub', name: '示例乙', enabled: true };
    const manual = { id: 'm', url: demo('狮城', 91), name: '狮城', group: '示例丙', enabled: true };
    const profile = { id: 'p', subscriptions: ['a', 'b'], manualNodes: ['m'], enabled: true };
    const subs = [first, second, manual];
    const snapshot = (sub) => ({
        state: 'ready',
        config_fingerprint: buildNodeConfigFingerprint(sub),
        nodes_json: JSON.stringify(sub.id === 'a' ? mixed : [demo('US', 93)]),
    });

    it('reads existing snapshots for preview and output without refetching or double prefixes', async () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('d1');
        vi.spyOn(StorageFactory, 'createAdapter').mockReturnValue({
            get: async () => config,
            getProfileById: async () => profile,
            getSubscriptionsByIds: async () => subs,
            getSubscriptionById: async () => first,
        });
        vi.spyOn(StorageFactory, 'createNodeStore').mockReturnValue({
            getSnapshot: async (id) => snapshot(subs.find((s) => s.id === id)),
        });
        const one = await handleSingleSubscriptionMode({}, env, 'a', 'test');
        expect(one.nodes.map((n) => n.name)).toEqual(expected);
        const preview = await handleProfileMode({}, env, 'p', 'test', true);
        const output = await generateCombinedNodeList({ env, config }, config, 'test', subs, '', {
            enableSubscriptions: true,
            prependGroupName: true,
        });
        const allNames = [...expected, '🇺🇸 示例乙 美国 01', '🇸🇬 示例丙 新加坡 01'];
        expect(preview.nodes.map((n) => n.name).sort()).toEqual([...allNames].sort());
        expect(names(output).sort()).toEqual([...allNames].sort());
        expect(fetch).not.toHaveBeenCalled();
    });

    it('applies identical manual names in group preview and output without mutating stored labels', async () => {
        const raw = ['SG-V4', 'SG-V6', 'SG-Transit', 'DE v4', 'DE v6'];
        const entries = raw.map((name, i) => ({
            id: String(i),
            enabled: true,
            name,
            group: '导入 02-19 10:50',
            url: demo(name, i, 'vless'),
        }));
        const expectedManual = [
            '🇸🇬 自建 新加坡 IPv4 01',
            '🇸🇬 自建 新加坡 IPv6 02',
            '🇸🇬 自建 新加坡 Transit 03',
            '🇩🇪 自建 德国 IPv4 01',
            '🇩🇪 自建 德国 IPv6 02',
        ];
        vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('d1');
        vi.spyOn(StorageFactory, 'createAdapter').mockReturnValue({
            get: async () => config,
            getProfileById: async () => ({
                id: 'p',
                manualNodes: entries.map((n) => n.id),
                enabled: true,
            }),
            getSubscriptionsByIds: async () => entries,
            getSubscriptionById: async () => entries[0],
        });
        const single = await handleSingleSubscriptionMode({}, env, '0', 'test');
        expect(single.nodes[0].name).toBe(expectedManual[0]);
        const preview = await handleProfileMode({}, env, 'p', 'test', true);
        const output = await generateCombinedNodeList({ env, config }, config, 'test', entries);
        expect(preview.nodes.map((n) => n.name)).toEqual(expectedManual);
        expect(names(output)).toEqual(expectedManual);
        expect(entries.map((n) => n.name)).toEqual(raw);
        expect(entries.map((n) => nameOf(n.url))).toEqual(raw);
    });

    it('returns names on refresh while storing reversible original labels', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(mixed.join('\n')))
        );
        vi.spyOn(SettingsCache, 'get').mockResolvedValue(config);
        const putSnapshot = vi.fn();
        vi.spyOn(StorageFactory, 'createNodeStore').mockReturnValue({
            getSnapshot: async () => null,
            putSnapshot,
        });
        const result = await refreshSubscriptionSnapshot(env, first);
        expect(result.success).toBe(true);
        expect(result.nodes.map(nameOf)).toEqual(expected);
        expect(putSnapshot.mock.calls[0][0].nodes[0]).toContain('Cloudflare');
    });

    it('names live output the same way as a snapshot', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(mixed.join('\n')))
        );
        const liveConfig = { ...config, enableNodePersistence: false };
        const output = await generateCombinedNodeList(
            { env, config: liveConfig },
            liveConfig,
            'test',
            [first]
        );
        expect(names(output)).toEqual(expected);
    });
});
