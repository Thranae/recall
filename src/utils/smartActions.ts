import type { Screenshot } from '../types';

export type SmartActionKind =
  | 'otp'
  | 'upi'
  | 'upi_pay'
  | 'phone'
  | 'email'
  | 'url'
  | 'maps'
  | 'calendar'
  | 'gcal'
  | 'wifi'
  | 'promo'
  | 'pnr'
  | 'tracking'
  | 'shop';

export interface SmartActionItem {
  id: string;
  kind: SmartActionKind;
  label: string;
  sublabel: string;
  value: string;
  href?: string;
  icsPayload?: {
    title: string;
    dateStr: string;
    location: string;
  };
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const PROMO_STOPWORDS = new Set([
  'CODE',
  'HERE',
  'NOW',
  'OFF',
  'APPLY',
  'VALID',
  'TODAY',
  'FREE',
  'SAVE',
  'COUPON',
  'PROMO',
  'DISCOUNT',
  'CHECKOUT',
  'ORDER',
  'CART',
  'MORE',
  'TERMS',
  'BELOW',
  'ABOVE',
  'DETAILS',
  'EXPIRE',
  'EXPIRES',
  'MINIMUM',
  'ONLY',
]);

const PNR_STOPWORDS = new Set([
  'NUMBER',
  'STATUS',
  'TICKET',
  'FLIGHT',
  'BOOKED',
  'PASSED',
  'ACTIVE',
  'CANCEL',
  'ONLINE',
  'MOBILE',
  'DETAIL',
  'CONFIR',
  'RESERV',
  'BEFORE',
  'ISSUED',
]);

const WIFI_STOPWORDS = new Set([
  'connected',
  'settings',
  'network',
  'available',
  'disabled',
  'enabled',
  'password',
  'passcode',
  'hidden',
  'secured',
  'open',
  'none',
]);

function makeValidLocalDate(year: number, monthIdx: number, day: number): Date | null {
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return null;
  const fullYear = year < 100 ? 2000 + year : year;
  const d = new Date(fullYear, monthIdx, day);
  if (d.getFullYear() !== fullYear || d.getMonth() !== monthIdx || d.getDate() !== day) {
    return null;
  }
  return d;
}

export function parseEventDate(dateHint: string, now: Date = new Date()): Date | null {
  const s = (dateHint || '').trim();
  if (!s) return null;

  const rollIfPast = (date: Date, hasYear: boolean): Date => {
    if (!hasYear) {
      const sevenDaysAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
      if (date < sevenDaysAgo) {
        return new Date(date.getFullYear() + 1, date.getMonth(), date.getDate());
      }
    }
    return date;
  };

  // ISO: YYYY-MM-DD
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    return makeValidLocalDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  }

  // DD MMM [YYYY]
  const dmyText = s.match(/^(\d{1,2})\s+([a-z]{3})[a-z]*(?:,?\s+(\d{2,4}))?$/i);
  if (dmyText) {
    const m = MONTH_INDEX[dmyText[2].toLowerCase()];
    const hasYear = Boolean(dmyText[3]);
    const parsed = m !== undefined ? makeValidLocalDate(hasYear ? Number(dmyText[3]) : now.getFullYear(), m, Number(dmyText[1])) : null;
    return parsed ? rollIfPast(parsed, hasYear) : null;
  }

  // MMM DD[,] [YYYY]
  const mdyText = s.match(/^([a-z]{3})[a-z]*\s+(\d{1,2})(?:,?\s+(\d{2,4}))?$/i);
  if (mdyText) {
    const m = MONTH_INDEX[mdyText[1].toLowerCase()];
    const hasYear = Boolean(mdyText[3]);
    const parsed = m !== undefined ? makeValidLocalDate(hasYear ? Number(mdyText[3]) : now.getFullYear(), m, Number(mdyText[2])) : null;
    return parsed ? rollIfPast(parsed, hasYear) : null;
  }

  // DD/MM/YYYY or DD-MM-YYYY (Indian DD/MM default; swaps only if second part > 12)
  const numeric = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (numeric) {
    let day = Number(numeric[1]);
    let month = Number(numeric[2]);
    if (month > 12 && day <= 12) {
      [day, month] = [month, day];
    }
    return makeValidLocalDate(Number(numeric[3]), month - 1, day);
  }

  const fallback = Date.parse(s);
  return Number.isNaN(fallback) ? null : new Date(fallback);
}

