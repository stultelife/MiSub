<script setup>
    import { useI18n } from '@/i18n/index.js';

    const props = defineProps({
        modelValue: Object,
        disabled: Boolean,
    });
    const emit = defineEmits(['update:modelValue']);
    const { t } = useI18n();
    const modes = ['inherit', 'auto', 'original', 'number'];
    const update = (key, value) => emit('update:modelValue', { ...props.modelValue, [key]: value });
    const control =
        'mt-1 block w-full min-w-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal text-gray-900 outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 disabled:opacity-60 dark:border-white/15 dark:bg-gray-800 dark:text-gray-100';
</script>

<template>
    <fieldset
        :disabled="disabled"
        class="min-w-0 space-y-3 text-sm font-medium text-gray-700 dark:text-gray-200"
    >
        <label class="block">
            {{ t('manualBatches.mode') }}
            <select
                :class="control"
                data-testid="batch-mode"
                :value="modelValue?.mode || 'inherit'"
                @change="update('mode', $event.target.value)"
            >
                <option v-for="mode in modes" :key="mode" :value="mode">
                    {{ t('manualBatches.' + mode) }}
                </option>
            </select>
        </label>
        <p
            v-if="modelValue?.mode === 'auto'"
            class="text-xs font-normal text-gray-500 dark:text-gray-400"
        >
            {{ t('manualBatches.autoHint') }}
        </p>
        <div v-if="modelValue?.mode === 'number'" class="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
            <label>
                {{ t('manualBatches.baseName') }}
                <input
                    :class="control"
                    :value="modelValue.baseName"
                    maxlength="64"
                    :placeholder="t('manualBatches.baseNameHint')"
                    data-testid="batch-baseName"
                    @input="update('baseName', $event.target.value)"
                />
            </label>
            <label>
                {{ t('manualBatches.start') }}
                <input
                    :class="control"
                    :value="modelValue.start ?? 1"
                    type="number"
                    min="1"
                    max="9999"
                    data-testid="batch-start"
                    @input="update('start', $event.target.value)"
                    @change="
                        update(
                            'start',
                            Math.max(
                                1,
                                Math.min(9999, Math.floor(Number($event.target.value)) || 1)
                            )
                        )
                    "
                />
            </label>
        </div>
        <div class="grid grid-cols-2 gap-3">
            <label v-for="key in ['prefix', 'suffix']" :key="key">
                {{ t('manualBatches.' + key) }}
                <input
                    :class="control"
                    :value="modelValue?.[key]"
                    maxlength="64"
                    :placeholder="t('manualBatches.' + key + 'Hint')"
                    :data-testid="'batch-' + key"
                    @input="update(key, $event.target.value)"
                />
            </label>
        </div>
        <details :open="!!modelValue?.find">
            <summary class="cursor-pointer text-xs leading-6 text-indigo-700 dark:text-indigo-300">
                {{ t('manualBatches.replaceTitle') }}
            </summary>
            <div class="mt-1 grid gap-3 sm:grid-cols-2">
                <label v-for="key in ['find', 'replace']" :key="key">
                    {{ t('manualBatches.' + key) }}
                    <input
                        :class="control"
                        :value="modelValue?.[key]"
                        maxlength="64"
                        :placeholder="key === 'replace' ? t('manualBatches.replaceHint') : ''"
                        :data-testid="'batch-' + key"
                        @input="update(key, $event.target.value)"
                    />
                </label>
            </div>
            <p class="mt-1.5 text-xs font-normal text-gray-500 dark:text-gray-400">
                {{ t('manualBatches.replaceInfo') }}
            </p>
        </details>
    </fieldset>
</template>
