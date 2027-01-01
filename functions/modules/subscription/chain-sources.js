import { isSelfHosted } from '../../utils/source-naming.js';
import { urlsToClashProxies } from '../../utils/url-to-clash.js';

// Match on connection settings, never on a user-editable display name alone.
// These keys remain local to the request and are not written into the YAML.
export function proxyIdentity(proxy) {
    const connection = { ...proxy };
    delete connection.name;
    delete connection.metadata;
    return JSON.stringify(connection);
}

export function batchExitKeys(nodes, options, mode) {
    const candidates = (nodes || []).filter(
        (node) =>
            node.group === '落地' ||
            node.manualBatch?.marked ||
            (mode === 'self' && (node.manualBatch?.id || isSelfHosted(node.group))) ||
            node.name?.includes('落地')
    );
    return new Set(
        urlsToClashProxies(
            candidates.map((node) => node.url),
            options
        ).map(proxyIdentity)
    );
}
