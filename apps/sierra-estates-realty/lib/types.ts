/**
 * Sierra Estates — domain types
 * Single source of truth for all entities used by both the client page
 * and the admin page. Mirrors the Firestore collections defined in
 * schema.sql + the Phase 2/3 blueprints.
 */

export type Role =
  | "viewer"
  | "owner"
  | "agent"
  | "partner"
  | "manager"
  | "admin"
  | "superadmin"
  // PHASE 7 — canonical role vocabulary extension (master execution
  // command). These map onto the SAME profiles.role column via migration
  // 20261011_028_role_check_extension.sql; they are not a disconnected
  // vocabulary. Existing roles are preserved.
  | "operations_manager"
  | "inventory_manager"
  | "marketing_manager"
  | "sales_manager"
  | "sales_agent"
  | "auditor"
  | "broker"
  | "client";

/** Roles that may enter the staff admin portal after authentication. */
export const ADMIN_PORTAL_ROLES = [
  "owner",
  "agent",
  "partner",
  "manager",
  "admin",
  "superadmin",
  "operations_manager",
  "inventory_manager",
  "marketing_manager",
  "sales_manager",
  "sales_agent",
  "auditor",
  "broker",
  // Sierra Estates 3.0 — approved viewer accounts enter the portal in
  // read-only mode: permission-driven nav filtering (lib/admin-nav-access.ts)
  // restricts them to dashboards and the public inventory overview, while
  // every mutating API still rejects them server-side (default-deny).
  "viewer",
] as const;

export function isAdminPortalRole(role: unknown): boolean {
  return typeof role === "string" && ADMIN_PORTAL_ROLES.includes(role.trim().toLowerCase() as (typeof ADMIN_PORTAL_ROLES)[number]);
}

// ── PHASE 7: one canonical role → permission map ─────────────────────
// Single source of truth for server guards, background tasks, lead/partner
// scope filters, UI navigation and audit logs. Default-deny: a permission
// not listed for a role is denied.
export const ROLE_PERMISSIONS: Record<Role, readonly string[]> = {
  superadmin: [
    "users:read", "users:write", "roles:elevate", "access:approve",
    "inventory:read", "inventory:write", "verification:perform",
    "publish:gate:override-proof", "leads:read:all", "leads:write:all",
    "campaigns:read", "campaigns:write", "audit:read", "settings:write",
    "automation:read", "automation:retry", "partners:read", "partners:write",
    // Tasks module + dashboard (migration 065, /admin/tasks, /admin/dashboard).
    "dashboard:read", "tasks:read:all", "tasks:write", "tasks:assign",
    // The WhatsApp centre pairs SIM lines and can message real clients.
    "whatsapp:manage",
    // The Keys screen (/admin/keys): every stored credential. Owner only.
    "keys:read",
  ],
  admin: [
    "users:read", "users:write", "inventory:read", "inventory:write",
    "verification:perform", "leads:read:all", "leads:write:all",
    "campaigns:read", "campaigns:write", "audit:read",
    // No settings:write. The database enforces it (public.is_admin_level() does
    // not reach system_config, payment_plans, price_history, vouchers, exchange —
    // those are superadmin-only), and the UI must not offer what the DB refuses.
    "automation:read", "automation:retry", "partners:read", "partners:write",
    "dashboard:read", "tasks:read:all", "tasks:write", "tasks:assign",
    "whatsapp:manage",
  ],
  operations_manager: [
    "users:read", "inventory:read", "inventory:write", "verification:perform",
    "leads:read:all", "leads:write:all", "campaigns:read", "audit:read",
    "automation:read", "automation:retry", "partners:read",
    "dashboard:read", "tasks:read:all", "tasks:write", "tasks:assign",
  ],
  inventory_manager: [
    "inventory:read", "inventory:write", "verification:perform",
    "campaigns:read", "audit:read", "automation:read",
    "dashboard:read", "tasks:read:all", "tasks:write", "tasks:assign",
  ],
  marketing_manager: [
    "campaigns:read", "campaigns:write", "inventory:read", "leads:read:all",
    "audit:read", "dashboard:read", "tasks:read:all", "tasks:write", "tasks:assign",
  ],
  sales_manager: [
    "leads:read:all", "leads:write:all", "inventory:read", "campaigns:read",
    "audit:read", "dashboard:read", "tasks:read:all", "tasks:write", "tasks:assign",
  ],
  sales_agent: ["leads:read:assigned", "leads:write:assigned", "inventory:read", "tasks:read:own", "tasks:write"],
  auditor: ["audit:read", "inventory:read", "leads:read:all", "automation:read", "dashboard:read", "tasks:read:all"],
  partner: ["inventory:read:scoped", "leads:read:scoped"],
  manager: [
    "users:read", "inventory:read", "inventory:write", "leads:read:all",
    "leads:write:all", "campaigns:read", "audit:read", "automation:read",
    "dashboard:read", "tasks:read:all", "tasks:write", "tasks:assign",
  ],
  agent: ["leads:read:assigned", "leads:write:assigned", "inventory:read", "tasks:read:own", "tasks:write"],
  broker: ["leads:read:assigned", "inventory:read", "tasks:read:own", "tasks:write"],
  owner: ["inventory:read", "leads:read:assigned"],
  viewer: ["inventory:read", "dashboard:read"],
  client: [],
};

