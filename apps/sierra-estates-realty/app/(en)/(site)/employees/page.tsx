'use client';

import React from 'react';
import CareerPage from '../careers/CareerPage';
import '../../../site-styles/career.css';

/**
 * First-class landing route for /employees:
 * Dedicated careers & employee recruitment landing page gathering candidate
 * information, syncing with Google Sheets & Supabase, and providing instant confirmation.
 */
export default function EmployeesPage() {
  return <CareerPage />;
}
