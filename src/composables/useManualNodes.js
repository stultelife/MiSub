// FILE: src/composables/useManualNodes.js
import {
    createManualNamer,
    getManualBatchId,
    normalizeBatchRules,
    isValidManualGroup,
    uniqueManualGroup,
} from '../../functions/utils/manual-batch.js';
import { generateId } from '../utils/id.js';
import { buildAutoGroupName } from '../utils/auto-group-name.js';
import { ref, computed, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useDataStore } from '../stores/useDataStore.js';
import { useSettingsStore } from '../stores/settings.js';
import { useToastStore } from '../stores/toast.js'; // Restored
import { extractNodeName, extractHostAndPort } from '../lib/utils.js';
import { pingNode } from '../utils/ping.js';
import { filterManualNodes, isManualNodeEntry } from './manual-nodes/filters.js';
import { readRawPreference, writeRawPreference } from '../utils/local-preference.js';
import { buildDedupPlan as buildDedupPlanCore } from './manual-nodes/dedup.js';
import { buildAutoSortedSubscriptions } from './manual-nodes/sorting.js';
import {
    DEFAULT_GROUP_KEY,
    collectManualNodeGroups,
    buildGroupedManualNodes,
    normalizeManualNodeGroupName,
} from './manual-nodes/groups.js';
import { t } from '../i18n/index.js';

