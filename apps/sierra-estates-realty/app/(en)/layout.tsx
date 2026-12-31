import { RootShell } from '../../root-shell';

/**
 * Root layout for the English tree.
 *
 * 2026-12-31: this app used to have one root layout for both languages, which
 * meant the server rendered every Arabic page as lang="en" dir="ltr" and a
 * client script flipped it after paint. Each tree now has its own root layout,
 * so the language in the served HTML is the language of the route. Both roots
 * render the same RootShell, so fonts, tokens and body markup stay identical.
 */
export { metadata, viewport } from '../../root-shell';

export default function EnglishRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <RootShell lang="en" dir="ltr">
      {children}
    </RootShell>
  );
}
