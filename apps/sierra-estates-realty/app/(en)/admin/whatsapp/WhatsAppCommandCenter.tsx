'use client';
import NotAvailable from '@/components/admin/NotAvailable';
import { SiteConfig } from '@/lib/config';
/* cspell:disable */

/**
 * SIERRA ESTATES — WHATSAPP COMMAND CENTER
 * Standalone admin console at /admin/whatsapp — ITQANE PC Diagnostic layout
 * (deep navy canvas, gold-gradient panels, sidebar rail, vertical status
 * cards, footer status bar, EN/FR/AR switcher).
 *
 * Data surfaces:
 *   GET  /api/admin/whatsapp/outbox        → gateway status, queue stats, jobs
 *   GET  /api/admin/whatsapp/qr?line=N     → live pairing QR for one line
 *   GET  /api/admin/whatsapp/qr?target=…   → /pair portal info + link QR
 *   POST /api/admin/whatsapp/direct-send   → instant dispatch via gateway
 *   POST /api/admin/whatsapp/schedule      → queued / scheduled dispatch
 *   POST /api/admin/whatsapp/outbox        → drain / retry / cancel / restart
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import '../itqane-console.css';
import { CONSOLE_NAV } from '../../../../components/admin/console-nav';
import { DEFAULT_OPENWA_SESSIONS, getLineRole, type WhatsAppLineRole } from '../../../../lib/openwa-config';
import WhatsAppOpsDeck from './WhatsAppOpsDeck';

type Lang = 'en' | 'fr' | 'ar';

/* ─────────────────────────────────────────────────────────────────────────
   i18n — EN · FR · AR (the reference app ships the same three switches)
   ───────────────────────────────────────────────────────────────────────── */
