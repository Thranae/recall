export interface SpendTransaction {
  id: string;
  screenshotId: string;
  merchant: string;
  amount: number;
  currency: '₹' | '$' | '€' | '£';
  bucket: 'Food & Dining' | 'Travel & Rides' | 'Shopping' | 'Bills & UPI' | 'Other';
  dateStr: string;
  monthKey: string;
  utrRef?: string;
  isPotentialDuplicate: boolean;
  originalFilename: string;
}

export interface SpendRadarResponse {
  primary_currency: '₹' | '$' | '€' | '£';
  total_spent: number;
  currency_totals: Record<string, number>;
  transaction_count: number;
  duplicate_alert_count: number;
  monthly_totals: Array<{ month: string; label: string; total: number; count: number }>;
  category_breakdown: Array<{ bucket: string; total: number; count: number; percent: number }>;
  transactions: SpendTransaction[];
}

const MERCHANT_RULES: Array<{
  pattern: RegExp;
  name: string;
  bucket: SpendTransaction['bucket'];
}> = [
  { pattern: /\b(swiggy|instamart)\b/i, name: 'Swiggy', bucket: 'Food & Dining' },
  { pattern: /\b(zomato|blinkit)\b/i, name: 'Zomato / Blinkit', bucket: 'Food & Dining' },
  { pattern: /\b(zepto)\b/i, name: 'Zepto', bucket: 'Food & Dining' },
  { pattern: /\b(starbucks|mcdonald|domino|kfc|burger\s*king|cafe)\b/i, name: 'Cafe & Dining', bucket: 'Food & Dining' },
  { pattern: /\b(uber|ola|rapido|namma\s*yatri|redbus)\b/i, name: 'Rides & Transit', bucket: 'Travel & Rides' },
  { pattern: /\b(indigo|6e[-\s]?\d+|air\s*india|vistara|akasa|irctc|makemytrip|goibibo|ixigo|indigo)\b/i, name: 'Flights & Rail', bucket: 'Travel & Rides' },
  { pattern: /\b(bookmyshow|pvr|inox|district)\b/i, name: 'Entertainment', bucket: 'Shopping' },
  { pattern: /\b(amazon|amzn)\b/i, name: 'Amazon', bucket: 'Shopping' },
  { pattern: /\b(flipkart|myntra|ajio|nykaa|meesho)\b/i, name: 'Online Shopping', bucket: 'Shopping' },
  { pattern: /\b(razorpay|phonepe|google\s*pay|gpay|paytm|bhim|cred|super\.money|upi)\b/i, name: 'UPI Payment', bucket: 'Bills & UPI' },
  { pattern: /\b(airtel|jio|vi|bescom|electricity|broadband|wifi|recharge|netflix|spotify|apple|youtube)\b/i, name: 'Bills & Subscriptions', bucket: 'Bills & UPI' },
];

function inferCurrency(text: string): '₹' | '$' | '€' | '£' {
  if (/₹|\b(?:rs\.?|inr)\b/i.test(text)) return '₹';
  if (/\$|\busd\b/i.test(text)) return '$';
  if (/€|\beur\b/i.test(text)) return '€';
  if (/£|\bgbp\b/i.test(text)) return '£';
  return '₹';
}

function parseNumericAmount(raw: string): number | null {
  const normalized = raw.replace(/,/g, '').trim();
  const val = Number.parseFloat(normalized);
  if (!Number.isFinite(val) || val <= 0 || val > 5_000_000) return null;
  return Math.round(val * 100) / 100;
}

