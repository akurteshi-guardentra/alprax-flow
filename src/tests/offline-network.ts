import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import dgram from 'node:dgram';
import { syncBuiltinESMExports } from 'node:module';

// Test-process guard, not an OS sandbox. Install before application imports.
const attempts: string[] = [];
function deny(transport: string): never {
  attempts.push(transport);
  throw new Error(`Offline test blocked network transport: ${transport}`);
}

export function takeNetworkAttempts(): string[] {
  return attempts.splice(0);
}

function block(target: object, key: string, transport: string) {
  Object.defineProperty(target, key, {
    configurable: true,
    writable: true,
    value: function () { return deny(transport); },
  });
}

block(globalThis, 'fetch', 'fetch');
if (typeof XMLHttpRequest !== 'undefined') block(XMLHttpRequest.prototype, 'send', 'XMLHttpRequest');
for (const name of ['WebSocket', 'EventSource']) block(globalThis, name, name);
if (typeof navigator !== 'undefined') block(navigator, 'sendBeacon', 'sendBeacon');
for (const [module, name] of [[http, 'http'], [https, 'https']] as const) {
  block(module, 'request', `${name}.request`);
  block(module, 'get', `${name}.get`);
}
block(net.Socket.prototype, 'connect', 'net.Socket.connect');
block(tls, 'connect', 'tls.connect');
block(dgram.Socket.prototype, 'send', 'dgram.send');
block(dgram.Socket.prototype, 'connect', 'dgram.connect');
syncBuiltinESMExports();
