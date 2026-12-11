'use client';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { usePremium } from '../context/PremiumContext';
import { getSupabase } from '../lib/supabase';
import { toast } from 'react-hot-toast';

export interface BillingPlanInfo {
  id: string;
  name: string;
  amount: number;
  currency: string;
  formattedAmount: string;
  period: 'monthly' | 'yearly';
  interval: number;
}

export interface BillingPlansData {
  configured: boolean;
  monthly: BillingPlanInfo | null;
  yearly: BillingPlanInfo | null;
  message?: string;
}

const DEFAULT_PLANS: BillingPlansData = {
  configured: true,
  monthly: {
    id: 'plan_monthly',
    name: 'Pro Monthly',
    amount: 9900,
    currency: 'INR',
    formattedAmount: '₹99',
    period: 'monthly',
    interval: 1,
  },
  yearly: {
    id: 'plan_yearly',
    name: 'Pro Yearly',
    amount: 99900,
    currency: 'INR',
    formattedAmount: '₹999',
    period: 'yearly',
    interval: 1,
  },
};

interface RazorpayResponse {
  razorpay_payment_id: string;
  razorpay_subscription_id?: string;
  razorpay_order_id?: string;
  razorpay_signature: string;
}

interface RazorpayOptions {
  key?: string;
  subscription_id?: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  name: string;
  description: string;
  image?: string;
  prefill?: {
    email?: string;
    name?: string;
    contact?: string;
  };
  theme?: {
    color?: string;
    backdrop_color?: string;
  };
  config?: {
    display?: {
      blocks?: Record<string, any>;
      sequence?: string[];
      preferences?: {
        show_default_blocks?: boolean;
      };
    };
  };
  method?: {
    upi?: boolean;
    card?: boolean;
    netbanking?: boolean;
    wallet?: boolean;
    [key: string]: any;
  };
  handler: (response: RazorpayResponse) => Promise<void>;
  modal?: {
    ondismiss?: () => void;
  };
  [key: string]: any;
}

interface RazorpayInstance {
  open: () => void;
  on?: (event: string, callback: (response: any) => void) => void;
}

interface RazorpayConstructor {
  new (options: RazorpayOptions): RazorpayInstance;
}

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