function extractBestAmount(ocr: string, desc: string): number | null {
  const combined = `${ocr}\n${desc}`;
  // Priority 1: Explicit total / paid / debited lines
  const priorityPatterns = [
    /(?:grand\s*total|total\s*paid|amount\s*paid|paid\s*to|paid|debited(?:\s*for)?|order\s*total|bill\s*amount|total)\s*[:\-]?\s*(?:₹|\$|€|£|rs\.?|inr|usd)?\s*([\d,]+(?:\.\d{1,2})?)/gi,
    /(?:₹|\$|€|£|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)\s*(?:paid|debited|completed|success|successful)/gi,
  ];
  for (const pat of priorityPatterns) {
    const matches = Array.from(combined.matchAll(pat));
    const candidates = matches
      .map((m) => parseNumericAmount(m[1]))
      .filter((v): v is number => v !== null && v >= 1);
    if (candidates.length > 0) {
      return Math.max(...candidates);
    }
  }

  // Priority 2: General currency-prefixed values (exclude 4-digit years / tiny integers unless decimal)
  const symbolMatches = Array.from(
    combined.matchAll(/(?:₹|\$|€|£|\brs\.?\s*|\binr\s*)([\d,]+(?:\.\d{1,2})?)/gi)
  );
  const symbolValues = symbolMatches
    .map((m) => parseNumericAmount(m[1]))
    .filter((v): v is number => v !== null && v >= 1 && !(v >= 2020 && v <= 2035 && Number.isInteger(v)));

  if (symbolValues.length > 0) {
    return Math.max(...symbolValues);
  }
  return null;
}

