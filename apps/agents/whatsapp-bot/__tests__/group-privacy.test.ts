import {
  isGroupMessage,
  extractPhoneNumbers,
  enforceGroupReplyPrivacy,
} from '../group-privacy';

describe('group-privacy guard', () => {
  it('identifies group messages and leaves direct messages untouched', () => {
    expect(isGroupMessage({ from: '120363041112223334@g.us' })).toBe(true);
    expect(isGroupMessage({ from: '120363041112223334' })).toBe(true);
    expect(isGroupMessage({ from: '201012345678@c.us', groupName: 'New Cairo Brokers' })).toBe(true);
    expect(isGroupMessage({ from: '201012345678@c.us', groupName: 'Direct Message' })).toBe(false);
    expect(isGroupMessage({ from: '201012345678@c.us' })).toBe(false);
  });

  it('extracts Egyptian and international phone numbers without matching unit codes or prices', () => {
    const sample = 'شقة كود SE-1042 السعر 5,500,000 جنيه. المالك: +20 100 123 4567 أو 01123456789 (كود بديل PROP-9988).';
    const phones = extractPhoneNumbers(sample);
    expect(phones).toEqual(['+20 100 123 4567', '01123456789']);
  });

  it('redacts phone numbers from group replies and preserves unit code and details', () => {
    const reply = 'متاحة الآن وحدة في Mivida كود SE-1042 مساحة 180 م بسعر 12,000,000 ج.م. للتواصل مع المالك: +201009998877';
    const result = enforceGroupReplyPrivacy(reply, {
      from: '120363041112223334@g.us',
      groupName: 'Fifth Settlement Brokers',
    });

    expect(result.redactedPhones).toEqual(['+201009998877']);
    expect(result.publicReply).toContain('SE-1042');
    expect(result.publicReply).toContain('Mivida');
    expect(result.publicReply).toContain('12,000,000');
    expect(result.publicReply).not.toContain('201009998877');
    expect(result.publicReply).not.toContain('01009998877');
    expect(result.privateForwardText).toContain('Fifth Settlement Brokers');
    expect(result.privateForwardText).toContain('SE-1042');
    expect(result.privateForwardText).toContain('+201009998877');
  });

  it('does not redact direct messages', () => {
    const reply = 'تواصل معنا على 01009998877 بخصوص SE-1042';
    const result = enforceGroupReplyPrivacy(reply, {
      from: '201012345678@c.us',
      groupName: 'Direct Message',
    });
    expect(result.redactedPhones).toEqual([]);
    expect(result.publicReply).toBe(reply);
    expect(result.privateForwardText).toBeNull();
  });
});
