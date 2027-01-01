<script setup>
    import { computed, nextTick, ref } from 'vue';
    import { useI18n } from '@/i18n/index.js';
    import { parseQuickDomains } from '../../../../functions/utils/quick-domains.js';

    const props = defineProps({ modelValue: Object, sourceNaming: Boolean });
    const emit = defineEmits(['update:modelValue']);
    const { t } = useI18n();
    const fields = ['directDomains', 'proxyDomains', 'rejectDomains'];
    const defaults = {
        enabled: false,
        mode: 'apps',
        dns: 'smart',
        chain: 'off',
        directDomains: '',
        proxyDomains: '',
        rejectDomains: '',
    };
    const current = computed(() => ({ ...defaults, ...props.modelValue }));
    const change = (key, value) => emit('update:modelValue', { ...current.value, [key]: value });
    const details = ref(null);
    const rules = computed(() =>
        fields.map((key) => ({ key, ...parseQuickDomains(current.value[key]) }))
    );
    const total = computed(() => rules.value.reduce((sum, item) => sum + item.domains.length, 0));
    const validate = () => {
        if (!current.value.enabled) return true;
        const invalid = rules.value.find((r) => r.invalid.length > 0);
        if (!invalid) return true;
        if (details.value) details.value.open = true;
        nextTick(() => details.value?.querySelector('[aria-invalid="true"]')?.focus());
        return false;
    };
    defineExpose({ validate });
</script>

<template>
    <section
        class="mt-5 overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800/40"
        data-testid="quick-routing"
    >
        <div class="flex items-center justify-between gap-4 p-4">
            <div class="min-w-0">
                <h3
                    id="quick-routing-title"
                    class="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100"
                >
                    <svg
                        viewBox="0 0 24 24"
                        class="h-4 w-4 text-indigo-500"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.8"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                    >
                        <circle cx="5" cy="18" r="2.5" />
                        <path d="M5 15.5V9a4 4 0 0 1 4-4h12m-4-4 4 4-4 4M8 18h13m-4-4 4 4-4 4" />
                    </svg>
                    {{ t('quickRouting.title') }}
                    <span
                        class="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                        >Clash / Mihomo</span
                    >
                </h3>
                <p class="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
                    {{ t(current.enabled ? 'quickRouting.active' : 'quickRouting.hint') }}
                </p>
            </div>
            <button
                type="button"
                role="switch"
                aria-labelledby="quick-routing-title"
                :aria-checked="current.enabled"
                :class="current.enabled ? 'bg-indigo-600' : 'bg-gray-300 dark:bg-gray-600'"
                class="flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
                @click="change('enabled', !current.enabled)"
            >
                <span
                    class="block h-5 w-5 rounded-full bg-white shadow-sm transition-transform"
                    :class="{ 'translate-x-5': current.enabled }"
                />
            </button>
        </div>
        <div
            v-if="current.enabled"
            class="border-t border-gray-100 px-4 pb-3 pt-4 dark:border-gray-700"
        >
            <div class="grid gap-3 sm:grid-cols-3">
                <label
                    v-for="item in [
                        { key: 'mode', choices: ['apps', 'basic'] },
                        { key: 'dns', choices: ['smart', 'inherit'] },
                        { key: 'chain', choices: ['off', 'self', 'marked'] },
                    ]"
                    :key="item.key"
                    class="min-w-0 text-xs font-medium text-gray-600 dark:text-gray-300"
                >
                    {{ t('quickRouting.' + item.key) }}
                    <select
                        :value="current[item.key]"
                        :data-testid="'routing-' + item.key"
                        class="mt-1.5 block w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm text-gray-900 focus:border-indigo-500 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                        @change="change(item.key, $event.target.value)"
                    >
                        <option v-for="choice in item.choices" :key="choice" :value="choice">
                            {{ t('quickRouting.' + choice) }}
                        </option>
                    </select>
                </label>
            </div>
            <div class="mt-3 space-y-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
                <p>
                    {{
                        t(
                            current.mode === 'apps'
                                ? 'quickRouting.appsHint'
                                : 'quickRouting.basicHint'
                        )
                    }}
                    {{
                        t(
                            current.dns === 'smart'
                                ? 'quickRouting.smartHint'
                                : 'quickRouting.inheritHint'
                        )
                    }}
                </p>
                <p
                    v-if="current.chain !== 'off'"
                    class="rounded-lg bg-indigo-50 p-2.5 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200"
                >
                    {{
                        t(
                            current.chain === 'self'
                                ? 'quickRouting.selfHint'
                                : 'quickRouting.markedHint'
                        )
                    }}
                    {{ t('quickRouting.chainHint') }}
                    <span
                        v-if="current.chain === 'self' && !sourceNaming"
                        class="block font-semibold"
                        >{{ t('quickRouting.namingHint') }}</span
                    >
                </p>
            </div>
            <details ref="details" class="mt-3 border-t border-gray-100 pt-3 dark:border-gray-700">
                <summary
                    class="cursor-pointer text-xs font-medium text-indigo-600 dark:text-indigo-300"
                >
                    {{ t('quickRouting.custom') }} <span v-if="total"> · {{ total }}</span>
                </summary>
                <p class="my-2 text-xs leading-5 text-gray-500 dark:text-gray-400">
                    {{ t('quickRouting.customHint') }}
                </p>
                <div class="grid gap-3 sm:grid-cols-3">
                    <label
                        v-for="rule in rules"
                        :key="rule.key"
                        class="min-w-0 text-xs font-medium text-gray-600 dark:text-gray-300"
                    >
                        {{ t('quickRouting.' + rule.key) }}
                        <textarea
                            :value="current[rule.key]"
                            :data-testid="rule.key"
                            :aria-invalid="Boolean(rule.invalid.length)"
                            :aria-describedby="
                                rule.invalid.length ? rule.key + '-error' : undefined
                            "
                            class="mt-1.5 block w-full rounded-lg border border-gray-300 bg-transparent p-2 font-mono text-xs leading-5 focus:border-indigo-500 dark:border-gray-600"
                            placeholder="example.org"
                            rows="3"
                            spellcheck="false"
                            @input="change(rule.key, $event.target.value)"
                        />
                        <span
                            v-if="rule.invalid.length"
                            :id="rule.key + '-error'"
                            role="alert"
                            class="mt-1 block break-all text-xs text-rose-600 dark:text-rose-400"
                            >{{
                                t('quickRouting.invalid', { domain: rule.invalid[0].slice(0, 50) })
                            }}</span
                        >
                    </label>
                </div>
            </details>
        </div>
    </section>
</template>
