import '../command-center.css';
import '../design/tokens.css';
import '../design/clay.css';
import '../command-center-clay.css';
import '../console-header.css';
import TrainingCycleView from '@/app/admin/views/TrainingCycleView';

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
 */
export default function TrainingPage() {
  return <TrainingCycleView lang="en" />;
}
