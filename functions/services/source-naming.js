import { parseNodeInfo } from '../modules/utils/geo-utils.js';
import { setNodeName } from '../utils/node-transformer.js';
import { createSourceNamer } from '../utils/source-naming.js';
import { updateSsrRemarks } from '../utils/node-utils.js';

export function writeSourceName(url, name) {
    const protocol = url.split('://', 1)[0].toLowerCase();
    if (protocol === 'ssr') return updateSsrRemarks(url, () => name);
    return setNodeName(url, protocol, name);
}

// Use original labels only. parseNodeInfo can otherwise fall back to user info.
function readLabel(url) {
    const hash = url.lastIndexOf('#');
    if (hash !== -1) {
        const label = url.slice(hash + 1);
        try {
            return decodeURIComponent(label);
        } catch {
            return label;
        }
    }
    if (/^(vmess|ssr):\/\//i.test(url) || /[?&](?:remarks?|des)=/.test(url)) {
        const { name } = parseNodeInfo(url);
        if (!url.includes('://' + name)) return name;
    }
    return '';
}

export function nameSubscriptionUrls(urls, source, settings) {
    if (!settings?.autoRenameBySource) return urls;
    const rename = createSourceNamer(settings);
    return [...new Set(urls)].map((url) => {
        const label = readLabel(url);
        const name = rename(label, source);
        return name && name !== label ? writeSourceName(url, name) : url;
    });
}

export function namePreviewNodes(nodes, source, settings) {
    if (!settings?.autoRenameBySource) return nodes;
    const byUrl = new Map(nodes.map((node) => [node.url, node]));
    const originals = [...byUrl.values()];
    return nameSubscriptionUrls([...byUrl.keys()], source, settings).map((url, i) => {
        const original = originals[i];
        return original.url === url ? original : { ...original, ...parseNodeInfo(url) };
    });
}
