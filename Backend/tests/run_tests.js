/**
 * CivicSense AI — 14/14 Automated Functional & AI Validation Test Suite
 *
 * Matches Slide 7 & Slide 12 of CIVICSENSE AI.pdf:
 *   TC01: Pothole image AI match
 *   TC02: Garbage image AI match
 *   TC03: Wrong image (screenshot) vs selected type -> mismatch warning
 *   TC04: AI Server health check (Flask/stdlib server reachable)
 *   TC05: Invalid file type (PDF) -> HTTP 400 rejection
 *   TC06: NLP text/voice classification + Predictive Analytics forecast
 *   TC07: Valid signup (201)
 *   TC08: Duplicate email signup (400)
 *   TC09: Valid login (200)
 *   TC10: Wrong password login (401)
 *   TC11: Admin login (200)
 *   TC12: Citizen token on admin route (403)
 *   TC13: Full GPS report submission (201)
 *   TC14: Admin status update (200)
 *
 * Usage:
 *   node tests/run_tests.js
 *   (Starts against BACKEND_URL=http://127.0.0.1:5000 by default)
 */

const assert = require('assert');
const http = require('http');
const https = require('https');
const { URL } = require('url');

const BACKEND_URL = (process.env.BACKEND_URL || 'http://127.0.0.1:5000').replace(/\/+$/, '');

// Minimal valid 1x1 PNG image bytes
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const FAKE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'ascii');

function requestJson(method, pathUrl, { body = null, headers = {}, rawBody = null } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(`${BACKEND_URL}${pathUrl}`);
    const transport = target.protocol === 'https:' ? https : http;
    const payload = rawBody != null ? rawBody : body != null ? JSON.stringify(body) : null;
    const finalHeaders = { ...headers };
    if (payload != null && !finalHeaders['Content-Type']) {
      finalHeaders['Content-Type'] = 'application/json';
    }
    if (payload != null) {
      finalHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const t0 = Date.now();
    const req = transport.request(
      {
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: target.pathname + target.search,
        method,
        headers: finalHeaders,
        timeout: 10000
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let data = {};
          try { data = JSON.parse(raw || '{}'); } catch { data = { raw }; }
          resolve({ status: res.statusCode, headers: res.headers, data, ms: Date.now() - t0 });
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Request timeout')));
    if (payload != null) req.write(payload);
    req.end();
  });
}

function buildMultipart(fields, file) {
  const boundary = '----CivicSenseBoundary' + Date.now();
  const chunks = [];
  for (const [k, v] of Object.entries(fields || {})) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.filename}"\r\nContent-Type: ${file.mimeType}\r\n\r\n`
      )
    );
    chunks.push(file.buffer);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(chunks)
  };
}

