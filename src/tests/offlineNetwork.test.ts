import { describe, expect, it } from 'vitest';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import { takeNetworkAttempts } from './offline-network';

describe('offline transport boundary', () => {
  const url = 'https://example.invalid/';
  it.each([
    ['fetch', () => fetch(url)],
    ['XMLHttpRequest', () => { const xhr = new XMLHttpRequest(); xhr.open('GET', url); xhr.send(); }],
    ['WebSocket', () => new WebSocket('wss://example.invalid')],
    ['EventSource', () => new EventSource(url)],
    ['sendBeacon', () => navigator.sendBeacon(url)],
    ['http.request', () => http.request('http://example.invalid')],
    ['http.get', () => http.get('http://example.invalid')],
    ['https.request', () => https.request(url)],
    ['https.get', () => https.get(url)],
    ['net.Socket.connect', () => net.connect(443, 'example.invalid')],
    ['tls.connect', () => tls.connect(443, 'example.invalid')],
    ['dgram.send', () => { const socket = dgram.createSocket('udp4'); try { socket.send('test', 53, '127.0.0.1'); } finally { socket.close(); } }],
  ] as const)('blocks %s before an outbound request', (transport, attempt) => {
    expect(attempt).toThrow(`Offline test blocked network transport: ${transport}`);
    // Explicitly acknowledge only these intentional boundary probes.
    expect(takeNetworkAttempts()).toEqual([transport]);
  });
});
