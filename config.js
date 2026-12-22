window.NISM_APP_CONFIG = {
  supabaseUrl: 'https://rkbixukvbrwtuvlpazeo.supabase.co',
  supabaseAnonKey: 'sb_publishable_DeI8jhRTJoEDyQSTNqkVPA_nAsFObr_',

  accessDays: 15,
  defaultPriceLabel: 'Rs 329',

  // Supabase Edge Functions. Payments run through these because the Razorpay
  // key secret and the decision about how much to charge must never be in the
  // browser.
  //
  // Enable only after verifying both payment functions and the signed
  // Razorpay webhook in test mode. See RAZORPAY-SETUP.md.
  functionsUrl: '',

  tables: {
    profiles: 'profiles',
    courses: 'courses',
    papers: 'quizzes',
    questions: 'questions',
    enrollments: 'enrollments',
    attempts: 'exam_attempts',
    answers: 'exam_answers',
    payments: 'payments'
  }
};
