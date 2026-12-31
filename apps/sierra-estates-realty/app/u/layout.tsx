import '../site-styles/shared.css';
import '../site-styles/site-refinements.css';
import '../site-styles/quiet-system.css';
import '../site-styles/base44-theme.css';
import '../site-styles/smart-filter-theme.css';
import '../site-styles/arabic-typography.css';
import '../site-styles/premium.css';
import { SiteProvider } from '@/lib/site/SiteContext';

export default function UnitLayout({ children }: { children: React.ReactNode }) {
  return <SiteProvider defaultTheme="dark">{children}</SiteProvider>;
}
