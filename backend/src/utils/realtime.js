// Kênh đồng bộ thời gian thực Server-Sent Events (SSE) đẩy thay đổi 0ms tới toàn bộ trình duyệt đang mở

const clients = new Set();

/**
 * Gửi sự kiện thời gian thực tới tất cả các tab/thiết bị đang kết nối SSE
 */
function emitRealtimeEvent(type, payload = {}) {
  if (clients.size === 0) return;
  const message = `event: ${type}\ndata: ${JSON.stringify({ type, ...payload, ts: Date.now() })}\n\n`;
  for (const res of clients) {
    try {
      res.write(message);
    } catch {
      clients.delete(res);
    }
  }
}

/**
 * Express handler cho endpoint GET /api/events
 */
function sseHandler(req, res) {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
  clients.add(res);

  // Giữ kết nối sống qua Nginx/Proxy mỗi 20 giây
  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping ${Date.now()}\n\n`);
    } catch {
      clearInterval(heartbeat);
      clients.delete(res);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
}

module.exports = {
  sseHandler,
  emitRealtimeEvent
};
