import { NextRequest, NextResponse } from 'next/server';
import { insertRecord } from '@sierra-estates/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      propertyCode?: string;
      visitorName?: string;
      visitorPhone?: string;
      preferredDate?: string;
      preferredTime?: string;
    };

    const propertyCode = String(body.propertyCode || 'SE-UNIT').trim();
    const visitorName = String(body.visitorName || '').trim();
    const visitorPhone = String(body.visitorPhone || '').trim();
    const preferredDate = String(body.preferredDate || '').trim();
    const preferredTime = String(body.preferredTime || 'morning').trim();

    if (!visitorName || !visitorPhone || !preferredDate) {
      return NextResponse.json(
        { success: false, error: 'Name, phone, and preferred date are required.' },
        { status: 400 },
      );
    }

    const viewing = await insertRecord('viewings', {
      property_code: propertyCode,
      visitor_name: visitorName,
      visitor_phone: visitorPhone,
      preferred_date: preferredDate,
      preferred_time: preferredTime,
      status: 'requested',
    });

    const msg = `Viewing confirmation request for unit [${propertyCode}] on ${preferredDate} (${preferredTime}) by ${visitorName} (${visitorPhone}).`;
    const whatsappConfirmUrl = `https://wa.me/201092048333?text=${encodeURIComponent(msg)}`;
    const dateCompact = preferredDate.replace(/-/g, '');
    const calendarLink = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`Sierra Viewing · ${propertyCode}`)}&dates=${dateCompact}T090000Z/${dateCompact}T100000Z&details=${encodeURIComponent(msg)}`;

    return NextResponse.json({
      success: true,
      viewing,
      whatsappConfirmUrl,
      calendarLink,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Viewing scheduling error' },
      { status: 500 },
    );
  }
}
