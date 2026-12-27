import assert from 'node:assert/strict';
import {
  buildGoogleCalendarUrl,
  extractSmartActions,
  parseEventDate,
} from '../../src/utils/smartActions';
import type { Screenshot } from '../../src/types';

function makeScreenshot(overrides: Partial<Screenshot>): Screenshot {
  return {
    id: 'sc_test',
    original_filename: 'screenshot.png',
    file_size: 12000,
    mime_type: 'image/png',
    category: 'other',
    processing_status: 'ready',
    ocr_text: '',
    visual_description: '',
    tags: [],
    uploaded_at: '2026-12-27T10:00:00Z',
    created_at: '2026-12-27T10:00:00Z',
    ...overrides,
  } as Screenshot;
}

function runTests() {
  console.log('🧪 Starting RECALL Smart Actions Test Suite...');

  // 1. UPI Pay deep link with due amount vs already-paid receipt
  const upiDue = extractSmartActions(
    makeScreenshot({
      ocr_text: 'Electricity Bill\nAmount Due: ₹1,250.50\nPay to tneb@okaxis',
      category: 'receipt_finance',
    })
  );
  const payDueAction = upiDue.find((a) => a.kind === 'upi_pay');
  const copyUpiAction = upiDue.find((a) => a.kind === 'upi');
  assert.ok(payDueAction, 'Expected upi_pay action');
  assert.equal(payDueAction.label, 'Pay ₹1250.50');
  assert.equal(payDueAction.href, 'upi://pay?pa=tneb@okaxis&cu=INR&am=1250.50');
  assert.ok(copyUpiAction, 'Expected copy upi action');
  assert.equal(copyUpiAction.value, 'tneb@okaxis');

  const upiPaid = extractSmartActions(
    makeScreenshot({
      ocr_text: 'Paid ₹450 to cafe@ybl successfully',
      category: 'receipt_finance',
    })
  );
  const payPaidAction = upiPaid.find((a) => a.kind === 'upi_pay');
  assert.ok(payPaidAction, 'Expected upi_pay action even without due amount');
  assert.equal(payPaidAction.label, 'Pay via UPI');
  assert.equal(payPaidAction.href, 'upi://pay?pa=cafe@ybl&cu=INR');

  // Ensure email ending in @sbi.co.in is NOT mistaken for UPI
  const emailNotUpi = extractSmartActions(
    makeScreenshot({ ocr_text: 'Contact support@sbi.co.in for details' })
  );
  assert.equal(emailNotUpi.some((a) => a.kind === 'upi_pay' || a.kind === 'upi'), false);
  assert.equal(emailNotUpi.some((a) => a.kind === 'email' && a.value === 'support@sbi.co.in'), true);
  console.log('✅ TEST 1 PASSED: UPI deep links, payable amount & email disambiguation');

  // 2. Indian DD/MM date parsing and Google Calendar URL (all-day format)
  const dmy = parseEventDate('27/12/2026', new Date(2026, 11, 1));
  assert.ok(dmy);
  assert.equal(dmy.getFullYear(), 2026);
  assert.equal(dmy.getMonth(), 11);
  assert.equal(dmy.getDate(), 27);

  assert.equal(parseEventDate('31 Feb 2027'), null, 'Invalid date should return null');

  const gcalUrl = buildGoogleCalendarUrl('IndiGo Flight 6E 204', '05/01/2027', 'Bengaluru Airport');
  assert.ok(gcalUrl.startsWith('https://calendar.google.com/calendar/render?'));
  assert.ok(gcalUrl.includes('dates=20270105%2F20270106'), `Unexpected dates in ${gcalUrl}`);
  assert.ok(gcalUrl.includes('location=Bengaluru+Airport'));

  const eventActions = extractSmartActions(
    makeScreenshot({
      ocr_text: 'Tech Fest Coimbatore\nVenue: Main Auditorium, Coimbatore\nDate: 15 Jan 2027',
      category: 'poster_document',
    })
  );
  assert.ok(eventActions.some((a) => a.kind === 'gcal' && a.label === 'Google Calendar'));
  assert.ok(eventActions.some((a) => a.kind === 'calendar' && a.label === 'Save .ics'));
  assert.ok(eventActions.some((a) => a.kind === 'maps'));
  console.log('✅ TEST 2 PASSED: Indian date parsing, Google Calendar & .ics actions');

  // 3. Wi-Fi password & SSID (and reject generic login password without Wi-Fi context)
  const wifiActions = extractSmartActions(
    makeScreenshot({ ocr_text: 'SSID: CafeGuest5G\nWi-Fi Password: latte#2026' })
  );
  const wifiAction = wifiActions.find((a) => a.kind === 'wifi');
  assert.ok(wifiAction);
  assert.equal(wifiAction.value, 'latte#2026');
  assert.equal(wifiAction.sublabel, 'CafeGuest5G · latte#2026');

  const loginActions = extractSmartActions(
    makeScreenshot({ ocr_text: 'Account Settings\nPassword: secret123' })
  );
  assert.equal(loginActions.some((a) => a.kind === 'wifi'), false);
  console.log('✅ TEST 3 PASSED: Wi-Fi credentials detection & login false-positive guard');

  // 4. Promo codes & stopword filtering
  const promoActions = extractSmartActions(
    makeScreenshot({ ocr_text: 'Flat 20% off! Use code WELCOME20 at checkout' })
  );
  const promoAction = promoActions.find((a) => a.kind === 'promo');
  assert.ok(promoAction);
  assert.equal(promoAction.value, 'WELCOME20');

  const nonPromoActions = extractSmartActions(
    makeScreenshot({ ocr_text: 'Apply coupon TODAY to unlock offers' })
  );
  assert.equal(nonPromoActions.some((a) => a.kind === 'promo'), false);
  console.log('✅ TEST 4 PASSED: Promo code extraction & stopword filtering');

  // 5. Rail 10-digit PNR (not duplicated as phone) & Flight 6-char PNR
  const railActions = extractSmartActions(
    makeScreenshot({
      ocr_text: 'IRCTC Booking Confirmed\nPNR No: 8429156703\nDate: 08/01/2027',
      category: 'ticket_travel',
    })
  );
  assert.ok(railActions.some((a) => a.kind === 'pnr' && a.value === '8429156703'));
  assert.equal(railActions.some((a) => a.kind === 'phone' && a.value === '8429156703'), false);

  const flightActions = extractSmartActions(
    makeScreenshot({
      ocr_text: 'IndiGo Boarding Pass\nPNR: AB4K92\nFlight 6E 501',
      category: 'ticket_travel',
    })
  );
  assert.ok(flightActions.some((a) => a.kind === 'pnr' && a.value === 'AB4K92'));

  const proseNoPnr = extractSmartActions(
    makeScreenshot({ ocr_text: 'Booking confirmation status pending review' })
  );
  assert.equal(proseNoPnr.some((a) => a.kind === 'pnr'), false);
  console.log('✅ TEST 5 PASSED: Rail & Flight PNR detection without phone collision');

  // 6. Parcel Tracking with courier detection
  const trackingActions = extractSmartActions(
    makeScreenshot({
      ocr_text: 'Your Delhivery order is shipped!\nAWB No: 4829104758291\nTrack updates soon.',
    })
  );
  const trackAction = trackingActions.find((a) => a.kind === 'tracking');
  assert.ok(trackAction);
  assert.equal(trackAction.value, '4829104758291');
  assert.ok(trackAction.sublabel.includes('Delhivery'));
  assert.ok(trackAction.href?.includes('Delhivery%20tracking%204829104758291'));
  console.log('✅ TEST 6 PASSED: Parcel tracking & courier detection');

  console.log('🎉 ALL SMART ACTIONS TESTS PASSED!');
}

runTests();
