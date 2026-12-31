import '../../site-styles/shared.css';
import '../../site-styles/site-refinements.css';
// The English tree loads this layer and the Arabic tree did not. It carries the
// reveal safety net - .se-site .rv { opacity: 1 !important } - and without it the
// Arabic home renders its hero and then nothing: site-refinements.css sets
// .rv { opacity: 0 } and the scroll observer that adds .in never runs there.
// Loaded before arabic-typography.css so the Arabic typography still wins, the
// same precedence the English layout has.
import '../../site-styles/quiet-system.css';
// 2026-12-20: the Arabic tree never loaded its own typography system. The file
// is scoped to lang="ar", so loading it here changes nothing outside this tree.
import '../../site-styles/arabic-typography.css';
import { SiteProvider } from '@/lib/site/SiteContext';

/**
 * Shared chrome for every /ar/* route.
 *
 * Without this layout the Arabic tree inherited only the root layout
 * (globals.css), so site-styles/shared.css (CSS variables, .nav, .brand,
 * .page-hero, .topbar, .wrap, footer) never loaded and useSite() fell back
 * to its no-op default state. That left /ar/add-request (and /ar,
 * /ar/request, /ar/career, /ar/careers, /ar/employees, /ar/notebookllm,
 * /ar/virtual-tour) visually broken: unstyled stacked nav, oversized logo,
 * transparent hero, English LTR content and dead language/theme toggles.
 *
 * Mirrors app/(en)/(site)/layout.tsx. app/(ar)/ar/cairo-plaza/layout.tsx keeps its own
 * SiteProvider + SiteShell; nested providers compose (the inner one wins for
 * its subtree) and the duplicate CSS imports are deduped by the bundler.
 */
export default function ArabicLayout({ children }: { children: React.ReactNode }) {
  return (
    <SiteProvider defaultTheme="dark" defaultLang="ar">
      {children}
    </SiteProvider>
  );
}
