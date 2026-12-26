self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SHOW_CALL_NOTIFICATION' && data.callId) {
    const title = data.title || 'Incoming Call';
    const options = {
      body: data.body || 'Sage Connect · Tap Answer or Decline',
      icon: '/favicon.ico',
      badge: '/favicon.ico',
      tag: `sage-call-${data.callId}`,
      renotify: true,
      requireInteraction: true,
      vibrate: [500, 220, 500, 220, 500],
      data: {
        callId: data.callId,
        mode: data.mode || 'video',
        callerUid: data.callerUid || '',
      },
      actions: [
        { action: 'answer', title: 'Answer' },
        { action: 'decline', title: 'Decline' },
      ],
    };
    event.waitUntil(self.registration.showNotification(title, options));
  } else if (data.type === 'CLOSE_CALL_NOTIFICATION' && data.callId) {
    event.waitUntil(
      self.registration.getNotifications({ tag: `sage-call-${data.callId}` }).then((list) => {
        list.forEach((n) => n.close());
      })
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const callId = data.callId || '';
  const action = event.action === 'decline' ? 'decline' : 'answer';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      if (clients.length > 0) {
        const target = clients.find((c) => c.focused) || clients[0];
        target.postMessage({
          type: 'SAGE_CALL_ACTION',
          action,
          callId,
        });
        if ('focus' in target) {
          return target.focus();
        }
        return undefined;
      }
      if (callId && self.clients.openWindow) {
        return self.clients.openWindow(`/?callAction=${encodeURIComponent(action)}&callId=${encodeURIComponent(callId)}`);
      }
      return undefined;
    })
  );
});