const DICT = {
  en: {
    brandSub: 'WhatsApp Operations',
    tagline: 'Send › Track › Deliver',
    taglineSub: 'Your lines, our priority',
    check: 'Check Gateway',
    lastCheck: 'Last check',
    never: 'never',
    // sidebar
    navOverview: 'Overview',
    navLines: 'SIM Lines',
    navPairing: 'QR Pairing',
    navComposer: 'Message Composer',
    navOutbox: 'Outbox & Queue',
    navDailyReport: 'Daily Outreach Report',
    navLiveScreen: 'Live Screen Monitor',
    navColdOutreach: 'Cold Outreach Queue',
    navCrm: 'CRM Pipeline',
    navInventory: 'Properties Inventory',
    navBots: 'AI Agents Workflow',
    navApps: 'Applications',
    navBackAdmin: 'Back to Admin',
    navSectionConsole: 'Console',
    navSectionOps: 'Operations',
    navSectionSwitch: 'Switch',
    sideQrCap: 'Scan to open the mobile pairing portal',
    sideQrOffline: 'Gateway offline — QR unavailable',
    sidePhone: `${SiteConfig.contact.whatsappDisplay}`,
    // status cards
    cardActive: 'Active Lines',
    cardQueued: 'Queued',
    cardSentToday: 'Sent Today',
    cardFailed: 'Failed',
    ofEight: (n: number, total: number) => `${n} / ${total}`,
    ok: 'OK',
    offline: 'OFFLINE',
    none: 'none',
    // gateway info
    gwTitle: 'Gateway Information',
    gwEndpoint: 'Endpoint',
    gwTunnel: 'Tunnel',
    gwProvider: 'Provider',
    gwLines: 'Lines ready',
    gwBridge: 'App bridge',
    gwPrimary: 'Primary line',
    gwLastActive: 'Last activity',
    gwCairo: 'Cairo time',
    gwNoTunnel: 'no tunnel',
    gwChartTitle: 'Send activity',
    gwChartSub: 'last 15 min · one point per probe',
    gwChartIdle: 'idle — no messages dispatched in the window',
    linesGauge: 'Line health',
    linesGaugeSub: (n: number, total: number) => `${n} of ${total} lines READY`,
    osName: (total: number) => `${total}-Line Gateway`,
    osOk: 'System OK',
    osSub: 'All paired lines are running normally',
    osDown: 'Gateway Offline',
    osDownSub: 'Runs on your PC: start start-openwa-4lines.bat, then run a cloudflared tunnel for port 2785 and set WHATSAPP_API_URL',
    // line wall
    linesTitle: 'SIM Lines — Live Wall',
    linesMeta: (ids: string[]) => ids.join(' … '),
    lineReady: 'READY',
    lineAwait: 'SCAN QR',
    lineStarting: 'STARTING',
    lineError: 'ERROR',
    lineUnknown: 'UNKNOWN',
    noPhone: 'not paired',
    sent: (n: number) => `${n} sent`,
    engineOn: 'engine on',
    engineOff: 'engine off',
    btnPair: 'Pair',
    btnRestart: 'Restart',
    btnLogout: 'Logout',
    roleVip: 'VIP',
    roleClients: 'CLIENTS 011',
    roleOwners: 'OWNERS / SCRAPE',
    logoutConfirm: (l: string) => `Log out ${l}? You will need to scan a new QR code to reconnect.`,
    tLoggedOut: (l: string) => `${l} signed out`,
    // pairing panel
    pairTitle: 'QR Pairing',
    pairSelectLine: 'Select a line to pair',
    pairHint: 'Open WhatsApp on the phone → Linked Devices → Link a Device → scan this code. The QR refreshes automatically every few seconds.',
    pairWaiting: 'Waiting for the gateway to produce a QR code…',
    pairReadyLine: 'This line is already paired',
    pairPhone: (p: string) => `Paired as ${p}`,
    openPortal: 'Open mobile portal',
    // composer
    compTitle: 'Message Composer',
    compInstant: 'Instant',
    compScheduled: 'Scheduled',
    compLine: 'Dispatch line',
    compAuto: 'Auto (010 owners only)',
    compRecipients: 'Recipients',
    compRecHint: `One phone per line — commas or newlines. Names optional: ${SiteConfig.contact.whatsapp}, Ahmed`,
    compBody: 'Message',
    compBodyHint: '{{name}} is replaced with each recipient name.',
    compWhen: 'Send at',
    compSend: 'Send Now',
    compQueue: 'Queue Message',
    compGroupGuard: 'Group numbers are blocked automatically (safety guard).',
    // outbox
    outTitle: 'Outbox & Queue',
    outMeta: 'latest jobs',
    outJob: 'Job',
    outTo: 'To',
    outStatus: 'Status',
    outPurpose: 'Purpose',
    outWhen: 'Scheduled',
    outEmpty: 'Queue is empty — nothing pending.',
    outDrain: 'Drain Now',
    outRetry: 'Retry Selected',
    outCancel: 'Cancel Selected',
    outApproval: 'Approval',
    outApprove: 'Approve exact message',
    outAwaitingApproval: 'Approval required',
    outUnsupportedApproval: 'Unsupported payload',
    outApproved: 'Exact message approved and released.',
    outApproveConfirm: (to: string, message: string) => `Approve this exact message to ${to}?\n\n${message}`,
    outSelected: (n: number) => `${n} selected`,
    outAge: 'Age',
    outAgeAll: 'All',
    outAge24: '24h',
    outAge48: '48h',
    outAge7: '7d',
    outSelectVisible: 'Select visible',
    outApproveSelected: 'Approve selected',
    outNothingToApprove: 'Nothing in the selection can be approved.',
    outApproveBatchConfirm: (n: number) => `Approve ${n} exact message(s)? Each one is released with the text shown in its row.`,
    outApproveBatchDone: (n: number) => `${n} message(s) approved and released.`,
    outApproveBatchPartial: (ok: number, bad: number) => `${ok} approved, ${bad} failed.`,
    // cold outreach queue
    coldTitle: 'Cold Outreach Queue — Unverified Apartment Owners',
    coldMeta: 'Staged Owner Outreach & Approval Gate',
    coldEmpty: 'No unverified owners pending approval in the cold queue.',
    coldApproveBtn: '1-Click Approve Next 30 Messages',
    coldApproving: 'Releasing 30 Messages…',
    coldApprovedToast: 'Batch approved! 30 messages released to paced outreach queue.',
    coldDoctrine: `240 msgs/day · 30 msgs/2h (12:00–20:00 Cairo) · 45–55s typing delay · VIP (${SiteConfig.contact.whatsappLocal}) & 011 clients excluded`,
    coldTo: 'Recipient',
    coldCompound: 'Compound',
    coldDeal: 'Deal',
    coldMessage: 'Generated Message',
    coldGate: 'Gate Status',
    coldPendingBadge: 'Pending Approval',
    coldApprovedBadge: 'Approved & Released',
    // contact
    contactTitle: 'Contact us',
    contactNote: 'Tap the logo to open the Sierra Estates portal',
    contactBtn: 'Chat on WhatsApp',
    // footer
    footVer: 'Sierra Estates WhatsApp Control v1.0.0',
    footB1: 'Live status',
    footB2: (total: number) => `${total} SIM lines`,
    footB3: 'Direct dispatch',
    footB4: 'Admin-guarded',
    // toasts
    tSent: (n: number, f: number) => `Dispatched ${n} message(s)${f ? `, ${f} failed` : ''}`,
    tQueued: (n: number) => `Queued ${n} message(s)`,
    tDrained: (s: string) => `Queue drained — ${s}`,
    tRestarted: (l: string) => `Restart triggered for ${l}`,
    tRetried: (n: number) => `Requeued ${n} job(s)`,
    tCancelled: (n: number) => `Cancelled ${n} job(s)`,
    tError: 'Request failed — see console',
    tGatewayDown: 'Gateway unreachable — is the local worker running?',
  },
  fr: {
    brandSub: 'Opérations WhatsApp',
    tagline: 'Envoyer › Suivre › Livrer',
    taglineSub: 'Vos lignes, notre priorité',
    check: 'Vérifier la passerelle',
    lastCheck: 'Dernière vérif.',
    never: 'jamais',
    navOverview: 'Vue générale',
    navLines: 'Lignes SIM',
    navPairing: 'Appairage QR',
    navComposer: 'Composeur',
    navOutbox: 'Boîte d’envoi',
    navDailyReport: 'Rapport quotidien',
    navLiveScreen: 'Écran en direct',
    navColdOutreach: 'File prospection froide',
    navCrm: 'Pipeline CRM',
    navInventory: 'Inventaire',
    navBots: 'Agents IA',
    navApps: 'Applications',
    navBackAdmin: 'Retour à l’admin',
    navSectionConsole: 'Console',
    navSectionOps: 'Opérations',
    navSectionSwitch: 'Navigation',
    sideQrCap: 'Scannez pour ouvrir le portail mobile d’appairage',
    sideQrOffline: 'Passerelle hors ligne — QR indisponible',
    sidePhone: `${SiteConfig.contact.whatsappDisplay}`,
    cardActive: 'Lignes actives',
    cardQueued: 'En file',
    cardSentToday: 'Envoyés aujourd’hui',
    cardFailed: 'Échecs',
    ofEight: (n: number, total: number) => `${n} / ${total}`,
    ok: 'OK',
    offline: 'HORS LIGNE',
    none: 'aucun',
    gwTitle: 'Informations passerelle',
    gwEndpoint: 'Point d’accès',
    gwTunnel: 'Tunnel',
    gwProvider: 'Fournisseur',
    gwLines: 'Lignes prêtes',
    gwBridge: 'Pont applicatif',
    gwPrimary: 'Ligne principale',
    gwLastActive: 'Dernière activité',
    gwCairo: 'Heure du Caire',
    gwNoTunnel: 'pas de tunnel',
    gwChartTitle: 'Activité d’envoi',
    gwChartSub: '15 dernières min · un point par sonde',
    gwChartIdle: 'inactif — aucun message envoyé dans la fenêtre',
    linesGauge: 'Santé des lignes',
    linesGaugeSub: (n: number, total: number) => `${n} lignes sur ${total} PRÊTES`,
    osName: (total: number) => `Passerelle ${total} lignes`,
    osOk: 'Système OK',
    osSub: 'Toutes les lignes appairées fonctionnent normalement',
    osDown: 'Passerelle hors ligne',
    osDownSub: 'Sur votre PC : lancez start-openwa-4lines.bat, puis un tunnel cloudflared pour le port 2785 et définissez WHATSAPP_API_URL',
    linesTitle: 'Lignes SIM — Mur en direct',
    linesMeta: (ids: string[]) => ids.join(' … '),
    lineReady: 'PRÊTE',
    lineAwait: 'SCANNER QR',
    lineStarting: 'DÉMARRAGE',
    lineError: 'ERREUR',
    lineUnknown: 'INCONNU',
    noPhone: 'non appairée',
    sent: (n: number) => `${n} envoyés`,
    engineOn: 'moteur actif',
    engineOff: 'moteur inactif',
    btnPair: 'Appairer',
    btnRestart: 'Redémarrer',
    btnLogout: 'Déconnecter',
    roleVip: 'VIP',
    roleClients: 'CLIENTS 011',
    roleOwners: 'PROPRIOS / SCRAPE',
    logoutConfirm: (l: string) => `Déconnecter ${l} ? Un nouveau QR sera requis pour reconnecter.`,
    tLoggedOut: (l: string) => `${l} déconnectée`,
    pairTitle: 'Appairage QR',
    pairSelectLine: 'Choisissez une ligne à appairer',
    pairHint: 'Sur le téléphone : WhatsApp › Appareils connectés › Connecter un appareil, puis scannez ce code. Le QR se renouvelle automatiquement.',
    pairWaiting: 'En attente d’un QR de la passerelle…',
    pairReadyLine: 'Cette ligne est déjà appairée',
    pairPhone: (p: string) => `Appairée sous ${p}`,
    openPortal: 'Ouvrir le portail mobile',
    compTitle: 'Composeur de messages',
    compInstant: 'Immédiat',
    compScheduled: 'Programmé',
    compLine: 'Ligne d’envoi',
    compAuto: 'Auto (lignes 010 propriétaires)',
    compRecipients: 'Destinataires',
    compRecHint: `Un numéro par ligne — virgules ou retours. Nom optionnel : ${SiteConfig.contact.whatsapp}, Ahmed`,
    compBody: 'Message',
    compBodyHint: '{{name}} est remplacé par le nom de chaque destinataire.',
    compWhen: 'Envoyer à',
    compSend: 'Envoyer',
    compQueue: 'Mettre en file',
    compGroupGuard: 'Les numéros de groupes sont bloqués automatiquement (garde-fou).',
    outTitle: 'Boîte d’envoi & file',
    outMeta: 'derniers messages',
    outJob: 'Message',
    outTo: 'Destinataire',
    outStatus: 'Statut',
    outPurpose: 'Objet',
    outWhen: 'Programmé',
    outEmpty: 'File vide — rien en attente.',
    outDrain: 'Vider la file',
    outRetry: 'Relancer la sélection',
    outCancel: 'Annuler la sélection',
    outApproval: 'Approbation',
    outApprove: 'Approuver ce message exact',
    outAwaitingApproval: 'Approbation requise',
    outUnsupportedApproval: 'Contenu non pris en charge',
    outApproved: 'Message exact approuvé et libéré.',
    outApproveConfirm: (to: string, message: string) => `Approuver ce message exact pour ${to} ?\n\n${message}`,
    outSelected: (n: number) => `${n} sélectionné(s)`,
    outAge: 'Âge',
    outAgeAll: 'Tout',
    outAge24: '24 h',
    outAge48: '48 h',
    outAge7: '7 j',
    outSelectVisible: 'Tout sélectionner',
    outApproveSelected: 'Approuver la sélection',
    outNothingToApprove: 'Rien dans la sélection ne peut être approuvé.',
    outApproveBatchConfirm: (n: number) => `Approuver ${n} message(s) exact(s) ? Chacun est libéré avec le texte affiché.`,
    outApproveBatchDone: (n: number) => `${n} message(s) approuvé(s) et libéré(s).`,
    outApproveBatchPartial: (ok: number, bad: number) => `${ok} approuvé(s), ${bad} en échec.`,
    contactTitle: 'Contactez-nous',
    contactNote: 'Touchez le logo pour ouvrir le portail Sierra Estates',
    contactBtn: 'Discuter sur WhatsApp',
    footVer: 'Sierra Estates Contrôle WhatsApp v1.0.0',
    footB1: 'État en direct',
    footB2: (total: number) => `${total} lignes SIM`,
    footB3: 'Envoi direct',
    footB4: 'Accès admin protégé',
    tSent: (n: number, f: number) => `${n} message(s) envoyé(s)${f ? `, ${f} en échec` : ''}`,
    tQueued: (n: number) => `${n} message(s) en file`,
    tDrained: (s: string) => `File vidée — ${s}`,
    tRestarted: (l: string) => `Redémarrage lancé pour ${l}`,
    tRetried: (n: number) => `${n} message(s) remis en file`,
    tCancelled: (n: number) => `${n} message(s) annulé(s)`,
    tError: 'Échec de la requête — voir la console',
    tGatewayDown: 'Passerelle injoignable — le worker local tourne-t-il ?',
  },
  ar: {
    brandSub: 'عمليات الواتساب',
    tagline: 'إرسال › تتبع › تسليم',
    taglineSub: 'خطوطك أولويتنا',
    check: 'فحص البوابة',
    lastCheck: 'آخر فحص',
    never: 'أبدًا',
    navOverview: 'النظرة العامة',
    navLines: 'خطوط الشريحة',
    navPairing: 'ربط QR',
    navComposer: 'محرر الرسائل',
    navOutbox: 'الصادر والطابور',
    navDailyReport: 'تقرير التواصل اليومي',
    navLiveScreen: 'شاشة الواتساب الحية',
    navColdOutreach: 'طابور التواصل البارد',
    navCrm: 'إدارة العملاء CRM',
    navInventory: 'مخزون العقارات',
    navBots: 'سير عمل وكلاء الذكاء الاصطناعي',
    navApps: 'التطبيقات',
    navBackAdmin: 'العودة للإدارة',
    navSectionConsole: 'الوحدة',
    navSectionOps: 'العمليات',
    navSectionSwitch: 'تنقّل',
    sideQrCap: 'امسح الكود لفتح بوابة الربط على الموبايل',
    sideQrOffline: 'البوابة غير متصلة — الكود غير متاح',
    sidePhone: `${SiteConfig.contact.whatsappDisplay}`,
    cardActive: 'الخطوط النشطة',
    cardQueued: 'في الطابور',
    cardSentToday: 'أُرسلت اليوم',
    cardFailed: 'فشلت',
    ofEight: (n: number, total: number) => `${n} / ${total}`,
    ok: 'سليم',
    offline: 'غير متصل',
    none: 'لا شيء',
    gwTitle: 'بيانات البوابة',
    gwEndpoint: 'العنوان',
    gwTunnel: 'النفق',
    gwProvider: 'المزوّد',
    gwLines: 'خطوط جاهزة',
    gwBridge: 'جسر التطبيق',
    gwPrimary: 'الخط الرئيسي',
    gwLastActive: 'آخر نشاط',
    gwCairo: 'توقيت القاهرة',
    gwNoTunnel: 'لا نفق',
    gwChartTitle: 'نشاط الإرسال',
    gwChartSub: 'آخر ١٥ دقيقة · نقطة لكل فحص',
    gwChartIdle: 'خامل — لا رسائل مُرسلة خلال النافذة',
    linesGauge: 'صحة الخطوط',
    linesGaugeSub: (n: number, total: number) => `${n} من ${total} خطوط جاهزة`,
    osName: (total: number) => `بوابة ${total} خطوط`,
    osOk: 'النظام سليم',
    osSub: 'جميع الخطوط المرتبطة تعمل بشكل طبيعي',
    osDown: 'البوابة غير متصلة',
    osDownSub: 'تعمل على جهازك: شغّل start-openwa-4lines.bat ثم نفق cloudflared للمنفذ 2785 واضبط WHATSAPP_API_URL',
    linesTitle: 'خطوط الشريحة — الجدار الحي',
    linesMeta: (ids: string[]) => ids.join(' … '),
    lineReady: 'جاهز',
    lineAwait: 'امسح QR',
    lineStarting: 'يبدأ',
    lineError: 'خطأ',
    lineUnknown: 'مجهول',
    noPhone: 'غير مرتبط',
    sent: (n: number) => `${n} مرسلة`,
    engineOn: 'المحرك يعمل',
    engineOff: 'المحرك متوقف',
    btnPair: 'ربط',
    btnRestart: 'إعادة تشغيل',
    btnLogout: 'خروج',
    roleVip: 'مميز VIP',
    roleClients: 'عملاء 011',
    roleOwners: 'ملاك / سكراب',
    logoutConfirm: (l: string) => `متأكد من تسجيل خروج الخط ${l}؟ ستحتاج لمسح كود QR جديد لإعادة الربط.`,
    tLoggedOut: (l: string) => `تم تسجيل خروج ${l}`,
    pairTitle: 'ربط QR',
    pairSelectLine: 'اختر خطًا للربط',
    pairHint: 'على الهاتف: واتساب › الأجهزة المرتبطة › ربط جهاز، ثم امسح هذا الكود. يتجدد الكود تلقائيًا كل ثوانٍ.',
    pairWaiting: 'بانتظار صدور كود QR من البوابة…',
    pairReadyLine: 'هذا الخط مرتبط بالفعل',
    pairPhone: (p: string) => `مرتبط بالرقم ${p}`,
    openPortal: 'افتح بوابة الموبايل',
    compTitle: 'محرر الرسائل',
    compInstant: 'فوري',
    compScheduled: 'مجدول',
    compLine: 'خط الإرسال',
    compAuto: 'تلقائي (خطوط 010 للملاك فقط)',
    compRecipients: 'المستلمون',
    compRecHint: `رقم واحد في كل سطر — فواصل أو أسطر. الاسم اختياري: ${SiteConfig.contact.whatsapp}, أحمد`,
    compBody: 'نص الرسالة',
    compBodyHint: 'يُستبدل {{name}} باسم كل مستلم.',
    compWhen: 'وقت الإرسال',
    compSend: 'أرسل الآن',
    compQueue: 'ضع في الطابور',
    compGroupGuard: 'أرقام المجموعات محجوبة تلقائيًا (حارس السلامة).',
    outTitle: 'الصادر والطابور',
    outMeta: 'أحدث الرسائل',
    outJob: 'الرسالة',
    outTo: 'إلى',
    outStatus: 'الحالة',
    outPurpose: 'الغرض',
    outWhen: 'الموعد',
    outEmpty: 'الطابور فارغ — لا شيء معلّق.',
    outDrain: 'نفّذ الطابور',
    outRetry: 'أعد المحدد',
    outCancel: 'ألغِ المحدد',
    outApproval: 'الموافقة',
    outApprove: 'وافق على هذه الرسالة بالنص الظاهر',
    outAwaitingApproval: 'تتطلب موافقة',
    outUnsupportedApproval: 'محتوى غير مدعوم',
    outApproved: 'تمت الموافقة على الرسالة وإتاحتها للإرسال.',
    outApproveConfirm: (to: string, message: string) => `هل توافق على إرسال هذه الرسالة كما هي إلى ${to}؟\n\n${message}`,
    outSelected: (n: number) => `${n} محدد`,
    outAge: 'العمر',
    outAgeAll: 'الكل',
    outAge24: '٢٤ ساعة',
    outAge48: '٤٨ ساعة',
    outAge7: '٧ أيام',
    outSelectVisible: 'تحديد الظاهر',
    outApproveSelected: 'اعتماد المحدد',
    outNothingToApprove: 'لا شيء في التحديد قابل للاعتماد.',
    outApproveBatchConfirm: (n: number) => `اعتماد ${n} رسالة بالنص الظاهر؟ كل واحدة تُتاح بالإرسال بنصها المعروض.`,
    outApproveBatchDone: (n: number) => `تم اعتماد ${n} رسالة وإتاحتها.`,
    outApproveBatchPartial: (ok: number, bad: number) => `تم اعتماد ${ok} وفشل ${bad}.`,
    contactTitle: 'تواصل معنا',
    contactNote: 'اضغط الشعار لفتح بوابة سييرا إستيتس',
    contactBtn: 'تحدث عبر واتساب',
    footVer: 'سييرا إستيتس تحكم الواتساب v1.0.0',
    footB1: 'حالة حية',
    footB2: (total: number) => `${total} خطوط شريحة`,
    footB3: 'إرسال مباشر',
    footB4: 'محمي بصلاحيات الإدارة',
    tSent: (n: number, f: number) => `تم إرسال ${n} رسالة${f ? ` وفشل ${f}` : ''}`,
    tQueued: (n: number) => `أُضيفت ${n} رسالة إلى الطابور`,
    tDrained: (s: string) => `تم تنفيذ الطابور — ${s}`,
    tRestarted: (l: string) => `بدأت إعادة تشغيل ${l}`,
    tRetried: (n: number) => `أُعيد ${n} رسالة إلى الطابور`,
    tCancelled: (n: number) => `أُلغيت ${n} رسالة`,
    tError: 'فشل الطلب — راجع السجل',
    tGatewayDown: 'البوابة غير قابلة للوصول — هل العامل المحلي يعمل؟',
  },
} as const;

