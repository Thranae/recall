import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { hashOtp, verifyOtpHash, safeEqualHex, isOriginAllowed } from '../config/security';
import { buildSpendRadar } from '../services/spendRadarService';

function runSecurityTests() {
  console.log('🔒 Starting Recall Security Verification Suite...\n');

  // 1. OTP hashing & constant-time verification
  const otp = '739204';
  const digest = hashOtp(otp);
  assert.notEqual(digest, otp, 'OTP digest must never equal plaintext OTP');
  assert.equal(digest.length, 64, 'OTP digest must be SHA-256 hex');
  assert.equal(verifyOtpHash(otp, digest), true, 'Valid OTP must verify');
  assert.equal(verifyOtpHash('000000', digest), false, 'Invalid OTP must fail');
  console.log('✅ TEST 1 PASSED: OTP hashing & constant-time verification enforced.');

  // 2. Constant-time Razorpay HMAC verification
  const secret = 'test_secret_key';
  const payload = 'order_123|pay_456';
  const expectedSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  assert.equal(safeEqualHex(expectedSig, expectedSig), true, 'Matching HMAC must pass');
  assert.equal(safeEqualHex(expectedSig, 'deadbeef'), false, 'Mismatched HMAC must fail');
  console.log('✅ TEST 2 PASSED: Constant-time HMAC verification enforced.');

  // 3. CORS origin validation in production mode
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  assert.equal(isOriginAllowed('https://recall-pro.vercel.app'), true, 'Production app origin allowed');
  assert.equal(isOriginAllowed('https://evil-attacker.example.com'), false, 'Untrusted origin rejected');
  process.env.NODE_ENV = prevEnv;
  console.log('✅ TEST 3 PASSED: Production CORS origin allowlist enforced.');

  // 4. Spend & Receipt Radar parsing + duplicate detection
  const nowIso = new Date().toISOString();
  const radar = buildSpendRadar([
    {
      id: 'sc_1',
      original_filename: 'swiggy_order.png',
      category: 'receipt_finance',
      processing_status: 'ready',
      ocr_text: 'Swiggy Order Total Paid ₹459.50 UTR 123456789012',
      visual_description: 'Food delivery payment receipt',
      captured_at: nowIso,
    },
    {
      id: 'sc_2',
      original_filename: 'swiggy_dup.png',
      category: 'receipt_finance',
      processing_status: 'ready',
      ocr_text: 'Paid to Swiggy ₹459.50 UPI Ref 987654321098',
      visual_description: 'UPI payment confirmation',
      captured_at: nowIso,
    },
    {
      id: 'sc_3',
      original_filename: 'selfie.jpg',
      category: 'portrait_people',
      processing_status: 'ready',
      ocr_text: '',
      visual_description: 'Person standing outside',
      captured_at: nowIso,
    },
  ]);
  assert.equal(radar.transaction_count, 2);
  assert.equal(radar.total_spent, 919);
  assert.equal(radar.duplicate_alert_count, 2);
  console.log('✅ TEST 4 PASSED: Spend Radar totals & duplicate charge alerts verified.');

  console.log('\n🛡️ ALL RECALL SECURITY UNIT CHECKS PASSED!');
}

runSecurityTests();