function inferMerchant(ocr: string, desc: string, filename: string, category: string): {
  merchant: string;
  bucket: SpendTransaction['bucket'];
} {
  const haystack = `${ocr}\n${desc}\n${filename}`;
  for (const rule of MERCHANT_RULES) {
    if (rule.pattern.test(haystack)) {
      return { merchant: rule.name, bucket: rule.bucket };
    }
  }

  const paidToMatch = ocr.match(/(?:paid\s*to|to\s*:|merchant\s*:|payee\s*:)\s*([A-Za-z][A-Za-z0-9 &._-]{2,28})/i);
  if (paidToMatch?.[1]) {
    return {
      merchant: paidToMatch[1].trim(),
      bucket: category === 'food_dining' ? 'Food & Dining' : category === 'ticket_travel' ? 'Travel & Rides' : 'Bills & UPI',
    };
  }

  const cleanFile = filename
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/^(?:screenshot|img|photo|pxl|wa)[_-]*/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  return {
    merchant: cleanFile && !/^\d+$/.test(cleanFile) ? cleanFile.slice(0, 26) : 'Receipt / Payment',
    bucket:
      category === 'food_dining'
        ? 'Food & Dining'
        : category === 'ticket_travel'
        ? 'Travel & Rides'
        : category === 'product_shopping'
        ? 'Shopping'
        : 'Bills & UPI',
  };
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return monthKey;
  const date = new Date(Date.UTC(y, m - 1, 1));
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function buildSpendRadar(userScreenshots: any[]): SpendRadarResponse {
  const rawTxns: Array<SpendTransaction & { timestampMs: number }> = [];

  for (const sc of userScreenshots) {
    if (sc.processing_status && sc.processing_status !== 'ready') continue;
    const ocr = String(sc.ocr_text || '');
    const desc = String(sc.visual_description || '');
    const category = String(sc.category || 'other');
    const combined = `${ocr}\n${desc}`;

    const looksFinancial =
      category === 'receipt_finance' ||
      category === 'product_shopping' ||
      category === 'ticket_travel' ||
      category === 'food_dining' ||
      /[₹$€£]|\b(?:rs\.?|inr|upi|utr|paid|debited|invoice|receipt|order\s*(?:id|total)|bill)\b/i.test(combined);

    if (!looksFinancial) continue;

    const amount = extractBestAmount(ocr, desc);
    if (amount === null) continue;

    const currency = inferCurrency(combined);
    const { merchant, bucket } = inferMerchant(ocr, desc, String(sc.original_filename || ''), category);
    const rawDate = sc.captured_at || sc.uploaded_at || sc.created_at || new Date().toISOString();
    const dt = new Date(rawDate);
    const validDt = Number.isNaN(dt.getTime()) ? new Date() : dt;
    const monthKey = `${validDt.getUTCFullYear()}-${String(validDt.getUTCMonth() + 1).padStart(2, '0')}`;
    const utrMatch = ocr.match(/(?:utr|txn(?:\s*id)?|ref(?:\s*no)?|order\s*(?:id|#))\s*[:#\-]?\s*([A-Z0-9]{6,22})/i);

    rawTxns.push({
      id: `tx_${sc.id}`,
      screenshotId: sc.id,
      merchant,
      amount,
      currency,
      bucket,
      dateStr: validDt.toISOString(),
      monthKey,
      utrRef: utrMatch?.[1],
      isPotentialDuplicate: false,
      originalFilename: sc.original_filename || 'Receipt',
      timestampMs: validDt.getTime(),
    });
  }

  rawTxns.sort((a, b) => b.timestampMs - a.timestampMs);

  // Detect duplicate charges (same merchant + identical amount + currency within 48h)
  for (let i = 0; i < rawTxns.length; i++) {
    for (let j = i + 1; j < rawTxns.length; j++) {
      const a = rawTxns[i];
      const b = rawTxns[j];
      const hoursApart = Math.abs(a.timestampMs - b.timestampMs) / (1000 * 60 * 60);
      if (
        hoursApart <= 48 &&
        a.amount === b.amount &&
        a.currency === b.currency &&
        a.merchant.toLowerCase() === b.merchant.toLowerCase()
      ) {
        a.isPotentialDuplicate = true;
        b.isPotentialDuplicate = true;
      }
    }
  }

  const currencyTotals: Record<string, number> = {};
  const monthMap = new Map<string, { total: number; count: number }>();
  const bucketMap = new Map<string, { total: number; count: number }>();

  for (const tx of rawTxns) {
    currencyTotals[tx.currency] = Math.round(((currencyTotals[tx.currency] || 0) + tx.amount) * 100) / 100;
  }

  // Pick primary currency by highest transaction count / total (defaults to INR ₹)
  let primaryCurrency: SpendRadarResponse['primary_currency'] = '₹';
  let bestCurScore = -1;
  for (const [cur, total] of Object.entries(currencyTotals)) {
    if (total > bestCurScore) {
      bestCurScore = total;
      primaryCurrency = cur as SpendRadarResponse['primary_currency'];
    }
  }

  let totalPrimary = 0;
  for (const tx of rawTxns) {
    if (tx.currency !== primaryCurrency) continue;
    totalPrimary = Math.round((totalPrimary + tx.amount) * 100) / 100;

    const mEntry = monthMap.get(tx.monthKey) || { total: 0, count: 0 };
    mEntry.total = Math.round((mEntry.total + tx.amount) * 100) / 100;
    mEntry.count += 1;
    monthMap.set(tx.monthKey, mEntry);

    const bEntry = bucketMap.get(tx.bucket) || { total: 0, count: 0 };
    bEntry.total = Math.round((bEntry.total + tx.amount) * 100) / 100;
    bEntry.count += 1;
    bucketMap.set(tx.bucket, bEntry);
  }

  const monthlyTotals = Array.from(monthMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 6)
    .map(([month, v]) => ({
      month,
      label: formatMonthLabel(month),
      total: v.total,
      count: v.count,
    }));

  const categoryBreakdown = Array.from(bucketMap.entries())
    .map(([bucket, v]) => ({
      bucket,
      total: v.total,
      count: v.count,
      percent: totalPrimary > 0 ? Math.round((v.total / totalPrimary) * 100) : 0,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    primary_currency: primaryCurrency,
    total_spent: totalPrimary,
    currency_totals: currencyTotals,
    transaction_count: rawTxns.length,
    duplicate_alert_count: rawTxns.filter((t) => t.isPotentialDuplicate).length,
    monthly_totals: monthlyTotals,
    category_breakdown: categoryBreakdown,
    transactions: rawTxns.map(({ timestampMs: _ts, ...rest }) => rest),
  };
}

