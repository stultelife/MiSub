import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import {
    handleRuleTemplatesRequest,
    resolveRuleTemplateSource,
} from '../../functions/modules/rule-template-handler.js';
import { renderClashFromIniTemplate } from '../../functions/modules/subscription/template-pipeline.js';

const groups = [
    '[Proxy Group]',
    '🚀 默认代理 = select, 🖥️ 落地选择, DIRECT',
    '🔗 中继选择 = select, JP, REJECT',
    '🖥️ 落地选择 = select, REJECT',
    '🎯 直连 = select, DIRECT',
    '🐟 漏网之鱼 = select, 🚀 默认代理, DIRECT',
    '[custom]',
    'custom_chain_proxy=🖥️ 落地选择`🔗 中继选择`经中继｜',
];
const appRules = Array.from(
    { length: 21 },
    (_, i) => 'ruleset=🚀 默认代理,https://rules.example/geosite/test-' + i + '.mrs'
);
const partial = [...groups, ...appRules.slice(0, 6)].join('\n');

function render(content, isMeta = true) {
    return yaml.load(
        renderClashFromIniTemplate(content, {
            ruleLevel: 'none',
            isMeta,
            proxies: [
                {
                    name: 'JP',
                    type: 'trojan',
                    server: 'entry.example',
                    port: 443,
                    password: 'demo',
                },
                {
                    name: '美国 落地',
                    type: 'trojan',
                    server: 'exit.example',
                    port: 443,
                    password: 'demo',
                },
            ],
        })
    );
}

describe('Legacy chain INI rule tail', () => {
    it('keeps application rules and restores domestic and overseas routing for incomplete presets', () => {
        const result = render(partial);
        expect(Object.keys(result['rule-providers'])).toHaveLength(6);
        expect(result.rules).toHaveLength(10);
        expect(result.rules.slice(-4)).toEqual([
            'GEOSITE,geolocation-!cn,🚀 默认代理',
            'GEOSITE,cn,🎯 直连',
            'GEOIP,CN,🎯 直连',
            'MATCH,🐟 漏网之鱼',
        ]);
        expect(render(partial, false).rules.slice(6)).toEqual([
            'GEOIP,CN,🎯 直连',
            'MATCH,🐟 漏网之鱼',
        ]);
    });

    it('preserves existing domain and IP policy choices without duplicates', () => {
        const result = render(
            partial +
                '\nruleset=REJECT,[]GEOSITE,CN\nruleset=DIRECT,https://rules.example/geoip/cn.mrs'
        );
        expect(result.rules).toHaveLength(10);
        expect(result.rules[6]).toBe('GEOSITE,CN,REJECT');
        expect(result.rules.slice(-2)).toEqual([
            'GEOSITE,geolocation-!cn,🚀 默认代理',
            'MATCH,🐟 漏网之鱼',
        ]);
    });

    it('leaves intentional MATCH policies and other chain templates untouched', () => {
        const complete = render(partial + '\nruleset=REJECT,[]MATCH');
        expect(complete.rules).toHaveLength(7);
        expect(complete.rules.at(-1)).toBe('MATCH,REJECT');
        expect(render(partial.replace('经中继｜', 'Custom')).rules).toHaveLength(6);
        expect(render(partial.replace('🐟 漏网之鱼', 'Other')).rules).toHaveLength(6);
    });

    it('retains all 22 rules and a single catch-all through template storage and rendering', async () => {
        const content = [
            ...groups,
            '#' + 'X'.repeat(6000),
            ...appRules,
            'ruleset=🐟 漏网之鱼,[]FINAL',
        ].join('\n');
        const data = new Map();
        const storage = { get: (key) => data.get(key), put: (key, value) => data.set(key, value) };
        const request = new Request('https://example.invalid/api/rule_templates', {
            method: 'POST',
            body: JSON.stringify({ templates: [{ id: 'demo', name: 'Demo', content }] }),
        });
        const response = await handleRuleTemplatesRequest(request, {
            __TEST_STORAGE_ADAPTER: storage,
        });
        expect((await response.json()).success).toBe(true);
        const saved = await resolveRuleTemplateSource(storage, { kind: 'custom', value: 'demo' });
        expect(saved.content).toBe(content);
        const result = render(saved.content);
        expect(result.rules).toHaveLength(22);
        expect(result.rules.at(-1)).toBe('MATCH,🐟 漏网之鱼');
        expect(Object.keys(result['rule-providers'])).toHaveLength(21);
    });
});
