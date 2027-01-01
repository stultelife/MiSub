// Share validation between the editor and the Worker. Only emit domain
// suffixes, never raw Mihomo directives, URLs, ports, or IP addresses.
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export function parseQuickDomains(text) {
    const domains = new Set();
    const invalid = new Set();
    if (typeof text === 'string') {
        for (const item of text.split(/[\r\n,，]/)) {
            const value = item.trim();
            if (!value) continue;
            const domain = value.toLowerCase().replace(/^\*\./, '');
            if (domain.length <= 253 && DOMAIN.test(domain)) domains.add(domain);
            else invalid.add(value);
        }
    }
    return { domains: [...domains], invalid: [...invalid] };
}