export function useManualNodes(markDirty) {
    const { showToast } = useToastStore();
    const dataStore = useDataStore();
    const settingsStore = useSettingsStore();
    const { subscriptions: allSubscriptions } = storeToRefs(dataStore);

    // Manual Nodes are items in subscriptions that are NOT http/https
    // We filter from the shared store state
    // [FIX] 添加更严格的验证,确保只识别有效的手工节点
    const manualNodes = computed(() => {
        return (allSubscriptions.value || []).filter(isManualNodeEntry);
    });

    const manualNodesCurrentPage = ref(1);
    // 走共享助手：站点存储被禁用时裸读会抛 SecurityError，导致整个组合式函数起不来
    const manualNodesPerPage = ref(parseInt(readRawPreference('manualNodesPPS'), 10) || 24);
    const searchTerm = ref('');

    watch(manualNodesPerPage, (newVal) => {
        writeRawPreference('manualNodesPPS', newVal);
        manualNodesCurrentPage.value = 1;
    });

    const activeGroupFilter = ref(null); // null = all, or group name string

    const displayManualNodes = computed(() => {
        // Keep the stored labels intact when a user disables naming or moves
        // a batch to a different group. Number before search and pagination.
        const rename = createManualNamer(settingsStore.config);
        return manualNodes.value.map((node) => ({ ...node, name: rename(node) }));
    });

    const filteredManualNodes = computed(() => {
        return filterManualNodes(
            displayManualNodes.value,
            searchTerm.value,
            activeGroupFilter.value
        );
    });

    const manualNodesTotalPages = computed(() => {
        if (manualNodesPerPage.value === -1) return 1; // All
        return Math.ceil(filteredManualNodes.value.length / manualNodesPerPage.value);
    });

    const paginatedManualNodes = computed(() => {
        if (manualNodesPerPage.value === -1) return filteredManualNodes.value;
        const start = (manualNodesCurrentPage.value - 1) * manualNodesPerPage.value;
        const end = start + manualNodesPerPage.value;
        return filteredManualNodes.value.slice(start, end);
    });

    const enabledManualNodes = computed(() => manualNodes.value.filter((n) => n.enabled));

    function changeManualNodesPage(page) {
        let p = parseInt(page);
        if (isNaN(p)) p = 1;
        if (p < 1) p = 1;
        if (p > manualNodesTotalPages.value) p = manualNodesTotalPages.value;
        manualNodesCurrentPage.value = p;
    }

    function setGroupFilter(group) {
        activeGroupFilter.value = group;
        manualNodesCurrentPage.value = 1; // Reset to page 1
    }

    const groupOf = (node) => normalizeManualNodeGroupName(node.group);
    const membersOf = (group) => manualNodes.value.filter((node) => groupOf(node) === group);

    // Keep the metadata with the nodes so KV and D1 use the same snapshot.
    // Never accept a client-supplied ID when starting a new batch.
    function descriptor(members, fields = {}) {
        const first = members[0];
        return {
            id: first ? getManualBatchId(first) : generateId('batch'),
            ...normalizeBatchRules(first ? first.manualBatch : fields),
        };
    }

    function patchNodes(ids, patch) {
        dataStore.overwriteSubscriptions(
            allSubscriptions.value.map((node) => (ids.has(node.id) ? { ...node, ...patch } : node))
        );
        markDirty();
    }

    function saveManualBatch(oldGroup, newGroup, fields) {
        const from = normalizeManualNodeGroupName(oldGroup);
        const group = normalizeManualNodeGroupName(newGroup);
        const members = membersOf(from);
        if (
            !members.length ||
            (from !== group && (!isValidManualGroup(group) || membersOf(group).length))
        )
            return false;
        const manualBatch = { id: getManualBatchId(members[0]), ...normalizeBatchRules(fields) };
        patchNodes(new Set(members.map((n) => n.id)), { group, manualBatch });
        if (from !== group) {
            const order = settingsStore.config.manualNodeGroupOrder || [];
            if (order.includes(from))
                settingsStore.updateConfig({
                    manualNodeGroupOrder: order.map((g) => (g === from ? group : g)),
                });
            if (activeGroupFilter.value === (from || DEFAULT_GROUP_KEY)) setGroupFilter(group);
        }
        return true;
    }

    function setManualBatchEnabled(group, enabled) {
        const members = membersOf(group);
        if (members.length)
            patchNodes(new Set(members.map((n) => n.id)), { enabled: Boolean(enabled) });
    }

    function moveNodes(nodeIds, group) {
        const selected = new Set(nodeIds);
        const moving = manualNodes.value.filter(
            (node) => selected.has(node.id) && groupOf(node) !== group
        );
        if (moving.length) {
            const target = membersOf(group);
            const patch = { group, manualBatch: descriptor(target) };
            if (target.length && target.every((n) => n.enabled === false)) patch.enabled = false;
            patchNodes(new Set(moving.map((n) => n.id)), patch);
        }
        return moving.length;
    }

    function batchUpdateGroup(nodeIds, groupName) {
        if (!nodeIds?.length) return;
        const group = normalizeManualNodeGroupName(groupName);
        if (group && !isValidManualGroup(group)) {
            showToast(t('manualBatches.invalidName'), 'error');
            return;
        }
        const count = moveNodes(nodeIds, group);
        if (count)
            showToast(
                t('manualNodes.movedToGroup', {
                    count,
                    group: group || t('manualNodes.defaultGroup'),
                }),
                'success'
            );
    }

    function batchDeleteNodes(nodeIds) {
        if (!nodeIds || nodeIds.length === 0) return;
        // Confirmation moved to UI layer

        nodeIds.forEach((id) => {
            dataStore.removeSubscription(id);
        });
        // 清理组合订阅中对这些节点的引用
        dataStore.removeManualNodeFromProfiles(nodeIds);

        // Adjust pagination if needed
        if (paginatedManualNodes.value.length === 0 && manualNodesCurrentPage.value > 1) {
            manualNodesCurrentPage.value--;
        }

        markDirty();
        showToast(t('manualNodes.deletedCount', { count: nodeIds.length }), 'success');
    }

    function addNode(node) {
        addNodesFromBulk([{ ...node, name: node.name || extractNodeName(node.url) }], node.group);
    }

    function updateNode(updatedNode) {
        const previous = manualNodes.value.find((n) => n.id === updatedNode.id);
        if (!previous) return;
        const normalizedNode = { ...updatedNode, group: groupOf(updatedNode) };
        if (groupOf(previous) !== normalizedNode.group) {
            if (normalizedNode.group && !isValidManualGroup(normalizedNode.group)) {
                showToast(t('manualBatches.invalidName'), 'error');
                return;
            }
            const target = membersOf(normalizedNode.group);
            normalizedNode.manualBatch = descriptor(target);
            if (target.length && target.every((n) => n.enabled === false))
                normalizedNode.enabled = false;
        } else {
            normalizedNode.manualBatch = previous.manualBatch;
        }
        dataStore.updateSubscription(normalizedNode.id, normalizedNode);
        markDirty();
    }

    function deleteNode(nodeId) {
        dataStore.removeSubscription(nodeId);
        // 清理组合订阅中对该节点的引用
        dataStore.removeManualNodeFromProfiles(nodeId);
        if (paginatedManualNodes.value.length === 0 && manualNodesCurrentPage.value > 1) {
            manualNodesCurrentPage.value--;
        }
        markDirty();
    }

    function deleteAllNodes() {
        // Only remove proper manual nodes (not subscriptions)
        const idsToRemove = manualNodes.value.map((n) => n.id);

        // 如果没有节点，提示并返回
        if (idsToRemove.length === 0) {
            showToast(t('manualNodes.noNodesToDelete'), 'info');
            return;
        }

        idsToRemove.forEach((id) => dataStore.removeSubscription(id));
        // 清理组合订阅中对这些节点的引用
        dataStore.removeManualNodeFromProfiles(idsToRemove);

        manualNodesCurrentPage.value = 1;
        markDirty();
        showToast(t('manualNodes.clearedCount', { count: idsToRemove.length }), 'success');
    }

    function addNodesFromBulk(nodes, groupName = '') {
        if (!nodes?.length) return;
        const group =
            normalizeManualNodeGroupName(groupName) ||
            groupOf(nodes[0]) ||
            uniqueManualGroup(buildAutoGroupName(), manualNodeGroups.value);
        if (!isValidManualGroup(group)) {
            showToast(t('manualBatches.invalidName'), 'error');
            return;
        }
        const members = membersOf(group);
        const manualBatch = descriptor(members, nodes[0].manualBatch);
        const disabled = members.length && members.every((n) => n.enabled === false);
        const entries = nodes.map((node) => ({
            ...node,
            group,
            manualBatch,
            isManualNode: true,
            enabled: disabled ? false : node.enabled !== false,
        }));
        // Append after the last member, preserving the numbering and order
        // of both existing nodes and newly pasted lines.
        const items = [...allSubscriptions.value];
        const last = members.at(-1);
        const offset = last ? items.findIndex((n) => n.id === last.id) + 1 : 0;
        dataStore.overwriteSubscriptions([
            ...items.slice(0, offset),
            ...entries,
            ...items.slice(offset),
        ]);
        manualNodesCurrentPage.value = 1;
        markDirty();
    }

    const buildDedupPlan = () => buildDedupPlanCore(manualNodes.value);

    function applyDedupPlan(plan) {
        if (!plan || !plan.removeNodes || plan.removeNodes.length === 0) {
            showToast(t('manualNodes.noDuplicates'), 'info');
            return;
        }

        plan.removeNodes.forEach((node) => dataStore.removeSubscription(node.id));
        dataStore.removeManualNodeFromProfiles(plan.removeNodes.map((node) => node.id));
        showToast(
            t('manualNodes.removedDuplicates', { count: plan.removeNodes.length }),
            'success'
        );
        markDirty();
        manualNodesCurrentPage.value = 1;
    }

    function deduplicateNodes() {
        const plan = buildDedupPlan();
        applyDedupPlan(plan);
    }

    function autoSortNodes() {
        // Sort logic requires replacing the list.
        // Since manual nodes are part of a larger list (subscriptions), we need to extract them, sort them,
        // and then potentially re-insert them or just update their order relative to themselves?
        // The store's 'subscriptions' array is mixed.
        // If we want to sort ONLY manual nodes but keep subscriptions in place...
        // It's complex because we don't track indices separately easily.
        // Approach: Extract all Manual Nodes, Sort them, Extract all Subscriptions (keep order),
        // Then Combine: [Subscriptions..., SortedManualNodes...]
        // This effectively moves all manual nodes to the bottom. This is acceptable/expected behavior.

        const mergedList = buildAutoSortedSubscriptions(
            allSubscriptions.value || [],
            manualNodes.value
        );

        // Update store with new order: Manual Nodes first, then Subscriptions
        dataStore.overwriteSubscriptions(mergedList);

        manualNodesCurrentPage.value = 1;
        markDirty();
    }

    /**
     * 按延迟排序：延迟低的在前。
     * - 只排序已测出延迟（status === 'ok'）的节点
     * - 未测出延迟/失败的节点排在最后（保持原有相对顺序）
     * - 与地区排序不同，这里只对节点重排，订阅源位置不受影响
     * @returns {boolean} 是否成功排序（无延迟数据时返回 false）
     */
    function sortNodesByLatency() {
        const results = pingResults.value || {};
        const hasAnyLatency = Object.values(results).some(
            (item) => item && item.status === 'ok' && Number.isFinite(item.latency)
        );
        if (!hasAnyLatency) return false;

        const nodes = [...manualNodes.value];
        const latencyOf = (node) => {
            const r = results[node.id];
            return r && r.status === 'ok' && Number.isFinite(r.latency) ? r.latency : Infinity;
        };

        nodes.sort((a, b) => {
            const la = latencyOf(a);
            const lb = latencyOf(b);
            if (la !== lb) return la - lb;
            // 延迟相同（或都未测出）时保持名称稳定排序
            return (a.name || '').localeCompare(b.name || '', 'zh-CN');
        });

        const otherItems = (allSubscriptions.value || []).filter(
            (item) => !nodes.some((n) => n.id === item.id)
        );
        dataStore.overwriteSubscriptions([...nodes, ...otherItems]);

        manualNodesCurrentPage.value = 1;
        markDirty();
        return true;
    }

    watch(searchTerm, (newValue, oldValue) => {
        if (newValue !== oldValue) {
            manualNodesCurrentPage.value = 1;
        }
    });

    function reorderManualNodes(newOrder) {
        const currentManualNodes = manualNodes.value;
        const originals = new Map(currentManualNodes.map((node) => [node.id, node]));
        const reorderedVisibleNodes = (newOrder || []).map(
            (node) => originals.get(node.id) || node
        );
        const newOrderIds = new Set(reorderedVisibleNodes.map((node) => node.id));
        const orderedManualNodes =
            newOrderIds.size > 0 && newOrderIds.size < currentManualNodes.length
                ? currentManualNodes.map((node) => {
                      if (!newOrderIds.has(node.id)) return node;
                      return reorderedVisibleNodes.shift();
                  })
                : reorderedVisibleNodes;

        // 1. Get all Subscriptions (to preserve them)
        const currentSubscriptions = (allSubscriptions.value || []).filter(
            (item) => !isManualNodeEntry(item)
        );

        // 2. Combine Existing Subscriptions + New Ordered Manual Nodes
        // Logic: Manual Nodes at top, Subscriptions at bottom
        const mergedList = [...orderedManualNodes, ...currentSubscriptions];

        // 3. Update Store
        dataStore.overwriteSubscriptions(mergedList);

        // 4. Mark Dirty
        markDirty();
    }

    const manualNodeGroups = computed(() => {
        const customOrder = settingsStore.config.manualNodeGroupOrder || [];
        return collectManualNodeGroups(manualNodes.value, customOrder);
    });

    const groupedManualNodes = computed(() => {
        return buildGroupedManualNodes(filteredManualNodes.value, manualNodeGroups.value);
    });

    function renameGroup(oldName, newName) {
        const from = normalizeManualNodeGroupName(oldName);
        const to = normalizeManualNodeGroupName(newName);
        if (!from || !to || from === to) return;
        const first = membersOf(from)[0];
        if (first) saveManualBatch(from, to, first.manualBatch);
    }

    function deleteGroup(groupName) {
        const normalizedGroupName = normalizeManualNodeGroupName(groupName);
        if (!normalizedGroupName) return;
        moveNodes(
            membersOf(normalizedGroupName).map((n) => n.id),
            ''
        );

        // 从自定义分组顺序中移除
        const customOrder = settingsStore.config.manualNodeGroupOrder || [];
        const newOrder = customOrder.filter((g) => g !== normalizedGroupName);
        if (newOrder.length !== customOrder.length) {
            settingsStore.updateConfig({ manualNodeGroupOrder: newOrder });
        }

        markDirty();
    }

    function reorderGroups(newOrder) {
        // 保存用户自定义的分组顺序
        settingsStore.updateConfig({ manualNodeGroupOrder: newOrder });
        markDirty();
    }

    // --- 连通性测试 (Ping) ---
    const pingResults = ref({}); // { [nodeId]: { status: 'ok'|'error'|'timeout', latency: 120 } }
    const pingingNodes = ref(new Set());

    async function pingNodeId(nodeId) {
        if (pingingNodes.value.has(nodeId)) return;
        const node = manualNodes.value.find((n) => n.id === nodeId);
        if (!node) return;

        const { host, port } = extractHostAndPort(node.url);
        if (!host || !port) {
            pingResults.value[nodeId] = {
                status: 'error',
                latency: -1,
                message: t('manualNodes.parseAddressFailed'),
            };
            return;
        }

        pingingNodes.value.add(nodeId);
        pingResults.value = { ...pingResults.value, [nodeId]: { status: 'loading', latency: 0 } };

        try {
            // 由于 fetch ping 主要看 tcp 连通性，给个 3000ms 兜底即可
            const result = await pingNode(host, port, 3000);
            pingResults.value = { ...pingResults.value, [nodeId]: result };
        } catch (e) {
            pingResults.value = {
                ...pingResults.value,
                [nodeId]: { status: 'error', latency: -1 },
            };
        } finally {
            pingingNodes.value.delete(nodeId);
        }
    }

    // 批量并发测试所有开启的手动节点
    async function pingAllNodes() {
        const nodesToTest = enabledManualNodes.value.map((n) => n.id);
        if (nodesToTest.length === 0) return;

        showToast(t('manualNodes.pingStarted', { count: nodesToTest.length }), 'info');

        // 控制并发数 (比如最大 10 并发)
        const CONCURRENCY = 10;
        let currentIndex = 0;

        const workers = Array(Math.min(CONCURRENCY, nodesToTest.length))
            .fill(null)
            .map(async () => {
                while (currentIndex < nodesToTest.length) {
                    const idx = currentIndex++;
                    const nodeId = nodesToTest[idx];
                    await pingNodeId(nodeId);
                }
            });

        await Promise.allSettled(workers);
        showToast(t('manualNodes.pingCompleted', { count: nodesToTest.length }), 'success');
    }

    return {
        manualNodes,
        displayManualNodes,
        manualNodeGroups,
        groupedManualNodes,
        manualNodesCurrentPage,
        manualNodesTotalPages,
        paginatedManualNodes,
        enabledManualNodesCount: computed(() => enabledManualNodes.value.length),
        searchTerm,
        activeGroupFilter, // New
        changeManualNodesPage,
        addNode,
        updateNode,
        deleteNode,
        deleteAllNodes,
        addNodesFromBulk,
        autoSortNodes,
        sortNodesByLatency,
        deduplicateNodes,
        buildDedupPlan,
        applyDedupPlan,
        reorderManualNodes, // Added
        saveManualBatch,
        setManualBatchEnabled,
        renameGroup,
        deleteGroup,
        reorderGroups, // New: 调整分组顺序
        setGroupFilter, // New
        batchUpdateGroup, // New
        batchDeleteNodes, // New
        manualNodesPerPage, // Added
        pingResults,
        pingingNodes,
        pingNodeId,
        pingAllNodes,
    };
}
