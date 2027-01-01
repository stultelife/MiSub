import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createI18n } from '../../src/i18n/index.js';
import ManualBatchPanel from '../../src/components/nodes/ManualBatchPanel.vue';
import ManualNodePanel from '../../src/components/nodes/ManualNodePanel.vue';
import NodeTable from '../../src/components/nodes/ManualNodePanel/NodeTable.vue';
import { DEFAULT_GROUP_KEY } from '../../src/composables/manual-nodes/groups.js';

const nodes = [
    { id: 'first', name: 'JP-v4', group: '导入 A', enabled: true },
    { id: 'second', name: 'JP-v6', group: '导入 B', enabled: true },
    { id: 'third', name: 'JP-edge', group: '导入 B', enabled: false },
    { id: 'single', name: 'DE', enabled: true },
];
let wrapper;
function render(overrides = {}) {
    const saveBatch = vi.fn(() => true);
    const i18n = createI18n({ initialLocale: 'zh-CN' });
    wrapper = mount(ManualBatchPanel, {
        props: {
            nodes,
            groups: ['导入 B', '导入 A'],
            settings: { autoRenameBySource: true },
            saveBatch,
            ...overrides,
        },
        global: { plugins: [i18n], stubs: { teleport: true } },
    });
    return { saveBatch, i18n };
}
afterEach(() => wrapper?.unmount());

describe('manual node batches', () => {
    it('shows all members by group, honors display order and controls the entire batch', async () => {
        const { i18n } = render();
        const rows = wrapper.findAll('[data-testid="batch-row"]');
        expect(rows).toHaveLength(3);
        expect(rows[0].text()).toContain('导入 B');
        expect(rows[0].text()).toContain('已启用 1 / 2');
        const checkbox = rows[0].get('input');
        expect(checkbox.element.indeterminate).toBe(true);
        await checkbox.setValue(true);
        expect(wrapper.emitted('enable')).toEqual([['导入 B', true]]);
        await rows[0].get('[data-testid="batch-add-nodes"]').trigger('click');
        expect(wrapper.emitted('append')).toEqual([['导入 B']]);
        expect(rows[2].find('[data-testid="batch-add-nodes"]').exists()).toBe(false);
        await rows[2].get('[data-testid="batch-filter"]').trigger('click');
        expect(wrapper.emitted('filter')).toEqual([[DEFAULT_GROUP_KEY]]);
        i18n.setLocale('en-US');
        await wrapper.setProps({ activeGroup: DEFAULT_GROUP_KEY });
        expect(wrapper.get('[data-testid="batch-row"]').text()).toContain('Ungrouped');
    });
    it('previews original labels with source counters, literal replacements and affixes without persisting until confirmed', async () => {
        const { saveBatch } = render({ activeGroup: '导入 B' });
        await wrapper.get('[data-testid="batch-edit"]').trigger('click');
        const preview = () => wrapper.get('[data-testid="batch-preview"]').text();
        expect(preview()).toContain('🇯🇵 自建 日本 IPv6 02');
        await wrapper.get('[data-testid="batch-mode"]').setValue('auto');
        expect(preview()).toContain('🇯🇵 自建 日本 IPv6 01');
        await wrapper.get('[data-testid="batch-mode"]').setValue('original');
        await wrapper.get('[data-testid="batch-prefix"]').setValue('Test');
        await wrapper.get('[data-testid="batch-suffix"]').setValue('B');
        await wrapper.get('[data-testid="batch-find"]').setValue('JP-');
        await wrapper.get('[data-testid="batch-replace"]').setValue('Japan ');
        expect(preview()).toContain('Test Japanv6 B');
        expect(preview()).toContain('Test Japanedge B');
        await wrapper.get('[data-testid="batch-name"]').setValue('导入 A');
        expect(wrapper.get('[role="alert"]').text()).toContain('已存在');
        const submit = () => wrapper.get('[role="dialog"]').findAll('button').at(-1);
        expect(submit().element.disabled).toBe(true);
        await wrapper.get('[data-testid="batch-name"]').setValue('New');
        expect(saveBatch).not.toHaveBeenCalled();
        await submit().trigger('click');
        expect(saveBatch).toHaveBeenCalledWith(
            '导入 B',
            'New',
            expect.objectContaining({ mode: 'original', prefix: 'Test', suffix: 'B' })
        );
        expect(wrapper.emitted('filter')).toEqual([['New']]);
        expect(nodes[1].name).toBe('JP-v6');
        expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
    });
    it('starts numbering at the requested value across pages and supports resetting and cancelling', async () => {
        const batch = Array.from({ length: 7 }, (_, i) => ({
            id: String(i),
            name: 'Node ' + i,
            group: 'Sample',
            manualBatch: { mode: 'number', prefix: 'Office' },
        }));
        const { saveBatch } = render({ nodes: batch, groups: ['Sample'] });
        await wrapper.get('[data-testid="batch-edit"]').trigger('click');
        await wrapper.get('[data-testid="batch-start"]').setValue('5');
        await wrapper.get('[data-testid="batch-baseName"]').setValue('Line');
        expect(wrapper.get('tbody').text()).toContain('Office Line 05');
        await wrapper
            .findAll('button')
            .find((b) => b.text() === '下一页')
            .trigger('click');
        expect(wrapper.get('tbody').text()).toContain('Office Line 11');
        await wrapper.get('[data-testid="batch-reset"]').trigger('click');
        expect(wrapper.get('tbody').text()).not.toContain('Office');
        await wrapper.get('[data-modal-close]').trigger('click');
        expect(saveBatch).not.toHaveBeenCalled();
        expect(batch[0].manualBatch.prefix).toBe('Office');
    });
    it('limits search and select-all to the active batch', async () => {
        wrapper = mount(ManualNodePanel, {
            props: {
                manualNodes: nodes,
                groups: ['导入 A', '导入 B'],
                activeGroupFilter: '导入 B',
                searchTerm: 'jp',
                currentPage: 1,
                totalPages: 1,
            },
            global: {
                plugins: [createI18n({ initialLocale: 'zh-CN' })],
                stubs: { NodeTable: true, NodeActions: true },
            },
        });
        expect(
            wrapper
                .getComponent(NodeTable)
                .props('paginatedNodes')
                .map((node) => node.id)
        ).toEqual(['second', 'third']);
    });
});