function formatYmd(d: Date): string {
  const y = String(d.getFullYear());
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

export function buildGoogleCalendarUrl(title: string, dateHint: string, location: string): string {
  const parsed = parseEventDate(dateHint) || new Date(Date.now() + 86400000);
  const start = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const end = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() + 1);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title.replace(/[\r\n]/g, ' ').trim().slice(0, 80) || 'Recall Event',
    dates: `${formatYmd(start)}/${formatYmd(end)}`,
    details: 'Saved from RECALL visual memory vault.',
  });
  const cleanLoc = location.replace(/[\r\n]/g, ' ').trim().slice(0, 120);
  if (cleanLoc) {
    params.set('location', cleanLoc);
  }
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function extractPayableAmount(ocr: string): string | null {
  const dueMatch = ocr.match(
    /(?:amount\s*due|total\s*due|payable|amount\s*payable|to\s*pay|pay\s*now|balance\s*due|bill\s*amount)\s*[:-]?\s*(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)/i
  );
  if (!dueMatch?.[1]) return null;
  const cleaned = dueMatch[1].replace(/,/g, '');
  const amount = Number(cleaned);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) return null;
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

function detectCourierName(ocr: string): string | null {
  const match = ocr.match(
    /\b(delhivery|blue\s*dart|dtdc|india\s*post|ekart|ecom\s*express|xpressbees|shadowfax|fedex|dhl)\b/i
  );
  if (!match?.[1]) return null;
  const normalized = match[1].replace(/\s+/g, ' ').toLowerCase();
  const labels: Record<string, string> = {
    delhivery: 'Delhivery',
    'blue dart': 'Blue Dart',
    bluedart: 'Blue Dart',
    dtdc: 'DTDC',
    'india post': 'India Post',
    ekart: 'Ekart',
    'ecom express': 'Ecom Express',
    xpressbees: 'Xpressbees',
    shadowfax: 'Shadowfax',
    fedex: 'FedEx',
    dhl: 'DHL',
  };
  return labels[normalized] || match[1];
}

function buildIcsContent(title: string, dateHint: string, location: string): string {
  const parsed = parseEventDate(dateHint) || new Date(Date.now() + 86400000);
  const start = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  const end = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate() + 1);
  const fmtStamp = (d: Date) =>
    d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RECALL//Smart Event//EN',
    'BEGIN:VEVENT',
    `UID:${Date.now()}@recall.app`,
    `DTSTAMP:${fmtStamp(new Date())}`,
    `DTSTART;VALUE=DATE:${formatYmd(start)}`,
    `DTEND;VALUE=DATE:${formatYmd(end)}`,
    `SUMMARY:${title.replace(/[\r\n]/g, ' ').slice(0, 80)}`,
    location ? `LOCATION:${location.replace(/[\r\n]/g, ' ').slice(0, 120)}` : '',
    'DESCRIPTION:Saved from RECALL visual memory vault.',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n');
}

