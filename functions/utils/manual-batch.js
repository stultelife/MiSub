import { createSourceNamer } from './source-naming.js';

// A legacy group can be selected immediately. Its key is persisted on rename;
// a later import under the old name receives a new ID.
export function getManualBatchId(node) {
    const id = node?.manualBatch?.id;
    return typeof id === 'string' && id ? id : 'group:' + String(node?.group || '').trim();
}

// Remote subscription names can coincide with manual groups. Only accept
// HTTP endpoints explicitly marked as proxies or legacy userinfo + port URIs.
export function isManualBatchNode(item) {
    const url = typeof item?.url === 'string' ? item.url.trim() : '';
    return Boolean(
        url &&
        !item.isFromSubProfile &&
        !item.isExpiredNode &&
        (item.isManualNode === true ||
            !/^https?:\/\//i.test(url) ||
            /^https?:\/\/[^/?#]+@[^/?#]+:\d+(?:[/?#]|$)/i.test(url))
    );
}

export function resolveManualIds(profile, items = []) {
    const ids = new Set(Array.isArray(profile?.manualNodes) ? profile.manualNodes : []);
    if (!Array.isArray(profile?.manualBatchIds) || !profile.manualBatchIds.length) return [...ids];
    const batches = new Map(profile.manualBatchIds.map((id) => [id, []]));
    for (const item of items) {
        const members = batches.get(getManualBatchId(item));
        if (!item?.id || !members || !isManualBatchNode(item)) continue;
        // Follow stored order for the entire batch. Keep partial picks intact
        // in the profile so deselecting a batch restores the individual picks.
        ids.delete(item.id);
        members.push(item.id);
    }
    for (const members of batches.values()) {
        for (const id of members) ids.add(id);
    }
    return [...ids];
}

export function isValidManualGroup(name) {
    const value = typeof name === 'string' ? name.trim() : '';
    return Boolean(value && value.length <= 80 && value !== '默认' && !/\p{Cc}|:\/\//u.test(value));
}

export function uniqueManualGroup(name, existingGroupNames) {
    const used = new Set(existingGroupNames || []);
    let value = name;
    let suffix = 2;
    while (used.has(value)) value = name + ' (' + suffix++ + ')';
    return value;
}

export function normalizeBatchRules(input) {
    const text = (key) =>
        typeof input?.[key] === 'string'
            ? input[key]
                  .replace(/\p{Cc}/gu, ' ')
                  .trim()
                  .slice(0, 64)
            : '';
    const mode = ['auto', 'original', 'number'].includes(input?.mode) ? input.mode : 'inherit';
    const start = Math.min(9999, Math.max(1, Math.trunc(Number(input?.start)) || 1));
    return {
        mode,
        prefix: text('prefix'),
        suffix: text('suffix'),
        baseName: text('baseName'),
        find: text('find'),
        replace: text('replace'),
        start,
    };
}

export function hasManualNaming(node) {
    const batch = node?.manualBatch;
    return Boolean(
        batch &&
        ((batch.mode && batch.mode !== 'inherit') || batch.prefix || batch.suffix || batch.find)
    );
}

// Always derive from the saved original. A preview, edit or refresh must never
// bake a prefix into a label or advance counters in an unrelated batch.
export function createManualNamer(settings = {}) {
    const inherit = createSourceNamer(settings);
    const counters = new Map();
    return (node) => {
        const name = typeof node?.name === 'string' ? node.name.trim() : '';
        if (!hasManualNaming(node)) return inherit(name, node?.group, true);
        const key = getManualBatchId(node);
        const rules = normalizeBatchRules(node.manualBatch);
        if (!counters.has(key))
            counters.set(key, {
                auto: createSourceNamer({ ...settings, autoRenameBySource: true }),
                next: rules.start,
            });
        const counter = counters.get(key);
        let result = name;
        if (rules.mode === 'auto') {
            result = counter.auto(name, node.group === '落地' ? '落地' : '自建', true);
        } else if (rules.mode === 'number') {
            result =
                (rules.baseName || node.group || '自建') +
                ' ' +
                String(counter.next++).padStart(2, '0');
        } else if (rules.mode === 'inherit') {
            result = inherit(name, node.group, true);
        }
        if (rules.find) result = result.split(rules.find).join(rules.replace).trim() || result;
        return [rules.prefix, result, rules.suffix].filter(Boolean).join(' ');
    };
}
