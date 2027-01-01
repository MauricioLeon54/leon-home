import { nullable, record, string } from '../core/decode.js';

/**
 * GET /api/v1/notifications — the owner's ntfy phone subscription from the administrator-written
 * /etc/leon-overview/notifications.json; null when not set up. Never carries the password:
 * POST /api/v1/notifications/password ({}) → {status: 'shown', password} or {status, message}.
 */
export interface NotificationsView {
  subscription: { server: string; topic: string; user: string } | null;
}

function httpsUrl(value: unknown): string {
  const url = string(value, 300);
  if (!url.startsWith('https://')) throw new Error('Invalid server');
  return url;
}

export function parseNotifications(value: unknown): NotificationsView {
  return {
    subscription: nullable(record(value).subscription, item => {
      const subscription = record(item);
      return { server: httpsUrl(subscription.server), topic: string(subscription.topic, 64), user: string(subscription.user, 32) };
    }),
  };
}
