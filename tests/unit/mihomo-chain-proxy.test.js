import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { parseIniTemplate } from '../../functions/modules/subscription/template-parsers/ini-template-parser.js';
import { applySmartModelOptimizations } from '../../functions/modules/subscription/template-processor.js';
import { renderClashFromTemplateModel } from '../../functions/modules/subscription/template-renderers/render-clash.js';
import { renderClashFromIniTemplate } from '../../functions/modules/subscription/template-pipeline.js';

const PROXIES = [
    { name: 'HK-01', type: 'trojan', server: '1.1.1.1', port: 443, password: 'pass' },
    { name: 'JP-01', type: 'trojan', server: '2.2.2.2', port: 443, password: 'pass' },
];

function render(template, options = {}) {
    const { proxies = PROXIES, ...renderOptions } = options;
    return yaml.load(
        renderClashFromIniTemplate(template, {
            proxies: proxies.map((proxy) => ({ ...proxy })),
            ruleLevel: 'none',
            ...renderOptions,
        })
    );
}

function group(name, type, members) {
    return `custom_proxy_group=${name}\`${type}\`${members}`;
}

const CHAIN_TEMPLATE = [
    '[custom]',
    group('🔗 链式落地', 'select', '[]🔗 链式前置'),
    group('🔗 链式前置', 'select', '.*'),
    `custom_chain_proxy=🔗 链式落地\`🔗 链式前置`,
    '',
    '[Rule]',
    'MATCH,🔗 链式落地',
].join('\n');

describe('Mihomo chain proxy', () => {
    it('does not emit dialer-proxy for non-Meta clients', () => {
        const parsed = render(CHAIN_TEMPLATE, { isMeta: false });

        expect(parsed.proxies.map((proxy) => proxy.name)).toEqual(['HK-01', 'JP-01']);
        expect(parsed.proxies.every((proxy) => proxy['dialer-proxy'] === undefined)).toBe(true);

        const landing = parsed['proxy-groups'].find((item) => item.name === '🔗 链式落地');
        expect(landing.proxies).toEqual(['🔗 链式前置']);
    });

    it('creates plain fallback groups for non-Meta clients when groups are omitted', () => {
        const parsed = render(
            [
                '[custom]',
                `  custom_chain_proxy=🔗 落地\`🔗 入口`,
                '',
                '[Rule]',
                'MATCH,🔗 落地',
            ].join('\n'),
            { isMeta: false }
        );

        expect(parsed.proxies.every((proxy) => proxy['dialer-proxy'] === undefined)).toBe(true);
        expect(parsed['proxy-groups'].find((item) => item.name === '🔗 落地').proxies).toEqual([
            'HK-01',
            'JP-01',
        ]);
        expect(parsed['proxy-groups'].find((item) => item.name === '🔗 入口').proxies).toEqual([
            'HK-01',
            'JP-01',
        ]);
    });

    it('expands landing copies with dialer-proxy for Meta clients', () => {
        const parsed = render(CHAIN_TEMPLATE, { isMeta: true });

        const copies = parsed.proxies.filter((proxy) => proxy['dialer-proxy']);
        expect(copies.map((proxy) => proxy.name)).toEqual([
            '🔗 链式落地 - HK-01',
            '🔗 链式落地 - JP-01',
        ]);
        expect(copies.every((proxy) => proxy['dialer-proxy'] === '🔗 链式前置')).toBe(true);
        expect(parsed.proxies.find((proxy) => proxy.name === 'HK-01')['dialer-proxy']).toBe(
            undefined
        );

        const landing = parsed['proxy-groups'].find((item) => item.name === '🔗 链式落地');
        expect(landing.type).toBe('select');
        expect(landing.proxies).toEqual(['🔗 链式落地 - HK-01', '🔗 链式落地 - JP-01']);
    });

    it('does not mutate the source model when rendered repeatedly', () => {
        const sharedProxies = PROXIES.map((proxy) => ({ ...proxy }));
        const model = applySmartModelOptimizations(
            parseIniTemplate(CHAIN_TEMPLATE, {
                proxies: sharedProxies,
                isMeta: true,
                ruleLevel: 'none',
            })
        );
        const first = yaml.load(renderClashFromTemplateModel(model));
        const second = yaml.load(renderClashFromTemplateModel(model));

        expect(first.proxies.filter((proxy) => proxy['dialer-proxy'])).toHaveLength(2);
        expect(second.proxies.filter((proxy) => proxy['dialer-proxy'])).toHaveLength(2);
        expect(model.proxies).toHaveLength(2);
        expect(sharedProxies).toHaveLength(2);
        expect(sharedProxies.every((proxy) => proxy['dialer-proxy'] === undefined)).toBe(true);
    });

    it('keeps the entry group free of landing copies to avoid dialer-proxy loops', () => {
        const parsed = render(CHAIN_TEMPLATE, { isMeta: true });

        const entry = parsed['proxy-groups'].find((item) => item.name === '🔗 链式前置');
        expect(entry.proxies).toEqual(['HK-01', 'JP-01']);
        expect(entry.proxies.some((name) => String(name).startsWith('🔗 链式落地'))).toBe(false);
    });

    it('removes dynamic entry membership options that could reintroduce landing copies', () => {
        const parsed = render(
            [
                '[Proxy Group]',
                '落地 = select, 入口',
                '入口 = select, include-all=true',
                '',
                '[custom]',
                `custom_chain_proxy=落地\`入口`,
                '',
                '[Rule]',
                'MATCH,落地',
            ].join('\n'),
            { isMeta: true }
        );

        const entry = parsed['proxy-groups'].find((item) => item.name === '入口');
        expect(entry.proxies).toEqual(['HK-01', 'JP-01']);
        expect(entry['include-all']).toBeUndefined();
    });

    it('leaves templates without custom_chain_proxy untouched', () => {
        const parsed = render(
            [
                '[custom]',
                group('节点选择', 'select', '.*'),
                group('入口节点', 'select', '.*'),
                '',
                '[Rule]',
                'MATCH,节点选择',
            ].join('\n'),
            { isMeta: true }
        );

        expect(parsed.proxies.every((proxy) => proxy['dialer-proxy'] === undefined)).toBe(true);
    });

    it('creates missing landing and entry groups automatically', () => {
        const parsed = render(
            ['[custom]', `custom_chain_proxy=🔗 落地\`🔗 入口`, '', '[Rule]', 'MATCH,🔗 落地'].join(
                '\n'
            ),
            { isMeta: true }
        );

        const landing = parsed['proxy-groups'].find((item) => item.name === '🔗 落地');
        expect(landing.proxies).toEqual(['🔗 落地 - HK-01', '🔗 落地 - JP-01']);

        const entry = parsed['proxy-groups'].find((item) => item.name === '🔗 入口');
        expect(entry.proxies).toEqual(['HK-01', 'JP-01']);
    });

    it('supports a custom landing copy prefix', () => {
        const parsed = render(
            [
                '[custom]',
                `custom_chain_proxy=🔗 落地\`🔗 入口\`CHAIN: `,
                '',
                '[Rule]',
                'MATCH,🔗 落地',
            ].join('\n'),
            { isMeta: true }
        );

        const copies = parsed.proxies.filter((proxy) => proxy['dialer-proxy'] === '🔗 入口');
        expect(copies.map((proxy) => proxy.name)).toEqual(['CHAIN: HK-01', 'CHAIN: JP-01']);
    });
});

