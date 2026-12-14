import {
  buildClientMessage,
  buildOwnerIndex,
  buildWhatsAppUrl,
  classifyRequests,
  describeLooking,
  groupNameOf,
  isPlaceholderPhone,
  matchedCodes,
  originOf,
  normalizeOwnerKey,
  shortStaffName,
  toWhatsAppDigits,
  type ClientRequestRow,
  type StaffMember,
} from '../lib/morning/owner-match';

const staff: StaffMember[] = [
  { id: 'p-layla', email: 'layla@sierra-estates.net', name: 'Layla Mansour', role: 'agent' },
  { id: 'p-karim', email: 'karim@sierra-estates.net', name: 'Karim Fahmy', role: 'agent' },
];

function row(overrides: Partial<ClientRequestRow>): ClientRequestRow {
  return { id: 'r1', clientName: 'Aly mohamed', phoneNormalized: '+201100484916', ...overrides };
}

describe('normalizeOwnerKey', () => {
  it('is case and whitespace insensitive, and blank for non-strings', () => {
    expect(normalizeOwnerKey('  Layla   MANSOUR ')).toBe('layla mansour');
    expect(normalizeOwnerKey(null)).toBe('');
    expect(normalizeOwnerKey(undefined)).toBe('');
  });
});

describe('buildOwnerIndex', () => {
  it('indexes both the email and the full name of every staff member', () => {
    const index = buildOwnerIndex(staff);
    expect(index.get('layla@sierra-estates.net')).toBe('p-layla');
    expect(index.get('layla mansour')).toBe('p-layla');
    expect(index.get('karim@sierra-estates.net')).toBe('p-karim');
  });
});

describe('classifyRequests', () => {
  it('sorts rows into owned, unassigned and unknown-owner buckets without losing any', () => {
    const rows = [
      row({ id: 'a', assignedAgent: 'layla@sierra-estates.net' }),
      row({ id: 'b', assignedAgent: 'Layla Mansour' }),
      row({ id: 'c', assignedAgent: null }),
      row({ id: 'd', assignedAgent: '   ' }),
      row({ id: 'e', assignedAgent: 'Someone Else' }),
    ];

    const result = classifyRequests(rows, staff);

    expect(result.byMember.get('p-layla')?.map((r) => r.id)).toEqual(['a', 'b']);
    expect(result.unassigned.map((r) => r.id)).toEqual(['c', 'd']);
    expect(result.unknownOwners).toEqual([{ value: 'someone else', count: 1 }]);
    const total =
      [...result.byMember.values()].reduce((sum, list) => sum + list.length, 0) +
      result.unassigned.length +
      result.unknownOwners.reduce((sum, entry) => sum + entry.count, 0);
    expect(total).toBe(rows.length);
  });

  it('never matches a first name on its own', () => {
    const result = classifyRequests([row({ assignedAgent: 'layla' })], staff);
    expect(result.byMember.size).toBe(0);
    expect(result.unknownOwners).toEqual([{ value: 'layla', count: 1 }]);
  });
});

describe('matchedCodes', () => {
  it('reads the array shape the matcher stores', () => {
    expect(matchedCodes(['SE-RNT-A', 'SE-RNT-B'])).toEqual(['SE-RNT-A', 'SE-RNT-B']);
  });

  it('reads the comma string the sheet fallback writes, and drops blanks/duplicates', () => {
    expect(matchedCodes('SE-RNT-A, SE-RNT-B ;SE-RNT-A ,')).toEqual(['SE-RNT-A', 'SE-RNT-B']);
  });

  it('returns nothing for a request the matcher never ran on', () => {
    expect(matchedCodes(null)).toEqual([]);
    expect(matchedCodes([])).toEqual([]);
  });
});

describe('toWhatsAppDigits', () => {
  it('keeps an E.164 number as bare digits', () => {
    expect(toWhatsAppDigits('+201100484916')).toBe('201100484916');
  });

  it('upgrades a local Egyptian mobile instead of dialling it as a foreign number', () => {
    expect(toWhatsAppDigits('01100484916')).toBe('201100484916');
    expect(toWhatsAppDigits('0020 110 048 4916')).toBe('201100484916');
  });

  it('refuses anything that is not a dialable number', () => {
    expect(toWhatsAppDigits('')).toBeNull();
    expect(toWhatsAppDigits('n/a')).toBeNull();
    expect(toWhatsAppDigits('12345')).toBeNull();
    expect(toWhatsAppDigits(null)).toBeNull();
  });
});