export function useRazorpayCheckout() {
  const { user } = useAuth();
  const { refresh } = usePremium();
  const [plans, setPlans] = useState<BillingPlansData>(DEFAULT_PLANS);
  const [loadingPlans] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [checkoutSuccess, setCheckoutSuccess] = useState<boolean>(false);

  // Load configured Razorpay plan prices from server
  useEffect(() => {
    let isMounted = true;
    async function loadPlans() {
      try {
        const res = await fetch('/api/billing/plans');
        if (res.ok) {
          const data = (await res.json()) as BillingPlansData;
          if (isMounted && data.configured && data.monthly && data.yearly) {
            setPlans(data);
          }
        }
      } catch {
        // Fallback to DEFAULT_PLANS
      }
    }
    loadPlans();
    return () => {
      isMounted = false;
    };
  }, []);

  // Dynamically load Razorpay checkout script on demand
  const loadRazorpayScript = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      if (typeof window === 'undefined') return resolve(false);
      if (window.Razorpay) return resolve(true);

      const existingScript = document.querySelector(
        'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
      );
      if (existingScript) {
        existingScript.addEventListener('load', () => resolve(true));
        existingScript.addEventListener('error', () => resolve(false));
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  }, []);

  // Trigger checkout modal using Razorpay Subscriptions (with server-side 7-day trial check)
  const startCheckout = useCallback(
    async (plan: 'monthly' | 'yearly', onSuccessCallback?: () => void) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        toast.error('Needs internet');
        return;
      }

      if (!user || user.id.startsWith('guest')) {
        toast.error('Please sign in to subscribe to study.io Pro');
        return;
      }

      setIsProcessing(true);
      setCheckoutSuccess(false);

      try {
        // 1. Load Razorpay Checkout script
        const isLoaded = await loadRazorpayScript();
        if (!isLoaded || !window.Razorpay) {
          toast.error('Unable to load payment gateway. Please check your network connection.');
          setIsProcessing(false);
          return;
        }

        // 2. Call authenticated /api/billing/create-subscription
        const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        try {
          const supabase = getSupabase();
          if (supabase) {
            const { data } = await supabase.auth.getSession();
            if (data?.session?.access_token) {
              authHeaders['Authorization'] = `Bearer ${data.session.access_token}`;
            }
          }
        } catch {}

        const createRes = await fetch('/api/billing/create-subscription', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ plan }),
        });

        const createData = (await createRes.json()) as {
          subscriptionId?: string;
          subscription_id?: string;
          keyId?: string;
          key_id?: string;
          plan?: string;
          alreadyExists?: boolean;
          isTrial?: boolean;
          trialEndsAt?: string | null;
          error?: string;
        };

        const resolvedSubId = createData.subscriptionId || createData.subscription_id;
        if (!createRes.ok || !resolvedSubId) {
          throw new Error(createData.error || 'Failed to initialize subscription checkout');
        }

        if (createData.alreadyExists) {
          await refresh().catch(() => {});
          toast.success('Your subscription is already active.');
          setIsProcessing(false);
          if (onSuccessCallback) onSuccessCallback();
          return;
        }

        const keyId =
          process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ||
          createData.keyId ||
          createData.key_id ||
          '';

        // Resolve absolute brand logo URL for Razorpay checkout dialog
        const isLocalOrCapacitor =
          typeof window !== 'undefined' &&
          (window.location.hostname === 'localhost' ||
            window.location.hostname === '127.0.0.1' ||
            window.location.protocol === 'capacitor:');
        const brandLogoUrl =
          !isLocalOrCapacitor && typeof window !== 'undefined' && window.location?.origin
            ? `${window.location.origin}/logo.png`
            : 'https://studyio-web.vercel.app/logo.png';

        const selectedPrice =
          plan === 'yearly'
            ? plans?.yearly?.formattedAmount || '₹999'
            : plans?.monthly?.formattedAmount || '₹99';

        // 3. Configure Razorpay Standard Checkout options with subscription_id
        const options: RazorpayOptions = {
          key: keyId,
          subscription_id: resolvedSubId,
          name: 'study.io Pro',
          description: createData.isTrial
            ? `7-day free trial, then ${selectedPrice}/${plan === 'yearly' ? 'yr' : 'mo'}`
            : plan === 'yearly'
            ? `study.io Pro Yearly (${selectedPrice}/yr)`
            : `study.io Pro Monthly (${selectedPrice}/mo)`,
          image: brandLogoUrl,
          prefill: {
            email: user.email || '',
            name: user.displayName || user.name || user.email?.split('@')[0] || '',
            contact: (user as any).phone || (user as any).user_metadata?.phone || '',
          },
          theme: {
            color: '#E6C15A',
            backdrop_color: 'rgba(0, 0, 0, 0.85)',
          },
          handler: async function (response: RazorpayResponse) {
            toast.loading('Confirming subscription...', { id: 'billing-verify' });

            const verifyPayload = {
              razorpay_subscription_id: response.razorpay_subscription_id || resolvedSubId,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_order_id: response.razorpay_order_id,
              razorpay_signature: response.razorpay_signature,
            };

            try {
              const verifyHeaders: Record<string, string> = {
                'Content-Type': 'application/json',
              };
              try {
                const supabase = getSupabase();
                const { data: sess } = (await supabase?.auth.getSession()) || {};
                if (sess?.session?.access_token) {
                  verifyHeaders['Authorization'] = `Bearer ${sess.session.access_token}`;
                }
              } catch {}

              // Verify signature + pull authoritative status from Razorpay API (client never grants Pro)
              const verifyRes = await fetch('/api/billing/verify', {
                method: 'POST',
                headers: verifyHeaders,
                body: JSON.stringify(verifyPayload),
              });

              const verifyData = (await verifyRes.json()) as {
                success?: boolean;
                isPremium?: boolean;
                status?: string;
                error?: string;
              };

              if (!verifyRes.ok || !verifyData.success) {
                throw new Error(verifyData.error || 'Subscription verification failed');
              }

              // Refresh entitlements from server DB (never grant Pro locally on client)
              await refresh();

              toast.success(
                verifyData.status === 'trialing'
                  ? '7-day free trial started!'
                  : 'Welcome to study.io Premium',
                { id: 'billing-verify' }
              );
              setCheckoutSuccess(true);
              setIsProcessing(false);
              if (onSuccessCallback) onSuccessCallback();
            } catch (err: unknown) {
              const message =
                err instanceof Error ? err.message : 'Subscription verification encountered an issue';
              console.error('Subscription verification error:', err);
              toast.error(message, { id: 'billing-verify' });
              setIsProcessing(false);
            }
          },
          modal: {
            ondismiss: function () {
              setIsProcessing(false);
            },
          },
        };

        const razorpayInstance = new window.Razorpay(options);

        if (typeof razorpayInstance.on === 'function') {
          razorpayInstance.on('payment.failed', function (failResponse: any) {
            console.error('Razorpay checkout failed:', failResponse?.error);
            const desc = failResponse?.error?.description || 'Authorization failed or was declined.';
            toast.error(desc, { id: 'billing-verify' });
            setIsProcessing(false);
          });
        }

        razorpayInstance.open();
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : 'Error starting checkout. Please try again.';
        console.error('Checkout error:', err);
        toast.error(message);
        setIsProcessing(false);
      }
    },
    [user, loadRazorpayScript, refresh, plans]
  );

  return {
    plans,
    loadingPlans,
    isProcessing,
    checkoutSuccess,
    startCheckout,
    setCheckoutSuccess,
  };
}