/* ─────────────────────────────────────────────────────────────────────────
   types mirroring the admin API contracts
   ───────────────────────────────────────────────────────────────────────── */
interface GatewaySession {
  id: string;
  name: string;
  status: string;
  phone?: string | null;
  pushName?: string | null;
  lastActive?: string | null;
  engineLoaded?: boolean;
  totalSent?: number;
  sentCountToday?: number;
  hasQr?: boolean;
  error?: string | null;
  role?: WhatsAppLineRole;
}

interface GatewayInfo {
  reachable: boolean;
  endpoint?: string;
  tunnelUrl?: string | null;
  status?: string;
  phone?: string;
  pushName?: string;
  lastActive?: string;
  engineLoaded?: boolean;
  sessions?: GatewaySession[];
  activeSessions?: number;
  totalSessions?: number;
  harvester?: {
    messagesProcessed?: number;
    unitsHarvested?: number;
    activeBrokersCount?: number;
    compoundsTrackedCount?: number;
    lastHarvestTime?: string | null;
  } | null;
  error?: string;
}

interface OutboxStats {
  queued: number;
  sending: number;
  sent: number;
  failed: number;
  sentToday: number;
}

interface QueueJob {
  id: string;
  recipientPhone?: string;
  messageBody?: string;
  messageType?: string;
  mediaUrl?: string | null;
  toPhone?: string;
  body?: string;
  status?: string;
  purpose?: string;
  scheduledFor?: string | null;
  createdAt?: string;
  sentAt?: string | null;
  errorMessage?: string | null;
  approvalState?: 'approved' | 'pending' | 'unsupported';
  approvalPreviewBody?: string;
  approvalPreviewFingerprint?: string | null;
  approvedBy?: string;
  approvedByEmail?: string | null;
  approvedAt?: string | null;
}

// 4 physical SIM lines by default; the live pool comes from OPENWA_SESSION_IDS
// via the outbox API (configuredSessions).
const DEFAULT_LINE_IDS: string[] = [...DEFAULT_OPENWA_SESSIONS];

/* Send-activity waveform window: 60 probes ≈ 15 min at the 15 s poll cadence. */
const ACTIVITY_WINDOW = 60;
const LANGS: { key: Lang; label: string; flag: string }[] = [
  { key: 'en', label: 'English', flag: '🇬🇧' },
  { key: 'fr', label: 'Français', flag: '🇫🇷' },
  { key: 'ar', label: 'العربية', flag: '🇸🇦' },
];

type Section = 'overview' | 'lines' | 'pairing' | 'composer' | 'outbox' | 'dailyreport' | 'livescreen';

/* ─────────────────────────────────────────────────────────────────────────
   helpers
   ───────────────────────────────────────────────────────────────────────── */
function fmtPhone(raw?: string | null): string {
  const d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('20') && d.length === 12) return `+${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 8)} ${d.slice(8)}`;
  if (d.length >= 10) return `+${d}`;
  return d;
}

/* Reference-style circular gauge (the ITQANE battery widget): SVG ring
   filled to pct with a big center number and a small label underneath. */
