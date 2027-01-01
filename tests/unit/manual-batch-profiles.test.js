import { afterEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createI18n } from '../../src/i18n/index.js';
import ProfileModal from '../../src/components/modals/ProfileModal.vue';
import NodeSelector from '../../src/components/modals/ProfileModal/NodeSelector.vue';
import ProfileCard from '../../src/components/profiles/ProfileCard.vue';
import { handleSingleSubscriptionMode } from '../../functions/modules/subscription/single-subscription.js';
import { handleProfileMode } from '../../functions/modules/subscription/profile-handler.js';
import { handleMisubRequest } from '../../functions/modules/subscription/main-handler.js';
import { handlePublicProfilesRequest } from '../../functions/modules/api-handler.js';
import { handleExternalPreviewRequest } from '../../functions/modules/external-preview-handler.js';

const rules = { id: 'demo-batch', mode: 'number', baseName: 'Edge', prefix: 'Sample', start: 2 };
const member = (id, enabled = true) => ({
    id,
    name: 'Node ' + id,
    group: 'Test',
    isManualNode: true,
    enabled,
    manualBatch: rules,
    url: 'trojan://test@' + id + '.example:443#' + id,
});
const other = { ...member('other'), manualBatch: { id: 'unrelated' }, group: 'Other' };
const profile = {
    id: 'sample',
    linkId: 'sample',
    name: 'Sample',
    enabled: true,
    subscriptions: [],
    manualNodes: ['first'],
    manualBatchIds: [rules.id],
};
const plugins = () => [createPinia(), createI18n({ initialLocale: 'zh-CN' })];

function environment(profiles, items) {
    const store = new Map([
        ['misub_profiles_v1', JSON.stringify(profiles)],
        ['misub_subscriptions_v1', JSON.stringify(items)],
        [
            'worker_settings_v1',
            JSON.stringify({
                profileToken: 'profiles',
                autoRenameBySource: false,
                enableFlagEmoji: false,
                enableAccessLog: false,
                enableTrafficNode: false,
            }),
        ],
    ]);
    return {
        MISUB_KV: {
            get: vi.fn(async (key) => store.get(key) ?? null),
            put: vi.fn(async (k, v) => store.set(k, v)),
            delete: vi.fn(async (k) => store.delete(k)),
        },
    };
}

afterEach(() => vi.unstubAllGlobals());

