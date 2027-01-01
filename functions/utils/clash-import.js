import yaml from 'js-yaml';
import { convertClashProxyToUrl } from './clash-to-url.js';

// Full Clash documents, inline proxy providers and copied list items use the
// same converter in the manual import dialog and the subscription parser.
export function parseClashImport(text) {
    if (typeof text !== 'string') return null;
    const hasSection = /(?:^|[,{])[ \t]*["']?(?:proxies|Proxy|proxy-providers)["']?\s*:/m.test(
        text
    );
    const bareList = /^[ \t]*-[ \t]*\{?[ \t]*(?:name|server|type)\s*:/m.test(text);
    if (!hasSection && !bareList) return null;

    try {
        // Reality short IDs are hexadecimal strings, even when all characters are
        // digits. Quoting them before YAML resolution avoids lost zeros/precision.
        const config = yaml.load(
            text.replace(
                /(^[ \t]*|[{,][ \t]*)(["']?short-id["']?\s*:\s*)([0-9a-fA-F]{1,16})(?=\s*(?:[,}#]|$))/gm,
                '$1$2"$3"'
            )
        );
        const proxies = Array.isArray(config) ? config : config?.proxies || config?.Proxy;
        const entries = Array.isArray(proxies) ? [...proxies] : [];
        for (const provider of Object.values(config?.['proxy-providers'] || {})) {
            if (
                String(provider?.type).toLowerCase() === 'inline' &&
                Array.isArray(provider.payload)
            ) {
                for (const item of provider.payload) entries.push(item);
            }
        }
        const nodes = entries
            .filter((p) => p && typeof p === 'object')
            .map(convertClashProxyToUrl)
            .filter(Boolean);
        return { nodes, skipped: entries.length - nodes.length };
    } catch {
        // YAML exceptions include input snippets. Never print credentials.
        return { nodes: [], skipped: 0 };
    }
}
