import type { Metadata } from 'next';
// The login route is its own entry point, so it has to carry the identity
// tokens itself: without these the card falls back to the light clay defaults
// in LoginForm.module.css and paints light inside a dark console.
import '../design/tokens.css';
import '../design/clay.css';
import LoginFormShell from './LoginFormShell';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Executive Staff Login · Sierra Estates 3.0',
  description: 'Secure authentication gateway for Sierra Estates Intelligence OS and Staff Portal.',
};

/**
 * THE THEME IS APPLIED BEFORE THE FIRST PAINT.
 *
 * Owner report 2026-12-18 3:55pm: on a phone the card rendered with its text
 * invisible — logo and title readable, everything below white on white, and no
 * email or password field anywhere. The cause was the loading skeleton in
 * LoginFormShell: it is painted with the light card tokens (the default before
 * any theme is applied) while its own text was hardcoded near-white, and it
 * carries no form fields at all. On a phone the real form's chunk takes long
 * enough to arrive that people see the skeleton, so the broken frame was the
 * only frame.
 *
 * Two fixes, both here: this inline script sets the theme attribute before
 * anything paints, so the tokens are the right ones from the first frame; and
 * the skeleton itself now uses tokens and shows the shape of the form.
 */
const THEME_BOOTSTRAP = `(function(){try{var t=localStorage.getItem('admin_theme');var d=document.documentElement;d.setAttribute('data-theme',(t==='light'||t==='dark')?t:'light');d.setAttribute('data-clay','on');}catch(e){var d2=document.documentElement;d2.setAttribute('data-theme','light');d2.setAttribute('data-clay','on');}})();`;

export default function AdminLoginPage() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
      <LoginFormShell />
    </>
  );
}