function LineHealthGauge({ pct, center, label }: { pct: number; center: string; label: string }) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const color = clamped >= 75 ? 'var(--iq-ok)' : clamped >= 25 ? 'var(--iq-warn)' : 'var(--iq-danger)';
  const R = 26;
  const C = 2 * Math.PI * R;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        direction: 'ltr',
        padding: '4px 10px',
        borderRadius: 10,
        background: 'rgba(227, 195, 125, 0.06)',
        border: '1px solid rgba(227, 195, 125, 0.2)',
      }}
      title={label}
    >
      <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden>
        <circle cx="32" cy="32" r={R} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="6" />
        <circle
          cx="32"
          cy="32"
          r={R}
          fill="none"
          stroke={color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${(C * clamped) / 100} ${C}`}
          transform="rotate(-90 32 32)"
          style={{ transition: 'stroke-dasharray 0.6s ease, stroke 0.6s ease' }}
        />
        <text x="32" y="31" textAnchor="middle" fontSize="13" fontWeight="700" fill="var(--iq-text)">
          {center}
        </text>
        <text x="32" y="43" textAnchor="middle" fontSize="7.5" fill="var(--iq-dim)">
          {clamped}%
        </text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--iq-dim)', textTransform: 'uppercase' }}>
          {label}
        </span>
        <span style={{ fontSize: 11, fontFamily: 'var(--iq-font-mono)', color: 'var(--iq-text)' }}>{clamped}%</span>
      </div>
    </div>
  );
}

function statusKeyOf(s?: string): 'ready' | 'await' | 'starting' | 'error' | 'unknown' {
  switch (String(s || '')) {
    case 'ready': return 'ready';
    case 'scan_qr': return 'await';
    case 'starting': return 'starting';
    case 'error': return 'error';
    default: return 'unknown';
  }
}

/* ─────────────────────────────────────────────────────────────────────────
   component
   ───────────────────────────────────────────────────────────────────────── */
export default function WhatsAppCommandCenter() {
  const [lang, setLang] = useState<Lang>('en');
  const [section, setSection] = useState<Section>('overview');

  const [gateway, setGateway] = useState<GatewayInfo | null>(null);
  const [lineIds, setLineIds] = useState<string[]>(DEFAULT_LINE_IDS);
  const [stats, setStats] = useState<OutboxStats | null>(null);
  const [jobs, setJobs] = useState<QueueJob[]>([]);
  const [provider, setProvider] = useState('openwa_multisession');
  const [lastCheck, setLastCheck] = useState<string>('');
  const [checking, setChecking] = useState(false);
  const [clock, setClock] = useState('--:--');

  const [pairLine, setPairLine] = useState<string>('line-1');
  const [pairQr, setPairQr] = useState<string | null>(null);
  const [pairStatus, setPairStatus] = useState<string>('unknown');
  const [pairPhone, setPairPhone] = useState<string | null>(null);

  const [pairUrl, setPairUrl] = useState<string | null>(null);
  const [pairLinkTs, setPairLinkTs] = useState<number>(0);

  const [mode, setMode] = useState<'instant' | 'scheduled'>('instant');
  const [sendLine, setSendLine] = useState('auto');
  const [recipients, setRecipients] = useState('');
  const [body, setBody] = useState('');
  const [scheduledFor, setScheduledFor] = useState('');
  const [sending, setSending] = useState(false);

  const [selectedJobs, setSelectedJobs] = useState<string[]>([]);
  /* Age filter for the outbox. The queue carries weeks of stale jobs, so an
     approver needs to see one slice at a time instead of the whole backlog. */
  const [outAge, setOutAge] = useState<'all' | '24h' | '48h' | '7d'>('all');

  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'bad' | 'info' } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* send-activity history for the reference-style waveform chart — one point
     per outbox probe (sent-delta since previous probe), rolling window. */
  const [activity, setActivity] = useState<number[]>([]);
  const prevSentRef = useRef<number | null>(null);
  const chartCanvas = useRef<HTMLCanvasElement | null>(null);

  const [dailyReport, setDailyReport] = useState<any | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [activeLiveScreenLine, setActiveLiveScreenLine] = useState('line-4');
  const [liveScreenAutoRefresh, setLiveScreenAutoRefresh] = useState(true);
  const [liveScreenTs, setLiveScreenTs] = useState<number>(Date.now());

  const t = DICT[lang];
  const isAr = lang === 'ar';

  const fetchDailyReport = useCallback(async () => {
    setLoadingReport(true);
    try {
      const res = await fetch('/api/admin/whatsapp/owner-outreach?action=report');
      if (res.ok) {
        const json = await res.json();
        if (json.report) setDailyReport(json.report);
      }
    } catch (_) {}
    setLoadingReport(false);
  }, []);

  useEffect(() => {
    fetchDailyReport();
  }, [fetchDailyReport]);

  useEffect(() => {
    if (!liveScreenAutoRefresh || section !== 'livescreen') return;
    const interval = setInterval(() => {
      setLiveScreenTs(Date.now());
    }, 2500);
    return () => clearInterval(interval);
  }, [liveScreenAutoRefresh, section]);

  const showToast = useCallback((text: string, kind: 'ok' | 'bad' | 'info' = 'info') => {
    setToast({ text, kind });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  /* language preference + RTL */
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('iq_wa_lang') : null;
    if (saved === 'en' || saved === 'fr' || saved === 'ar') setLang(saved);
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') window.localStorage.setItem('iq_wa_lang', lang);
  }, [lang]);

  /* Cairo clock (footer, reference style) */
  useEffect(() => {
    const tick = () => {
      try {
        setClock(
          new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', weekday: 'short', day: '2-digit', month: 'short' }).format(new Date()),
        );
      } catch {
        setClock(new Date().toLocaleTimeString());
      }
    };
    tick();
    const id = setInterval(tick, 15000);
    return () => clearInterval(id);
  }, []);

  /* outbox poll — gateway status + stats + jobs */
  const pollOutbox = useCallback(async (silent = false) => {
    if (!silent) setChecking(true);
    try {
      /* When an age slice is selected the page must hold the whole slice, not
         the newest 50 rows: approving "today" needs every message from today
         on screen. The server filters by created_at so the slice is exact. */
      const sliceMs = outAge === '24h' ? 86400000 : outAge === '48h' ? 172800000 : outAge === '7d' ? 604800000 : 0;
      const sinceParam = sliceMs
        ? `&since=${encodeURIComponent(new Date(Date.now() - sliceMs).toISOString())}`
        : '';
      const res = await fetch(`/api/admin/whatsapp/outbox?limit=${sliceMs ? 200 : 50}${sinceParam}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (json && json.success) {
        setGateway(json.gateway || null);
        setStats(json.stats || null);
        setJobs(Array.isArray(json.jobs) ? json.jobs : []);
        if (Array.isArray(json.configuredSessions) && json.configuredSessions.length) {
          setLineIds(json.configuredSessions);
        }
        setProvider(String(json.provider || 'openwa_multisession'));
        setLastCheck(new Date().toLocaleTimeString());
        const sentNow = Number(json.stats?.sentToday ?? 0);
        const delta = prevSentRef.current === null ? 0 : Math.max(0, sentNow - prevSentRef.current);
        prevSentRef.current = sentNow;
        setActivity((prev) => [...prev.slice(-(ACTIVITY_WINDOW - 1)), delta]);
      } else if (json && json.gateway) {
        setGateway(json.gateway);
      }
    } catch {
      /* network hiccup — next poll retries */
    } finally {
      if (!silent) setChecking(false);
    }
  }, [outAge]);

  useEffect(() => {
    pollOutbox();
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') pollOutbox(true);
    }, 15000);
    return () => clearInterval(id);
  }, [pollOutbox]);

  /* draw the send-activity waveform (reference CPU-chart style) whenever a
     new probe lands — cyan line, soft fill, faint horizontal grid. */
  useEffect(() => {
    const cv = chartCanvas.current;
    if (!cv) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const w = cv.clientWidth || 480;
    const h = cv.clientHeight || 64;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // faint grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (let gy = h; gy > 0; gy -= h / 4) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const data = activity.slice(-ACTIVITY_WINDOW);
    const max = Math.max(1, ...data);
    const stepX = w / (ACTIVITY_WINDOW - 1);
    const x0 = data.length > 1 ? w - (data.length - 1) * stepX : 0; // right-align when history exists
    const yOf = (v: number) => h - 4 - (v / max) * (h - 10);

    // With fewer than two probes, still draw a flat baseline across the full
    // width — mirrors the reference GPU chart's 0% flat waveform.
    const pts: [number, number][] =
      data.length > 1
        ? data.map((v, i) => [x0 + i * stepX, yOf(v)] as [number, number])
        : (Array.from({ length: ACTIVITY_WINDOW }, (_, i) => [i * stepX, yOf(0)] as [number, number]));

    // soft fill under the line
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(227, 195, 125, 0.28)');
    grad.addColorStop(1, 'rgba(227, 195, 125, 0.02)');
    ctx.beginPath();
    ctx.moveTo(pts[0][0], h);
    pts.forEach(([x, y]) => ctx.lineTo(x, y));
    ctx.lineTo(pts[pts.length - 1][0], h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // crisp waveform
    ctx.beginPath();
    pts.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(227, 195, 125, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }, [activity]);

  /* pair portal info */
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch('/api/admin/whatsapp/qr?target=pair-info', { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (!cancelled && json && json.success && json.pairUrl) {
          setPairUrl(String(json.pairUrl));
          setPairLinkTs(Date.now());
        }
      } catch { /* ignore */ }
    };
    load();
    const id = setInterval(load, 60000);
    return () => { cancelled = true; clearInterval(id); };
  }, []);

  /* pairing QR poll — only while a line is awaiting */
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      if (!pairLine) return;
      try {
        const res = await fetch(`/api/admin/whatsapp/qr?line=${encodeURIComponent(pairLine)}`, { cache: 'no-store' });
        const json = await res.json().catch(() => null);
        if (cancelled) return;
        if (json && json.success) {
          setPairQr(json.qrDataUrl || null);
          setPairStatus(String(json.status || 'unknown'));
          setPairPhone(json.phone ? String(json.phone) : null);
        } else {
          setPairQr(null);
          setPairStatus('offline');
          setPairPhone(null);
        }
      } catch {
        if (!cancelled) setPairStatus('offline');
      }
    };
    poll();
    const id = setInterval(poll, 20000);
    return () => { cancelled = true; clearInterval(id); };
  }, [pairLine]);

  /* derived */
  const sessions = useMemo<GatewaySession[]>(() => (gateway?.sessions || []), [gateway]);
  const byId = useMemo(() => {
    const m = new Map<string, GatewaySession>();
    for (const s of sessions) m.set(s.id, s);
    return m;
  }, [sessions]);
  const readyCount = gateway?.reachable ? (gateway.activeSessions ?? sessions.filter((s) => s.status === 'ready').length) : 0;

  /* The QR follows the line that actually needs a scan. If the line on screen is
     connected and another line is waiting, move to it, so the pairing panel is
     never showing a line that needs nothing while a line sits unpaired. */
  useEffect(() => {
    if (statusKeyOf(byId.get(pairLine)?.status) !== 'ready') return;
    const waiting = sessions.find((s) => s.hasQr || statusKeyOf(s.status) === 'await');
    if (waiting && waiting.id !== pairLine) setPairLine(waiting.id);
  }, [sessions, byId, pairLine]);

  const reachable = Boolean(gateway?.reachable);

  const lines = useMemo(
    () => lineIds.map((id) => byId.get(id) || { id, name: id, status: 'starting' as string }),
    [byId, lineIds],
  );

  const primaryLine = useMemo(() => {
    const ready = sessions.find((s) => s.status === 'ready');
    return ready || sessions[0] || null;
  }, [sessions]);

  // The gateway is the authority on how many lines exist. `lineIds` falls back
  // to DEFAULT_LINE_IDS (five) whenever the gateway cannot be reached, so the
  // header said "5-Line Gateway" while the counter beside it read 0/8 from
  // totalSessions. One number for both, gateway first.
  const lineTotal = gateway?.totalSessions ?? lineIds.length;
  const linePct = readyCount / Math.max(1, lineTotal);
  const queued = stats?.queued ?? 0;
  const sentToday = stats?.sentToday ?? 0;
  const failed = stats?.failed ?? 0;

  /* actions */
  const goSection = (s: Section) => {
    setSection(s);
    if (typeof document !== 'undefined') {
      const el = document.getElementById(`iq-sec-${s}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const selectPairLine = (id: string) => {
    setPairLine(id);
    goSection('pairing');
  };

  const restartLine = async (id: string) => {
    try {
      const res = await fetch('/api/admin/whatsapp/outbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restart_session', sessionId: id }),
      });
      const json = await res.json().catch(() => null);
      if (json && json.success) showToast(t.tRestarted(id), 'ok');
      else showToast(t.tError, 'bad');
    } catch {
      showToast(t.tError, 'bad');
    }
  };

  const logoutLine = async (id: string) => {
    if (!window.confirm(t.logoutConfirm(id))) return;
    try {
      const res = await fetch('/api/admin/whatsapp/outbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout_session', sessionId: id, confirm: true, reinit: false }),
      });
      const json = await res.json().catch(() => null);
      if (json && json.success) {
        showToast(t.tLoggedOut(id), 'ok');
        void pollOutbox(true);
      } else {
        showToast(String((json && json.error) || t.tError), 'bad');
      }
    } catch {
      showToast(t.tError, 'bad');
    }
  };

  const parseRecipients = () => {
    const out: { phone: string; name?: string }[] = [];
    const parts = recipients.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean);
    for (const p of parts) {
      const m = p.match(/^([+\d][\d\s\-()]{6,})\s*(?:[,|]\s*(.+))?$/);
      if (m) out.push({ phone: m[1].trim(), name: m[2]?.trim() || undefined });
      else if (p.replace(/\D/g, '').length >= 8) out.push({ phone: p });
    }
    return out;
  };

  const sendInstant = async () => {
    const rec = parseRecipients();
    if (!body.trim() || rec.length === 0) return;
    setSending(true);
    try {
      const res = await fetch('/api/admin/whatsapp/direct-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipients: rec, body, sessionId: sendLine }),
      });
      const json = await res.json().catch(() => null);
      if (json && json.success) {
        showToast(t.tSent(Number(json.sentCount || 0), Number(json.failedCount || 0)), json.failedCount ? 'info' : 'ok');
        setRecipients('');
      } else {
        showToast(String((json && json.error) || t.tError), 'bad');
      }
    } catch {
      showToast(t.tError, 'bad');
    } finally {
      setSending(false);
      pollOutbox(true);
    }
  };

  const queueScheduled = async () => {
    const rec = parseRecipients();
    if (!body.trim() || rec.length === 0) return;
    setSending(true);
    try {
      const payload: Record<string, unknown> = {
        recipients: rec,
        body,
        purpose: 'custom-outreach',
      };
      if (scheduledFor) {
        const d = new Date(scheduledFor);
        if (!isNaN(d.getTime())) payload.scheduledFor = d.toISOString();
      }
      const res = await fetch('/api/admin/whatsapp/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (json && json.success) {
        showToast(t.tQueued(Number(json.count || 0)), 'ok');
        setRecipients('');
      } else {
        showToast(String((json && json.error) || t.tError), 'bad');
      }
    } catch {
      showToast(t.tError, 'bad');
    } finally {
      setSending(false);
      pollOutbox(true);
    }
  };

  const drainQueue = async () => {
    try {
      const res = await fetch('/api/admin/whatsapp/outbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'drain' }),
      });
      const json = await res.json().catch(() => null);
      if (json && json.success) showToast(t.tDrained(JSON.stringify(json.summary || {})), 'ok');
      else showToast(t.tError, 'bad');
    } catch {
      showToast(t.tError, 'bad');
    } finally {
      pollOutbox(true);
    }
  };

  const batchJobs = async (action: 'retry' | 'cancel') => {
    if (selectedJobs.length === 0) return;
    try {
      const res = await fetch('/api/admin/whatsapp/outbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ids: selectedJobs }),
      });
      const json = await res.json().catch(() => null);
      if (json && json.success) {
        showToast(action === 'retry' ? t.tRetried(Number(json.retried || 0)) : t.tCancelled(Number(json.cancelled || 0)), 'ok');
        setSelectedJobs([]);
      } else showToast(t.tError, 'bad');
    } catch {
      showToast(t.tError, 'bad');
    } finally {
      pollOutbox(true);
    }
  };

  const ageWindowMs = outAge === '24h' ? 86400000 : outAge === '48h' ? 172800000 : outAge === '7d' ? 604800000 : 0;
  const visibleJobs = useMemo(() => {
    if (!ageWindowMs) return jobs;
    const cutoff = Date.now() - ageWindowMs;
    return jobs.filter((j) => {
      const ts = j.createdAt ? Date.parse(j.createdAt) : NaN;
      return Number.isFinite(ts) && ts >= cutoff;
    });
  }, [jobs, ageWindowMs]);

  const visibleIds = useMemo(() => visibleJobs.map((j) => j.id), [visibleJobs]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedJobs.includes(id));

  const toggleAllVisible = () => {
    setSelectedJobs((prev) => (
      allVisibleSelected
        ? prev.filter((id) => !visibleIds.includes(id))
        : Array.from(new Set([...prev, ...visibleIds]))
    ));
  };

  /* Bulk approval. The approve endpoint requires the fingerprint of every
     message and rejects more than 20 ids in one call, so the selection goes
     out in batches of 20 and each message is approved against the exact text
     the approver saw on screen. */
  const batchApprove = async () => {
    if (selectedJobs.length === 0) return;
    const approvable = jobs.filter(
      (j) => selectedJobs.includes(j.id) && !!j.approvalPreviewFingerprint &&
        j.approvalState !== 'approved' && j.approvalState !== 'unsupported',
    );
    if (approvable.length === 0) {
      showToast(t.outNothingToApprove, 'bad');
      return;
    }
    if (!window.confirm(t.outApproveBatchConfirm(approvable.length))) return;
    let approved = 0;
    let failed = 0;
    for (let i = 0; i < approvable.length; i += 20) {
      const chunk = approvable.slice(i, i + 20);
      const expectedFingerprints: Record<string, string> = {};
      for (const job of chunk) expectedFingerprints[job.id] = String(job.approvalPreviewFingerprint);
      try {
        const res = await fetch('/api/admin/whatsapp/outbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'approve', ids: chunk.map((job) => job.id), expectedFingerprints }),
        });
        const json = await res.json().catch(() => null);
        if (json && json.success) approved += Number(json.approved || chunk.length);
        else failed += chunk.length;
      } catch {
        failed += chunk.length;
      }
    }
    showToast(
      failed ? t.outApproveBatchPartial(approved, failed) : t.outApproveBatchDone(approved),
      failed ? 'bad' : 'ok',
    );
    setSelectedJobs([]);
    pollOutbox(true);
  };

  const approveJob = async (job: QueueJob) => {
    const fingerprint = job.approvalPreviewFingerprint;
    if (!fingerprint || job.approvalState === 'unsupported') return;
    const recipient = fmtPhone(job.toPhone || job.recipientPhone);
    const message = job.approvalPreviewBody || job.body || '';
    if (!window.confirm(t.outApproveConfirm(recipient, message))) return;
    try {
      const res = await fetch('/api/admin/whatsapp/outbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'approve',
          ids: [job.id],
          expectedFingerprints: { [job.id]: fingerprint },
        }),
      });
      const json = await res.json().catch(() => null);
      if (json && json.success) showToast(t.outApproved, 'ok');
      else showToast(String((json && json.error) || t.tError), 'bad');
    } catch {
      showToast(t.tError, 'bad');
    } finally {
      pollOutbox(true);
    }
  };

  const toggleJob = (id: string) => {
    setSelectedJobs((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const pairLineSession = byId.get(pairLine);
  const pairLineReady = statusKeyOf(pairLineSession?.status) === 'ready';

  /* ───────────────────────────────────────────────────────────────────────
     render
     ─────────────────────────────────────────────────────────────────────── */
  return (
    <div className="iq-root" dir={isAr ? 'rtl' : 'ltr'}>
      <div className="iq-shell">
        {/* ══════════ SIDEBAR (reference rail) ══════════ */}
        <aside className="iq-sidebar">
          <div className="iq-brand">
            <div className="iq-brand-logo">SE</div>
            <div>
              <div className="iq-brand-name">WHATSAPP STATION</div>
              <div className="iq-brand-sub">SIERRA ESTATES · {t.brandSub}</div>
            </div>
          </div>

          <nav className="iq-nav">
            <div className="iq-nav-label">{t.navSectionConsole}</div>
            <button className={`iq-nav-item ${section === 'overview' ? 'is-active' : ''}`} onClick={() => goSection('overview')}>
              <span className="iq-nav-ic">📊</span><span>{t.navOverview}</span>
            </button>
            <button className={`iq-nav-item ${section === 'lines' ? 'is-active' : ''}`} onClick={() => goSection('lines')}>
              <span className="iq-nav-ic">📶</span><span>{t.navLines}</span>
              <span className={`iq-nav-badge ${readyCount === 0 ? 'is-bad' : ''}`}>{readyCount}/{lineIds.length}</span>
            </button>
            <button className={`iq-nav-item ${section === 'pairing' ? 'is-active' : ''}`} onClick={() => goSection('pairing')}>
              <span className="iq-nav-ic">🔗</span><span>{t.navPairing}</span>
            </button>

            <div className="iq-nav-label">{t.navSectionOps}</div>
            <button className={`iq-nav-item ${section === 'composer' ? 'is-active' : ''}`} onClick={() => goSection('composer')}>
              <span className="iq-nav-ic">✉️</span><span>{t.navComposer}</span>
            </button>
            <button className={`iq-nav-item ${section === 'outbox' ? 'is-active' : ''}`} onClick={() => goSection('outbox')}>
              <span className="iq-nav-ic">📤</span><span>{t.navOutbox}</span>
              {queued > 0 && <span className="iq-nav-badge is-bad">{queued}</span>}
            </button>
            <button className={`iq-nav-item ${section === 'dailyreport' ? 'is-active' : ''}`} onClick={() => goSection('dailyreport')}>
              <span className="iq-nav-ic">📈</span><span>{t.navDailyReport}</span>
            </button>
            <button className={`iq-nav-item ${section === 'livescreen' ? 'is-active' : ''}`} onClick={() => goSection('livescreen')}>
              <span className="iq-nav-ic">📺</span><span>{t.navLiveScreen}</span>
            </button>

            <div className="iq-nav-label">{t.navSectionSwitch}</div>
            {CONSOLE_NAV.filter((i) => i.href !== '/admin/whatsapp').map((i) => (
              <button key={i.href} className="iq-nav-item" onClick={() => window.open(i.href, '_self')}>
                <span className="iq-nav-ic">{i.emoji}</span><span>{i.labels[lang]}</span>
              </button>
            ))}
          </nav>

          <div className="iq-side-foot">
            {reachable ? (
              <div
                className="iq-side-qr"
                title={pairUrl || '/pair'}
                onClick={() => pairUrl && window.open(pairUrl, '_blank')}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/admin/whatsapp/qr?target=pair-link&ts=${pairLinkTs}`}
                  alt="pair portal QR"
                  onError={(e) => { (e.currentTarget.parentElement as HTMLElement)?.classList.add('is-empty'); }}
                />
              </div>
            ) : (
              <div className="iq-side-qr is-empty">{t.sideQrOffline}</div>
            )}
            <div className="iq-side-cap">{t.sideQrCap}</div>
            <div className="iq-side-phone">📞 {t.sidePhone}</div>
          </div>
        </aside>

        {/* ══════════ MAIN ══════════ */}
        <div className="iq-main">
          {/* header */}
          <header className="iq-header">
            <div className="iq-header-title">
              <h1>
                {isAr ? (
                  <>{t.tagline}</>
                ) : (
                  <>
                    Send<span className="iq-sep">›</span>Track<span className="iq-sep">›</span>Deliver
                  </>
                )}
              </h1>
              <p>{t.taglineSub}</p>
            </div>

            <div className="iq-scan-widget" onClick={() => pollOutbox()} role="button" tabIndex={0}>
              <div className={`iq-scan-check ${reachable ? '' : 'is-bad'}`}>
                {reachable ? '✓' : '!'}
              </div>
              <div>
                <div className="iq-scan-main">{checking ? '…' : t.check}</div>
                <div className="iq-scan-sub">
                  {t.lastCheck}: {lastCheck || t.never}
                </div>
              </div>
            </div>

            <div className="iq-langs">
              {LANGS.map((l) => (
                <button
                  key={l.key}
                  className={`iq-lang-btn ${lang === l.key ? 'is-active' : ''}`}
                  onClick={() => setLang(l.key)}
                >
                  {l.flag} {l.label}
                </button>
              ))}
            </div>
          </header>

          <div className="iq-content">
            {/* ══ ROW 1 — Gateway Information + status cards ══ */}
            <section id="iq-sec-overview" className="iq-row r-2a">
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">⚙️</span>
                    <span className="iq-panel-title">{t.gwTitle}</span>
                    <span className="iq-panel-meta">
                      <span className={`iq-chip ${reachable ? 'ok' : 'bad'}`}>
                        <span className={`iq-dot ${reachable ? 'ok' : 'bad'}`} />
                        {reachable ? t.ok : t.offline}
                      </span>
                    </span>
                  </div>
                  <div className="iq-panel-bd">
                    <div className="iq-row r-2b" style={{ gap: 14 }}>
                      <dl className="iq-kv">
                        <dt>{t.gwEndpoint}</dt>
                        <dd className="iq-mono">{gateway?.endpoint || '—'}</dd>
                        <dt>{t.gwTunnel}</dt>
                        <dd className="iq-mono">{gateway?.tunnelUrl || t.gwNoTunnel}</dd>
                        <dt>{t.gwProvider}</dt>
                        <dd className="iq-mono iq-wrap">{provider}</dd>
                        <dt>{t.gwLines}</dt>
                        <dd className="iq-mono">{readyCount} / {lineTotal}</dd>
                        <dt>{t.gwPrimary}</dt>
                        <dd className="iq-mono">
                          {primaryLine ? `${primaryLine.id} ${primaryLine.phone ? '· ' + fmtPhone(primaryLine.phone) : ''}` : '—'}
                        </dd>
                        <dt>{t.gwLastActive}</dt>
                        <dd className="iq-mono">{primaryLine?.lastActive ? new Date(primaryLine.lastActive).toLocaleString() : '—'}</dd>
                        <dt>{t.gwCairo}</dt>
                        <dd className="iq-mono">{clock}</dd>
                      </dl>
                      <div className="iq-osbox">
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3, width: 34 }}>
                          {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} style={{ height: 15, borderRadius: 2, background: 'rgba(227,195,125,.55)' }} />
                          ))}
                        </div>
                        <div className="iq-os-name">{t.osName(lineTotal)}</div>
                        {reachable ? (
                          <>
                            <div className="iq-os-ok">✓ {t.osOk}</div>
                            <div className="iq-os-sub">{t.osSub}</div>
                          </>
                        ) : (
                          <>
                            <div className="iq-os-ok" style={{ color: 'var(--iq-danger)' }}>✕ {t.osDown}</div>
                            <div className="iq-os-sub">{t.osDownSub}</div>
                          </>
                        )}
                      </div>
                    </div>
                    {/* send-activity waveform — reference CPU-chart styling */}
                    <div
                      style={{
                        border: '1px solid var(--iq-hair)',
                        borderRadius: 10,
                        background: 'rgba(7, 11, 29, 0.55)',
                        padding: '10px 12px 8px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 6 }}>
                        <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em' }}>{t.gwChartTitle}</span>
                        <span style={{ fontSize: 9.5, color: 'var(--iq-dim)', fontFamily: 'var(--iq-font-mono)' }}>{t.gwChartSub}</span>
                        {activity.length >= 1 && Math.max(...activity, 0) === 0 && (
                          <span style={{ marginInlineStart: 'auto', fontSize: 9, color: 'var(--iq-faint)', fontStyle: 'italic' }}>{t.gwChartIdle}</span>
                        )}
                      </div>
                      <canvas ref={chartCanvas} style={{ width: '100%', height: 64, display: 'block' }} />
                    </div>
                  </div>
                </div>
              </div>

              {/* status cards (reference: CPU / RAM / Storage / Battery) */}
              <div className="iq-row r-4" style={{ gridTemplateRows: 'auto', gap: 12, alignContent: 'start' }}>
                <div className="iq-statcard">
                  <div className="iq-stat-ic">📶</div>
                  <div className="iq-stat-label">{t.cardActive}</div>
                  <div className="iq-stat-value">{readyCount}<small> / {lineIds.length}</small></div>
                  <div className={`iq-stat-ok ${readyCount > 0 ? 'ok' : 'bad'}`}>{readyCount > 0 ? `✓ ${t.ok}` : t.offline}</div>
                  <div className="iq-bar"><div className={`iq-bar-fill ${readyCount >= 4 ? 'ok' : readyCount > 0 ? 'warn' : 'bad'}`} style={{ width: `${Math.round(linePct * 100)}%` }} /></div>
                </div>
                <div className="iq-statcard">
                  <div className="iq-stat-ic">⏳</div>
                  <div className="iq-stat-label">{t.cardQueued}</div>
                  <div className="iq-stat-value">{queued}</div>
                  <div className={`iq-stat-ok ${queued === 0 ? 'ok' : 'warn'}`}>{queued === 0 ? `✓ ${t.ok}` : `${t.cardQueued}`}</div>
                  <div className="iq-bar"><div className={`iq-bar-fill ${queued === 0 ? 'ok' : 'gold'}`} style={{ width: `${Math.min(100, queued * 10)}%` }} /></div>
                </div>
                <div className="iq-statcard">
                  <div className="iq-stat-ic">📨</div>
                  <div className="iq-stat-label">{t.cardSentToday}</div>
                  <div className="iq-stat-value">{sentToday}</div>
                  <div className="iq-stat-ok ok">✓ {t.ok}</div>
                  <div className="iq-bar"><div className="iq-bar-fill cyan" style={{ width: `${Math.min(100, sentToday * 5)}%` }} /></div>
                </div>
                <div className="iq-statcard">
                  <div className="iq-stat-ic">⚠️</div>
                  <div className="iq-stat-label">{t.cardFailed}</div>
                  <div className="iq-stat-value">{failed}</div>
                  <div className={`iq-stat-ok ${failed === 0 ? 'ok' : 'bad'}`}>{failed === 0 ? `✓ ${t.none}` : `✕ ${t.cardFailed}`}</div>
                  <div className="iq-bar"><div className={`iq-bar-fill ${failed === 0 ? 'ok' : 'bad'}`} style={{ width: `${Math.min(100, failed * 12)}%` }} /></div>
                </div>
              </div>
            </section>

            {/* ══ End-to-End Ops Deck (Pipeline Health · Compact Employee Screens · Scripts · Feedback) ══ */}
            <WhatsAppOpsDeck
              lines={lines}
              reachable={reachable}
              harvester={gateway?.harvester || null}
              isAr={isAr}
              onPair={selectPairLine}
              onRestart={restartLine}
              onLogout={logoutLine}
              onNotify={showToast}
              onDispatched={() => pollOutbox(true)}
            />

            {/* ══ ROW 2 — 8-line wall ══ */}
            <section id="iq-sec-lines">
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">📲</span>
                    <span className="iq-panel-title">{t.linesTitle}</span>
                    <span className="iq-panel-meta">{t.linesMeta(lineIds)}</span>
                    <LineHealthGauge
                      pct={linePct * 100}
                      center={`${readyCount}/${lineIds.length}`}
                      label={t.linesGauge}
                    />
                  </div>
                  <div className="iq-panel-bd">
                    <div className="iq-row r-lines">
                      {lines.map((s) => {
                        const sk = statusKeyOf(s.status);
                        const st = sk === 'ready' ? t.lineReady : sk === 'await' ? t.lineAwait : sk === 'starting' ? t.lineStarting : sk === 'error' ? t.lineError : t.lineUnknown;
                        const chipCls = sk === 'ready' ? 'ok' : sk === 'await' ? 'warn' : sk === 'error' ? 'bad' : '';
                        const idx = Number(String(s.id).split('-')[1] || 0);
                        return (
                          <div
                            key={s.id}
                            className={`iq-line ${sk === 'ready' ? 'is-ready' : ''} ${sk === 'await' ? 'is-await' : ''} ${pairLine === s.id ? 'is-selected' : ''}`}
                            onClick={() => selectPairLine(s.id)}
                          >
                            <div className="iq-line-hd">
                              <span className="iq-line-name">SIM #{idx}</span>
                              {(() => {
                                const role = s.role || getLineRole(s.id, s.phone);
                                const roleLabel = role === 'vip' ? t.roleVip : role === 'clients' ? t.roleClients : t.roleOwners;
                                const roleCls = role === 'vip' ? 'gold' : role === 'clients' ? 'ok' : 'idle';
                                return <span className={`iq-chip ${roleCls}`}>{roleLabel}</span>;
                              })()}
                              <span className="iq-line-num">{s.id}</span>
                            </div>
                            <div className={`iq-line-phone ${s.phone ? '' : 'is-none'}`}>
                              {s.phone ? fmtPhone(s.phone) : t.noPhone}
                            </div>
                            <div className="iq-bar">
                              <div
                                className={`iq-bar-fill ${sk === 'ready' ? 'ok' : sk === 'await' ? 'warn' : sk === 'error' ? 'bad' : 'idle'}`}
                                style={{ width: sk === 'ready' ? '100%' : sk === 'await' ? '55%' : '12%' }}
                              />
                            </div>
                            <div className="iq-line-foot">
                              <span className={`iq-chip ${chipCls}`}>
                                <span className={`iq-dot ${sk === 'ready' ? 'ok' : sk === 'await' ? 'warn' : sk === 'error' ? 'bad' : 'idle'}`} />
                                {st}
                              </span>
                              <span>{t.sent(Number(s.totalSent || 0))}</span>
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button className="iq-btn iq-btn-ghost iq-btn-sm" style={{ flex: 1 }} onClick={(e) => { e.stopPropagation(); selectPairLine(s.id); }}>
                                🔗 {t.btnPair}
                              </button>
                              <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={(e) => { e.stopPropagation(); restartLine(s.id); }}>
                                ↻ {t.btnRestart}
                              </button>
                              <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={(e) => { e.stopPropagation(); logoutLine(s.id); }} title={t.btnLogout}>
                                ⏻ {t.btnLogout}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ══ ROW 3 — QR Pairing + Composer ══ */}
            <section id="iq-sec-pairing" className="iq-row r-2b">
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">🔗</span>
                    <span className="iq-panel-title">{t.pairTitle}</span>
                    <span className="iq-panel-meta">
                      <select
                        className="iq-select" style={{ width: 'auto', padding: '4px 24px 4px 8px', fontSize: 10.5 }}
                        value={pairLine}
                        onChange={(e) => setPairLine(e.target.value)}
                      >
                        {lineIds.map((id) => (
                          <option key={id} value={id}>{id}</option>
                        ))}
                      </select>
                    </span>
                  </div>
                  <div className="iq-panel-bd">
                    <div className="iq-qr-stage">
                      <span className="iq-tick-b" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
                      <div className="iq-qr-frame">
                        {pairQr ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={pairQr} alt={`QR ${pairLine}`} />
                        ) : (
                          <div className="iq-qr-frame is-empty" style={{ width: '100%', height: '100%', border: 'none', borderRadius: 0 }}>
                            {pairStatus === 'offline' ? t.tGatewayDown : pairLineReady ? t.pairReadyLine : t.pairWaiting}
                          </div>
                        )}
                      </div>
                      <div className="iq-qr-hint">
                        {pairPhone ? t.pairPhone(fmtPhone(pairPhone)) : t.pairHint}
                      </div>
                      {pairUrl && (
                        <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => window.open(pairUrl, '_blank')}>
                          📱 {t.openPortal}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* composer */}
              <div id="iq-sec-composer" className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">✉️</span>
                    <span className="iq-panel-title">{t.compTitle}</span>
                    <span className="iq-panel-meta">
                      <div className="iq-seg">
                        <button className={mode === 'instant' ? 'is-active' : ''} onClick={() => setMode('instant')}>{t.compInstant}</button>
                        <button className={mode === 'scheduled' ? 'is-active' : ''} onClick={() => setMode('scheduled')}>{t.compScheduled}</button>
                      </div>
                    </span>
                  </div>
                  <div className="iq-panel-bd" style={{ gap: 10 }}>
                    <div className="iq-field">
                      <label>{t.compLine}</label>
                      <select className="iq-select" value={sendLine} onChange={(e) => setSendLine(e.target.value)}>
                        <option value="auto">{t.compAuto}</option>
                        {lineIds.map((id) => {
                          const s = byId.get(id);
                          const ready = statusKeyOf(s?.status) === 'ready';
                          const role = s?.role || getLineRole(id, s?.phone);
                          const roleTag = role === 'vip' ? t.roleVip : role === 'clients' ? t.roleClients : t.roleOwners;
                          return (
                            <option key={id} value={id} disabled={Boolean(s) && !ready}>
                              {id} [{roleTag}]{s?.phone ? ` · ${fmtPhone(s.phone)}` : ''}{ready ? '' : s ? ' — offline' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div className="iq-field">
                      <label>{t.compRecipients}</label>
                      <textarea
                        className="iq-textarea"
                        style={{ minHeight: 74 }}
                        value={recipients}
                        onChange={(e) => setRecipients(e.target.value)}
                        placeholder={`${SiteConfig.contact.whatsapp}, Ahmed&#10;201031622600`}
                      />
                      <span style={{ fontSize: 9.5, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)' }}>{t.compRecHint}</span>
                    </div>

                    <div className="iq-field">
                      <label>{t.compBody}</label>
                      <textarea
                        className="iq-textarea"
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                        placeholder={isAr ? 'أهلاً {{name}}، معك سييرا إستيتس…' : 'Hello {{name}}, this is Sierra Estates…'}
                      />
                      <span style={{ fontSize: 9.5, color: 'var(--iq-faint)', fontFamily: 'var(--iq-font-mono)' }}>{t.compBodyHint}</span>
                    </div>

                    {mode === 'scheduled' && (
                      <div className="iq-field">
                        <label>{t.compWhen}</label>
                        <input
                          className="iq-input"
                          type="datetime-local"
                          value={scheduledFor}
                          onChange={(e) => setScheduledFor(e.target.value)}
                        />
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      {mode === 'instant' ? (
                        <button className="iq-btn iq-btn-green" disabled={sending || !body.trim() || !recipients.trim()} onClick={sendInstant}>
                          🚀 {t.compSend}
                        </button>
                      ) : (
                        <button className="iq-btn iq-btn-gold" disabled={sending || !body.trim() || !recipients.trim()} onClick={queueScheduled}>
                          📅 {t.compQueue}
                        </button>
                      )}
                      <span style={{ fontSize: 9.5, color: 'var(--iq-faint)' }}>🛡 {t.compGroupGuard}</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ══ ROW 4 — Outbox + Contact ══ */}
            <section id="iq-sec-outbox" className="iq-row r-2a">
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">📤</span>
                    <span className="iq-panel-title">{t.outTitle}</span>
                    <span className="iq-panel-meta">
                      {selectedJobs.length > 0 && <span className="iq-chip gold">{t.outSelected(selectedJobs.length)}</span>}
                      <span style={{ display: 'inline-flex', gap: 2, alignItems: 'center' }}>
                        {(['all', '24h', '48h', '7d'] as const).map((w) => (
                          <button
                            key={w}
                            onClick={() => setOutAge(w)}
                            className="iq-btn iq-btn-ghost iq-btn-sm"
                            style={{ fontWeight: outAge === w ? 800 : 500, opacity: outAge === w ? 1 : 0.65 }}
                          >
                            {w === 'all' ? t.outAgeAll : w === '24h' ? t.outAge24 : w === '48h' ? t.outAge48 : t.outAge7}
                          </button>
                        ))}
                      </span>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" disabled={visibleIds.length === 0} onClick={toggleAllVisible}>
                        ☑ {t.outSelectVisible}
                      </button>
                      <button className="iq-btn iq-btn-gold iq-btn-sm" disabled={selectedJobs.length === 0} onClick={batchApprove}>
                        ✓ {t.outApproveSelected}
                      </button>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={drainQueue}>⚡ {t.outDrain}</button>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" disabled={selectedJobs.length === 0} onClick={() => batchJobs('retry')}>↻ {t.outRetry}</button>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" disabled={selectedJobs.length === 0} onClick={() => batchJobs('cancel')}>✕ {t.outCancel}</button>
                    </span>
                  </div>
                  <div className="iq-panel-bd">
                    {visibleJobs.length === 0 ? (
                      <div style={{ fontSize: 11, color: 'var(--iq-dim)', textAlign: 'center', padding: '22px 0' }}>{t.outEmpty}</div>
                    ) : (
                      <div className="iq-table-wrap">
                        <table className="iq-table">
                          <thead>
                            <tr>
                              <th style={{ width: 26 }}>
                                <input
                                  type="checkbox"
                                  checked={allVisibleSelected}
                                  onChange={toggleAllVisible}
                                  aria-label={t.outSelectVisible}
                                  style={{ accentColor: '#f0c040', cursor: 'pointer' }}
                                />
                              </th>
                              <th>{t.outTo}</th>
                              <th>{t.outStatus}</th>
                              <th>{t.outPurpose}</th>
                              <th>{t.outWhen}</th>
                              <th>{t.compBody}</th>
                              <th>{t.outApproval}</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {visibleJobs.slice(0, 30).map((j) => {
                              const st = String(j.status || '');
                              const cls = st === 'sent' || st === 'delivered' || st === 'read' ? 'ok' : st === 'failed' ? 'bad' : st === 'sending' || st === 'processing' ? 'cyan' : 'warn';
                              return (
                                <tr key={j.id}>
                                  <td>
                                    <input
                                      type="checkbox"
                                      checked={selectedJobs.includes(j.id)}
                                      onChange={() => toggleJob(j.id)}
                                      style={{ accentColor: '#f0c040', cursor: 'pointer' }}
                                    />
                                  </td>
                                  <td className="iq-mono">{fmtPhone(j.toPhone)}</td>
                                  <td><span className={`iq-chip ${cls}`}>{st || '—'}</span></td>
                                  <td className="iq-mono">{j.purpose || '—'}</td>
                                  <td className="iq-mono">{j.scheduledFor ? new Date(j.scheduledFor).toLocaleString() : (j.createdAt ? new Date(j.createdAt).toLocaleString() : '—')}</td>
                                  <td className="iq-mono" style={{ maxWidth: 360, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                                    {j.errorMessage ? `⚠ ${j.errorMessage}\n` : ''}
                                    {j.approvalPreviewBody || j.body || '—'}
                                    {j.mediaUrl ? `\n${j.mediaUrl}` : ''}
                                  </td>
                                  <td>
                                    <span className={`iq-chip ${j.approvalState === 'approved' ? 'ok' : j.approvalState === 'unsupported' ? 'bad' : 'warn'}`}>
                                      {j.approvalState === 'approved'
                                        ? `${j.approvedByEmail || j.approvedBy || 'staff'} · ${j.approvedAt ? new Date(j.approvedAt).toLocaleString() : ''}`
                                        : j.approvalState === 'unsupported' ? t.outUnsupportedApproval : t.outAwaitingApproval}
                                    </span>
                                  </td>
                                  <td>
                                    {j.approvalState !== 'approved' && j.approvalState !== 'unsupported' && (
                                      <button
                                        className="iq-btn iq-btn-gold iq-btn-sm"
                                        disabled={!j.approvalPreviewFingerprint}
                                        onClick={() => approveJob(j)}
                                      >
                                        {t.outApprove}
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* contact (reference bottom-right panel) */}
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">☎️</span>
                    <span className="iq-panel-title">{t.contactTitle}</span>
                  </div>
                  <div className="iq-panel-bd">
                    <div className="iq-contact">
                      <div className="iq-contact-logo" onClick={() => window.open('/', '_blank')} role="button" tabIndex={0}>SE</div>
                      <div className="iq-contact-note">{t.contactNote}</div>
                      <div className="iq-contact-phone">📞 {t.sidePhone}</div>
                      <button className="iq-btn iq-btn-green" style={{ width: '100%' }} onClick={() => window.open(`https://wa.me/${SiteConfig.contact.whatsapp}`, '_blank')}>
                        <span style={{ fontSize: 15 }}>💬</span> {t.contactBtn}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ══ ROW 5 — Daily Outreach Intelligence Report ══ */}
            <section id="iq-sec-dailyreport" style={{ marginTop: 20 }}>
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">📈</span>
                    <span className="iq-panel-title">{isAr ? 'تقرير التواصل والردود اليومي' : 'Daily Outreach & Response Intelligence'}</span>
                    <span className="iq-panel-meta">
                      <span className="iq-chip gold">{dailyReport?.date || 'Today'}</span>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={fetchDailyReport} disabled={loadingReport}>
                        {loadingReport ? '…' : '↻ ' + (isAr ? 'تحديث' : 'Refresh')}
                      </button>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => window.open('/api/admin/whatsapp/owner-outreach?action=report', '_blank')}>
                        📥 {isAr ? 'عرض JSON' : 'Raw JSON'}
                      </button>
                    </span>
                  </div>
                  <div className="iq-panel-bd">
                    {/* KPI Metric Cards */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 18 }}>
                      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--iq-edge)', borderRadius: 8, padding: '12px 14px' }}>
                        <div style={{ fontSize: 10, color: 'var(--iq-dim)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                          {isAr ? 'المرسل اليوم / الهدف' : 'Sent Today / Target'}
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--iq-text)', marginTop: 4 }}>
                          {dailyReport?.totalSentToday ?? dailyReport?.totalSent ?? 0}{' '}
                          <span style={{ fontSize: 14, color: 'var(--iq-dim)', fontWeight: 400 }}>
                            / {dailyReport?.targetDaily != null ? dailyReport.targetDaily : <NotAvailable isAr={isAr} />}
                          </span>
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--iq-gold)', marginTop: 4 }}>
                          {dailyReport?.totalHistorical != null
                            ? dailyReport.totalHistorical
                            : <NotAvailable isAr={isAr} note={isAr ? 'الرقم ده مش راجع من التقرير' : 'The report returned no figure'} />}{' '}
                          {isAr ? 'إجمالي الملاك المتواصل معهم تاريخياً' : 'historical owners contacted'}
                        </div>
                      </div>

                      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--iq-edge)', borderRadius: 8, padding: '12px 14px' }}>
                        <div style={{ fontSize: 10, color: 'var(--iq-dim)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                          {isAr ? 'إجمالي الردود المستلمة' : 'Responses Received'}
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--iq-cyan)', marginTop: 4 }}>
                          {dailyReport?.totalAnswered || 0}
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--iq-dim)', marginTop: 4 }}>
                          {isAr ? 'ردود مباشرة من الملاك على الواتساب' : 'Direct owner WhatsApp replies'}
                        </div>
                      </div>

                      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--iq-edge)', borderRadius: 8, padding: '12px 14px' }}>
                        <div style={{ fontSize: 10, color: 'var(--iq-dim)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                          {isAr ? 'نسبة الاستجابة والتفاعل' : 'Response Rate'}
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--iq-ok)', marginTop: 4 }}>
                          {dailyReport?.responseRate || '0.0%'}
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--iq-dim)', marginTop: 4 }}>
                          {isAr ? 'معدل التفاعل الفعلي' : 'Active engagement conversion'}
                        </div>
                      </div>

                      <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid var(--iq-edge)', borderRadius: 8, padding: '12px 14px' }}>
                        <div style={{ fontSize: 10, color: 'var(--iq-dim)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
                          {isAr ? 'تصنيف الردود' : 'Sentiment Breakdown'}
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          <span className="iq-chip ok" title={isAr ? 'متاحة' : 'Available'}>🟢 {dailyReport?.breakdown?.available || 0}</span>
                          <span className="iq-chip cyan" title={isAr ? 'تفاوض' : 'Negotiating'}>🟡 {dailyReport?.breakdown?.negotiating || 0}</span>
                          <span className="iq-chip bad" title={isAr ? 'تم البيع أو الإيجار' : 'Unavailable'}>🔴 {dailyReport?.breakdown?.unavailable || 0}</span>
                          <span className="iq-chip warn" title={isAr ? 'إلغاء' : 'Opt-out'}>⚪ {dailyReport?.breakdown?.opt_out || 0}</span>
                        </div>
                      </div>
                    </div>

                    {/* Respondent Owners Table */}
                    <div style={{ marginTop: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--iq-text)', marginBottom: 8 }}>
                        {isAr ? 'تفاصيل الملاك الذين ردوا على الرسائل' : 'Respondent Owners & Verified Unit Details'}
                      </div>
                      {(!dailyReport?.respondents || dailyReport.respondents.length === 0) ? (
                        <div style={{ fontSize: 11, color: 'var(--iq-dim)', textAlign: 'center', padding: '24px 0', background: 'rgba(0,0,0,0.15)', borderRadius: 8 }}>
                          {isAr ? 'لا توجد ردود جديدة مسجلة اليوم حتى الآن. الإرسال مستمر بحسب المواعيد الرسمية (09:00 - 22:00 بتوقيت القاهرة).' : 'No new owner responses recorded yet today. Outreach is running in scheduled active hours (09:00 - 22:00 Cairo time with 100 msgs/line cap).'}
                        </div>
                      ) : (
                        <div className="iq-table-wrap">
                          <table className="iq-table">
                            <thead>
                              <tr>
                                <th>{isAr ? 'الهاتف' : 'Phone'}</th>
                                <th>{isAr ? 'الكمبوند' : 'Compound'}</th>
                                <th>{isAr ? 'الكود' : 'Unit Code'}</th>
                                <th>{isAr ? 'السعر' : 'Price'}</th>
                                <th>{isAr ? 'التصنيف' : 'Classification'}</th>
                                <th>{isAr ? 'نص الرد' : 'Reply Message'}</th>
                                <th>{isAr ? 'التوقيت' : 'Time'}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {dailyReport.respondents.map((r: any, idx: number) => {
                                const catCls = r.category === 'available' ? 'ok' : r.category === 'negotiating' ? 'cyan' : r.category === 'unavailable' ? 'bad' : 'warn';
                                return (
                                  <tr key={idx}>
                                    <td className="iq-mono">{fmtPhone(r.phone)}</td>
                                    <td>{r.compound || '—'}</td>
                                    <td className="iq-mono">{r.code || '—'}</td>
                                    <td className="iq-mono">{r.price ? `${Number(r.price).toLocaleString()} EGP` : '—'}</td>
                                    <td><span className={`iq-chip ${catCls}`}>{r.replyLabel || r.category}</span></td>
                                    <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.replyText || '—'}</td>
                                    <td className="iq-mono" style={{ fontSize: 10 }}>{r.replyTime ? new Date(r.replyTime).toLocaleTimeString() : '—'}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ══ ROW 6 — Live WhatsApp Screen Monitor ══ */}
            <section id="iq-sec-livescreen" style={{ marginTop: 20 }}>
              <div className="iq-panel">
                <div className="iq-panel-inner">
                  <div className="iq-panel-hd">
                    <span className="iq-panel-ic">📺</span>
                    <span className="iq-panel-title">{isAr ? 'شاشة الواتساب الحية — متابعة الإرسال المباشر' : 'Live Screen Monitor — Real-Time Visual Stream'}</span>
                    <span className="iq-panel-meta">
                      {lineIds.map((lid) => {
                        const ls = byId.get(lid);
                        const isReady = statusKeyOf(ls?.status) === 'ready';
                        return (
                          <button
                            key={lid}
                            className={`iq-btn ${activeLiveScreenLine === lid ? 'iq-btn-gold' : 'iq-btn-ghost'} iq-btn-sm`}
                            onClick={() => { setActiveLiveScreenLine(lid); setLiveScreenTs(Date.now()); }}
                          >
                            {lid} {isReady ? '✓' : ''}
                          </button>
                        );
                      })}
                      <button
                        className={`iq-btn ${liveScreenAutoRefresh ? 'iq-btn-cyan' : 'iq-btn-ghost'} iq-btn-sm`}
                        onClick={() => setLiveScreenAutoRefresh(!liveScreenAutoRefresh)}
                      >
                        {liveScreenAutoRefresh ? '⏸ ' + (isAr ? 'إيقاف البث' : 'Pause Stream') : '▶ ' + (isAr ? 'تشغيل البث (2ث)' : 'Auto-refresh (2s)')}
                      </button>
                      <button className="iq-btn iq-btn-ghost iq-btn-sm" onClick={() => setLiveScreenTs(Date.now())}>
                        📸 {isAr ? 'التقاط الآن' : 'Capture Now'}
                      </button>
                    </span>
                  </div>
                  <div className="iq-panel-bd">
                    <div style={{ textAlign: 'center', background: '#070b19', border: '1px solid var(--iq-edge)', borderRadius: 10, padding: 12, minHeight: 420 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, padding: '0 6px' }}>
                        <span style={{ fontSize: 11, color: 'var(--iq-gold)', fontFamily: 'Consolas, monospace', fontWeight: 700 }}>
                          SIM LINE: {activeLiveScreenLine.toUpperCase()} ({byId.get(activeLiveScreenLine)?.phone ? `+${byId.get(activeLiveScreenLine)?.phone}` : (byId.get(activeLiveScreenLine)?.status || 'ACTIVE')})
                        </span>
                        <span style={{ fontSize: 10, color: 'var(--iq-dim)', fontFamily: 'Consolas, monospace' }}>
                          {isAr ? 'تحديث تلقائي كل ثانيتين' : 'Auto-refreshed stream'} · {new Date(liveScreenTs).toLocaleTimeString()}
                        </span>
                      </div>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        key={`${activeLiveScreenLine}-${liveScreenTs}`}
                        src={`/api/admin/whatsapp/screen?line=${activeLiveScreenLine}&ts=${liveScreenTs}`}
                        alt="WhatsApp Live Screen"
                        style={{
                          width: '100%',
                          maxHeight: 580,
                          objectFit: 'contain',
                          borderRadius: 8,
                          border: '1px solid rgba(148,163,184,0.15)',
                          boxShadow: '0 8px 30px rgba(0,0,0,0.4)',
                        }}
                      />
                      <div style={{ fontSize: 10, color: 'var(--iq-dim)', marginTop: 10, textAlign: 'center' }}>
                        {isAr
                          ? 'بث مباشر لشاشة واتساب ويب قيد التشغيل. عند إرسال الرسائل للملاك ستظهر المحادثات ومؤشر الكتابة والإرسال هنا فورياً.'
                          : 'Live visual stream of the active Chromium session. When automated outreach is dispatched, typing indicators and message bubbles appear here live in real time.'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* footer status bar (reference) */}
          <footer className="iq-footer">
            <span className="iq-foot-ver">{t.footVer}</span>
            <span className="iq-foot-badges">
              <span className="iq-foot-badge"><span className={`iq-dot ${reachable ? 'ok' : 'bad'}`} /> {t.footB1}</span>
              <span className="iq-foot-badge">📶 {t.footB2(lineIds.length)}</span>
              <span className="iq-foot-badge">⚡ {t.footB3}</span>
              <span className="iq-foot-badge">🛡 {t.footB4}</span>
            </span>
            <span className="iq-foot-clock">🕰 {clock}</span>
          </footer>
        </div>
      </div>

      {toast && <div className={`iq-toast ${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
