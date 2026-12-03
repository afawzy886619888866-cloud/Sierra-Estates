'use client';

import React from 'react';
import AddListingForm from './AddListingForm';

export default function PublicAddListingForm() {
  return <AddListingForm isAdmin={false} />;
}
