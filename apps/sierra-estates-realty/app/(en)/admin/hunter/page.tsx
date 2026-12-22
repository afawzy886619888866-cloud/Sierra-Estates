'use client';
/**
 * /admin/hunter — standalone Owner Hunter status page.
 *
 * The AdminPortal (Admin OS) is the main console; this page keeps the hunter
 * panel reachable at a stable URL without touching the 177 KB AdminPortal
 * bundle (the Inventory AI view links here too). Same auth surface: the
 * route data endpoint (/api/admin/hunter-status) is admin/SBR gated and
 * the /admin segment sits behind the admin middleware.
 */
import dynamic from 'next/dynamic';

const HunterStatusView = dynamic(() => import('../views/HunterStatusView'), {
  ssr: false,
  loading: () => <div className="min-h-screen bg-slate-950" />,
});

export default function HunterPage() {
  return (
    <div className="min-h-screen bg-slate-950">
      <HunterStatusView />
    </div>
  );
}
