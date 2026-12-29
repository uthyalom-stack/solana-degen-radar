import type { Env } from "./types.ts";

const configured = (value?: string) => Boolean(value && value.trim().length > 0);

/**
 * Configuration is not a health check. These labels are deliberately explicit:
 * only /api/providers performs live provider probes.
 */
export function getProviderConfigurationStatus(env: Partial<Env>) {
  const hasTelegramToken = configured(env.TELEGRAM_BOT_TOKEN);
  const hasTelegramChat = configured(env.TELEGRAM_CHAT_ID);
  return {
    marketProviders: {
      dexscreener: {
        configured: true,
        status: "public_endpoint_unverified",
        baseUrl: env.DEXSCREENER_BASE_URL || "https://api.dexscreener.com",
      },
      pumpPortal: {
        configured: configured(env.PUMPPORTAL_API_KEY),
        status: configured(env.PUMPPORTAL_API_KEY) ? "credential_configured_unverified" : "public_stream_unverified",
      },
      jupiterSwap: {
        configured: true,
        status: "public_endpoint_unverified",
        endpoint: "https://api.jup.ag/swap/v1",
      },
    },
    socialProviders: {
      reddit: {
        configured: configured(env.REDDIT_USER_AGENT),
        status: configured(env.REDDIT_USER_AGENT) ? "configured_unverified" : "default_user_agent_unverified",
      },
      rss: {
        configured: configured(env.SOCIAL_RSS_FEEDS),
        status: configured(env.SOCIAL_RSS_FEEDS) ? "custom_feeds_unverified" : "default_feeds_unverified",
      },
      telegram: {
        configured: hasTelegramToken && hasTelegramChat,
        status: hasTelegramToken && hasTelegramChat
          ? "credentials_configured_unverified"
          : "disabled_incomplete_credentials",
        webhookConfigured: configured(env.TELEGRAM_WEBHOOK_SECRET),
      },
      xTwitter: {
        configured: configured(env.X_BEARER_TOKEN),
        status: configured(env.X_BEARER_TOKEN) ? "bearer_configured_unverified" : "disabled_missing_bearer",
      },
      tikTok: { configured: false, status: "disabled_unauthorized_api" },
    },
  };
}