describe('manual batch picker', () => {
    it('saves the batch reference and keeps explicit choices and their order', async () => {
        const items = [member('first'), member('second'), other];
        const existing = { ...profile, manualNodes: ['other', 'first'], manualBatchIds: [] };
        const wrapper = mount(ProfileModal, {
            props: {
                show: true,
                isNew: false,
                profile: existing,
                allSubscriptions: [],
                allManualNodes: items,
            },
            global: {
                plugins: plugins(),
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
        await wrapper.findAll('[role=tab]')[2].trigger('click');
        const entries = wrapper.findAll('[data-testid=follow-manual-batch]');
        expect(entries).toHaveLength(2);
        expect(wrapper.text()).toContain('Sample Edge 03');
        await entries[0].setValue(true);
        expect(wrapper.text()).toContain('已随批次加入');
        await wrapper.get('#save').trigger('click');
        expect(wrapper.emitted('save')[0][0]).toMatchObject({
            manualBatchIds: [rules.id],
            manualNodes: ['other', 'first'],
        });
        expect(existing.manualBatchIds).toEqual([]);
        wrapper.unmount();
    });

    it('shows removed batch references even without nodes, so they can be detached', async () => {
        const wrapper = mount(NodeSelector, {
            props: { selectedBatches: ['missing'] },
            global: { plugins: plugins() },
        });
        await wrapper.get('[data-testid=follow-manual-batch]').setValue(false);
        expect(wrapper.emitted('update:selectedBatches')[0][0]).toEqual([]);
        wrapper.unmount();
    });

    it('counts overlapping links once on the profile card', () => {
        const wrapper = mount(ProfileCard, {
            props: { profile, manualNodes: [member('first'), member('next'), other] },
            global: { plugins: plugins() },
        });
        expect(wrapper.text()).toContain('2 个节点');
        wrapper.unmount();
    });
});

describe('dynamic profile membership', () => {
    it('keeps a member number when opening its own node preview', async () => {
        const env = environment([profile], [member('first'), other, member('second')]);
        const result = await handleSingleSubscriptionMode(null, env, 'second', 'test');
        expect(result.nodes[0].name).toBe('Sample Edge 03');
    });
    it.each(['FlClash/0.8', 'Clash-Verge/2.0'])(
        'resolves renamed exits in an INI subscription for %s',
        async (agent) => {
            const template = [
                '[Proxy Group]',
                'Exit = select, REJECT, Exclude-Filter=^(?!经中继｜.*落地).*$, empty-fallback=REJECT',
                'Relay = select, Region, REJECT, Exclude-Filter=^REJECT$',
                '[custom]',
                'custom_chain_proxy=Exit`Relay`经中继｜',
                'custom_proxy_group=Region`select`.*',
                '[Rule]',
                'MATCH,Exit',
            ].join('\n');
            const entry = {
                ...member('entry'),
                group: 'Transit',
                manualBatch: undefined,
                name: 'JP',
            };
            const env = environment(
                [
                    {
                        ...profile,
                        manualNodes: ['entry'],
                        transformConfigMode: 'custom_template',
                        transformConfig: 'custom:local',
                        subconverter: { engineMode: 'builtin' },
                    },
                ],
                [entry, { ...member('first'), group: '落地' }, other]
            );
            await env.MISUB_KV.put(
                'misub_rule_templates_v1',
                JSON.stringify([{ id: 'local', name: 'Test', type: 'ini', content: template }])
            );
            const request = new Request('https://demo.example/profiles/sample?clash', {
                headers: { 'User-Agent': agent },
            });
            const network = vi.fn();
            vi.stubGlobal('fetch', network);
            const response = await handleMisubRequest({ request, env, waitUntil: () => {} });
            expect(response.status).toBe(200);
            const config = yaml.load(await response.text());
            expect(config.proxies).toHaveLength(3);
            expect(config.proxies.find((p) => p['dialer-proxy'])).toMatchObject({
                name: '经中继｜Sample Edge 02',
                server: 'first.example',
                'dialer-proxy': 'Relay',
            });
            const groups = Object.fromEntries(
                config['proxy-groups'].map((g) => [g.name, g.proxies])
            );
            expect(groups.Exit).toEqual(['经中继｜Sample Edge 02']);
            expect(groups.Region).toEqual([
                config.proxies.find((p) => p.server === 'entry.example').name,
            ]);
            expect(config.rules).toEqual(['MATCH,Exit']);
            expect(network).not.toHaveBeenCalled();
        }
    );

    it('keeps explicit batch labels in direct and nested chains with global flags enabled', async () => {
        const route = { enabled: true, chain: 'self', mode: 'basic' };
        const parent = {
            ...profile,
            id: 'parent',
            linkId: 'parent',
            manualNodes: ['entry'],
            manualBatchIds: [],
            subProfiles: ['sample'],
            quickRouting: route,
        };
        const entry = { ...member('entry'), group: 'Transit', manualBatch: undefined, name: 'JP' };
        const env = environment(
            [
                profile,
                parent,
                {
                    ...profile,
                    id: 'direct',
                    linkId: 'direct',
                    manualNodes: ['entry'],
                    quickRouting: route,
                },
            ],
            [entry, member('first')]
        );
        await env.MISUB_KV.put(
            'worker_settings_v1',
            JSON.stringify({
                profileToken: 'demo&share',
                enableFlagEmoji: true,
                enableAccessLog: false,
                enableTrafficNode: false,
            })
        );
        for (const id of ['direct', 'parent']) {
            const request = new Request('https://demo.example/demo&share/' + id + '?clash', {
                headers: { 'User-Agent': 'FlClash/0.8' },
            });
            const response = await handleMisubRequest({ request, env, waitUntil: () => {} });
            expect(response.status).toBe(200);
            const config = yaml.load(await response.text());
            expect(config.proxies.map((n) => n.name)).toContain('Sample Edge 02');
            expect(config.proxies.filter((n) => n['dialer-proxy']).map((n) => n.name)).toEqual([
                '经中继｜Sample Edge 02',
            ]);
        }
    });

    it('resolves the same members and names in preview, nested groups, and actual subscriptions', async () => {
        const network = vi.fn();
        vi.stubGlobal('fetch', network);
        const parent = {
            ...profile,
            id: 'parent',
            linkId: 'parent',
            subProfiles: [profile.id],
            manualBatchIds: [],
            manualNodes: [],
        };
        const items = [
            member('second'),
            member('first'),
            member('disabled', false),
            other,
            {
                id: 'remote',
                name: 'Ignore',
                enabled: true,
                group: 'Test',
                url: 'https://source.example/list',
            },
        ];
        const env = environment([profile, parent], items);
        const preview = async (id) =>
            (await handleProfileMode(null, env, id, 'test', true)).nodes.map((n) => n.name);
        const output = async (id) => {
            const request = new Request('https://test.example/profiles/' + id + '?nocache', {
                headers: { 'User-Agent': 'Shadowrocket/2.0' },
            });
            const response = await handleMisubRequest({ request, env, waitUntil: () => {} });
            expect(response.status).toBe(200);
            return Buffer.from(await response.text(), 'base64')
                .toString('utf8')
                .trim()
                .split('\n')
                .map((uri) => decodeURIComponent(uri.split('#').pop()));
        };
        const expected = ['Sample Edge 02', 'Sample Edge 03'];
        expect(await preview('sample')).toEqual(expected);
        expect(await preview('parent')).toEqual(expected);
        expect(await output('sample')).toEqual(expected);
        expect(await output('parent')).toEqual(expected);
        const updated = [...items, member('third')].map((item) => ({ ...item, group: 'New name' }));
        await env.MISUB_KV.put('misub_subscriptions_v1', JSON.stringify(updated));
        expect(await output('sample')).toEqual([...expected, 'Sample Edge 04']);
        expect(await preview('sample')).toEqual([...expected, 'Sample Edge 04']);
        expect(network).not.toHaveBeenCalled();
    });

    it('keeps each followed batch in its stored order even when individual picks overlap', async () => {
        const explicit = { ...member('pinned'), manualBatch: { id: 'fixed', mode: 'original' } };
        const secondBatch = { ...other, manualBatch: { ...other.manualBatch, mode: 'original' } };
        const env = environment(
            [
                {
                    ...profile,
                    manualNodes: ['first', 'pinned'],
                    manualBatchIds: ['unrelated', rules.id],
                },
            ],
            [member('second'), explicit, member('first'), secondBatch]
        );
        const preview = await handleProfileMode(null, env, 'sample', 'test', true);
        expect(preview.nodes.map((node) => new URL(node.url).hostname)).toEqual([
            'pinned.example',
            'other.example',
            'second.example',
            'first.example',
        ]);
        const request = new Request('https://test.example/profiles/sample?nocache', {
            headers: { 'User-Agent': 'Shadowrocket/2.0' },
        });
        const response = await handleMisubRequest({ request, env, waitUntil: () => {} });
        const lines = Buffer.from(await response.text(), 'base64')
            .toString('utf8')
            .trim()
            .split('\n');
        expect(lines.map((line) => new URL(line).hostname)).toEqual(
            preview.nodes.map((node) => new URL(node.url).hostname)
        );
    });

    it('does not include a remote source with the same legacy group', async () => {
        const env = environment(
            [{ ...profile, manualNodes: [], manualBatchIds: ['group:Test'] }],
            [
                { ...member('legacy'), manualBatch: undefined },
                {
                    id: 'remote',
                    name: 'Remote',
                    enabled: true,
                    group: 'Test',
                    url: 'https://source.example/list',
                },
            ]
        );
        const network = vi.fn();
        vi.stubGlobal('fetch', network);
        const result = await handleProfileMode(null, env, 'sample', 'test', true);
        expect(result.nodes).toHaveLength(1);
        expect(result.nodes[0].name).toBe('Node legacy');
        expect(network).not.toHaveBeenCalled();
    });

    it('shares one read for public counts, keeping member credentials and batch IDs private', async () => {
        const visible = { ...profile, isPublic: true };
        const env = environment(
            [visible, { ...visible, id: 'also-public' }],
            [member('first'), member('next'), other]
        );
        const result = await (await handlePublicProfilesRequest(env)).json();
        expect(result.data.map((p) => p.manualNodeCount)).toEqual([2, 2]);
        expect(JSON.stringify(result.data)).not.toMatch(
            /demo-batch|\.example|trojan:|manualBatchIds/
        );
        expect(
            env.MISUB_KV.get.mock.calls.filter(([key]) => key === 'misub_subscriptions_v1')
        ).toHaveLength(1);
        const external = await (await handleExternalPreviewRequest(null, env, 'sample')).json();
        expect(external.data.counts.manualNodes).toBe(2);
    });
});
