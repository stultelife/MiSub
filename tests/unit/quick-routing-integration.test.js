import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import yaml from 'js-yaml';
import { createI18n } from '../../src/i18n/index.js';
import ProfileModal from '../../src/components/modals/ProfileModal.vue';
import { useSettingsStore } from '../../src/stores/settings.js';
import { handleMisubRequest } from '../../functions/modules/subscription/main-handler.js';
import { ProcessorService } from '../../functions/services/processor-service.js';

const quickRouting = {
    enabled: true,
    mode: 'apps',
    chain: 'self',
    dns: 'smart',
    proxyDomains: 'example.org',
};
const nodes = [
    {
        id: 'one',
        name: 'JP 01',
        group: '示例',
        enabled: true,
        url: 'trojan://test@entry.example:443#JP',
    },
    {
        id: 'two',
        name: 'SG-V6',
        group: '导入 02-05 11:16',
        enabled: true,
        url: 'trojan://test@[2001:db8::5]:443#SG-V6',
    },
];
const profile = {
    id: 'sample',
    linkId: 'sample',
    name: 'Sample',
    enabled: true,
    isPublic: false,
    manualNodes: ['one', 'two'],
    subscriptions: [],
    subProfiles: [],
    transformConfigMode: 'custom',
    transformConfig: 'https://templates.example/test.ini',
    subconverter: { engineMode: 'external', backend: 'convert.example' },
};

const createDialog = (overrides = {}) => {
    const pinia = createPinia();
    useSettingsStore(pinia).setConfig({ autoRenameBySource: true });
    return mount(ProfileModal, {
        props: {
            show: true,
            isNew: false,
            profile: { ...profile, ...overrides },
            allSubscriptions: [],
            allManualNodes: nodes,
        },
        global: {
            plugins: [pinia, createI18n({ initialLocale: 'zh-CN' })],
            stubs: {
                Modal: {
                    template:
                        '<section><slot name="body"/><button id="save" @click="$emit(\'confirm\')">Save</button></section>',
                },
                SubscriptionSelector: true,
                SubProfileSelector: true,
            },
        },
    });
};

function request(userAgent, query = '', opts = {}) {
    const store = new Map([
        ['misub_profiles_v1', JSON.stringify([{ ...profile, quickRouting, ...opts }])],
        ['misub_subscriptions_v1', JSON.stringify(nodes)],
        [
            'worker_settings_v1',
            JSON.stringify({
                profileToken: 'profiles',
                autoRenameBySource: true,
                enableAccessLog: false,
                enableTrafficNode: false,
                customDnsOverride: 'dns:\n  enable: true\n  nameserver: [192.0.2.1]',
            }),
        ],
    ]);
    const env = {
        MISUB_KV: {
            get: async (key) => store.get(key) ?? null,
            put: async (k, v) => store.set(k, v),
            delete: async (k) => store.delete(k),
        },
    };
    return handleMisubRequest({
        request: new Request('https://test.example/profiles/sample' + query, {
            headers: { 'User-Agent': userAgent },
        }),
        env,
        waitUntil: () => {},
    });
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('quick routing profile editor', () => {
    it('saves one-click defaults without erasing prior templates and shows automatic manual labels', async () => {
        const wrapper = createDialog();
        const toggle = wrapper.get('[data-testid="quick-routing"] [role=switch]');
        expect(toggle.attributes('aria-checked')).toBe('false');
        await toggle.trigger('click');
        expect(wrapper.get('[data-testid=routing-mode]').element.value).toBe('apps');
        expect(wrapper.get('[data-testid=routing-dns]').element.value).toBe('smart');
        expect(wrapper.get('[data-testid=routing-chain]').element.value).toBe('off');
        await wrapper.get('[data-testid=routing-chain]').setValue('self');
        await wrapper.get('[data-testid=proxyDomains]').setValue('example.org');
        await wrapper.findAll('[role=tab]')[2].trigger('click');
        expect(wrapper.text()).toContain('🇸🇬 自建 新加坡 IPv6 01');
        await wrapper.get('#save').trigger('click');
        const saved = wrapper.emitted('save')[0][0];
        expect(saved).toMatchObject({
            quickRouting,
            transformConfig: profile.transformConfig,
            subconverter: { engineMode: 'external' },
        });
        expect(profile.quickRouting).toBeUndefined();
        wrapper.unmount();
    });
    it('prevents invalid overrides and allows an immediate return to the existing scheme', async () => {
        const wrapper = createDialog({ quickRouting });
        await wrapper.get('[data-testid=directDomains]').setValue('https://test.example/page');
        await wrapper.get('#save').trigger('click');
        expect(wrapper.emitted('save')).toBeUndefined();
        expect(wrapper.get('[data-testid=directDomains]').attributes('aria-invalid')).toBe('true');
        expect(wrapper.get('details').element.open).toBe(true);
        await wrapper.get('[data-testid="quick-routing"] [role=switch]').trigger('click');
        await wrapper.get('#save').trigger('click');
        expect(wrapper.emitted('save')[0][0].quickRouting.enabled).toBe(false);
        wrapper.unmount();
    });
});

describe('quick routing subscription endpoint', () => {
    it.each([
        ['FlClash/0.8', ''],
        ['Clash-Verge/2.0', ''],
        ['Test', '?target=clash&builtin=1'],
    ])('renders %s locally before any old backend or remote template', async (agent, query) => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const response = await request(agent, query);
        expect(response.status).toBe(200);
        expect(response.headers.get('x-misub-mode')).toBe('quick-routing-clash');
        const config = yaml.load(await response.text());
        expect(config.proxies).toHaveLength(3);
        expect(config.proxies.find((p) => p['dialer-proxy'])).toMatchObject({
            name: '经中继｜🇸🇬 自建 新加坡 IPv6 01',
            'dialer-proxy': '🔗 中继选择',
        });
        expect(config.dns.listen).toBe('127.0.0.1:1053');
        expect(config.rules[0]).toBe('DOMAIN-SUFFIX,example.org,🚀 默认代理');
        expect(config['proxy-groups'].find((g) => g.name === '🔗 中继选择').proxies).toEqual([
            '🇯🇵 日本节点',
        ]);
        expect(fetch).not.toHaveBeenCalled();
    });
    it('keeps Shadowrocket on the original node subscription', async () => {
        const response = await request('Shadowrocket/2.2');
        expect(response.status).toBe(200);
        const raw = Buffer.from(await response.text(), 'base64').toString('utf8');
        expect(raw.trim().split('\n')).toHaveLength(2);
        expect(decodeURIComponent(raw)).toContain('🇸🇬 自建 新加坡 IPv6 01');
        expect(raw).not.toContain('dialer-proxy');
    });
    it('returns an error instead of replacing a routing profile with raw nodes on failure', async () => {
        vi.spyOn(ProcessorService, 'renderOutput').mockRejectedValueOnce(
            new Error('renderer failed')
        );
        const response = await request('Mihomo/1');
        expect(response.status).toBe(502);
        expect(await response.text()).not.toContain('trojan');
    });
});
