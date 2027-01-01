import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import yaml from 'js-yaml';
import { useDataStore } from '../../src/stores/useDataStore.js';
import { useManualNodes } from '../../src/composables/useManualNodes.js';
import {
    createManualNamer,
    getManualBatchId,
    resolveManualIds,
} from '../../functions/utils/manual-batch.js';
import { generateCombinedNodeList } from '../../functions/services/subscription-service.js';
import { renderQuickRouting } from '../../functions/modules/subscription/quick-routing.js';
import { parseNodeInfo } from '../../functions/modules/utils/geo-utils.js';

const sample = (id, group = 'Lab', name = 'JP-V6') => ({
    id,
    group,
    name,
    enabled: true,
    url: 'trojan://demo@' + id + '.example:443#' + encodeURIComponent(name),
});
beforeEach(() => setActivePinia(createPinia()));

describe('manual batches', () => {
    it('edits a legacy batch across pages, keeps subscriptions following it through a rename, and leaves raw data alone', () => {
        const store = useDataStore();
        const nodes = Array.from({ length: 32 }, (_, i) => sample('n' + i));
        const remote = { ...sample('remote'), url: 'https://test.example/feed' };
        const other = sample('other', 'Other');
        store.subscriptions = [...nodes, remote, other];
        const profile = { manualBatchIds: [getManualBatchId(nodes[0])] };
        const api = useManualNodes(vi.fn());
        api.manualNodesPerPage.value = 5;
        api.searchTerm.value = '02';
        expect(api.saveManualBatch('Lab', 'Other', {})).toBe(false);
        expect(
            api.saveManualBatch('Lab', 'Test', {
                mode: 'number',
                baseName: 'Server',
                start: 7,
                prefix: 'Demo',
                suffix: 'Edge',
            })
        ).toBe(true);
        expect(api.displayManualNodes.value[31].name).toBe('Demo Server 38 Edge');
        expect(store.subscriptions[0]).toMatchObject({ name: nodes[0].name, url: nodes[0].url });
        expect(store.subscriptions[32]).toEqual(remote);
        expect(store.subscriptions[33]).toEqual(other);
        api.addNode(sample('last', 'Test'));
        api.addNode(sample('new', 'Lab'));
        expect(api.displayManualNodes.value.find((n) => n.id === 'last').name).toBe(
            'Demo Server 39 Edge'
        );
        expect(resolveManualIds(profile, store.subscriptions)).toEqual([
            ...nodes.map((n) => n.id),
            'last',
        ]);
        api.setManualBatchEnabled('Test', false);
        api.addNode(sample('paused', 'Test'));
        expect(api.enabledManualNodesCount.value).toBe(2);
        api.setManualBatchEnabled('Test', true);
        api.saveManualBatch('Test', 'Test', {});
        expect(api.displayManualNodes.value.find((n) => n.id === 'last').name).toBe('JP-V6');
    });
    it('moves individual members to the destination rules, without carrying a stale batch ID', () => {
        const api = useManualNodes(vi.fn());
        api.addNodesFromBulk([sample('a'), sample('b')], 'A');
        api.addNode({ ...sample('c', 'B'), manualBatch: { mode: 'original', prefix: 'Beta' } });
        const id = getManualBatchId(api.manualNodes.value.find((n) => n.id === 'c'));
        api.batchUpdateGroup(['a'], 'B');
        api.updateNode({ ...api.manualNodes.value.find((n) => n.id === 'b'), group: 'B' });
        expect(api.manualNodes.value.every((n) => getManualBatchId(n) === id)).toBe(true);
        expect(api.displayManualNodes.value.every((n) => n.name === 'Beta JP-V6')).toBe(true);
        api.deleteGroup('B');
        expect(api.manualNodes.value.every((n) => getManualBatchId(n) !== id)).toBe(true);
    });
    it('scopes country counters by batch, performs literal replacements and can opt out of global rules', () => {
        const rename = createManualNamer({ autoRenameBySource: true });
        const item = {
            ...sample('a'),
            manualBatch: { mode: 'auto', prefix: 'West', suffix: 'Cable' },
        };
        expect(rename(item)).toBe('West 🇯🇵 自建 日本 IPv6 01 Cable');
        expect(rename({ ...item, group: 'Other' })).toBe('West 🇯🇵 自建 日本 IPv6 01 Cable');
        expect(rename(item)).toBe('West 🇯🇵 自建 日本 IPv6 02 Cable');
        const original = {
            ...sample('b', 'B', 'JP C++ C++'),
            manualBatch: { mode: 'original', find: 'C++', replace: '$1', prefix: 'A' },
        };
        expect(rename(original)).toBe('A JP $1 $1');
        expect(rename(original)).toBe('A JP $1 $1');
    });
    it('preserves chain roles when custom names no longer contain the self-hosted label', async () => {
        const manualBatch = {
            id: 'demo',
            mode: 'number',
            baseName: 'Edge',
            prefix: 'Batch',
            suffix: 'IPv6',
        };
        const raw = { ...sample('test'), manualBatch };
        const source = sample('entry', 'Source', 'Tokyo');
        const opts = { autoRenameBySource: false, enableFlagEmoji: true };
        const output = await generateCombinedNodeList(
            { env: {}, config: opts },
            opts,
            'test',
            [source, raw],
            '',
            { prependGroupName: true, manualNodePrefix: 'Extra' }
        );
        expect(parseNodeInfo(output.trim().split('\n')[1]).name).toBe('Batch Edge 01 IPv6');
        const getExits = (chain) =>
            yaml
                .load(
                    renderQuickRouting(
                        output,
                        { addFlagEmoji: false, manualBatchNodes: [source, raw] },
                        { chain }
                    )
                )
                .proxies.filter((p) => p['dialer-proxy'])
                .map((p) => p.name);
        expect(getExits('self')).toEqual(['经中继｜Batch Edge 01 IPv6']);
        expect(getExits('marked')).toEqual([]);
    });
});
