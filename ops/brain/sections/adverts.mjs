/**
 * Section: Adverts — deliberately empty.
 *
 * Nothing in this system records advert performance. That is not a missing
 * query, it is a missing measurement: there is no table anywhere in
 * supabase/schema.sql or the 75 migrations that carries impressions, clicks,
 * spend, reach or cost-per-lead for an advert, and no row anywhere ties a lead
 * back to the advert that produced it. `leads.source` is a raw attribution
 * string ('website', 'property-finder'); it holds no campaign or creative id.
 *
 * What does exist, and why it cannot answer the question:
 *   announcement/ad-copies/*.md          ad copy, no results
 *   docs/marketing-reports/*.md          a weekly report that labels per-listing
 *                                        lead volume "campaign performance";
 *                                        no spend, no impressions, no area
 *   public.search_queries                site searches, not ad traffic
 *
 * So this section prints one line and no number. `instrumentation` below is the
 * exact list of what would have to exist before it could. It is rendered in the
 * brief so the gap is visible every morning until it is closed, and the long
 * form lives in ops/brain/README.md.
 */

export const INSTRUMENTATION = [
  '1. An ad record with an area: ad_campaigns(id, platform, area_zone, creative_key, started_at, ended_at, daily_budget_egp). The area has to be on the advert, not inferred later.',
  '2. A daily metrics table: ad_metrics_daily(campaign_id, metric_date, impressions, clicks, spend_egp) pulled from the ad platform, one row per campaign per day.',
  '3. Attribution on the lead: leads.ad_campaign_id and client_requests.ad_campaign_id written at intake (from the click id or the adset), so a lead can be traced to the advert that produced it.',
  '4. Then the only honest score is derived: leads_attributed ÷ spend_egp per campaign per area, compared with the same area\'s baseline cost per lead.',
];

export default {
  id: 'adverts',
  title: 'Adverts by area',
  needs: [],

  async run() {
    return {
      status: 'unavailable',
      metrics: [],
      tables: [],
      notes: [
        'NOT COMPUTED — nothing in the system records advert performance: no table carries impressions, clicks, spend or cost-per-lead, and no lead row carries a campaign id.',
      ],
      instrumentation: INSTRUMENTATION,
      failed: [],
    };
  },
};
