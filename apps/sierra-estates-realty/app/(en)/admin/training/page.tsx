import '../command-center.css';
import '../design/tokens.css';
import '../design/clay.css';
import '../command-center-clay.css';
import '../console-header.css';
import TrainingCycleView from '@/app/(en)/admin/views/TrainingCycleView';

export const metadata = {
  title: 'Training & Recruitment Cycle · Sierra Estates Command Center',
  description:
    'The fourteen training modules in order, the carrier for each, the people in training and their progress — fed by the hiring funnel.',
};

export const dynamic = 'force-dynamic';

/**
 * TRAINING & RECRUITMENT CYCLE — /admin/training
 *
 * Ahmed, 18 Dec: a new employee moves through training inside the admin, and
 * recruitment feeds it. Sits next to /admin/applicants (recruitment) and reads
 * the same people from public.career_applications via the `applicants` view.
 * Data: /api/admin/training over migration 20261222_101.
 *
 * The language is NOT passed from here. This is a server component and the
 * console's language lives in localStorage (`admin_lang`), so anything this
 * file hardcodes wins over the reader's choice for everyone: `lang="en"` did
 * exactly that, and the whole page rendered English inside an Arabic console
 * while every Arabic string in the view sat there unreachable. The view reads
 * the stored language itself (and follows `dir`/`lang` on <html> when the
 * console switches); leaving the prop off is what lets it.
 */
export default function TrainingPage() {
  return <TrainingCycleView />;
}
