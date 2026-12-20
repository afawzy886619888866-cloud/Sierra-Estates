/**
 * Who sent a WhatsApp message (2026-12-20).
 *
 * The failure: 55 of 56 units ingested in the week to 20 Dec had no
 * owner_phone and 56 no owner_name, because the ingest recorded the group JID
 * as the sender and never read the person out of the payload. These tests pin
 * the reader: a group is not a person, a phone has one spelling, and nothing is
 * invented when the payload says nothing.
 */
import {
  extractWhatsAppSender,
  normalizeWhatsAppPhone,
  senderDisplay,
} from '../lib/services/whatsapp-sender';

describe('normalizeWhatsAppPhone', () => {
  it('normalises every Egyptian spelling of one number to one value', () => {
    for (const spelling of [
      '01012345678',
      '1012345678',
      '201012345678',
      '+201012345678',
      '+20 101 234 5678',
      '00201012345678',
      '201012345678@c.us',
      '201012345678@s.whatsapp.net',
    ]) {
      expect(normalizeWhatsAppPhone(spelling)).toBe('+201012345678');
    }
  });

  it('never turns a group JID into a phone number', () => {
    expect(normalizeWhatsAppPhone('120363044918239011@g.us')).toBeNull();
  });

  it('refuses values that are not a phone', () => {
    expect(normalizeWhatsAppPhone('')).toBeNull();
    expect(normalizeWhatsAppPhone(null)).toBeNull();
    expect(normalizeWhatsAppPhone(undefined)).toBeNull();
    expect(normalizeWhatsAppPhone('12345')).toBeNull();
    expect(normalizeWhatsAppPhone('not a number')).toBeNull();
    expect(normalizeWhatsAppPhone('1234567890123456789')).toBeNull();
  });
});

describe('extractWhatsAppSender', () => {
  it('reads the sender and the group from a WhatsApp Cloud API delivery', () => {
    const sender = extractWhatsAppSender({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { chat_id: '120363044918239011@g.us' },
                contacts: [{ wa_id: '201012345678', profile: { name: 'Ahmed Broker' } }],
                messages: [{ from: '201012345678', id: 'wamid.HBgM0' }],
              },
            },
          ],
        },
      ],
    });

    expect(sender).toEqual({
      phone: '+201012345678',
      name: 'Ahmed Broker',
      groupJid: '120363044918239011@g.us',
      messageId: 'wamid.HBgM0',
    });
  });

  it('reads the participant, not the group, from a whatsapp-web.js group message', () => {
    const sender = extractWhatsAppSender({
      id: { _serialized: 'false_120363044918239011@g.us_ABC123' },
      from: '120363044918239011@g.us',
      author: '201012345678@c.us',
      notifyName: 'Ahmed Broker',
    });

    expect(sender.phone).toBe('+201012345678');
    expect(sender.name).toBe('Ahmed Broker');
    expect(sender.groupJid).toBe('120363044918239011@g.us');
    expect(sender.messageId).toBe('false_120363044918239011@g.us_ABC123');
  });

  it('records "unknown" instead of the group when the payload names no person', () => {
    const sender = extractWhatsAppSender({
      from: '120363044918239011@g.us',
      message: 'شقة للبيع',
    });

    expect(sender.phone).toBeNull();
    expect(sender.name).toBeNull();
    expect(sender.groupJid).toBe('120363044918239011@g.us');
    expect(senderDisplay(sender)).toBe('unknown sender in 120363044918239011@g.us');
  });

  it('reads the flat form the automations bridge posts', () => {
    const sender = extractWhatsAppSender({
      senderPhone: '01012345678',
      senderName: 'Mona',
      messageId: 'msg-1',
      message: 'villa for sale',
    });

    expect(sender.phone).toBe('+201012345678');
    expect(sender.name).toBe('Mona');
    expect(sender.messageId).toBe('msg-1');
    expect(senderDisplay(sender)).toBe('Mona · +201012345678');
  });

  it('does not accept a JID or a bare number as a name', () => {
    const sender = extractWhatsAppSender({
      senderPhone: '201012345678@c.us',
      senderName: '201012345678@c.us',
    });

    expect(sender.phone).toBe('+201012345678');
    expect(sender.name).toBeNull();
  });

  it('is deterministic: the same payload always reads the same way', () => {
    const payload = { from: '120363044918239011@g.us', author: '201012345678@c.us', notifyName: 'Ahmed' };
    expect(extractWhatsAppSender(payload)).toEqual(extractWhatsAppSender(payload));
  });

  it('survives a payload that is not an object', () => {
    expect(extractWhatsAppSender(null)).toEqual({
      phone: null,
      name: null,
      groupJid: null,
      messageId: null,
    });
  });
});
