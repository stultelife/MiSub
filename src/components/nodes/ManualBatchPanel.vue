<script setup>
    import { computed, ref } from 'vue';
    import { useI18n } from '@/i18n/index.js';
    import {
        DEFAULT_GROUP_KEY,
        normalizeManualNodeGroupName,
    } from '@/composables/manual-nodes/groups.js';
    import {
        createManualNamer,
        isValidManualGroup,
    } from '../../../functions/utils/manual-batch.js';
    import Modal from '../forms/Modal.vue';
    import BatchNamingFields from './BatchNamingFields.vue';

    const props = defineProps({
        nodes: { type: Array, required: true },
        groups: { type: Array, required: true },
        activeGroup: String,
        settings: Object,
        saveBatch: { type: Function, required: true },
    });
    const emit = defineEmits(['append', 'filter', 'enable']);
    const { t } = useI18n();

    // Use all stored nodes, including other pages, and never feed the
    // presentation labels back into the next naming operation.
    const batches = computed(() => {
        const byGroup = new Map(props.groups.map((group) => [group, []]));
        for (const node of props.nodes) {
            const group = normalizeManualNodeGroupName(node.group);
            if (!byGroup.has(group)) byGroup.set(group, []);
            byGroup.get(group).push(node);
        }
        return Array.from(byGroup)
            .filter(([, members]) => members.length)
            .map(([group, members]) => ({
                group,
                key: group || DEFAULT_GROUP_KEY,
                name: group || t('manualNodes.ungrouped'),
                enabled: members.filter((node) => node.enabled !== false).length,
                members,
                rules: members.find((node) => node.manualBatch)?.manualBatch || {},
            }));
    });
    const visible = computed(() =>
        props.activeGroup ? batches.value.filter((b) => b.key === props.activeGroup) : batches.value
    );

    const editing = ref(null);
    const batchName = ref('');
    const fields = ref({});
    const page = ref(1);
    const pageSize = 6;
    function open(batch) {
        editing.value = batch;
        batchName.value = batch.group;
        fields.value = { ...batch.rules };
        page.value = 1;
    }
    const error = computed(() => {
        const group = batchName.value.trim();
        if (!editing.value || group === editing.value.group) return '';
        if (!isValidManualGroup(group)) return t('manualBatches.invalidName');
        if (props.groups.includes(group)) return t('manualBatches.duplicate');
        return '';
    });

    const preview = computed(() => {
        if (!editing.value) return [];
        const rename = createManualNamer(props.settings || {});
        const group = batchName.value.trim();
        const manualBatch = { ...fields.value, id: editing.value.rules.id };
        // Global naming may share a regional counter with earlier batches.
        const rows = [];
        for (const node of props.nodes) {
            if (normalizeManualNodeGroupName(node.group) !== editing.value.group) {
                rename(node);
                continue;
            }
            rows.push({
                id: node.id,
                before: node.name,
                after: rename({ ...node, group, manualBatch }),
            });
        }
        return rows;
    });
    const duplicate = computed(
        () => new Set(preview.value.map((item) => item.after)).size < preview.value.length
    );
    const totalPages = computed(() => Math.ceil(preview.value.length / pageSize));
    function save() {
        if (error.value || !editing.value) return;
        const group = batchName.value.trim();
        if (props.saveBatch(editing.value.group, group, fields.value)) {
            if (props.activeGroup === editing.value.key && group !== editing.value.group)
                emit('filter', group);
            editing.value = null;
        }
    }
</script>

