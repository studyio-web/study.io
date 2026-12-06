'use client';

import { Capacitor } from '@capacitor/core';
import {
  PushNotifications,
  Token,
  ActionPerformed,
  PushNotificationSchema,
} from '@capacitor/push-notifications';
import { LocalNotifications } from '@capacitor/local-notifications';
import { TimerNotification } from './timerNotificationPlugin';
import { initNotificationChannels } from './notifications';
import { getSupabase } from './supabase';
import { startApkDownload } from './apkDownload';
import { getDeviceId, cleanDeviceId } from './deviceId';
import { evaluateRemoteStopForSession, extractSessionIdFromSyncPayload } from './timerSyncGuards';

let isPushInitialized = false;
let currentActiveUserId: string | null = null;

/**
 * Initialize Push Notifications for Capacitor Native Android using @capacitor/push-notifications.
 * - Listens for native registration event BEFORE calling register()
 * - Saves device token directly to Supabase profiles table
 * - Sets up listeners for pushNotificationReceived & pushNotificationActionPerformed
 */
export async function initPushNotifications(userId?: string): Promise<void> {
  if (userId) {
    currentActiveUserId = userId;
  }

  // If a token was already saved in localStorage, sync it directly to Supabase profiles
  if (typeof window !== 'undefined') {
    const existingToken = localStorage.getItem('studyio_fcm_token');
    const targetId = currentActiveUserId || userId;
    if (existingToken && targetId && !targetId.startsWith('guest')) {
      syncPushTokenToAccount(targetId, existingToken).catch(() => {});
    }
  }

  if (!Capacitor.isNativePlatform()) {
    return;
  }

  // Pre-initialize Android notification channels
  await initNotificationChannels().catch(() => {});
  try {
    await PushNotifications.createChannel({
      id: 'social_nudges',
      name: 'Study Room Nudges',
      description: 'Alerts when other scholars nudge you in active study rooms',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
    });
    await PushNotifications.createChannel({
      id: 'social_mentions',
      name: 'Room Mentions',
      description: 'Alerts when scholars mention you (@username) in study rooms',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
    });
    await PushNotifications.createChannel({
      id: 'social_replies',
      name: 'Room Replies',
      description: 'Alerts when scholars reply directly to your messages in study rooms',
      importance: 4,
      visibility: 1,
      vibration: true,
      lights: true,
    });
    await PushNotifications.createChannel({
      id: 'social_chat',
      name: 'Room Chat Messages',
      description: 'Alerts for room discussion messages',
      importance: 3,
      visibility: 1,
      vibration: false,
      lights: false,
    });
  } catch {}

  // If listeners are already attached, trigger register() again if needed and exit
  if (isPushInitialized) {
    try {
      await PushNotifications.register();
    } catch {}
    return;
  }
  isPushInitialized = true;

  try {
    // 1. Check existing permission status
    let permStatus = await PushNotifications.checkPermissions();

    // 2. Request permission if needed
    if (permStatus.receive === 'prompt' || permStatus.receive === 'prompt-with-rationale') {
      permStatus = await PushNotifications.requestPermissions();
    }

    if (permStatus.receive !== 'granted') {
      console.log('[Push] Push notifications permission not granted:', permStatus.receive);
      return;
    }

    // 3. Attach listeners BEFORE calling register()
    // Native Listener: Registration Token
    await PushNotifications.addListener('registration', async (token: Token) => {
      console.log('[Push] Native FCM registration token received:', token.value);
      try {
        localStorage.setItem('studyio_fcm_token', token.value);

        const supabase = getSupabase();
        if (supabase) {
          let targetId = currentActiveUserId || userId;
          if (!targetId) {
            const { data } = await supabase.auth.getUser();
            targetId = data?.user?.id;
          }

          if (targetId && !targetId.startsWith('guest')) {
            const { error } = await supabase
              .from('profiles')
              .update({ fcm_token: token.value })
              .eq('id', targetId);

            if (error) {
              console.warn('[Push] Error updating profiles with fcm_token:', error);
            } else {
              console.log('[Push] Successfully saved FCM token to Supabase profiles for user:', targetId);
            }
          }
        }
      } catch (err) {
        console.warn('[Push] Failed to store/sync token on registration:', err);
      }
    });

    // Native Listener: Registration Error
    await PushNotifications.addListener('registrationError', (error: any) => {
      console.error('[Push] FCM Registration Error:', error);
    });

    // Native Listener: pushNotificationReceived
    // Dispatched when an FCM push is delivered (foreground or background wake)
    await PushNotifications.addListener(
      'pushNotificationReceived',
      async (notification: PushNotificationSchema) => {
        console.log('[Push] pushNotificationReceived:', notification);

        // Intercept and handle cross-device timer state changes immediately
        if (notification.data?.type === 'timer_sync') {
          const pushDeviceId = cleanDeviceId(notification.data?.device_id);
          const localDeviceId = cleanDeviceId(getDeviceId());
          const pushSessionId = extractSessionIdFromSyncPayload(notification.data);
          let activeSessionId: string | null = null;
          let isLocalSession = false;
          try {
            activeSessionId = typeof window !== 'undefined' ? localStorage.getItem('studyio_timer_session_id') : null;
            const isRemote = typeof window !== 'undefined' ? localStorage.getItem('studyio_timer_is_remote') === 'true' : false;
            isLocalSession = Boolean(!isRemote && activeSessionId);
          } catch {}

          console.log('[TimerNotif] FCM timer_sync push handled:', {
            status: notification.data?.status,
            pushDeviceId,
            localDeviceId,
            pushSessionId,
            activeSessionId,
            isLocalSession,
          });

          // Ignore pushes originating from this device's own writes
          if (pushDeviceId && localDeviceId && pushDeviceId === localDeviceId) {
            console.log('[TimerNotif] Ignoring timer_sync push from this same device:', pushDeviceId);
            return;
          }

          const status = notification.data?.status;
          if (status === 'stopped' || status === 'idle') {
            const decision = evaluateRemoteStopForSession({
              status,
              remoteDeviceId: pushDeviceId,
              localDeviceId,
              remoteSessionId: pushSessionId,
              activeSessionId,
              isLocalSession,
            });
            console.log('[TimerNotif] FCM stop decision:', decision);
            if (!decision.shouldStop) {
              return;
            }
            TimerNotification.stop({
              sessionId: pushSessionId || undefined,
              caller: `fcm_timer_sync:${decision.reason}`,
            }).catch(() => {});
            TimerNotification.stopAlarm().catch(() => {});
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('studyio_remote_timer_stopped', { detail: notification.data })
              );
            }
          } else {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('studyio_remote_timer_sync', { detail: notification.data })
              );
            }
          }
          return;
        }

        // On Android, pushNotificationReceived fires ONLY when the app is active in the foreground.
        // FCM does not post a heads-up notification in foreground automatically, so we display it
        // using LocalNotifications.schedule so the user immediately sees the notification alert banner.
        try {
          const title =
            notification.title ||
            notification.data?.title ||
            'study.io';
          let body =
            notification.body ||
            notification.data?.body ||
            '';
          // Sanitize any raw reply metadata tags if present
          body = body.replace(/\[REPLY:[\s\S]*?(?:\]|\r?\n|$)/g, '').trim();
          body = body.replace(/^["'“”]([\s\S]*)["'“”]$/, '$1').trim();
          const notifType = notification.data?.type;
          const channelId =
            notification.data?.channelId ||
            (notifType === 'mention' || notifType === 'room_mention'
              ? 'social_mentions'
              : notifType === 'reply' || notifType === 'room_reply'
              ? 'social_replies'
              : notifType === 'nudge'
              ? 'social_nudges'
              : 'social_chat');
          const iconColor =
            notifType === 'mention' || notifType === 'room_mention'
              ? '#FF8A00'
              : notifType === 'reply' || notifType === 'room_reply'
              ? '#3B82F6'
              : '#0F172A';

          await LocalNotifications.schedule({
            notifications: [
              {
                title,
                body,
                id: Math.floor(Date.now() % 100000) + 1000,
                channelId,
                smallIcon: 'ic_stat_studyio',
                largeIcon: 'ic_launcher',
                iconColor,
                sound: 'default',
                extra: {
                  ...notification.data,
                  title,
                  body,
                },
              },
            ],
          });
        } catch (err) {
          console.warn('[Push] Error displaying local notification for push:', err);
        }
      }
    );

    // Native Listener: pushNotificationActionPerformed
    // Dispatched when the user taps the push notification from the notification drawer / lockscreen
    await PushNotifications.addListener(
      'pushNotificationActionPerformed',
      (notification: ActionPerformed) => {
        console.log('[Push] pushNotificationActionPerformed:', notification);
        const data = notification.notification.data;
        if (data?.type === 'app_update') {
          startApkDownload(data?.url);
          return;
        }
        const targetTab =
          data?.tab ||
          (['nudge', 'chat', 'mention', 'reply', 'room_mention', 'room_reply', 'room_chat'].includes(data?.type)
            ? 'rooms'
            : 'timer');

        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('studyio:navigate-tab', { detail: { tab: targetTab } })
          );
        }
      }
    );

    // 4. Call register() AFTER all listeners are attached so the registration event is never dropped
    await PushNotifications.register();
    console.log('[Push] PushNotifications.register() called after listeners established');
  } catch (err) {
    console.error('[Push] Fatal error initializing native push notifications:', err);
  }
}