export function triggerCalendarDownload(title: string, dateStr: string, location: string): void {
  const ics = buildIcsContent(title, dateStr, location);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32) || 'recall-event'}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function extractSmartActions(screenshot?: Screenshot | null): SmartActionItem[] {
  if (!screenshot) return [];

  const ocr = (screenshot.ocr_text || '').trim();
  const desc = (screenshot.visual_description || '').trim();
  const tags = Array.isArray(screenshot.tags) ? screenshot.tags : [];
  const combined = `${ocr}\n${desc}\n${tags.join(' ')}`;

  const actions: SmartActionItem[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (item: SmartActionItem) => {
    const key = `${item.kind}:${item.value.toLowerCase()}`;
    if (seenKeys.has(key) || actions.length >= 8) return;
    seenKeys.add(key);
    actions.push(item);
  };

  // 1. OTP / Verification Code
  const otpMatch = ocr.match(/(?:otp|code|pin|verification(?:\s*code)?|passcode)\s*(?:is|:|#|-)?\s*\b(\d{4,8})\b/i);
  if (otpMatch?.[1]) {
    pushUnique({
      id: `otp-${otpMatch[1]}`,
      kind: 'otp',
      label: `Copy Code ${otpMatch[1]}`,
      sublabel: 'Verification code',
      value: otpMatch[1],
    });
  }

  // 2. UPI ID -> Pay via UPI app + Copy UPI ID (negative lookahead excludes emails like user@sbi.co.in)
  const upiMatch = ocr.match(
    /\b([a-zA-Z0-9._-]{3,}@(?:okicici|okhdfcbank|okaxis|oksbi|ybl|paytm|apl|upi|ibl|axl|ptyes|ptaxis|pthdfc|ptsbi|freecharge|airtel|icici|kotak|hdfcbank|pnb|boi|federal|indus|slice|jupiteraxis|naviaxis|superyes|fam|ikwik|pingpay|wahdfcbank|waaxis|waicici|wasbi|postbank|yapl|rapl|sbi))(?!\.)\b/i
  );
  if (upiMatch?.[1]) {
    const upiId = upiMatch[1];
    const payableAmount = extractPayableAmount(ocr);
    const upiHref = `upi://pay?pa=${upiId}&cu=INR${payableAmount ? `&am=${payableAmount}` : ''}`;
    pushUnique({
      id: `upi-pay-${upiId}`,
      kind: 'upi_pay',
      label: payableAmount ? `Pay ₹${payableAmount}` : 'Pay via UPI',
      sublabel: upiId,
      value: upiId,
      href: upiHref,
    });
    pushUnique({
      id: `upi-${upiId}`,
      kind: 'upi',
      label: 'Copy UPI ID',
      sublabel: upiId,
      value: upiId,
    });
  }

  // 3. Wi-Fi Credentials
  const explicitWifiPwd = ocr.match(
    /(?:wi-?fi|wlan|hotspot)\s*(?:password|passcode|pass|pwd|key)\s*(?:is|:|-|=)?\s*([^\s"'<>]{4,32})/i
  );
  const contextualWifiPwd = /\b(?:wi-?fi|ssid|hotspot)\b/i.test(ocr)
    ? ocr.match(/(?:password|passcode|pwd|key)\s*(?:is|:|-|=)\s*([^\s"'<>]{4,32})/i)
    : null;
  const wifiPwd = (explicitWifiPwd?.[1] || contextualWifiPwd?.[1] || '').trim();
  if (wifiPwd && !WIFI_STOPWORDS.has(wifiPwd.toLowerCase())) {
    const ssidMatch = ocr.match(/(?:ssid|network(?:\s*name)?|wi-?fi\s*name)\s*(?:is|:|-|=)\s*([^\r\n]{2,32})/i);
    const ssid = ssidMatch?.[1]?.trim();
    pushUnique({
      id: `wifi-${wifiPwd}`,
      kind: 'wifi',
      label: 'Copy Wi-Fi',
      sublabel: ssid ? `${ssid} · ${wifiPwd}` : wifiPwd,
      value: wifiPwd,
    });
  }

  // 4. Promo / Coupon Code
  const promoMatch = ocr.match(
    /(?:use\s+code|promo\s*(?:code)?|coupon\s*(?:code)?|voucher\s*(?:code)?|apply\s+code|discount\s+code)\s*(?:is|:|-)?\s*([A-Z0-9][A-Z0-9_-]{3,17})\b/i
  );
  if (promoMatch?.[1]) {
    const promo = promoMatch[1].toUpperCase();
    if (!PROMO_STOPWORDS.has(promo)) {
      pushUnique({
        id: `promo-${promo}`,
        kind: 'promo',
        label: `Copy ${promo}`,
        sublabel: 'Promo code',
        value: promo,
      });
    }
  }

  // 5. Rail (10-digit) or Flight/Booking (6-char) PNR
  const railPnrMatch = ocr.match(
    /(?:pnr|rail\s*pnr|train\s*pnr)(?:\s*(?:no\.?|number|num|#))?(?:\s*(?:is|:|-|#))?\s*(\d{10})\b/i
  );
  if (railPnrMatch?.[1]) {
    pushUnique({
      id: `pnr-${railPnrMatch[1]}`,
      kind: 'pnr',
      label: `PNR ${railPnrMatch[1]}`,
      sublabel: 'Rail / IRCTC PNR',
      value: railPnrMatch[1],
    });
  } else {
    const bookingPnrMatch = ocr.match(
      /(?:pnr|booking\s*(?:ref(?:erence)?|id|code)|confirmation\s*(?:code|no\.?|number))(?:\s*(?:no\.?|number|num|#))?(?:\s*(?:is|:|-|#))?\s*([A-Z0-9]{6})\b/i
    );
    if (bookingPnrMatch?.[1]) {
      const candidate = bookingPnrMatch[1].toUpperCase();
      const hasDigitOrDirectPnr = /\d/.test(candidate) || /\bpnr\b/i.test(bookingPnrMatch[0]);
      if (hasDigitOrDirectPnr && !PNR_STOPWORDS.has(candidate)) {
        pushUnique({
          id: `pnr-${candidate}`,
          kind: 'pnr',
          label: `PNR ${candidate}`,
          sublabel: 'Booking reference',
          value: candidate,
        });
      }
    }
  }

  // 6. Parcel Tracking / AWB Number
  const trackingMatch = ocr.match(
    /(?:tracking(?:\s*(?:id|no\.?|number|#))?|awb(?:\s*(?:no\.?|number|#))?|waybill(?:\s*(?:no\.?|number|#))?|consignment(?:\s*(?:no\.?|number|#))?)(?:\s*(?:is|:|#|-))?\s*([A-Z0-9]{8,22})\b/i
  );
  if (trackingMatch?.[1] && /\d/.test(trackingMatch[1])) {
    const trackingId = trackingMatch[1].toUpperCase();
    const courier = detectCourierName(ocr);
    const searchQuery = courier ? `${courier} tracking ${trackingId}` : `track package ${trackingId}`;
    pushUnique({
      id: `track-${trackingId}`,
      kind: 'tracking',
      label: 'Track Parcel',
      sublabel: courier ? `${courier} · ${trackingId}` : trackingId,
      value: trackingId,
      href: `https://www.google.com/search?q=${encodeURIComponent(searchQuery)}`,
    });
  }

  // 7. Venue / Location / Address -> Open in Maps
  const locationLine = ocr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) =>
      /\b(address|venue|location|street|road|nagar|avenue|mall|auditorium|campus|hall|sector|coimbatore|bengaluru|bangalore|mumbai|chennai|delhi|hyderabad|pune|kolkata)\b/i.test(l)
    );
  const cleanedLoc = locationLine
    ? locationLine.replace(/^(?:address|venue|location)\s*[:\-]?\s*/i, '').trim()
    : '';

  // 8. Date / Event -> Google Calendar + .ics download
  const dateMatch = ocr.match(
    /\b(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:,?\s+\d{2,4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/i
  );
  if (
    dateMatch?.[0] &&
    parseEventDate(dateMatch[0]) &&
    (screenshot.category === 'poster_document' ||
      screenshot.category === 'ticket_travel' ||
      /event|fest|meeting|flight|train|ticket|book|party|concert|wedding|webinar|appointment|interview|exam/i.test(combined))
  ) {
    const firstTitleLine =
      ocr
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length >= 4 && l.length <= 60) || screenshot.original_filename;
    pushUnique({
      id: `gcal-${dateMatch[0]}`,
      kind: 'gcal',
      label: 'Google Calendar',
      sublabel: dateMatch[0],
      value: dateMatch[0],
      href: buildGoogleCalendarUrl(firstTitleLine, dateMatch[0], cleanedLoc),
    });
    pushUnique({
      id: `cal-${dateMatch[0]}`,
      kind: 'calendar',
      label: 'Save .ics',
      sublabel: dateMatch[0],
      value: dateMatch[0],
      icsPayload: {
        title: firstTitleLine,
        dateStr: dateMatch[0],
        location: cleanedLoc,
      },
    });
  }

  // 9. Phone Number
  const phoneMatch = ocr.match(/(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{4}|\b[6-9]\d{9}\b)/);
  if (phoneMatch?.[0]) {
    const digits = phoneMatch[0].replace(/[^\d+]/g, '');
    if (digits.length >= 10 && digits !== railPnrMatch?.[1]) {
      pushUnique({
        id: `phone-${digits}`,
        kind: 'phone',
        label: 'Call Number',
        sublabel: phoneMatch[0].trim(),
        value: digits,
        href: `tel:${digits}`,
      });
    }
  }

  // 10. Email
  const emailMatch = ocr.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if (emailMatch?.[0]) {
    pushUnique({
      id: `email-${emailMatch[0]}`,
      kind: 'email',
      label: 'Email',
      sublabel: emailMatch[0],
      value: emailMatch[0],
      href: `mailto:${emailMatch[0]}`,
    });
  }

  // 11. Web Link
  const urlMatch = ocr.match(/https?:\/\/[^\s"'<>)]+/i);
  if (urlMatch?.[0]) {
    let host = urlMatch[0];
    try {
      host = new URL(urlMatch[0]).hostname.replace(/^www\./, '');
    } catch {}
    pushUnique({
      id: `url-${host}`,
      kind: 'url',
      label: 'Open Link',
      sublabel: host,
      value: urlMatch[0],
      href: urlMatch[0],
    });
  }

  // 12. Open in Maps
  if (cleanedLoc.length >= 5) {
    pushUnique({
      id: 'maps-loc',
      kind: 'maps',
      label: 'Open in Maps',
      sublabel: cleanedLoc.slice(0, 32),
      value: cleanedLoc,
      href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleanedLoc)}`,
    });
  }

  // 13. Shop Similar / Apparel & Products
  const apparelTag = tags.find((t) =>
    /\b(shirt|t-shirt|tee|hoodie|jacket|dress|jeans|sneakers|shoes|watch|sunglasses|bag|backpack)\b/i.test(t)
  );
  if (apparelTag || screenshot.category === 'product') {
    const shopQuery =
      apparelTag ||
      desc.match(/\b(?:black|white|blue|red|green|pink)?\s*(?:shirt|t-shirt|hoodie|jacket|dress|jeans|sneakers|shoes|watch|bag)\b/i)?.[0] ||
      screenshot.original_filename.replace(/\.[a-z0-9]+$/i, '');
    if (shopQuery) {
      pushUnique({
        id: `shop-${shopQuery}`,
        kind: 'shop',
        label: 'Shop Similar',
        sublabel: shopQuery.trim(),
        value: shopQuery.trim(),
        href: `https://www.google.com/search?tbm=shop&q=${encodeURIComponent(shopQuery.trim())}`,
      });
    }
  }

  return actions;
}

export interface PreciseCardHighlight {
  type: 'otp' | 'money' | 'promo' | 'wifi' | 'event' | 'game' | 'phone' | 'url';
  label: string;
  value: string;
}

export function extractPreciseCardHighlight(screenshot?: Screenshot | null): PreciseCardHighlight | null {
  if (!screenshot) return null;
  const ocr = (screenshot.ocr_text || '').trim();

  // 1. Structured Game result
  if (screenshot.game_result) {
    const { kills, rank, game_name } = screenshot.game_result;
    if (kills !== null && kills !== undefined) {
      return {
        type: 'game',
        label: `${kills} Kills${rank ? ` · ${rank}` : ''}`,
        value: `${kills} Kills`,
      };
    }
    if (rank) {
      return {
        type: 'game',
        label: `${rank}${game_name ? ` · ${game_name}` : ''}`,
        value: rank,
      };
    }
  }

  // 2. OTP Code
  const otpMatch = ocr.match(/(?:otp|code|pin|verification(?:\s*code)?|passcode)\s*(?:is|:|#|-)?\s*\b(\d{4,8})\b/i);
  if (otpMatch?.[1]) {
    return {
      type: 'otp',
      label: `Code ${otpMatch[1]}`,
      value: otpMatch[1],
    };
  }

  // 3. Financial Amount (Total / Paid / Balance)
  const moneyMatch =
    ocr.match(/(?:total|paid|amount|bill|grand\s*total)\s*[:\-]?\s*([$₹€£]\s*[\d,]+(?:\.\d{2})?)/i) ||
    ocr.match(/([$₹€£]\s*[\d,]+(?:\.\d{2})?)\s*(?:paid|total|debited|credited|due)/i);
  if (moneyMatch?.[1]) {
    const formatted = moneyMatch[1].replace(/\s+/, '');
    return {
      type: 'money',
      label: formatted,
      value: formatted,
    };
  }

  // 4. Promo Code
  const promoMatch = ocr.match(/(?:use\s*code|promo\s*code|coupon\s*code|voucher)\s*[:\-]?\s*([A-Z0-9]{4,14})\b/i);
  if (promoMatch?.[1]) {
    return {
      type: 'promo',
      label: `Promo: ${promoMatch[1]}`,
      value: promoMatch[1],
    };
  }

  // 5. Wi-Fi Password
  const wifiMatch = ocr.match(/(?:wi-?fi|passcode|password)\s*(?:is|:|-)?\s*([A-Za-z0-9@#$_-]{6,18})\b/i);
  if (wifiMatch?.[1]) {
    return {
      type: 'wifi',
      label: `Wi-Fi: ${wifiMatch[1]}`,
      value: wifiMatch[1],
    };
  }

  // 6. Generic Currency if receipt/finance category
  if (screenshot.category === 'receipt_finance' || screenshot.category === 'product_shopping') {
    const rawCurrency = ocr.match(/[$₹€£]\s*[\d,]+(?:\.\d{2})?/);
    if (rawCurrency?.[0]) {
      const formatted = rawCurrency[0].replace(/\s+/, '');
      return {
        type: 'money',
        label: formatted,
        value: formatted,
      };
    }
  }

  // 7. Event Date
  const dateMatch = ocr.match(
    /\b(?:\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?:\s+\d{2,4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})\b/i
  );
  if (dateMatch?.[0] && (screenshot.category === 'ticket_travel' || screenshot.category === 'poster_document')) {
    return {
      type: 'event',
      label: dateMatch[0],
      value: dateMatch[0],
    };
  }

  return null;
}