describe('filtered INI chain exits', () => {
    function ini(filter = '^(?!经中继｜.*落地).*$') {
        return [
            '[Proxy Group]',
            'Exit = select, REJECT, Exclude-Filter=' + filter + ', empty-fallback=REJECT',
            'Relay = select, Region, REJECT, Exclude-Filter=^REJECT$',
            '[custom]',
            'custom_chain_proxy=Exit\`Relay\`经中继｜',
            group('Region', 'select', '.*'),
            '[Rule]',
            'MATCH,Exit',
        ].join('\n');
    }
    function node(name, id) {
        return { name, type: 'trojan', server: id + '.example', port: 443, password: 'demo' };
    }
    function members(config, name) {
        return config['proxy-groups'].find((g) => g.name === name)?.proxies;
    }

    it('uses only marked exits and excludes even renamed copies from nested relay groups', () => {
        const parsed = render(ini(), {
            isMeta: true,
            proxies: [
                node('自建 JP', 'a'),
                node('Transit', 'b'),
                node('落地 JP', 'c'),
                node('Alias', 'c'),
            ],
        });
        expect(parsed.proxies).toHaveLength(5);
        expect(members(parsed, 'Exit')).toEqual(['经中继｜落地 JP']);
        expect(members(parsed, 'Relay')).toEqual(['Region']);
        expect(members(parsed, 'Region')).toEqual(['自建 JP', 'Transit']);
        expect(parsed['proxy-groups'].some((g) => 'Exclude-Filter' in g)).toBe(false);
    });

    it('keeps all unmarked self-hosted nodes as normal regional choices', () => {
        const parsed = render(ini(), {
            isMeta: true,
            proxies: [node('🇯🇵 自建 JP 01', 'a'), node('非自建', 'b')],
        });
        expect(members(parsed, 'Exit')).toEqual(['REJECT']);
        expect(members(parsed, 'Region')).toEqual(['🇯🇵 自建 JP 01', '非自建']);
        expect(parsed.proxies).toHaveLength(2);
        expect(parsed.rules).toContain('MATCH,Exit');
    });

    it.each([true, false])(
        'does not offer an empty chain to normal selectors (Meta %s)',
        (isMeta) => {
            const preset = [
                '[Proxy Group]',
                '🚀 默认代理 = select, 🖥️ 落地选择, Region, DIRECT',
                '🔗 中继选择 = select, Region, REJECT, Exclude-Filter=^REJECT$',
                '🖥️ 落地选择 = select, REJECT, Exclude-Filter=^(?!经中继｜.*落地).*$, empty-fallback=REJECT',
                'App = select, 🚀 默认代理, 🖥️ 落地选择, Region, DIRECT',
                'ChainOnly = select, 🖥️ 落地选择, DIRECT',
                '[custom]',
                'custom_chain_proxy=🖥️ 落地选择\`🔗 中继选择\`经中继｜',
                group('Region', 'select', '.*'),
                '[Rule]',
                'DOMAIN,example.org,🖥️ 落地选择',
                'MATCH,🚀 默认代理',
            ].join('\n');
            const parsed = render(preset, {
                isMeta,
                proxies: [node('自建 HK 01', 'a'), node('Transit', 'b')],
            });
            expect(parsed.proxies).toHaveLength(2);
            expect(members(parsed, 'Region')).toEqual(['自建 HK 01', 'Transit']);
            expect(members(parsed, '🖥️ 落地选择')).toEqual(['REJECT']);
            expect(members(parsed, '🚀 默认代理')).toEqual(['Region', 'DIRECT']);
            expect(members(parsed, 'App')).toEqual(['🚀 默认代理', 'Region', 'DIRECT']);
            expect(members(parsed, 'ChainOnly')).toEqual(['🖥️ 落地选择', 'DIRECT']);
            expect(parsed.rules).toContain('DOMAIN,example.org,🖥️ 落地选择');
            if (isMeta) {
                const tagged = render(preset, {
                    isMeta,
                    proxies: [node('自建 HK 01', 'a'), node('落地 JP 01', 'b')],
                });
                expect(members(tagged, '🖥️ 落地选择')).toEqual(['经中继｜落地 JP 01']);
                expect(members(tagged, '🚀 默认代理')[0]).toBe('🖥️ 落地选择');
            }
        }
    );

    it('keeps manual batches regional unless explicitly marked and combines both marker sources', () => {
        const parsed = yaml.load(
            renderClashFromIniTemplate(ini(), {
                isMeta: true,
                ruleLevel: 'none',
                enableUdp: true,
                skipCertVerify: true,
                enableTfo: true,
                addFlagEmoji: false,
                manualBatchNodes: [
                    {
                        url: 'trojan://demo@edge.example:443#Original',
                        group: 'Batch',
                        manualBatch: { id: 'test', marked: true },
                    },
                    {
                        url: 'trojan://demo@relay.example:443#Transit',
                        group: 'Batch',
                        manualBatch: { id: 'plain' },
                    },
                ],
                nodeList:
                    'trojan://demo@edge.example:443#Numbered\ntrojan://demo@relay.example:443#Transit\ntrojan://demo@tagged.example:443#落地',
            })
        );
        expect(members(parsed, 'Exit')).toEqual(['经中继｜Numbered', '经中继｜落地']);
        expect(members(parsed, 'Region')).toEqual(['Transit']);
    });

    it('keeps a rejected selector when neither a relay nor an exit can be selected safely', () => {
        for (const [template, proxies] of [
            [ini(), PROXIES],
            [ini(), [node('自建 JP', 'a')]],
            [ini('^(?!经中继｜.*DE).*$'), [node('自建 JP', 'a'), node('Transit', 'b')]],
            [ini('['), PROXIES],
        ]) {
            const parsed = render(template, { isMeta: true, proxies });
            expect(parsed.proxies).toHaveLength(proxies.length);
            expect(members(parsed, 'Exit')).toEqual(['REJECT']);
        }
    });

    it('does not silently replace empty ACL selectors with every node', () => {
        for (const [exit, entry] of [
            ['(HK)', '(DE)'],
            ['(DE)', '(JP)'],
        ]) {
            const template = [
                '[custom]',
                group('Exit', 'select', exit),
                group('Relay', 'select', entry),
                'custom_chain_proxy=Exit\`Relay',
                '[Rule]',
                'MATCH,Exit',
            ].join('\n');
            const parsed = render(template, { isMeta: true });
            expect(parsed.proxies).toHaveLength(2);
            expect(members(parsed, 'Exit')).toEqual(['REJECT']);
            expect(parsed.rules).toContain('MATCH,Exit');
        }
    });
});
