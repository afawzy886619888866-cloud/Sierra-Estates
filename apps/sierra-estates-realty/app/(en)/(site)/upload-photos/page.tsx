import { Suspense } from 'react';
import type { Metadata } from 'next';
import '../../../site-styles/site-refinements.css';
import '../../../site-styles/upload-photos.css';
import UploadForm from './UploadForm';

export const metadata: Metadata = {
  title: 'ارفع صور وحدتك · سيرّا إستيتس',
  description: 'ارفع صور وحدتك على سيرّا إستيتس — من غير حساب، بكود الوحدة اللي وصلك على الواتساب.',
  robots: { index: false, follow: false },
};

/**
 * /upload-photos?code=XXX — the page our photo request links to.
 *
 * UploadForm reads useSearchParams() (the unit code), so it MUST render inside
 * a Suspense boundary or the static prerender of this route bails out and the
 * production build fails (missing-suspense-with-csr-bailout).
 */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <UploadForm />
    </Suspense>
  );
}