/**
 * Syncs the FCM token to the user profile in Supabase.
 */
export async function syncPushTokenToAccount(userId: string, token: string): Promise<void> {
  if (!userId || !token || userId.startsWith('guest')) return;
  try {
    const supabase = getSupabase();
    if (supabase) {
      const { error: rpcError } = await supabase.rpc('register_fcm_token', {
        p_user_id: userId,
        p_fcm_token: token,
      });

      if (rpcError) {
        const { error } = await supabase
          .from('profiles')
          .update({ fcm_token: token })
          .eq('id', userId);

        if (error) {
          console.warn('[Push] Failed to sync FCM token to Supabase profile:', error);
        } else {
          console.log('[Push] Successfully synced FCM token to Supabase for user:', userId);
        }
      } else {
        console.log('[Push] Successfully synced FCM token via RPC for user:', userId);
      }
    }
  } catch (err) {
    console.warn('[Push] Failed to sync FCM token to Supabase profile:', err);
  }
}

/**
 * Removes the FCM token from the user profile on logout and cleans up notifications.
 */
export async function clearPushTokenOnLogout(userId?: string): Promise<void> {
  try {
    currentActiveUserId = null;
    localStorage.removeItem('studyio_fcm_token');

    // Stop native timer foreground service and clear any lingering notifications
    if (Capacitor.isNativePlatform()) {
      console.log('[TimerNotif] clearPushTokenOnLogout stopping notification');
      TimerNotification.stop({ caller: 'clearPushTokenOnLogout' }).catch(() => {});
      LocalNotifications.cancel({ notifications: [{ id: 1001 }, { id: 1002 }] }).catch(() => {});
    }

    if (userId) {
      const supabase = getSupabase();
      if (supabase) {
        await supabase
          .from('profiles')
          .update({ fcm_token: null })
          .eq('id', userId);
      }
    }
  } catch (err) {
    console.warn('[Push] Failed to clear push token on logout:', err);
  }
}