/** Default-deny permission check against the canonical map. */
export function roleHasPermission(role: unknown, permission: string): boolean {
  if (typeof role !== "string") return false;
  const perms = ROLE_PERMISSIONS[role.trim().toLowerCase() as Role];
  return Array.isArray(perms) && perms.includes(permission);
}

/** Only a super admin may elevate roles or approve elevated access. */
export function canElevateRoles(role: unknown): boolean {
  return roleHasPermission(role, "roles:elevate");
}

export type UserStatus = "pending" | "active" | "suspended" | "deleted";
export type ListingMode = "sale" | "rent";
export type ListingStatus = "available" | "reserved" | "sold" | "archived";
export type InquiryStatus = "new" | "contacted" | "toured" | "offer" | "closed" | "lost";
export type LeadSource = "property_finder" | "website" | "whatsapp" | "referral";
export type CompoundZone =
  | "5th Settlement"
  | "New Cairo"
  | "Katameya"
  | "Mokattam"
  | "Rehab"
  | "Madinaty"
  | "El Shorouk"
  | "New Capital"
  | "Mostakbal"
  | "6th of October"
  | "North Coast"
  | string;
export type PropertyType =
  | "Apartment"
  | "Villa"
  | "Standalone Villa"
  | "Twin House"
  | "Townhouse"
  | "Penthouse"
  | "Duplex"
  | "Floor with Garden"
  | "Admin Apartment"
  | "Admin"
  | "Clinic"
  | "Studio"
  | string;
export type Locale = "en" | "ar";

