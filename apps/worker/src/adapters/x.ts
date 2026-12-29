import type { Env, SocialAdapter } from "../types.ts";
import type { ProviderHealth } from "@radar/shared";

type XUser = {
  id: string;
  username?: string;
  created_at?: string;
  verified?: boolean;
  public_metrics?: { followers_count?: number };
};

type XTweet = {
  id: string;
  text?: string;
  author_id?: string;
  created_at?: string;
  public_metrics?: {
    like_count?: number;
    retweet_count?: number;
    reply_count?: number;
    quote_count?: number;
  };
};

/**
 * X recent-search adapter.
 * Uses several low-noise discovery lanes and keeps query provenance with each observation.
 * Only official X API v2 is used; there is no browser scraping or unofficial endpoint.
 */
export class XAdapter implements SocialAdapter {
  id = "x";
  name = "X (Twitter) Early Discovery";
  platform = "x";

  private buildQueries(env: Env): Array<{ type: string; query: string }> {
    const configured = (env.X_SEARCH_QUERIES || "")
      .split(/\r?\n/)
      .map(value => value.trim())
      .filter(Boolean)
      .slice(0, 4);

    const base = configured.length ? configured.map((query, i) => ({ type: `custom_${i + 1}`, query })) : [
      { type: "launch_links", query: '(pump.fun OR pumpportal) (solana OR $SOL) -is:retweet lang:en' },
      { type: "chart_links", query: '(dexscreener.com OR birdeye.so) solana -is:retweet lang:en' },
      { type: "contract_callouts", query: '(CA OR mint OR "contract address") (solana OR $SOL) (meme OR token) -is:retweet lang:en' },
      { type: "emerging_narratives", query: '("solana meme" OR solanamemecoin OR "new meme coin") -is:retweet lang:en' },
    ];

    const tracked = (env.X_TRACKED_ACCOUNTS || "")
      .split(",")
      .map(value => value.trim().replace(/^@/, ""))
      .filter(value => /^[A-Za-z0-9_]{1,15}$/.test(value))
      .slice(0, 8);
    if (tracked.length) {
      const authors = tracked.map(username => "from:" + username).join(" OR ");
      base.push({ type: "tracked_callers", query: "(" + authors + ") (solana OR $SOL OR pump.fun) -is:retweet" });
    }
    return base.slice(0, 5);
  }

  async fetchObservations(env: Env) {
    if (!env.X_BEARER_TOKEN) return [];

    // Cron runs every five minutes; reserve a D1-backed window so X API credits are not
    // consumed on every cron tick. Fail closed if the schedule migration is missing.
    const intervalMinutes = Math.min(1440, Math.max(5, Number(env.X_SCAN_INTERVAL_MINUTES) || 15));
    try {
      const reservation = await env.DB.prepare(
        "INSERT INTO x_search_schedule (id,last_started_at) VALUES ('x_recent_search',?) ON CONFLICT(id) DO UPDATE SET last_started_at=excluded.last_started_at WHERE (julianday(excluded.last_started_at)-julianday(x_search_schedule.last_started_at))*1440 >= ? RETURNING id"
      ).bind(new Date().toISOString(), intervalMinutes).first<{ id: string }>();
      if (!reservation) return [];
    } catch (error) {
      console.error("X search cooldown unavailable; skipping X scan:", error);
      return [];
    }

    const observations: Array<{
      source: string;
      sourceId: string;
      text: string;
      url?: string;
      observedAt: string;
      metrics?: Record<string, unknown>;
    }> = [];
    const seen = new Set<string>();

    for (const lane of this.buildQueries(env)) {
      try {
        const params = new URLSearchParams({
          query: lane.query,
          max_results: "10",
          "tweet.fields": "created_at,public_metrics,author_id",
          expansions: "author_id",
          "user.fields": "created_at,public_metrics,verified,username",
        });
        const response = await fetch(`https://api.twitter.com/2/tweets/search/recent?${params.toString()}`, {
          headers: { Authorization: `Bearer ${env.X_BEARER_TOKEN}`, Accept: "application/json" },
        });
        if (!response.ok) {
          console.warn("X search lane unavailable", lane.type, response.status);
          if (response.status === 401 || response.status === 403 || response.status === 429) break;
          continue;
        }

        const payload = await response.json() as { data?: XTweet[]; includes?: { users?: XUser[] } };
        const users = new Map((payload.includes?.users || []).map(user => [user.id, user]));
        for (const tweet of payload.data || []) {
          if (!tweet.id || seen.has(tweet.id)) continue;
          seen.add(tweet.id);
          const author = tweet.author_id ? users.get(tweet.author_id) : undefined;
          const metrics = tweet.public_metrics || {};
          const likes = Number(metrics.like_count || 0);
          const reposts = Number(metrics.retweet_count || 0);
          const replies = Number(metrics.reply_count || 0);
          const quotes = Number(metrics.quote_count || 0);
          observations.push({
            source: "x:search",
            sourceId: `x_${tweet.id}`,
            text: String(tweet.text || "").slice(0, 5000),
            url: `https://x.com/i/status/${tweet.id}`,
            observedAt: tweet.created_at || new Date().toISOString(),
            metrics: {
              likes,
              retweets: reposts,
              replies,
              quotes,
              engagement: likes + reposts * 3 + replies + quotes * 2,
              authorId: author?.id || "",
              username: author?.username || "",
              followers: Number(author?.public_metrics?.followers_count || 0),
              verified: author?.verified ? 1 : 0,
              accountCreatedAt: author?.created_at || "",
              
              queryType: lane.type,
            },
          });
        }
      } catch (error) {
        console.error("X adapter lane error:", lane.type, error);
      }
    }
    return observations;
  }

  async checkHealth(env: Env): Promise<ProviderHealth> {
    if (!env.X_BEARER_TOKEN) {
      return {
        providerId: this.id,
        name: this.name,
        category: "social",
        status: "disabled",
        lastCheckedAt: new Date().toISOString(),
        details: { message: "X_BEARER_TOKEN secret is not set (official API access required)" },
      };
    }

    const startTime = Date.now();
    try {
      const params = new URLSearchParams({ query: "solana -is:retweet", max_results: "10" });
      const response = await fetch(`https://api.twitter.com/2/tweets/search/recent?${params.toString()}`, {
        headers: { Authorization: `Bearer ${env.X_BEARER_TOKEN}` },
      });
      return {
        providerId: this.id,
        name: this.name,
        category: "social",
        status: response.ok ? "healthy" : response.status === 429 ? "degraded" : "unavailable",
        latencyMs: Date.now() - startTime,
        lastCheckedAt: new Date().toISOString(),
        details: { httpStatus: response.status, queryLanes: this.buildQueries(env).length },
      };
    } catch (error) {
      return {
        providerId: this.id,
        name: this.name,
        category: "social",
        status: "unavailable",
        latencyMs: Date.now() - startTime,
        lastCheckedAt: new Date().toISOString(),
        details: { error: String(error) },
      };
    }
  }
}
