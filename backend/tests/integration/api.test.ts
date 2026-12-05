import request from 'supertest';
import app from '../../src/index';
import { query, closePool, checkDatabaseReadiness, withTransaction } from '../../src/config/database';
import { setTestGoogleVerifier } from '../../src/services/googleAuthService';
import { createError } from '../../src/middleware/errorHandler';
import { promoteBootstrapAdmin } from '../../src/scripts/bootstrapAdmin';

function extractCookie(setCookieHeaders: string[] | undefined, name: string): string | null {
  if (!setCookieHeaders) return null;
  for (const header of setCookieHeaders) {
    if (header.startsWith(`${name}=`)) {
      return header.split(';')[0].slice(name.length + 1);
    }
  }
  return null;
}

describe('ReUseX Backend Integration Suite', () => {
  const databaseTest = process.env.TEST_DATABASE_URL ? test : test.skip;
  let dbAvailable = false;
  const createdUserIds: string[] = [];
  const createdResourceIds: string[] = [];
  const createdInstitutionIds: string[] = [];
  let institutionId = '';

  const ownerSub = `test-sub-owner-${Date.now()}`;
  const borrowerSub = `test-sub-borrower-${Date.now()}`;
  const ownerEmail = `test-owner-${Date.now()}@campusloop.edu`;
  const borrowerEmail = `test-borrower-${Date.now()}@campusloop.edu`;
  const bootstrapAdminSub = `test-sub-bootstrap-admin-${Date.now()}`;
  const bootstrapAdminEmail = `test-bootstrap-admin-${Date.now()}@campusloop.invalid`;

  let ownerAgent: ReturnType<typeof request.agent>;
  let ownerCsrf = '';
  let borrowerAgent: ReturnType<typeof request.agent>;
  let borrowerCsrf = '';

  beforeAll(async () => {
    dbAvailable = await checkDatabaseReadiness();
    if (process.env.TEST_DATABASE_URL && !dbAvailable) {
      throw new Error('TEST_DATABASE_URL is configured, but the test database is unavailable.');
    }

    setTestGoogleVerifier(async (credential: string) => {
      if (credential === 'owner-token') {
        return { sub: ownerSub, email: ownerEmail, emailVerified: true, name: 'Test Owner', picture: null };
      }
      if (credential === 'borrower-token') {
        return { sub: borrowerSub, email: borrowerEmail, emailVerified: true, name: 'Test Borrower', picture: null };
      }
      if (credential === 'bootstrap-admin-token') {
        return {
          sub: bootstrapAdminSub,
          email: bootstrapAdminEmail,
          emailVerified: true,
          name: 'Pending Bootstrap Admin',
          picture: null,
        };
      }
      throw createError('Invalid Google credential', 401, 'INVALID_GOOGLE_TOKEN');
    });

    ownerAgent = request.agent(app);
    borrowerAgent = request.agent(app);
    if (!dbAvailable) return;

    const instRes = await query<{ id: string }>('SELECT id FROM institutions WHERE is_active = true ORDER BY created_at ASC LIMIT 1');
    institutionId = instRes.rows[0]?.id || '';
  });

  afterAll(async () => {
    setTestGoogleVerifier(null);
    if (dbAvailable) {
      if (createdResourceIds.length > 0) {
        await query('DELETE FROM loans WHERE resource_id = ANY($1::uuid[])', [createdResourceIds]).catch(() => {});
        await query('DELETE FROM resources WHERE id = ANY($1::uuid[])', [createdResourceIds]).catch(() => {});
      }
      if (createdUserIds.length > 0) {
        await query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]).catch(() => {});
      }
      if (createdInstitutionIds.length > 0) {
        await query('DELETE FROM institutions WHERE id = ANY($1::uuid[])', [createdInstitutionIds]).catch(() => {});
      }
    }
    await closePool();
  });

  test('GET /api/health returns service status', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('reusex-api');
  });

  databaseTest('GET /api/ready checks database connectivity', async () => {
    const res = await request(app).get('/api/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
  });

  test('Protected routes reject unauthenticated requests with 401', async () => {
    const resMe = await request(app).get('/api/auth/me');
    expect(resMe.status).toBe(401);

    const resLoans = await request(app).get('/api/loans');
    expect(resLoans.status).toBe(401);

    const resAdmin = await request(app).get('/api/admin/users');
    expect(resAdmin.status).toBe(401);
  });

  test('Invalid Google credential is rejected with 401', async () => {
    const res = await request(app).post('/api/auth/google/token').send({ credential: 'bad-token-123456' });
    expect(res.status).toBe(401);
  });

  databaseTest('Google sign-in creates user, sets HttpOnly session + CSRF cookies, and restores session', async () => {

    const loginRes = await ownerAgent.post('/api/auth/google/token').send({ credential: 'owner-token' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.email).toBe(ownerEmail);
    expect(loginRes.body.user.role).toBe('student');
    createdUserIds.push(loginRes.body.user.id);

    const setCookies = loginRes.headers['set-cookie'] as unknown as string[] | undefined;
    expect(extractCookie(setCookies, 'reusex_session')).toBeTruthy();
    ownerCsrf = extractCookie(setCookies, 'reusex_csrf') || '';
    expect(ownerCsrf).toBeTruthy();

    // Session restoration via /api/auth/me
    const meRes = await ownerAgent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.id).toBe(loginRes.body.user.id);

    // Complete onboarding (cannot self-assign campus_admin)
    const onboardRes = await ownerAgent
      .post('/api/auth/onboarding')
      .set('X-CSRF-Token', ownerCsrf)
      .send({
        name: 'Test Owner',
        institution_id: institutionId,
        requested_role: 'student',
      });
    if (onboardRes.status !== 200) {
      throw new Error(`Onboarding failed (${onboardRes.status}): ${JSON.stringify(onboardRes.body)}`);
    }
    expect(onboardRes.status).toBe(200);
    expect(onboardRes.body.user.role).toBe('student');
    expect(onboardRes.body.user.membership_status).toBe('approved');
  });

  databaseTest('Duplicate Google sign-in reuses same user account (no duplicate user)', async () => {

    const loginRes = await borrowerAgent.post('/api/auth/google/token').send({ credential: 'borrower-token' });
    expect(loginRes.status).toBe(200);
    const firstId = loginRes.body.user.id;
    createdUserIds.push(firstId);
    borrowerCsrf = extractCookie(loginRes.headers['set-cookie'] as unknown as string[] | undefined, 'reusex_csrf') || '';

    await borrowerAgent
      .post('/api/auth/onboarding')
      .set('X-CSRF-Token', borrowerCsrf)
      .send({ name: 'Test Borrower', institution_id: institutionId, requested_role: 'student' });

    const secondLogin = await borrowerAgent.post('/api/auth/google/token').send({ credential: 'borrower-token' });
    expect(secondLogin.status).toBe(200);
    expect(secondLogin.body.user.id).toBe(firstId);
    borrowerCsrf = extractCookie(secondLogin.headers['set-cookie'] as unknown as string[] | undefined, 'reusex_csrf') || borrowerCsrf;
  });

  databaseTest('Bootstrap promotes an existing pending Google user and aligns institution membership', async () => {
    if (!institutionId) {
      throw new Error('The test database must contain at least one active institution.');
    }

    const targetInstitution = await query<{ id: string }>(
      `INSERT INTO institutions (name, slug, allowed_domains, require_domain_match, is_active)
       VALUES ($1, $2, ARRAY[]::text[], false, true)
       RETURNING id`,
      [`Bootstrap Test ${Date.now()}`, `bootstrap-test-${Date.now()}`]
    );
    const targetInstitutionId = targetInstitution.rows[0].id;
    createdInstitutionIds.push(targetInstitutionId);

    const agent = request.agent(app);
    const initialLogin = await agent
      .post('/api/auth/google/token')
      .send({ credential: 'bootstrap-admin-token' });
    expect(initialLogin.status).toBe(200);
    expect(initialLogin.body.user.role).toBe('student');
    const userId = initialLogin.body.user.id as string;
    createdUserIds.push(userId);

    await withTransaction(async (client) => {
      await client.query(
        `UPDATE users
         SET institution_id = $1, is_verified = false, onboarding_completed = true
         WHERE id = $2`,
        [institutionId, userId]
      );
      await client.query(
        `INSERT INTO institution_memberships
           (user_id, institution_id, status, verification_method, institutional_email, requested_role)
         VALUES ($1, $2, 'pending', 'manual_approval', $3, 'student')`,
        [userId, institutionId, bootstrapAdminEmail]
      );
    });

    await withTransaction(async (client) => {
      const promotedId = await promoteBootstrapAdmin(
        client,
        bootstrapAdminEmail,
        targetInstitutionId,
        'bootstrap-test'
      );
      expect(promotedId).toBe(userId);
    });

    const relogin = await agent
      .post('/api/auth/google/token')
      .send({ credential: 'bootstrap-admin-token' });
    expect(relogin.status).toBe(200);
    expect(relogin.body.user.role).toBe('campus_admin');
    expect(relogin.body.user.institution_id).toBe(targetInstitutionId);
    expect(relogin.body.user.membership_status).toBe('approved');
    expect(relogin.body.user.is_verified).toBe(true);

    const restored = await agent.get('/api/auth/me');
    expect(restored.status).toBe(200);
    expect(restored.body.user.role).toBe('campus_admin');
    expect(restored.body.user.institution_id).toBe(targetInstitutionId);
    expect(restored.body.user.membership_status).toBe('approved');

    const adminAccess = await agent.get('/api/admin/users');
    expect(adminAccess.status).toBe(200);

    const foreignResource = await query<{ id: string }>(
      `INSERT INTO resources
         (title, description, owner_id, institution_id, quantity, available_quantity, condition, mode, status)
       VALUES ($1, $2, $3, $4, 1, 1, 'good', 'give', 'available')
       RETURNING id`,
      ['Cross-campus moderation test', 'Temporary test listing', createdUserIds[0], institutionId]
    );
    const foreignResourceId = foreignResource.rows[0].id;
    createdResourceIds.push(foreignResourceId);
    const foreignReport = await query<{ id: string }>(
      `INSERT INTO reports (reporter_id, resource_id, institution_id, reason)
       VALUES ($1, $2, $3, 'misleading')
       RETURNING id`,
      [createdUserIds[1], foreignResourceId, institutionId]
    );
    const adminCsrf =
      extractCookie(relogin.headers['set-cookie'] as unknown as string[] | undefined, 'reusex_csrf') || '';
    const crossCampusModeration = await agent
      .patch(`/api/admin/reports/${foreignReport.rows[0].id}`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ status: 'resolved', resource_action: 'retire' });
    expect(crossCampusModeration.status).toBe(404);

    const untouchedReport = await query<{ report_status: string; resource_status: string }>(
      `SELECT rep.status AS report_status, r.status AS resource_status
       FROM reports rep
       JOIN resources r ON r.id = rep.resource_id
       WHERE rep.id = $1`,
      [foreignReport.rows[0].id]
    );
    expect(untouchedReport.rows[0]).toEqual({
      report_status: 'open',
      resource_status: 'available',
    });
  });

  databaseTest('Non-admin user cannot access admin endpoints (403)', async () => {
    const res = await borrowerAgent.get('/api/admin/users');
    expect(res.status).toBe(403);
  });

  databaseTest('Resource creation (with apostrophe/SQL characters) & complete borrowing + QR lifecycle', async () => {

    // 1. Create resource with apostrophe to verify SQL injection safety
    const createRes = await ownerAgent
      .post('/api/resources')
      .set('X-CSRF-Token', ownerCsrf)
      .send({
        title: "O'Reilly's Scientific Calculator",
        description: 'Casio fx-991EX scientific calculator in great condition for campus exams.',
        condition: 'excellent',
        quantity: 2,
        mode: 'borrow',
        location: 'Block A',
      });
    expect(createRes.status).toBe(201);
    const resourceId = createRes.body.resource_id;
    createdResourceIds.push(resourceId);

    // 2. Requesting more than available stock fails with 409
    const overReq = await borrowerAgent
      .post(`/api/resources/${resourceId}/request`)
      .set('X-CSRF-Token', borrowerCsrf)
      .send({ quantity: 5, notes: 'Need 5' });
    expect(overReq.status).toBe(409);

    // 3. Valid borrow request (qty 1)
    const borrowReq = await borrowerAgent
      .post(`/api/resources/${resourceId}/request`)
      .set('X-CSRF-Token', borrowerCsrf)
      .send({ quantity: 1, notes: 'For tomorrow exam' });
    expect(borrowReq.status).toBe(201);
    const loanId = borrowReq.body.loan_id;

    // 4. Owner approves loan -> reserves inventory (available_quantity 2 -> 1)
    const approveRes = await ownerAgent
      .patch(`/api/loans/${loanId}`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({ action: 'approve' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe('approved');

    // Fetch borrower's view to get handover QR code
    const borrowerLoanRes = await borrowerAgent.get(`/api/loans/${loanId}`);
    expect(borrowerLoanRes.status).toBe(200);
    const handoverCode = borrowerLoanRes.body.loan.qr_handover_code;
    expect(handoverCode).toBeTruthy();

    // 5. Verify handover QR -> active
    const handoverRes = await ownerAgent
      .post(`/api/loans/${loanId}/handover`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({ qr_code: handoverCode });
    expect(handoverRes.status).toBe(200);
    expect(handoverRes.body.message).toContain('active');

    // 6. Replay handover QR fails
    const replayRes = await ownerAgent
      .post(`/api/loans/${loanId}/handover`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({ qr_code: handoverCode });
    expect(replayRes.status).toBeGreaterThanOrEqual(400);

    // 7. Borrower requests return & gets return QR code
    const reqReturnRes = await borrowerAgent
      .post(`/api/loans/${loanId}/return-request`)
      .set('X-CSRF-Token', borrowerCsrf);
    expect(reqReturnRes.status).toBe(200);

    const borrowerLoanAfter = await borrowerAgent.get(`/api/loans/${loanId}`);
    expect(borrowerLoanAfter.body.loan.status).toBe('return_requested');
    const returnCode = borrowerLoanAfter.body.loan.qr_return_code;
    expect(returnCode).toBeTruthy();

    // 8. Owner confirms return -> returned & inventory restored (1 -> 2)
    const returnRes = await ownerAgent
      .post(`/api/loans/${loanId}/return`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({ qr_code: returnCode, condition_note: 'Returned in excellent condition' });
    expect(returnRes.status).toBe(200);
    expect(returnRes.body.message).toContain('Return verified');

    // 9. Duplicate return fails
    const dupReturnRes = await ownerAgent
      .post(`/api/loans/${loanId}/return`)
      .set('X-CSRF-Token', ownerCsrf)
      .send({ qr_code: returnCode });
    expect(dupReturnRes.status).toBeGreaterThanOrEqual(400);

    // 10. Save & Report resource
    const saveRes = await borrowerAgent.post(`/api/resources/${resourceId}/save`).set('X-CSRF-Token', borrowerCsrf);
    expect(saveRes.status).toBe(201);
    const unsaveRes = await borrowerAgent.delete(`/api/resources/${resourceId}/save`).set('X-CSRF-Token', borrowerCsrf);
    expect(unsaveRes.status).toBe(200);
  });

  databaseTest('Logout invalidates server session', async () => {
    const logoutRes = await borrowerAgent.post('/api/auth/logout').set('X-CSRF-Token', borrowerCsrf);
    expect(logoutRes.status).toBe(200);

    const meAfter = await borrowerAgent.get('/api/auth/me');
    expect(meAfter.status).toBe(401);
  });
});