<template>
    <details
        v-if="visible.length"
        open
        class="mb-4 overflow-hidden rounded-xl border border-gray-100 bg-white/90 shadow-sm dark:border-white/10 dark:bg-gray-900/70"
    >
        <summary
            class="cursor-pointer px-4 py-3 text-sm font-semibold text-gray-800 dark:text-gray-100"
        >
            {{ t('manualBatches.batches') }}
            <span class="ml-2 text-xs font-normal text-gray-500 dark:text-gray-400">{{
                t('manualBatches.count', { count: visible.length })
            }}</span>
        </summary>
        <div class="max-h-96 overflow-y-auto">
            <div
                v-for="batch in visible"
                :key="batch.group"
                data-testid="batch-row"
                class="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-gray-100 px-4 py-2 dark:border-white/10"
            >
                <div class="min-w-0 flex-1 basis-44">
                    <h3
                        class="truncate text-sm font-semibold text-gray-900 dark:text-gray-100"
                        :title="batch.name"
                    >
                        {{ batch.name }}
                    </h3>
                    <div
                        class="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400"
                    >
                        <span>{{ t('manualBatches.' + (batch.rules.mode || 'inherit')) }}</span>
                        <span
                            v-for="key in ['prefix', 'suffix'].filter((k) => batch.rules[k])"
                            :key="key"
                            class="max-w-full truncate rounded bg-indigo-50 px-1.5 py-0.5 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                        >
                            {{ t('manualBatches.' + key) }} {{ batch.rules[key] }}
                        </span>
                    </div>
                </div>
                <label
                    class="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs text-gray-600 dark:text-gray-300"
                >
                    <input
                        type="checkbox"
                        class="peer sr-only"
                        :checked="batch.enabled === batch.members.length"
                        :indeterminate="batch.enabled > 0 && batch.enabled < batch.members.length"
                        :aria-label="t('manualBatches.toggle', { name: batch.name })"
                        @change="emit('enable', batch.group, $event.target.checked)"
                    />
                    <span
                        aria-hidden="true"
                        class="relative h-5 w-9 rounded-full bg-gray-300 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:bg-indigo-600 peer-checked:after:translate-x-4 peer-indeterminate:bg-indigo-400 peer-indeterminate:after:translate-x-2 peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-400 peer-focus-visible:ring-offset-2 dark:bg-gray-700"
                    ></span>
                    {{
                        t('manualBatches.enabled', {
                            enabled: batch.enabled,
                            total: batch.members.length,
                        })
                    }}
                </label>
                <div class="ml-auto flex w-full flex-wrap items-center justify-end gap-1 sm:w-auto">
                    <button
                        type="button"
                        class="min-h-11 rounded-lg px-2 text-xs font-medium text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/10"
                        data-testid="batch-filter"
                        @click="emit('filter', activeGroup ? null : batch.key)"
                    >
                        {{ t(activeGroup ? 'manualBatches.showAll' : 'manualBatches.filter') }}
                    </button>
                    <button
                        v-if="batch.group"
                        type="button"
                        data-testid="batch-add-nodes"
                        class="min-h-11 rounded-lg px-2 text-xs font-medium text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-white/10"
                        @click="emit('append', batch.group)"
                    >
                        {{ t('manualBatches.append') }}
                    </button>
                    <button
                        type="button"
                        data-testid="batch-edit"
                        class="min-h-11 rounded-lg bg-indigo-50 px-3 text-sm font-medium text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-900/40 dark:text-indigo-300"
                        @click="open(batch)"
                    >
                        {{ t('manualBatches.title') }}
                    </button>
                </div>
            </div>
        </div>
    </details>
    <Modal
        :show="!!editing"
        size="2xl"
        :confirm-text="t('manualBatches.save')"
        :confirm-disabled="!!error"
        :close-on-confirm="false"
        @update:show="editing = null"
        @confirm="save"
    >
        <template #title>
            <h3 class="text-lg font-bold text-gray-900 dark:text-white">
                {{ t('manualBatches.title') }}
            </h3>
            <p class="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
                {{ t('manualBatches.description') }}
            </p>
        </template>
        <template #body>
            <div class="space-y-3">
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-200">
                    {{ t('manualBatches.name') }}
                    <input
                        v-model="batchName"
                        maxlength="80"
                        :aria-invalid="!!error"
                        :placeholder="
                            editing?.group
                                ? t('manualBatches.nameHint')
                                : t('manualNodes.ungrouped')
                        "
                        data-testid="batch-name"
                        class="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-white/15 dark:bg-gray-800"
                    />
                    <span
                        v-if="error"
                        role="alert"
                        class="mt-1 block text-xs text-red-600 dark:text-red-400"
                        >{{ error }}</span
                    >
                </label>
                <BatchNamingFields v-model="fields" />
                <div
                    class="flex flex-wrap items-center justify-between gap-1 text-sm font-semibold text-gray-700 dark:text-gray-100"
                >
                    {{ t('manualBatches.preview', { count: preview.length }) }}
                    <button
                        type="button"
                        class="py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300"
                        data-testid="batch-reset"
                        @click="fields = {}"
                    >
                        {{ t('manualBatches.reset') }}
                    </button>
                </div>
                <table
                    class="w-full table-fixed text-left text-xs leading-5 text-gray-600 [overflow-wrap:anywhere] dark:text-gray-300"
                    data-testid="batch-preview"
                >
                    <thead class="bg-gray-100 dark:bg-white/5">
                        <tr>
                            <th class="w-2/5 px-2 py-1 font-medium">
                                {{ t('manualBatches.before') }}
                            </th>
                            <th class="px-2 py-1 font-medium">{{ t('manualBatches.after') }}</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="row in preview.slice((page - 1) * pageSize, page * pageSize)"
                            :key="row.id"
                            class="border-b border-gray-100 dark:border-white/10"
                        >
                            <td class="px-2 py-1">{{ row.before }}</td>
                            <td class="px-2 py-1 font-medium text-indigo-700 dark:text-indigo-300">
                                {{ row.after }}
                            </td>
                        </tr>
                    </tbody>
                </table>
                <div
                    v-if="totalPages > 1"
                    class="flex items-center justify-end gap-3 text-xs text-gray-600 dark:text-gray-300"
                >
                    <button
                        type="button"
                        class="py-1 disabled:opacity-40"
                        :disabled="page === 1"
                        @click="page--"
                    >
                        {{ t('common.prevPage') }}
                    </button>
                    {{ page }} / {{ totalPages }}
                    <button
                        type="button"
                        class="py-1 disabled:opacity-40"
                        :disabled="page >= totalPages"
                        @click="page++"
                    >
                        {{ t('common.nextPage') }}
                    </button>
                </div>
                <p v-if="duplicate" class="text-xs text-amber-700 dark:text-amber-400">
                    {{ t('manualBatches.duplicateNames') }}
                </p>
            </div>
        </template>
    </Modal>
</template>
