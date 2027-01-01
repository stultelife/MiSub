import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { parseClashImport } from '../../functions/utils/clash-import.js';
import { urlToClashProxy } from '../../functions/utils/url-to-clash.js';
import { extractValidNodes } from '../../functions/modules/utils/node-parser.js';

const vless = {
    name: 'example',
    type: 'vless',
    server: 'entry.example',
    port: 443,
    uuid: '00000000-0000-4000-8000-000000000001',
    tls: true,
    servername: 'tls.example',
};
const hy2 = {
    name: 'quic',
    type: 'hysteria2',
    server: '2001:db8::5',
    port: 444,
    password: 'demo+encoded&value',
};
function roundTrip(input) {
    const text = yaml.dump({ proxies: [input] });
    const { nodes } = parseClashImport(text);
    expect(nodes).toHaveLength(1);
    const imported = urlToClashProxy(nodes[0]);
    const upstream = extractValidNodes(text);
    expect(upstream).toHaveLength(1);
    expect(urlToClashProxy(upstream[0])).toEqual(imported);
    return imported;
}

describe('Clash transport fields across manual and upstream imports', () => {
    it('keeps explicit XHTTP ECH, ALPN and browser fingerprint', () => {
        const node = {
            ...vless,
            network: 'xhttp',
            'client-fingerprint': 'chrome',
            alpn: ['h2', 'http/1.1'],
            'ech-opts': { enable: true, config: 'AA+/BB==', 'query-server-name': 'public.example' },
            'xhttp-opts': { host: 'edge.example', mode: 'auto', path: '/demo?x=1&y=2' },
        };
        const output = roundTrip(node);
        expect(output).toMatchObject(node);
        expect(output['skip-cert-verify']).not.toBe(true);
    });
    it('keeps the address family preference on REALITY nodes', () => {
        const node = {
            ...vless,
            'ip-version': 'ipv6-prefer',
            'client-fingerprint': 'chrome',
            'reality-opts': { 'public-key': 'example', 'short-id': '0011' },
            flow: 'xtls-rprx-vision',
        };
        const output = roundTrip(node);
        expect(output).toMatchObject(node);
        expect(output).not.toHaveProperty('ech-opts');
    });
    it('retains explicit Hysteria2 hopping, limits and certificate pin with IP preference', () => {
        const node = {
            ...hy2,
            ports: '400-500,1000-2000',
            up: '30 Mbps',
            down: '90 Mbps',
            'ip-version': 'ipv4-prefer',
            'ech-opts': { enable: false },
            fingerprint: '11'.repeat(32),
            sni: 'quic.example',
        };
        expect(roundTrip(node)).toMatchObject(node);
    });
    it.each([vless, hy2])(
        'does not infer absent transport or certificate options for $type',
        (node) => {
            const output = roundTrip(node);
            for (const key of [
                'ip-version',
                'ech-opts',
                'client-fingerprint',
                'fingerprint',
                'skip-cert-verify',
                'ports',
                'up',
                'down',
            ]) {
                expect(output).not.toHaveProperty(key);
            }
        }
    );
    it('does not interpret ambiguous ECH data, unknown fields or malformed family hints', () => {
        const node = urlToClashProxy(
            'vless://demo@entry.example:443?security=tls&ech=other&ech-enable=invalid&ech-skip-cert-verify=1&ip-version=bad#A'
        );
        expect(node).not.toHaveProperty('ech-opts');
        expect(node).not.toHaveProperty('ip-version');
        expect(node).not.toHaveProperty('skip-cert-verify');
    });
});
