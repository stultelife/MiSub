import { describe, expect, it, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from '../../src/i18n/index.js';
import { useSettingsStore } from '../../src/stores/settings.js';
import { useDataStore } from '../../src/stores/useDataStore.js';
import { useManualNodes } from '../../src/composables/useManualNodes.js';
import ManualNodeEditModal from '../../src/components/modals/ManualNodeEditModal.vue';
import BasicSettings from '../../src/components/settings/sections/BasicSettings.vue';
import { DEFAULT_SETTINGS } from '../../src/constants/default-settings.js';
import Modal from '../../src/components/forms/Modal.vue';
import { parseNodeList } from '../../functions/modules/utils/node-parser.js';
import { urlToClashProxy } from '../../functions/utils/url-to-clash.js';
import { generateCombinedNodeList } from '../../functions/services/subscription-service.js';

const hosts = [
    '192.0.2.1',
    '[2001:db8:10:20::1]',
    '198.51.100.1',
    '203.0.113.1',
    '[2001:db8:1:2:3:4:5:6]',
];
const uuid = '00000000-1111-4222-8333-000000000001';
const publicKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const yaml =
    'proxies:\n\n' +
    hosts
        .map((host, index) =>
            [
                '  - name: "Demo ' + index + '"',
                '    type: vless',
                '    server: ' + host,
                '    port: ' + (index < 3 ? 443 : 8443),
                '    uuid: ' + uuid,
                '    network: tcp',
                '    tls: true',
                '    udp: ' + (index !== 2),
                '    flow: xtls-rprx-vision',
                '    servername: tls.example.org',
                '    client-fingerprint: chrome',
                '    reality-opts:',
                '      public-key: ' + publicKey,
                '      short-id: 0012345678901234',
            ].join('\n')
        )
        .join('\n\n');

function openDialog(content, group) {
    return mount(ManualNodeEditModal, {
        props: { show: true, isNew: true, editingNode: { url: content, group } },
        global: { plugins: [createI18n({ initialLocale: 'zh-CN' })], stubs: { Teleport: true } },
    });
}

function verifyProxies(urls) {
    expect(urls).toHaveLength(5);
    urls.forEach((url, index) => {
        expect(new URL(url).hostname).toBe(hosts[index]);
        expect(urlToClashProxy(url)).toMatchObject({
            name: 'Demo ' + index,
            type: 'vless',
            uuid,
            tls: true,
            server: hosts[index].replace(/[[\]]/g, ''),
            port: index < 3 ? 443 : 8443,
            udp: index !== 2,
            flow: 'xtls-rprx-vision',
            servername: 'tls.example.org',
            'client-fingerprint': 'chrome',
            'reality-opts': { 'public-key': publicKey, 'short-id': '0012345678901234' },
        });
    });
}

describe('manual Clash import', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        useSettingsStore().setConfig({ autoRenameBySource: true });
    });

    it('exposes the opt-in switch without requiring D1', async () => {
        const settings = { ...DEFAULT_SETTINGS };
        const wrapper = mount(BasicSettings, {
            props: { settings, disguiseConfig: {} },
            global: { plugins: [createI18n({ initialLocale: 'zh-CN' })] },
        });
        expect(settings.autoRenameBySource).toBe(false);
        expect(wrapper.text()).toContain('按来源自动命名');
        await wrapper.get('[data-testid="source-naming-switch"] input').setValue(true);
        expect(settings.autoRenameBySource).toBe(true);
        wrapper.unmount();
    });

    it('shows skipped entries and adds the exit marker only once', async () => {
        const wrapper = openDialog(
            'proxies:\n  - {name: demo, type: trojan, server: test.example, port: 443, password: demo}\n  - {name: unknown, type: bad}',
            '落地'
        );
        expect(wrapper.text()).toContain('落地 demo');
        expect(wrapper.get('[role=alert]').text()).toContain('有 1 项无法转换');
        wrapper.findComponent(Modal).vm.$emit('confirm');
        await flushPromises();
        const config = { autoRenameBySource: true, enableFlagEmoji: false };
        const output = await generateCombinedNodeList(
            { config },
            config,
            'test',
            useDataStore().subscriptions
        );
        expect(decodeURIComponent(output.trim().split('#')[1])).toBe('落地 demo');
        wrapper.unmount();
    });

    it('converts multi-line Reality entries and keeps bracketed IPv6 and numeric short IDs intact', () => {
        const nodes = parseNodeList(yaml);
        expect(nodes.map((n) => n.port)).toEqual(['443', '443', '443', '8443', '8443']);
        verifyProxies(nodes.map((n) => n.url));
    });

    it('previews five nodes, confirms and exports all five with working URI syntax', async () => {
        const wrapper = openDialog(yaml, '自建');
        expect(wrapper.text()).toContain('检测到 5 条有效链接');
        expect(wrapper.text()).toContain('Demo 4');
        expect(wrapper.text()).not.toContain('未知');
        wrapper.findComponent(Modal).vm.$emit('confirm');
        await flushPromises();
        const nodes = useDataStore().subscriptions;
        expect(nodes.map((n) => n.name)).toEqual(hosts.map((_, i) => 'Demo ' + i));
        verifyProxies(nodes.map((node) => node.url));
        const config = { autoRenameBySource: true, enableFlagEmoji: false };
        const output = await generateCombinedNodeList({ config }, config, 'test', nodes);
        verifyProxies(output.trim().split('\n'));
        wrapper.unmount();
    });

    it('names auto-grouped YAML at import, in the manual list and on export', async () => {
        const labels = ['JP-V4', 'JP-V6', 'JP-EdgeLab', 'DE v4', 'DE v6'];
        const expected = [
            '🇯🇵 自建 日本 IPv4 01',
            '🇯🇵 自建 日本 IPv6 02',
            '🇯🇵 自建 日本 EdgeLab 03',
            '🇩🇪 自建 德国 IPv4 01',
            '🇩🇪 自建 德国 IPv6 02',
        ];
        const input = yaml.replace(/Demo (\d)/g, (_, i) => labels[i]);
        const wrapper = openDialog(input, '');
        for (const name of expected) expect(wrapper.text()).toContain(name);
        wrapper.findComponent(Modal).vm.$emit('confirm');
        await flushPromises();
        const nodes = useDataStore().subscriptions;
        expect(nodes[0].group).toMatch(/^导入 /);
        const list = useManualNodes(() => {}).displayManualNodes;
        expect(list.value.map((n) => n.name)).toEqual(expected);
        const config = useSettingsStore().config;
        const output = await generateCombinedNodeList({ config }, config, 'test', nodes);
        expect(
            output
                .trim()
                .split('\n')
                .map((url) => urlToClashProxy(url).name)
        ).toEqual(expected);
        useSettingsStore().updateConfig({ autoRenameBySource: false });
        expect(list.value.map((n) => n.name)).toEqual(labels);
        wrapper.unmount();
    });

    it('shows the generated label for a single pasted URI and accepts the original name group', async () => {
        const wrapper = openDialog('trojan://demo@server.example:443#JP-V6', '');
        expect(wrapper.text()).toContain('🇯🇵 自建 日本 IPv6 01');
        await wrapper.setProps({
            editingNode: { url: 'trojan://demo@server.example:443#JP-V6', group: '原名' },
        });
        expect(wrapper.text()).not.toContain('自建');
        expect(wrapper.text()).toContain('JP-V6');
        wrapper.unmount();
    });

    it('previews copied inline entries without a header and renames by group on import', async () => {
        const input = ['狮城', 'SGP 3']
            .map(
                (name, i) =>
                    '- {name: "' +
                    name +
                    '", type: trojan, server: node.example.org, port: ' +
                    (443 + i) +
                    ', password: demo}'
            )
            .join('\n');
        const wrapper = openDialog(input, '示例甲');
        expect(wrapper.text()).toContain('🇸🇬 示例甲 新加坡 02');
        wrapper.findComponent(Modal).vm.$emit('confirm');
        await flushPromises();
        const list = useManualNodes(() => {}).paginatedManualNodes;
        expect(list.value.map((n) => n.name)).toEqual([
            '🇸🇬 示例甲 新加坡 01',
            '🇸🇬 示例甲 新加坡 02',
        ]);
        useSettingsStore().updateConfig({ autoRenameBySource: false });
        expect(list.value.map((n) => n.name)).toEqual(['狮城', 'SGP 3']);
        wrapper.unmount();
    });

    it('does not save malformed YAML or show raw lines as nodes', async () => {
        const wrapper = openDialog('proxies:\n - {type: vless, server: [broken', '');
        expect(wrapper.findComponent(Modal).props('confirmDisabled')).toBe(true);
        expect(wrapper.get('[role=alert]').text()).toContain('YAML');
        wrapper.findComponent(Modal).vm.$emit('confirm');
        await flushPromises();
        expect(useDataStore().subscriptions).toHaveLength(0);
        wrapper.unmount();
    });
});
