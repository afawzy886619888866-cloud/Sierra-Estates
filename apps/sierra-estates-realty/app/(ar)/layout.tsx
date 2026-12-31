import { RootShell } from '../../root-shell';

/**
 * Root layout for the Arabic tree.
 *
 * The Arabic pages serve Arabic content in a right-to-left layout, and until
 * 2026-12-31 the document said otherwise: one root layout for both languages
 * rendered lang="en" dir="ltr" and a client script corrected it after paint,
 * which is late for a screen reader and invisible to a crawler. The route now
 * decides, and it decides on the server.
 *
 * A screen reader picks its voice from this attribute. Arabic content read in an
 * English voice is not a cosmetic defect for a business whose market searches in
 * Arabic.
 */
export { metadata, viewport } from '../../root-shell';

export default function ArabicRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <RootShell lang="ar" dir="rtl">
      {children}
    </RootShell>
  );
}
