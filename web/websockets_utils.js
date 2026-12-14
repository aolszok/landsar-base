// ============================================================================
// LandSAR WebSocket diagnostics
// Toggle in browser console:  LANDSAR_DEBUG = false
// Every socket gets an id (#1, #2, ...) so interleaved requests can be told apart.
// ============================================================================
var LANDSAR_DEBUG = true;
var LANDSAR_WS_NO_RESPONSE_WARN_MS = 15000;   // warn if server silent this long after open
var _landsarWsCounter = 0;

function wsLog(tag, msg, data) {
    if (!LANDSAR_DEBUG) return;
    var ts = new Date().toISOString().substring(11, 23);
    if (data !== undefined) {
        console.log('%c[WS ' + ts + '] ' + tag + ' ' + msg, 'color:#0a6ebd', data);
    } else {
        console.log('%c[WS ' + ts + '] ' + tag + ' ' + msg, 'color:#0a6ebd');
    }
}

function wsWarn(tag, msg, data) {
    var ts = new Date().toISOString().substring(11, 23);
    console.warn('[WS ' + ts + '] ' + tag + ' ' + msg, data !== undefined ? data : '');
}

// Known server-side bug: ROGER builds ws://0:0:0:0:0:0:0:1:port for IPv6 clients
// (no brackets), URI host becomes null and RestoreSocket.onWebSocketConnect throws NPE.
// Symptom: socket opens, but server never answers ("Loading..." forever).
(function checkHostForIpv6Bug() {
    var h = window.location.hostname;
    if (h === 'localhost' || h.indexOf(':') >= 0 || h.indexOf('[') >= 0) {
        console.warn('[WS] Page opened via "' + h + '". Browser may use IPv6 (::1) and LandSAR server ' +
            'fails to register IPv6 websocket clients (NPE in RestoreSocket). ' +
            'Use https://127.0.0.1:' + window.location.port + window.location.pathname +
            ' or start server with -Djava.net.preferIPv4Stack=true');
    }
})();

function wsReadyStateName(s) {
    return ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][s] || String(s);
}

// Standard close codes, to make "[close]" lines readable
function wsCloseCodeName(code) {
    var names = {
        1000: 'NORMAL', 1001: 'GOING_AWAY', 1002: 'PROTOCOL_ERROR', 1003: 'UNSUPPORTED_DATA',
        1005: 'NO_STATUS', 1006: 'ABNORMAL (no close frame - server crash/timeout/network)',
        1007: 'INVALID_PAYLOAD', 1008: 'POLICY_VIOLATION', 1009: 'MESSAGE_TOO_BIG',
        1011: 'SERVER_ERROR', 1015: 'TLS_FAILURE'
    };
    return names[code] || 'UNKNOWN';
}

function wsPreview(data, max) {
    max = max || 300;
    if (typeof data !== 'string') return '[' + (typeof data) + ']';
    return data.length > max ? data.substring(0, max) + '... (' + data.length + ' chars)' : data;
}

function createWebSocket(path, ipAddr) {
    var protocolPrefix = (window.location.protocol === 'https:') ? 'wss:' : 'ws:';
    var host = (ipAddr !== null && ipAddr !== undefined) ? ipAddr : location.host;
    var url = protocolPrefix + '//' + host + '/' + path;

    var id = ++_landsarWsCounter;
    var tag = '#' + id + ' ' + path;
    var t0 = performance.now();
    var tOpen = null;
    var msgCount = 0;
    var watchdog = null;

    function elapsed() { return Math.round(performance.now() - t0) + 'ms'; }

    wsLog(tag, 'connecting -> ' + url);

    var socket;
    try {
        socket = new WebSocket(url);
    } catch (e) {
        wsWarn(tag, 'constructor threw', e);
        throw e;
    }
    socket._landsarTag = tag;

    socket.addEventListener('open', function () {
        tOpen = performance.now();
        wsLog(tag, 'OPEN after ' + elapsed());
        watchdog = setTimeout(function () {
            if (msgCount === 0 && socket.readyState === WebSocket.OPEN) {
                wsWarn(tag, 'no message from server ' + LANDSAR_WS_NO_RESPONSE_WARN_MS + 'ms after open. ' +
                    'Check server log for "Socket connected" / "Received request" / exceptions in RestoreSocket. ' +
                    'If page is on localhost -> see IPv6 warning above.');
            }
        }, LANDSAR_WS_NO_RESPONSE_WARN_MS);
    });

    socket.addEventListener('message', function (msg) {
        msgCount++;
        var size = (typeof msg.data === 'string') ? msg.data.length : (msg.data && msg.data.size);
        wsLog(tag, 'MESSAGE #' + msgCount + ' (' + size + ' bytes) at ' + elapsed() + ': ' + wsPreview(msg.data));
    });

    socket.addEventListener('error', function (ev) {
        wsWarn(tag, 'ERROR at ' + elapsed() + ', readyState=' + wsReadyStateName(socket.readyState) +
            ' (browser hides details; see Network tab -> WS, and server log)', ev);
    });

    socket.addEventListener('close', function (e) {
        if (watchdog) clearTimeout(watchdog);
        var openFor = tOpen !== null ? Math.round(performance.now() - tOpen) + 'ms' : 'never opened';
        var line = 'CLOSE code=' + e.code + ' ' + wsCloseCodeName(e.code) +
            ' clean=' + e.wasClean + ' reason="' + (e.reason || '') + '"' +
            ' openFor=' + openFor + ' messages=' + msgCount + ' total=' + elapsed();
        if (e.wasClean && e.code === 1000) {
            wsLog(tag, line);
        } else {
            wsWarn(tag, line);
        }
    });

    // Log outgoing messages (keep-alives are logged once per 10 to reduce noise)
    var originalSend = socket.send.bind(socket);
    var keepAliveCount = 0;
    socket.send = function (data) {
        if (data === 'keep-alive') {
            keepAliveCount++;
            if (keepAliveCount === 1 || keepAliveCount % 10 === 0) {
                wsLog(tag, 'keep-alive #' + keepAliveCount + ' (readyState=' + wsReadyStateName(socket.readyState) + ')');
            }
        } else {
            var size = (typeof data === 'string') ? data.length : '?';
            wsLog(tag, 'SEND ' + size + ' bytes at ' + elapsed() + ': ' + wsPreview(data, 200));
        }
        return originalSend(data);
    };

    return socket;
}

function keepAlive(webSocket) {
    var timeout = 20000;
    if (webSocket.readyState == webSocket.OPEN) {
        webSocket.send('keep-alive');
        timerId = setTimeout(keepAlive, timeout, webSocket);
    } else {
        // stop the loop once socket is closing/closed (original code looped forever)
        wsLog(webSocket._landsarTag || '', 'keep-alive stopped, readyState=' + wsReadyStateName(webSocket.readyState));
    }
}