export interface Compound {
  id: string;
  name: string;
  zone: CompoundZone;
  lat: number;
  lng: number;
  growth: string;       // "+18%"
  aiScore: number;      // 0-10
  priceM: number;       // EGP per m² (thousands)
  rent: number;         // EGP/month for typical 3BDR
  image?: string;
  featured?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface Listing {
  id: string;
  code: string;         // "HP-VL-01"
  compound: string;
  zone: CompoundZone;
  type: PropertyType;
  beds: number;
  bath: number;
  area: number;         // m²
  egpM: number;         // EGP per m² (thousands)
  usd: number;          // total USD
  aiScore: number;      // 0-10
  tag?: string | null;  // "Premium" | "Featured" | "Smart Match" | null
  mode: ListingMode;
  agent: string;
  ago?: string;         // "2d ago"
  img: string;
  status: ListingStatus;
  description?: string;
  featured?: boolean;
  createdAt?: string;
  updatedAt?: string;
  /** Command-center fields (migration 037): 0..100 freshness + canonical SE code. */
  freshnessScore?: number | null;
  seCode?: string | null;
}

export interface Agent {
  id: string;
  name: string;
  phone?: string;
  email?: string;
  avatar?: string;
  rating: number;
  listingsCount: number;
}

export interface Inquiry {
  id: string;
  mode: ListingMode;
  name: string;
  phone: string;
  email?: string;
  zone?: string;
  type?: PropertyType;
  budget?: string;
  status: InquiryStatus;
  source: LeadSource;
  notes?: string;
  assignedTo?: string;     // agent name
  createdAt: string;
  updatedAt?: string;
}

export interface Lead {
  id: string;
  source: LeadSource;
  name: string;
  phone: string;
  email?: string;
  compound?: string;
  message?: string;
  status: InquiryStatus;
  createdAt: string;
}

export interface CareerApplication {
  id: string;
  name: string;
  phone: string;
  email?: string;
  position: string;
  experience?: string;
  message?: string;
  status: "new" | "reviewed" | "hired" | "rejected";
  createdAt: string;
}

export interface User {
  uid: string;
  id?: string;
  email: string;
  name: string;
  role: Role;
  status: UserStatus;
  lastLogin?: string;
  createdAt: string;
  metadata?: { source: "web" | "import" | "invite"; approvedBy?: string };
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;        // "listing.update" | "inquiry.approve" | ...
  target: string;        // collection/id
  before?: unknown;
  after?: unknown;
  ip?: string;
  createdAt: string;
}

/* Smart-match quiz answers → top listings */
export interface MatchAnswers {
  budget: number;          // total USD
  beds: number;
  /** §21 no-fabrication: optional — an unstated type is no preference
   *  (match-scoring skips the type bonus), never an invented default. */
  type?: PropertyType | null;
  mode: ListingMode;
  preferredZone?: CompoundZone;
}

export interface MatchResult {
  listing: Listing;
  score: number;           // 0-100
  reasons: string[];
  /** Hard constraints the listing violates (empty for normal results). */
  hardConstraintViolations: string[];
  /** True ⇒ returned only because compliant results < limit; explicitly
   *  flagged per the master spec ("alternatives" may not look normal). */
  alternative?: boolean;
}

/* Dashboard KPIs returned by /api/admin/dashboard */
export interface DashboardKPIs {
  /** ISO time the payload was computed, so every number can carry its own age. */
  generatedAt?: string;
  totalListings: number;
  activeListings: number;
  newInquiries7d: number;
  conversionRate: number;   // closed / total
  activeCompounds: number;
  totalUsers: number;
  pendingApprovals: number;
  avgAiScore: number | null; // null when no listing carries a real aiScore
  recentActivity: Array<{
    id: string;
    type: "inquiry" | "listing" | "lead" | "user";
    message: string;
    at: string;
  }>;
  topAgents: Array<{ name: string; listings: number; rating: number }>;
  /* ── Phase 12: Data Integrity Control Center (from real listings rows) ── */
  inventoryHealth?: {
    /* source_verified_at recency buckets (30d / 90d / older / never) */
    freshness: { fresh: number; aging: number; stale: number; never: number };
    /* publishability cascade distribution (PUBLISHABLE / REVIEW_REQUIRED / …) */
    publishStatusCounts: Record<string, number>;
    /* listings where verified !== true (staff verification outstanding) */
    needsVerification: number;
    /* listings without a dupe_check_hash — not yet duplicate-fingerprinted */
    unfingerprinted: number;
    totalListings: number;
  } | null;
  /* ── Phase 11/12 tie-in: dispatcher run ledger + DLQ (migration 017) ── */
  automationHealth?: {
    jobs: Array<{
      job: string;
      status: string;
      finishedAt: string | null;
      durationMs: number | null;
      triggerSource: string;
    }>;
    openDeadLetterQueue: number;
  } | null;
  /* ── CRM pipeline KPIs (leads + deals + funnel — guarded read) ── */
  crmPipeline?: {
    /* leads count minus archived rows */
    activeLeadsCount: number;
    /* leads created in the last 7 days */
    leadsNew7d: number;
    /* per-source mix, e.g. { 'property-finder': 547, website: 3 } */
    leadSources: Record<string, number>;
    dealsTotal: number;
    /* deals not in a closed stage */
    dealsActive: number;
    dealsClosed: number;
    dealsLost: number;
    dealsClosedThisMonth: number;
    /* Σ deal_value of open deals (EGP) */
    pipelineValue: number;
    /* Σ deal_value × closing_probability / 100 (EGP) */
    weightedPipeline: number;
    /* avg deal_value over all deals; null when there are no deals */
    avgDealValue: number | null;
    /* Σ commission_amount of open deals (EGP) */
    commissionPipeline: number;
    /* live rows in agents_registry (the AI agent fleet) */
    eliteBrokers: number;
    /* S1→S10 lead funnel — counts per canonical PipelineStage */
    pipelineFunnel: Array<{ stage: string; count: number }>;
  } | null;
}

/* Reports aggregation */
export interface Reports {
  listingsByCompound: Array<{ compound: string; count: number; avgUsd: number }>;
  inquiriesTrend: Array<{ day: string; count: number }>;
  roiLeaderboard: Array<{ compound: string; yield: number; priceM: number; rent: number }>;
  statusBreakdown: Array<{ status: InquiryStatus; count: number }>;
}

/* Auth session shape (signed JWT in cookie) */
export interface Session {
  uid: string;
  email: string;
  name: string;
  role: Role;
  exp: number;
  /**
   * When the session was minted (ms). Optional: cookies signed before this
   * claim existed are dated from their expiry instead — see
   * sessionIssuedAt() in lib/auth.ts. Used only to decide sliding renewal.
   */
  iat?: number;
  /**
   * Partner portfolio scope (developers + compounds). Only meaningful when
   * role === 'partner' — the merged-in property accounts that see only their
   * own Inventory / Ad Listing / CRM data. See lib/server/partner-scope.ts.
   */
  scope?: { developers: string[]; compounds: string[] };
  /**
   * Scoped inventory & AI-bot agent workspace restriction (add listings +
   * update listing/owner availability only). See lib/inventory-agent-access.ts.
   */
  scopeMode?: "inventory_agent";
  /** Optional label identifying the automated bot / AI agent session. */
  botName?: string;
}