describe('buildWhatsAppUrl', () => {
  it('opens wa.me with the number and the prefilled text', () => {
    const url = buildWhatsAppUrl('+201100484916', 'مرحبا');
    expect(url).toBe(`https://wa.me/201100484916?text=${encodeURIComponent('مرحبا')}`);
  });

  it('returns null when the request has no usable number', () => {
    expect(buildWhatsAppUrl('', 'x')).toBeNull();
  });
});

describe('buildClientMessage', () => {
  const base = { clientName: 'Aly mohamed', looking: 'Rent · Apartment · New Cairo', employeeName: 'Layla Mansour' };

  it('greets the client by first name and signs with the employee', () => {
    const text = buildClientMessage({ ...base, hasUnits: true });
    expect(text).toContain('السلام عليكم Aly');
    expect(text).toContain('معاك Layla Mansour');
    expect(text).toContain('New Cairo');
  });

  it('only claims units are ready when the matcher really stored some', () => {
    expect(buildClientMessage({ ...base, hasUnits: true })).toContain('وحدات مناسبة');
    expect(buildClientMessage({ ...base, hasUnits: false })).not.toContain('وحدات مناسبة');
  });

  it('carries no figures, prices or promises', () => {
    const text = buildClientMessage({ ...base, hasUnits: true });
    expect(text).not.toMatch(/\d/);
    expect(text).not.toContain('جنيه');
    expect(text).not.toContain('سعر');
  });

  it('still writes a usable message when the request has no name or subject', () => {
    const text = buildClientMessage({ clientName: null, looking: '', employeeName: null, hasUnits: false });
    expect(text).toBe('السلام عليكم، معاك سييرا إستيتس. وصلنا طلبك. تحب نتكلم في التفاصيل؟');
  });
});

describe('shortStaffName', () => {
  it('drops a title after an em dash', () => {
    expect(shortStaffName('Ahmed Fawzy — Owner & CEO')).toBe('Ahmed Fawzy');
    // A hyphen belongs to the name, so it is not a title separator.
    expect(shortStaffName('Farida Al-Sayed')).toBe('Farida Al-Sayed');
  });
});

describe('describeLooking', () => {
  it('joins only the parts the request actually carries', () => {
    expect(describeLooking(row({ transactionType: 'Rent', propertyType: 'Apartment', compoundZone: 'New Cairo' }))).toBe(
      'Rent · Apartment · New Cairo',
    );
    expect(describeLooking(row({ transactionType: 'Rent', propertyType: null, compoundZone: null }))).toBe('Rent');
    expect(describeLooking(row({}))).toBe('');
  });
});

describe('isPlaceholderPhone', () => {
  it('rejects the harvested placeholder number that has no owner', () => {
    expect(isPlaceholderPhone('+201000000000')).toBe(true);
    expect(isPlaceholderPhone('201000000000')).toBe(true);
  });

  it('accepts a real Egyptian mobile', () => {
    expect(isPlaceholderPhone('+201100484916')).toBe(false);
    expect(isPlaceholderPhone('+201000983559')).toBe(false);
  });

  it('produces no WhatsApp link for a placeholder', () => {
    expect(buildWhatsAppUrl('+201000000000', 'مرحبا')).toBeNull();
  });
});

describe('originOf', () => {
  it('reads the source column that already exists', () => {
    expect(originOf('website_request')).toBe('website');
    expect(originOf('website_inquiry')).toBe('website');
    expect(originOf('whatsapp_group:Urgent request ')).toBe('whatsapp_group');
    expect(originOf('master_excel_import')).toBe('excel_import');
    expect(originOf(null)).toBe('other');
    expect(originOf('something_new')).toBe('other');
  });

  it('keeps the broker group name for the tooltip', () => {
    expect(groupNameOf('whatsapp_group:RENT ONLY')).toBe('RENT ONLY');
    expect(groupNameOf('website_request')).toBeNull();
  });
});
