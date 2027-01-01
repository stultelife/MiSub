import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from '../../src/i18n/index.js';
import { useDataStore } from '../../src/stores/useDataStore.js';
import { useManualNodes } from '../../src/composables/useManualNodes.js';
import ManualNodeEditModal from '../../src/components/modals/ManualNodeEditModal.vue';
import Modal from '../../src/components/forms/Modal.vue';
import { buildAutoGroupName } from '../../src/utils/auto-group-name.js';

const first = 'trojan://test@one.example:443#Demo-1';
const second = 'trojan://test@two.example:443#Demo-2';
const third = 'trojan://test@three.example:443#Demo-3';

function open(url, group = '', props = {}) {
    const draft = reactive({ id: 'draft', url, group, enabled: true });
    return mount(ManualNodeEditModal, {
        props: { show: true, isNew: true, editingNode: draft, ...props },
        global: { plugins: [createI18n({ initialLocale: 'zh-CN' })], stubs: { Teleport: true } },
    });
}

async function confirm(wrapper) {
    wrapper.getComponent(Modal).vm.$emit('confirm');
    await flushPromises();
}

describe('import into a manual batch', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
    });
    afterEach(() => vi.useRealTimers());

    it('previews batch numbering with prefix and suffix without modifying raw YAML names', async () => {
        const yaml = ['East', 'West']
            .map(
                (name, i) =>
                    '- {name: ' +
                    name +
                    ', type: trojan, server: demo.example, port: ' +
                    (443 + i) +
                    ', password: test}'
            )
            .join('\n');
        const wrapper = open('proxies:\n' + yaml, 'Home');
        expect(wrapper.find('#node-name').exists()).toBe(false);
        await wrapper.get('[data-testid=batch-mode]').setValue('number');
        await wrapper.get('[data-testid=batch-baseName]').setValue('Lab');
        await wrapper.get('[data-testid=batch-start]').setValue('8');
        await wrapper.get('[data-testid=batch-prefix]').setValue('Before');
        await wrapper.get('[data-testid=batch-suffix]').setValue('After');
        expect(wrapper.text()).toContain('Before Lab 08 After');
        expect(wrapper.text()).toContain('Before Lab 09 After');
        await confirm(wrapper);
        const nodes = useDataStore().subscriptions;
        expect(nodes.map((n) => n.name)).toEqual(['East', 'West']);
        expect(nodes.every((n) => n.group === 'Home' && n.isManualNode)).toBe(true);
        expect(nodes[0].manualBatch).toMatchObject({
            mode: 'number',
            baseName: 'Lab',
            prefix: 'Before',
            suffix: 'After',
        });
        expect(nodes[1].manualBatch).toEqual(nodes[0].manualBatch);
        wrapper.unmount();
    });

    it('continues an existing batch and ignores duplicate URLs before numbering', async () => {
        const existing = {
            id: 'saved',
            url: first,
            name: 'Demo-1',
            group: 'Lab',
            enabled: true,
            isManualNode: true,
            manualBatch: {
                id: 'test-batch',
                mode: 'number',
                baseName: 'Desk',
                start: 1,
                prefix: 'Local',
            },
        };
        useDataStore().addSubscription(existing);
        const wrapper = open([first, second, second, third].join('\n'));
        await wrapper.get('[data-testid=batch-prefix]').setValue('Other');
        await wrapper.get('[data-testid=batch-group] input').setValue('Lab');
        expect(wrapper.get('[data-testid=batch-append]').text()).toContain('Lab');
        expect(wrapper.find('[data-testid=batch-import-naming]').exists()).toBe(false);
        expect(wrapper.text()).toContain('已跳过 2 个重复节点');
        expect(wrapper.text()).toContain('Local Desk 02');
        expect(wrapper.text()).toContain('Local Desk 03');
        await confirm(wrapper);
        const rows = useManualNodes(() => {});
        expect(rows.manualNodes.value.map((node) => node.url)).toEqual([first, second, third]);
        expect(rows.displayManualNodes.value.map((node) => node.name)).toEqual([
            'Local Desk 01',
            'Local Desk 02',
            'Local Desk 03',
        ]);
        wrapper.unmount();
    });

    it('allocates a unique batch for a single link and resets rules on reopen', async () => {
        vi.setSystemTime(new Date('2025-01-10T11:30:00Z'));
        const base = buildAutoGroupName();
        const wrapper = open(first, '', { groups: [base, base + ' (2)'] });
        await wrapper.get('[data-testid=batch-mode]').setValue('original');
        await wrapper.get('[data-testid=batch-find]').setValue('Demo');
        await wrapper.get('[data-testid=batch-replace]').setValue('Box');
        expect(wrapper.text()).toContain('Box-1');
        await confirm(wrapper);
        expect(wrapper.emitted('confirm')).toHaveLength(1);
        expect(wrapper.props('editingNode')).toMatchObject({
            group: base + ' (3)',
            url: first,
            manualBatch: { mode: 'original', find: 'Demo', replace: 'Box' },
        });
        await wrapper.setProps({ show: false });
        await wrapper.setProps({ show: true, editingNode: reactive({ url: second, group: '' }) });
        expect(wrapper.get('[data-testid=batch-mode]').element.value).toBe('inherit');
        expect(wrapper.text()).toContain('Demo-2');
        wrapper.unmount();
    });

    it('disambiguates repeated filenames and respects a selected name', async () => {
        const wrapper = open('', '', { groups: ['导入 sample'] });
        const fileInput = wrapper.get('input[type=file]');
        Object.defineProperty(fileInput.element, 'files', {
            value: [new File([first], 'sample.txt')],
        });
        await fileInput.trigger('change');
        await vi.waitFor(() => expect(wrapper.props('editingNode').url).toBe(first));
        expect(wrapper.props('editingNode').group).toBe('导入 sample (2)');
        await wrapper.get('[data-testid=batch-group] input').setValue('Named');
        await fileInput.trigger('change');
        await vi.waitFor(() => expect(wrapper.props('editingNode').url).toBe(first + '\n' + first));
        expect(wrapper.props('editingNode').group).toBe('Named');
        wrapper.unmount();
    });

    it('blocks unsafe batch names and leaves editing one existing node alone', async () => {
        const wrapper = open(first, 'https://invalid.example');
        expect(wrapper.getComponent(Modal).props('confirmDisabled')).toBe(true);
        await confirm(wrapper);
        expect(wrapper.emitted('confirm')).toBeUndefined();
        await wrapper.setProps({
            isNew: false,
            editingNode: reactive({ url: second, group: '', name: 'Old' }),
        });
        expect(wrapper.find('[data-testid=batch-import-naming]').exists()).toBe(false);
        await confirm(wrapper);
        expect(wrapper.emitted('confirm')).toHaveLength(1);
        expect(wrapper.props('editingNode')).toEqual({ url: second, group: '', name: 'Old' });
        wrapper.unmount();
    });
});
