window.NISM_APP_CONFIG = window.NISM_APP_CONFIG || {
  supabaseUrl: '',
  supabaseAnonKey: '',
  appName: 'NISMSTUDY',
  accessDays: 15,
  defaultPriceLabel: 'Rs 329',
  tables: {
    profiles: 'profiles',
    courses: 'courses',
    papers: 'quizzes',          // a row in `quizzes` is a mock test PAPER
    questions: 'questions',     // the actual questions, keyed by quiz_id
    enrollments: 'enrollments', // course access
    attempts: 'exam_attempts',
    answers: 'exam_answers',
    payments: 'payments'
  }
};

window.NISM_APP = (() => {
  let _client = null;

  const cfg = () => window.NISM_APP_CONFIG || {};
  const tables = () => (cfg().tables || {});

  /* ---------------------------------------------------------------- utils */

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function qs(name) {
    return new URL(window.location.href).searchParams.get(name);
  }

  function money(value) {
    if (value === null || value === undefined || value === '') return cfg().defaultPriceLabel || 'Rs 329';
    return String(value).trim().startsWith('Rs') ? String(value) : `Rs ${value}`;
  }

  function fmtDate(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    return d.toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  }

  function fmtShortDate(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function daysRemaining(value) {
    if (!value) return 0;
    return Math.max(0, Math.ceil((new Date(value).getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
  }

  function fmtDuration(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  }

  /* ------------------------------------------------------------ normalise */

  // The database uses title / short_description / price_inr / access_days.
  // Pages were written against exam_name / description / price /
  // mock_duration_days, so expose both rather than editing every page.
  function normaliseCourse(row) {
    if (!row) return null;
    // Match the price and duration the order function reads from Supabase.
    const price = row.price_inr ?? row.price;
    const days = row.access_days ?? row.mock_duration_days;
    return {
      ...row,
      exam_name: row.exam_name ?? row.title,
      description: row.description ?? row.short_description ?? row.long_description,
      price,
      mock_duration_days: days
    };
  }

  function normaliseEnrollment(row) {
    if (!row) return null;
    return { ...row, courses: normaliseCourse(row.courses) };
  }

  /* -------------------------------------------------------------- session */

  function getLoginPath() {
    const configured = String(cfg().loginPath || '').trim();
    if (configured) return configured;
    const path = window.location.pathname || '';
    if (/\/login(?:\.html)?$/.test(path)) return path;
    return 'login.html';
  }

  // Accept both Cloudflare clean URLs and file URLs, and preserve exam parameters.
  function returnPath(requested) {
    const match = /^\/?(dashboard|admin|mock-tests|mock-center|checkout|payment-success|courses)(?:\.html)?(\?[^#\r\n]*)?$/.exec(requested || '');
    return match ? match[1] + '.html' + (match[2] || '') : '';
  }

  function getLoginUrl() {
    const url = new URL(getLoginPath(), window.location.href);
    const next = returnPath(qs('next'));
    if (next) url.searchParams.set('next', next);
    return url.href;
  }

  function getPendingSignup() {
    try { return JSON.parse(localStorage.getItem('nism_pending_signup') || 'null'); }
    catch { return null; }
  }
  function setPendingSignup(data) {
    localStorage.setItem('nism_pending_signup', JSON.stringify(data || null));
  }
  function clearPendingSignup() {
    localStorage.removeItem('nism_pending_signup');
  }

  async function createClient() {
    if (_client) return _client;
    if (!window.supabase || !window.supabase.createClient) return null;

    const config = cfg();
    if (!config.supabaseUrl || !config.supabaseAnonKey) return null;

    _client = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
      global: {
        fetch(input, init = {}) {
          const timeout = AbortSignal.timeout(15000);
          const signal = init.signal && AbortSignal.any
            ? AbortSignal.any([init.signal, timeout]) : init.signal || timeout;
          return fetch(input, { ...init, signal });
        }
      },
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
    });
    return _client;
  }

  async function getSession() {
    const client = await createClient();
    if (!client) return { client: null, session: null, user: null };

    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    return { client, session: data.session || null, user: data.session?.user || null };
  }

  async function requireAuth(redirectTo = null) {
    const { client, session, user } = await getSession();
    if (!client) throw new Error('Login unavailable');
    if (!session || !user) {
      const page = window.location.pathname.split('/').pop();
      const next = returnPath(page + window.location.search);
      window.location.replace(redirectTo === 'login.html' && next
        ? 'login.html?next=' + encodeURIComponent(next) : redirectTo || getLoginPath());
      return null;
    }
    // Confirm the identity with Auth before revealing a protected page.
    const verified = await client.auth.getUser();
    if (verified.error || verified.data?.user?.id !== user.id) {
      throw verified.error || new Error('Could not verify session');
    }
    // A page restored from the back/forward cache must repeat the access check.
    window.addEventListener?.('pageshow', event => {
      if (event.persisted) window.location.reload();
    });
    client.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_OUT') window.location.replace(getLoginPath());
    });
    return { client, session, user: verified.data.user };
  }

  async function sendMagicLink(email, mode = 'login', signupData = null) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');

    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) throw new Error('Email is required.');

    if (mode === 'signup') {
      setPendingSignup({
        email: normalizedEmail,
        full_name: String(signupData?.full_name || '').trim(),
        mobile: String(signupData?.mobile || '').trim()
      });
    } else {
      clearPendingSignup();
    }

    const { error } = await client.auth.signInWithOtp({
      email: normalizedEmail,
      options: { emailRedirectTo: getLoginUrl(), shouldCreateUser: mode === 'signup' }
    });
    if (error) throw error;
    return true;
  }

  // Password auth. Magic links depend on an email actually being delivered,
  // which the mail provider throttles; passwords remove that dependency.
  async function signUpWithPassword(email, password, profile = {}) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');

    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!normalizedEmail) throw new Error('Email is required.');
    if (String(password || '').length < 8) throw new Error('Password must be at least 8 characters.');

    const { data, error } = await client.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: {
          full_name: String(profile.full_name || '').trim(),
          mobile: String(profile.mobile || '').trim()
        },
        emailRedirectTo: getLoginUrl()
      }
    });
    if (error) throw error;

    // With "Confirm email" off, Supabase returns a session immediately.
    // With it on, there is no session until the student clicks the email.
    if (data?.session && data?.user) {
      setPendingSignup({
        email: normalizedEmail,
        full_name: String(profile.full_name || '').trim(),
        mobile: String(profile.mobile || '').trim()
      });
      await completePendingSignup(data.user).catch(() => {});
      return { user: data.user, session: data.session, needsConfirmation: false };
    }
    return { user: data?.user || null, session: null, needsConfirmation: true };
  }

  async function signInWithPassword(email, password) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');

    const { data, error } = await client.auth.signInWithPassword({
      email: String(email || '').trim().toLowerCase(),
      password
    });
    if (error) throw error;

    if (data?.user) await upsertProfileFromUser(data.user).catch(() => {});
    return data?.user || null;
  }

  async function sendPasswordReset(email) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const { error } = await client.auth.resetPasswordForEmail(
      String(email || '').trim().toLowerCase(),
      { redirectTo: getLoginUrl() }
    );
    if (error) throw error;
    return true;
  }

  async function signOutUser() {
    const client = await createClient();
    if (client) await client.auth.signOut();
    clearPendingSignup();
    window.location.href = getLoginPath();
  }

  /* -------------------------------------------------------------- profile */

  async function getProfile(userId) {
    const client = await createClient();
    if (!client || !userId) return null;
    const { data, error } = await client.from(tables().profiles).select('*').eq('id', userId).maybeSingle();
    if (error) throw error;
    return data || null;
  }

  function isAdmin(user, profile) {
    return Boolean(user?.id && profile?.id === user.id &&
      (profile.is_admin === true || ['admin', 'super_admin'].includes(profile.role)));
  }

  // A database trigger already creates the profile row at signup, and the RLS
  // policy only permits UPDATE on your own row — an upsert is an INSERT to
  // Postgres and comes back 403, which is what used to break login. So we only
  // ever patch, only send columns that actually exist (`phone`, not `mobile`),
  // and treat a failure here as cosmetic: nobody should be locked out of their
  // dashboard because a display name could not be saved.
  async function saveProfileFields(userId, fields) {
    const client = await createClient();
    if (!client || !userId) return null;

    const payload = {};
    if (fields.full_name) payload.full_name = String(fields.full_name).trim();
    if (fields.phone) payload.phone = String(fields.phone).trim();
    if (!Object.keys(payload).length) return null;

    const { data, error } = await client
      .from(tables().profiles)
      .update(payload)
      .eq('id', userId)
      .select()
      .maybeSingle();

    if (error) {
      console.warn('Profile not saved (non-fatal):', error.message);
      return null;
    }
    return data;
  }

  async function upsertProfileFromUser(user) {
    if (!user) return null;
    const existing = await getProfile(user.id).catch(() => null);
    // Only write when the row is actually missing something we can supply.
    if (existing?.full_name && existing.full_name !== user.email) return existing;

    return saveProfileFields(user.id, {
      full_name: user.user_metadata?.full_name || existing?.full_name || user.email,
      phone: user.user_metadata?.mobile || user.user_metadata?.phone || existing?.phone
    });
  }

  async function completePendingSignup(user) {
    if (!user) return null;

    const pending = getPendingSignup();
    if (!pending) return null;
    if ((user.email || '').toLowerCase() !== (pending.email || '').toLowerCase()) return null;

    const saved = await saveProfileFields(user.id, {
      full_name: pending.full_name,
      phone: pending.mobile
    });

    clearPendingSignup();
    return saved;
  }

  /* -------------------------------------------------------------- courses */

  function canPurchase(course) {
    return Boolean(cfg().functionsUrl) && isCourseLive(course);
  }

  function isCourseLive(course) {
    return course?.is_published === true && course?.is_live === true;
  }

  // These two public operations need no user session or auth SDK.
  // The database allows only published courses and anonymous inbox inserts.
  async function publicRequest(path, options = {}) {
    const { supabaseUrl, supabaseAnonKey } = cfg();
    if (!supabaseUrl || !supabaseAnonKey) throw new Error('Public service unavailable');
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...options,
      headers: { apikey: supabaseAnonKey, ...options.headers },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('Public service returned ' + response.status);
    return response;
  }

  async function fetchPublishedCourses() {
    const fields = 'id,slug,title,short_description,price_inr,access_days,is_live,is_published';
    const response = await publicRequest(
      `${tables().courses}?select=${fields}&is_published=eq.true&order=title.asc`);
    const rows = await response.json();
    return rows.map(normaliseCourse);
  }

  async function fetchAllCourses() {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const { data, error } = await client.from(tables().courses).select('*').order('title');
    if (error) throw error;
    return (data || []).map(normaliseCourse);
  }

  async function fetchCourse(courseId) {
    const client = await createClient();
    if (!client || !courseId) return null;
    const { data, error } = await client.from(tables().courses).select('*').eq('id', courseId).maybeSingle();
    if (error) throw error;
    return normaliseCourse(data);
  }

  /* --------------------------------------------------------------- access */

  async function fetchAccessRecords(userId) {
    const client = await createClient();
    if (!client || !userId) return [];

    const { data, error } = await client
      .from(tables().enrollments)
      .select('*, courses(*)')
      .eq('user_id', userId)
      .order('access_until', { ascending: false });

    if (error) throw error;
    return (data || []).map(normaliseEnrollment);
  }

  function findActiveAccess(recordsList, courseId) {
    const now = Date.now();
    return (recordsList || []).find(item =>
      item.course_id === courseId && new Date(item.access_until).getTime() > now
    ) || null;
  }

  // Access used to be granted from the browser, driven by a `payment_status`
  // value in the URL. That meant anyone who typed
  // `payment-success.html?course=<id>&payment_status=success` got a free exam.
  //
  // Only the Razorpay webhook settles paid orders. Manual admin grants
  // have their own RLS checks. The webhook runs with the
  // service-role key, and it refuses any request whose HMAC signature does not
  // verify. The function is kept as a loud failure rather than deleted so that
  // an old cached page cannot silently fall back to the insecure path.
  async function recordPaymentAndGrantAccess() {
    throw new Error(
      'Access is granted by the payment webhook, not by the browser. ' +
      'If you reached this, reload the page.'
    );
  }

  /* ------------------------------------------------- papers and questions */

  // A "paper" is a row in `quizzes` — one mock test with its own timer,
  // marking scheme and question set.
  async function fetchPapers(courseId) {
    const client = await createClient();
    if (!client || !courseId) return [];

    const { data, error } = await client.rpc('get_available_papers', { p_course_id: courseId });
    if (error) throw error;
    return data || [];
  }

  async function fetchPaper(paperId) {
    const client = await createClient();
    if (!client || !paperId) return null;
    const { data, error } = await client.from(tables().papers).select('*, courses(*)').eq('id', paperId).maybeSingle();
    if (error) throw error;
    if (data && data.courses) data.courses = normaliseCourse(data.courses);
    return data || null;
  }

  function paperTitle(paper) {
    const title = paper.title || (paper.exam_type === 'full' ? 'Full Mock' : 'Mock Test');
    return paper.total_questions && !/\b\d+\s+questions?\b/i.test(title)
      ? title + ' · ' + paper.total_questions + ' questions' : title;
  }

  function validPaperQuestions(paper, rows) {
    if (!paper?.id || !Array.isArray(rows) || !rows.length ||
        rows.length !== Number(paper.total_questions)) return false;
    const ids = new Set(), stems = new Set();
    const clean = s => typeof s === 'string' ? s.normalize('NFKC').trim().replace(/\s+/g, ' ') : '';
    return rows.every((row, i) => {
      if (!row?.id || row.quiz_id !== paper.id || row.question_no !== i + 1 ||
          ids.has(row.id) || 'correct_option' in row || 'explanation' in row) return false;
      const stem = clean(row.question_text).toLowerCase();
      const options = ['a','b','c','d'].map(c => clean(row['option_' + c]));
      if (!stem || stems.has(stem) || options.some(s => !s) || new Set(options).size !== 4) return false;
      ids.add(row.id);
      stems.add(stem);
      return true;
    });
  }

  async function examRpc(name, args) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const {data, error} = await client.rpc(name, args).abortSignal(AbortSignal.timeout(12000));
    if (error) throw error;
    return data;
  }

  function openExam(paperId, session, resumeId, fullscreen) {
    return examRpc('open_proctored_exam', {
      p_quiz_id: paperId, p_session: session, p_resume: resumeId || null, p_fullscreen: fullscreen
    });
  }

  function syncExam(attemptId, session, event, selections = null) {
    return examRpc('sync_proctored_exam', {
      p_attempt_id: attemptId, p_session: session, p_event: event, p_answers: selections
    });
  }

  async function fetchAttemptReview(attemptId) {
    const client = await createClient();
    if (!client || !attemptId) return null;
    const { data, error } = await client.rpc('get_attempt_review', { p_attempt_id: attemptId });
    if (error) throw error;
    return data;
  }

  async function fetchAttempts(userId, paperId = null) {
    const client = await createClient();
    if (!client || !userId) return [];

    let query = client.from(tables().attempts).select('*').eq('user_id', userId)
      .order('started_at', { ascending: false });
    if (paperId) query = query.eq('quiz_id', paperId);

    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  function paperLinks(paper, stat) {
    const current = stat?.inProgress;
    const expired = !current && stat?.expired;
    const previous = stat?.attempts?.find(a => a.status === 'submitted');
    const base = 'mock-center.html?paper=' + encodeURIComponent(paper.id);
    return {
      start: current ? base + '&attempt=' + encodeURIComponent(current.id) : base,
      label: current ? 'Resume' : previous ? 'Retake' : 'Start',
      review: previous ? base + '&review=' + encodeURIComponent(previous.id) : null,
      expired: expired ? base + '&expired=' + encodeURIComponent(expired.id) : null
    };
  }

  // The dashboard and mock list use the same papers and per-student history.
  // its papers, and the student's attempts against them.
  async function fetchCourseProgress(userId, courseId) {
    const papers = await fetchPapers(courseId);
    if (!papers.length) return { papers: [], byPaper: {}, attempted: 0, bestPct: null };

    const client = await createClient();
    const ids = papers.map(p => p.id);
    const { data: attempts, error } = await client
      .from(tables().attempts)
      .select('*')
      .eq('user_id', userId)
      .in('quiz_id', ids)
      .order('started_at', { ascending: false });

    if (error) throw error;
    const byPaper = {};
    (attempts || []).forEach((a) => {
      const paper = papers.find(p => p.id === a.quiz_id);
      const max = Number(paper?.max_marks || paper?.total_questions || 0);
      const pct = max > 0 && a.score != null ? Math.round((Number(a.score) / max) * 100) : null;
      const bucket = byPaper[a.quiz_id] || (byPaper[a.quiz_id] = {
        attempts: [], count: 0, best: null, bestPct: null, inProgress: null
      });
      bucket.attempts.push(a);
      if (a.status === 'submitted') {
        bucket.count += 1;
        if (bucket.best === null || Number(a.score) > bucket.best) {
          bucket.best = Number(a.score);
          bucket.bestPct = pct;
        }
      } else if (a.status === 'in_progress' && !bucket.inProgress) {
        // Only offer to resume an attempt whose clock has not run out.
        if (!a.expires_at || new Date(a.expires_at).getTime() > Date.now()) {
          bucket.inProgress = a;
        } else if (bucket.attempts.length === 1) {
          bucket.expired = a;
        }
      }
    });

    const pcts = Object.values(byPaper).map(b => b.bestPct).filter(v => v != null);
    return {
      papers,
      byPaper,
      attempted: Object.values(byPaper).reduce((n, b) => n + b.count, 0),
      bestPct: pcts.length ? Math.max(...pcts) : null
    };
  }

  /* ------------------------------------------------------------------- ui */

  function renderAuthSummary(target, user, profile) {
    if (!target) return;
    const role = profile?.role && profile.role !== 'student'
      ? `<span class="pill info">${escapeHtml(profile.role)}</span>` : '';
    target.innerHTML = `
      <div class="badge-row">
        <span class="pill info">Logged in as ${escapeHtml(user?.email || '')}</span>
        ${role}
      </div>`;
  }

  function setStatus(target, message, type = 'info') {
    if (!target) return;
    target.className = `notice ${type}`;
    target.innerHTML = message;
  }

  function friendlyError(error, fallback = 'Something went wrong. Please try again.') {
    const msg = String(error?.message || error || '');
    const code = String(error?.code || error?.status || '');

    if (code === 'PGRST202' || /could not find the function/i.test(msg)) {
      return 'The exam service needs a database update. Please contact support.';
    }
    if (/Paper is incomplete/i.test(msg)) return 'This paper is being updated. Please choose another paper.';
    if (/failed to fetch|networkerror|name_not_resolved|load failed|timeout|timed out|Login unavailable/i.test(msg)) {
      return 'We could not connect to the service. Please try again shortly, or email <a href="mailto:info@nismstudy.in">info@nismstudy.in</a> for help.';
    }
    // The mail provider throttles login emails; without this the student just
    // sees a generic failure and retries, which makes the throttling worse.
    if (/rate limit|too many requests/i.test(msg) || code === '429') {
      return 'Too many login emails have been requested just now. Please wait a few minutes and try again, or email <a href="mailto:info@nismstudy.in">info@nismstudy.in</a> and we will help you in.';
    }
    if (/redirect|not allowed/i.test(msg)) {
      return 'This login link could not be completed. Please email <a href="mailto:info@nismstudy.in">info@nismstudy.in</a> and we will sort it out.';
    }
    return fallback;
  }

  /* ------------------------------------------------------ contact & admin */

  async function submitContactMessage({ name, email, mobile, message }) {
    await publicRequest('contact_messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({
        name: String(name || '').trim(),
        email: String(email || '').trim(),
        mobile: String(mobile || '').trim() || null,
        message: String(message || '').trim()
      })
    });
    return true;
  }

  function slugify(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  async function saveCourse(payload) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const title = String(payload.title || payload.exam_name || '').trim();
    const row = {
      slug: String(payload.slug || '').trim() || slugify(title),
      title,
      short_description: String(payload.short_description ?? payload.description ?? '').trim() || null,
      price_inr: Number(payload.price_inr ?? payload.price ?? 329) || 329,
      access_days: Number(payload.access_days ?? payload.mock_duration_days ?? 15) || 15,
      display_order: Number(payload.display_order || 0),
      is_published: Boolean(payload.is_published),
      is_live: Boolean(payload.is_live)
    };
    if (payload.id) {
      const { data, error } = await client.from(tables().courses)
        .update(row).eq('id', payload.id).select().single();
      if (error) throw error;
      return normaliseCourse(data);
    }
    const { data, error } = await client.from(tables().courses)
      .insert(row).select().single();
    if (error) throw error;
    return normaliseCourse(data);
  }

  async function deleteCourse(id) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const { error } = await client.from(tables().courses).delete().eq('id', id);
    if (error) throw error;
    return true;
  }

  async function fetchAllPapers(courseId = null) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    let query = client.from(tables().papers).select('*')
      .order('course_id', { ascending: true })
      .order('exam_order', { ascending: true });
    if (courseId) query = query.eq('course_id', courseId);
    const { data, error } = await query;
    if (error) throw error;
    return data || [];
  }

  async function savePaper(payload) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const totalQ = Number(payload.total_questions || 50);
    const marksPerQ = Number(payload.marks_per_question ?? 1) || 1;
    const row = {
      course_id: payload.course_id,
      title: String(payload.title || '').trim(),
      exam_type: payload.exam_type === 'full' ? 'full' : 'mock',
      exam_order: Number(payload.exam_order || 1),
      total_questions: totalQ,
      duration_minutes: Number(payload.duration_minutes || 60),
      marks_per_question: marksPerQ,
      negative_marks_per_wrong: Number(payload.negative_marks_per_wrong ?? 0.25),
      max_marks: Number(payload.max_marks ?? (totalQ * marksPerQ)),
      is_active: payload.is_active !== false
    };
    if (payload.id) {
      const { data, error } = await client.from(tables().papers)
        .update(row).eq('id', payload.id).select().single();
      if (error) throw error;
      return data;
    }
    const { data, error } = await client.from(tables().papers)
      .insert(row).select().single();
    if (error) throw error;
    return data;
  }

  async function deletePaper(id) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const { error } = await client.from(tables().papers).delete().eq('id', id);
    if (error) throw error;
    return true;
  }

  async function fetchPaperQuestionsAdmin(paperId) {
    const client = await createClient();
    if (!client || !paperId) return [];
    const { data, error } = await client.from(tables().questions)
      .select('*').eq('quiz_id', paperId).order('question_no', { ascending: true });
    if (error) throw error;
    return data || [];
  }

  async function saveQuestion(payload) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const row = {
      quiz_id: payload.quiz_id,
      question_no: Number(payload.question_no || 1),
      question_text: String(payload.question_text || '').trim(),
      option_a: String(payload.option_a || '').trim(),
      option_b: String(payload.option_b || '').trim(),
      option_c: String(payload.option_c || '').trim(),
      option_d: String(payload.option_d || '').trim(),
      correct_option: String(payload.correct_option || 'A').trim().toUpperCase(),
      explanation: String(payload.explanation || '').trim() || null
    };
    if (payload.id) {
      const { data, error } = await client.from(tables().questions)
        .update(row).eq('id', payload.id).select().single();
      if (error) throw error;
      return data;
    }
    const { data, error } = await client.from(tables().questions)
      .insert(row).select().single();
    if (error) throw error;
    return data;
  }

  async function deleteQuestion(id) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const { error } = await client.from(tables().questions).delete().eq('id', id);
    if (error) throw error;
    return true;
  }

  async function fetchAdminOperations() {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const [profilesRes, enrollRes, payRes, msgRes] = await Promise.all([
      client.from(tables().profiles).select('id, email, full_name, phone').limit(500),
      client.from(tables().enrollments).select('*, courses(title)').order('updated_at', { ascending: false }).limit(100),
      client.from(tables().payments).select('id, user_id, course_id, amount_inr, status, order_id, created_at, courses(title)').order('created_at', { ascending: false }).limit(100),
      client.from('contact_messages').select('*').order('created_at', { ascending: false }).limit(100)
    ]);
    if (profilesRes.error) throw profilesRes.error;
    if (enrollRes.error) throw enrollRes.error;
    if (payRes.error) throw payRes.error;
    if (msgRes.error) throw msgRes.error;

    const profileById = Object.fromEntries((profilesRes.data || []).map(p => [p.id, p]));
    return {
      profiles: profilesRes.data || [],
      enrollments: (enrollRes.data || []).map(e => ({ ...e, profile: profileById[e.user_id] || null })),
      payments: (payRes.data || []).map(p => ({ ...p, profile: profileById[p.user_id] || null })),
      messages: msgRes.data || []
    };
  }

  async function grantEnrollment({ email, courseId, days = 15 }) {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const normalized = String(email || '').trim().toLowerCase();
    const { data: prof, error: profErr } = await client.from(tables().profiles)
      .select('id, email').eq('email', normalized).maybeSingle();
    if (profErr) throw profErr;
    if (!prof) throw new Error(`No registered student found for ${normalized}. Ask them to sign up first.`);

    const { data: existing, error: accessError } = await client.from(tables().enrollments)
      .select('id, access_until').eq('user_id', prof.id).eq('course_id', courseId).maybeSingle();
    if (accessError) throw accessError;

    const now = Date.now();
    const base = existing?.access_until ? Math.max(now, new Date(existing.access_until).getTime()) : now;
    const accessUntil = new Date(base + Math.max(1, Number(days)) * 86_400_000).toISOString();

    if (existing?.id) {
      const { error } = await client.from(tables().enrollments)
        .update({ access_until: accessUntil }).eq('id', existing.id);
      if (error) throw error;
    } else {
      const { error } = await client.from(tables().enrollments)
        .insert({ user_id: prof.id, course_id: courseId, access_until: accessUntil });
      if (error) throw error;
    }
    return { email: prof.email, accessUntil };
  }

  async function markContactResolved(id, status = 'resolved') {
    const client = await createClient();
    if (!client) throw new Error('Supabase config missing.');
    const { error } = await client.from('contact_messages').update({ status }).eq('id', id);
    if (error) throw error;
    return true;
  }

  return {
    cfg, tables, qs, money, fmtDate, fmtShortDate, daysRemaining, fmtDuration, escapeHtml,
    getLoginPath, getLoginUrl, returnPath,
    getPendingSignup, setPendingSignup, clearPendingSignup,
    createClient, getSession, requireAuth, sendMagicLink, signOutUser,
    signUpWithPassword, signInWithPassword, sendPasswordReset,
    getProfile, isAdmin, saveProfileFields, upsertProfileFromUser, completePendingSignup,
    canPurchase, fetchPublishedCourses, fetchAllCourses, fetchCourse, isCourseLive,
    fetchAccessRecords, findActiveAccess, recordPaymentAndGrantAccess,
    fetchPapers, fetchPaper, paperTitle, validPaperQuestions, paperLinks,
    openExam, syncExam, fetchAttemptReview,
    fetchAttempts, fetchCourseProgress,
    submitContactMessage, saveCourse, deleteCourse, fetchAllPapers, savePaper, deletePaper,
    fetchPaperQuestionsAdmin, saveQuestion, deleteQuestion,
    fetchAdminOperations, grantEnrollment, markContactResolved,
    renderAuthSummary, setStatus, friendlyError
  };
})();