async function runSuite() {
  const results = [];
  const runCase = async (id, name, fn) => {
    const start = Date.now();
    try {
      const detail = await fn();
      results.push({ id, name, pass: true, ms: Date.now() - start, detail: detail || 'OK' });
      console.log(`✅ ${id} — ${name} (${Date.now() - start}ms)${detail ? ` | ${detail}` : ''}`);
    } catch (err) {
      results.push({ id, name, pass: false, ms: Date.now() - start, detail: err.message });
      console.log(`❌ ${id} — ${name}: ${err.message}`);
    }
  };

  // Pre-check server health & OWASP headers
  const health = await requestJson('GET', '/api/health');
  assert.strictEqual(health.status, 200, `Backend /api/health returned ${health.status}`);
  assert.strictEqual(health.headers['x-content-type-options'], 'nosniff', 'Missing X-Content-Type-Options: nosniff');
  assert.strictEqual(health.headers['x-frame-options'], 'DENY', 'Missing X-Frame-Options: DENY');
  assert.strictEqual(health.headers['x-powered-by'], undefined, 'X-Powered-By header should be hidden');
  console.log(`🔒 OWASP Security Headers verified | DB connected: ${health.data.databaseConnected}`);

  const dbUp = Boolean(health.data.databaseConnected);

  // TC01: Pothole image AI match
  await runCase('TC01', 'Pothole image AI match', async () => {
    const mp = buildMultipart(
      { issueType: 'pothole' },
      { field: 'image', filename: 'pothole_road.png', mimeType: 'image/png', buffer: TINY_PNG }
    );
    const res = await requestJson('POST', '/api/ai/validate', {
      headers: { 'Content-Type': mp.contentType },
      rawBody: mp.body
    });
    assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
    assert.strictEqual(res.data.matched, true, `Expected matched=true, got ${JSON.stringify(res.data)}`);
    assert.strictEqual(res.data.predictedClass, 'pothole');
    assert.ok(res.ms < 2000, `AI inference exceeded 2s (${res.ms}ms)`);
    return `${res.data.predictedClass} ${res.data.confidence}% (${res.data.proxiedViaFlask ? 'Flask' : 'Node'})`;
  });

  // TC02: Garbage image AI match
  await runCase('TC02', 'Garbage image AI match', async () => {
    const mp = buildMultipart(
      { issueType: 'garbage' },
      { field: 'image', filename: 'garbage_overflow.png', mimeType: 'image/png', buffer: TINY_PNG }
    );
    const res = await requestJson('POST', '/api/ai/validate', {
      headers: { 'Content-Type': mp.contentType },
      rawBody: mp.body
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.matched, true);
    assert.strictEqual(res.data.predictedClass, 'garbage');
    return `${res.data.predictedClass} ${res.data.confidence}% (${res.data.proxiedViaFlask ? 'Flask' : 'Node'})`;
  });

  // TC03: Wrong image vs selected type -> mismatch warning
  await runCase('TC03', 'Wrong image vs selected type -> mismatch warning', async () => {
    const mp = buildMultipart(
      { issueType: 'garbage' },
      { field: 'image', filename: 'Screenshot_website.png', mimeType: 'image/png', buffer: TINY_PNG }
    );
    const res = await requestJson('POST', '/api/ai/validate', {
      headers: { 'Content-Type': mp.contentType },
      rawBody: mp.body
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.matched, false, 'Expected mismatch (matched=false)');
    return `BLOCKED (${res.data.predictedLabel} ${res.data.confidence}%)`;
  });

  // TC04: AI Server health endpoint
  await runCase('TC04', 'AI layer health & model discovery', async () => {
    const res = await requestJson('GET', '/api/ai/health');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.success, true);
    return `flaskReachable=${res.data.flaskReachable} (${res.data.mode})`;
  });

  // TC05: Invalid file type (PDF) -> 400 rejection
  await runCase('TC05', 'Invalid file type (PDF) -> rejection (400)', async () => {
    const mp = buildMultipart(
      { issueType: 'pothole' },
      { field: 'image', filename: 'report.pdf', mimeType: 'application/pdf', buffer: FAKE_PDF }
    );
    const res = await requestJson('POST', '/api/ai/validate', {
      headers: { 'Content-Type': mp.contentType },
      rawBody: mp.body
    });
    assert.strictEqual(res.status, 400, `Expected 400, got ${res.status}`);
    return 'PDF rejected with 400';
  });

  // TC06: NLP + Predictive Analytics + Severity Estimator
  await runCase('TC06', 'NLP, Predictive Analytics & AI Severity Estimator', async () => {
    const nlp = await requestJson('POST', '/api/ai/analyze-text', {
      body: { text: 'Urgent huge pothole near school causing accidents on main road' }
    });
    assert.strictEqual(nlp.status, 200);
    assert.strictEqual(nlp.data.issueType, 'pothole');
    assert.strictEqual(nlp.data.priority, 'critical');

    const pred = await requestJson('POST', '/api/ai/predict', {
      body: {
        issues: [
          { issueType: 'pothole', location: { area: 'Benz Circle' } },
          { issueType: 'open_drain', location: { area: 'Benz Circle' } },
          { issueType: 'garbage', location: { area: 'Krishna Lanka' } }
        ],
        weather: { season: 'monsoon', rainfallMm: 160 },
        demographics: { densityFactor: 1.25 }
      }
    });
    assert.strictEqual(pred.status, 200);
    assert.ok(pred.data.summary.predictedNext30Days > 0);

    const sev = await requestJson('POST', '/api/ai/severity', {
      body: {
        issueType: 'open_drain',
        description: 'Open drain near hospital and school causing flooding emergency',
        votes: 12,
        rainfallMm: 140
      }
    });
    assert.strictEqual(sev.status, 200);
    assert.strictEqual(sev.data.priority, 'critical');
    assert.ok(sev.data.severityScore >= 82);

    const sum = await requestJson('POST', '/api/ai/summarize', {
      body: {
        issueType: 'open_drain',
        description: 'Open drain near hospital and school',
        area: 'Benz Circle'
      }
    });
    assert.strictEqual(sum.status, 200);
    assert.ok(sum.data.departmentTags && sum.data.departmentTags.te && sum.data.departmentTags.hi);
    return `NLP=${nlp.data.issueType}/${nlp.data.priority}, Forecast30d=${pred.data.summary.predictedNext30Days}, Severity=${sev.data.severityScore}/100, Summary=OK`;
  });

  if (!dbUp) {
    console.log('\n⚠️ MongoDB is not connected — TC07–TC14 require an active MONGODB_URI.');
  } else {
    const testEmail = `tc_citizen_${Date.now()}@example.com`;
    const testPassword = 'TestPassword@123';
    let citizenToken = '';
    let adminToken = '';
    let createdIssueId = '';

    // TC07: Valid signup (201)
    await runCase('TC07', 'Valid signup (201)', async () => {
      const res = await requestJson('POST', '/api/auth/signup', {
        body: { name: 'TC Citizen', email: testEmail, password: testPassword, confirmPassword: testPassword }
      });
      assert.strictEqual(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.data)}`);
      citizenToken = res.data.token;
      return `token issued`;
    });

    // TC08: Duplicate email (400)
    await runCase('TC08', 'Duplicate email signup (400)', async () => {
      const res = await requestJson('POST', '/api/auth/signup', {
        body: { name: 'TC Citizen Dup', email: testEmail, password: testPassword, confirmPassword: testPassword }
      });
      assert.strictEqual(res.status, 400);
      return 'duplicate blocked with 400';
    });

    // TC09: Valid login (200)
    await runCase('TC09', 'Valid citizen login (200)', async () => {
      const res = await requestJson('POST', '/api/auth/login', {
        body: { email: testEmail, password: testPassword }
      });
      assert.strictEqual(res.status, 200);
      citizenToken = res.data.token;
      return '200 OK';
    });

    // TC10: Wrong password (401)
    await runCase('TC10', 'Wrong password login (401)', async () => {
      const res = await requestJson('POST', '/api/auth/login', {
        body: { email: testEmail, password: 'WrongPassword!' }
      });
      assert.strictEqual(res.status, 401);
      return '401 Unauthorized';
    });

    // TC11: Admin login (200)
    await runCase('TC11', 'Admin login (200)', async () => {
      const adminEmail = process.env.ADMIN_EMAIL || 'admin@civicsense.in';
      const adminPassword = process.env.ADMIN_PASSWORD || '';
      const res = await requestJson('POST', '/api/auth/admin-login', {
        body: { email: adminEmail, password: adminPassword }
      });
      assert.strictEqual(res.status, 200, `Expected 200, got ${res.status}`);
      adminToken = res.data.token;
      return 'admin JWT issued';
    });

    // TC12: Citizen token on admin route (403)
    await runCase('TC12', 'Citizen token on admin route (403)', async () => {
      const res = await requestJson('GET', '/api/issues/stats/dashboard', {
        headers: { Authorization: `Bearer ${citizenToken}` }
      });
      assert.strictEqual(res.status, 403);
      return '403 Forbidden';
    });

    // TC13: Full GPS report submission (201)
    await runCase('TC13', 'Full GPS report submission (201)', async () => {
      const res = await requestJson('POST', '/api/issues', {
        headers: { Authorization: `Bearer ${citizenToken}` },
        body: {
          issueType: 'pothole',
          title: 'TC13 GPS Pothole Report',
          description: 'Automated test pothole report with GPS coordinates.',
          location: {
            streetName: 'MG Road',
            area: 'Benz Circle',
            city: 'Vijayawada',
            district: 'NTR',
            state: 'Andhra Pradesh',
            municipality: 'VMC',
            latitude: 16.5062,
            longitude: 80.648
          }
        }
      });
      assert.strictEqual(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.data)}`);
      createdIssueId = res.data.data._id;
      assert.ok(res.ms < 4000, `Submission exceeded 4s (${res.ms}ms)`);
      return `token=${res.data.tokenId}`;
    });

    // TC14: Admin status update (200)
    await runCase('TC14', 'Admin status update (200)', async () => {
      const res = await requestJson('PUT', `/api/issues/${createdIssueId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { status: 'in_progress', comments: 'Crew dispatched by automated test suite.' }
      });
      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.data.data.status, 'in_progress');
      return 'status=in_progress';
    });
  }

  const passed = results.filter((r) => r.pass).length;
  console.log(`\nSummary: ${passed}/${results.length} test cases passed.`);
  if (passed !== results.length) process.exit(1);
}

runSuite().catch((err) => {
  console.error('Test runner fatal error:', err.message);
  process.exit(1);
});
