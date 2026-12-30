self.addEventListener("push", (e) => {
  const n = e.data?.json().notification ?? { title: "AI 브리핑", body: "", navigate: "/" };
  e.waitUntil(self.registration.showNotification(n.title, { body: n.body, icon: "/icon-192.png", data: n.navigate }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(e.notification.data || "/"));
});
